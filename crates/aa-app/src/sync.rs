//! 연동된 저장소의 새로고침.
//!
//! 원격의 브랜치를 모두 `refs/remotes/origin/*`으로(주인이 남이면 내 사본의 것도 `refs/remotes/fork/*`으로)
//! 받고, 기본 브랜치를 원격의 것으로 맞춘 뒤, 주인이 나인 저장소는 `refs/heads/<기본>`을 원격의 끝으로
//! 옮기며 초안을 그 위에 다시 얹는다. 다른 컴퓨터에서 만든 내 브랜치를 알아보고(`Adopted`), 내 브랜치도
//! 원격의 끝으로 옮긴다(통째로 바뀌었으면 그대로 두고 `BranchReplaced`). 보던 브랜치가 없어졌으면 기본
//! 브랜치로 돌아가고(`BranchGone`), 마지막으로 지금 브랜치의 작업 커밋으로 색인을 맞춘다.

use crate::address::{RepoAddr, parse_address};
use crate::branch::clashes_here;
use crate::error::AppError;
use crate::library::{Library, ManifestFormat, default_branch_of, internal, lock, manifest_format};
use crate::local::local_signature;
use crate::publish::merge_onto;
use crate::refs::{FORK, ORIGIN, head_ref, pushed_ref, remote_ref};
use aa_git::{GitError, Oid, Store, noreply_signature};
use aa_merge::Choices;
use serde::Serialize;

/// 주인이 나인 저장소에서 내 브랜치를 알아볼 때 훑는 커밋의 최대 수.
const ADOPT_SCAN: usize = 200;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RefreshOutcome {
    /// 색인이 바뀌었으면 true.
    pub changed: bool,
    /// 내 브랜치의 초안을 받아 온 변경과 합치며 겹친 것의 수(모두 기본값으로 풀었다).
    pub merged_conflicts: usize,
    /// 새로고침이 브랜치에 한 일. 화면이 알린다.
    pub notes: Vec<RefreshNote>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum RefreshNote {
    /// 보고 있던 남의 브랜치가 지워져 기본 브랜치로 돌아갔다.
    BranchGone { branch: String },
    /// 원격의 같은 브랜치가 통째로 바뀌었다.
    BranchReplaced { branch: String },
    /// 다른 컴퓨터에서 만든 내 브랜치를 알아봤다.
    Adopted { branch: String },
}

/// 받으려는 저장소가 없다는 오류인가. GitHub은 없는(또는 비공개인) 저장소의 익명 받기를 인증 실패로
/// 답하고, 로컬 경로는 경로나 저장소를 찾지 못했다고 답한다.
fn repo_missing(e: &GitError) -> bool {
    match e {
        GitError::Auth => true,
        GitError::Git(e) => {
            matches!(
                e.class(),
                git2::ErrorClass::Os | git2::ErrorClass::Repository
            ) && (e.message().contains("could not find repository")
                || e.message().contains("No such file or directory"))
        }
        _ => false,
    }
}

impl RefreshOutcome {
    fn unchanged() -> RefreshOutcome {
        RefreshOutcome {
            changed: false,
            merged_conflicts: 0,
            notes: Vec::new(),
        }
    }
}

impl Library {
    /// 연동된 저장소를 원격에 맞춘다. 연동되지 않은 저장소는 받아 올 곳이 없어 아무것도 하지 않는다.
    /// 실패하면 그 오류를 목록에 적는다.
    pub fn refresh(&self, key: &str) -> Result<RefreshOutcome, AppError> {
        let entry = self.entry(key)?;
        if !entry.linked() {
            // 목록의 항목만 확인한다.
            self.entry_path(&entry)?;
            return Ok(RefreshOutcome::unchanged());
        }
        let addr = self.entry_addr(&entry)?;
        let _guard = self.begin(key)?;
        match self.refresh_linked(&addr, key) {
            Ok(outcome) => Ok(outcome),
            Err(e) => {
                self.record_error(key, e.clone());
                Err(e)
            }
        }
    }

    /// 편집 잠금을 잡고 받기부터 색인 맞추기까지 한 번에 한다.
    fn refresh_linked(&self, addr: &RepoAddr, key: &str) -> Result<RefreshOutcome, AppError> {
        let edit_lock = self.edit_lock(key);
        let _serial = lock(&edit_lock);
        self.refresh_locked(addr, key)
    }

    /// 새로고침의 몸통. 부르는 쪽이 편집 잠금을 잡고 있어야 한다. 받기에는 토큰을 쓰지 않는다.
    pub(crate) fn refresh_locked(
        &self,
        addr: &RepoAddr,
        key: &str,
    ) -> Result<RefreshOutcome, AppError> {
        let path = self.repo_path(addr);
        // 디스크에서 지워진 폴더는 새로 만들어 다시 받는다.
        let store = if path.exists() {
            Store::open(&path)?
        } else {
            if let Some(dir) = path.parent() {
                std::fs::create_dir_all(dir).map_err(internal)?;
            }
            Store::init_bare(&path)?
        };
        // 받는 동안에는 목록과 색인의 잠금을 잡지 않는다.
        let heads = store.fetch_heads(&(self.remote)(addr), ORIGIN, None)?;
        let default = default_branch_of(&heads);
        if self.entry(key)?.default_branch != default {
            lock(&self.registry).update(key, |e| {
                if e.current == e.default_branch {
                    e.current = default.clone();
                }
                e.default_branch = default.clone();
            })?;
        }
        let entry = self.entry(key)?;
        let owned = self.owned(&entry);
        // 1. 주인이 남이면 내 사본의 브랜치를 `refs/remotes/fork/*`로 받는다.
        //    사본 받기의 실패는 새로고침을 멈추지 않는다. 사본이 없으면 브랜치가 없는 것으로 보고 사본을
        //    잊는다. 그 밖의 실패면 이번에는 사본의 ref를 그대로 두고 내 브랜치를 알아보지 않는다.
        let fork_default = match (&entry.fork, owned) {
            (Some(fork), false) => {
                let fork = parse_address(fork)
                    .map_err(|_| internal("목록의 사본 주소가 올바르지 않습니다"))?;
                match store.fetch_heads(&(self.remote)(&fork), FORK, None) {
                    Ok(heads) => Some(default_branch_of(&heads)),
                    Err(e) if repo_missing(&e) => {
                        for (branch, _) in store.refs_under(&remote_ref(FORK, ""))? {
                            store.delete_ref(&remote_ref(FORK, &branch))?;
                        }
                        lock(&self.registry).update(key, |e| e.fork = None)?;
                        None
                    }
                    Err(_) => None,
                }
            }
            _ => None,
        };
        let mut outcome = RefreshOutcome::unchanged();
        let before = self.index().indexed_commit(key)?;
        let remote = store.tip(&remote_ref(ORIGIN, &default))?;
        let mut format = None;
        if let Some(remote) = remote {
            match manifest_format(&store, remote)? {
                ManifestFormat::Known(f) => format = Some(f),
                // 읽을 수 없는 형식이면 내 브랜치와 색인을 그대로 두고 형식만 적는다.
                ManifestFormat::Newer(f) => {
                    self.mark_refreshed(key, Some(f))?;
                    return Ok(outcome);
                }
            }
            if owned {
                outcome.merged_conflicts = self
                    .advance(&entry, &store, &default, remote)?
                    .ok_or(AppError::RemoteReplaced)?;
            }
        }
        // 2. 다른 컴퓨터에서 만든 내 브랜치를 알아본다. 이 컴퓨터의 브랜치와 이름이 부딪치면(`/` 앞머리,
        //    대소문자나 조합형만 다름) ref를 쓸 수 없으므로 알아보지 않는다.
        for branch in self.foreign_mine(&entry, &store, fork_default.as_deref())? {
            if clashes_here(&store, &branch)? {
                continue;
            }
            let tip = store
                .tip(&self.remote_of(&entry, &branch).unwrap_or_default())?
                .ok_or_else(|| internal("알아본 브랜치의 원격 끝이 없습니다"))?;
            store.force_ref(&head_ref(&branch), tip)?;
            store.force_ref(&pushed_ref(&branch), tip)?;
            outcome.notes.push(RefreshNote::Adopted { branch });
        }
        // 3. 내 브랜치를 원격의 끝으로 옮긴다. 원격에서 지워졌으면 그대로 둔다(`gone`으로 보인다).
        for (branch, head) in store.refs_under(&head_ref(""))? {
            if branch == default {
                continue;
            }
            let Some(on_remote) = self.remote_of(&entry, &branch) else {
                continue;
            };
            let Some(remote) = store.tip(&on_remote)? else {
                continue;
            };
            let pushed = pushed_ref(&branch);
            let seen = store.tip(&pushed)?;
            if remote != head {
                // 매니페스트가 없거나 형식이 새것인 원격 끝은 합칠 수 없으니 그대로 둔다.
                if !store.has_manifest(remote)?
                    || matches!(manifest_format(&store, remote)?, ManifestFormat::Newer(_))
                {
                    continue;
                }
                match self.advance(&entry, &store, &branch, remote)? {
                    Some(conflicts) => outcome.merged_conflicts += conflicts,
                    // 알리는 것은 그 원격 끝을 처음 본 때만이다.
                    None if seen != Some(remote) => {
                        outcome.notes.push(RefreshNote::BranchReplaced {
                            branch: branch.clone(),
                        });
                    }
                    None => {}
                }
            }
            if seen != Some(remote) {
                store.force_ref(&pushed, remote)?;
            }
        }
        // 4. 보던 브랜치가 없어졌으면 기본 브랜치로 돌아간다.
        let entry = self.entry(key)?;
        if let Err(AppError::UnknownBranch { branch, .. }) = self.work(&entry, &store) {
            lock(&self.registry).update(key, |e| e.current = e.default_branch.clone())?;
            outcome.notes.push(RefreshNote::BranchGone { branch });
        }
        let work = self.work(&self.entry(key)?, &store)?;
        if let Some(tip) = work.tip(&store)?
            && let ManifestFormat::Known(_) = manifest_format(&store, tip)?
        {
            self.ensure_synced(key, &store, &work)?;
        }
        outcome.changed = before != self.index().indexed_commit(key)?;
        self.mark_refreshed(key, format)?;
        Ok(outcome)
    }

    /// 다른 컴퓨터에서 만든 내 브랜치(아직 `refs/heads/<b>`가 없는 것)의 이름.
    /// - 주인이 남: 사본에 있고 그 저장소에 없고 사본의 기본 브랜치(`fork_default`)가 아니다.
    /// - 주인이 나: 기본 브랜치가 아니고, 기본 브랜치에 없는 커밋이 모두 내 noreply 주소로 작성됐다.
    ///
    /// 끝 커밋에 매니페스트가 없는 브랜치는 목록에 보이지 않으므로 알아보지 않는다.
    fn foreign_mine(
        &self,
        entry: &crate::registry::RepoEntry,
        store: &Store,
        fork_default: Option<&str>,
    ) -> Result<Vec<String>, AppError> {
        let mut found = Vec::new();
        let default = entry.default_branch.as_str();
        if self.owned(entry) {
            let (Some(me), Some(base)) = (self.me(), store.tip(&remote_ref(ORIGIN, default))?)
            else {
                return Ok(found);
            };
            let email = noreply_signature(&me.login, me.id).email;
            for (branch, tip) in store.refs_under(&remote_ref(ORIGIN, ""))? {
                if branch != default
                    && store.tip(&head_ref(&branch))?.is_none()
                    && store.has_manifest(tip)?
                    && store.only_authored_by(tip, base, &email, ADOPT_SCAN)?
                {
                    found.push(branch);
                }
            }
        } else if let Some(fork_default) = fork_default {
            for (branch, tip) in store.refs_under(&remote_ref(FORK, ""))? {
                if branch != fork_default
                    && store.tip(&head_ref(&branch))?.is_none()
                    && store.tip(&remote_ref(ORIGIN, &branch))?.is_none()
                    && store.has_manifest(tip)?
                {
                    found.push(branch);
                }
            }
        }
        Ok(found)
    }

    /// 이 서랍의 브랜치 `branch`(`refs/heads/<b>`)를 원격의 끝(`remote`)으로 옮긴다. `refs/heads/<b>`가 없으면
    /// 만든다. 초안이 있으면 원격 위에 다시 합쳐 만든다. 원격이 그대로면 아무것도 바꾸지 않는다.
    /// 합치며 겹친 것의 수를 돌려준다. 공통 조상이 없으면(원격이 통째로 바뀌었으면) 아무것도 옮기지 않고 `None`.
    pub(crate) fn advance(
        &self,
        entry: &crate::registry::RepoEntry,
        store: &Store,
        branch: &str,
        remote: Oid,
    ) -> Result<Option<usize>, AppError> {
        let head = head_ref(branch);
        let Some(main) = store.tip(&head)? else {
            store.force_ref(&head, remote)?;
            return Ok(Some(0));
        };
        if remote == main {
            return Ok(Some(0));
        }
        let Some(base) = store.merge_base(main, remote)? else {
            return Ok(None);
        };
        let work = self.work_of(entry, store, branch)?;
        let draft = store.tip(&work.draft_ref)?;
        let mut conflicts = 0;
        let rebuilt = match draft {
            None => None,
            Some(d) => {
                let plan = merge_onto(store, base, remote, d, &Choices::new())?;
                conflicts = plan.merged.conflicts.len();
                let changes = plan.changes()?;
                if changes.is_empty() {
                    None
                } else {
                    Some(store.commit_changes(
                        remote,
                        &[remote],
                        &changes,
                        &local_signature(),
                        "draft",
                    )?)
                }
            }
        };
        self.settle(&entry.key, store, &work, (main, draft), remote, rebuilt)?;
        Ok(Some(conflicts))
    }
}
