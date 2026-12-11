//! MLT 파일과 폴더 가져오기. 훑기는 저장소를 건드리지 않고, 가져오기는 초안 커밋 하나를 만든다.

use crate::copy::Ids;
use crate::edit::file_changes;
use crate::error::AppError;
use crate::library::{Library, internal, lock};
use crate::local::{clean_name, local_signature};
use aa_format::{Aa, Bundle, BundleMeta, Entry, Extra, FORMAT, Folder};
use aa_git::Store;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// 가져오기나 내보내기의 진행. 파일 하나를 마칠 때마다 알린다.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub done: usize,
    pub total: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SkipReason {
    /// 읽을 수 없거나 이름을 쓸 수 없다.
    Read,
    TooLarge,
    /// AA가 하나도 없다.
    Empty,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScannedFile {
    /// 절대 경로.
    pub path: String,
    /// 만들 폴더 이름들(위에서 아래로). 파일을 직접 골랐으면 비어 있다.
    pub folders: Vec<String>,
    /// 묶음 제목.
    pub title: String,
    pub encoding: aa_mlt::Encoding,
    pub sure: bool,
    pub aa_count: usize,
    /// 첫 AA의 앞 20줄.
    pub preview: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Skipped {
    pub path: String,
    pub reason: SkipReason,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    pub files: Vec<ScannedFile>,
    pub skipped: Vec<Skipped>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportFile {
    pub path: String,
    pub folders: Vec<String>,
    pub title: String,
    pub encoding: aa_mlt::Encoding,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportOutcome {
    pub folders: usize,
    pub bundles: usize,
    pub aas: usize,
    pub skipped: Vec<Skipped>,
    /// 처음 만든 묶음의 ID.
    pub first: Option<String>,
    pub changed: bool,
    pub dirty: bool,
    pub can_undo: bool,
    pub can_redo: bool,
}

/// 이보다 큰 MLT 파일은 건너뛴다.
pub const MAX_MLT_BYTES: u64 = 16 * 1024 * 1024;

/// 미리보기에 담는 줄 수.
const PREVIEW_LINES: usize = 20;

const FALLBACK_ROOT_NAME: &str = "MLT";

fn skipped(path: &Path, reason: SkipReason) -> Skipped {
    Skipped {
        path: path.to_string_lossy().into_owned(),
        reason,
    }
}

fn io_error(path: &Path) -> AppError {
    AppError::Io {
        path: path.to_string_lossy().into_owned(),
    }
}

/// 파일 하나를 읽는다. 크기를 먼저 보고, 큰 파일은 읽지 않는다. 크기를 본 뒤 파일이 커져도
/// 한도보다 한 바이트 더까지만 읽어 큰 파일로 친다.
fn read_limited(path: &Path) -> Result<Vec<u8>, SkipReason> {
    let meta = std::fs::metadata(path).map_err(|_| SkipReason::Read)?;
    if !meta.is_file() {
        return Err(SkipReason::Read);
    }
    if meta.len() > MAX_MLT_BYTES {
        return Err(SkipReason::TooLarge);
    }
    let file = std::fs::File::open(path).map_err(|_| SkipReason::Read)?;
    read_capped(file, MAX_MLT_BYTES)
}

/// `limit` 바이트까지 읽는다. 그보다 많으면 `TooLarge`.
fn read_capped(r: impl std::io::Read, limit: u64) -> Result<Vec<u8>, SkipReason> {
    use std::io::Read;
    let mut bytes = Vec::new();
    r.take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| SkipReason::Read)?;
    if bytes.len() as u64 > limit {
        return Err(SkipReason::TooLarge);
    }
    Ok(bytes)
}

fn title_of(path: &Path) -> String {
    path.file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default()
}

/// 읽은 바이트를 판별해 훑은 결과로 만든다. AA가 없으면 `None`.
fn scan_bytes(
    path: &Path,
    folders: Vec<String>,
    bytes: &[u8],
    forced: Option<aa_mlt::Encoding>,
) -> Option<ScannedFile> {
    let (encoding, sure) = match forced {
        Some(e) => (e, true),
        None => {
            let d = aa_mlt::detect(bytes);
            (d.encoding, d.sure)
        }
    };
    let (text, _) = aa_mlt::decode(bytes, encoding);
    let blocks = aa_mlt::split(&text);
    let first = blocks.first()?;
    let preview = first
        .lines()
        .take(PREVIEW_LINES)
        .collect::<Vec<_>>()
        .join("\n");
    Some(ScannedFile {
        path: path.to_string_lossy().into_owned(),
        folders,
        title: title_of(path),
        encoding,
        sure,
        aa_count: blocks.len(),
        preview,
    })
}

/// 폴더 안의 `.mlt` 파일을 모은다(경로, 만들 폴더 이름들). 숨김 항목과 심볼릭 링크는 건너뛴다.
fn walk(
    root: &Path,
    root_name: &str,
    skipped_out: &mut Vec<Skipped>,
) -> Vec<(PathBuf, Vec<String>)> {
    let mut found = Vec::new();
    let mut stack = vec![(root.to_path_buf(), vec![root_name.to_string()])];
    while let Some((dir, names)) = stack.pop() {
        let Ok(read) = std::fs::read_dir(&dir) else {
            skipped_out.push(skipped(&dir, SkipReason::Read));
            continue;
        };
        for item in read {
            let Ok(item) = item else {
                skipped_out.push(skipped(&dir, SkipReason::Read));
                continue;
            };
            let Ok(kind) = item.file_type() else {
                skipped_out.push(skipped(&item.path(), SkipReason::Read));
                continue;
            };
            if kind.is_symlink() {
                continue;
            }
            let os_name = item.file_name();
            let name = os_name.to_string_lossy();
            if name.starts_with('.') {
                continue;
            }
            let path = item.path();
            if kind.is_dir() {
                // UTF-8이 아닌 폴더 이름은 폴더 이름으로 쓸 수 없다.
                let Some(n) = os_name.to_str() else {
                    skipped_out.push(skipped(&path, SkipReason::Read));
                    continue;
                };
                let mut sub = names.clone();
                sub.push(n.to_string());
                stack.push((path, sub));
            } else if kind.is_file()
                && path
                    .extension()
                    .is_some_and(|e| e.eq_ignore_ascii_case("mlt"))
            {
                // 경로를 문자열로 주고받으므로 UTF-8이 아닌 이름은 읽을 수 없는 파일로 건너뛴다.
                if os_name.to_str().is_none() {
                    skipped_out.push(skipped(&path, SkipReason::Read));
                    continue;
                }
                found.push((path, names.clone()));
            }
        }
    }
    found
}

impl Library {
    /// 경로는 파일들이거나 폴더 하나다. 저장소를 건드리지 않는다.
    /// 파일은 하나씩 읽고 바로 버리므로 모든 바이트를 한꺼번에 들고 있지 않는다.
    pub fn scan_mlt(
        &self,
        paths: &[PathBuf],
        progress: &dyn Fn(Progress),
    ) -> Result<ScanResult, AppError> {
        let mut skipped_out = Vec::new();
        let mut candidates: Vec<(PathBuf, Vec<String>)> = Vec::new();
        let single_dir = match paths {
            [one] => {
                let meta = std::fs::metadata(one).map_err(|_| io_error(one))?;
                meta.is_dir().then_some(one)
            }
            _ => None,
        };
        if let Some(dir) = single_dir {
            let abs = std::path::absolute(dir).map_err(|_| io_error(dir))?;
            // 폴더 자체를 읽을 수 없으면 오류로 알린다.
            std::fs::read_dir(&abs).map_err(|_| io_error(dir))?;
            let root_name = abs
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| FALLBACK_ROOT_NAME.into());
            candidates = walk(&abs, &root_name, &mut skipped_out);
        } else {
            for p in paths {
                match std::path::absolute(p) {
                    Ok(abs) if abs.to_str().is_some() => candidates.push((abs, Vec::new())),
                    _ => skipped_out.push(skipped(p, SkipReason::Read)),
                }
            }
        }
        candidates.sort_by(|a, b| a.0.cmp(&b.0));
        let total = candidates.len();
        let mut files = Vec::new();
        for (i, (path, folders)) in candidates.into_iter().enumerate() {
            match read_limited(&path) {
                Err(reason) => skipped_out.push(skipped(&path, reason)),
                Ok(bytes) => match scan_bytes(&path, folders, &bytes, None) {
                    Some(f) => files.push(f),
                    None => skipped_out.push(skipped(&path, SkipReason::Empty)),
                },
            }
            progress(Progress { done: i + 1, total });
        }
        // 경로 순서는 경로 문자열(코드 포인트 순)로 맞춘다. `Path`의 비교는 구성 요소 단위라 다르다.
        files.sort_by(|a, b| a.path.cmp(&b.path));
        skipped_out.sort_by(|a, b| a.path.cmp(&b.path));
        Ok(ScanResult {
            files,
            skipped: skipped_out,
        })
    }

    /// 한 파일을 다른 인코딩으로 다시 읽는다(불확실한 파일의 미리보기).
    pub fn rescan_mlt(
        &self,
        path: &Path,
        encoding: aa_mlt::Encoding,
    ) -> Result<ScannedFile, AppError> {
        let abs = std::path::absolute(path).map_err(|_| io_error(path))?;
        let bytes = read_limited(&abs).map_err(|_| io_error(path))?;
        Ok(
            scan_bytes(&abs, Vec::new(), &bytes, Some(encoding)).unwrap_or_else(|| ScannedFile {
                path: abs.to_string_lossy().into_owned(),
                folders: Vec::new(),
                title: title_of(&abs),
                encoding,
                sure: true,
                aa_count: 0,
                preview: String::new(),
            }),
        )
    }

    /// 훑은 파일들을 `parent` 아래에 가져온다. 커밋 하나, 실행 취소 한 단계다.
    pub fn import_mlt(
        &self,
        key: &str,
        parent: Option<&str>,
        files: &[ImportFile],
        progress: &dyn Fn(Progress),
    ) -> Result<ImportOutcome, AppError> {
        self.editable_entry(key)?;
        let edit_lock = self.edit_lock(key);
        let _serial = lock(&edit_lock);
        // 기다리는 사이 지금 브랜치가 바뀌었을 수 있어 잠금을 잡은 뒤 다시 읽는다.
        let entry = self.entry(key)?;
        let store = Store::open(&self.entry_path(&entry)?)?;
        let branch = self.editable_work(&entry, &store)?;
        let main = branch.base()?;
        let work = branch
            .tip(&store)?
            .ok_or_else(|| internal("브랜치에 저장된 상태가 없습니다"))?;
        if store.read_manifest(work)?.format > FORMAT {
            return Err(AppError::NeedsAppUpdate);
        }
        self.ensure_synced(key, &store, &branch)?;
        let mut w = self.read_working_with(key, &store, work, &[])?;
        let parent = parent.map(str::to_string);
        w.check_folder(&parent)?;
        let mut used = Ids(w.folders.iter().map(|f| f.id.clone()).collect());
        used.0.extend(w.names.iter().cloned());

        let mut skipped_out = Vec::new();
        let mut made: HashMap<Vec<String>, String> = HashMap::new();
        let (mut folder_count, mut aa_count) = (0, 0);
        let mut first = None;
        let total = files.len();
        for (i, f) in files.iter().enumerate() {
            progress(Progress { done: i, total });
            let path = Path::new(&f.path);
            let (Ok(title), Ok(names)) = (
                clean_name(&f.title),
                f.folders
                    .iter()
                    .map(|n| clean_name(n))
                    .collect::<Result<Vec<_>, _>>(),
            ) else {
                skipped_out.push(skipped(path, SkipReason::Read));
                continue;
            };
            let bytes = match read_limited(path) {
                Ok(b) => b,
                Err(reason) => {
                    skipped_out.push(skipped(path, reason));
                    continue;
                }
            };
            // 사람이 인코딩을 골랐으므로 대체 문자가 들어가도 넣는다.
            let (text, _) = aa_mlt::decode(&bytes, f.encoding);
            drop(bytes);
            let blocks = aa_mlt::split(&text);
            if blocks.is_empty() {
                skipped_out.push(skipped(path, SkipReason::Empty));
                continue;
            }
            // 폴더 사슬은 받아들이기로 한 파일에서만 만든다.
            let mut at = parent.clone();
            for depth in 1..=names.len() {
                let prefix = names[..depth].to_vec();
                at = Some(match made.get(&prefix) {
                    Some(id) => id.clone(),
                    None => {
                        let id = used.fresh();
                        w.folders.push(Folder {
                            id: id.clone(),
                            name: names[depth - 1].clone(),
                            parent: at.clone(),
                            extra: Extra::new(),
                        });
                        w.folders_dirty = true;
                        folder_count += 1;
                        made.insert(prefix, id.clone());
                        id
                    }
                });
            }
            let id = used.fresh();
            let entries = blocks
                .into_iter()
                .map(|body| {
                    Entry::Aa(Aa {
                        id: used.fresh(),
                        title: None,
                        tags: Vec::new(),
                        body,
                        extra: Extra::new(),
                    })
                })
                .collect::<Vec<_>>();
            aa_count += entries.len();
            w.names.insert(id.clone());
            w.bundles_dirty.insert(id.clone());
            w.bundles.insert(
                id.clone(),
                Bundle {
                    meta: BundleMeta {
                        format: FORMAT,
                        id: id.clone(),
                        title,
                        parent: at,
                        tags: Vec::new(),
                        source: None,
                        extra: Extra::new(),
                    },
                    entries,
                },
            );
            first.get_or_insert(id);
        }
        progress(Progress { done: total, total });

        let bundle_count = w.bundles_dirty.len();
        let changes = file_changes(&w)?;
        if changes.is_empty() {
            let o = self.outcome(key, &store, &branch, None, false)?;
            return Ok(ImportOutcome {
                folders: 0,
                bundles: 0,
                aas: 0,
                skipped: skipped_out,
                first: None,
                changed: false,
                dirty: o.dirty,
                can_undo: o.can_undo,
                can_redo: o.can_redo,
            });
        }
        let commit = store.commit_changes(work, &[main], &changes, &local_signature(), "draft")?;
        let prev = store.tip(&branch.draft_ref)?;
        self.set_draft(key, &store, &branch, main, Some(commit), prev)?;
        self.push_history(key, &store, &branch, prev)?;
        let o = self.outcome(key, &store, &branch, None, true)?;
        Ok(ImportOutcome {
            folders: folder_count,
            bundles: bundle_count,
            aas: aa_count,
            skipped: skipped_out,
            first,
            changed: true,
            dirty: o.dirty,
            can_undo: o.can_undo,
            can_redo: o.can_redo,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn read_capped_refuses_more_than_limit() {
        // 크기를 본 뒤 파일이 커졌어도 한도를 넘게 읽지 않는다
        assert_eq!(
            read_capped(std::io::Cursor::new(vec![b'a'; 11]), 10),
            Err(SkipReason::TooLarge)
        );
        assert_eq!(
            read_capped(std::io::Cursor::new(vec![b'a'; 10]), 10),
            Ok(vec![b'a'; 10])
        );
    }
}
