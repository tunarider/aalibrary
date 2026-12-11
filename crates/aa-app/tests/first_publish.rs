//! 이 컴퓨터의 저장소를 처음 게시하기. 원격은 시험이 미리 만든 file:// 빈 bare 저장소다
//! (GitHub에 저장소를 만드는 것은 부르는 쪽의 일).

use aa_app::{AppError, Credentials, EditOp, Library, Me, clean_repo_name};
use aa_format::*;
use aa_git::{Oid, Store, noreply_signature};
use std::path::{Path, PathBuf};

const NEW_KEY: &str = "me/my-aa";
const MAIN_REF: &str = "refs/heads/main";
const DRAFT_REF: &str = "refs/aalib/draft/main";

fn creds() -> Credentials {
    Credentials::new("me", 7, "unused-token")
}

struct Env {
    remotes: tempfile::TempDir,
    data: tempfile::TempDir,
    lib: Library,
}

impl Env {
    fn new() -> Env {
        aa_git::isolate_from_user_config().unwrap();
        let remotes = tempfile::tempdir().unwrap();
        let data = tempfile::tempdir().unwrap();
        let lib = open(remotes.path(), data.path());
        Env { remotes, data, lib }
    }

    fn remote_path(&self, owner: &str, name: &str) -> PathBuf {
        self.remotes
            .path()
            .join(owner.to_lowercase())
            .join(format!("{}.git", name.to_lowercase()))
    }

    /// GitHub에 만든 직후처럼 빈 원격.
    fn create_remote(&self, owner: &str, name: &str) -> Store {
        let path = self.remote_path(owner, name);
        std::fs::create_dir_all(&path).unwrap();
        let store = Store::init_bare(&path).unwrap();
        store.set_head(MAIN_REF).unwrap();
        store
    }

    fn remote(&self) -> Store {
        Store::open(&self.remote_path("me", "my-aa")).unwrap()
    }

    fn local_path(&self, key: &str) -> PathBuf {
        let id = key.strip_prefix("@local/").unwrap();
        self.data.path().join(format!("repos/@local/{id}.git"))
    }

    fn local_store(&self, key: &str) -> Store {
        Store::open(&self.local_path(key)).unwrap()
    }

    /// 제목 `title`의 로컬 저장소에 저장 지점 `points`개를 만들고, `pending`이면 초안을 하나 남긴다.
    fn local(&self, title: &str, points: usize, pending: bool) -> String {
        let key = self.lib.create_local(title).unwrap().key;
        for i in 0..points {
            self.bundle(&key, &format!("묶음 {i}"));
            assert!(self.lib.save_point(&key, &format!("저장 {i}")).unwrap());
        }
        if pending {
            self.bundle(&key, "초안 묶음");
        }
        key
    }

    fn bundle(&self, key: &str, title: &str) {
        self.lib
            .edit(
                key,
                EditOp::CreateBundle {
                    parent: None,
                    title: title.into(),
                },
            )
            .unwrap();
    }
}

fn open(remotes: &Path, data: &Path) -> Library {
    let root = remotes.to_path_buf();
    Library::open_with(
        data,
        Some(Me {
            login: "me".into(),
            id: 7,
        }),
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

/// 첫 부모를 따라 끝에서 뿌리까지.
fn chain(store: &Store, tip: Oid) -> Vec<Oid> {
    store.first_parents(tip, usize::MAX).unwrap()
}

#[test]
fn check_suggests_a_name_and_counts_save_points() {
    let env = Env::new();
    let key = env.local("My AA 모음", 2, true);
    let check = env.lib.first_publish_check(&key).unwrap();
    assert_eq!(
        serde_json::to_value(&check).unwrap(),
        serde_json::json!({
            "suggestedName": "My-AA",
            "savePoints": 2,
            "hasPending": true,
            "title": "My AA 모음",
        })
    );
}

#[test]
fn check_falls_back_when_the_title_has_no_usable_letters() {
    let env = Env::new();
    let key = env.local("얼굴 모음", 0, false);
    let check = env.lib.first_publish_check(&key).unwrap();
    assert_eq!(check.suggested_name, "aa-library");
    assert_eq!(check.save_points, 0);
    assert!(!check.has_pending);
}

#[test]
fn check_cleans_the_suggested_name() {
    let env = Env::new();
    for (title, want) in [
        ("  a   b  ", "a-b"),
        ("-.hello world.-", "hello-world"),
        ("my--repo !!", "my-repo"),
        ("archive.git", "archive"),
    ] {
        let key = env.local(title, 0, false);
        let check = env.lib.first_publish_check(&key).unwrap();
        assert_eq!(check.suggested_name, want, "{title:?}");
    }
}

#[test]
fn check_on_a_subscription_is_read_only() {
    let env = Env::new();
    let store = env.create_remote("other", "lib");
    store
        .commit_snapshot(
            MAIN_REF,
            &[],
            &Snapshot {
                manifest: Manifest::new("남의 것"),
                folders: Vec::new(),
                bundles: Vec::new(),
            },
            &noreply_signature("other", 1),
            "처음",
        )
        .unwrap();
    env.lib.subscribe("other/lib").unwrap();
    assert_eq!(
        env.lib.first_publish_check("other/lib"),
        Err(AppError::ReadOnly {
            key: "other/lib".into()
        })
    );
}

#[test]
fn clean_repo_name_rules() {
    for bad in [
        "a b",
        "lib.git",
        "LIB.GIT",
        ".",
        "..",
        "",
        "   ",
        "모음",
        &"a".repeat(101),
    ] {
        assert_eq!(clean_repo_name(bad), Err(AppError::BadAddress), "{bad:?}");
    }
    assert_eq!(clean_repo_name("aa_lib-1.x").unwrap(), "aa_lib-1.x");
    assert_eq!(clean_repo_name("  My-AA  ").unwrap(), "My-AA");
    assert!(clean_repo_name(&"a".repeat(100)).is_ok());
}

#[test]
fn first_publish_moves_the_repo_under_the_account() {
    let env = Env::new();
    let key = env.local("My AA 모음", 2, true);
    let old_path = env.local_path(&key);
    env.create_remote("me", "my-aa");

    let info = env
        .lib
        .first_publish(&key, &creds(), "my-aa", "마지막 변경")
        .unwrap();
    assert_eq!(info.key, NEW_KEY);
    assert!(info.linked && info.owned && info.editable);
    assert!(!info.dirty);
    assert_eq!(info.owner, "me");
    assert_eq!(info.name, "my-aa");

    let repos = env.lib.repos().unwrap();
    assert!(repos.iter().all(|r| r.key != key));
    assert!(repos.iter().any(|r| r.key == NEW_KEY));

    assert!(!old_path.exists());
    assert!(env.data.path().join("repos/me/my-aa.git").exists());

    let children = env.lib.children(NEW_KEY, None).unwrap();
    assert_eq!(children.bundles.len(), 3);
    let hits = env.lib.search("초안", 10).unwrap();
    assert!(!hits.is_empty());
    assert!(hits.iter().all(|h| h.repo_key == NEW_KEY));
    assert_eq!(
        env.lib.children(&key, None),
        Err(AppError::UnknownRepo { key: key.clone() })
    );

    // 다시 열어도 새 키로 남는다
    drop(env.lib);
    let lib = open(env.remotes.path(), env.data.path());
    let repos = lib.repos().unwrap();
    assert_eq!(repos.len(), 1);
    assert_eq!(repos[0].key, NEW_KEY);
    assert!(repos[0].linked && repos[0].owned && repos[0].editable);
    assert_eq!(lib.children(NEW_KEY, None).unwrap().bundles.len(), 3);
}

#[test]
fn first_publish_keeps_the_given_case_of_owner_and_name() {
    let env = Env::new();
    let key = env.local("서고", 0, false);
    env.create_remote("Me", "My-AA");
    let creds = Credentials::new("Me", 7, "unused-token");
    let info = env.lib.first_publish(&key, &creds, "My-AA", "").unwrap();
    assert_eq!(info.key, NEW_KEY);
    assert_eq!(info.owner, "Me");
    assert_eq!(info.name, "My-AA");
    assert!(env.data.path().join("repos/me/my-aa.git").exists());
}

#[test]
fn first_publish_uploads_history_under_the_account_author() {
    let env = Env::new();
    let key = env.local("서고", 2, true);
    let local = env.local_store(&key);
    let old = chain(&local, local.tip(MAIN_REF).unwrap().unwrap());
    let old_meta: Vec<(String, i64)> = old
        .iter()
        .map(|c| (local.message(*c).unwrap(), local.time(*c).unwrap()))
        .collect();
    drop(local);
    env.create_remote("me", "my-aa");

    env.lib
        .first_publish(&key, &creds(), "my-aa", "마지막 변경")
        .unwrap();

    let remote = env.remote();
    let tip = remote.tip(MAIN_REF).unwrap().unwrap();
    let pushed = chain(&remote, tip);
    // init + 저장 지점 2 + 변경 1
    assert_eq!(pushed.len(), 4);
    let me = noreply_signature("me", 7);
    for c in &pushed {
        let author = remote.author(*c).unwrap();
        assert_eq!(author, me);
        assert_ne!(author.email, "local@aalibrary.invalid");
    }
    assert_eq!(remote.message(tip).unwrap(), "마지막 변경");
    let new_meta: Vec<(String, i64)> = pushed[1..]
        .iter()
        .map(|c| (remote.message(*c).unwrap(), remote.time(*c).unwrap()))
        .collect();
    assert_eq!(new_meta, old_meta);

    // 로컬의 `main`은 올린 끝이고 초안은 없다
    let store = Store::open(&env.data.path().join("repos/me/my-aa.git")).unwrap();
    assert_eq!(store.tip(MAIN_REF).unwrap(), Some(tip));
    assert_eq!(store.tip(DRAFT_REF).unwrap(), None);
}

#[test]
fn first_publish_without_pending_adds_no_commit() {
    let env = Env::new();
    let key = env.local("서고", 1, false);
    env.create_remote("me", "my-aa");
    // 변경이 없으면 설명이 비어도 된다
    env.lib.first_publish(&key, &creds(), "my-aa", "").unwrap();
    let remote = env.remote();
    let pushed = chain(&remote, remote.tip(MAIN_REF).unwrap().unwrap());
    assert_eq!(pushed.len(), 2);
    assert_eq!(remote.message(pushed[0]).unwrap(), "저장 0");
}

#[test]
fn first_publish_with_pending_needs_a_message() {
    let env = Env::new();
    let key = env.local("서고", 0, true);
    env.create_remote("me", "my-aa");
    assert_eq!(
        env.lib.first_publish(&key, &creds(), "my-aa", "  "),
        Err(AppError::InvalidName)
    );
    assert_eq!(env.remote().tip(MAIN_REF).unwrap(), None);
}

#[test]
fn first_publish_rejects_a_bad_name() {
    let env = Env::new();
    let key = env.local("서고", 0, false);
    assert_eq!(
        env.lib.first_publish(&key, &creds(), "my aa", ""),
        Err(AppError::BadAddress)
    );
}

#[test]
fn first_publish_into_a_non_empty_remote_is_name_taken() {
    let env = Env::new();
    let key = env.local("서고", 1, false);
    let store = env.create_remote("me", "my-aa");
    store
        .commit_snapshot(
            MAIN_REF,
            &[],
            &Snapshot {
                manifest: Manifest::new("이미 있는 것"),
                folders: Vec::new(),
                bundles: Vec::new(),
            },
            &noreply_signature("me", 7),
            "처음",
        )
        .unwrap();
    let before = store.tip(MAIN_REF).unwrap();
    assert_eq!(
        env.lib.first_publish(&key, &creds(), "my-aa", ""),
        Err(AppError::NameTaken)
    );
    assert_eq!(env.remote().tip(MAIN_REF).unwrap(), before);
    let repos = env.lib.repos().unwrap();
    assert_eq!(repos.len(), 1);
    assert_eq!(repos[0].key, key);
    assert!(!repos[0].linked);
    assert!(env.local_path(&key).exists());
}

#[test]
fn first_publish_failure_changes_nothing() {
    let env = Env::new();
    let key = env.local("서고", 2, true);
    let local = env.local_store(&key);
    let main = local.tip(MAIN_REF).unwrap();
    let draft = local.tip(DRAFT_REF).unwrap();
    drop(local);

    // 원격 저장소가 없다
    assert!(
        env.lib
            .first_publish(&key, &creds(), "my-aa", "마지막 변경")
            .is_err()
    );

    let repos = env.lib.repos().unwrap();
    assert_eq!(repos.len(), 1);
    assert_eq!(repos[0].key, key);
    assert!(!repos[0].linked);
    assert!(repos[0].dirty);
    let local = env.local_store(&key);
    assert_eq!(local.tip(MAIN_REF).unwrap(), main);
    assert_eq!(local.tip(DRAFT_REF).unwrap(), draft);
    drop(local);
    assert!(!env.data.path().join("repos/me").exists());
    // 실행 취소 목록도 그대로다
    assert!(env.lib.undo(&key).unwrap().changed);
    assert!(env.lib.redo(&key).unwrap().changed);

    // 원격을 만들어 다시 하면 성공한다
    env.create_remote("me", "my-aa");
    let info = env
        .lib
        .first_publish(&key, &creds(), "my-aa", "마지막 변경")
        .unwrap();
    assert_eq!(info.key, NEW_KEY);
    assert_eq!(
        chain(&env.remote(), env.remote().tip(MAIN_REF).unwrap().unwrap()).len(),
        4
    );
}

#[test]
fn first_publish_clears_the_undo_list() {
    let env = Env::new();
    let key = env.local("서고", 0, true);
    env.create_remote("me", "my-aa");
    env.lib
        .first_publish(&key, &creds(), "my-aa", "변경")
        .unwrap();
    assert!(!env.lib.undo(NEW_KEY).unwrap().changed);
}

#[test]
fn first_publish_refuses_a_key_already_subscribed() {
    let env = Env::new();
    let key = env.local("서고", 0, false);
    let store = env.create_remote("me", "my-aa");
    store
        .commit_snapshot(
            MAIN_REF,
            &[],
            &Snapshot {
                manifest: Manifest::new("이미 받은 것"),
                folders: Vec::new(),
                bundles: Vec::new(),
            },
            &noreply_signature("me", 7),
            "처음",
        )
        .unwrap();
    env.lib.subscribe("me/my-aa").unwrap();
    assert_eq!(
        env.lib.first_publish(&key, &creds(), "My-AA", ""),
        Err(AppError::AlreadyAdded {
            key: NEW_KEY.into()
        })
    );
    assert!(env.local_path(&key).exists());
    assert_eq!(env.lib.repos().unwrap().len(), 2);
}

#[test]
fn first_publish_of_a_subscription_is_read_only() {
    let env = Env::new();
    let store = env.create_remote("me", "lib");
    store
        .commit_snapshot(
            MAIN_REF,
            &[],
            &Snapshot {
                manifest: Manifest::new("서고"),
                folders: Vec::new(),
                bundles: Vec::new(),
            },
            &noreply_signature("me", 7),
            "처음",
        )
        .unwrap();
    env.lib.subscribe("me/lib").unwrap();
    assert_eq!(
        env.lib.first_publish("me/lib", &creds(), "my-aa", ""),
        Err(AppError::ReadOnly {
            key: "me/lib".into()
        })
    );
}

#[test]
fn first_publish_keeps_the_added_time_and_title() {
    let env = Env::new();
    let key = env.local("My AA 모음", 1, false);
    let added = env.lib.entries()[0].added_at;
    env.create_remote("me", "my-aa");
    let info = env.lib.first_publish(&key, &creds(), "my-aa", "").unwrap();
    assert_eq!(info.title, "My AA 모음");
    let entry = env.lib.entries().into_iter().next().unwrap();
    assert_eq!(entry.key, NEW_KEY);
    assert_eq!(entry.added_at, added);
    assert!(entry.refreshed_at.is_some());
    assert_eq!(entry.last_error, None);
}

#[test]
fn history_after_first_publish_reads_the_rewritten_points() {
    let env = Env::new();
    let key = env.local("서고", 2, false);
    let before = env.lib.history(&key, None).unwrap();
    env.create_remote("me", "my-aa");
    env.lib.first_publish(&key, &creds(), "my-aa", "").unwrap();
    let after = env.lib.history(NEW_KEY, None).unwrap();
    assert_eq!(after.points.len(), before.points.len());
    let strip = |p: &aa_app::PointInfo| (p.message.clone(), p.time, p.first, p.summary.clone());
    assert_eq!(
        after.points.iter().map(strip).collect::<Vec<_>>(),
        before.points.iter().map(strip).collect::<Vec<_>>()
    );
    assert_ne!(after.points[0].id, before.points[0].id);
}

#[test]
fn first_published_repo_can_publish_again() {
    let env = Env::new();
    let key = env.local("서고", 1, false);
    env.create_remote("me", "my-aa");
    env.lib.first_publish(&key, &creds(), "my-aa", "").unwrap();
    env.bundle(NEW_KEY, "다음 묶음");
    let out = env.lib.publish(NEW_KEY, &creds(), "다음").unwrap();
    assert!(out.published);
    let remote = env.remote();
    assert_eq!(
        remote
            .message(remote.tip(MAIN_REF).unwrap().unwrap())
            .unwrap(),
        "다음"
    );
}

#[test]
fn retry_after_a_local_failure_following_upload_adopts_the_published_repo() {
    let env = Env::new();
    let key = env.local("서고", 1, true);
    let old_path = env.local_path(&key);
    env.create_remote("me", "my-aa");
    // 새 자리의 위 폴더를 만들 수 없게 같은 이름의 파일을 둔다
    std::fs::write(env.data.path().join("repos/me"), "막음").unwrap();

    let err = env
        .lib
        .first_publish(&key, &creds(), "my-aa", "마지막 변경")
        .unwrap_err();
    assert!(matches!(err, AppError::Internal { .. }), "{err:?}");
    // 원격에는 올라갔다
    let remote = env.remote();
    let tip = remote.tip(MAIN_REF).unwrap().unwrap();
    assert_eq!(chain(&remote, tip).len(), 3);
    drop(remote);

    // 옛 자리에서 옛 키의 로컬로 열린다
    drop(env.lib);
    std::fs::remove_file(env.data.path().join("repos/me")).unwrap();
    let lib = open(env.remotes.path(), env.data.path());
    let repos = lib.repos().unwrap();
    assert_eq!(repos.len(), 1);
    assert_eq!(repos[0].key, key);
    assert!(!repos[0].linked);
    assert_eq!(repos[0].last_error, None);
    assert_eq!(lib.children(&key, None).unwrap().bundles.len(), 2);

    // 같은 이름으로 다시 게시하면 원격이 이미 그 내용이므로 올리지 않고 내 저장소가 된다
    let info = lib.first_publish(&key, &creds(), "my-aa", "다시").unwrap();
    assert_eq!(info.key, NEW_KEY);
    assert!(info.linked && info.owned && info.editable);
    assert!(!info.dirty);
    let remote = Store::open(&env.remotes.path().join("me/my-aa.git")).unwrap();
    assert_eq!(remote.tip(MAIN_REF).unwrap(), Some(tip));
    drop(remote);
    let repos = lib.repos().unwrap();
    assert_eq!(repos.len(), 1);
    assert_eq!(repos[0].key, NEW_KEY);
    assert!(!old_path.exists());
    let store = Store::open(&env.data.path().join("repos/me/my-aa.git")).unwrap();
    assert_eq!(store.tip(MAIN_REF).unwrap(), Some(tip));
    assert_eq!(store.tip(DRAFT_REF).unwrap(), None);
    drop(store);
    assert_eq!(lib.children(NEW_KEY, None).unwrap().bundles.len(), 2);
    // 그 뒤로는 보통의 게시가 된다
    lib.edit(
        NEW_KEY,
        EditOp::CreateBundle {
            parent: None,
            title: "다음 묶음".into(),
        },
    )
    .unwrap();
    assert!(lib.publish(NEW_KEY, &creds(), "다음").unwrap().published);
}

#[test]
fn retry_after_upload_without_moving_refs_adopts_the_published_repo() {
    let env = Env::new();
    let key = env.local("서고", 1, true);
    env.create_remote("me", "my-aa");
    // 올린 뒤 로컬의 `main`을 옮길 수 없다. 초안도 그대로 남는다.
    let lock = env.local_path(&key).join("refs/heads/main.lock");
    std::fs::write(&lock, "").unwrap();
    let err = env
        .lib
        .first_publish(&key, &creds(), "my-aa", "마지막 변경")
        .unwrap_err();
    std::fs::remove_file(&lock).unwrap();
    assert!(matches!(err, AppError::Internal { .. }), "{err:?}");
    let tip = env.remote().tip(MAIN_REF).unwrap().unwrap();
    assert!(env.local_store(&key).tip(DRAFT_REF).unwrap().is_some());
    // 실행 취소 목록은 이미 비웠다
    assert!(!env.lib.undo(&key).unwrap().changed);

    // 다른 설명으로 다시 하면 맨 위 커밋은 다르게 만들어지지만, 원격의 것과 내용과 아래 이력이 같아 받아들인다
    let info = env
        .lib
        .first_publish(&key, &creds(), "my-aa", "다시")
        .unwrap();
    assert_eq!(info.key, NEW_KEY);
    assert!(info.linked && info.owned && info.editable);
    assert!(!info.dirty);
    let remote = env.remote();
    assert_eq!(remote.tip(MAIN_REF).unwrap(), Some(tip));
    assert_eq!(remote.message(tip).unwrap(), "마지막 변경");
    let store = Store::open(&env.data.path().join("repos/me/my-aa.git")).unwrap();
    assert_eq!(store.tip(MAIN_REF).unwrap(), Some(tip));
    assert_eq!(store.tip(DRAFT_REF).unwrap(), None);
    assert_eq!(env.lib.children(NEW_KEY, None).unwrap().bundles.len(), 2);
    assert!(
        !env.lib
            .publish(NEW_KEY, &creds(), "없음")
            .unwrap()
            .published
    );
}

#[test]
fn retry_into_a_remote_that_moved_on_is_name_taken() {
    let env = Env::new();
    let key = env.local("서고", 1, false);
    env.create_remote("me", "my-aa");
    std::fs::write(env.data.path().join("repos/me"), "막음").unwrap();
    assert!(env.lib.first_publish(&key, &creds(), "my-aa", "").is_err());
    std::fs::remove_file(env.data.path().join("repos/me")).unwrap();
    // 그 사이 원격에 무언가 더 올라왔다
    let remote = env.remote();
    let tip = remote.tip(MAIN_REF).unwrap().unwrap();
    let mut snap = remote.read_snapshot(tip).unwrap();
    snap.manifest.title = "다른 기기에서 바꿈".into();
    let moved = remote
        .commit_snapshot(MAIN_REF, &[tip], &snap, &noreply_signature("me", 7), "더")
        .unwrap();
    drop(remote);

    assert_eq!(
        env.lib.first_publish(&key, &creds(), "my-aa", ""),
        Err(AppError::NameTaken)
    );
    assert_eq!(env.remote().tip(MAIN_REF).unwrap(), Some(moved));
    let repos = env.lib.repos().unwrap();
    assert_eq!(repos.len(), 1);
    assert_eq!(repos[0].key, key);
    assert!(!repos[0].linked);
}

#[test]
fn remote_with_the_same_content_but_another_history_is_name_taken() {
    let env = Env::new();
    let key = env.local("서고", 1, false);
    let local = env.local_store(&key);
    let main = local.tip(MAIN_REF).unwrap().unwrap();
    let snap = local.read_snapshot(main).unwrap();
    drop(local);
    // 내용은 같지만 이력이 다른(커밋 하나뿐인) 원격
    let remote = env.create_remote("me", "my-aa");
    remote
        .commit_snapshot(MAIN_REF, &[], &snap, &noreply_signature("me", 7), "저장 0")
        .unwrap();
    assert_eq!(
        env.lib.first_publish(&key, &creds(), "my-aa", ""),
        Err(AppError::NameTaken)
    );
    assert!(!env.lib.repos().unwrap()[0].linked);
}

#[test]
fn index_failure_after_first_publish_still_returns_the_new_repo() {
    let env = Env::new();
    let key = env.local("서고", 1, true);
    env.create_remote("me", "my-aa");
    // 다른 연결이 색인의 쓰기 잠금을 쥐고 있어 목록을 바꾼 뒤의 색인 동기화가 실패한다.
    let blocker = rusqlite::Connection::open(env.data.path().join("index.sqlite")).unwrap();
    blocker.execute_batch("BEGIN IMMEDIATE").unwrap();
    let result = env
        .lib
        .first_publish(&key, &creds(), "my-aa", "마지막 변경");
    blocker.execute_batch("ROLLBACK").unwrap();
    drop(blocker);
    let info = result.unwrap();
    assert_eq!(info.key, NEW_KEY);
    assert!(info.linked && info.owned && info.editable);
    assert_eq!(info.title, "서고");
    assert!(!info.dirty);
    // 색인 실패는 새 키의 오류로 적힌다
    assert!(info.last_error.is_some());
    let tip = env.remote().tip(MAIN_REF).unwrap().unwrap();

    // 서고를 다시 열면 색인이 새 키로 맞춰진다
    drop(env.lib);
    let lib = open(env.remotes.path(), env.data.path());
    let repos = lib.repos().unwrap();
    assert_eq!(repos.len(), 1);
    assert_eq!(repos[0].key, NEW_KEY);
    assert_eq!(lib.children(NEW_KEY, None).unwrap().bundles.len(), 2);
    assert_eq!(
        lib.with_index(|i| i.indexed_commit(NEW_KEY).unwrap()),
        Some(tip.to_string())
    );
    let hits = lib.search("초안", 10).unwrap();
    assert!(!hits.is_empty());
    assert!(hits.iter().all(|h| h.repo_key == NEW_KEY));
}

/// `tip`에서 닿는 모든 커밋(합친 커밋의 모든 부모 포함).
fn reachable(store: &Store, tip: Oid) -> Vec<Oid> {
    let mut seen = std::collections::BTreeSet::new();
    let mut todo = vec![tip];
    while let Some(c) = todo.pop() {
        if seen.insert(c) {
            todo.extend(store.parents(c).unwrap());
        }
    }
    seen.into_iter().collect()
}

fn assert_all_authored_by_me(store: &Store, tip: Oid) {
    let me = noreply_signature("me", 7);
    for c in reachable(store, tip) {
        assert_eq!(store.author(c).unwrap(), me, "{c}");
    }
}

const BRANCH: &str = "가지";

/// 저장 지점 하나인 로컬 저장소에 브랜치 "가지"를 만들고, `main`에 저장 지점을 하나 더 만든 뒤 "가지"에서
/// 기본 브랜치의 변경을 가져온다(가지가 지금 브랜치로 남는다).
fn local_with_brought_branch(env: &Env) -> String {
    let key = env.local("서고", 1, false);
    env.lib.create_branch(&key, BRANCH, false).unwrap();
    env.lib.switch_branch(&key, "main").unwrap();
    env.bundle(&key, "기본 묶음");
    assert!(env.lib.save_point(&key, "기본 저장").unwrap());
    env.lib.switch_branch(&key, BRANCH).unwrap();
    assert!(env.lib.bring_default(&key).unwrap().changed);
    key
}

#[test]
fn first_publish_succeeds_with_a_saved_bring_on_another_branch() {
    let env = Env::new();
    let key = local_with_brought_branch(&env);
    // 가져온 것을 저장 지점으로 만들면 부모가 둘인 커밋이 생긴다.
    assert!(env.lib.save_point(&key, "가져온 것 저장").unwrap());
    env.create_remote("me", "my-aa");

    env.lib.first_publish(&key, &creds(), "my-aa", "").unwrap();

    let store = Store::open(&env.data.path().join("repos/me/my-aa.git")).unwrap();
    for (_, tip) in store.refs_under("refs/heads/").unwrap() {
        assert_all_authored_by_me(&store, tip);
    }
    let branch_tip = store.tip(&format!("refs/heads/{BRANCH}")).unwrap().unwrap();
    assert_eq!(store.parents(branch_tip).unwrap().len(), 2);
    drop(store);

    // 그 브랜치를 게시해도 올라간 것은 모두 계정 작성자다.
    assert!(
        env.lib
            .publish(NEW_KEY, &creds(), "가지 게시")
            .unwrap()
            .published
    );
    let remote = env.remote();
    let pushed = remote
        .tip(&format!("refs/heads/{BRANCH}"))
        .unwrap()
        .unwrap();
    assert_all_authored_by_me(&remote, pushed);
}

#[test]
fn first_publish_maps_a_pending_bring_to_the_rewritten_default() {
    let env = Env::new();
    let key = local_with_brought_branch(&env);
    env.create_remote("me", "my-aa");

    env.lib.first_publish(&key, &creds(), "my-aa", "").unwrap();

    let behind = |lib: &Library| {
        lib.branches(NEW_KEY)
            .unwrap()
            .into_iter()
            .find(|b| b.name == BRANCH)
            .unwrap()
            .behind
    };
    assert_eq!(behind(&env.lib), 0);
    // 이미 가져온 기본 브랜치라 다시 가져와도 바뀐 것이 없다.
    assert!(!env.lib.bring_default(NEW_KEY).unwrap().changed);

    assert!(
        env.lib
            .publish(NEW_KEY, &creds(), "가지 게시")
            .unwrap()
            .published
    );
    let remote = env.remote();
    let pushed = remote
        .tip(&format!("refs/heads/{BRANCH}"))
        .unwrap()
        .unwrap();
    assert_all_authored_by_me(&remote, pushed);
    let main = remote.tip(MAIN_REF).unwrap().unwrap();
    assert!(store_is_ancestor(&remote, main, pushed));
}

fn store_is_ancestor(store: &Store, ancestor: Oid, descendant: Oid) -> bool {
    store.is_ancestor(ancestor, descendant).unwrap()
}
