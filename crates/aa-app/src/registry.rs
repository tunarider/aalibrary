use crate::error::AppError;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

const VERSION: u32 = 2;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RepoEntry {
    pub key: String,
    /// `@local`이면 연동되지 않은(이 컴퓨터에서 만든) 저장소.
    pub owner: String,
    pub name: String,
    /// 유닉스 초.
    pub added_at: i64,
    /// 마지막으로 성공한 새로고침.
    pub refreshed_at: Option<i64>,
    /// 마지막으로 읽은 매니페스트의 형식 버전. 빈 저장소는 `None`.
    pub format: Option<u32>,
    /// 마지막 새로고침이 실패했으면 그 오류.
    pub last_error: Option<AppError>,
    /// 원격의 기본 브랜치. 연동되지 않은 저장소는 `main`.
    pub default_branch: String,
    /// 지금 보는 브랜치.
    pub current: String,
    /// 마지막으로 확인한 쓸 권한. 확인한 적 없으면 `None`.
    pub can_push: Option<bool>,
    /// 확인된 내 사본의 `owner/name`.
    pub fork: Option<String>,
}

impl RepoEntry {
    /// GitHub의 저장소와 이어져 있는가.
    pub fn linked(&self) -> bool {
        self.owner != crate::local::LOCAL_OWNER
    }
}

#[derive(Deserialize)]
struct Header {
    version: u32,
}

#[derive(Serialize, Deserialize)]
struct FileData {
    version: u32,
    repos: Vec<RepoEntry>,
}

/// 등록한 저장소 목록. 바꿀 때마다 `library.json`에 바로 쓴다.
pub struct Registry {
    path: PathBuf,
    entries: Vec<RepoEntry>,
}

fn internal(e: impl std::fmt::Display) -> AppError {
    AppError::Internal {
        detail: e.to_string(),
    }
}

impl Registry {
    /// 파일이 없으면 빈 목록. 해석할 수 없으면(옛 형식 1 포함) `library.json.broken-<유닉스 초>`로 옮겨 두고
    /// 빈 목록으로 시작한다. 더 새로운 형식이면 `Internal`이고 파일은 그대로 둔다.
    pub fn load(path: &Path) -> Result<Registry, AppError> {
        let entries = match std::fs::read(path) {
            Ok(bytes) => {
                // 형식 버전을 먼저 본다. 새로운 형식은 항목의 모양이 달라도 옮기지 않는다.
                if let Ok(header) = serde_json::from_slice::<Header>(&bytes)
                    && header.version > VERSION
                {
                    return Err(AppError::Internal {
                        detail: format!(
                            "library.json 형식 {}은(는) 너무 새롭습니다",
                            header.version
                        ),
                    });
                }
                match serde_json::from_slice::<FileData>(&bytes) {
                    Ok(data) if data.version == VERSION => data.repos,
                    _ => {
                        crate::settings::move_aside(path)?;
                        return Ok(Registry {
                            path: path.to_path_buf(),
                            entries: Vec::new(),
                        });
                    }
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vec::new(),
            Err(e) => return Err(internal(e)),
        };
        Ok(Registry {
            path: path.to_path_buf(),
            entries,
        })
    }

    /// 등록한 순서.
    pub fn entries(&self) -> &[RepoEntry] {
        &self.entries
    }

    pub fn get(&self, key: &str) -> Option<&RepoEntry> {
        self.entries.iter().find(|e| e.key == key)
    }

    // 바꾸는 함수들은 사본을 고쳐 파일에 쓰고, 쓰기에 성공한 뒤에만 메모리의 목록을 바꾼다.
    // 그래서 쓰기가 실패해도 메모리가 파일보다 앞서지 않는다.

    pub fn insert(&mut self, entry: RepoEntry) -> Result<(), AppError> {
        if self.get(&entry.key).is_some() {
            return Err(AppError::AlreadyAdded { key: entry.key });
        }
        let mut next = self.entries.clone();
        next.push(entry);
        self.commit(next)
    }

    pub fn update(&mut self, key: &str, f: impl FnOnce(&mut RepoEntry)) -> Result<(), AppError> {
        let mut next = self.entries.clone();
        let entry = next
            .iter_mut()
            .find(|e| e.key == key)
            .ok_or_else(|| AppError::UnknownRepo { key: key.into() })?;
        f(entry);
        self.commit(next)
    }

    pub fn remove(&mut self, key: &str) -> Result<RepoEntry, AppError> {
        let i = self
            .entries
            .iter()
            .position(|e| e.key == key)
            .ok_or_else(|| AppError::UnknownRepo { key: key.into() })?;
        let mut next = self.entries.clone();
        let removed = next.remove(i);
        self.commit(next)?;
        Ok(removed)
    }

    /// `old_key` 항목을 같은 자리에서 `entry`로 바꾼다. 파일에는 한 번에 쓴다.
    /// 새 키가 다른 항목과 겹치면 `AlreadyAdded`.
    pub fn replace(&mut self, old_key: &str, entry: RepoEntry) -> Result<(), AppError> {
        if entry.key != old_key && self.get(&entry.key).is_some() {
            return Err(AppError::AlreadyAdded { key: entry.key });
        }
        let i = self
            .entries
            .iter()
            .position(|e| e.key == old_key)
            .ok_or_else(|| AppError::UnknownRepo {
                key: old_key.into(),
            })?;
        let mut next = self.entries.clone();
        next[i] = entry;
        self.commit(next)
    }

    /// `key`를 `before`의 앞으로 옮긴다. `before`가 `None`이면 맨 뒤. 둘 중 모르는 키가 있으면 `UnknownRepo`.
    pub fn move_before(&mut self, key: &str, before: Option<&str>) -> Result<(), AppError> {
        let unknown = |k: &str| AppError::UnknownRepo { key: k.into() };
        let i = self
            .entries
            .iter()
            .position(|e| e.key == key)
            .ok_or_else(|| unknown(key))?;
        if let Some(b) = before
            && self.get(b).is_none()
        {
            return Err(unknown(b));
        }
        if before == Some(key) {
            return Ok(());
        }
        let mut next = self.entries.clone();
        let moving = next.remove(i);
        let at = match before {
            Some(b) => next
                .iter()
                .position(|e| e.key == b)
                .ok_or_else(|| unknown(b))?,
            None => next.len(),
        };
        next.insert(at, moving);
        if next == self.entries {
            return Ok(());
        }
        self.commit(next)
    }

    fn commit(&mut self, next: Vec<RepoEntry>) -> Result<(), AppError> {
        self.save(&next)?;
        self.entries = next;
        Ok(())
    }

    /// 같은 폴더의 임시 파일에 쓴 뒤 이름을 바꿔 덮는다.
    fn save(&self, entries: &[RepoEntry]) -> Result<(), AppError> {
        let data = FileData {
            version: VERSION,
            repos: entries.to_vec(),
        };
        let text = serde_json::to_string_pretty(&data).map_err(internal)?;
        let mut tmp = self.path.clone().into_os_string();
        tmp.push(".tmp");
        let tmp = PathBuf::from(tmp);
        if let Some(dir) = self.path.parent() {
            std::fs::create_dir_all(dir).map_err(internal)?;
        }
        std::fs::write(&tmp, text).map_err(internal)?;
        std::fs::rename(&tmp, &self.path).map_err(|e| {
            let _ = std::fs::remove_file(&tmp);
            internal(e)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::DamageReason;

    fn entry(key: &str) -> RepoEntry {
        let (owner, name) = key.split_once('/').unwrap();
        RepoEntry {
            key: key.into(),
            owner: owner.into(),
            name: name.into(),
            added_at: 100,
            refreshed_at: None,
            format: None,
            last_error: None,
            default_branch: "main".into(),
            current: "main".into(),
            can_push: None,
            fork: None,
        }
    }

    #[test]
    fn missing_file_is_empty() {
        let dir = tempfile::tempdir().unwrap();
        let r = Registry::load(&dir.path().join("library.json")).unwrap();
        assert!(r.entries().is_empty());
    }

    #[test]
    fn insert_roundtrip_keeps_order() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("library.json");
        let mut r = Registry::load(&path).unwrap();
        r.insert(entry("b/two")).unwrap();
        r.insert(entry("a/one")).unwrap();
        let again = Registry::load(&path).unwrap();
        let keys: Vec<_> = again.entries().iter().map(|e| e.key.as_str()).collect();
        assert_eq!(keys, ["b/two", "a/one"]);
        assert_eq!(again.get("a/one"), Some(&entry("a/one")));
        assert_eq!(again.get("zzz"), None);
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(text.contains("\"version\""));
    }

    #[test]
    fn duplicate_key_rejected() {
        let dir = tempfile::tempdir().unwrap();
        let mut r = Registry::load(&dir.path().join("library.json")).unwrap();
        r.insert(entry("a/one")).unwrap();
        assert_eq!(
            r.insert(entry("a/one")),
            Err(AppError::AlreadyAdded {
                key: "a/one".into()
            })
        );
        assert_eq!(r.entries().len(), 1);
    }

    #[test]
    fn update_persists_including_damaged_error() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("library.json");
        let mut r = Registry::load(&path).unwrap();
        r.insert(entry("a/one")).unwrap();
        let err = AppError::Damaged {
            file: "bundles/x.jsonl".into(),
            line: Some(3),
            reason: DamageReason::Json,
        };
        r.update("a/one", |e| {
            e.refreshed_at = Some(200);
            e.format = Some(1);
            e.last_error = Some(err.clone());
        })
        .unwrap();
        let again = Registry::load(&path).unwrap();
        let e = again.get("a/one").unwrap();
        assert_eq!(e.refreshed_at, Some(200));
        assert_eq!(e.format, Some(1));
        assert_eq!(e.last_error, Some(err));
        assert_eq!(
            r.update("nope", |_| {}),
            Err(AppError::UnknownRepo { key: "nope".into() })
        );
    }

    #[test]
    fn remove_persists() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("library.json");
        let mut r = Registry::load(&path).unwrap();
        r.insert(entry("a/one")).unwrap();
        assert_eq!(r.remove("a/one").unwrap(), entry("a/one"));
        assert!(Registry::load(&path).unwrap().get("a/one").is_none());
        assert_eq!(
            r.remove("a/one"),
            Err(AppError::UnknownRepo {
                key: "a/one".into()
            })
        );
    }

    #[test]
    fn broken_json_is_moved_aside() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("library.json");
        std::fs::write(&path, "{ not json").unwrap();
        let r = Registry::load(&path).unwrap();
        assert!(r.entries().is_empty());
        assert!(!path.exists());
        let moved: Vec<_> = std::fs::read_dir(dir.path())
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(moved.len(), 1);
        assert!(moved[0].starts_with("library.json.broken-"), "{moved:?}");
    }

    /// 목록 파일 자리에 폴더가 있어 이름 바꾸기가 실패하는 상태.
    fn unwritable() -> (tempfile::TempDir, Registry) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("library.json");
        let mut r = Registry::load(&path).unwrap();
        r.insert(entry("a/one")).unwrap();
        std::fs::remove_file(&path).unwrap();
        std::fs::create_dir(&path).unwrap();
        (dir, r)
    }

    #[test]
    fn failed_save_leaves_memory_unchanged() {
        let (_dir, mut r) = unwritable();
        assert!(r.insert(entry("b/two")).is_err());
        assert_eq!(r.entries(), [entry("a/one")]);

        assert!(r.update("a/one", |e| e.refreshed_at = Some(9)).is_err());
        assert_eq!(r.entries(), [entry("a/one")]);

        assert!(r.remove("a/one").is_err());
        assert_eq!(r.entries(), [entry("a/one")]);
    }

    #[test]
    fn version_1_file_is_moved_aside() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("library.json");
        let text = r#"{"version":1,"repos":[{"key":"a/b","owner":"a","name":"b","kind":"subscription","added_at":1,"refreshed_at":null,"format":null,"last_error":null}]}"#;
        std::fs::write(&path, text).unwrap();
        let r = Registry::load(&path).unwrap();
        assert!(r.entries().is_empty());
        assert!(!path.exists());
    }

    #[test]
    fn newer_version_with_other_fields_is_internal() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("library.json");
        let text = r#"{"version":3,"repos":[{"key":"a/b"}]}"#;
        std::fs::write(&path, text).unwrap();
        assert!(matches!(
            Registry::load(&path),
            Err(AppError::Internal { .. })
        ));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), text);
    }

    #[test]
    fn newer_version_is_internal_and_untouched() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("library.json");
        let text = r#"{"version":3,"repos":[]}"#;
        std::fs::write(&path, text).unwrap();
        assert!(matches!(
            Registry::load(&path),
            Err(AppError::Internal { .. })
        ));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), text);
    }
}
