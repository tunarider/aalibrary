//! 게시와 받아 합치기. 원격은 file:// bare 저장소이고, "다른 기기"는 같은 원격을 가리키는 두 번째 `Library`다.

use aa_app::{AppError, ConflictView, Credentials, EditOp, Library, Me, RefreshOutcome};
use aa_format::*;
use aa_git::{Oid, Store, noreply_signature};
use std::path::{Path, PathBuf};

const KEY: &str = "me/lib";
const MAIN_REF: &str = "refs/heads/main";
const DRAFT_REF: &str = "refs/aalib/draft/main";
const BUNDLE: &str = "bundle0001";
const ORIGINAL: &str = "orig00aa01";

fn creds() -> Credentials {
    Credentials::new("me", 7, "unused-token")
}

fn original_snapshot() -> Snapshot {
    Snapshot {
        manifest: Manifest::new("서고"),
        folders: Vec::new(),
        bundles: vec![Bundle {
            meta: BundleMeta {
                format: FORMAT,
                id: BUNDLE.into(),
                title: "묶음".into(),
                parent: None,
                tags: Vec::new(),
                source: None,
                extra: Extra::new(),
            },
            entries: vec![Entry::Aa(Aa {
                id: ORIGINAL.into(),
                title: Some("원래".into()),
                tags: Vec::new(),
                body: "원래 본문".into(),
                extra: Extra::new(),
            })],
        }],
    }
}

struct Remote {
    root: tempfile::TempDir,
}

impl Remote {
    /// 묶음 하나에 AA 하나가 있는 `me/lib`.
    fn new() -> Remote {
        aa_git::isolate_from_user_config().unwrap();
        let remote = Remote {
            root: tempfile::tempdir().unwrap(),
        };
        let store = remote.create();
        store
            .commit_snapshot(
                MAIN_REF,
                &[],
                &original_snapshot(),
                &noreply_signature("me", 7),
                "처음",
            )
            .unwrap();
        remote
    }

    fn path(&self) -> PathBuf {
        self.root.path().join("me").join("lib.git")
    }

    fn create(&self) -> Store {
        std::fs::create_dir_all(self.path()).unwrap();
        let store = Store::init_bare(&self.path()).unwrap();
        store.set_head(MAIN_REF).unwrap();
        store
    }

    fn store(&self) -> Store {
        Store::open(&self.path()).unwrap()
    }

    fn tip(&self) -> Oid {
        self.store().tip(MAIN_REF).unwrap().unwrap()
    }

    fn snapshot(&self) -> Snapshot {
        let store = self.store();
        store
            .read_snapshot(store.tip(MAIN_REF).unwrap().unwrap())
            .unwrap()
    }

    /// 원격 묶음의 AA 본문, 순서대로.
    fn bodies(&self) -> Vec<String> {
        bodies(&self.snapshot())
    }

    /// 새 기기: 데이터 폴더를 만들고 내 저장소로 받는다.
    fn device(&self) -> Device {
        let data = tempfile::tempdir().unwrap();
        let lib = self.open(data.path());
        lib.subscribe(KEY).unwrap();
        Device { data, lib }
    }

    /// 이 원격을 가리키는 서고를 연다.
    fn open(&self, data: &Path) -> Library {
        let root = self.root.path().to_path_buf();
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
}

struct Device {
    data: tempfile::TempDir,
    lib: Library,
}

impl Device {
    fn store(&self) -> Store {
        Store::open(&repo_path(self.data.path())).unwrap()
    }

    fn main(&self) -> Oid {
        self.store().tip(MAIN_REF).unwrap().unwrap()
    }

    fn draft(&self) -> Option<Oid> {
        self.store().tip(DRAFT_REF).unwrap()
    }

    fn add(&self, body: &str) -> String {
        self.lib
            .edit(
                KEY,
                EditOp::AddAa {
                    bundle: BUNDLE.into(),
                    after: None,
                    title: None,
                    body: body.into(),
                },
            )
            .unwrap()
            .created
            .unwrap()
    }

    fn set_body(&self, id: &str, body: &str) {
        self.lib
            .edit(
                KEY,
                EditOp::SetBody {
                    bundle: BUNDLE.into(),
                    id: id.into(),
                    body: body.into(),
                },
            )
            .unwrap();
    }

    fn publish(&self, message: &str) -> Result<aa_app::PublishOutcome, AppError> {
        self.lib.publish(KEY, &creds(), message)
    }

    /// 색인에서 본 묶음의 항목 ID.
    fn item_ids(&self) -> Vec<String> {
        self.lib
            .items(KEY, BUNDLE)
            .unwrap()
            .into_iter()
            .map(|i| i.id)
            .collect()
    }

    fn bundle_bodies(&self) -> Vec<String> {
        self.lib
            .bundle(KEY, BUNDLE)
            .unwrap()
            .entries
            .into_iter()
            .filter_map(|e| match e {
                aa_app::EntryView::Aa { body, .. } => Some(body),
                _ => None,
            })
            .collect()
    }

    fn can_undo(&self) -> bool {
        self.lib.pending(KEY).unwrap().can_undo
    }

    fn dirty(&self) -> bool {
        self.lib.repos().unwrap()[0].dirty
    }
}

fn repo_path(data: &Path) -> PathBuf {
    data.join("repos/me/lib.git")
}

fn bodies(snap: &Snapshot) -> Vec<String> {
    snap.bundles
        .iter()
        .find(|b| b.meta.id == BUNDLE)
        .unwrap()
        .entries
        .iter()
        .filter_map(|e| match e {
            Entry::Aa(a) => Some(a.body.clone()),
            _ => None,
        })
        .collect()
}

#[test]
fn publish_uploads_one_commit_and_clears_the_draft() {
    let remote = Remote::new();
    let a = remote.device();
    let before = remote.tip();
    a.add("새 AA");
    let out = a.publish("  AA 1개 추가 ").unwrap();
    assert!(out.published && !out.merged);
    assert_eq!(out.conflicts, 0);

    let tip = remote.tip();
    assert_eq!(tip, a.main());
    let store = remote.store();
    assert_eq!(store.parents(tip).unwrap(), [before]);
    assert_eq!(store.message(tip).unwrap(), "AA 1개 추가");
    assert_eq!(store.author(tip).unwrap(), noreply_signature("me", 7));
    assert_eq!(remote.bodies(), ["원래 본문", "새 AA"]);

    assert_eq!(a.draft(), None);
    assert!(!a.dirty());
    assert!(!a.can_undo());
    assert!(a.lib.pending(KEY).unwrap().changes.is_empty());
    let page = a.lib.history(KEY, None).unwrap();
    assert_eq!(page.points[0].message, "AA 1개 추가");
    assert_eq!(a.bundle_bodies(), ["원래 본문", "새 AA"]);
}

#[test]
fn publish_with_nothing_to_publish_is_false() {
    let remote = Remote::new();
    let a = remote.device();
    let before = remote.tip();
    let out = a.publish("없음").unwrap();
    assert!(!out.published && !out.merged);
    assert_eq!(remote.tip(), before);
    assert_eq!(a.main(), before);
}

#[test]
fn publish_rejects_an_empty_message() {
    let remote = Remote::new();
    let a = remote.device();
    a.add("새 AA");
    assert_eq!(a.publish("  "), Err(AppError::InvalidName));
    assert!(a.draft().is_some());
}

#[test]
fn publish_merges_when_remote_is_ahead() {
    let remote = Remote::new();
    let a = remote.device();
    let b = remote.device();
    b.add("b");
    b.publish("B").unwrap();
    let b_commit = remote.tip();

    a.add("a");
    let out = a.publish("A").unwrap();
    assert!(out.published && out.merged);
    assert_eq!(out.conflicts, 0);
    assert_eq!(remote.bodies(), ["원래 본문", "b", "a"]);
    let tip = remote.tip();
    assert_eq!(remote.store().parents(tip).unwrap(), [b_commit]);
    assert_eq!(a.main(), tip);
    assert_eq!(a.draft(), None);
    assert_eq!(a.bundle_bodies(), ["원래 본문", "b", "a"]);
}

/// A와 B가 같은 AA의 본문을 다르게 고친 상태. B는 이미 게시했다.
fn conflicting(remote: &Remote) -> (Device, Device) {
    let a = remote.device();
    let b = remote.device();
    b.set_body(ORIGINAL, "B의 본문");
    b.publish("B").unwrap();
    a.set_body(ORIGINAL, "A의 본문");
    (a, b)
}

#[test]
fn publish_reports_conflicts_with_defaults() {
    let remote = Remote::new();
    let (a, _b) = conflicting(&remote);
    let out = a.publish("A").unwrap();
    assert!(out.published && out.merged);
    assert_eq!(out.conflicts, 1);
    let mut got = remote.bodies();
    got.sort();
    assert_eq!(got, ["A의 본문", "B의 본문"]);
}

#[test]
fn publish_preview_shows_outgoing_incoming_and_conflicts() {
    let remote = Remote::new();
    let (a, _b) = conflicting(&remote);
    let (main, draft) = (a.main(), a.draft());
    let indexed = a.lib.with_index(|i| i.indexed_commit(KEY).unwrap());
    let remote_before = remote.tip();

    let p = a.lib.publish_preview(KEY).unwrap();
    assert_ne!(
        serde_json::to_value(&p.outgoing).unwrap(),
        serde_json::to_value(aa_app::SummaryView::from(aa_merge::Summary::default())).unwrap()
    );
    assert_eq!(p.outgoing.aa_added, 1);
    let incoming = p.incoming.clone().expect("원격이 앞서 있다");
    assert_eq!(incoming.aa_modified, 1);
    assert_eq!(
        p.conflicts,
        [ConflictView {
            target: "item".into(),
            id: Some(ORIGINAL.into()),
            label: Some("원래".into()),
            field: "body".into(),
            resolution: "keep_both".into(),
        }]
    );
    let json = serde_json::to_value(&p).unwrap();
    assert!(json["conflicts"][0]["resolution"] == "keep_both");
    assert!(json.get("cleanups").is_some());

    // 미리보기는 받아 둔 것 말고는 아무것도 바꾸지 않는다.
    assert_eq!(a.main(), main);
    assert_eq!(a.draft(), draft);
    assert_eq!(
        a.lib.with_index(|i| i.indexed_commit(KEY).unwrap()),
        indexed
    );
    assert_eq!(remote.tip(), remote_before);
    assert_eq!(
        a.store().tip(aa_app::INCOMING_REF).unwrap(),
        Some(remote_before)
    );
}

#[test]
fn publish_preview_without_incoming_matches_pending() {
    let remote = Remote::new();
    let a = remote.device();
    a.add("새 AA");
    let p = a.lib.publish_preview(KEY).unwrap();
    assert_eq!(p.incoming, None);
    assert_eq!(p.outgoing, a.lib.pending(KEY).unwrap().summary);
    assert!(p.conflicts.is_empty());
    assert_eq!(p.cleanups, 0);
}

#[test]
fn failed_push_leaves_everything_as_it_was() {
    let remote = Remote::new();
    let a = remote.device();
    a.add("새 AA");
    let (main, draft) = (a.main(), a.draft());
    let pending = a.lib.pending(KEY).unwrap();

    let unchanged = |a: &Device| {
        assert_eq!(a.main(), main);
        assert_eq!(a.draft(), draft);
        assert_eq!(a.lib.pending(KEY).unwrap(), pending);
        assert!(a.can_undo());
    };

    // 원격에 닿지 못한다. file:// 주소의 "경로 없음"은 aa-git이 네트워크 오류로 나누지 않는다.
    let aside = remote.root.path().join("aside.git");
    std::fs::rename(remote.path(), &aside).unwrap();
    assert!(a.publish("A").is_err());
    unchanged(&a);
    std::fs::rename(&aside, remote.path()).unwrap();

    // 받기는 되지만 원격의 ref를 바꿀 수 없어 올리기만 실패한다.
    // 디렉터리 권한으로 흉내 내므로 유닉스에서만 본다.
    #[cfg(unix)]
    {
        let heads = remote.path().join("refs/heads");
        let mode = |m: u32| {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&heads, std::fs::Permissions::from_mode(m)).unwrap();
        };
        mode(0o555);
        let failed = a.publish("A");
        mode(0o755);
        assert!(
            matches!(failed, Err(AppError::PushDeclined { .. })),
            "{failed:?}"
        );
        unchanged(&a);
    }
    assert_eq!(remote.bodies(), ["원래 본문"]);

    let out = a.publish("A").unwrap();
    assert!(out.published);
    assert_eq!(remote.bodies(), ["원래 본문", "새 AA"]);
}

#[test]
fn publish_as_another_account_is_refused() {
    let remote = Remote::new();
    let a = remote.device();
    a.add("새 AA");
    let before = remote.tip();
    assert_eq!(
        a.lib
            .publish(KEY, &Credentials::new("someone", 9, "t"), "A"),
        Err(AppError::WrongAccount { owner: "me".into() })
    );
    assert_eq!(remote.tip(), before);
    assert!(a.draft().is_some());
}

#[test]
fn publish_on_local_is_read_only() {
    let remote = Remote::new();
    let a = remote.device();
    let key = a.lib.create_local("로컬").unwrap().key;
    let ro = AppError::ReadOnly { key: key.clone() };
    assert_eq!(a.lib.publish(&key, &creds(), "A"), Err(ro.clone()));
    assert_eq!(a.lib.publish_preview(&key), Err(ro));
}

#[test]
fn unrelated_remote_is_refused() {
    let remote = Remote::new();
    let a = remote.device();
    a.add("새 AA");
    let (main, draft) = (a.main(), a.draft());
    // 원격의 main을 뿌리가 다른 커밋으로 바꾼다.
    let store = remote.store();
    let other = store
        .commit_snapshot(
            "refs/heads/replaced",
            &[],
            &original_snapshot(),
            &noreply_signature("me", 7),
            "다른 뿌리",
        )
        .unwrap();
    store.force_ref(MAIN_REF, other).unwrap();

    assert_eq!(a.publish("A"), Err(AppError::RemoteReplaced));
    assert_eq!(a.lib.publish_preview(KEY), Err(AppError::RemoteReplaced));
    assert_eq!(a.lib.refresh(KEY), Err(AppError::RemoteReplaced));
    assert_eq!(a.main(), main);
    assert_eq!(a.draft(), draft);
    assert_eq!(remote.tip(), other);
}

#[test]
fn refresh_fast_forwards_without_a_draft() {
    let remote = Remote::new();
    let a = remote.device();
    let b = remote.device();
    let id = b.add("b");
    b.publish("B").unwrap();

    assert_eq!(
        a.lib.refresh(KEY).unwrap(),
        RefreshOutcome {
            changed: true,
            merged_conflicts: 0,
            notes: vec![],
        }
    );
    assert_eq!(a.main(), remote.tip());
    assert_eq!(a.draft(), None);
    assert!(a.item_ids().contains(&id));
}

#[test]
fn refresh_rebuilds_the_draft_on_top_of_incoming() {
    let remote = Remote::new();
    let a = remote.device();
    let b = remote.device();
    a.add("a");
    let b_id = b.add("b");
    b.publish("B").unwrap();
    assert!(a.can_undo());

    let out = a.lib.refresh(KEY).unwrap();
    assert_eq!(
        out,
        RefreshOutcome {
            changed: true,
            merged_conflicts: 0,
            notes: vec![],
        }
    );
    let tip = remote.tip();
    assert_eq!(a.main(), tip);
    let draft = a.draft().expect("A의 변경이 남는다");
    assert_eq!(a.store().parents(draft).unwrap(), [tip]);
    let pending = a.lib.pending(KEY).unwrap();
    assert_eq!(pending.summary.aa_added, 1);
    assert_eq!(pending.changes.len(), 1);
    assert!(a.item_ids().contains(&b_id));
    assert_eq!(a.bundle_bodies(), ["원래 본문", "b", "a"]);
    assert!(!a.can_undo());
    assert!(a.dirty());
}

#[test]
fn refresh_reports_merged_conflicts() {
    let remote = Remote::new();
    let (a, _b) = conflicting(&remote);
    assert_eq!(
        a.lib.refresh(KEY).unwrap(),
        RefreshOutcome {
            changed: true,
            merged_conflicts: 1,
            notes: vec![],
        }
    );
    let mut got = a.bundle_bodies();
    got.sort();
    assert_eq!(got, ["A의 본문", "B의 본문"]);
    assert_eq!(a.main(), remote.tip());
}

#[test]
fn refresh_that_changes_nothing_keeps_undo() {
    let remote = Remote::new();
    let a = remote.device();
    a.add("a");
    let (main, draft) = (a.main(), a.draft());
    assert_eq!(
        a.lib.refresh(KEY).unwrap(),
        RefreshOutcome {
            changed: false,
            merged_conflicts: 0,
            notes: vec![],
        }
    );
    assert!(a.can_undo());
    assert_eq!(a.main(), main);
    assert_eq!(a.draft(), draft);
}

#[test]
fn publish_after_refresh_needs_no_merge() {
    let remote = Remote::new();
    let a = remote.device();
    let b = remote.device();
    a.add("a");
    b.add("b");
    b.publish("B").unwrap();
    a.lib.refresh(KEY).unwrap();
    let out = a.publish("A").unwrap();
    assert!(out.published && !out.merged);
    assert_eq!(remote.bodies(), ["원래 본문", "b", "a"]);
}

#[test]
fn publish_of_changes_already_on_the_remote_settles_without_pushing() {
    let remote = Remote::new();
    let a = remote.device();
    let b = remote.device();
    b.set_body(ORIGINAL, "같은 본문");
    b.publish("B").unwrap();
    let tip = remote.tip();
    a.set_body(ORIGINAL, "같은 본문");
    assert!(a.dirty());

    let out = a.publish("A").unwrap();
    assert!(!out.published && out.merged);
    assert_eq!(out.conflicts, 0);
    assert_eq!(remote.tip(), tip);
    assert_eq!(a.main(), tip);
    assert_eq!(a.draft(), None);
    assert!(!a.dirty());
    assert!(a.lib.pending(KEY).unwrap().changes.is_empty());
    assert!(!a.can_undo());
    assert_eq!(a.bundle_bodies(), ["같은 본문"]);
}

#[test]
fn index_failure_after_push_keeps_the_published_refs() {
    let remote = Remote::new();
    let a = remote.device();
    let id = a.add("새 AA");
    // 다른 연결이 색인의 쓰기 잠금을 쥐고 있어 게시 뒤의 색인 동기화가 실패한다.
    let blocker = rusqlite::Connection::open(a.data.path().join("index.sqlite")).unwrap();
    blocker.execute_batch("BEGIN IMMEDIATE").unwrap();
    let failed = a.publish("A");
    blocker.execute_batch("ROLLBACK").unwrap();
    drop(blocker);
    assert!(failed.is_err(), "{failed:?}");

    // 원격에 올라간 커밋을 로컬도 게시된 상태로 본다.
    let tip = remote.tip();
    assert_eq!(remote.bodies(), ["원래 본문", "새 AA"]);
    assert_eq!(a.main(), tip);
    assert_eq!(a.draft(), None);
    assert!(!a.dirty());
    assert!(!a.can_undo());
    assert!(a.lib.pending(KEY).unwrap().changes.is_empty());

    // 서고를 다시 열면 색인이 `main`에 맞춰진다.
    let Device { data, lib } = a;
    drop(lib);
    let lib = remote.open(data.path());
    assert!(lib.items(KEY, BUNDLE).unwrap().iter().any(|i| i.id == id));
    assert_eq!(
        lib.with_index(|i| i.indexed_commit(KEY).unwrap()),
        Some(tip.to_string())
    );
    assert!(!lib.publish(KEY, &creds(), "다시").unwrap().published);
}

/// B가 게시한 뒤 A가 합쳐서 올리는데, `block`이 막아 둔 탓에 올린 뒤의 로컬 단계가 실패한다.
/// 다시 게시해도 원격은 그대로이고 B가 올린 것이 남아야 한다.
fn merged_push_with_failed_adoption(block: impl Fn(&Device) -> Box<dyn FnOnce()>) {
    let remote = Remote::new();
    let a = remote.device();
    let b = remote.device();
    b.add("b");
    b.publish("B").unwrap();
    a.add("a");
    let unblock = block(&a);
    let failed = a.publish("A");
    unblock();
    assert!(failed.is_err(), "{failed:?}");
    let tip = remote.tip();
    assert_eq!(remote.bodies(), ["원래 본문", "b", "a"]);

    let out = a.publish("다시").unwrap();
    assert!(!out.published, "{out:?}");
    assert_eq!(remote.tip(), tip);
    assert_eq!(remote.bodies(), ["원래 본문", "b", "a"]);
    assert!(!a.can_undo());
    // 서고를 다시 열면 남은 초안이 정리되고 색인이 맞춰진다.
    let Device { data, lib } = a;
    drop(lib);
    let a = Device {
        lib: remote.open(data.path()),
        data,
    };
    assert_eq!(a.main(), tip);
    assert_eq!(a.draft(), None);
    assert_eq!(a.bundle_bodies(), ["원래 본문", "b", "a"]);
}

#[test]
fn failed_adoption_after_a_merged_push_does_not_revert_the_other_device() {
    // 초안 ref를 옮기지도 지우지도 못한다.
    merged_push_with_failed_adoption(|a| {
        let lock = repo_path(a.data.path()).join("refs/aalib/draft/main.lock");
        std::fs::write(&lock, "").unwrap();
        Box::new(move || std::fs::remove_file(&lock).unwrap())
    });
}

#[test]
fn failed_draft_removal_after_a_merged_push_does_not_revert_the_other_device() {
    // 초안 ref를 packed-refs에도 두고 packed-refs를 잠근다. 느슨한 ref는 옮길 수 있지만
    // 지우기는 packed-refs를 고쳐 써야 해서 실패한다.
    merged_push_with_failed_adoption(|a| {
        let dir = repo_path(a.data.path());
        let draft = a.draft().unwrap();
        std::fs::write(
            dir.join("packed-refs"),
            format!("# pack-refs with: peeled fully-peeled sorted \n{draft} {DRAFT_REF}\n"),
        )
        .unwrap();
        let lock = dir.join("packed-refs.lock");
        std::fs::write(&lock, "").unwrap();
        Box::new(move || std::fs::remove_file(&lock).unwrap())
    });
}

// ---- 브랜치 게시: 주인이 나인 저장소는 그 저장소에, 남의 저장소는 내 사본에 ----

const THEIRS: &str = "other/aa";
const MINE: &str = "tuna/aa";

fn tuna() -> Credentials {
    Credentials::new("tuna", 7, "t")
}

/// 원격 여럿을 담는 임시 폴더. `<owner>/<name>.git`.
struct Hosts {
    root: tempfile::TempDir,
}

impl Hosts {
    fn new() -> Hosts {
        aa_git::isolate_from_user_config().unwrap();
        Hosts {
            root: tempfile::tempdir().unwrap(),
        }
    }

    fn path(&self, owner: &str, name: &str) -> PathBuf {
        self.root.path().join(owner).join(format!("{name}.git"))
    }

    /// `main`에 묶음 하나(AA 하나)가 있는 원격.
    fn create(&self, owner: &str, name: &str) -> Store {
        let path = self.path(owner, name);
        std::fs::create_dir_all(&path).unwrap();
        let store = Store::init_bare(&path).unwrap();
        store.set_head(MAIN_REF).unwrap();
        store
            .commit_snapshot(
                MAIN_REF,
                &[],
                &original_snapshot(),
                &noreply_signature(owner, 1),
                "처음",
            )
            .unwrap();
        store
    }

    /// `from`의 브랜치를 모두 복사해 든 사본.
    fn fork(&self, from: &str, name: &str, owner: &str) {
        let path = self.path(owner, name);
        std::fs::create_dir_all(&path).unwrap();
        let store = Store::init_bare(&path).unwrap();
        store.set_head(MAIN_REF).unwrap();
        let url = format!("file://{}", self.path(from, name).display());
        store
            .fetch(&url, &["+refs/heads/*:refs/heads/*"], None, None)
            .unwrap();
    }

    fn store(&self, owner: &str, name: &str) -> Store {
        Store::open(&self.path(owner, name)).unwrap()
    }

    fn tip(&self, owner: &str, name: &str, branch: &str) -> Option<Oid> {
        self.store(owner, name)
            .tip(&format!("refs/heads/{branch}"))
            .unwrap()
    }

    /// 원격 브랜치 끝의 묶음 제목, 이름순.
    fn titles(&self, owner: &str, name: &str, branch: &str) -> Vec<String> {
        let store = self.store(owner, name);
        let tip = self.tip(owner, name, branch).unwrap();
        let mut titles: Vec<String> = store
            .read_snapshot(tip)
            .unwrap()
            .bundles
            .into_iter()
            .map(|b| b.meta.title)
            .collect();
        titles.sort();
        titles
    }

    /// 로그인한 `tuna`(번호 7)의 서고를 연다.
    fn open(&self, data: &Path) -> Library {
        let root = self.root.path().to_path_buf();
        Library::open_with(
            data,
            Some(Me {
                login: "tuna".into(),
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

    /// `other/aa`를 등록한 서고. `copy`면 사본 `tuna/aa`를 만들어 적어 둔다.
    fn theirs(&self, copy: bool) -> (tempfile::TempDir, Library) {
        if copy && !self.path("tuna", "aa").exists() {
            self.fork("other", "aa", "tuna");
        }
        let data = tempfile::tempdir().unwrap();
        let lib = self.open(data.path());
        lib.subscribe(THEIRS).unwrap();
        if copy {
            let fork = aa_app::parse_address(MINE).unwrap();
            lib.set_fork(THEIRS, Some(&fork)).unwrap();
        }
        (data, lib)
    }

    /// `tuna/aa`(주인이 나)를 등록한 서고.
    fn mine(&self) -> (tempfile::TempDir, Library) {
        let data = tempfile::tempdir().unwrap();
        let lib = self.open(data.path());
        lib.subscribe(MINE).unwrap();
        (data, lib)
    }
}

fn local(data: &Path, key: &str) -> Store {
    let (owner, name) = key.split_once('/').unwrap();
    Store::open(&data.join(format!("repos/{owner}/{name}.git"))).unwrap()
}

fn new_bundle(lib: &Library, key: &str, title: &str) {
    lib.edit(
        key,
        EditOp::CreateBundle {
            parent: None,
            title: title.into(),
        },
    )
    .unwrap();
}

fn branch_info(lib: &Library, key: &str, name: &str) -> aa_app::BranchInfo {
    lib.branches(key)
        .unwrap()
        .into_iter()
        .find(|b| b.name == name)
        .unwrap()
}

#[test]
fn my_branch_in_someone_elses_repo_goes_to_my_copy() {
    let hosts = Hosts::new();
    hosts.create("other", "aa");
    let (data, lib) = hosts.theirs(true);
    let origin_main = hosts.tip("other", "aa", "main");
    lib.create_branch(THEIRS, "고침", false).unwrap();
    new_bundle(&lib, THEIRS, "고친 묶음");
    assert_eq!(lib.publish_place(THEIRS).unwrap(), aa_app::Place::Fork);

    let out = lib.publish(THEIRS, &tuna(), "고침 게시").unwrap();
    assert!(out.published && !out.merged, "{out:?}");
    assert_eq!(out.place, aa_app::Place::Fork);
    assert_eq!(out.branch, "고침");

    let tip = hosts.tip("tuna", "aa", "고침").expect("사본에 올라갔다");
    assert_eq!(hosts.tip("other", "aa", "고침"), None);
    assert_eq!(hosts.tip("other", "aa", "main"), origin_main);
    let store = hosts.store("tuna", "aa");
    assert_eq!(
        store.author(tip).unwrap().email,
        "7+tuna@users.noreply.github.com"
    );
    assert_eq!(store.message(tip).unwrap(), "고침 게시");
    assert_eq!(hosts.titles("tuna", "aa", "고침"), ["고친 묶음", "묶음"]);

    // 이 컴퓨터의 ref도 올린 커밋을 가리킨다
    let here = local(data.path(), THEIRS);
    for r in [
        "refs/heads/고침",
        "refs/remotes/fork/고침",
        "refs/aalib/pushed/고침",
    ] {
        assert_eq!(here.tip(r).unwrap(), Some(tip), "{r}");
    }
    assert_eq!(here.tip("refs/aalib/draft/고침").unwrap(), None);
    let b = branch_info(&lib, THEIRS, "고침");
    assert!(
        b.published && b.mine && b.editable && b.pending == 0,
        "{b:?}"
    );
    assert_eq!(
        lib.with_index(|i| i.indexed_commit(THEIRS).unwrap()),
        Some(tip.to_string())
    );
}

#[test]
fn publishing_to_copy_without_a_copy_asks_for_one() {
    let hosts = Hosts::new();
    hosts.create("other", "aa");
    let (data, lib) = hosts.theirs(false);
    lib.create_branch(THEIRS, "고침", false).unwrap();
    new_bundle(&lib, THEIRS, "고친 묶음");
    let draft = local(data.path(), THEIRS)
        .tip("refs/aalib/draft/고침")
        .unwrap();
    assert!(draft.is_some());
    assert_eq!(lib.publish_place(THEIRS).unwrap(), aa_app::Place::Fork);
    assert_eq!(
        lib.publish(THEIRS, &tuna(), "고침 게시"),
        Err(AppError::CopyNeeded)
    );
    assert_eq!(hosts.tip("other", "aa", "고침"), None);
    assert!(!hosts.path("tuna", "aa").exists());
    assert_eq!(
        local(data.path(), THEIRS)
            .tip("refs/aalib/draft/고침")
            .unwrap(),
        draft
    );
}

#[test]
fn my_branch_in_my_repo_goes_to_the_repo() {
    let hosts = Hosts::new();
    hosts.create("tuna", "aa");
    let (data, lib) = hosts.mine();
    let main = hosts.tip("tuna", "aa", "main");
    lib.create_branch(MINE, "주제", false).unwrap();
    new_bundle(&lib, MINE, "주제 묶음");
    assert_eq!(lib.publish_place(MINE).unwrap(), aa_app::Place::Origin);
    let out = lib.publish(MINE, &tuna(), "주제 게시").unwrap();
    assert!(out.published, "{out:?}");
    assert_eq!(out.place, aa_app::Place::Origin);
    assert_eq!(out.branch, "주제");
    let here = local(data.path(), MINE);
    let tip = hosts
        .tip("tuna", "aa", "주제")
        .expect("그 저장소에 올라갔다");
    assert_eq!(here.tip("refs/heads/주제").unwrap(), Some(tip));
    assert_eq!(here.tip("refs/remotes/origin/주제").unwrap(), Some(tip));
    assert_eq!(hosts.tip("tuna", "aa", "main"), main);
    assert_eq!(hosts.titles("tuna", "aa", "주제"), ["묶음", "주제 묶음"]);
}

#[test]
fn first_publish_of_clean_branch_pushes_its_base() {
    let hosts = Hosts::new();
    hosts.create("tuna", "aa");
    let (data, lib) = hosts.mine();
    lib.create_branch(MINE, "주제", false).unwrap();
    let out = lib.publish(MINE, &tuna(), "주제 게시").unwrap();
    assert!(out.published && !out.merged, "{out:?}");
    let main = local(data.path(), MINE).tip(MAIN_REF).unwrap();
    assert_eq!(hosts.tip("tuna", "aa", "주제"), main);
    assert!(branch_info(&lib, MINE, "주제").published);
    // 다시 게시하면 올릴 것이 없다
    assert!(!lib.publish(MINE, &tuna(), "다시").unwrap().published);
}

#[test]
fn foreign_branch_and_foreign_default_cannot_be_published() {
    let hosts = Hosts::new();
    let store = hosts.create("other", "aa");
    let tip = store.tip(MAIN_REF).unwrap().unwrap();
    let mut snap = store.read_snapshot(tip).unwrap();
    snap.manifest.title = "v2".into();
    store
        .commit_snapshot(
            "refs/heads/v2",
            &[tip],
            &snap,
            &noreply_signature("other", 1),
            "v2",
        )
        .unwrap();
    let (_data, lib) = hosts.theirs(true);
    let read_only = Err(AppError::ReadOnly { key: THEIRS.into() });
    for can_push in [None, Some(true)] {
        lib.set_can_push(THEIRS, can_push).unwrap();
        for branch in ["main", "v2"] {
            lib.switch_branch(THEIRS, branch).unwrap();
            assert_eq!(
                lib.publish(THEIRS, &tuna(), "게시").map(|_| ()),
                read_only,
                "{branch}"
            );
            assert_eq!(
                lib.publish_preview(THEIRS).map(|_| ()),
                read_only,
                "{branch}"
            );
        }
    }
    assert_eq!(
        hosts.tip("tuna", "aa", "v2"),
        hosts.tip("other", "aa", "v2")
    );
    assert_eq!(hosts.tip("tuna", "aa", "main"), Some(tip));
}

#[test]
fn republish_merges_with_other_computer() {
    let hosts = Hosts::new();
    hosts.create("other", "aa");
    let (_a_data, a) = hosts.theirs(true);
    a.create_branch(THEIRS, "고침", false).unwrap();
    new_bundle(&a, THEIRS, "A");
    a.publish(THEIRS, &tuna(), "A").unwrap();

    // 다른 컴퓨터가 알아보고 고쳐서 올린다
    let (_b_data, b) = hosts.theirs(true);
    b.refresh(THEIRS).unwrap();
    b.switch_branch(THEIRS, "고침").unwrap();
    new_bundle(&b, THEIRS, "B");
    let out = b.publish(THEIRS, &tuna(), "B").unwrap();
    assert!(out.published && !out.merged, "{out:?}");
    let b_tip = hosts.tip("tuna", "aa", "고침").unwrap();

    // 사본의 "고침"이 앞서 있다
    new_bundle(&a, THEIRS, "A2");
    let preview = a.publish_preview(THEIRS).unwrap();
    assert!(preview.incoming.is_some());
    let out = a.publish(THEIRS, &tuna(), "A2").unwrap();
    assert!(out.published && out.merged, "{out:?}");
    assert_eq!(out.conflicts, 0);
    let tip = hosts.tip("tuna", "aa", "고침").unwrap();
    assert_eq!(hosts.store("tuna", "aa").parents(tip).unwrap(), [b_tip]);
    assert_eq!(hosts.titles("tuna", "aa", "고침"), ["A", "A2", "B", "묶음"]);
}

#[test]
fn gone_branch_is_published_again() {
    let hosts = Hosts::new();
    hosts.create("other", "aa");
    let (data, lib) = hosts.theirs(true);
    lib.create_branch(THEIRS, "고침", false).unwrap();
    new_bundle(&lib, THEIRS, "처음 것");
    lib.publish(THEIRS, &tuna(), "처음").unwrap();
    hosts
        .store("tuna", "aa")
        .delete_ref("refs/heads/고침")
        .unwrap();
    lib.refresh(THEIRS).unwrap();
    let b = branch_info(&lib, THEIRS, "고침");
    assert!(b.gone && !b.published, "{b:?}");

    new_bundle(&lib, THEIRS, "다음 것");
    let out = lib.publish(THEIRS, &tuna(), "다시").unwrap();
    assert!(out.published && !out.merged, "{out:?}");
    let tip = hosts.tip("tuna", "aa", "고침").expect("다시 올라갔다");
    assert_eq!(
        hosts.titles("tuna", "aa", "고침"),
        ["다음 것", "묶음", "처음 것"]
    );
    assert_eq!(
        local(data.path(), THEIRS).tip("refs/heads/고침").unwrap(),
        Some(tip)
    );
    let b = branch_info(&lib, THEIRS, "고침");
    assert!(!b.gone && b.published, "{b:?}");
}

#[test]
fn wrong_account_is_refused() {
    let hosts = Hosts::new();
    hosts.create("tuna", "aa");
    let (data, lib) = hosts.mine();
    lib.create_branch(MINE, "주제", false).unwrap();
    new_bundle(&lib, MINE, "주제 묶음");
    assert_eq!(
        lib.publish(MINE, &Credentials::new("other", 9, "t"), "게시"),
        Err(AppError::WrongAccount {
            owner: "tuna".into()
        })
    );
    assert_eq!(hosts.tip("tuna", "aa", "주제"), None);
    assert!(
        local(data.path(), MINE)
            .tip("refs/aalib/draft/주제")
            .unwrap()
            .is_some()
    );

    // 사본의 주인이 아닌 계정으로 사본에 올리려 해도 거절한다
    hosts.create("other", "aa");
    let (_data, lib) = hosts.theirs(true);
    lib.create_branch(THEIRS, "고침", false).unwrap();
    new_bundle(&lib, THEIRS, "고친 묶음");
    assert_eq!(
        lib.publish(THEIRS, &Credentials::new("someone", 9, "t"), "게시"),
        Err(AppError::WrongAccount {
            owner: "tuna".into()
        })
    );
    assert_eq!(hosts.tip("tuna", "aa", "고침"), None);
}

#[test]
fn branch_with_korean_and_slash_publishes() {
    let hosts = Hosts::new();
    hosts.create("tuna", "aa");
    let (data, lib) = hosts.mine();
    lib.create_branch(MINE, "주제/하나", false).unwrap();
    new_bundle(&lib, MINE, "하나");
    let out = lib.publish(MINE, &tuna(), "게시").unwrap();
    assert!(out.published);
    assert_eq!(out.branch, "주제/하나");
    let tip = hosts.tip("tuna", "aa", "주제/하나").expect("올라갔다");
    assert_eq!(
        local(data.path(), MINE)
            .tip("refs/remotes/origin/주제/하나")
            .unwrap(),
        Some(tip)
    );
}

#[test]
fn failed_push_changes_nothing_locally() {
    let hosts = Hosts::new();
    hosts.create("other", "aa");
    let (data, lib) = hosts.theirs(true);
    lib.create_branch(THEIRS, "고침", false).unwrap();
    new_bundle(&lib, THEIRS, "고친 묶음");
    let here = local(data.path(), THEIRS);
    let refs = |s: &Store| {
        [
            "refs/heads/고침",
            "refs/aalib/draft/고침",
            "refs/remotes/fork/고침",
            "refs/aalib/pushed/고침",
        ]
        .map(|r| s.tip(r).unwrap())
    };
    let before = refs(&here);
    let aside = hosts.root.path().join("aside.git");
    std::fs::rename(hosts.path("tuna", "aa"), &aside).unwrap();
    assert!(lib.publish(THEIRS, &tuna(), "게시").is_err());
    assert_eq!(refs(&here), before);
    assert!(lib.pending(THEIRS).unwrap().can_undo);

    std::fs::rename(&aside, hosts.path("tuna", "aa")).unwrap();
    assert!(lib.publish(THEIRS, &tuna(), "게시").unwrap().published);
}

#[test]
fn brought_default_becomes_the_second_parent() {
    let hosts = Hosts::new();
    let origin = hosts.create("tuna", "aa");
    let (data, lib) = hosts.mine();
    lib.create_branch(MINE, "주제", false).unwrap();
    let base = local(data.path(), MINE)
        .tip("refs/heads/주제")
        .unwrap()
        .unwrap();
    // 기본 브랜치가 앞서 가고, "가져오기"가 그 끝을 가져왔다고 적는다(초안은 없다)
    let main = origin.tip(MAIN_REF).unwrap().unwrap();
    let mut snap = origin.read_snapshot(main).unwrap();
    snap.manifest.title = "새 제목".into();
    let ahead = origin
        .commit_snapshot(
            MAIN_REF,
            &[main],
            &snap,
            &noreply_signature("tuna", 7),
            "앞",
        )
        .unwrap();
    lib.refresh(MINE).unwrap();
    let here = local(data.path(), MINE);
    assert_eq!(here.tip(MAIN_REF).unwrap(), Some(ahead));
    here.force_ref("refs/aalib/brought/주제", ahead).unwrap();
    // 고친 것은 없지만 미리보기도 올라갈 것이 있다고 알린다
    let preview = lib.publish_preview(MINE).unwrap();
    assert!(preview.publishes, "{preview:?}");

    let out = lib.publish(MINE, &tuna(), "가져온 것 게시").unwrap();
    assert!(out.published, "{out:?}");
    let tip = hosts.tip("tuna", "aa", "주제").unwrap();
    let remote = hosts.store("tuna", "aa");
    assert_eq!(remote.parents(tip).unwrap(), [base, ahead]);
    assert_eq!(remote.author(tip).unwrap(), noreply_signature("tuna", 7));
    assert_eq!(here.tip("refs/aalib/brought/주제").unwrap(), None);
    assert_eq!(here.tip("refs/heads/주제").unwrap(), Some(tip));
    assert_eq!(branch_info(&lib, MINE, "주제").behind, 0);
}

#[test]
fn save_point_with_brought_default_has_two_parents() {
    let hosts = Hosts::new();
    let data = tempfile::tempdir().unwrap();
    let lib = hosts.open(data.path());
    let key = lib.create_local("내 AA").unwrap().key;
    lib.create_branch(&key, "주제", false).unwrap();
    lib.switch_branch(&key, "main").unwrap();
    new_bundle(&lib, &key, "기본 쪽");
    assert!(lib.save_point(&key, "기본").unwrap());
    lib.switch_branch(&key, "주제").unwrap();
    let here = local(data.path(), &key);
    let main = here.tip(MAIN_REF).unwrap().unwrap();
    let base = here.tip("refs/heads/주제").unwrap().unwrap();
    here.force_ref("refs/aalib/brought/주제", main).unwrap();

    // 초안이 없어도 두 부모의 저장 지점을 만든다
    assert!(lib.save_point(&key, "가져옴").unwrap());
    let point = here.tip("refs/heads/주제").unwrap().unwrap();
    assert_eq!(here.parents(point).unwrap(), [base, main]);
    assert_eq!(here.tip("refs/aalib/brought/주제").unwrap(), None);
    // 그 뒤로는 평소처럼 바뀐 것이 없으면 만들지 않는다
    assert!(!lib.save_point(&key, "또").unwrap());
}

#[test]
fn rewritten_branch_on_the_remote_is_refused() {
    let hosts = Hosts::new();
    hosts.create("tuna", "aa");
    let (data, lib) = hosts.mine();
    lib.create_branch(MINE, "주제", false).unwrap();
    new_bundle(&lib, MINE, "하나");
    lib.publish(MINE, &tuna(), "하나").unwrap();
    // 원격의 "주제"를 뿌리가 다른 커밋으로 바꾼다
    let remote = hosts.store("tuna", "aa");
    let other = remote
        .commit_snapshot(
            "refs/heads/다른뿌리",
            &[],
            &original_snapshot(),
            &noreply_signature("tuna", 7),
            "다른 뿌리",
        )
        .unwrap();
    remote.force_ref("refs/heads/주제", other).unwrap();
    new_bundle(&lib, MINE, "둘");
    let here = local(data.path(), MINE);
    let refs = |s: &Store| ["refs/heads/주제", "refs/aalib/draft/주제"].map(|r| s.tip(r).unwrap());
    let before = refs(&here);

    // 아직 모를 때는 받아 보고 알아챈다
    assert_eq!(
        lib.publish(MINE, &tuna(), "둘"),
        Err(AppError::RemoteReplaced)
    );
    assert_eq!(refs(&here), before);
    // 새로고침으로 알게 된 뒤에도 같다
    lib.refresh(MINE).unwrap();
    assert_eq!(
        lib.publish(MINE, &tuna(), "둘"),
        Err(AppError::RemoteReplaced)
    );
    assert_eq!(
        lib.publish_preview(MINE).map(|_| ()),
        Err(AppError::RemoteReplaced)
    );
    assert_eq!(refs(&here), before);
    assert_eq!(hosts.tip("tuna", "aa", "주제"), Some(other));
}

// 디렉터리 권한으로 올리기 거절을 흉내 내므로 유닉스에서만 돌린다.
#[cfg(unix)]
#[test]
fn push_refused_after_the_commit_is_made_changes_nothing_locally() {
    let hosts = Hosts::new();
    let origin = hosts.create("other", "aa");
    let (data, lib) = hosts.theirs(true);
    lib.create_branch(THEIRS, "고침", false).unwrap();
    new_bundle(&lib, THEIRS, "고친 묶음");
    // 기본 브랜치가 앞서 가고 가져왔다고 적는다
    let main = origin.tip(MAIN_REF).unwrap().unwrap();
    let mut snap = origin.read_snapshot(main).unwrap();
    snap.manifest.title = "새 제목".into();
    let ahead = origin
        .commit_snapshot(
            MAIN_REF,
            &[main],
            &snap,
            &noreply_signature("other", 1),
            "앞",
        )
        .unwrap();
    lib.refresh(THEIRS).unwrap();
    let here = local(data.path(), THEIRS);
    here.force_ref("refs/aalib/brought/고침", ahead).unwrap();
    let refs = |s: &Store| {
        [
            "refs/heads/고침",
            "refs/aalib/draft/고침",
            "refs/aalib/brought/고침",
            "refs/remotes/fork/고침",
            "refs/aalib/pushed/고침",
        ]
        .map(|r| s.tip(r).unwrap())
    };
    let before = refs(&here);

    // 받기는 되지만 사본의 ref를 만들 수 없어 올리기만 실패한다
    let heads = hosts.path("tuna", "aa").join("refs/heads");
    let mode = |m: u32| {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&heads, std::fs::Permissions::from_mode(m)).unwrap();
    };
    mode(0o555);
    let failed = lib.publish(THEIRS, &tuna(), "게시");
    mode(0o755);
    assert!(
        matches!(failed, Err(AppError::PushDeclined { .. })),
        "{failed:?}"
    );
    assert_eq!(refs(&here), before);
    assert!(lib.pending(THEIRS).unwrap().can_undo);
    assert_eq!(hosts.tip("tuna", "aa", "고침"), None);

    let out = lib.publish(THEIRS, &tuna(), "게시").unwrap();
    assert!(out.published);
    let tip = hosts.tip("tuna", "aa", "고침").unwrap();
    assert_eq!(hosts.store("tuna", "aa").parents(tip).unwrap()[1], ahead);
}

#[test]
fn brought_already_contained_adds_no_parent() {
    let hosts = Hosts::new();
    hosts.create("tuna", "aa");
    let (data, lib) = hosts.mine();
    lib.create_branch(MINE, "주제", false).unwrap();
    let here = local(data.path(), MINE);
    let base = here.tip("refs/heads/주제").unwrap().unwrap();
    // 가져온 것이 이미 바탕에 들어 있다(바탕 그 자체)
    here.force_ref("refs/aalib/brought/주제", base).unwrap();
    // 처음 게시는 바탕을 그대로 올린다
    assert!(lib.publish_preview(MINE).unwrap().publishes);
    assert!(lib.publish(MINE, &tuna(), "게시").unwrap().published);
    assert_eq!(hosts.tip("tuna", "aa", "주제"), Some(base));
    assert_eq!(here.tip("refs/aalib/brought/주제").unwrap(), None);
    // 원격에 있는 브랜치에 이미 들어 있는 것만 있으면 미리보기도 게시도 올릴 것이 없다
    here.force_ref("refs/aalib/brought/주제", base).unwrap();
    let preview = lib.publish_preview(MINE).unwrap();
    assert!(!preview.publishes, "{preview:?}");
    assert!(!lib.publish(MINE, &tuna(), "또").unwrap().published);
    assert_eq!(hosts.tip("tuna", "aa", "주제"), Some(base));
}
