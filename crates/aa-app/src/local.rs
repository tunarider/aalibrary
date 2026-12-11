//! 이 컴퓨터의 저장소(연동되지 않은 저장소). 만들기와 지우기.
//!
//! 기본 브랜치는 `main`이다. 브랜치마다 저장된 상태는 `refs/heads/<b>`, 그 뒤에 고친 것은 `refs/aalib/draft/<b>`다.

use crate::error::AppError;
use crate::library::{Library, internal, lock, now, remove_dir_if_exists};
use crate::refs::{LOCAL_DEFAULT, head_ref};
use crate::registry::RepoEntry;
use crate::view::RepoInfo;
use aa_format::{Manifest, Snapshot};
use aa_git::{Signature, Store};

/// 로컬 저장소 키의 소유자 자리. `@`는 GitHub 계정 이름에 쓸 수 없어 구독과 겹치지 않는다.
pub const LOCAL_OWNER: &str = "@local";

/// 로그인 전의 작성자.
pub fn local_signature() -> Signature {
    Signature {
        name: "AA 서고".to_string(),
        email: "local@aalibrary.invalid".to_string(),
    }
}

/// 이름과 제목의 규칙: 앞뒤 공백을 떼고, 비었거나 제어 문자(줄바꿈 포함)가 있으면 거절한다.
pub(crate) fn clean_name(input: &str) -> Result<String, AppError> {
    let s = input.trim();
    if s.is_empty() || s.chars().any(char::is_control) {
        return Err(AppError::InvalidName);
    }
    Ok(s.to_string())
}

impl Library {
    /// 제목은 규칙 12로 다듬는다. 키는 `@local/<id>`.
    pub fn create_local(&self, title: &str) -> Result<RepoInfo, AppError> {
        let title = clean_name(title)?;
        let id = aa_format::new_id();
        let key = format!("{LOCAL_OWNER}/{id}");
        let _guard = self.begin(&key)?;
        let path = self.repos_dir().join(LOCAL_OWNER).join(format!("{id}.git"));
        let result = self.create_local_inner(&key, &id, &title, &path);
        if result.is_err() {
            let _ = remove_dir_if_exists(&path);
            let _ = self.index().remove_repo(&key);
            let _ = std::fs::remove_dir(self.repos_dir().join(LOCAL_OWNER));
        }
        result?;
        self.repos()?
            .into_iter()
            .find(|r| r.key == key)
            .ok_or(AppError::UnknownRepo { key })
    }

    fn create_local_inner(
        &self,
        key: &str,
        id: &str,
        title: &str,
        path: &std::path::Path,
    ) -> Result<(), AppError> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(internal)?;
        }
        let store = Store::init_bare(path)?;
        let snap = Snapshot {
            manifest: Manifest::new(title),
            folders: Vec::new(),
            bundles: Vec::new(),
        };
        let commit = store.commit_snapshot(
            &head_ref(LOCAL_DEFAULT),
            &[],
            &snap,
            &local_signature(),
            "init",
        )?;
        self.index().sync(key, &store, commit)?;
        let at = now();
        lock(&self.registry).insert(RepoEntry {
            key: key.to_string(),
            owner: LOCAL_OWNER.to_string(),
            name: id.to_string(),
            added_at: at,
            refreshed_at: None,
            format: Some(aa_format::FORMAT),
            last_error: None,
            default_branch: LOCAL_DEFAULT.to_string(),
            current: LOCAL_DEFAULT.to_string(),
            can_push: None,
            fork: None,
        })?;
        Ok(())
    }

    /// 폴더를 `trash/<id>-<초>.git`으로 옮기고 목록과 색인에서 뺀다. 연동된 저장소면 `ReadOnly`.
    pub fn delete_local(&self, key: &str) -> Result<(), AppError> {
        let _guard = self.begin(key)?;
        // 돌고 있는 편집이 끝나기를 기다린다. 휴지통으로 옮긴 저장소의 색인 줄이나 ref를 편집이 되살리지 못하게 한다.
        let edit_lock = self.edit_lock(key);
        let _serial = lock(&edit_lock);
        let entry = self.entry(key)?;
        if entry.linked() {
            return Err(AppError::ReadOnly { key: key.into() });
        }
        // 손으로 고친 목록의 이상한 항목은 디스크를 건드리지 않고 목록에서만 뺀다.
        let moved = match self.entry_path(&entry) {
            Ok(path) => {
                let trash = self.data_dir.join("trash");
                std::fs::create_dir_all(&trash).map_err(internal)?;
                let to = trash.join(format!("{}-{}.git", entry.name, now()));
                if path.exists() {
                    std::fs::rename(&path, &to).map_err(internal)?;
                    Some((path, to))
                } else {
                    None
                }
            }
            Err(_) => None,
        };
        if let Err(e) = lock(&self.registry).remove(key) {
            if let Some((from, to)) = moved {
                let _ = std::fs::rename(to, from);
            }
            return Err(e);
        }
        self.index().remove_repo(key)?;
        self.forget_history(key);
        let _ = std::fs::remove_dir(self.repos_dir().join(LOCAL_OWNER));
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn delete_local_waits_for_a_running_edit() {
        let data = tempfile::tempdir().unwrap();
        let lib =
            Library::open_with(data.path(), None, Box::new(|_| panic!("네트워크 없음"))).unwrap();
        let key = lib.create_local("지울 것").unwrap().key;
        let id = key.strip_prefix("@local/").unwrap().to_string();
        let path = data.path().join(format!("repos/@local/{id}.git"));
        let edit_lock = lib.edit_lock(&key);
        let running = lock(&edit_lock);
        std::thread::scope(|s| {
            let deleting = s.spawn(|| lib.delete_local(&key));
            std::thread::sleep(Duration::from_millis(150));
            // 편집이 잡고 있는 동안은 저장소가 옮겨지지 않았다
            assert!(path.exists());
            assert!(lib.repos().unwrap().iter().any(|r| r.key == key));
            drop(running);
            deleting.join().unwrap().unwrap();
        });
        assert!(!path.exists());
        assert!(lib.repos().unwrap().iter().all(|r| r.key != key));
    }
}
