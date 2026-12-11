//! 서랍: 로그인 안 함(`anon`)과 계정마다(`u<계정 번호>`) 따로 두는 서고의 폴더.
//!
//! 서랍은 `<데이터 폴더>/profiles/<이름>/`이고, 서고(`Library`)는 늘 이 폴더에서 연다(`profile_dir`).
//! 여기서는 서랍의 요약, 다른 서랍의 저장소를 옮겨 오기, 저장소의 순서, 계정 서랍 지우기를 맡는다.

use crate::branch::check_new_name;
use crate::error::AppError;
use crate::library::{Library, internal, lock, remove_dir_if_exists, remove_owner_dir_if_empty};
use crate::refs::{ORIGIN, draft_ref, head_ref, remote_ref};
use crate::registry::RepoEntry;
use aa_git::Store;
use serde::Serialize;
use std::path::{Path, PathBuf};

/// 로그인 전 서랍에서 가져온 브랜치의 이름이 겹칠 때 붙이는 말.
const ADOPTED_SUFFIX: &str = "-로그인전";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ProfileId {
    Anon,
    User(u64),
}

impl ProfileId {
    /// `"anon"` 또는 `"u<계정 번호>"`.
    pub fn dir_name(&self) -> String {
        match self {
            ProfileId::Anon => "anon".to_string(),
            ProfileId::User(id) => format!("u{id}"),
        }
    }

    /// `dir_name`이 만드는 꼴만 받는다(앞자리 0, 부호, 그 밖의 글자는 받지 않는다).
    pub fn parse(s: &str) -> Option<ProfileId> {
        if s == "anon" {
            return Some(ProfileId::Anon);
        }
        let digits = s.strip_prefix('u')?;
        if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        let id = ProfileId::User(digits.parse().ok()?);
        (id.dir_name() == s).then_some(id)
    }
}

/// `<data_dir>/profiles/<dir_name>`. 서고를 여는 폴더는 이것으로만 만든다.
pub fn profile_dir(data_dir: &Path, id: &ProfileId) -> PathBuf {
    data_dir.join("profiles").join(id.dir_name())
}

/// 계정의 서랍만 지운다. Anon이면 `internal`. 없는 폴더는 성공이다.
/// 그 서랍을 연 서고가 없을 때 불러야 한다(쓰는 중인지는 부르는 쪽이 본다).
pub fn delete_profile(data_dir: &Path, id: &ProfileId) -> Result<(), AppError> {
    if *id == ProfileId::Anon {
        return Err(internal("로그인 안 함 서랍은 지우지 않습니다"));
    }
    remove_dir_if_exists(&profile_dir(data_dir, id)).map_err(internal)
}

/// 서랍을 지우면 잃는 것의 수.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DrawerSummary {
    pub repos: usize,
    /// 게시하지 않은 변경(초안)이 있는 브랜치.
    pub dirty_branches: usize,
    /// 연동된 저장소에서 원격에 없는 내 브랜치.
    pub unpublished_branches: usize,
    /// 연동되지 않은 저장소.
    pub unlinked_repos: usize,
}

/// 옮기면서 이름을 바꾼 브랜치.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RenamedBranch {
    pub from: String,
    pub to: String,
}

/// 이 서랍에 이미 있던 저장소에 브랜치를 합쳐 넣은 것. `branches`는 이름을 바꾼 브랜치만.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MergedRepo {
    pub key: String,
    pub branches: Vec<RenamedBranch>,
}

/// 옮기기의 결과. 고른 저장소 가운데 어느 쪽에도 없는 것은 옮기지 못하고 원래 서랍에 남았다.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveReport {
    /// 저장소째 옮긴 것.
    pub moved: Vec<String>,
    pub merged: Vec<MergedRepo>,
}

/// 폴더를 옮긴다. 다른 볼륨이면 복사한 뒤 원래 것을 지운다(복사가 실패하면 복사한 것을 지운다).
fn move_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    match std::fs::rename(from, to) {
        Err(e) if e.kind() == std::io::ErrorKind::CrossesDevices => {
            if let Err(e) = copy_dir(from, to) {
                let _ = std::fs::remove_dir_all(to);
                return Err(e);
            }
            // 다 옮겼으므로 원래 것을 지우지 못해도 성공이다(남은 폴더는 등록되지 않은 찌꺼기다).
            let _ = std::fs::remove_dir_all(from);
            Ok(())
        }
        other => other,
    }
}

fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::create_dir(to)?;
    for item in std::fs::read_dir(from)? {
        let item = item?;
        let target = to.join(item.file_name());
        if item.file_type()?.is_dir() {
            copy_dir(&item.path(), &target)?;
        } else {
            std::fs::copy(item.path(), &target)?;
        }
    }
    Ok(())
}

/// 이 서랍의 그 저장소에서 쓸 수 있는 이름: `name`, `<name>-로그인전`, `<name>-로그인전2`, `3`… 가운데
/// 처음으로 이름 검사(`check_new_name`)를 통과하는 것.
fn free_name(store: &Store, entry: &RepoEntry, name: &str) -> Result<String, AppError> {
    let mut candidate = name.to_string();
    let mut n = 1;
    loop {
        match check_new_name(store, entry, &candidate) {
            Ok(()) => return Ok(candidate),
            Err(AppError::BranchExists) => {}
            Err(e) => return Err(e),
        }
        candidate = if n == 1 {
            format!("{name}{ADOPTED_SUFFIX}")
        } else {
            format!("{name}{ADOPTED_SUFFIX}{n}")
        };
        n += 1;
    }
}

impl Library {
    pub fn drawer_summary(&self) -> Result<DrawerSummary, AppError> {
        let entries = self.entries();
        let mut summary = DrawerSummary {
            repos: entries.len(),
            dirty_branches: 0,
            unpublished_branches: 0,
            unlinked_repos: 0,
        };
        for entry in &entries {
            if !entry.linked() {
                summary.unlinked_repos += 1;
            }
            // 열 수 없는 저장소는 브랜치를 세지 못한다. 나머지는 그대로 센다.
            if let Ok((dirty, unpublished)) = self.branch_counts(entry) {
                summary.dirty_branches += dirty;
                summary.unpublished_branches += unpublished;
            }
        }
        Ok(summary)
    }

    /// 저장소 하나의 (초안이 있는 브랜치, 원격에 없는 내 브랜치). 연동되지 않았으면 둘째는 0.
    fn branch_counts(&self, entry: &RepoEntry) -> Result<(usize, usize), AppError> {
        let store = Store::open(&self.entry_path(entry)?)?;
        let dirty = store.refs_under(&draft_ref(""))?.len();
        if !entry.linked() {
            return Ok((dirty, 0));
        }
        let mut unpublished = 0;
        for (branch, _) in store.refs_under(&head_ref(""))? {
            if branch == entry.default_branch {
                continue;
            }
            let on_remote = match self.remote_of(entry, &branch) {
                Some(r) => store.tip(&r)?.is_some(),
                None => false,
            };
            if !on_remote {
                unpublished += 1;
            }
        }
        Ok((dirty, unpublished))
    }

    /// from의 저장소를 이 서랍으로 옮긴다. keys가 None이면 전부.
    ///
    /// 이 서랍에 같은 키가 없으면 저장소째 옮기고(쓸 권한과 사본은 잊는다), 있으면 from의 `refs/heads/*`
    /// 브랜치를 그 초안과 함께 이 서랍의 저장소로 가져온다(이름이 겹치면 `-로그인전`을 붙인다. 같은 이름의 브랜치와
    /// 끝이 같고 초안이 없는 브랜치는 가져오지 않는다). 어느 쪽이든
    /// 끝나면 from에서 그 저장소를 뺀다. 두 서고 어느 쪽에서든 작업 중인 저장소는 건너뛰고, 실패한 저장소는
    /// from에 그대로 둔다. 둘 다 결과에 들지 않는다. 같은 서랍끼리는 `Internal`.
    pub fn adopt_from(
        &self,
        from: &Library,
        keys: Option<&[String]>,
    ) -> Result<MoveReport, AppError> {
        if std::ptr::eq(self, from) || self.data_dir == from.data_dir {
            return Err(internal("같은 서랍으로는 옮길 수 없습니다"));
        }
        let mut report = MoveReport {
            moved: Vec::new(),
            merged: Vec::new(),
        };
        let chosen: Vec<String> = from
            .entries()
            .into_iter()
            .map(|e| e.key)
            .filter(|k| keys.is_none_or(|keys| keys.contains(k)))
            .collect();
        for key in chosen {
            // 작업 중 표시는 기다리지 않고 잡으므로 두 서고를 거꾸로 옮기는 일과도 서로 막히지 않는다.
            let Ok(_from_busy) = from.begin(&key) else {
                continue;
            };
            let Ok(_busy) = self.begin(&key) else {
                continue;
            };
            let from_lock = from.edit_lock(&key);
            let _from_serial = lock(&from_lock);
            let edit_lock = self.edit_lock(&key);
            let _serial = lock(&edit_lock);
            let Ok(entry) = from.entry(&key) else {
                continue;
            };
            if self.entry(&key).is_ok() {
                if let Ok(branches) = self.merge_in(from, &entry) {
                    report.merged.push(MergedRepo { key, branches });
                }
            } else if self.move_in(from, &entry).is_ok() {
                report.moved.push(key);
            }
        }
        Ok(report)
    }

    /// 저장소째 옮긴다. 두 서고의 편집 잠금을 잡고 불러야 한다. 실패하면 폴더와 목록을 되돌린다.
    fn move_in(&self, from: &Library, entry: &RepoEntry) -> Result<(), AppError> {
        let key = entry.key.as_str();
        let src = from.entry_path(entry)?;
        let dst = self.entry_path(entry)?;
        // 등록되지 않은 채 남은 폴더와 색인 행은 지난 실패의 찌꺼기다.
        remove_dir_if_exists(&dst).map_err(internal)?;
        self.index().remove_repo(key)?;
        if let Some(dir) = dst.parent() {
            std::fs::create_dir_all(dir).map_err(internal)?;
        }
        move_dir(&src, &dst).map_err(internal)?;
        let moved = RepoEntry {
            can_push: None,
            fork: None,
            ..entry.clone()
        };
        let undo_move = || {
            let _ = move_dir(&dst, &src);
            remove_owner_dir_if_empty(&dst);
        };
        if let Err(e) = lock(&self.registry).insert(moved.clone()) {
            undo_move();
            return Err(e);
        }
        if let Err(e) = lock(&from.registry).remove(key) {
            let _ = lock(&self.registry).remove(key);
            undo_move();
            return Err(e);
        }
        // 목록에서 이미 뺐으므로 원래 서랍의 정리는 실패해도 오류를 내지 않는다.
        from.forget_repo(key);
        remove_owner_dir_if_empty(&src);
        // 로그인 전 서랍에는 주인이 남이라 기본 브랜치의 `refs/heads/`가 없다. 이 서랍에서 주인이 나이면
        // 새로고침을 기다리지 않고 고칠 수 있게 원격의 끝으로 만든다(옮기기는 끝났으므로 실패는 적어만 둔다).
        if let Err(e) = self.own_default_head(&moved) {
            self.record_error(key, e);
        }
        if let Err(e) = self.reindex(&moved) {
            self.record_error(key, e);
        }
        Ok(())
    }

    /// 주인이 나인 연동된 저장소에 기본 브랜치의 `refs/heads/`가 없으면 `refs/remotes/origin/<기본>`으로 만든다.
    fn own_default_head(&self, entry: &RepoEntry) -> Result<(), AppError> {
        if !self.owned(entry) {
            return Ok(());
        }
        let store = Store::open(&self.entry_path(entry)?)?;
        let head = head_ref(&entry.default_branch);
        if store.tip(&head)?.is_none()
            && let Some(remote) = store.tip(&remote_ref(ORIGIN, &entry.default_branch))?
        {
            store.force_ref(&head, remote)?;
        }
        Ok(())
    }

    /// from의 `refs/heads/*` 브랜치를 이 서랍의 같은 저장소로 가져오고 from에서 그 저장소를 뺀다. 두 서고의
    /// 편집 잠금을 잡고 불러야 한다. 실패하면 이 서랍에 만든 ref를 지우고 from은 그대로 둔다.
    fn merge_in(&self, from: &Library, entry: &RepoEntry) -> Result<Vec<RenamedBranch>, AppError> {
        let key = entry.key.as_str();
        let src_path = from.entry_path(entry)?;
        let src = Store::open(&src_path)?;
        let url = src_path
            .to_str()
            .ok_or_else(|| internal("저장소 경로를 읽을 수 없습니다"))?;
        let mine = self.entry(key)?;
        let dst = Store::open(&self.entry_path(&mine)?)?;
        let mut made = Vec::new();
        let mut renamed = Vec::new();
        let brought = (|| {
            for (name, tip) in src.refs_under(&head_ref(""))? {
                // 이 서랍의 같은 이름 브랜치와 끝이 같고 초안이 없으면 가져올 것이 없다.
                if src.tip(&draft_ref(&name))?.is_none() && dst.tip(&head_ref(&name))? == Some(tip)
                {
                    continue;
                }
                let target = free_name(&dst, &mine, &name)?;
                let mut specs = vec![(head_ref(&name), head_ref(&target))];
                if src.tip(&draft_ref(&name))?.is_some() {
                    specs.push((draft_ref(&name), draft_ref(&target)));
                }
                made.extend(specs.iter().map(|(_, to)| to.clone()));
                let specs: Vec<String> = specs
                    .iter()
                    .map(|(from, to)| format!("{from}:{to}"))
                    .collect();
                let specs: Vec<&str> = specs.iter().map(String::as_str).collect();
                dst.fetch(url, &specs, None, None)?;
                if target != name {
                    renamed.push(RenamedBranch {
                        from: name,
                        to: target,
                    });
                }
            }
            lock(&from.registry).remove(key)?;
            Ok::<_, AppError>(())
        })();
        if let Err(e) = brought {
            for r in &made {
                let _ = dst.delete_ref(r);
            }
            return Err(e);
        }
        drop(src);
        from.forget_repo(key);
        let _ = remove_dir_if_exists(&src_path);
        remove_owner_dir_if_empty(&src_path);
        Ok(renamed)
    }

    /// 목록에서 뺀 저장소의 색인, 기록, 실행 취소 목록을 지운다. 실패해도 오류를 내지 않는다.
    fn forget_repo(&self, key: &str) {
        let _ = self.index().remove_repo(key);
        let _ = self.forget_sent(key);
        let _ = self.forget_inbox(key);
        self.forget_history(key);
    }

    /// 목록에서 key를 before의 앞으로 옮긴다. before가 None이면 맨 뒤.
    pub fn move_repo(&self, key: &str, before: Option<&str>) -> Result<(), AppError> {
        lock(&self.registry).move_before(key, before)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn drawers() -> (tempfile::TempDir, Library, Library) {
        aa_git::isolate_from_user_config().unwrap();
        let data = tempfile::tempdir().unwrap();
        let anon = Library::open(&profile_dir(data.path(), &ProfileId::Anon), None).unwrap();
        let u7 = Library::open(&profile_dir(data.path(), &ProfileId::User(7)), None).unwrap();
        (data, anon, u7)
    }

    #[test]
    fn adopt_skips_repos_busy_in_either_drawer() {
        let (_data, anon, u7) = drawers();
        let k1 = anon.create_local("하나").unwrap().key;
        let k2 = anon.create_local("둘").unwrap().key;
        let busy_here = anon.begin(&k1).unwrap();
        let busy_there = u7.begin(&k2).unwrap();
        let report = u7.adopt_from(&anon, None).unwrap();
        assert!(report.moved.is_empty() && report.merged.is_empty());
        assert_eq!(anon.entries().len(), 2);
        drop(busy_here);
        drop(busy_there);
        let report = u7.adopt_from(&anon, None).unwrap();
        assert_eq!(report.moved, [k1, k2]);
        assert!(anon.entries().is_empty());
    }

    #[test]
    fn failed_move_leaves_the_repo_where_it_was() {
        let (data, anon, u7) = drawers();
        let key = anon.create_local("하나").unwrap().key;
        let src = anon.entry_path(&anon.entry(&key).unwrap()).unwrap();
        // 이 서랍의 목록 파일을 쓸 수 없게 한다(같은 이름의 폴더로 바꾼다)
        let list = profile_dir(data.path(), &ProfileId::User(7)).join("library.json");
        std::fs::create_dir(&list).unwrap();
        let report = u7.adopt_from(&anon, None).unwrap();
        assert!(report.moved.is_empty() && report.merged.is_empty());
        assert_eq!(anon.entries().len(), 1);
        assert!(src.exists());
        assert!(u7.entries().is_empty());
        assert!(anon.repos().unwrap()[0].title == "하나");
    }

    #[test]
    fn adopting_from_the_same_drawer_is_refused() {
        let (_data, anon, _u7) = drawers();
        assert!(matches!(
            anon.adopt_from(&anon, None),
            Err(AppError::Internal { .. })
        ));
    }
}
