//! 스냅샷 한 벌을 bare 저장소의 커밋으로 쓰고 읽는다. 작업 폴더는 쓰지 않는다.

use std::path::Path;

use aa_format::{
    Bundle, FOLDERS_PATH, Folder, FormatError, MANIFEST_PATH, Manifest, Snapshot, bundle_path,
    is_valid_id, parse_bundle, parse_folders, parse_manifest, serialize_bundle, serialize_folders,
    serialize_manifest,
};
pub use git2::Oid;

const BUNDLES_DIR: &str = "bundles";
const FILE_MODE: i32 = 0o100644;
const DIR_MODE: i32 = 0o040000;

/// 커밋의 작성자이자 커미터.
#[derive(Debug, Clone, PartialEq)]
pub struct Signature {
    pub name: String,
    pub email: String,
}

/// GitHub noreply 주소를 쓰는 작성자. 개인 이메일이 커밋에 남지 않게 한다.
pub fn noreply_signature(login: &str, user_id: u64) -> Signature {
    Signature {
        name: login.to_string(),
        email: format!("{user_id}+{login}@users.noreply.github.com"),
    }
}

#[derive(Debug, thiserror::Error)]
pub enum GitError {
    #[error("git 오류: {0}")]
    Git(#[from] git2::Error),
    #[error("저장소 형식 오류: {0}")]
    Format(#[from] FormatError),
    #[error("AA 서고 저장소가 아닙니다")]
    NotAaRepo,
    #[error("원격이 앞서 있어 올릴 수 없습니다")]
    NotFastForward,
    #[error("원격이 올리기를 거절했습니다: {reason}")]
    PushDeclined { reason: String },
    #[error("인증에 실패했습니다")]
    Auth,
    /// 원격에 닿지 못했다(이름 풀이, 연결, TLS 실패).
    #[error("원격에 닿지 못했습니다")]
    Network,
    /// 서버가 403으로 거절했다.
    #[error("서버가 접근을 거절했습니다")]
    Forbidden,
    /// `file`은 경로(`bundles/<이름>.jsonl`), `id`는 그 파일 안에서 찾은 묶음 ID.
    #[error("묶음 파일 이름과 안의 ID가 다릅니다: {file} (안의 ID: {id})")]
    BundleIdMismatch { file: String, id: String },
    /// 첫 부모를 따라가는 이력에 부모가 둘 이상인 커밋이 있다.
    #[error("이력이 한 줄이 아닙니다")]
    NotLinear,
    /// 저장소 형식의 파일이 아닌 경로를 바꾸려 했다.
    #[error("바꿀 수 없는 경로입니다: {path}")]
    BadPath { path: String },
    /// 강제(`+`)나 삭제, `refs/heads/` 밖으로 올리려 했다.
    #[error("강제나 삭제로는 올리지 않습니다")]
    UnsafeRefspec,
}

/// 저장소 형식의 파일 하나에 대한 변경. `path`는 `MANIFEST_PATH`, `FOLDERS_PATH`, `bundle_path(id)` 중 하나다.
#[derive(Debug, Clone, PartialEq)]
pub enum FileChange {
    Put { path: String, text: String },
    Remove { path: String },
}

impl FileChange {
    fn path(&self) -> &str {
        match self {
            FileChange::Put { path, .. } | FileChange::Remove { path } => path,
        }
    }
}

/// 허용하는 경로면 `bundles/` 아래의 파일 이름(묶음 파일이면 `Some`)을, 아니면 `None`을 돌려준다.
fn allowed_path(path: &str) -> Option<Option<&str>> {
    if path == MANIFEST_PATH || path == FOLDERS_PATH {
        return Some(None);
    }
    let name = path.strip_prefix("bundles/")?;
    let id = name.strip_suffix(".jsonl")?;
    is_valid_id(id).then_some(Some(name))
}

pub struct Store {
    pub(crate) repo: git2::Repository,
}

fn non_utf8(file: &str) -> GitError {
    GitError::Format(FormatError::NotUtf8 {
        file: file.to_string(),
    })
}

/// 파서는 묶음 파일의 경로를 모르고 일반 이름을 적는다. 그 자리를 실제 경로로 바꾼다.
fn at_path(e: FormatError, path: &str) -> FormatError {
    let path = path.to_string();
    match e {
        FormatError::Json { line, message, .. } => FormatError::Json {
            file: path,
            line,
            message,
        },
        FormatError::Missing { line, key, .. } => FormatError::Missing {
            file: path,
            line,
            key,
        },
        FormatError::Empty { .. } => FormatError::Empty { file: path },
        FormatError::BadId { line, id, .. } => FormatError::BadId {
            file: path,
            line,
            id,
        },
        FormatError::NotUtf8 { .. } => FormatError::NotUtf8 { file: path },
        e @ FormatError::TooNew { .. } => e,
    }
}

impl Store {
    pub fn init_bare(path: &Path) -> Result<Store, GitError> {
        // 시험은 모두 이 함수로 시작하므로 여기서 사용자 설정을 격리한다.
        #[cfg(test)]
        crate::testutil::init();
        Ok(Store {
            repo: git2::Repository::init_bare(path)?,
        })
    }

    pub fn open(path: &Path) -> Result<Store, GitError> {
        Ok(Store {
            repo: git2::Repository::open_bare(path)?,
        })
    }

    /// HEAD가 가리킬 브랜치를 정한다. 브랜치가 아직 없어도 된다.
    pub fn set_head(&self, refname: &str) -> Result<(), GitError> {
        Ok(self.repo.set_head(refname)?)
    }

    /// HEAD가 가리키는 ref 이름. 분리된 HEAD면 `None`.
    pub fn head_ref(&self) -> Result<Option<String>, GitError> {
        match self.repo.find_reference("HEAD") {
            Ok(r) => Ok(r.symbolic_target()?.map(str::to_owned)),
            Err(e) if e.code() == git2::ErrorCode::NotFound => Ok(None),
            Err(e) => Err(e.into()),
        }
    }

    /// 없는 ref(아직 태어나지 않은 브랜치를 가리키는 심볼릭 ref 포함)는 `None`.
    pub fn tip(&self, refname: &str) -> Result<Option<Oid>, GitError> {
        let not_found = |e: git2::Error| {
            if e.code() == git2::ErrorCode::NotFound {
                Ok(None)
            } else {
                Err(e.into())
            }
        };
        match self.repo.find_reference(refname) {
            // 아직 없는 브랜치를 가리키는 심볼릭 ref(init_bare 직후의 HEAD)는 resolve에서 NotFound다.
            Ok(r) => match r.resolve() {
                Ok(r) => Ok(r.target()),
                Err(e) => not_found(e),
            },
            Err(e) => not_found(e),
        }
    }

    fn commit_tree(&self, commit: Oid) -> Result<git2::Tree<'_>, GitError> {
        Ok(self.repo.find_commit(commit)?.tree()?)
    }

    /// blob을 UTF-8 문자열로 읽는다. `path`는 오류에 담을 경로다.
    fn blob_text(&self, blob: Oid, path: &str) -> Result<String, GitError> {
        let blob = self.repo.find_blob(blob)?;
        String::from_utf8(blob.content().to_vec()).map_err(|_| non_utf8(path))
    }

    /// 커밋 트리에서 `path`에 있는 항목의 ID. 없으면 `None`.
    fn path_id(&self, commit: Oid, path: &str) -> Result<Option<Oid>, GitError> {
        Ok(self
            .commit_tree(commit)?
            .get_path(Path::new(path))
            .ok()
            .map(|e| e.id()))
    }

    /// 그 커밋의 맨 위에 `aa-repo.json`이 있는가. 내용은 읽지 않는다.
    pub fn has_manifest(&self, commit: Oid) -> Result<bool, GitError> {
        Ok(self.path_id(commit, MANIFEST_PATH)?.is_some())
    }

    /// 커밋의 루트 트리와 부모들.
    pub fn tree_and_parents(&self, commit: Oid) -> Result<(Oid, Vec<Oid>), GitError> {
        let c = self.repo.find_commit(commit)?;
        Ok((c.tree_id(), c.parent_ids().collect()))
    }

    /// bundles/ 아래의 *.jsonl 파일을 (파일 이름에서 확장자를 뺀 것, blob ID)로 돌려준다. 이름 오름차순.
    pub fn bundle_blobs(&self, commit: Oid) -> Result<Vec<(String, Oid)>, GitError> {
        let tree = self.commit_tree(commit)?;
        let mut out = Vec::new();
        if let Some(entry) = tree.get_name(BUNDLES_DIR)
            && let Ok(dir) = self.repo.find_tree(entry.id())
        {
            for e in dir.iter() {
                let Ok(name) = e.name() else { continue };
                let Some(stem) = name.strip_suffix(".jsonl") else {
                    continue;
                };
                if e.kind() != Some(git2::ObjectType::Blob) {
                    continue;
                }
                out.push((stem.to_string(), e.id()));
            }
        }
        out.sort_by(|a, b| a.0.cmp(&b.0));
        Ok(out)
    }

    /// 파일 이름을 모르므로 UTF-8 오류의 경로는 `bundles/<blob ID>`로 적고,
    /// 형식 오류는 파서가 적은 일반 이름(`bundle`) 그대로 둔다.
    pub fn read_bundle_blob(&self, blob: Oid) -> Result<Bundle, GitError> {
        let text = self.blob_text(blob, &format!("{BUNDLES_DIR}/{blob}"))?;
        Ok(parse_bundle(&text)?)
    }

    /// `path`(`bundles/<이름>.jsonl`)에 있던 묶음 blob을 읽는다. 오류에는 `path`를 적는다.
    pub fn read_bundle_at(&self, blob: Oid, path: &str) -> Result<Bundle, GitError> {
        let text = self.blob_text(blob, path)?;
        parse_bundle(&text).map_err(|e| at_path(e, path).into())
    }

    pub fn folders_blob(&self, commit: Oid) -> Result<Option<Oid>, GitError> {
        self.path_id(commit, FOLDERS_PATH)
    }

    /// 파일이 없으면 빈 목록.
    pub fn read_folders(&self, commit: Oid) -> Result<Vec<Folder>, GitError> {
        match self.folders_blob(commit)? {
            Some(blob) => Ok(parse_folders(&self.blob_text(blob, FOLDERS_PATH)?)?),
            None => Ok(Vec::new()),
        }
    }

    /// 매니페스트가 없으면 `NotAaRepo`.
    pub fn read_manifest(&self, commit: Oid) -> Result<Manifest, GitError> {
        let blob = self
            .path_id(commit, MANIFEST_PATH)?
            .ok_or(GitError::NotAaRepo)?;
        Ok(parse_manifest(&self.blob_text(blob, MANIFEST_PATH)?)?)
    }

    pub fn read_snapshot(&self, commit: Oid) -> Result<Snapshot, GitError> {
        let manifest = self.read_manifest(commit)?;
        let folders = self.read_folders(commit)?;
        let mut bundles = Vec::new();
        for (name, blob) in self.bundle_blobs(commit)? {
            let path = format!("{BUNDLES_DIR}/{name}.jsonl");
            let bundle = self.read_bundle_at(blob, &path)?;
            if bundle.meta.id != name {
                return Err(GitError::BundleIdMismatch {
                    file: path,
                    id: bundle.meta.id,
                });
            }
            bundles.push(bundle);
        }
        bundles.sort_by(|a, b| a.meta.id.cmp(&b.meta.id));
        Ok(Snapshot {
            manifest,
            folders,
            bundles,
        })
    }

    /// 시험용: 주어진 파일들로 커밋을 만든다. 형식 검사를 하지 않는다.
    /// 경로는 폴더 한 단계까지 쓸 수 있다. ref가 있으면 덮어쓴다.
    #[doc(hidden)]
    pub fn commit_raw_files(
        &self,
        refname: &str,
        parents: &[Oid],
        files: &[(&str, &[u8])],
        sig: &Signature,
        message: &str,
    ) -> Result<Oid, GitError> {
        let mut root = self.repo.treebuilder(None)?;
        let mut dirs: std::collections::BTreeMap<&str, git2::TreeBuilder> =
            std::collections::BTreeMap::new();
        for (path, content) in files {
            let blob = self.repo.blob(content)?;
            match path.split_once('/') {
                Some((dir, name)) => {
                    if !dirs.contains_key(dir) {
                        dirs.insert(dir, self.repo.treebuilder(None)?);
                    }
                    dirs.get_mut(dir)
                        .expect("방금 넣었다")
                        .insert(name, blob, FILE_MODE)?;
                }
                None => {
                    root.insert(path, blob, FILE_MODE)?;
                }
            }
        }
        for (dir, builder) in &dirs {
            root.insert(dir, builder.write()?, DIR_MODE)?;
        }
        let commit = self.write_commit(root.write()?, parents, sig, message)?;
        // update_ref에 ref를 넘기면 tip이 부모와 달라 거절되므로 강제로 옮긴다.
        self.repo.reference(refname, commit, true, message)?;
        Ok(commit)
    }

    /// 스냅샷을 새 커밋으로 쓰고 `refname`을 그 커밋으로 옮긴다.
    /// - ref가 이미 있으면 `parents[0]`과 같아야 한다(`parents`가 비었어도 실패). 다르면 실패하고 ref는 그대로다.
    /// - ref가 없으면 `parents`가 있든 없든 새로 만든다(이미 있는 ref를 덮어쓰지 않는다).
    pub fn commit_snapshot(
        &self,
        refname: &str,
        parents: &[Oid],
        snap: &Snapshot,
        sig: &Signature,
        message: &str,
    ) -> Result<Oid, GitError> {
        // 직렬화를 먼저 끝내 형식 오류가 객체를 남기지 않게 한다.
        let manifest = serialize_manifest(&snap.manifest)?;
        let folders = serialize_folders(&snap.folders)?;
        let mut bundle_files = Vec::new();
        for b in &snap.bundles {
            bundle_files.push((bundle_path(&b.meta.id), serialize_bundle(b)?));
        }

        let expected = self.tip(refname)?;
        if expected.is_some() && expected != parents.first().copied() {
            return Err(git2::Error::new(
                git2::ErrorCode::Modified,
                git2::ErrorClass::Reference,
                format!("{refname}이(가) 예상한 부모와 다릅니다"),
            )
            .into());
        }

        let base = match parents.first() {
            Some(&p) => Some(self.repo.find_commit(p)?.tree()?),
            None => None,
        };
        let mut root = self.repo.treebuilder(base.as_ref())?;
        root.insert(
            MANIFEST_PATH,
            self.repo.blob(manifest.as_bytes())?,
            FILE_MODE,
        )?;
        root.insert(FOLDERS_PATH, self.repo.blob(folders.as_bytes())?, FILE_MODE)?;
        // bundles/는 부모의 것에서 시작해 .jsonl 파일만 스냅샷으로 바꾼다.
        // README나 하위 폴더 같은 다른 항목은 그대로 둔다.
        let old_dir = match &base {
            Some(t) => match t.get_name(BUNDLES_DIR) {
                Some(e) if e.kind() == Some(git2::ObjectType::Tree) => {
                    Some(self.repo.find_tree(e.id())?)
                }
                _ => None,
            },
            None => None,
        };
        let mut dir = self.repo.treebuilder(old_dir.as_ref())?;
        if let Some(old) = &old_dir {
            for e in old.iter() {
                let is_bundle = e.kind() == Some(git2::ObjectType::Blob)
                    && e.name().is_ok_and(|n| n.ends_with(".jsonl"));
                if is_bundle {
                    dir.remove(e.name_bytes())?;
                }
            }
        }
        for (path, text) in &bundle_files {
            let name = path.strip_prefix("bundles/").unwrap_or(path);
            dir.insert(name, self.repo.blob(text.as_bytes())?, FILE_MODE)?;
        }
        root.insert(BUNDLES_DIR, dir.write()?, DIR_MODE)?;
        let commit = self.write_commit(root.write()?, parents, sig, message)?;

        // 기대값을 주고 ref를 옮긴다. 그 사이 ref가 바뀌었으면 실패한다.
        match expected {
            Some(old) => {
                self.repo
                    .reference_matching(refname, commit, true, old, message)?;
            }
            None => {
                self.repo.reference(refname, commit, false, message)?;
            }
        }
        Ok(commit)
    }

    fn write_commit(
        &self,
        tree: Oid,
        parents: &[Oid],
        sig: &Signature,
        message: &str,
    ) -> Result<Oid, GitError> {
        let tree = self.repo.find_tree(tree)?;
        let git_sig = git2::Signature::now(&sig.name, &sig.email)?;
        let parent_commits = parents
            .iter()
            .map(|&p| self.repo.find_commit(p))
            .collect::<Result<Vec<_>, _>>()?;
        let parent_refs: Vec<&git2::Commit> = parent_commits.iter().collect();
        Ok(self
            .repo
            .commit(None, &git_sig, &git_sig, message, &tree, &parent_refs)?)
    }

    /// `base`의 트리에 `changes`를 적용한 트리로 커밋 객체를 만든다. ref는 건드리지 않는다.
    /// `changes`에 없는 파일은 AA 저장소의 것이 아니어도 그대로 남는다.
    /// 허용하지 않는 경로가 하나라도 있으면 아무것도 쓰기 전에 `BadPath`로 실패한다.
    /// 없는 파일을 지우라는 변경은 무시한다.
    pub fn commit_changes(
        &self,
        base: Oid,
        parents: &[Oid],
        changes: &[FileChange],
        sig: &Signature,
        message: &str,
    ) -> Result<Oid, GitError> {
        let mut checked = Vec::with_capacity(changes.len());
        for c in changes {
            match allowed_path(c.path()) {
                Some(name) => checked.push((c, name)),
                None => {
                    return Err(GitError::BadPath {
                        path: c.path().to_string(),
                    });
                }
            }
        }

        let base_tree = self.commit_tree(base)?;
        let mut root = self.repo.treebuilder(Some(&base_tree))?;
        let old_dir = match base_tree.get_name(BUNDLES_DIR) {
            Some(e) if e.kind() == Some(git2::ObjectType::Tree) => {
                Some(self.repo.find_tree(e.id())?)
            }
            _ => None,
        };
        let mut dir = self.repo.treebuilder(old_dir.as_ref())?;
        let mut dir_touched = false;
        for (change, name) in checked {
            match (change, name) {
                (FileChange::Put { path, text }, None) => {
                    root.insert(path, self.repo.blob(text.as_bytes())?, FILE_MODE)?;
                }
                (FileChange::Put { text, .. }, Some(name)) => {
                    dir.insert(name, self.repo.blob(text.as_bytes())?, FILE_MODE)?;
                    dir_touched = true;
                }
                (FileChange::Remove { path }, None) => {
                    if root.get(path)?.is_some() {
                        root.remove(path)?;
                    }
                }
                (FileChange::Remove { .. }, Some(name)) => {
                    if dir.get(name)?.is_some() {
                        dir.remove(name)?;
                        dir_touched = true;
                    }
                }
            }
        }
        // bundles/를 건드리지 않았으면 부모의 것을 그대로 둔다(없던 폴더를 빈 채로 만들지 않는다).
        if dir_touched {
            root.insert(BUNDLES_DIR, dir.write()?, DIR_MODE)?;
        }
        self.write_commit(root.write()?, parents, sig, message)
    }

    /// ref를 `target`으로 옮긴다(없으면 만든다). 지금 값을 따지지 않는다.
    pub fn force_ref(&self, refname: &str, target: Oid) -> Result<(), GitError> {
        self.repo.reference(refname, target, true, "force_ref")?;
        Ok(())
    }

    /// `prefix` 아래의 ref. `prefix`는 `/`로 끝나야 한다. 이름은 `prefix`를 뗀 것, 이름순. 심볼릭 ref는 건너뛴다.
    pub fn refs_under(&self, prefix: &str) -> Result<Vec<(String, Oid)>, GitError> {
        let mut out = Vec::new();
        for r in self.repo.references()? {
            let r = r?;
            if let (Ok(name), Some(oid)) = (r.name(), r.target())
                && let Some(rest) = name.strip_prefix(prefix)
            {
                out.push((rest.to_owned(), oid));
            }
        }
        out.sort();
        Ok(out)
    }

    /// `tip`에서 닿고 `base`에서 닿지 않는 커밋의 수.
    pub fn ahead(&self, tip: Oid, base: Oid) -> Result<usize, GitError> {
        let mut walk = self.repo.revwalk()?;
        walk.push(tip)?;
        walk.hide(base)?;
        let mut n = 0;
        for id in walk {
            id?;
            n += 1;
        }
        Ok(n)
    }

    /// `tip`에서 닿고 `base`에서 닿지 않는 커밋이 하나 이상이고 모두 작성자 메일이 `email`인가.
    /// `limit`개까지만 본다(넘으면 `false`).
    pub fn only_authored_by(
        &self,
        tip: Oid,
        base: Oid,
        email: &str,
        limit: usize,
    ) -> Result<bool, GitError> {
        let mut walk = self.repo.revwalk()?;
        walk.push(tip)?;
        walk.hide(base)?;
        let mut seen = 0usize;
        for id in walk {
            seen += 1;
            if seen > limit {
                return Ok(false);
            }
            if self.repo.find_commit(id?)?.author().email_bytes() != email.as_bytes() {
                return Ok(false);
            }
        }
        Ok(seen > 0)
    }

    /// ref를 지운다. 없으면 `Ok`.
    pub fn delete_ref(&self, refname: &str) -> Result<(), GitError> {
        match self.repo.find_reference(refname) {
            Ok(mut r) => Ok(r.delete()?),
            Err(e) if e.code() == git2::ErrorCode::NotFound => Ok(()),
            Err(e) => Err(e.into()),
        }
    }

    /// 커밋의 루트 트리 ID.
    pub fn tree_of(&self, commit: Oid) -> Result<Oid, GitError> {
        Ok(self.repo.find_commit(commit)?.tree_id())
    }

    /// 커밋의 설명.
    pub fn message(&self, commit: Oid) -> Result<String, GitError> {
        let c = self.repo.find_commit(commit)?;
        Ok(String::from_utf8_lossy(c.message_bytes()).into_owned())
    }

    /// 커밋을 만든 시각(유닉스 초).
    pub fn time(&self, commit: Oid) -> Result<i64, GitError> {
        Ok(self.repo.find_commit(commit)?.time().seconds())
    }

    pub fn parents(&self, commit: Oid) -> Result<Vec<Oid>, GitError> {
        Ok(self.repo.find_commit(commit)?.parent_ids().collect())
    }

    /// from에서 첫 부모만 따라 limit개까지. from을 포함한다.
    /// 커밋 객체의 머리만 읽는다(트리는 읽지 않는다).
    pub fn first_parents(&self, from: Oid, limit: usize) -> Result<Vec<Oid>, GitError> {
        let mut out = Vec::new();
        let mut next = Some(from);
        while let Some(commit) = next {
            if out.len() >= limit {
                break;
            }
            next = self.repo.find_commit(commit)?.parent_id(0).ok();
            out.push(commit);
        }
        Ok(out)
    }

    /// `tip`에서 닿는 모든 커밋(합친 커밋의 모든 부모 포함)을 작성자와 커미터만 `sig`로 바꿔 다시 만든다.
    /// 트리, 설명, 시각(작성 시각과 시간대), 부모의 순서는 그대로라 같은 입력이면 같은 ID가 나온다.
    /// 여러 부모가 나눠 가진 이력은 한 번만 다시 만들어 그대로 나눠진다.
    /// ref는 건드리지 않고 새 끝을 돌려준다.
    pub fn rewrite_authors(&self, tip: Oid, sig: &Signature) -> Result<Oid, GitError> {
        let mut done: std::collections::HashMap<Oid, Oid> = std::collections::HashMap::new();
        // 부모를 모두 다시 만든 뒤에 그 커밋을 만든다(재귀 없이 뒤에서부터).
        let mut stack: Vec<(Oid, bool)> = vec![(tip, false)];
        while let Some((id, ready)) = stack.pop() {
            if done.contains_key(&id) {
                continue;
            }
            let c = self.repo.find_commit(id)?;
            if !ready {
                stack.push((id, true));
                for p in c.parent_ids() {
                    if !done.contains_key(&p) {
                        stack.push((p, false));
                    }
                }
                continue;
            }
            let when = c.author().when();
            let git_sig = git2::Signature::new(&sig.name, &sig.email, &when)?;
            let tree = c.tree()?;
            let parents = c
                .parent_ids()
                .map(|p| self.repo.find_commit(done[&p]))
                .collect::<Result<Vec<_>, _>>()?;
            let parents: Vec<&git2::Commit> = parents.iter().collect();
            let message = String::from_utf8_lossy(c.message_bytes());
            let new = self
                .repo
                .commit(None, &git_sig, &git_sig, &message, &tree, &parents)?;
            done.insert(id, new);
        }
        Ok(done[&tip])
    }

    pub fn author(&self, commit: Oid) -> Result<Signature, GitError> {
        let c = self.repo.find_commit(commit)?;
        let a = c.author();
        Ok(Signature {
            name: String::from_utf8_lossy(a.name_bytes()).into_owned(),
            email: String::from_utf8_lossy(a.email_bytes()).into_owned(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::{sample, sig};
    use std::path::Path;

    /// README.md와 docs/a.txt만 있는 커밋을 만든다.
    fn repo_with_readme() -> (tempfile::TempDir, Store, Oid) {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let repo = git2::Repository::open_bare(dir.path()).unwrap();
        let readme = repo.blob(b"hello\n").unwrap();
        let a = repo.blob(b"a\n").unwrap();
        let mut docs = repo.treebuilder(None).unwrap();
        docs.insert("a.txt", a, 0o100644).unwrap();
        let docs = docs.write().unwrap();
        let mut root = repo.treebuilder(None).unwrap();
        root.insert("README.md", readme, 0o100644).unwrap();
        root.insert("docs", docs, 0o040000).unwrap();
        let tree = repo.find_tree(root.write().unwrap()).unwrap();
        let s = git2::Signature::now("t", "t@example.com").unwrap();
        let c = repo
            .commit(Some("refs/heads/main"), &s, &s, "readme", &tree, &[])
            .unwrap();
        (dir, store, c)
    }

    fn blob_text(store: &Store, commit: Oid, path: &str) -> String {
        let repo = &store.repo;
        let tree = repo.find_commit(commit).unwrap().tree().unwrap();
        let entry = tree.get_path(Path::new(path)).unwrap();
        let blob = repo.find_blob(entry.id()).unwrap();
        String::from_utf8(blob.content().to_vec()).unwrap()
    }

    #[test]
    fn noreply_signature_has_id_plus_login() {
        let s = sig();
        assert_eq!(s.name, "chamchi");
        assert_eq!(s.email, "4242+chamchi@users.noreply.github.com");
    }

    #[test]
    fn snapshot_round_trips_through_a_commit() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        assert_eq!(store.tip("refs/heads/main").unwrap(), None);
        let snap = sample();
        let c = store
            .commit_snapshot("refs/heads/main", &[], &snap, &sig(), "처음")
            .unwrap();
        assert_eq!(store.tip("refs/heads/main").unwrap(), Some(c));
        assert_eq!(store.read_snapshot(c).unwrap(), snap);
        assert_eq!(
            store.author(c).unwrap().email,
            "4242+chamchi@users.noreply.github.com"
        );
        assert_eq!(store.parents(c).unwrap(), vec![]);
    }

    #[test]
    fn files_outside_the_format_are_kept() {
        let (dir, store, readme_commit) = repo_with_readme();
        assert!(matches!(
            store.read_snapshot(readme_commit),
            Err(GitError::NotAaRepo)
        ));
        let c = store
            .commit_snapshot(
                "refs/heads/main",
                &[readme_commit],
                &sample(),
                &sig(),
                "시작",
            )
            .unwrap();
        assert_eq!(blob_text(&store, c, "README.md"), "hello\n");
        assert_eq!(blob_text(&store, c, "docs/a.txt"), "a\n");
        assert_eq!(store.read_snapshot(c).unwrap(), sample());
        assert_eq!(store.parents(c).unwrap(), vec![readme_commit]);
        drop(dir);
    }

    #[test]
    fn non_bundle_files_under_bundles_dir_are_kept() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let repo = git2::Repository::open_bare(dir.path()).unwrap();
        let blob = |t: &str| repo.blob(t.as_bytes()).unwrap();
        let mut sub = repo.treebuilder(None).unwrap();
        sub.insert("x.txt", blob("x\n"), 0o100644).unwrap();
        let sub = sub.write().unwrap();
        let mut bundles = repo.treebuilder(None).unwrap();
        bundles
            .insert("README.md", blob("읽어 보세요\n"), 0o100644)
            .unwrap();
        bundles
            .insert("old0000000.jsonl", blob("{}\n"), 0o100644)
            .unwrap();
        bundles.insert("sub", sub, 0o040000).unwrap();
        let bundles = bundles.write().unwrap();
        let mut root = repo.treebuilder(None).unwrap();
        root.insert("bundles", bundles, 0o040000).unwrap();
        let tree = repo.find_tree(root.write().unwrap()).unwrap();
        let s = git2::Signature::now("t", "t@example.com").unwrap();
        let c0 = repo
            .commit(Some("refs/heads/main"), &s, &s, "시작", &tree, &[])
            .unwrap();

        let c = store
            .commit_snapshot("refs/heads/main", &[c0], &sample(), &sig(), "스냅샷")
            .unwrap();
        assert_eq!(blob_text(&store, c, "bundles/README.md"), "읽어 보세요\n");
        assert_eq!(blob_text(&store, c, "bundles/sub/x.txt"), "x\n");
        let t = store.repo.find_commit(c).unwrap().tree().unwrap();
        assert!(t.get_path(Path::new("bundles/old0000000.jsonl")).is_err());
        assert_eq!(store.read_snapshot(c).unwrap(), sample());
    }

    #[test]
    fn removed_bundle_file_disappears() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let c1 = store
            .commit_snapshot("refs/heads/main", &[], &sample(), &sig(), "1")
            .unwrap();
        let mut s2 = sample();
        s2.bundles.clear();
        let c2 = store
            .commit_snapshot("refs/heads/main", &[c1], &s2, &sig(), "2")
            .unwrap();
        assert!(store.read_snapshot(c2).unwrap().bundles.is_empty());
    }

    #[test]
    fn stale_parent_is_rejected_and_ref_is_unchanged() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let c1 = store
            .commit_snapshot("refs/heads/main", &[], &sample(), &sig(), "1")
            .unwrap();
        let c2 = store
            .commit_snapshot("refs/heads/main", &[c1], &sample(), &sig(), "2")
            .unwrap();
        assert!(
            store
                .commit_snapshot("refs/heads/main", &[c1], &sample(), &sig(), "3")
                .is_err()
        );
        assert_eq!(store.tip("refs/heads/main").unwrap(), Some(c2));
    }

    #[test]
    fn newer_format_cannot_be_committed() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let mut s = sample();
        s.manifest.format = 2;
        assert!(matches!(
            store.commit_snapshot("refs/heads/main", &[], &s, &sig(), "x"),
            Err(GitError::Format(_))
        ));
        assert_eq!(store.tip("refs/heads/main").unwrap(), None);
    }

    #[test]
    fn set_head_and_head_ref_round_trip() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        store.set_head("refs/heads/trunk").unwrap();
        assert_eq!(
            store.head_ref().unwrap(),
            Some("refs/heads/trunk".to_string())
        );
        let c = store
            .commit_snapshot("refs/heads/trunk", &[], &sample(), &sig(), "1")
            .unwrap();
        assert_eq!(store.tip("HEAD").unwrap(), Some(c));
    }

    #[test]
    fn head_ref_is_none_when_detached() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let c = store
            .commit_snapshot("refs/heads/main", &[], &sample(), &sig(), "1")
            .unwrap();
        store.repo.set_head_detached(c).unwrap();
        assert_eq!(store.head_ref().unwrap(), None);
    }

    #[test]
    fn tip_of_unborn_symbolic_ref_is_none() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        // init_bare 직후 HEAD는 아직 없는 브랜치를 가리킨다.
        assert_eq!(store.tip("HEAD").unwrap(), None);
    }

    #[test]
    fn new_branch_can_be_created_from_a_parent() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let c1 = store
            .commit_snapshot("refs/heads/main", &[], &sample(), &sig(), "1")
            .unwrap();
        let c2 = store
            .commit_snapshot(
                "refs/heads/aalib/proposal-x",
                &[c1],
                &sample(),
                &sig(),
                "제안",
            )
            .unwrap();
        assert_eq!(store.tip("refs/heads/aalib/proposal-x").unwrap(), Some(c2));
        assert_eq!(store.parents(c2).unwrap(), vec![c1]);
        assert_eq!(store.tip("refs/heads/main").unwrap(), Some(c1));
    }

    #[test]
    fn empty_parents_on_existing_ref_is_rejected() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let c1 = store
            .commit_snapshot("refs/heads/main", &[], &sample(), &sig(), "1")
            .unwrap();
        assert!(
            store
                .commit_snapshot("refs/heads/main", &[], &sample(), &sig(), "2")
                .is_err()
        );
        assert_eq!(store.tip("refs/heads/main").unwrap(), Some(c1));
    }

    fn second_bundle() -> Bundle {
        let mut b = sample().bundles.remove(0);
        b.meta.id = "aaaaaaaaaa".into();
        b.meta.title = "강아지".into();
        b
    }

    fn two_bundle_snapshot() -> Snapshot {
        let mut s = sample();
        s.bundles.push(second_bundle());
        s
    }

    fn raw_manifest() -> String {
        serialize_manifest(&Manifest::new("시험 서고")).unwrap()
    }

    #[test]
    fn bundle_blobs_lists_only_jsonl_sorted() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let c0 = store
            .commit_raw_files(
                "refs/heads/main",
                &[],
                &[("bundles/README.md", "읽어 보세요\n".as_bytes())],
                &sig(),
                "시작",
            )
            .unwrap();
        let c = store
            .commit_snapshot(
                "refs/heads/main",
                &[c0],
                &two_bundle_snapshot(),
                &sig(),
                "스냅샷",
            )
            .unwrap();
        let names: Vec<String> = store
            .bundle_blobs(c)
            .unwrap()
            .into_iter()
            .map(|(n, _)| n)
            .collect();
        assert_eq!(names, vec!["aaaaaaaaaa", "bbbbbbbbbb"]);
    }

    #[test]
    fn bundle_blobs_is_empty_without_bundles_dir() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let c = store
            .commit_raw_files("refs/heads/main", &[], &[("a.txt", b"a\n")], &sig(), "x")
            .unwrap();
        assert!(store.bundle_blobs(c).unwrap().is_empty());
    }

    #[test]
    fn unchanged_bundle_keeps_its_blob_id() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let s1 = two_bundle_snapshot();
        let c1 = store
            .commit_snapshot("refs/heads/main", &[], &s1, &sig(), "1")
            .unwrap();
        let mut s2 = s1.clone();
        s2.bundles[0].meta.title = "고친 제목".into(); // bbbbbbbbbb
        let c2 = store
            .commit_snapshot("refs/heads/main", &[c1], &s2, &sig(), "2")
            .unwrap();
        let b1 = store.bundle_blobs(c1).unwrap();
        let b2 = store.bundle_blobs(c2).unwrap();
        assert_eq!(b1[0].0, "aaaaaaaaaa");
        assert_eq!(b1[0], b2[0]);
        assert_eq!(b1[1].0, "bbbbbbbbbb");
        assert_ne!(b1[1].1, b2[1].1);
    }

    #[test]
    fn read_bundle_blob_roundtrips() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let snap = sample();
        let c = store
            .commit_snapshot("refs/heads/main", &[], &snap, &sig(), "1")
            .unwrap();
        let (_, blob) = store.bundle_blobs(c).unwrap().remove(0);
        assert_eq!(store.read_bundle_blob(blob).unwrap(), snap.bundles[0]);
    }

    #[test]
    fn folders_blob_is_none_without_file() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let m = raw_manifest();
        let c = store
            .commit_raw_files(
                "refs/heads/main",
                &[],
                &[(MANIFEST_PATH, m.as_bytes())],
                &sig(),
                "x",
            )
            .unwrap();
        assert_eq!(store.folders_blob(c).unwrap(), None);
    }

    #[test]
    fn read_folders_empty_without_file() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let m = raw_manifest();
        let c = store
            .commit_raw_files(
                "refs/heads/main",
                &[],
                &[(MANIFEST_PATH, m.as_bytes())],
                &sig(),
                "x",
            )
            .unwrap();
        assert!(store.read_folders(c).unwrap().is_empty());
    }

    #[test]
    fn read_folders_and_manifest_match_the_snapshot() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let snap = sample();
        let c = store
            .commit_snapshot("refs/heads/main", &[], &snap, &sig(), "1")
            .unwrap();
        assert!(store.folders_blob(c).unwrap().is_some());
        assert_eq!(store.read_folders(c).unwrap(), snap.folders);
        assert_eq!(store.read_manifest(c).unwrap(), snap.manifest);
    }

    #[test]
    fn has_manifest_true_and_false() {
        let (_dir, store, readme_commit) = repo_with_readme();
        assert!(!store.has_manifest(readme_commit).unwrap());
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let c = store
            .commit_snapshot("refs/heads/main", &[], &sample(), &sig(), "1")
            .unwrap();
        assert!(store.has_manifest(c).unwrap());
    }

    #[test]
    fn tree_and_parents_match_the_commit() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let c1 = store
            .commit_snapshot("refs/heads/main", &[], &sample(), &sig(), "1")
            .unwrap();
        let c2 = store
            .commit_snapshot("refs/heads/main", &[c1], &sample(), &sig(), "2")
            .unwrap();
        assert_eq!(
            store.tree_and_parents(c2).unwrap(),
            (store.tree_of(c2).unwrap(), vec![c1])
        );
        assert_eq!(store.tree_and_parents(c1).unwrap().1, vec![]);
    }

    #[test]
    fn read_manifest_without_file_is_not_aa_repo() {
        let (_dir, store, readme_commit) = repo_with_readme();
        assert!(matches!(
            store.read_manifest(readme_commit),
            Err(GitError::NotAaRepo)
        ));
    }

    #[test]
    fn bundle_file_name_must_match_id() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let m = raw_manifest();
        let text = serialize_bundle(&sample().bundles[0]).unwrap(); // id: bbbbbbbbbb
        let c = store
            .commit_raw_files(
                "refs/heads/main",
                &[],
                &[
                    (MANIFEST_PATH, m.as_bytes()),
                    ("bundles/aaaaaaaaaa.jsonl", text.as_bytes()),
                ],
                &sig(),
                "x",
            )
            .unwrap();
        match store.read_snapshot(c) {
            Err(GitError::BundleIdMismatch { file, id }) => {
                assert_eq!(file, "bundles/aaaaaaaaaa.jsonl");
                assert_eq!(id, "bbbbbbbbbb");
            }
            other => panic!("BundleIdMismatch가 아님: {other:?}"),
        }
    }

    #[test]
    fn non_utf8_bundle_is_reported_with_path() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let m = raw_manifest();
        let c = store
            .commit_raw_files(
                "refs/heads/main",
                &[],
                &[
                    (MANIFEST_PATH, m.as_bytes()),
                    ("bundles/aaaaaaaaaa.jsonl", &[0xff, 0xfe, 0x00]),
                ],
                &sig(),
                "x",
            )
            .unwrap();
        match store.read_snapshot(c) {
            Err(GitError::Format(FormatError::NotUtf8 { file })) => {
                assert_eq!(file, "bundles/aaaaaaaaaa.jsonl");
            }
            other => panic!("비 UTF-8 오류가 아님: {other:?}"),
        }
    }

    #[test]
    fn non_utf8_folders_is_reported_with_path() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let m = raw_manifest();
        let c = store
            .commit_raw_files(
                "refs/heads/main",
                &[],
                &[(MANIFEST_PATH, m.as_bytes()), (FOLDERS_PATH, &[0xff, 0x0a])],
                &sig(),
                "x",
            )
            .unwrap();
        match store.read_snapshot(c) {
            Err(GitError::Format(FormatError::NotUtf8 { file })) => {
                assert_eq!(file, FOLDERS_PATH);
            }
            other => panic!("비 UTF-8 오류가 아님: {other:?}"),
        }
    }

    /// 두 번째 줄이 JSON이 아닌 묶음 파일 하나를 `bundles/aaaaaaaaaa.jsonl`에 둔 커밋.
    fn broken_bundle_commit(store: &Store) -> Oid {
        let m = raw_manifest();
        let mut b = sample().bundles.remove(0);
        b.meta.id = "aaaaaaaaaa".into();
        let text = serialize_bundle(&b).unwrap();
        let first = text.lines().next().unwrap();
        let broken = format!("{first}\n{{깨진 줄\n");
        store
            .commit_raw_files(
                "refs/heads/main",
                &[],
                &[
                    (MANIFEST_PATH, m.as_bytes()),
                    ("bundles/aaaaaaaaaa.jsonl", broken.as_bytes()),
                ],
                &sig(),
                "x",
            )
            .unwrap()
    }

    #[test]
    fn broken_bundle_in_snapshot_is_reported_with_path() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let c = broken_bundle_commit(&store);
        match store.read_snapshot(c) {
            Err(GitError::Format(FormatError::Json { file, line, .. })) => {
                assert_eq!((file.as_str(), line), ("bundles/aaaaaaaaaa.jsonl", 2));
            }
            other => panic!("JSON 오류가 아님: {other:?}"),
        }
    }

    #[test]
    fn read_bundle_at_reports_given_path_and_blob_keeps_generic_name() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let c = broken_bundle_commit(&store);
        let (_, blob) = store.bundle_blobs(c).unwrap().remove(0);
        match store.read_bundle_at(blob, "bundles/aaaaaaaaaa.jsonl") {
            Err(GitError::Format(FormatError::Json { file, .. })) => {
                assert_eq!(file, "bundles/aaaaaaaaaa.jsonl");
            }
            other => panic!("JSON 오류가 아님: {other:?}"),
        }
        // 경로를 모르는 read_bundle_blob은 지금처럼 일반 이름을 쓴다.
        match store.read_bundle_blob(blob) {
            Err(GitError::Format(FormatError::Json { file, .. })) => assert_eq!(file, "bundle"),
            other => panic!("JSON 오류가 아님: {other:?}"),
        }
    }

    #[test]
    fn commit_raw_files_overwrites_existing_ref() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let c1 = store
            .commit_raw_files("refs/heads/main", &[], &[("a.txt", b"1\n")], &sig(), "1")
            .unwrap();
        let c2 = store
            .commit_raw_files("refs/heads/main", &[], &[("a.txt", b"2\n")], &sig(), "2")
            .unwrap();
        assert_ne!(c1, c2);
        assert_eq!(store.tip("refs/heads/main").unwrap(), Some(c2));
    }

    // ---------- commit_changes ----------

    /// 매니페스트, 폴더, 묶음 a·b(10자 ID), README.md가 있는 커밋.
    fn base_with_readme(store: &Store) -> Oid {
        let m = raw_manifest();
        let f = serialize_folders(&sample().folders).unwrap();
        let b = serialize_bundle(&second_bundle()).unwrap();
        let b2 = serialize_bundle(&sample().bundles[0]).unwrap();
        store
            .commit_raw_files(
                "refs/heads/main",
                &[],
                &[
                    (MANIFEST_PATH, m.as_bytes()),
                    (FOLDERS_PATH, f.as_bytes()),
                    ("bundles/aaaaaaaaaa.jsonl", b.as_bytes()),
                    ("bundles/bbbbbbbbbb.jsonl", b2.as_bytes()),
                    ("README.md", b"hello\n"),
                ],
                &sig(),
                "base",
            )
            .unwrap()
    }

    fn put(path: &str, text: &str) -> FileChange {
        FileChange::Put {
            path: path.into(),
            text: text.into(),
        }
    }

    fn remove(path: &str) -> FileChange {
        FileChange::Remove { path: path.into() }
    }

    fn blob_id(store: &Store, commit: Oid, path: &str) -> Oid {
        store.path_id(commit, path).unwrap().unwrap()
    }

    #[test]
    fn commit_changes_touches_only_named_files() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let base = base_with_readme(&store);
        let c = store
            .commit_changes(
                base,
                &[base],
                &[put("bundles/aaaaaaaaaa.jsonl", "{}\n")],
                &sig(),
                "고침",
            )
            .unwrap();
        for p in [
            "bundles/bbbbbbbbbb.jsonl",
            FOLDERS_PATH,
            MANIFEST_PATH,
            "README.md",
        ] {
            assert_eq!(blob_id(&store, c, p), blob_id(&store, base, p), "{p}");
        }
        assert_ne!(
            blob_id(&store, c, "bundles/aaaaaaaaaa.jsonl"),
            blob_id(&store, base, "bundles/aaaaaaaaaa.jsonl")
        );
        assert_eq!(store.bundle_blobs(c).unwrap().len(), 2);
        assert_eq!(store.parents(c).unwrap(), vec![base]);
    }

    #[test]
    fn commit_changes_adds_and_removes_bundles() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let base = base_with_readme(&store);
        let c = store
            .commit_changes(
                base,
                &[base],
                &[
                    put("bundles/cccccccccc.jsonl", "{}\n"),
                    remove("bundles/aaaaaaaaaa.jsonl"),
                ],
                &sig(),
                "x",
            )
            .unwrap();
        let names: Vec<String> = store
            .bundle_blobs(c)
            .unwrap()
            .into_iter()
            .map(|(n, _)| n)
            .collect();
        assert_eq!(names, vec!["bbbbbbbbbb", "cccccccccc"]);
    }

    #[test]
    fn commit_changes_creates_bundles_dir_when_missing() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let m = raw_manifest();
        let base = store
            .commit_raw_files(
                "refs/heads/main",
                &[],
                &[(MANIFEST_PATH, m.as_bytes())],
                &sig(),
                "x",
            )
            .unwrap();
        let c = store
            .commit_changes(
                base,
                &[base],
                &[put("bundles/aaaaaaaaaa.jsonl", "{}\n")],
                &sig(),
                "x",
            )
            .unwrap();
        assert_eq!(store.bundle_blobs(c).unwrap().len(), 1);
        assert_eq!(blob_text(&store, c, "bundles/aaaaaaaaaa.jsonl"), "{}\n");
    }

    #[test]
    fn commit_changes_removing_missing_file_is_ok() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let base = base_with_readme(&store);
        let c = store
            .commit_changes(
                base,
                &[base],
                &[remove("bundles/zzzzzzzzzz.jsonl"), remove(FOLDERS_PATH)],
                &sig(),
                "x",
            )
            .unwrap();
        assert!(store.folders_blob(c).unwrap().is_none());
        assert_eq!(store.bundle_blobs(c).unwrap().len(), 2);
        // bundles/가 아예 없는 base에서도 된다.
        let bare = store
            .commit_raw_files("refs/heads/o", &[], &[("a.txt", b"a\n")], &sig(), "y")
            .unwrap();
        store
            .commit_changes(
                bare,
                &[bare],
                &[remove("bundles/aaaaaaaaaa.jsonl")],
                &sig(),
                "z",
            )
            .unwrap();
    }

    #[test]
    fn commit_changes_rejects_other_paths() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let base = base_with_readme(&store);
        for p in [
            "README.md",
            "bundles/../x",
            "bundles/a.txt",
            "bundles/a.jsonl",
            "bundles/aaaaaaaaaa.jsonl/x",
            "bundles/AAAAAAAAAA.jsonl",
        ] {
            for ch in [put(p, "x"), remove(p)] {
                match store.commit_changes(base, &[base], &[ch], &sig(), "x") {
                    Err(GitError::BadPath { path }) => assert_eq!(path, p),
                    other => panic!("BadPath가 아님: {p}: {other:?}"),
                }
            }
        }
    }

    #[test]
    fn commit_changes_with_no_changes_keeps_tree() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let base = base_with_readme(&store);
        let c = store
            .commit_changes(base, &[base], &[], &sig(), "x")
            .unwrap();
        assert_eq!(store.tree_of(c).unwrap(), store.tree_of(base).unwrap());
    }

    #[test]
    fn commit_changes_does_not_move_refs() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let base = base_with_readme(&store);
        store
            .commit_changes(base, &[base], &[put(MANIFEST_PATH, "{}\n")], &sig(), "x")
            .unwrap();
        assert_eq!(store.tip("refs/heads/main").unwrap(), Some(base));
    }

    #[test]
    fn force_ref_moves_backwards() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let c1 = base_with_readme(&store);
        let c2 = store
            .commit_changes(c1, &[c1], &[put(MANIFEST_PATH, "{}\n")], &sig(), "2")
            .unwrap();
        store.force_ref("refs/aalib/draft", c2).unwrap();
        assert_eq!(store.tip("refs/aalib/draft").unwrap(), Some(c2));
        store.force_ref("refs/aalib/draft", c1).unwrap();
        assert_eq!(store.tip("refs/aalib/draft").unwrap(), Some(c1));
    }

    #[test]
    fn delete_ref_twice_is_ok() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let c = base_with_readme(&store);
        store.force_ref("refs/aalib/draft", c).unwrap();
        store.delete_ref("refs/aalib/draft").unwrap();
        assert_eq!(store.tip("refs/aalib/draft").unwrap(), None);
        store.delete_ref("refs/aalib/draft").unwrap();
    }

    #[test]
    fn message_and_time_round_trip() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let base = base_with_readme(&store);
        let before = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs() as i64;
        let c = store
            .commit_changes(base, &[base], &[], &sig(), "AA 3개 추가")
            .unwrap();
        assert_eq!(store.message(c).unwrap(), "AA 3개 추가");
        let t = store.time(c).unwrap();
        assert!(t >= before - 1 && t <= before + 60, "{t} vs {before}");
    }

    // ---------- rewrite_authors ----------

    /// 작성자 local, 지정한 시각(초)의 직선 커밋 이력을 만든다. 끝에서 뿌리 순서의 반대(뿌리부터)로 돌려준다.
    fn timed_chain(store: &Store, times: &[i64]) -> Vec<Oid> {
        let mut out: Vec<Oid> = Vec::new();
        for (i, &t) in times.iter().enumerate() {
            let blob = store.repo.blob(format!("{i}\n").as_bytes()).unwrap();
            let mut tb = store.repo.treebuilder(None).unwrap();
            tb.insert("a.txt", blob, 0o100644).unwrap();
            let tree = store.repo.find_tree(tb.write().unwrap()).unwrap();
            let who =
                git2::Signature::new("local", "local@example.invalid", &git2::Time::new(t, 540))
                    .unwrap();
            let parent = out.last().map(|&p| store.repo.find_commit(p).unwrap());
            let parents: Vec<&git2::Commit> = parent.iter().collect();
            out.push(
                store
                    .repo
                    .commit(None, &who, &who, &format!("m{i}"), &tree, &parents)
                    .unwrap(),
            );
        }
        out
    }

    #[test]
    fn rewrite_authors_keeps_trees_messages_and_times() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let old = timed_chain(&store, &[1000, 2000, 3000]);
        let new_tip = store.rewrite_authors(*old.last().unwrap(), &sig()).unwrap();
        let new = store.first_parents(new_tip, 10).unwrap();
        assert_eq!(new.len(), 3);
        for (n, o) in new.iter().zip(old.iter().rev()) {
            assert_ne!(n, o);
            assert_eq!(store.tree_of(*n).unwrap(), store.tree_of(*o).unwrap());
            assert_eq!(store.message(*n).unwrap(), store.message(*o).unwrap());
            assert_eq!(store.time(*n).unwrap(), store.time(*o).unwrap());
            assert_eq!(store.author(*n).unwrap(), sig());
            let c = store.repo.find_commit(*n).unwrap();
            assert_eq!(c.committer().when().seconds(), store.time(*o).unwrap());
            assert_eq!(c.committer().name(), c.author().name());
        }
    }

    #[test]
    fn rewrite_authors_is_stable() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let old = timed_chain(&store, &[1000, 2000, 3000]);
        let tip = *old.last().unwrap();
        assert_eq!(
            store.rewrite_authors(tip, &sig()).unwrap(),
            store.rewrite_authors(tip, &sig()).unwrap()
        );
    }

    #[test]
    fn rewrite_authors_rewrites_every_parent_of_a_merge_commit() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let c1 = store
            .commit_raw_files("refs/heads/main", &[], &[("a.txt", b"1\n")], &sig(), "1")
            .unwrap();
        let side = store
            .commit_raw_files("refs/heads/side", &[c1], &[("a.txt", b"s\n")], &sig(), "s")
            .unwrap();
        let c2 = store
            .commit_raw_files("refs/heads/main", &[c1], &[("a.txt", b"2\n")], &sig(), "2")
            .unwrap();
        let merge = store
            .commit_raw_files(
                "refs/heads/main",
                &[c2, side],
                &[("a.txt", b"m\n")],
                &sig(),
                "m",
            )
            .unwrap();
        let me = Signature {
            name: "me".into(),
            email: "me@users.noreply.github.com".into(),
        };
        let new = store.rewrite_authors(merge, &me).unwrap();
        let parents = store.parents(new).unwrap();
        assert_eq!(parents.len(), 2);
        assert_eq!(store.tree_of(new).unwrap(), store.tree_of(merge).unwrap());
        // 각 부모는 옛 부모를 따로 다시 만든 것과 같고, 나눠 가진 뿌리는 하나다.
        assert_eq!(parents[0], store.rewrite_authors(c2, &me).unwrap());
        assert_eq!(parents[1], store.rewrite_authors(side, &me).unwrap());
        let root = store.rewrite_authors(c1, &me).unwrap();
        assert_eq!(store.parents(parents[0]).unwrap(), vec![root]);
        assert_eq!(store.parents(parents[1]).unwrap(), vec![root]);
        for c in [new, parents[0], parents[1], root] {
            assert_eq!(store.author(c).unwrap(), me);
        }
    }

    // ---------- first_parents ----------

    #[test]
    fn first_parents_follows_first_parent_only() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let c1 = store
            .commit_raw_files("refs/heads/main", &[], &[("a.txt", b"1\n")], &sig(), "1")
            .unwrap();
        let side = store
            .commit_raw_files("refs/heads/side", &[c1], &[("a.txt", b"s\n")], &sig(), "s")
            .unwrap();
        let c2 = store
            .commit_raw_files("refs/heads/main", &[c1], &[("a.txt", b"2\n")], &sig(), "2")
            .unwrap();
        // 첫 부모는 c2, 둘째 부모는 side
        let merge = store
            .commit_raw_files(
                "refs/heads/main",
                &[c2, side],
                &[("a.txt", b"m\n")],
                &sig(),
                "m",
            )
            .unwrap();
        assert_eq!(
            store.first_parents(merge, usize::MAX).unwrap(),
            vec![merge, c2, c1]
        );
        assert_eq!(
            store.first_parents(side, usize::MAX).unwrap(),
            vec![side, c1]
        );
    }

    #[test]
    fn first_parents_limit() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let mut chain = Vec::new();
        for i in 0..5 {
            let text = format!("{i}\n");
            let parents: Vec<Oid> = chain.last().copied().into_iter().collect();
            chain.push(
                store
                    .commit_raw_files(
                        "refs/heads/main",
                        &parents,
                        &[("a.txt", text.as_bytes())],
                        &sig(),
                        "x",
                    )
                    .unwrap(),
            );
        }
        let tip = chain[4];
        assert_eq!(
            store.first_parents(tip, 2).unwrap(),
            vec![chain[4], chain[3]]
        );
        assert_eq!(store.first_parents(tip, 0).unwrap(), vec![]);
        assert_eq!(store.first_parents(tip, 5).unwrap().len(), 5);
        assert_eq!(store.first_parents(tip, 100).unwrap().len(), 5);
        assert_eq!(store.first_parents(chain[0], 3).unwrap(), vec![chain[0]]);
    }

    #[test]
    fn commit_changes_removing_last_bundle_leaves_none() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        let c1 = store
            .commit_snapshot("refs/heads/main", &[], &sample(), &sig(), "1")
            .unwrap();
        let c2 = store
            .commit_changes(
                c1,
                &[c1],
                &[remove("bundles/bbbbbbbbbb.jsonl")],
                &sig(),
                "2",
            )
            .unwrap();
        assert!(store.bundle_blobs(c2).unwrap().is_empty());
        assert!(store.read_snapshot(c2).unwrap().bundles.is_empty());
    }
}
