//! 받은 제안: 마지막 목록(`inbox.json`, 형식 1), 내용 받기, 검토, 수락.
//!
//! GitHub에서 제안 목록을 받고 제안을 닫거나 답변을 남기는 것은 셸이 한다. 여기서는 셸이 넘긴 목록을
//! 적어 두고(`set_inbox`), 제안의 내용을 git으로 `refs/aalib/pull/<n>`에 받고(`fetch_incoming`), 기본
//! 브랜치에 합친 결과를 보여 주고(`review`), 두 부모의 커밋으로 기본 브랜치에 올린다(`accept`).
//!
//! "전"은 `refs/remotes/origin/<기본>`(`fetch_incoming`이 받은 끝)이고 "후"는 전과 제안의 끝을 공통
//! 조상에서 합친 결과다(`published` = 전, `other` = 제안). 내 게시하지 않은 변경(초안)은 어느 쪽에도
//! 넣지 않는다.

use crate::account::Credentials;
use crate::error::{AppError, push_error};
use crate::history::{find_entry, located};
use crate::library::{Library, ManifestFormat, internal, lock, manifest_format};
use crate::pending::describe;
use crate::publish::{INCOMING_REF, Plan, field_name, merge_onto, resolution_name};
use crate::refs::{ORIGIN, pull_ref, remote_ref};
use crate::registry::RepoEntry;
use crate::view::{
    AcceptOutcome, ChangeView, Choice, ChoiceKey, Incoming, ItemAt, Located, ReviewConflict,
    ReviewGroup, ReviewView, SummaryView,
};
use aa_format::{Bundle, Folder, Snapshot};
use aa_git::{GitError, Oid, Store};
use aa_merge::{Choices, ConflictKey, Field, Resolution, Target};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};

const VERSION: u32 = 1;

#[derive(Deserialize)]
struct Header {
    version: u32,
}

#[derive(Serialize, Deserialize)]
struct FileData {
    version: u32,
    /// 저장소 키마다 마지막으로 받은 목록.
    repos: BTreeMap<String, Vec<Incoming>>,
}

/// `inbox.json`. 바꿀 때마다 바로 쓰고, 쓰기에 성공한 뒤에만 메모리를 바꾼다.
pub(crate) struct Inbox {
    path: PathBuf,
    repos: BTreeMap<String, Vec<Incoming>>,
}

impl Inbox {
    /// 파일이 없으면 빈 목록. 해석할 수 없으면(형식이 다른 것 포함) `inbox.json.broken-<유닉스 초>`로
    /// 옮겨 두고 빈 목록으로 시작한다. 더 새로운 형식이면 `Internal`이고 파일은 그대로 둔다.
    pub(crate) fn load(path: &Path) -> Result<Inbox, AppError> {
        let empty = || Inbox {
            path: path.to_path_buf(),
            repos: BTreeMap::new(),
        };
        let bytes = match std::fs::read(path) {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(empty()),
            Err(e) => return Err(internal(e)),
        };
        if let Ok(header) = serde_json::from_slice::<Header>(&bytes)
            && header.version > VERSION
        {
            return Err(internal(format!(
                "inbox.json 형식 {}은(는) 너무 새롭습니다",
                header.version
            )));
        }
        match serde_json::from_slice::<FileData>(&bytes) {
            Ok(data) if data.version == VERSION => Ok(Inbox {
                path: path.to_path_buf(),
                repos: data.repos,
            }),
            _ => {
                crate::settings::move_aside(path)?;
                Ok(empty())
            }
        }
    }

    fn get(&self, key: &str) -> Vec<Incoming> {
        self.repos.get(key).cloned().unwrap_or_default()
    }

    /// 그 저장소의 목록을 `items`로 바꾼다(비었으면 지운다). 바뀐 것이 없으면 파일을 건드리지 않는다.
    fn replace(&mut self, key: &str, items: Vec<Incoming>) -> Result<(), AppError> {
        let mut next = self.repos.clone();
        if items.is_empty() {
            next.remove(key);
        } else {
            next.insert(key.to_string(), items);
        }
        if next == self.repos {
            return Ok(());
        }
        let data = FileData {
            version: VERSION,
            repos: next,
        };
        // 같은 폴더의 임시 파일에 쓴 뒤 이름을 바꿔 덮는다.
        crate::settings::save_settings(
            &self.path,
            &serde_json::to_value(&data).map_err(internal)?,
        )?;
        self.repos = data.repos;
        Ok(())
    }
}

/// 화면이 준 키를 병합의 키로. 모르는 대상이나 필드, ID나 extra 이름이 빠진 키는 `Internal`.
fn conflict_key(k: &ChoiceKey) -> Result<ConflictKey, AppError> {
    let id = || {
        k.id.clone()
            .ok_or_else(|| internal(format!("{} 대상에 ID가 없습니다", k.target)))
    };
    let target = match k.target.as_str() {
        "manifest" => Target::Manifest,
        "folder" => Target::Folder(id()?),
        "bundle" => Target::Bundle(id()?),
        "item" => Target::Item(id()?),
        other => return Err(internal(format!("모르는 대상: {other}"))),
    };
    let field = match k.field.as_str() {
        "body" => Field::Body,
        "title" => Field::Title,
        "tags" => Field::Tags,
        "name" => Field::Name,
        "parent" => Field::Parent,
        "source" => Field::Source,
        "description" => Field::Description,
        "language" => Field::Language,
        "existence" => Field::Existence,
        "extra" => Field::Extra(
            k.extra
                .clone()
                .ok_or_else(|| internal("extra 필드에 이름이 없습니다"))?,
        ),
        other => return Err(internal(format!("모르는 필드: {other}"))),
    };
    Ok(ConflictKey { target, field })
}

/// 병합의 키를 화면의 키로.
fn choice_key(k: &ConflictKey) -> ChoiceKey {
    let (target, id) = match &k.target {
        Target::Manifest => ("manifest", None),
        Target::Folder(id) => ("folder", Some(id.clone())),
        Target::Bundle(id) => ("bundle", Some(id.clone())),
        Target::Item(id) => ("item", Some(id.clone())),
    };
    ChoiceKey {
        target: target.into(),
        id,
        field: field_name(&k.field).into(),
        extra: match &k.field {
            Field::Extra(name) => Some(name.clone()),
            _ => None,
        },
    }
}

fn resolution_of(name: &str) -> Result<Resolution, AppError> {
    Ok(match name {
        "published" => Resolution::Published,
        "other" => Resolution::Other,
        "keep_both" => Resolution::KeepBoth,
        "delete" => Resolution::Delete,
        "keep" => Resolution::Keep,
        other => return Err(internal(format!("모르는 해결: {other}"))),
    })
}

/// 고른 해결을 병합의 선택으로. 그 필드에 허용되지 않는 해결은 `Internal`.
fn parse_choices(choices: &[Choice]) -> Result<Choices, AppError> {
    let mut out = Choices::new();
    for c in choices {
        let key = conflict_key(&c.key)?;
        let resolution = resolution_of(&c.resolution)?;
        if !key.field.allowed().contains(&resolution) {
            return Err(internal(format!(
                "{} 필드에는 {}을(를) 고를 수 없습니다",
                c.key.field, c.resolution
            )));
        }
        out.insert(key, resolution);
    }
    Ok(out)
}

/// 기본 브랜치의 끝(`base`)에 제안의 끝(`head`)을 합쳐 본다. 제안의 끝에 매니페스트가 없으면 `NotAaRepo`,
/// 형식이 새것이면 `NeedsAppUpdate`, 공통 조상이 없으면 `RemoteReplaced`.
fn plan_review(store: &Store, base: Oid, head: Oid, choices: &Choices) -> Result<Plan, AppError> {
    if let ManifestFormat::Newer(_) = manifest_format(store, head)? {
        return Err(AppError::NeedsAppUpdate);
    }
    let ancestor = store
        .merge_base(base, head)?
        .ok_or(AppError::RemoteReplaced)?;
    merge_onto(store, ancestor, base, head, choices)
}

/// 전과 후의 차이를 `pending`과 같은 모양으로.
fn review_changes_of(plan: &Plan) -> (Vec<ChangeView>, aa_merge::Summary) {
    let (before, after) = (&plan.published, &plan.merged.snapshot);
    let changes = aa_merge::diff(before, after);
    let summary = aa_merge::summarize(&changes);
    (describe(&changes, before, after).0, summary)
}

/// 최상위부터 `id` 폴더까지의 이름. 고리가 있으면 거기서 멈춘다.
fn folder_path(folders: &HashMap<&str, &Folder>, id: &str) -> Vec<String> {
    let mut names = Vec::new();
    let mut seen = HashSet::new();
    let mut next = Some(id);
    while let Some(id) = next
        && seen.insert(id)
        && let Some(f) = folders.get(id)
    {
        names.push(f.name.clone());
        next = f.parent.as_deref();
    }
    names.reverse();
    names
}

/// 변경을 묶음마다 센다. 이름과 폴더는 후의 것, 없으면(지운 묶음) 전의 것을 쓴다.
fn groups_of(views: &[ChangeView], before: &Snapshot, after: &Snapshot) -> Vec<ReviewGroup> {
    let mut counts: BTreeMap<&str, usize> = BTreeMap::new();
    for v in views {
        *counts.entry(v.group()).or_default() += 1;
    }
    let bundles: HashMap<&str, &Bundle> = before
        .bundles
        .iter()
        .chain(&after.bundles)
        .map(|b| (b.meta.id.as_str(), b))
        .collect();
    let folders: HashMap<&str, &Folder> = before
        .folders
        .iter()
        .chain(&after.folders)
        .map(|f| (f.id.as_str(), f))
        .collect();
    let mut out: Vec<ReviewGroup> = counts
        .into_iter()
        .map(|(id, count)| {
            let bundle = bundles.get(id);
            ReviewGroup {
                id: id.to_string(),
                title: bundle.map(|b| b.meta.title.clone()).unwrap_or_default(),
                path: bundle
                    .and_then(|b| b.meta.parent.as_deref())
                    .map(|p| folder_path(&folders, p))
                    .unwrap_or_default(),
                count,
            }
        })
        .collect();
    out.sort_by(|a, b| (&a.path, &a.title, &a.id).cmp(&(&b.path, &b.title, &b.id)));
    out
}

/// 스냅샷에서 항목을 찾는다. `bundle`에서 먼저 찾고, 없으면(옮겨졌으면) 다른 묶음에서 찾는다.
fn find_located(s: &Snapshot, bundle: &str, id: &str) -> Option<Located> {
    s.bundles
        .iter()
        .find(|b| b.meta.id == bundle)
        .and_then(|b| {
            b.entries
                .iter()
                .find(|e| e.id() == id)
                .map(|e| located(b, e))
        })
        .or_else(|| find_entry(&s.bundles, id).map(|(b, e)| located(b, e)))
}

/// 받아 둔 제안 내용의 ref가 놓이는 곳(`refs/aalib/pull/<n>`).
const PULL_PREFIX: &str = "refs/aalib/pull/";

impl Library {
    /// 받은 제안을 볼 수 있는 저장소: 연동돼 있고 주인이 나이거나 쓸 권한이 확인됐다. 아니면 `NoPermission`.
    fn reviewable(&self, key: &str) -> Result<RepoEntry, AppError> {
        let entry = self.entry(key)?;
        if !(entry.linked() && (self.owned(&entry) || entry.can_push == Some(true))) {
            return Err(AppError::NoPermission);
        }
        Ok(entry)
    }

    /// 그 제안의 내용을 받아 비교해 볼 수 있다: 받은 제안을 볼 수 있는 저장소이거나, 이 서랍에서 그 저장소로
    /// 보낸 제안이다(보낸 쪽은 보기만 한다). 아니면 `NoPermission`.
    fn viewable(&self, key: &str, number: u64) -> Result<RepoEntry, AppError> {
        match self.reviewable(key) {
            Err(AppError::NoPermission) if self.sent_here(key, number) => {
                let entry = self.entry(key)?;
                if entry.linked() {
                    Ok(entry)
                } else {
                    Err(AppError::NoPermission)
                }
            }
            r => r,
        }
    }

    /// 이 서랍에서 그 저장소로 보낸 제안의 번호다.
    pub fn sent_here(&self, key: &str, number: u64) -> bool {
        self.sent()
            .iter()
            .any(|p| p.key == key && p.number == number)
    }

    /// 셸이 GitHub에서 받은 목록으로 바꾼다. 같은 번호의 같은 끝에 적어 둔 `unreadable`은 남긴다.
    /// 목록에서 빠진 제안의 받아 둔 내용(`refs/aalib/pull/<n>`)은 지운다(지우지 못해도 오류를 내지 않는다.
    /// 다음 목록이 다시 지운다). 모르는 저장소면 `UnknownRepo`.
    pub fn set_inbox(&self, key: &str, items: Vec<Incoming>) -> Result<(), AppError> {
        // 잠금 순서는 `drop_incoming`과 같다: 편집 잠금, 그다음 목록의 잠금.
        let edit_lock = self.edit_lock(key);
        let _serial = lock(&edit_lock);
        // 목록의 잠금을 잡은 채 저장소를 확인한다. 해제는 등록에서 뺀 뒤 목록을 지우므로 해제한 저장소의
        // 목록이 남지 않는다.
        let mut inbox = lock(&self.received);
        let entry = self.entry(key)?;
        let old = inbox.get(key);
        let items: Vec<Incoming> = items
            .into_iter()
            .map(|mut i| {
                i.unreadable |= old
                    .iter()
                    .any(|o| o.number == i.number && o.head_sha == i.head_sha && o.unreadable);
                i
            })
            .collect();
        let mut kept: HashSet<u64> = items.iter().map(|i| i.number).collect();
        inbox.replace(key, items)?;
        drop(inbox);
        // 보낸 제안을 보려고 받아 둔 내용은 받은 목록에 없어도 둔다.
        kept.extend(
            self.sent()
                .into_iter()
                .filter(|p| p.key == key)
                .map(|p| p.number),
        );
        let Ok(store) = self.entry_path(&entry).and_then(|p| Ok(Store::open(&p)?)) else {
            return Ok(());
        };
        for (name, _) in store.refs_under(PULL_PREFIX).unwrap_or_default() {
            if let Ok(number) = name.parse::<u64>()
                && !kept.contains(&number)
            {
                let _ = store.delete_ref(&pull_ref(number));
            }
        }
        Ok(())
    }

    /// 그 저장소의 마지막 목록. 없으면 빈 목록.
    pub fn inbox(&self, key: &str) -> Vec<Incoming> {
        lock(&self.received).get(key)
    }

    pub(crate) fn inbox_count(&self, key: &str) -> usize {
        lock(&self.received).repos.get(key).map_or(0, Vec::len)
    }

    /// 앱에서 검토할 수 없다고 적는다. 목록에 없는 번호면 아무것도 하지 않는다.
    pub fn mark_unreadable(&self, key: &str, number: u64) -> Result<(), AppError> {
        let mut inbox = lock(&self.received);
        self.entry(key)?;
        let mut items = inbox.get(key);
        match items.iter_mut().find(|i| i.number == number) {
            Some(i) if !i.unreadable => i.unreadable = true,
            _ => return Ok(()),
        }
        inbox.replace(key, items)
    }

    /// 목록에서 빼고 받아 둔 내용(`refs/aalib/pull/<n>`)을 지운다.
    pub fn drop_incoming(&self, key: &str, number: u64) -> Result<(), AppError> {
        self.entry(key)?;
        let edit_lock = self.edit_lock(key);
        let _serial = lock(&edit_lock);
        let entry = self.entry(key)?;
        let store = Store::open(&self.entry_path(&entry)?)?;
        self.drop_incoming_locked(key, &store, number)
    }

    /// `drop_incoming`의 몸통. 부르는 쪽이 편집 잠금을 잡고 있어야 한다.
    /// ref를 먼저 지운다. 지우지 못하면 목록을 그대로 두고 오류를 내므로, 목록에서 뺀 것에 오류를 내지 않는다.
    fn drop_incoming_locked(&self, key: &str, store: &Store, number: u64) -> Result<(), AppError> {
        store.delete_ref(&pull_ref(number))?;
        let mut inbox = lock(&self.received);
        let mut items = inbox.get(key);
        items.retain(|i| i.number != number);
        inbox.replace(key, items)
    }

    /// 그 저장소의 목록을 지운다(해제, 처음 게시로 키가 바뀔 때).
    pub(crate) fn forget_inbox(&self, key: &str) -> Result<(), AppError> {
        lock(&self.received).replace(key, Vec::new())
    }

    /// 제안의 내용과 기본 브랜치의 지금 끝을 받는다. 받은 끝이 `expect_head`가 아니면 `ProposalChanged`이고,
    /// 이때는 받아 둔 내용(`refs/aalib/pull/<n>`)과 기본 브랜치를 바꾸지 않는다(`INCOMING_REF`만 바뀐다).
    /// 원격에 그 제안이 없으면 `ProposalClosed`.
    pub fn fetch_incoming(
        &self,
        key: &str,
        number: u64,
        expect_head: &str,
        token: Option<&str>,
    ) -> Result<(), AppError> {
        self.viewable(key, number)?;
        let edit_lock = self.edit_lock(key);
        let _serial = lock(&edit_lock);
        let entry = self.viewable(key, number)?;
        let store = Store::open(&self.entry_path(&entry)?)?;
        let url = self.remote_url(&entry)?;
        // 검토해 둔 것을 덮지 않도록 먼저 임시 ref로 받아 견준다.
        let head = store
            .fetch_pull(&url, number, INCOMING_REF, token)?
            .ok_or(AppError::ProposalClosed)?;
        if !head.to_string().eq_ignore_ascii_case(expect_head.trim()) {
            return Err(AppError::ProposalChanged);
        }
        let default = entry.default_branch.as_str();
        let origin = remote_ref(ORIGIN, default);
        store
            .fetch_branch(&url, default, &origin, token)?
            .ok_or_else(|| internal("기본 브랜치가 원격에 없습니다"))?;
        store.force_ref(&pull_ref(number), head)?;
        // 주인이 남인 저장소의 기본 브랜치는 받은 끝을 그대로 읽으므로, 보고 있으면 색인을 맞춘다.
        // ref는 이미 바뀌었으므로 맞추지 못해도 오류를 내지 않는다(다음 열기나 새로고침이 맞춘다).
        if entry.current == default {
            let _ = self.sync_origin_default(key, &store, &entry, &origin);
        }
        Ok(())
    }

    /// 지금 브랜치가 `origin`(받은 기본 브랜치)을 그대로 읽으면 색인을 맞춘다.
    fn sync_origin_default(
        &self,
        key: &str,
        store: &Store,
        entry: &RepoEntry,
        origin: &str,
    ) -> Result<(), AppError> {
        let work = self.work(entry, store)?;
        if work.base_ref == origin
            && let Some(tip) = work.tip(store)?
            && let ManifestFormat::Known(_) = manifest_format(store, tip)?
        {
            self.ensure_synced(key, store, &work)?;
        }
        Ok(())
    }

    /// `heads`의 커밋마다: 이 컴퓨터에 있고 `refs/remotes/origin/<기본 브랜치>`에 들어 있으면(같거나 조상) `true`.
    /// 읽을 수 없는 값, 없는 커밋은 `false`(오류로 만들지 않는다). 기본 브랜치를 아직 받지 않았으면 모두 `false`.
    pub fn included_in_default(&self, key: &str, heads: &[String]) -> Result<Vec<bool>, AppError> {
        let entry = self.reviewable(key)?;
        let store = Store::open(&self.entry_path(&entry)?)?;
        let Some(base) = store.tip(&remote_ref(ORIGIN, &entry.default_branch))? else {
            return Ok(vec![false; heads.len()]);
        };
        Ok(heads
            .iter()
            .map(|h| {
                Oid::from_str(h.trim())
                    .ok()
                    .is_some_and(|oid| store.is_ancestor(oid, base).unwrap_or(false))
            })
            .collect())
    }

    /// 받아 둔 제안의 끝과 기본 브랜치의 끝. 받지 않았으면 `Internal`.
    fn review_tips(&self, key: &str, number: u64) -> Result<(Store, Oid, Oid), AppError> {
        self.viewable(key, number)?;
        let edit_lock = self.edit_lock(key);
        let _serial = lock(&edit_lock);
        let entry = self.viewable(key, number)?;
        let store = Store::open(&self.entry_path(&entry)?)?;
        let head = store
            .tip(&pull_ref(number))?
            .ok_or_else(|| internal("제안의 내용을 아직 받지 않았습니다"))?;
        let base = store
            .tip(&remote_ref(ORIGIN, &entry.default_branch))?
            .ok_or_else(|| internal("기본 브랜치를 아직 받지 않았습니다"))?;
        Ok((store, head, base))
    }

    /// 받아 둔 제안을 기본 브랜치에 합친 결과. 바뀐 묶음만 읽는다.
    fn reviewed(
        &self,
        key: &str,
        number: u64,
        choices: &[Choice],
    ) -> Result<(Oid, Oid, Plan), AppError> {
        let choices = parse_choices(choices)?;
        let (store, head, base) = self.review_tips(key, number)?;
        let plan = plan_review(&store, base, head, &choices)?;
        Ok((head, base, plan))
    }

    /// 검토: 기본 브랜치(전)와 합친 결과(후)의 차이를 묶음마다 센 것과 겹친 것.
    pub fn review(
        &self,
        key: &str,
        number: u64,
        choices: &[Choice],
    ) -> Result<ReviewView, AppError> {
        let (head, base, plan) = self.reviewed(key, number, choices)?;
        let (views, summary) = review_changes_of(&plan);
        let conflicts = plan
            .merged
            .conflicts
            .iter()
            .zip(plan.conflict_views())
            .map(|(c, v)| ReviewConflict {
                key: choice_key(&c.key),
                label: v.label,
                resolution: v.resolution,
                options: c
                    .key
                    .field
                    .allowed()
                    .iter()
                    .map(|r| resolution_name(r).to_string())
                    .collect(),
            })
            .collect();
        Ok(ReviewView {
            number,
            head: head.to_string(),
            base: base.to_string(),
            summary: SummaryView::from(summary),
            total: views.len(),
            groups: groups_of(&views, &plan.published, &plan.merged.snapshot),
            conflicts,
        })
    }

    /// 한 무리(`ReviewGroup.id`)의 변경만.
    pub fn review_changes(
        &self,
        key: &str,
        number: u64,
        choices: &[Choice],
        group: &str,
    ) -> Result<Vec<ChangeView>, AppError> {
        let (_, _, plan) = self.reviewed(key, number, choices)?;
        let (views, _) = review_changes_of(&plan);
        Ok(views.into_iter().filter(|v| v.group() == group).collect())
    }

    /// 항목 하나의 전과 후. 바뀐 묶음 안에서만 찾는다. 어느 쪽에도 없으면 `UnknownEntry`.
    pub fn review_item(
        &self,
        key: &str,
        number: u64,
        choices: &[Choice],
        bundle: &str,
        id: &str,
    ) -> Result<ItemAt, AppError> {
        let (_, _, plan) = self.reviewed(key, number, choices)?;
        let before = find_located(&plan.published, bundle, id);
        let after = find_located(&plan.merged.snapshot, bundle, id);
        if before.is_none() && after.is_none() {
            return Err(AppError::UnknownEntry {
                key: key.into(),
                bundle: bundle.into(),
                entry: id.into(),
            });
        }
        Ok(ItemAt { before, after })
    }

    /// 주인이 나인 저장소는 그 계정으로만 수락한다(`WrongAccount`).
    fn check_accepting_account(
        &self,
        entry: &RepoEntry,
        creds: &Credentials,
    ) -> Result<(), AppError> {
        if self.owned(entry) && !creds.login.eq_ignore_ascii_case(&entry.owner) {
            return Err(AppError::WrongAccount {
                owner: entry.owner.clone(),
            });
        }
        Ok(())
    }

    /// 받아 둔 제안을 기본 브랜치에 합쳐 두 부모(기본 브랜치의 끝, 제안의 끝)의 커밋으로 강제 없이 올린다.
    ///
    /// 1. 원격의 기본 브랜치를 `INCOMING_REF`로 받는다. 받아 둔 제안의 끝이 `expect_head`가 아니면 `ProposalChanged`.
    /// 2. 합친다. 겹친 것 가운데 `seen`에 없는 키가 있으면 `ReviewChanged`(아무것도 올리지 않는다).
    /// 3. 변경이 없어도 두 부모의 커밋을 만든다(GitHub가 합쳐진 것으로 표시하게).
    /// 4. 올리는 사이 원격이 앞서면 처음부터 한 번 더 하고, 또 그러면 `BusyRemote`. 거절되면 `PushDeclined`.
    ///
    /// 실패하면 `INCOMING_REF` 말고는 ref를 바꾸지 않는다.
    #[allow(clippy::too_many_arguments)]
    pub fn accept(
        &self,
        key: &str,
        number: u64,
        expect_head: &str,
        seen: &[ChoiceKey],
        choices: &[Choice],
        creds: &Credentials,
        title: &str,
    ) -> Result<AcceptOutcome, AppError> {
        let choices = parse_choices(choices)?;
        let entry = self.reviewable(key)?;
        self.check_accepting_account(&entry, creds)?;
        let edit_lock = self.edit_lock(key);
        let _serial = lock(&edit_lock);
        // 기다리는 사이 바뀌었을 수 있어 잠금을 잡은 뒤 다시 읽는다.
        let entry = self.reviewable(key)?;
        self.check_accepting_account(&entry, creds)?;
        let store = Store::open(&self.entry_path(&entry)?)?;
        let url = self.remote_url(&entry)?;
        let default = entry.default_branch.as_str();
        let head = store
            .tip(&pull_ref(number))?
            .ok_or(AppError::ProposalChanged)?;
        if !head.to_string().eq_ignore_ascii_case(expect_head.trim()) {
            return Err(AppError::ProposalChanged);
        }
        let message = format!("제안 #{number} 수락: {}", title.trim());
        let mut retried = false;
        let (commit, conflicts) = loop {
            let d = store
                .fetch_branch(&url, default, INCOMING_REF, Some(creds.token()))?
                .ok_or_else(|| internal("기본 브랜치가 원격에 없습니다"))?;
            let plan = plan_review(&store, d, head, &choices)?;
            if plan
                .merged
                .conflicts
                .iter()
                .any(|c| !seen.contains(&choice_key(&c.key)))
            {
                return Err(AppError::ReviewChanged);
            }
            let commit = store.commit_changes(
                d,
                &[d, head],
                &plan.changes()?,
                &creds.signature(),
                &message,
            )?;
            match store.push_commit(&url, commit, default, creds.token()) {
                Ok(()) => break (commit, plan.merged.conflicts.len()),
                Err(GitError::NotFastForward) if !retried => retried = true,
                Err(e) => return Err(push_error(e)),
            }
        };
        self.adopt_accepted(&entry, &store, number, commit);
        Ok(AcceptOutcome {
            commit: commit.to_string(),
            conflicts,
        })
    }

    /// 수락을 올린 뒤의 로컬 단계: 원격의 기본 브랜치를 맞추고, 주인이 나면 `refs/heads/<기본>`을 옮기며
    /// 초안을 그 위에 다시 얹고(새로고침과 같은 방식), 보고 있으면 색인을 맞춘 뒤 목록에서 뺀다.
    /// 원격에는 이미 올라갔으므로 어느 단계가 실패해도 오류를 내지 않는다(수락은 끝났다). 남은 것은 다음
    /// 새로고침이 원격에 맞춘다.
    fn adopt_accepted(&self, entry: &RepoEntry, store: &Store, number: u64, commit: Oid) {
        let key = entry.key.as_str();
        let default = entry.default_branch.as_str();
        let _ = store.force_ref(&remote_ref(ORIGIN, default), commit);
        if self.owned(entry) {
            // 지금 보는 브랜치면 `settle`이 색인을 맞춘다.
            let _ = self.advance(entry, store, default, commit);
        } else if let Ok(e) = self.entry(key)
            && e.current == default
            && let Ok(work) = self.work(&e, store)
        {
            let _ = self.ensure_synced(key, store, &work);
        }
        let _ = self.drop_incoming_locked(key, store, number);
    }
}
