//! 빈 저장소(또는 매니페스트만 없는 저장소)를 AA 저장소로 시작하기(정한 것 18, 19).
//!
//! 매니페스트 하나를 담은 커밋을 기본 브랜치에 직접 올린다. 강제 올리기는 없다.

use crate::account::Credentials;
use crate::address::parse_address;
use crate::error::{AppError, push_error};
use crate::library::{
    Library, ManifestFormat, internal, lock, manifest_format, remove_dir_if_exists,
};
use crate::refs::{ORIGIN, head_ref, remote_ref};
use crate::registry::RepoEntry;
use aa_format::{MANIFEST_PATH, Manifest, serialize_manifest};
use aa_git::{FileChange, Oid, Store};

const START_MESSAGE: &str = "AA 저장소 시작";
/// 처음 커밋을 잠깐 두는 ref. 올리고 나면 지운다.
const START_REF: &str = "refs/aalib/start";

fn manifest_text(name: &str) -> Result<String, AppError> {
    Ok(serialize_manifest(&Manifest::new(name))?)
}

/// 받아 온 `tip`(매니페스트 없음)을 부모로 `aa-repo.json`만 더한 커밋을 원격의 `branch`로 올리고 새 끝을
/// 돌려준다. 로컬 ref는 바꾸지 않는다(올리기에 성공한 뒤 부르는 쪽이 맞춘다).
pub(crate) fn start_in_existing(
    store: &Store,
    url: &str,
    branch: &str,
    tip: Oid,
    name: &str,
    creds: &Credentials,
) -> Result<Oid, AppError> {
    let change = FileChange::Put {
        path: MANIFEST_PATH.to_string(),
        text: manifest_text(name)?,
    };
    let commit = store.commit_changes(tip, &[tip], &[change], &creds.signature(), START_MESSAGE)?;
    store
        .push_commit(url, commit, branch, creds.token())
        .map_err(push_error)?;
    Ok(commit)
}

impl Library {
    /// 시작해도 되는 저장소인가: 연동돼 있고, 주인이 나이거나(그러면 `creds`도 주인이어야 한다) 마지막으로
    /// 확인한 쓸 권한이 있다. 주인이 나인데 `creds`가 다르면 `WrongAccount`, 그 밖에는 `ReadOnly`.
    fn check_startable(&self, entry: &RepoEntry, creds: &Credentials) -> Result<(), AppError> {
        if self.owned(entry) {
            return self.check_owner_account(&entry.owner, creds);
        }
        if entry.linked() && entry.can_push == Some(true) {
            return Ok(());
        }
        Err(AppError::ReadOnly {
            key: entry.key.clone(),
        })
    }

    /// 주인 `owner`가 로그인한 계정인데 `creds`가 다른 계정이면 `WrongAccount`.
    fn check_owner_account(&self, owner: &str, creds: &Credentials) -> Result<(), AppError> {
        if self.owns(owner) && !creds.login.eq_ignore_ascii_case(owner) {
            return Err(AppError::WrongAccount {
                owner: owner.to_string(),
            });
        }
        Ok(())
    }

    /// 기록이 없는 연동된 저장소의 기본 브랜치에 매니페스트 하나를 담은 첫 기록을 올린다.
    /// 올린 뒤 주인이 나면 `refs/heads/<기본>`을 만들고, 남이면 `refs/remotes/origin/<기본>`만 맞춘다.
    /// 로컬에 기록이 있으면 `ReadOnly`. 그 밖의 거절은 `check_startable`.
    /// 원격이 그 사이 채워졌으면 올리지 않고 새로고침만 한다.
    pub fn start_empty(&self, key: &str, creds: &Credentials) -> Result<(), AppError> {
        self.check_startable(&self.entry(key)?, creds)?;
        let _guard = self.begin(key)?;
        let edit_lock = self.edit_lock(key);
        let _serial = lock(&edit_lock);
        // 잠금을 잡기 전에 바뀌었을 수 있어 다시 본다.
        let entry = self.entry(key)?;
        self.check_startable(&entry, creds)?;
        let addr = self.entry_addr(&entry)?;
        let store = Store::open(&self.entry_path(&entry)?)?;
        if self.work(&entry, &store)?.base.is_some() {
            return Err(AppError::ReadOnly { key: key.into() });
        }
        let url = (self.remote)(&addr);
        if !aa_git::remote_is_empty(&url, Some(creds.token())).map_err(push_error)? {
            drop(store);
            self.refresh_locked(&addr, key)?;
            return Ok(());
        }
        let branch = entry.default_branch.as_str();
        let sig = creds.signature();
        let text = manifest_text(&entry.name)?;
        let commit = store.commit_raw_files(
            START_REF,
            &[],
            &[(MANIFEST_PATH, text.as_bytes())],
            &sig,
            START_MESSAGE,
        )?;
        let pushed = store.push_commit(&url, commit, branch, creds.token());
        let _ = store.delete_ref(START_REF);
        pushed.map_err(push_error)?;
        // 원격이 참이다. 이 뒤의 실패는 다음 새로고침이 바로잡는다.
        store.force_ref(&remote_ref(ORIGIN, branch), commit)?;
        if self.owned(&entry) {
            store.force_ref(&head_ref(branch), commit)?;
        }
        self.forget_branch_history(key, branch);
        if entry.current == branch {
            self.index().sync(key, &store, commit)?;
        }
        // 방금 이 앱이 만든 형식이라 `Newer`일 수 없다. 어느 쪽이든 읽은 형식을 적는다.
        let (ManifestFormat::Known(format) | ManifestFormat::Newer(format)) =
            manifest_format(&store, commit)?;
        self.mark_refreshed(key, Some(format))
    }

    /// 주소를 등록하되, 매니페스트가 없는 저장소는 `aa-repo.json`만 더해 기본 브랜치에 올려 시작한다(정한 것 19).
    /// 쓸 권한은 부르는 쪽이 확인했다. 주인이 나인데 `creds`가 다른 계정이면 `WrongAccount`. 올린 뒤 주인이 나면 `refs/heads/<기본>`을 만들고, 남이면
    /// `refs/remotes/origin/<기본>`만 맞추고 쓸 권한을 있다고 적는다. 올리기에 실패하면 등록하지 않고 폴더를 지운다.
    pub fn subscribe_starting(
        &self,
        input: &str,
        creds: &Credentials,
    ) -> Result<RepoEntry, AppError> {
        let addr = parse_address(input)?;
        self.check_owner_account(&addr.owner, creds)?;
        let key = addr.key();
        let _guard = self.begin(&key)?;
        if lock(&self.registry).get(&key).is_some() {
            return Err(AppError::AlreadyAdded { key });
        }
        let path = self.repo_path(&addr);
        remove_dir_if_exists(&path).map_err(internal)?;
        self.index().remove_repo(&key)?;
        self.register(&addr, &key, &path, Some(creds))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::account::Me;
    use crate::edit::EditOp;
    use crate::local::local_signature;
    use crate::refs::draft_ref;
    use std::path::{Path, PathBuf};

    const MAIN: &str = "refs/heads/main";

    fn creds() -> Credentials {
        Credentials::new("me", 7, "t")
    }

    fn me() -> Option<Me> {
        Some(Me {
            login: "me".into(),
            id: 7,
        })
    }

    fn create_bundle() -> EditOp {
        EditOp::CreateBundle {
            parent: None,
            title: "새 묶음".into(),
        }
    }

    /// file:// 원격 `me/lib`(기본 브랜치 `branch`, 기록 없음)과 `me`로 연 서고.
    fn setup_as(branch: &str, me: Option<Me>) -> (tempfile::TempDir, Library, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let remote = dir.path().join("remote/me/lib.git");
        std::fs::create_dir_all(&remote).unwrap();
        Store::init_bare(&remote)
            .unwrap()
            .set_head(&format!("refs/heads/{branch}"))
            .unwrap();
        let url = format!("file://{}", remote.display());
        let lib = Library::open_with(&dir.path().join("data"), me, Box::new(move |_| url.clone()))
            .unwrap();
        (dir, lib, remote)
    }

    fn setup(branch: &str) -> (tempfile::TempDir, Library, PathBuf) {
        setup_as(branch, me())
    }

    /// 원격 `branch`에 파일들만 담은 커밋을 놓는다.
    fn put_remote(remote: &Path, branch: &str, files: &[(&str, &[u8])]) -> Oid {
        let store = Store::open(remote).unwrap();
        let refname = format!("refs/heads/{branch}");
        let parents: Vec<Oid> = store.tip(&refname).unwrap().into_iter().collect();
        store
            .commit_raw_files(&refname, &parents, files, &local_signature(), "원격")
            .unwrap()
    }

    fn remote_files_on(remote: &Path, branch: &str) -> Vec<String> {
        let out = std::process::Command::new("git")
            .arg("--git-dir")
            .arg(remote)
            .args(["ls-tree", "--name-only", &format!("refs/heads/{branch}")])
            .output()
            .unwrap();
        String::from_utf8(out.stdout)
            .unwrap()
            .lines()
            .map(String::from)
            .collect()
    }

    fn remote_files(remote: &Path) -> Vec<String> {
        remote_files_on(remote, "main")
    }

    fn remote_tip(remote: &Path) -> Option<Oid> {
        Store::open(remote).unwrap().tip(MAIN).unwrap()
    }

    fn local(lib: &Library) -> Store {
        Store::open(&lib.repo_path(&parse_address("me/lib").unwrap())).unwrap()
    }

    #[test]
    fn start_empty_pushes_a_manifest_and_becomes_editable() {
        let (_dir, lib, remote) = setup("main");
        lib.subscribe("me/lib").unwrap();
        assert!(lib.repos().unwrap()[0].empty);
        lib.start_empty("me/lib", &creds()).unwrap();
        assert_eq!(remote_files(&remote), ["aa-repo.json"]);
        let store = Store::open(&remote).unwrap();
        let tip = remote_tip(&remote).unwrap();
        assert_eq!(store.read_manifest(tip).unwrap().title, "lib");
        assert_eq!(store.author(tip).unwrap(), creds().signature());
        assert_eq!(local(&lib).tip(MAIN).unwrap(), Some(tip));
        lib.edit("me/lib", create_bundle()).unwrap();
        let repos = lib.repos().unwrap();
        assert!(!repos[0].empty);
        assert_eq!(repos[0].title, "lib");
    }

    #[test]
    fn start_empty_with_push_permission_stays_read_only() {
        let (_dir, lib, remote) = setup_as("main", None);
        lib.subscribe("me/lib").unwrap();
        assert!(lib.set_can_push("me/lib", Some(true)).unwrap());
        lib.start_empty("me/lib", &Credentials::new("other", 8, "t"))
            .unwrap();
        assert_eq!(remote_files(&remote), ["aa-repo.json"]);
        let local = local(&lib);
        assert_eq!(local.tip(MAIN).unwrap(), None);
        assert_eq!(
            local.tip("refs/remotes/origin/main").unwrap(),
            remote_tip(&remote)
        );
        assert!(!lib.repos().unwrap()[0].empty);
        assert!(matches!(
            lib.edit("me/lib", create_bundle()),
            Err(AppError::ReadOnly { .. })
        ));
    }

    #[test]
    fn start_empty_when_remote_filled_meanwhile_just_syncs() {
        let (_dir, lib, remote) = setup("main");
        lib.subscribe("me/lib").unwrap();
        let tip = {
            let manifest = manifest_text("다른 곳").unwrap();
            put_remote(&remote, "main", &[(MANIFEST_PATH, manifest.as_bytes())])
        };
        lib.start_empty("me/lib", &creds()).unwrap();
        assert_eq!(remote_tip(&remote), Some(tip));
        let repos = lib.repos().unwrap();
        assert!(!repos[0].empty);
        assert_eq!(repos[0].title, "다른 곳");
        assert!(repos[0].editable);
    }

    #[test]
    fn start_empty_checks_owner_account_and_local_history() {
        let (_dir, lib, remote) = setup_as("main", None);
        lib.subscribe("me/lib").unwrap();
        assert!(matches!(
            lib.start_empty("me/lib", &creds()),
            Err(AppError::ReadOnly { .. })
        ));
        lib.set_me(me());
        assert!(matches!(
            lib.start_empty("me/lib", &Credentials::new("other", 8, "t")),
            Err(AppError::WrongAccount { .. })
        ));
        lib.start_empty("me/lib", &creds()).unwrap();
        // 기록이 생긴 뒤에는 시작할 수 없다
        assert!(matches!(
            lib.start_empty("me/lib", &creds()),
            Err(AppError::ReadOnly { .. })
        ));
        assert_eq!(remote_files(&remote), ["aa-repo.json"]);
    }

    #[test]
    fn start_empty_on_someone_elses_repo_is_read_only() {
        let (_dir, lib, remote) = setup_as("main", None);
        lib.subscribe("me/lib").unwrap();
        assert!(matches!(
            lib.start_empty("me/lib", &creds()),
            Err(AppError::ReadOnly { .. })
        ));
        assert_eq!(remote_tip(&remote), None);
    }

    #[test]
    fn start_in_existing_keeps_other_files() {
        let (_dir, lib, remote) = setup("main");
        let old = put_remote(&remote, "main", &[("README.md", b"hi")]);
        let entry = lib.subscribe_starting("me/lib", &creds()).unwrap();
        assert_eq!(entry.can_push, None);
        assert_eq!(remote_files(&remote), ["README.md", "aa-repo.json"]);
        let store = Store::open(&remote).unwrap();
        let tip = remote_tip(&remote).unwrap();
        assert_eq!(store.parents(tip).unwrap(), [old]);
        assert_eq!(store.author(tip).unwrap(), creds().signature());
        assert_eq!(local(&lib).tip(MAIN).unwrap(), Some(tip));
        lib.edit("me/lib", create_bundle()).unwrap();
        assert!(!lib.repos().unwrap()[0].empty);
    }

    #[test]
    fn start_in_existing_for_someone_else_records_push_permission() {
        let (_dir, lib, remote) = setup_as("main", None);
        put_remote(&remote, "main", &[("README.md", b"hi")]);
        let entry = lib.subscribe_starting("me/lib", &creds()).unwrap();
        assert_eq!(entry.can_push, Some(true));
        assert_eq!(remote_files(&remote), ["README.md", "aa-repo.json"]);
        let local = local(&lib);
        assert_eq!(local.tip(MAIN).unwrap(), None);
        assert_eq!(
            local.tip("refs/remotes/origin/main").unwrap(),
            remote_tip(&remote)
        );
        let info = lib.repos().unwrap().remove(0);
        assert!(info.can_push && !info.editable, "{info:?}");
    }

    #[test]
    fn start_in_existing_stops_when_the_remote_moved_meanwhile() {
        let (dir, _lib, remote) = setup("main");
        let old = put_remote(&remote, "main", &[("README.md", b"hi")]);
        let url = format!("file://{}", remote.display());
        let store = Store::clone_bare(&url, &dir.path().join("local.git"), None, None).unwrap();
        // 받은 뒤 다른 곳에서 원격에 올렸다
        let moved = put_remote(&remote, "main", &[("README.md", b"changed")]);
        assert_eq!(
            start_in_existing(&store, &url, "main", old, "lib", &creds()),
            Err(AppError::BusyRemote)
        );
        assert_eq!(remote_tip(&remote), Some(moved));
        assert_eq!(remote_files(&remote), ["README.md"]);
        assert_eq!(store.tip(MAIN).unwrap(), Some(old));
    }

    #[test]
    fn subscribe_starting_my_repo_with_another_account_is_refused() {
        let (_dir, lib, remote) = setup("main");
        put_remote(&remote, "main", &[("README.md", b"hi")]);
        assert_eq!(
            lib.subscribe_starting("me/lib", &Credentials::new("other", 8, "t")),
            Err(AppError::WrongAccount { owner: "me".into() })
        );
        assert!(lib.entries().is_empty());
        assert!(!lib.repo_path(&parse_address("me/lib").unwrap()).exists());
        assert_eq!(remote_files(&remote), ["README.md"]);
    }

    #[test]
    fn subscribe_starting_with_a_manifest_registers_normally() {
        let (_dir, lib, remote) = setup_as("main", None);
        let manifest = manifest_text("있음").unwrap();
        let tip = put_remote(&remote, "main", &[(MANIFEST_PATH, manifest.as_bytes())]);
        let entry = lib.subscribe_starting("me/lib", &creds()).unwrap();
        // 올리지 않았으므로 쓸 권한은 모른다
        assert_eq!(entry.can_push, None);
        assert_eq!(remote_tip(&remote), Some(tip));
    }

    #[test]
    fn start_in_existing_follows_the_default_branch() {
        let (_dir, lib, remote) = setup("master");
        put_remote(&remote, "master", &[("README.md", b"hi")]);
        let entry = lib.subscribe_starting("me/lib", &creds()).unwrap();
        assert_eq!(entry.default_branch, "master");
        assert_eq!(
            remote_files_on(&remote, "master"),
            ["README.md", "aa-repo.json"]
        );
        assert_eq!(remote_tip(&remote), None);
        let master = Store::open(&remote)
            .unwrap()
            .tip("refs/heads/master")
            .unwrap();
        assert_eq!(local(&lib).tip("refs/heads/master").unwrap(), master);
        lib.edit("me/lib", create_bundle()).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn start_in_existing_push_failure_leaves_nothing() {
        use std::os::unix::fs::PermissionsExt;
        let (_dir, lib, remote) = setup("main");
        put_remote(&remote, "main", &[("README.md", b"hi")]);
        let locked: Vec<PathBuf> = ["objects", "refs/heads"]
            .iter()
            .map(|p| remote.join(p))
            .collect();
        let set = |mode: u32| {
            for p in &locked {
                std::fs::set_permissions(p, std::fs::Permissions::from_mode(mode)).unwrap();
            }
        };
        set(0o555);
        let result = lib.subscribe_starting("me/lib", &creds());
        set(0o755);
        assert!(
            matches!(
                result,
                Err(AppError::PushDeclined { .. } | AppError::Internal { .. })
            ),
            "{result:?}"
        );
        assert!(lib.entries().is_empty());
        assert!(!lib.repo_path(&parse_address("me/lib").unwrap()).exists());
        assert_eq!(remote_files(&remote), ["README.md"]);
    }

    #[test]
    fn publish_to_a_remote_without_manifest_is_not_aa_repo() {
        let (_dir, lib, remote) = setup("main");
        lib.subscribe("me/lib").unwrap();
        lib.start_empty("me/lib", &creds()).unwrap();
        lib.edit("me/lib", create_bundle()).unwrap();
        let store = Store::open(&remote).unwrap();
        let other = put_remote(&remote, "main", &[("README.md", b"hi")]);
        let local = local(&lib);
        let draft = local.tip(&draft_ref("main")).unwrap();
        assert!(draft.is_some());
        assert_eq!(
            lib.publish("me/lib", &creds(), "게시").unwrap_err(),
            AppError::NotAaRepo
        );
        assert_eq!(local.tip(&draft_ref("main")).unwrap(), draft);
        assert_eq!(store.tip(MAIN).unwrap(), Some(other));
    }
}
