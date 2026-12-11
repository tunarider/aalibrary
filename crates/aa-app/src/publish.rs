//! 브랜치의 게시와, 원격에서 받아 온 변경을 초안과 합치기.
//!
//! 브랜치의 `refs/heads/<b>`는 마지막으로 본 게시 상태이고 고친 것은 그 브랜치의 초안에 있다.
//! 주인이 나인 저장소의 브랜치는 그 저장소에, 남의 저장소의 내 브랜치는 내 사본에 올린다.
//! 올릴 곳의 같은 브랜치는 `INCOMING_REF`로 받아 본다.
//! 병합은 세 쪽(공통 조상, 원격, 초안) 가운데 어디서든 blob이 다른 묶음만 읽는다.
//! 세 쪽 모두 같은 묶음은 병합해도 그대로이므로 읽지도 쓰지도 않는다.

use crate::account::Credentials;
use crate::address::parse_address;
use crate::edit::read_bundle_checked;
use crate::error::{AppError, push_error};
use crate::library::{Library, ManifestFormat, Work, internal, lock, manifest_format, now};
use crate::pending::{entry_label, partial_snapshots};
use crate::refs::{FORK, ORIGIN, brought_ref, head_ref, pushed_ref, remote_ref};
use crate::registry::RepoEntry;
use crate::view::{ConflictView, Place, PublishOutcome, PublishPreview, SummaryView};
use aa_format::{
    Bundle, FOLDERS_PATH, FORMAT, MANIFEST_PATH, Snapshot, bundle_path, serialize_bundle,
    serialize_folders, serialize_manifest,
};
use aa_git::{FileChange, GitError, Oid, Store};
use aa_merge::{Choices, Conflict, Field, Merged, Resolution, Target};
use std::collections::{BTreeMap, BTreeSet};

/// 원격의 브랜치를 받아 보는 ref.
pub const INCOMING_REF: &str = "refs/aalib/incoming";

/// 원격을 받아 본 상태.
pub(crate) struct Fetched {
    /// 고친 것의 기준(브랜치의 바탕).
    pub(crate) base: Oid,
    pub(crate) draft: Option<Oid>,
    /// 원격에 그 브랜치가 없으면 `None`.
    pub(crate) remote: Option<Oid>,
    /// 원격이 기준과 다를 때만 있다.
    pub(crate) merge: Option<Plan>,
}

/// 세 쪽의 부분 스냅샷(바뀐 묶음만)과 그 병합.
pub(crate) struct Plan {
    base: Snapshot,
    pub(crate) published: Snapshot,
    other: Snapshot,
    pub(crate) merged: Merged,
    /// 읽은 묶음의 ID.
    bundles: BTreeSet<String>,
}

impl Plan {
    /// 원격(`published`)의 트리를 병합 결과로 만드는 파일 변경. 바뀐 파일만 쓴다.
    pub(crate) fn changes(&self) -> Result<Vec<FileChange>, AppError> {
        let merged = &self.merged.snapshot;
        let mut out = Vec::new();
        if merged.manifest != self.published.manifest {
            out.push(FileChange::Put {
                path: MANIFEST_PATH.into(),
                text: serialize_manifest(&merged.manifest)?,
            });
        }
        if merged.folders != self.published.folders {
            out.push(FileChange::Put {
                path: FOLDERS_PATH.into(),
                text: serialize_folders(&merged.folders)?,
            });
        }
        let before = bundle_map(&self.published);
        let after = bundle_map(merged);
        for id in &self.bundles {
            match (before.get(id.as_str()), after.get(id.as_str())) {
                (Some(_), None) => out.push(FileChange::Remove {
                    path: bundle_path(id),
                }),
                (old, Some(new)) if old != Some(new) => out.push(FileChange::Put {
                    path: bundle_path(id),
                    text: serialize_bundle(new)?,
                }),
                _ => {}
            }
        }
        Ok(out)
    }

    pub(crate) fn conflict_views(&self) -> Vec<ConflictView> {
        let sides = [&self.other, &self.published, &self.base];
        self.merged
            .conflicts
            .iter()
            .map(|c| conflict_view(c, &sides))
            .collect()
    }
}

fn bundle_map(s: &Snapshot) -> BTreeMap<&str, &Bundle> {
    s.bundles.iter().map(|b| (b.meta.id.as_str(), b)).collect()
}

fn conflict_view(c: &Conflict, sides: &[&Snapshot]) -> ConflictView {
    let (target, id, label) = match &c.key.target {
        Target::Manifest => ("manifest", None, None),
        Target::Folder(id) => (
            "folder",
            Some(id),
            sides
                .iter()
                .find_map(|s| s.folders.iter().find(|f| &f.id == id))
                .map(|f| f.name.clone()),
        ),
        Target::Bundle(id) => (
            "bundle",
            Some(id),
            sides
                .iter()
                .find_map(|s| s.bundles.iter().find(|b| &b.meta.id == id))
                .map(|b| b.meta.title.clone()),
        ),
        Target::Item(id) => (
            "item",
            Some(id),
            sides
                .iter()
                .find_map(|s| {
                    s.bundles
                        .iter()
                        .find_map(|b| b.entries.iter().find(|e| e.id() == id))
                })
                .map(entry_label),
        ),
    };
    ConflictView {
        target: target.into(),
        id: id.cloned(),
        label,
        field: field_name(&c.key.field).into(),
        resolution: resolution_name(&c.resolution).into(),
    }
}

pub(crate) fn field_name(f: &Field) -> &'static str {
    match f {
        Field::Body => "body",
        Field::Title => "title",
        Field::Tags => "tags",
        Field::Name => "name",
        Field::Parent => "parent",
        Field::Source => "source",
        Field::Description => "description",
        Field::Language => "language",
        Field::Extra(_) => "extra",
        Field::Existence => "existence",
    }
}

pub(crate) fn resolution_name(r: &Resolution) -> &'static str {
    match r {
        Resolution::Published => "published",
        Resolution::Other => "other",
        Resolution::KeepBoth => "keep_both",
        Resolution::Delete => "delete",
        Resolution::Keep => "keep",
    }
}

/// 한 커밋에서 매니페스트, 폴더 전부와 `ids` 가운데 그 커밋에 있는 묶음을 읽는다.
fn read_side(
    store: &Store,
    commit: Oid,
    blobs: &BTreeMap<String, Oid>,
    ids: &BTreeSet<String>,
) -> Result<Snapshot, AppError> {
    let manifest = store.read_manifest(commit)?;
    if manifest.format > FORMAT {
        return Err(AppError::NeedsAppUpdate);
    }
    let mut bundles = Vec::new();
    for id in ids {
        if let Some(blob) = blobs.get(id) {
            bundles.push(read_bundle_checked(store, *blob, id)?);
        }
    }
    Ok(Snapshot {
        manifest,
        folders: store.read_folders(commit)?,
        bundles,
    })
}

/// `base`를 공통 조상으로 원격(`published`)과 초안(`other`)을 합친다. 겹친 것은 `choices`에 고른 것이
/// 있으면 그것으로, 없으면 기본값으로 푼다.
pub(crate) fn merge_onto(
    store: &Store,
    base: Oid,
    published: Oid,
    other: Oid,
    choices: &Choices,
) -> Result<Plan, AppError> {
    let blobs = |c: Oid| -> Result<BTreeMap<String, Oid>, AppError> {
        Ok(store.bundle_blobs(c)?.into_iter().collect())
    };
    let (b, p, o) = (blobs(base)?, blobs(published)?, blobs(other)?);
    let bundles: BTreeSet<String> = b
        .keys()
        .chain(p.keys())
        .chain(o.keys())
        .filter(|id| !(b.get(*id) == p.get(*id) && p.get(*id) == o.get(*id)))
        .cloned()
        .collect();
    let base = read_side(store, base, &b, &bundles)?;
    let published = read_side(store, published, &p, &bundles)?;
    let other = read_side(store, other, &o, &bundles)?;
    // 같은 ID가 둘인 스냅샷은 앱이 만들지 않는다. 누군가 손으로 올린 원본이면 합칠 수 없다고 알린다.
    let merged = aa_merge::merge(&base, &published, &other, choices).map_err(|e| match e {
        aa_merge::MergeError::Invalid { .. } => AppError::DuplicateIds,
    })?;
    Ok(Plan {
        base,
        published,
        other,
        merged,
        bundles,
    })
}

/// 게시할 곳: 올라갈 원격의 주소와, 이 컴퓨터에서 그 원격을 비추는 ref의 공간(`origin`이나 `fork`).
struct Destination {
    url: String,
    space: &'static str,
    place: Place,
}

impl Library {
    /// 지금 브랜치가 올라갈 곳. 연동되지 않았으면 Local. 사본이 필요하면 entry.fork가 있어야 한다.
    pub fn publish_place(&self, key: &str) -> Result<Place, AppError> {
        Ok(self.place(&self.entry(key)?))
    }

    /// 게시할 수 있는 브랜치: 주인이 나인 저장소의 기본 브랜치이거나 내 브랜치(`refs/heads/<b>`가 있는
    /// 것)이고 고칠 수 있어야 한다. 그 밖은 `ReadOnly`, 원격의 같은 브랜치가 통째로 바뀌었으면
    /// `RemoteReplaced`, 바탕의 형식이 새것이면 `NeedsAppUpdate`.
    pub(crate) fn publishable(&self, entry: &RepoEntry, store: &Store) -> Result<Work, AppError> {
        let read_only = || AppError::ReadOnly {
            key: entry.key.clone(),
        };
        let work = self.work(entry, store)?;
        let is_default = work.branch == entry.default_branch;
        let mine = work.base_ref == head_ref(&work.branch);
        if !entry.linked() || !mine || (is_default && !self.owned(entry)) {
            return Err(read_only());
        }
        if work.editable {
            return Ok(work);
        }
        let base = work.base()?;
        if let ManifestFormat::Newer(_) = manifest_format(store, base)? {
            return Err(AppError::NeedsAppUpdate);
        }
        if let Some(remote) = self.remote_of(entry, &work.branch)
            && let Some(remote) = store.tip(&remote)?
            && store.merge_base(base, remote)?.is_none()
        {
            return Err(AppError::RemoteReplaced);
        }
        Err(read_only())
    }

    /// 잠금 없이 먼저 보는 검사. 잠금을 잡은 뒤 `publishable`로 다시 본다.
    pub(crate) fn publishable_entry(&self, key: &str) -> Result<RepoEntry, AppError> {
        let entry = self.entry(key)?;
        let store = Store::open(&self.entry_path(&entry)?)?;
        self.publishable(&entry, &store)?;
        Ok(entry)
    }

    /// 그 브랜치를 올릴 곳. 사본에 올려야 하는데 확인된 사본이 없으면 `None`.
    fn target(&self, entry: &RepoEntry) -> Result<Option<(Destination, String)>, AppError> {
        let place = self.place(entry);
        Ok(match place {
            Place::Fork => match &entry.fork {
                Some(fork) => {
                    let addr = parse_address(fork)
                        .map_err(|_| internal("목록의 사본 주소가 올바르지 않습니다"))?;
                    let target = Destination {
                        url: (self.remote)(&addr),
                        space: FORK,
                        place,
                    };
                    Some((target, addr.owner))
                }
                None => None,
            },
            _ => Some((
                Destination {
                    url: self.remote_url(entry)?,
                    space: ORIGIN,
                    place,
                },
                entry.owner.clone(),
            )),
        })
    }

    pub(crate) fn remote_url(&self, entry: &RepoEntry) -> Result<String, AppError> {
        Ok((self.remote)(&self.entry_addr(entry)?))
    }

    /// 원격의 브랜치 `branch`를 `INCOMING_REF`로 받아 바탕(`base`)과 견준다. 다르면 초안(`draft_ref`, 없으면
    /// 바탕)과 합쳐 본다. 원격에 그 브랜치가 없으면 `remote: None`. 공통 조상이 없으면 `RemoteReplaced`.
    pub(crate) fn fetch_and_plan(
        &self,
        store: &Store,
        base: Oid,
        draft_ref: &str,
        branch: &str,
        url: &str,
        token: Option<&str>,
    ) -> Result<Fetched, AppError> {
        let draft = store.tip(draft_ref)?;
        let fetched = Fetched {
            base,
            draft,
            remote: None,
            merge: None,
        };
        let Some(remote) = store.fetch_branch(url, branch, INCOMING_REF, token)? else {
            return Ok(fetched);
        };
        if remote == base {
            return Ok(Fetched {
                remote: Some(remote),
                ..fetched
            });
        }
        // 매니페스트 없는 원격 끝이면 여기서 `NotAaRepo`로 멈춘다(정한 것 21). 이 검사가 빠져도 합치기의 스냅샷 읽기가 같은 오류를 낸다.
        if let ManifestFormat::Newer(_) = manifest_format(store, remote)? {
            return Err(AppError::NeedsAppUpdate);
        }
        let ancestor = store
            .merge_base(base, remote)?
            .ok_or(AppError::RemoteReplaced)?;
        let plan = merge_onto(
            store,
            ancestor,
            remote,
            draft.unwrap_or(base),
            &Choices::new(),
        )?;
        Ok(Fetched {
            remote: Some(remote),
            merge: Some(plan),
            ..fetched
        })
    }

    /// 원격을 받아 보고 무엇이 올라갈지 계산한다. ref는 `INCOMING_REF`만 바뀐다.
    /// 사본이 아직 없으면 받을 것이 없으므로 처음 게시처럼 고친 것만 보여 준다.
    pub fn publish_preview(&self, key: &str) -> Result<PublishPreview, AppError> {
        self.publishable_entry(key)?;
        let edit_lock = self.edit_lock(key);
        let _serial = lock(&edit_lock);
        let entry = self.entry(key)?;
        let store = Store::open(&self.entry_path(&entry)?)?;
        let work = self.publishable(&entry, &store)?;
        self.preview_locked(&entry, &store, &work)
    }

    /// `publish_preview`의 몸통. 부르는 쪽이 편집 잠금을 잡고 `publishable`로 `work`를 얻었어야 한다.
    pub(crate) fn preview_locked(
        &self,
        entry: &RepoEntry,
        store: &Store,
        work: &Work,
    ) -> Result<PublishPreview, AppError> {
        let base = work.base()?;
        let f = match self.target(entry)? {
            Some((target, _)) => self.fetch_and_plan(
                store,
                base,
                &work.draft_ref,
                &work.branch,
                &target.url,
                None,
            )?,
            None => Fetched {
                base,
                draft: store.tip(&work.draft_ref)?,
                remote: None,
                merge: None,
            },
        };
        let brought = store.tip(&brought_ref(&work.branch))?;
        preview_of(store, &f, brought)
    }

    /// 지금 브랜치를 올린다. 주인이 나인 저장소는 그 저장소에, 남의 저장소는 내 사본에 올린다.
    /// 원격에 그 브랜치가 있고 앞서 있으면 먼저 받아 합친다(겹친 것은 기본값). 없으면(처음 게시이거나
    /// 원격에서 지워졌으면) 초안을, 초안이 없으면 바탕을 그대로 올린다. `refs/aalib/brought/<b>`가 있으면
    /// 올리는 커밋의 둘째 부모로 삼는다.
    ///
    /// 올릴 것이 없으면 `published: false`. 올리기에 실패하면 `INCOMING_REF` 말고는 ref를 바꾸지 않는다.
    /// 올리는 사이 원격이 또 앞서면 처음부터 한 번 더 하고, 그래도 안 되면 `BusyRemote`.
    /// Place가 Fork인데 entry.fork가 없으면 `CopyNeeded`. 올릴 곳의 주인이 `creds.login`이 아니면 `WrongAccount`.
    pub fn publish(
        &self,
        key: &str,
        creds: &Credentials,
        message: &str,
    ) -> Result<PublishOutcome, AppError> {
        self.publish_inner(key, None, creds, message)
    }

    /// `publish`와 같지만 지금 브랜치가 `branch`일 때만 게시한다. 잠금을 잡은 뒤의 지금 브랜치가 다르면
    /// 아무것도 하지 않고 `BranchChanged`(누른 뒤 브랜치가 바뀌었으면 다른 브랜치를 게시하지 않는다).
    pub fn publish_branch(
        &self,
        key: &str,
        branch: &str,
        creds: &Credentials,
        message: &str,
    ) -> Result<PublishOutcome, AppError> {
        self.publish_inner(key, Some(branch), creds, message)
    }

    fn publish_inner(
        &self,
        key: &str,
        branch: Option<&str>,
        creds: &Credentials,
        message: &str,
    ) -> Result<PublishOutcome, AppError> {
        let entry = self.publishable_entry(key)?;
        let (_, owner) = self.target(&entry)?.ok_or(AppError::CopyNeeded)?;
        if !creds.login.eq_ignore_ascii_case(&owner) {
            return Err(AppError::WrongAccount { owner });
        }
        let message = message.trim();
        if message.is_empty() {
            return Err(AppError::InvalidName);
        }
        let edit_lock = self.edit_lock(key);
        let _serial = lock(&edit_lock);
        // 기다리는 사이 지금 브랜치나 사본이 바뀌었을 수 있어 잠금을 잡은 뒤 다시 읽는다.
        let entry = self.entry(key)?;
        if branch.is_some_and(|b| b != entry.current) {
            return Err(AppError::BranchChanged);
        }
        let store = Store::open(&self.entry_path(&entry)?)?;
        let work = self.publishable(&entry, &store)?;
        let (target, owner) = self.target(&entry)?.ok_or(AppError::CopyNeeded)?;
        if !creds.login.eq_ignore_ascii_case(&owner) {
            return Err(AppError::WrongAccount { owner });
        }
        let base = work.base()?;
        let brought = store.tip(&brought_ref(&work.branch))?;
        let outcome = |published: bool, merged: bool, conflicts: usize| PublishOutcome {
            published,
            merged,
            conflicts,
            branch: work.branch.clone(),
            place: target.place,
        };
        let mut retried = false;
        loop {
            let f = self.fetch_and_plan(
                &store,
                base,
                &work.draft_ref,
                &work.branch,
                &target.url,
                Some(creds.token()),
            )?;
            let conflicts = f.merge.as_ref().map_or(0, |p| p.merged.conflicts.len());
            let commit = match next_step(&store, &f, brought)? {
                Step::Nothing => return Ok(outcome(false, false, 0)),
                Step::Settle(remote) => {
                    // 합친 결과가 원격과 같다(고친 것이 이미 원격에 있다). 올릴 것은 없지만
                    // 새로고침처럼 바탕을 원격으로 옮기고 초안을 지워, 고친 것이 남아 보이지 않게 한다.
                    // 아직 아무것도 올리지 않았으므로 실패하면 되돌린다.
                    self.settle(key, &store, &work, (f.base, f.draft), remote, None)?;
                    return Ok(outcome(false, true, conflicts));
                }
                Step::PushAsIs(commit) => commit,
                Step::Commit {
                    source,
                    parents,
                    changes,
                } => {
                    store.commit_changes(source, &parents, &changes, &creds.signature(), message)?
                }
            };
            match store.push_commit(&target.url, commit, &work.branch, creds.token()) {
                Ok(()) => {
                    self.adopt_pushed(key, &store, &work, target.space, commit)?;
                    return Ok(outcome(true, f.merge.is_some(), conflicts));
                }
                Err(GitError::NotFastForward) if !retried => retried = true,
                Err(e) => return Err(push_error(e)),
            }
        }
    }

    /// 올리기에 성공한 뒤: 실행 취소 목록을 비우고, 초안과 바탕(`refs/heads/<b>`)을 올린 커밋으로 옮기고,
    /// 원격의 브랜치(`refs/remotes/<space>/<b>`)와 원격에서 본 표시(`refs/aalib/pushed/<b>`)도 맞추고, 초안과
    /// 가져온 기본 브랜치(`refs/aalib/brought/<b>`)를 지운 뒤 색인을 맞춘다. 원격에는 이미 그
    /// 커밋이 있으므로 어느 단계가 실패해도 ref를 되돌리지 않는다. 되돌리면 이미 게시된 변경이 다시 초안으로
    /// 보이게 된다.
    ///
    /// 초안을 먼저 올린 커밋으로 옮기는 까닭: 합쳐서 올렸으면 옛 초안의 트리에는 원격에서 받은 변경이 없다.
    /// 바탕만 옮기고 옛 초안이 남으면 다음 게시가 그 트리를 원격 위에 올려 다른 기기의 변경을 되돌린다.
    /// 단계마다 실패했을 때 남는 모습:
    /// - 초안 옮기기: 바탕도 초안도 그대로다. 다음 게시나 새로고침이 원격(올린 커밋)을 받아 옛 초안과
    ///   합치면 결과가 원격과 같으므로 바탕을 원격으로 옮기고 초안을 지운다.
    /// - 바탕 옮기기, 초안 지우기: 남은 초안은 올린 커밋이라 트리가 원격과 같다. 다음 게시는 올릴 것이
    ///   없고(바탕을 못 옮겼으면 원격을 받아 합친 결과가 원격과 같아 바탕을 옮기고 초안을 지운다),
    ///   남은 초안은 서고를 열 때 지워진다. 색인은 아래처럼 다시 맞춰진다.
    /// - 가져온 것 지우기: 다음 게시가 그것을 한 번 더 둘째 부모로 삼을 뿐 내용은 바뀌지 않는다.
    fn adopt_pushed(
        &self,
        key: &str,
        store: &Store,
        work: &Work,
        space: &str,
        commit: Oid,
    ) -> Result<(), AppError> {
        // 실행 취소 단계는 옛 바탕 위의 초안이므로 버린다. ref를 하나라도 옮기기 전에 버려,
        // 실패해도 옛 초안으로 되돌아가는 단계가 남지 않게 한다.
        self.forget_branch_history(key, &work.branch);
        store.force_ref(&work.draft_ref, commit)?;
        store.force_ref(&work.base_ref, commit)?;
        store.force_ref(&remote_ref(space, &work.branch), commit)?;
        store.force_ref(&pushed_ref(&work.branch), commit)?;
        store.delete_ref(&work.draft_ref)?;
        store.delete_ref(&brought_ref(&work.branch))?;
        // 색인이 실패해도 ref는 그대로 둔다. 색인은 캐시라 다음 편집의 `ensure_synced`나 서고를 열 때의
        // `reindex`가 작업 커밋(초안이 없으면 바탕)에 다시 맞춘다.
        if self.is_current(key, work) {
            self.index().sync(key, store, commit)?;
        }
        Ok(())
    }

    /// 그 브랜치가 지금 보는 브랜치인가. 색인은 지금 브랜치만 담는다.
    pub(crate) fn is_current(&self, key: &str, work: &Work) -> bool {
        self.entry(key).is_ok_and(|e| e.current == work.branch)
    }

    /// 아직 아무것도 올리지 않은 때 쓴다.
    /// 바탕을 `main`으로, 초안을 `draft`로(트리가 `main`과 같으면 지운다) 옮기고 색인을 맞춘 뒤
    /// 그 브랜치의 실행 취소 목록을 비운다. 색인이 실패하면 두 ref를 `prev`로 되돌린다.
    pub(crate) fn settle(
        &self,
        key: &str,
        store: &Store,
        work: &Work,
        prev: (Oid, Option<Oid>),
        main: Oid,
        draft: Option<Oid>,
    ) -> Result<(), AppError> {
        let (base_ref, draft_ref) = (work.base_ref.as_str(), work.draft_ref.as_str());
        let draft = match draft {
            Some(d) if store.tree_of(d)? != store.tree_of(main)? => Some(d),
            _ => None,
        };
        let moved = store.force_ref(base_ref, main).and_then(|()| match draft {
            Some(d) => store.force_ref(draft_ref, d),
            None => store.delete_ref(draft_ref),
        });
        let synced = match moved {
            Ok(()) if !self.is_current(key, work) => Ok(()),
            Ok(()) => self
                .index()
                .sync(key, store, draft.unwrap_or(main))
                .map(|_| ())
                .map_err(|e| e.to_string()),
            Err(e) => Err(e.to_string()),
        };
        if let Err(first) = synced {
            let restored = store
                .force_ref(base_ref, prev.0)
                .and_then(|()| match prev.1 {
                    Some(d) => store.force_ref(draft_ref, d),
                    None => store.delete_ref(draft_ref),
                });
            return Err(match restored {
                Ok(()) => internal(first),
                Err(r) => internal(format!("ref 옮기기 실패: {first}; 되돌리기도 실패: {r}")),
            });
        }
        self.forget_branch_history(key, &work.branch);
        Ok(())
    }

    /// 새로고침에 성공했다고 적는다. `format`이 `None`이면(빈 원격) 지난 형식을 그대로 둔다.
    pub(crate) fn mark_refreshed(&self, key: &str, format: Option<u32>) -> Result<(), AppError> {
        let at = now();
        lock(&self.registry).update(key, |e| {
            e.refreshed_at = Some(at);
            if format.is_some() {
                e.format = format;
            }
            e.last_error = None;
        })
    }
}

/// 받아 본 상태에서 게시가 할 일.
enum Step {
    /// 올릴 것이 없다.
    Nothing,
    /// 합친 결과가 원격(`Oid`)과 같다. 올리지 않고 바탕을 원격으로 옮긴다.
    Settle(Oid),
    /// 원격에 없는 브랜치에 바탕을 그대로 올린다.
    PushAsIs(Oid),
    /// `source`의 트리에 `changes`를 더한 커밋을 `parents` 위에 만들어 올린다.
    Commit {
        source: Oid,
        parents: Vec<Oid>,
        changes: Vec<FileChange>,
    },
}

/// `brought`(가져온 기본 브랜치)를 `first` 위에 만들 커밋의 둘째 부모로 삼을지. 이미 `first`의 조상이면
/// (원격이나 바탕에 이미 들어 있으면) 삼지 않는다.
pub(crate) fn second_parent(
    store: &Store,
    brought: Option<Oid>,
    first: Oid,
) -> Result<Option<Oid>, AppError> {
    match brought {
        Some(b) if store.merge_base(b, first)? != Some(b) => Ok(Some(b)),
        _ => Ok(None),
    }
}

/// 게시와 미리보기가 같은 판단을 하도록 둘 다 이것을 쓴다.
/// - 원격에 그 브랜치가 없으면(처음 게시, 지워짐) 고친 것도 가져온 것도 없을 때 바탕을 그대로 올린다.
/// - 원격이 바탕과 같으면 고친 것도 가져온 것도 없을 때 올릴 것이 없다.
/// - 원격이 앞서 있으면 합친 결과를 원격 위에 올린다. 결과가 원격과 같고 가져온 것도 없으면 `Settle`.
fn next_step(store: &Store, f: &Fetched, brought: Option<Oid>) -> Result<Step, AppError> {
    let commit =
        |source: Oid, first: Oid, extra: Option<Oid>, changes: Vec<FileChange>| Step::Commit {
            source,
            parents: std::iter::once(first).chain(extra).collect(),
            changes,
        };
    Ok(match (&f.merge, f.remote) {
        (None, remote) => {
            let draft = match f.draft {
                Some(d) if store.tree_of(d)? != store.tree_of(f.base)? => Some(d),
                _ => None,
            };
            match (draft, second_parent(store, brought, f.base)?) {
                (None, None) if remote.is_none() => Step::PushAsIs(f.base),
                (None, None) => Step::Nothing,
                (draft, extra) => commit(draft.unwrap_or(f.base), f.base, extra, Vec::new()),
            }
        }
        (Some(plan), remote) => {
            let remote = remote.ok_or_else(|| internal("합친 원격의 끝이 없습니다"))?;
            let changes = plan.changes()?;
            let extra = second_parent(store, brought, remote)?;
            if changes.is_empty() && extra.is_none() {
                Step::Settle(remote)
            } else {
                commit(remote, remote, extra, changes)
            }
        }
    })
}

/// 받아 본 상태에서 게시 창의 미리보기를 만든다.
pub(crate) fn preview_of(
    store: &Store,
    f: &Fetched,
    brought: Option<Oid>,
) -> Result<PublishPreview, AppError> {
    let publishes = matches!(
        next_step(store, f, brought)?,
        Step::PushAsIs(_) | Step::Commit { .. }
    );
    let summary = |old: &Snapshot, new: &Snapshot| {
        SummaryView::from(aa_merge::summarize(&aa_merge::diff(old, new)))
    };
    Ok(match &f.merge {
        None => {
            let outgoing = match f.draft {
                Some(draft) => {
                    let (old, new) = partial_snapshots(store, Some(f.base), draft)?;
                    summary(&old, &new)
                }
                None => SummaryView::from(aa_merge::Summary::default()),
            };
            PublishPreview {
                outgoing,
                incoming: None,
                conflicts: Vec::new(),
                cleanups: 0,
                publishes,
            }
        }
        Some(plan) => {
            let remote = f
                .remote
                .ok_or_else(|| internal("합친 원격의 끝이 없습니다"))?;
            let (old, new) = partial_snapshots(store, Some(f.base), remote)?;
            PublishPreview {
                outgoing: summary(&plan.published, &plan.merged.snapshot),
                incoming: Some(summary(&old, &new)),
                conflicts: plan.conflict_views(),
                cleanups: plan.merged.cleanups.len(),
                publishes,
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::edit::EditOp;
    use aa_format::Manifest;
    use std::time::Duration;

    const MAIN: &str = "refs/heads/main";

    /// file:// 원격 `me/lib`(커밋 하나)을 내 저장소로 받은 서고와 원격 경로.
    fn mine() -> (tempfile::TempDir, Library, std::path::PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let remote = dir.path().join("remote/me/lib.git");
        std::fs::create_dir_all(&remote).unwrap();
        let store = Store::init_bare(&remote).unwrap();
        store.set_head(MAIN).unwrap();
        let snap = Snapshot {
            manifest: Manifest::new("서고"),
            folders: Vec::new(),
            bundles: Vec::new(),
        };
        store
            .commit_snapshot(MAIN, &[], &snap, &crate::local::local_signature(), "처음")
            .unwrap();
        let url = format!("file://{}", remote.display());
        let me = crate::account::Me {
            login: "me".into(),
            id: 7,
        };
        let lib = Library::open_with(
            &dir.path().join("data"),
            Some(me),
            Box::new(move |_| url.clone()),
        )
        .unwrap();
        lib.subscribe("me/lib").unwrap();
        (dir, lib, remote)
    }

    fn remote_tip(remote: &std::path::Path) -> Oid {
        Store::open(remote).unwrap().tip(MAIN).unwrap().unwrap()
    }

    #[test]
    fn publish_waits_for_a_running_edit() {
        let (_dir, lib, remote) = mine();
        lib.edit(
            "me/lib",
            EditOp::CreateBundle {
                parent: None,
                title: "새 묶음".into(),
            },
        )
        .unwrap();
        let before = remote_tip(&remote);
        let creds = Credentials::new("me", 7, "t");
        let edit_lock = lib.edit_lock("me/lib");
        let running = lock(&edit_lock);
        std::thread::scope(|s| {
            let publishing = s.spawn(|| lib.publish("me/lib", &creds, "게시"));
            std::thread::sleep(Duration::from_millis(150));
            // 편집이 잡고 있는 동안은 올리지 않았다
            assert!(!publishing.is_finished());
            assert_eq!(remote_tip(&remote), before);
            drop(running);
            assert!(publishing.join().unwrap().unwrap().published);
        });
        assert_ne!(remote_tip(&remote), before);
    }

    #[test]
    fn refresh_of_mine_waits_for_a_running_edit() {
        let (_dir, lib, _remote) = mine();
        let edit_lock = lib.edit_lock("me/lib");
        let running = lock(&edit_lock);
        std::thread::scope(|s| {
            let refreshing = s.spawn(|| lib.refresh("me/lib"));
            std::thread::sleep(Duration::from_millis(150));
            assert!(!refreshing.is_finished());
            drop(running);
            refreshing.join().unwrap().unwrap();
        });
    }
}
