//! 저장소의 종류 없이 주인과 브랜치 ref로 정하는 동작. 원격은 file:// bare 저장소다.

use aa_app::{AppError, Credentials, EditOp, Library, Me, RepoInfo};
use aa_format::*;
use aa_git::{Store, noreply_signature};
use std::path::{Path, PathBuf};

fn me() -> Option<Me> {
    Some(Me {
        login: "tuna".into(),
        id: 7,
    })
}

fn snapshot() -> Snapshot {
    Snapshot {
        manifest: Manifest::new("서고"),
        folders: Vec::new(),
        bundles: Vec::new(),
    }
}

fn create_bundle(title: &str) -> EditOp {
    EditOp::CreateBundle {
        parent: None,
        title: title.into(),
    }
}

struct Remotes {
    root: tempfile::TempDir,
}

impl Remotes {
    fn new() -> Remotes {
        aa_git::isolate_from_user_config().unwrap();
        Remotes {
            root: tempfile::tempdir().unwrap(),
        }
    }

    fn path(&self, owner: &str, name: &str) -> PathBuf {
        self.root
            .path()
            .join(owner.to_lowercase())
            .join(format!("{}.git", name.to_lowercase()))
    }

    /// 기본 브랜치가 `branch`인 빈 원격.
    fn create_on(&self, owner: &str, name: &str, branch: &str) -> Store {
        let path = self.path(owner, name);
        std::fs::create_dir_all(&path).unwrap();
        let store = Store::init_bare(&path).unwrap();
        store.set_head(&format!("refs/heads/{branch}")).unwrap();
        store
    }

    /// `main`에 스냅샷 하나가 있는 원격.
    fn create_with_content(&self, owner: &str, name: &str) -> Store {
        let store = self.create_on(owner, name, "main");
        store
            .commit_snapshot(
                "refs/heads/main",
                &[],
                &snapshot(),
                &noreply_signature("chamchi", 4242),
                "시험",
            )
            .unwrap();
        store
    }

    fn store(&self, owner: &str, name: &str) -> Store {
        Store::open(&self.path(owner, name)).unwrap()
    }

    /// 원격 `main`에 묶음 하나를 더한다.
    fn add_bundle(&self, owner: &str, name: &str, title: &str) {
        let store = self.store(owner, name);
        let tip = store.tip("refs/heads/main").unwrap().unwrap();
        let mut snap = store.read_snapshot(tip).unwrap();
        snap.bundles.push(Bundle {
            meta: BundleMeta {
                format: FORMAT,
                id: new_id(),
                title: title.into(),
                parent: None,
                tags: Vec::new(),
                source: None,
                extra: Extra::new(),
            },
            entries: Vec::new(),
        });
        store
            .commit_snapshot(
                "refs/heads/main",
                &[tip],
                &snap,
                &noreply_signature("chamchi", 4242),
                "더",
            )
            .unwrap();
    }

    fn open(&self, data_dir: &Path, me: Option<Me>) -> Library {
        let root = self.root.path().to_path_buf();
        Library::open_with(
            data_dir,
            me,
            Box::new(move |a| {
                format!(
                    "file://{}",
                    root.join(a.owner.to_lowercase())
                        .join(format!("{}.git", a.name.to_lowercase()))
                        .display()
                )
            }),
        )
        .unwrap()
    }
}

fn repo(lib: &Library, key: &str) -> RepoInfo {
    lib.repos()
        .unwrap()
        .into_iter()
        .find(|r| r.key == key)
        .unwrap()
}

fn local_store(data: &Path, key: &str) -> Store {
    let rest = key.to_lowercase();
    let (owner, name) = rest.split_once('/').unwrap();
    Store::open(&data.join(format!("repos/{owner}/{name}.git"))).unwrap()
}

fn bundle_titles(lib: &Library, key: &str) -> Vec<String> {
    let mut titles: Vec<String> = lib
        .children(key, None)
        .unwrap()
        .bundles
        .into_iter()
        .map(|b| b.title)
        .collect();
    titles.sort();
    titles
}

#[test]
fn registering_my_repo_makes_default_branch_editable() {
    let remotes = Remotes::new();
    remotes.create_with_content("tuna", "aa");
    let data = tempfile::tempdir().unwrap();
    let lib = remotes.open(data.path(), me());
    lib.subscribe("tuna/aa").unwrap();
    let r = repo(&lib, "tuna/aa");
    assert!(r.linked && r.owned && r.can_push && r.editable, "{r:?}");
    assert_eq!(
        (r.default_branch.as_str(), r.branch.as_str()),
        ("main", "main")
    );
    let store = local_store(data.path(), "tuna/aa");
    assert!(store.tip("refs/heads/main").unwrap().is_some());
    assert_eq!(
        store.tip("refs/heads/main").unwrap(),
        store.tip("refs/remotes/origin/main").unwrap()
    );
}

#[test]
fn registering_someone_elses_repo_is_read_only() {
    let remotes = Remotes::new();
    remotes.create_with_content("other", "aa");
    let data = tempfile::tempdir().unwrap();
    let lib = remotes.open(data.path(), me());
    lib.subscribe("other/aa").unwrap();
    let r = repo(&lib, "other/aa");
    assert!(r.linked && !r.owned && !r.can_push && !r.editable, "{r:?}");
    let store = local_store(data.path(), "other/aa");
    assert_eq!(store.tip("refs/heads/main").unwrap(), None);
    assert!(store.tip("refs/remotes/origin/main").unwrap().is_some());
    assert_eq!(
        lib.edit("other/aa", create_bundle("x")).map(|_| ()),
        Err(AppError::ReadOnly {
            key: "other/aa".into()
        })
    );
    // 고칠 수 없는 저장소는 바뀐 것이 없다
    assert!(lib.pending("other/aa").unwrap().changes.is_empty());
}

#[test]
fn without_login_nothing_is_owned() {
    let remotes = Remotes::new();
    remotes.create_with_content("tuna", "aa");
    let data = tempfile::tempdir().unwrap();
    let lib = remotes.open(data.path(), None);
    lib.subscribe("tuna/aa").unwrap();
    let r = repo(&lib, "tuna/aa");
    assert!(!r.owned && !r.editable, "{r:?}");
    assert_eq!(lib.me(), None);
}

#[test]
fn owner_match_ignores_case() {
    let remotes = Remotes::new();
    remotes.create_with_content("Tuna", "AA");
    let data = tempfile::tempdir().unwrap();
    let lib = remotes.open(data.path(), me());
    let entry = lib.subscribe("Tuna/AA").unwrap();
    let r = repo(&lib, &entry.key);
    assert!(r.owned && r.editable, "{r:?}");
}

#[test]
fn logging_in_later_makes_my_repo_owned() {
    let remotes = Remotes::new();
    remotes.create_with_content("tuna", "aa");
    let data = tempfile::tempdir().unwrap();
    let lib = remotes.open(data.path(), None);
    lib.subscribe("tuna/aa").unwrap();
    lib.set_me(me());
    assert_eq!(lib.me(), me());
    let r = repo(&lib, "tuna/aa");
    // 주인으로 알아보지만 저장된 모습(refs/heads/main)은 새로고침이 만든다
    assert!(r.owned && !r.editable, "{r:?}");
    lib.refresh("tuna/aa").unwrap();
    assert!(repo(&lib, "tuna/aa").editable);
    lib.edit("tuna/aa", create_bundle("x")).unwrap();
}

#[test]
fn default_branch_other_than_main_is_followed() {
    let remotes = Remotes::new();
    let store = remotes.create_on("other", "aa", "trunk");
    let mut snap = snapshot();
    snap.bundles.push(Bundle {
        meta: BundleMeta {
            format: FORMAT,
            id: new_id(),
            title: "줄기".into(),
            parent: None,
            tags: Vec::new(),
            source: None,
            extra: Extra::new(),
        },
        entries: Vec::new(),
    });
    store
        .commit_snapshot(
            "refs/heads/trunk",
            &[],
            &snap,
            &noreply_signature("chamchi", 4242),
            "시험",
        )
        .unwrap();
    let data = tempfile::tempdir().unwrap();
    let lib = remotes.open(data.path(), me());
    let entry = lib.subscribe("other/aa").unwrap();
    assert_eq!(entry.default_branch, "trunk");
    assert_eq!(entry.current, "trunk");
    let r = repo(&lib, "other/aa");
    assert_eq!(
        (r.default_branch.as_str(), r.branch.as_str()),
        ("trunk", "trunk")
    );
    assert!(!r.empty);
    assert_eq!(bundle_titles(&lib, "other/aa"), ["줄기"]);
}

#[test]
fn my_default_branch_other_than_main_is_editable_and_publishable() {
    let remotes = Remotes::new();
    let store = remotes.create_on("tuna", "aa", "trunk");
    store
        .commit_snapshot(
            "refs/heads/trunk",
            &[],
            &snapshot(),
            &noreply_signature("tuna", 7),
            "시험",
        )
        .unwrap();
    let data = tempfile::tempdir().unwrap();
    let lib = remotes.open(data.path(), me());
    lib.subscribe("tuna/aa").unwrap();
    lib.edit("tuna/aa", create_bundle("새 묶음")).unwrap();
    let local = local_store(data.path(), "tuna/aa");
    assert!(local.tip("refs/aalib/draft/trunk").unwrap().is_some());
    let out = lib
        .publish("tuna/aa", &Credentials::new("tuna", 7, "t"), "게시")
        .unwrap();
    assert!(out.published);
    let pushed = store.tip("refs/heads/trunk").unwrap();
    assert_eq!(local.tip("refs/heads/trunk").unwrap(), pushed);
    assert_eq!(local.tip("refs/aalib/draft/trunk").unwrap(), None);
    assert_eq!(store.tip("refs/heads/main").unwrap(), None);
}

#[test]
fn edits_go_to_the_branch_draft() {
    let remotes = Remotes::new();
    remotes.create_with_content("tuna", "aa");
    let data = tempfile::tempdir().unwrap();
    let lib = remotes.open(data.path(), me());
    lib.subscribe("tuna/aa").unwrap();
    assert!(!repo(&lib, "tuna/aa").dirty);
    assert_eq!(repo(&lib, "tuna/aa").pending, 0);
    let out = lib.edit("tuna/aa", create_bundle("새 묶음")).unwrap();
    assert!(out.changed && out.dirty && out.can_undo);
    let store = local_store(data.path(), "tuna/aa");
    assert!(store.tip("refs/aalib/draft/main").unwrap().is_some());
    assert_eq!(store.tip("refs/aalib/draft").unwrap(), None);
    let r = repo(&lib, "tuna/aa");
    assert!(r.dirty);
    assert_eq!(r.pending, 1);
    assert_eq!(r.inbox, 0);
    assert_eq!(lib.pending("tuna/aa").unwrap().changes.len(), 1);

    let out = lib.undo("tuna/aa").unwrap();
    assert!(out.changed && !out.dirty);
    assert!(!repo(&lib, "tuna/aa").dirty);
    assert_eq!(store.tip("refs/aalib/draft/main").unwrap(), None);
}

#[test]
fn refresh_moves_my_default_branch_and_keeps_changes() {
    let remotes = Remotes::new();
    remotes.create_with_content("tuna", "aa");
    let data = tempfile::tempdir().unwrap();
    let lib = remotes.open(data.path(), me());
    lib.subscribe("tuna/aa").unwrap();
    lib.edit("tuna/aa", create_bundle("이쪽")).unwrap();
    remotes.add_bundle("tuna", "aa", "저쪽");
    let out = lib.refresh("tuna/aa").unwrap();
    assert!(out.changed);
    assert_eq!(out.merged_conflicts, 0);
    assert!(out.notes.is_empty());
    let store = local_store(data.path(), "tuna/aa");
    assert_eq!(
        store.tip("refs/heads/main").unwrap(),
        remotes.store("tuna", "aa").tip("refs/heads/main").unwrap()
    );
    assert_eq!(bundle_titles(&lib, "tuna/aa"), ["이쪽", "저쪽"]);
    assert!(repo(&lib, "tuna/aa").dirty);
}

#[test]
fn refresh_follows_someone_elses_default_branch() {
    let remotes = Remotes::new();
    remotes.create_with_content("other", "aa");
    let data = tempfile::tempdir().unwrap();
    let lib = remotes.open(data.path(), me());
    lib.subscribe("other/aa").unwrap();
    assert!(bundle_titles(&lib, "other/aa").is_empty());
    remotes.add_bundle("other", "aa", "새것");
    let out = lib.refresh("other/aa").unwrap();
    assert!(out.changed);
    assert_eq!(bundle_titles(&lib, "other/aa"), ["새것"]);
    let store = local_store(data.path(), "other/aa");
    assert_eq!(store.tip("refs/heads/main").unwrap(), None);
}

#[test]
fn local_repo_uses_main_and_save_points() {
    let remotes = Remotes::new();
    let data = tempfile::tempdir().unwrap();
    let lib = remotes.open(data.path(), me());
    let info = lib.create_local("내 AA").unwrap();
    assert!(!info.linked && !info.owned && info.editable, "{info:?}");
    assert_eq!(info.branch, "main");
    assert_eq!(info.default_branch, "main");
    let key = info.key;
    lib.edit(&key, create_bundle("묶음")).unwrap();
    let store = local_store(data.path(), &key);
    let before = store.tip("refs/heads/main").unwrap();
    assert!(store.tip("refs/aalib/draft/main").unwrap().is_some());
    assert!(lib.save_point(&key, "저장").unwrap());
    assert_ne!(store.tip("refs/heads/main").unwrap(), before);
    assert_eq!(store.tip("refs/aalib/draft/main").unwrap(), None);
    // 연동되지 않은 저장소는 등록 해제가 아니라 지우기로 뺀다
    assert_eq!(
        lib.unsubscribe(&key),
        Err(AppError::ReadOnly { key: key.clone() })
    );
}

#[test]
fn save_point_is_refused_on_linked_repo() {
    let remotes = Remotes::new();
    remotes.create_with_content("tuna", "aa");
    let data = tempfile::tempdir().unwrap();
    let lib = remotes.open(data.path(), me());
    lib.subscribe("tuna/aa").unwrap();
    lib.edit("tuna/aa", create_bundle("새 묶음")).unwrap();
    assert_eq!(
        lib.save_point("tuna/aa", "저장"),
        Err(AppError::ReadOnly {
            key: "tuna/aa".into()
        })
    );
}

#[test]
fn empty_owned_repo_cannot_be_edited() {
    let remotes = Remotes::new();
    remotes.create_on("tuna", "empty", "main");
    let data = tempfile::tempdir().unwrap();
    let lib = remotes.open(data.path(), me());
    lib.subscribe("tuna/empty").unwrap();
    let r = repo(&lib, "tuna/empty");
    assert!(r.empty && r.owned && !r.editable, "{r:?}");
    assert_eq!(r.default_branch, "main");
    assert_eq!(
        lib.edit("tuna/empty", create_bundle("x")).map(|_| ()),
        Err(AppError::ReadOnly {
            key: "tuna/empty".into()
        })
    );
}

#[test]
fn can_push_is_remembered_and_reported() {
    let remotes = Remotes::new();
    remotes.create_with_content("other", "aa");
    let data = tempfile::tempdir().unwrap();
    {
        let lib = remotes.open(data.path(), me());
        lib.subscribe("other/aa").unwrap();
        assert_eq!(lib.set_can_push("other/aa", Some(true)), Ok(true));
        let r = repo(&lib, "other/aa");
        assert!(r.can_push && !r.editable, "{r:?}");
        assert_eq!(lib.set_can_push("other/aa", Some(true)), Ok(false));
    }
    let lib = remotes.open(data.path(), me());
    assert!(repo(&lib, "other/aa").can_push);
    assert_eq!(lib.set_can_push("other/aa", None), Ok(true));
    assert!(!repo(&lib, "other/aa").can_push);
    assert_eq!(
        lib.set_can_push("nobody/none", Some(true)),
        Err(AppError::UnknownRepo {
            key: "nobody/none".into()
        })
    );
}

#[test]
fn fork_is_remembered() {
    let remotes = Remotes::new();
    remotes.create_with_content("other", "aa");
    let data = tempfile::tempdir().unwrap();
    let lib = remotes.open(data.path(), me());
    lib.subscribe("other/aa").unwrap();
    let addr = aa_app::parse_address("tuna/aa").unwrap();
    lib.set_fork("other/aa", Some(&addr)).unwrap();
    let entry = lib.entries().remove(0);
    assert_eq!(entry.fork.as_deref(), Some("tuna/aa"));
    lib.set_fork("other/aa", None).unwrap();
    assert_eq!(lib.entries().remove(0).fork, None);
}

#[test]
fn unsubscribe_removes_my_repo_with_its_draft() {
    let remotes = Remotes::new();
    remotes.create_with_content("tuna", "aa");
    let data = tempfile::tempdir().unwrap();
    let lib = remotes.open(data.path(), me());
    lib.subscribe("tuna/aa").unwrap();
    lib.edit("tuna/aa", create_bundle("새 묶음")).unwrap();
    lib.unsubscribe("tuna/aa").unwrap();
    assert!(!data.path().join("repos/tuna/aa.git").exists());
    assert!(!data.path().join("repos/tuna").exists());
    assert!(lib.repos().unwrap().is_empty());
    assert!(lib.with_index(|i| i.repos().unwrap()).is_empty());
    // 다시 등록하면 지난 초안과 실행 취소 목록이 없다
    lib.subscribe("tuna/aa").unwrap();
    assert!(!repo(&lib, "tuna/aa").dirty);
    let out = lib.undo("tuna/aa").unwrap();
    assert!(!out.changed && !out.can_undo);
}

#[test]
fn first_publish_keeps_every_branch_related_to_main() {
    let remotes = Remotes::new();
    remotes.create_on("tuna", "my-aa", "main");
    let data = tempfile::tempdir().unwrap();
    let lib = remotes.open(data.path(), me());
    let key = lib.create_local("내 AA").unwrap().key;
    lib.edit(&key, create_bundle("묶음")).unwrap();
    assert!(lib.save_point(&key, "저장").unwrap());
    let local = local_store(data.path(), &key);
    let main = local.tip("refs/heads/main").unwrap().unwrap();
    local.force_ref("refs/heads/둘째", main).unwrap();
    drop(local);

    let creds = Credentials::new("tuna", 7, "t");
    let info = lib.first_publish(&key, &creds, "my-aa", "").unwrap();
    assert_eq!(info.key, "tuna/my-aa");
    assert!(info.linked && info.owned && info.editable, "{info:?}");
    let store = local_store(data.path(), "tuna/my-aa");
    let main = store.tip("refs/heads/main").unwrap().unwrap();
    let second = store.tip("refs/heads/둘째").unwrap().unwrap();
    assert_eq!(store.merge_base(main, second).unwrap(), Some(main));
    for tip in [main, second] {
        assert_eq!(
            store.author(tip).unwrap().email,
            "7+tuna@users.noreply.github.com"
        );
    }
    assert_eq!(store.tip("refs/remotes/origin/main").unwrap(), Some(main));
    assert_eq!(
        remotes
            .store("tuna", "my-aa")
            .tip("refs/heads/main")
            .unwrap(),
        Some(main)
    );
}

#[test]
fn registry_file_is_version_2_and_has_no_kind() {
    let remotes = Remotes::new();
    remotes.create_with_content("tuna", "aa");
    let data = tempfile::tempdir().unwrap();
    {
        let lib = remotes.open(data.path(), me());
        lib.subscribe("tuna/aa").unwrap();
        lib.create_local("내 AA").unwrap();
        lib.edit("tuna/aa", create_bundle("새 묶음")).unwrap();
    }
    let text = std::fs::read_to_string(data.path().join("library.json")).unwrap();
    let json: serde_json::Value = serde_json::from_str(&text).unwrap();
    assert_eq!(json["version"], 2);
    for repo in json["repos"].as_array().unwrap() {
        let repo = repo.as_object().unwrap();
        assert!(!repo.contains_key("kind"), "{text}");
        assert!(!repo.contains_key("proposing"), "{text}");
        assert_eq!(repo["default_branch"], "main", "{text}");
        assert_eq!(repo["current"], "main", "{text}");
    }
    // 다시 열어도 같고, 초안은 디스크에 남아 고친 것으로 보인다
    let lib = remotes.open(data.path(), me());
    let r = repo(&lib, "tuna/aa");
    assert!(r.owned && r.editable && r.dirty, "{r:?}");
}

#[test]
fn repo_info_serializes_branch_fields() {
    let remotes = Remotes::new();
    remotes.create_with_content("tuna", "aa");
    let data = tempfile::tempdir().unwrap();
    let lib = remotes.open(data.path(), me());
    lib.subscribe("tuna/aa").unwrap();
    let json = serde_json::to_value(repo(&lib, "tuna/aa")).unwrap();
    for field in [
        "linked",
        "owned",
        "canPush",
        "defaultBranch",
        "branch",
        "editable",
        "dirty",
        "pending",
        "inbox",
    ] {
        assert!(json.get(field).is_some(), "{field}: {json}");
    }
    assert!(json.get("kind").is_none());
    assert!(json.get("proposing").is_none());
}

#[test]
fn credentials_debug_hides_the_token() {
    let c = Credentials::new("me", 7, "ghp_secret_value");
    let shown = format!("{c:?}");
    assert!(!shown.contains("ghp_secret_value"), "{shown}");
    assert!(shown.contains("***") && shown.contains("me"));
    assert_eq!(c.token(), "ghp_secret_value");
    let s = c.signature();
    assert_eq!(s.name, "me");
    assert_eq!(s.email, "7+me@users.noreply.github.com");
}
