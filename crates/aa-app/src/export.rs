//! MLT로 내보내기. 지금 모습(초안이 있으면 초안)을 한 커밋에서 읽어 쓴다.
//! 저장소는 건드리지 않으므로 구독한 저장소도 되고, 편집 잠금도 잡지 않는다.

use crate::error::AppError;
use crate::import::Progress;
use crate::library::{Library, internal};
use aa_format::{Bundle, Entry, Folder};
use aa_git::{Oid, Store};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ExportSource {
    Bundle { id: String },
    Folder { id: String },
    Repo,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Unmappable {
    pub bundle_id: String,
    pub title: String,
    pub count: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportCheck {
    pub bundles: usize,
    pub aas: usize,
    pub unmappable: Vec<Unmappable>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportOutcome {
    pub files: usize,
    /// 만든 파일 또는 폴더의 경로.
    pub root: String,
}

/// 제목이 비었을 때의 파일 이름. 디스크에 쓰는 이름이라 화면 문구가 아니다.
const DEFAULT_STEM: &str = "묶음";
/// 파일 이름 줄기의 최대 글자 수.
const MAX_STEM_CHARS: usize = 100;
/// 파일 이름 줄기의 최대 UTF-8 바이트 수. 흔한 리눅스 파일 시스템의 이름 한도(255바이트)에
/// ` (2)`와 확장자가 붙을 자리를 남긴다.
const MAX_STEM_BYTES: usize = 200;
const EXTENSION: &str = "mlt";

const RESERVED: [&str; 4] = ["CON", "PRN", "AUX", "NUL"];

fn is_reserved(stem: &str) -> bool {
    // Windows는 첫 `.` 앞만 장치 이름으로 본다(`NUL.txt`도 장치다).
    let head = stem.split('.').next().unwrap_or("");
    let up = head.trim_end().to_uppercase();
    if RESERVED.contains(&up.as_str()) {
        return true;
    }
    ["COM", "LPT"].iter().any(|p| {
        up.strip_prefix(p)
            .is_some_and(|n| matches!(n.as_bytes(), [b'1'..=b'9']))
    })
}

/// 제목을 파일 이름으로 바꾼다(확장자 없이).
pub fn file_stem(title: &str) -> String {
    let mut replaced = String::new();
    for c in title
        .chars()
        .map(|c| {
            if c.is_control() || "\\/:*?\"<>|".contains(c) {
                '_'
            } else {
                c
            }
        })
        .take(MAX_STEM_CHARS)
    {
        // 글자 경계에서 자르므로 늘 올바른 UTF-8이다.
        if replaced.len() + c.len_utf8() > MAX_STEM_BYTES {
            break;
        }
        replaced.push(c);
    }
    let trimmed = replaced.trim_end_matches(['.', ' ']);
    if trimmed.is_empty() {
        return DEFAULT_STEM.to_string();
    }
    if is_reserved(trimmed) {
        return format!("_{trimmed}");
    }
    trimmed.to_string()
}

/// 한 폴더 안에서 쓴 이름들. 대소문자를 무시하고 비교한다.
struct Names(HashSet<String>);

impl Names {
    /// `stem`에 `extension`을 붙인 이름이 비어 있으면 그대로, 아니면 ` (2)`, ` (3)`…을 붙여 돌려준다.
    fn take(&mut self, stem: &str, extension: Option<&str>) -> String {
        let make = |n: usize| {
            let base = if n == 1 {
                stem.to_string()
            } else {
                format!("{stem} ({n})")
            };
            match extension {
                Some(e) => format!("{base}.{e}"),
                None => base,
            }
        };
        let mut n = 1;
        loop {
            let name = make(n);
            if self.0.insert(name.to_lowercase()) {
                return name;
            }
            n += 1;
        }
    }
}

/// 한 커밋에서 읽은 내보낼 것들.
struct Loaded {
    title: String,
    folders: Vec<Folder>,
    bundles: Vec<Bundle>,
}

impl Loaded {
    /// 저장소 전체를 내보낼 때 아무것도 빠지지 않게 한다. 없는 폴더를 부모로 가리키는 것은 맨 위로 올리고,
    /// 부모가 서로를 맴도는 폴더는 ID가 가장 작은 폴더에서 끊어 맨 위로 올린다.
    fn attach_stray_to_root(&mut self) {
        let ids: HashSet<String> = self.folders.iter().map(|f| f.id.clone()).collect();
        for f in &mut self.folders {
            if f.parent.as_ref().is_some_and(|p| !ids.contains(p)) {
                f.parent = None;
            }
        }
        for b in &mut self.bundles {
            if b.meta.parent.as_ref().is_some_and(|p| !ids.contains(p)) {
                b.meta.parent = None;
            }
        }
        let index: std::collections::HashMap<String, usize> = self
            .folders
            .iter()
            .enumerate()
            .map(|(i, f)| (f.id.clone(), i))
            .collect();
        // 0 = 아직, 1 = 지금 걷는 길 위, 2 = 끝난 것
        let mut state = vec![0u8; self.folders.len()];
        for start in 0..self.folders.len() {
            let mut path = Vec::new();
            let mut cur = Some(start);
            while let Some(i) = cur {
                match state[i] {
                    2 => break,
                    1 => {
                        let from = path.iter().position(|&p| p == i).unwrap_or(0);
                        let folders = &self.folders;
                        let smallest = path[from..]
                            .iter()
                            .copied()
                            .min_by(|&a: &usize, &b: &usize| folders[a].id.cmp(&folders[b].id));
                        if let Some(k) = smallest {
                            self.folders[k].parent = None;
                        }
                        break;
                    }
                    _ => {}
                }
                state[i] = 1;
                path.push(i);
                cur = self.folders[i]
                    .parent
                    .as_ref()
                    .and_then(|p| index.get(p).copied());
            }
            for i in path {
                state[i] = 2;
            }
        }
    }

    fn child_folders(&self, parent: Option<&str>) -> Vec<&Folder> {
        let mut v: Vec<&Folder> = self
            .folders
            .iter()
            .filter(|f| f.parent.as_deref() == parent)
            .collect();
        v.sort_by(|a, b| (&a.name, &a.id).cmp(&(&b.name, &b.id)));
        v
    }

    fn child_bundles(&self, parent: Option<&str>) -> Vec<&Bundle> {
        let mut v: Vec<&Bundle> = self
            .bundles
            .iter()
            .filter(|b| b.meta.parent.as_deref() == parent)
            .collect();
        v.sort_by(|a, b| (&a.meta.title, &a.meta.id).cmp(&(&b.meta.title, &b.meta.id)));
        v
    }

    /// `parent` 아래의 모든 묶음. 폴더가 서로를 부모로 삼아 맴돌아도 한 번씩만 지난다.
    fn bundles_under<'a>(
        &'a self,
        parent: Option<&str>,
        seen: &mut HashSet<&'a str>,
        out: &mut Vec<&'a Bundle>,
    ) {
        out.extend(self.child_bundles(parent));
        for f in self.child_folders(parent) {
            if seen.insert(&f.id) {
                self.bundles_under(Some(&f.id), seen, out);
            }
        }
    }
}

/// 묶음 하나의 MLT 글. 빈 묶음은 빈 글이다.
fn mlt_text(bundle: &Bundle) -> String {
    let blocks: Vec<&str> = bundle
        .entries
        .iter()
        .map(|e| match e {
            Entry::Aa(a) => a.body.as_str(),
            Entry::Section(s) => s.title.as_str(),
        })
        .collect();
    aa_mlt::join(&blocks)
}

fn aa_count(bundle: &Bundle) -> usize {
    bundle
        .entries
        .iter()
        .filter(|e| matches!(e, Entry::Aa(_)))
        .count()
}

fn io_error(path: &Path) -> AppError {
    AppError::Io {
        path: path.to_string_lossy().into_owned(),
    }
}

/// 내보낼 수 있는 인코딩만 통과시킨다.
fn check_encoding(encoding: aa_mlt::Encoding) -> Result<(), AppError> {
    match encoding {
        aa_mlt::Encoding::Utf8 | aa_mlt::Encoding::ShiftJis => Ok(()),
        aa_mlt::Encoding::Cp949 => Err(AppError::Internal {
            detail: "encoding".into(),
        }),
    }
}

fn encode(text: &str, encoding: aa_mlt::Encoding) -> Result<aa_mlt::Encoded, AppError> {
    aa_mlt::encode(text, encoding).map_err(internal)
}

fn bundle_bytes(bundle: &Bundle, encoding: aa_mlt::Encoding) -> Result<Vec<u8>, AppError> {
    Ok(encode(&mlt_text(bundle), encoding)?.bytes)
}

/// `dir` 아래에 새 파일을 만들어 `bytes`를 쓴다. 파일 시스템이 이미 있다고 하면 다음 번호로 넘어가므로
/// 있는 파일을 덮어쓰지 않는다. 쓴 파일의 경로를 돌려준다.
fn write_new_file(
    dir: &Path,
    names: &mut Names,
    stem: &str,
    bytes: &[u8],
) -> Result<PathBuf, AppError> {
    use std::io::Write;
    loop {
        let path = dir.join(names.take(stem, Some(EXTENSION)));
        match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
        {
            Ok(mut file) => {
                file.write_all(bytes).map_err(|_| io_error(&path))?;
                return Ok(path);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(_) => return Err(io_error(&path)),
        }
    }
}

/// 겹치지 않을 임시 파일 이름의 꼬리. 표준 라이브러리의 무작위 해시 키로 만든다.
fn random_tag() -> String {
    use std::hash::{BuildHasher, Hasher};
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_u128(
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos()),
    );
    h.write_u32(std::process::id());
    format!("{:016x}", h.finish())
}

/// `dest`를 `bytes`로 바꾼다. 같은 폴더에 새 임시 파일(`.<이름>.<무작위>.tmp`)을 만들어 다 쓴 뒤
/// `dest` 위로 옮기므로, 도중에 실패해도 원래 파일은 그대로다. 실패하면 임시 파일을 지우고
/// `Io { path: dest }`를 돌려준다.
fn replace_file(dest: &Path, bytes: &[u8]) -> Result<(), AppError> {
    use std::io::Write;
    let dir = match dest.parent() {
        Some(p) if !p.as_os_str().is_empty() => p,
        _ => Path::new("."),
    };
    // 임시 이름이 이름 길이 한도를 넘지 않게 앞부분만 쓴다.
    let name: String = dest
        .file_name()
        .map(|n| n.to_string_lossy().chars().take(40).collect())
        .unwrap_or_default();
    let (tmp, mut file) = loop {
        let tmp = dir.join(format!(".{name}.{}.tmp", random_tag()));
        match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp)
        {
            Ok(file) => break (tmp, file),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(_) => return Err(io_error(dest)),
        }
    };
    let written = file
        .write_all(bytes)
        .and_then(|()| file.sync_all())
        .and_then(|()| {
            drop(file);
            std::fs::rename(&tmp, dest)
        });
    if written.is_err() {
        let _ = std::fs::remove_file(&tmp);
        return Err(io_error(dest));
    }
    Ok(())
}

impl Library {
    /// 지금 모습을 한 커밋에서 읽는다. 묶음 하나만 내보낼 때는 그 묶음만 읽는다.
    fn load_export(&self, key: &str, source: &ExportSource) -> Result<Loaded, AppError> {
        let entry = self.entry(key)?;
        let store = Store::open(&self.entry_path(&entry)?)?;
        let commit = self
            .work(&entry, &store)?
            .tip(&store)?
            .ok_or_else(|| internal("저장소에 저장된 상태가 없습니다"))?;
        let manifest = store.read_manifest(commit)?;
        if let ExportSource::Bundle { id } = source {
            let blobs = store.bundle_blobs(commit)?;
            let blob = blobs
                .into_iter()
                .find(|(name, _)| name == id)
                .map(|(_, blob)| blob)
                .ok_or_else(|| AppError::UnknownBundle {
                    key: key.into(),
                    bundle: id.clone(),
                })?;
            return Ok(Loaded {
                title: manifest.title,
                folders: Vec::new(),
                bundles: vec![store.read_bundle_blob(blob)?],
            });
        }
        let folders = store.read_folders(commit)?;
        if let ExportSource::Folder { id } = source
            && !folders.iter().any(|f| &f.id == id)
        {
            return Err(AppError::UnknownFolder {
                key: key.into(),
                folder: id.clone(),
            });
        }
        let blobs: Vec<(String, Oid)> = store.bundle_blobs(commit)?;
        let mut bundles = Vec::with_capacity(blobs.len());
        for (_, blob) in blobs {
            bundles.push(store.read_bundle_blob(blob)?);
        }
        let mut loaded = Loaded {
            title: manifest.title,
            folders,
            bundles,
        };
        if matches!(source, ExportSource::Repo) {
            loaded.attach_stray_to_root();
        }
        Ok(loaded)
    }

    /// 아무것도 쓰지 않는다. `encoding`이 ShiftJis일 때만 `unmappable`을 채운다.
    pub fn check_export(
        &self,
        key: &str,
        source: &ExportSource,
        encoding: aa_mlt::Encoding,
    ) -> Result<ExportCheck, AppError> {
        check_encoding(encoding)?;
        let loaded = self.load_export(key, source)?;
        let selected = select(&loaded, source);
        let mut unmappable = Vec::new();
        if encoding == aa_mlt::Encoding::ShiftJis {
            for b in &selected {
                let count = encode(&mlt_text(b), encoding)?.unmappable;
                if count > 0 {
                    unmappable.push(Unmappable {
                        bundle_id: b.meta.id.clone(),
                        title: b.meta.title.clone(),
                        count,
                    });
                }
            }
            unmappable.sort_by(|a, b| (&a.title, &a.bundle_id).cmp(&(&b.title, &b.bundle_id)));
        }
        Ok(ExportCheck {
            bundles: selected.len(),
            aas: selected.iter().map(|b| aa_count(b)).sum(),
            unmappable,
        })
    }

    /// 묶음이면 `dest`는 만들 파일의 경로(있으면 덮어쓴다), 폴더와 저장소면 있는 폴더다.
    /// 폴더와 저장소는 그 안에 새 폴더를 만들어 거기에만 쓰므로 있는 것을 덮어쓰지 않는다.
    /// 묶음은 제목, ID 순으로 처리해 ` (2)` 번호가 늘 같다.
    pub fn export_mlt(
        &self,
        key: &str,
        source: &ExportSource,
        dest: &Path,
        encoding: aa_mlt::Encoding,
        progress: &dyn Fn(Progress),
    ) -> Result<ExportOutcome, AppError> {
        check_encoding(encoding)?;
        let loaded = self.load_export(key, source)?;
        match source {
            ExportSource::Bundle { .. } => {
                let bundle = &loaded.bundles[0];
                // 저장 창이 확인한 경로라 있으면 덮어쓴다. 다 쓴 뒤에만 바꿔 놓는다.
                replace_file(dest, &bundle_bytes(bundle, encoding)?)?;
                progress(Progress { done: 1, total: 1 });
                Ok(ExportOutcome {
                    files: 1,
                    root: dest.to_string_lossy().into_owned(),
                })
            }
            ExportSource::Folder { id } => {
                let name = loaded
                    .folders
                    .iter()
                    .find(|f| &f.id == id)
                    .map(|f| f.name.clone())
                    .unwrap_or_default();
                self.export_tree(&loaded, Some(id), &name, dest, encoding, progress)
            }
            ExportSource::Repo => {
                self.export_tree(&loaded, None, &loaded.title, dest, encoding, progress)
            }
        }
    }

    fn export_tree(
        &self,
        loaded: &Loaded,
        start: Option<&String>,
        name: &str,
        dest: &Path,
        encoding: aa_mlt::Encoding,
        progress: &dyn Fn(Progress),
    ) -> Result<ExportOutcome, AppError> {
        if !dest.is_dir() {
            return Err(io_error(dest));
        }
        let mut under = Vec::new();
        let mut seen: HashSet<&str> = start.map(String::as_str).into_iter().collect();
        loaded.bundles_under(start.map(String::as_str), &mut seen, &mut under);
        let mut run = TreeRun {
            loaded,
            encoding,
            progress,
            total: under.len(),
            done: 0,
        };
        let mut existing = Names(
            std::fs::read_dir(dest)
                .map_err(|_| io_error(dest))?
                .flatten()
                .map(|e| e.file_name().to_string_lossy().to_lowercase())
                .collect(),
        );
        let root = create_unique_dir(dest, &mut existing, &file_stem(name))?;
        let mut visited: HashSet<&str> = start.map(String::as_str).into_iter().collect();
        run.write_dir(&root, start.map(String::as_str), &mut visited)?;
        Ok(ExportOutcome {
            files: run.done,
            root: root.to_string_lossy().into_owned(),
        })
    }
}

/// 내보낼 묶음들(제목, ID 순).
fn select<'a>(loaded: &'a Loaded, source: &'a ExportSource) -> Vec<&'a Bundle> {
    match source {
        ExportSource::Bundle { .. } => loaded.bundles.iter().collect(),
        ExportSource::Folder { id } => {
            let mut out = Vec::new();
            let mut seen: HashSet<&str> = HashSet::from([id.as_str()]);
            loaded.bundles_under(Some(id), &mut seen, &mut out);
            out.sort_by(|a, b| (&a.meta.title, &a.meta.id).cmp(&(&b.meta.title, &b.meta.id)));
            out
        }
        ExportSource::Repo => {
            let mut out = Vec::new();
            loaded.bundles_under(None, &mut HashSet::new(), &mut out);
            out.sort_by(|a, b| (&a.meta.title, &a.meta.id).cmp(&(&b.meta.title, &b.meta.id)));
            out
        }
    }
}

/// `dir` 아래에 `stem`이나 ` (2)`, ` (3)`…을 붙인 새 폴더를 만든다. 있는 것은 건드리지 않는다.
fn create_unique_dir(dir: &Path, names: &mut Names, stem: &str) -> Result<PathBuf, AppError> {
    loop {
        let path = dir.join(names.take(stem, None));
        match std::fs::create_dir(&path) {
            Ok(()) => return Ok(path),
            // 읽은 뒤에 생긴 것과 겹쳤다. 이름은 이미 쓴 것으로 표시되어 다음 번호로 간다.
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(_) => return Err(io_error(&path)),
        }
    }
}

struct TreeRun<'a> {
    loaded: &'a Loaded,
    encoding: aa_mlt::Encoding,
    progress: &'a dyn Fn(Progress),
    total: usize,
    done: usize,
}

impl<'a> TreeRun<'a> {
    /// `dir`(새로 만든 빈 폴더)에 `parent` 아래를 쓴다. 폴더가 먼저, 묶음이 다음이고 각각 이름순이다.
    fn write_dir(
        &mut self,
        dir: &Path,
        parent: Option<&str>,
        visited: &mut HashSet<&'a str>,
    ) -> Result<(), AppError> {
        let loaded = self.loaded;
        let mut names = Names(HashSet::new());
        for f in loaded.child_folders(parent) {
            if !visited.insert(&f.id) {
                continue;
            }
            let path = create_unique_dir(dir, &mut names, &file_stem(&f.name))?;
            self.write_dir(&path, Some(&f.id), visited)?;
        }
        for b in loaded.child_bundles(parent) {
            let bytes = bundle_bytes(b, self.encoding)?;
            write_new_file(dir, &mut names, &file_stem(&b.meta.title), &bytes)?;
            self.done += 1;
            (self.progress)(Progress {
                done: self.done,
                total: self.total,
            });
        }
        Ok(())
    }
}
