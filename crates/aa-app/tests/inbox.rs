//! 받은 제안: 목록, 검토, 수락. 원격은 file:// bare 저장소이고, 제안은 원격에 `refs/pull/<n>/head`를
//! 직접 만들어 흉내 낸다.

use aa_app::{
    AppError, ChangeView, Choice, ChoiceKey, Credentials, EditOp, Incoming, Library, Located, Me,
    RepoInfo,
};
use aa_format::*;
use aa_git::{Oid, Store, noreply_signature};
use std::path::{Path, PathBuf};

const KEY: &str = "tuna/aa";
const OTHER: &str = "other/aa";
const MAIN_REF: &str = "refs/heads/main";
/// 묶음 "가".
const BUNDLE: &str = "bundle0001";
const ORIGINAL: &str = "orig00aa01";
/// 제안이 더하는 묶음 "새것".
const NEW_BUNDLE: &str = "newbund001";
const PR: u64 = 7;

fn tuna() -> Credentials {
    Credentials::new("tuna", 7, "t")
}

fn bundle(id: &str, title: &str, entries: Vec<Entry>) -> Bundle {
    Bundle {
        meta: BundleMeta {
            format: FORMAT,
            id: id.into(),
            title: title.into(),
            parent: None,
            tags: Vec::new(),
            source: None,
            extra: Extra::new(),
        },
        entries,
    }
}

fn aa(id: &str, body: &str) -> Entry {
    Entry::Aa(Aa {
        id: id.into(),
        title: None,
        tags: Vec::new(),
        body: body.into(),
        extra: Extra::new(),
    })
}

/// 묶음 "가"에 AA 하나("옛 본문").
fn original_snapshot() -> Snapshot {
    Snapshot {
        manifest: Manifest::new("서고"),
        folders: Vec::new(),
        bundles: vec![bundle(BUNDLE, "가", vec![aa(ORIGINAL, "옛 본문")])],
    }
}

/// 묶음 "가"의 AA 본문을 바꾼다.
fn set_body(snap: &mut Snapshot, body: &str) {
    let b = snap
        .bundles
        .iter_mut()
        .find(|b| b.meta.id == BUNDLE)
        .unwrap();
    match &mut b.entries[0] {
        Entry::Aa(a) => a.body = body.into(),
        _ => unreachable!(),
    }
}

/// 빈 묶음 "새것"을 더한다.
fn add_new_bundle(snap: &mut Snapshot) {
    snap.bundles.push(bundle(NEW_BUNDLE, "새것", Vec::new()));
}

/// 원격 여럿을 담는 임시 폴더. `<owner>/<name>.git`.
struct Hosts {
    root: tempfile::TempDir,
}

impl Hosts {
    /// `tuna/aa`와 `other/aa`. 둘 다 main에 `original_snapshot`.
    fn new() -> Hosts {
        Hosts::with(original_snapshot())
    }

    fn with(snap: Snapshot) -> Hosts {
        aa_git::isolate_from_user_config().unwrap();
        let hosts = Hosts {
            root: tempfile::tempdir().unwrap(),
        };
        for owner in ["tuna", "other"] {
            hosts
                .init(owner)
                .commit_snapshot(MAIN_REF, &[], &snap, &noreply_signature(owner, 1), "처음")
                .unwrap();
        }
        hosts
    }

    fn path(&self, owner: &str) -> PathBuf {
        self.root.path().join(owner).join("aa.git")
    }

    fn init(&self, owner: &str) -> Store {
        let path = self.path(owner);
        std::fs::create_dir_all(&path).unwrap();
        let store = Store::init_bare(&path).unwrap();
        store.set_head(MAIN_REF).unwrap();
        store
    }

    fn store(&self, owner: &str) -> Store {
        Store::open(&self.path(owner)).unwrap()
    }

    fn main_tip(&self, owner: &str) -> Oid {
        self.store(owner).tip(MAIN_REF).unwrap().unwrap()
    }

    /// 원격의 main을 `change`로 고친 커밋을 놓는다.
    fn change_main(&self, owner: &str, change: impl FnOnce(&mut Snapshot)) -> Oid {
        let store = self.store(owner);
        let tip = self.main_tip(owner);
        let mut snap = store.read_snapshot(tip).unwrap();
        change(&mut snap);
        store
            .commit_snapshot(MAIN_REF, &[tip], &snap, &noreply_signature(owner, 1), "더")
            .unwrap()
    }

    /// 원격의 main 위에 `change`를 더한 커밋을 제안 `number`로 놓는다(있던 것은 바꾼다).
    fn propose(&self, owner: &str, number: u64, change: impl FnOnce(&mut Snapshot)) -> Oid {
        let parent = self.main_tip(owner);
        self.propose_on(owner, number, parent, change)
    }

    fn propose_on(
        &self,
        owner: &str,
        number: u64,
        parent: Oid,
        change: impl FnOnce(&mut Snapshot),
    ) -> Oid {
        let store = self.store(owner);
        let mut snap = store.read_snapshot(parent).unwrap();
        change(&mut snap);
        let pull = format!("refs/pull/{number}/head");
        store.delete_ref(&pull).unwrap();
        store
            .commit_snapshot(
                &pull,
                &[parent],
                &snap,
                &noreply_signature("kim", 9),
                "제안",
            )
            .unwrap()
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

    /// 주인이 나인 `tuna/aa`를 등록한 서고.
    fn mine(&self) -> (tempfile::TempDir, Library) {
        let data = tempfile::tempdir().unwrap();
        let lib = self.open(data.path());
        lib.subscribe(KEY).unwrap();
        (data, lib)
    }
}

/// 이 컴퓨터의 `tuna/aa` 저장소.
fn local(data: &Path) -> Store {
    Store::open(&data.join("repos/tuna/aa.git")).unwrap()
}

fn incoming(number: u64, head: &str) -> Incoming {
    Incoming {
        number,
        title: format!("제안 {number}"),
        author: "kim".into(),
        created_at: 100,
        body: String::new(),
        head_sha: head.into(),
        url: format!("https://github.com/tuna/aa/pull/{number}"),
        mine: false,
        unreadable: false,
    }
}

fn repo(lib: &Library) -> RepoInfo {
    lib.repos()
        .unwrap()
        .into_iter()
        .find(|r| r.key == KEY)
        .unwrap()
}

/// 지금 브랜치의 최상위 묶음 제목.
fn titles(lib: &Library) -> Vec<String> {
    lib.children(KEY, None)
        .unwrap()
        .bundles
        .into_iter()
        .map(|b| b.title)
        .collect()
}

/// 원격 main의 묶음 제목.
fn remote_titles(hosts: &Hosts) -> Vec<String> {
    let store = hosts.store("tuna");
    let snap = store.read_snapshot(hosts.main_tip("tuna")).unwrap();
    snap.bundles.into_iter().map(|b| b.meta.title).collect()
}

fn body(at: &Option<Located>) -> String {
    match &at.as_ref().expect("항목이 있어야 한다").entry {
        aa_app::EntryView::Aa { body, .. } => body.clone(),
        other => panic!("AA가 아니다: {other:?}"),
    }
}

fn body_key() -> ChoiceKey {
    ChoiceKey {
        target: "item".into(),
        id: Some(ORIGINAL.into()),
        field: "body".into(),
        extra: None,
    }
}

fn edit_new_bundle(lib: &Library, title: &str) {
    lib.edit(
        KEY,
        EditOp::CreateBundle {
            parent: None,
            title: title.into(),
        },
    )
    .unwrap();
}

#[test]
fn inbox_is_kept_and_counted() {
    let hosts = Hosts::new();
    let (data, lib) = hosts.mine();
    assert_eq!(repo(&lib).inbox, 0);
    lib.set_inbox(KEY, vec![incoming(1, "aaa"), incoming(2, "bbb")])
        .unwrap();
    assert_eq!(repo(&lib).inbox, 2);
    // 앱에서 검토할 수 없다는 표시는 같은 끝인 동안 목록을 다시 받아도 남는다
    lib.mark_unreadable(KEY, 2).unwrap();
    lib.set_inbox(KEY, vec![incoming(1, "aaa"), incoming(2, "bbb")])
        .unwrap();
    drop(lib);
    let lib = hosts.open(data.path());
    let items = lib.inbox(KEY);
    assert_eq!(items.len(), 2);
    assert_eq!(repo(&lib).inbox, 2);
    assert!(!items[0].unreadable);
    assert!(items[1].unreadable);
    // 끝이 바뀌면 다시 볼 수 있을지 모른다
    lib.set_inbox(KEY, vec![incoming(1, "aaa"), incoming(2, "ccc")])
        .unwrap();
    assert!(!lib.inbox(KEY)[1].unreadable);
    // 목록에서 빼기
    lib.drop_incoming(KEY, 1).unwrap();
    assert_eq!(lib.inbox(KEY).len(), 1);
    assert_eq!(repo(&lib).inbox, 1);
    // 모르는 저장소
    assert_eq!(
        lib.set_inbox("nobody/aa", vec![incoming(1, "aaa")]),
        Err(AppError::UnknownRepo {
            key: "nobody/aa".into()
        })
    );
    assert!(lib.inbox("nobody/aa").is_empty());
    // 해제하면 목록도 지운다
    lib.unsubscribe(KEY).unwrap();
    assert!(lib.inbox(KEY).is_empty());
    drop(lib);
    assert!(hosts.open(data.path()).inbox(KEY).is_empty());
}

#[test]
fn new_inbox_list_drops_fetched_content_of_proposals_that_left() {
    let hosts = Hosts::new();
    let (data, lib) = hosts.mine();
    let first = hosts
        .propose("tuna", 1, |s| set_body(s, "하나"))
        .to_string();
    let second = hosts.propose("tuna", 2, add_new_bundle).to_string();
    lib.set_inbox(KEY, vec![incoming(1, &first), incoming(2, &second)])
        .unwrap();
    lib.fetch_incoming(KEY, 1, &first, None).unwrap();
    lib.fetch_incoming(KEY, 2, &second, None).unwrap();

    // 제안 1이 처리되어 목록에서 빠졌다.
    lib.set_inbox(KEY, vec![incoming(2, &second)]).unwrap();

    let store = local(data.path());
    assert_eq!(store.tip("refs/aalib/pull/1").unwrap(), None);
    assert!(store.tip("refs/aalib/pull/2").unwrap().is_some());
}

#[test]
fn unsubscribe_succeeds_when_the_inbox_cannot_be_cleared() {
    let hosts = Hosts::new();
    let (data, lib) = hosts.mine();
    lib.set_inbox(KEY, vec![incoming(1, "aaa")]).unwrap();
    // 목록 파일을 쓸 수 없게 한다(같은 이름의 폴더로 바꾼다)
    let file = data.path().join("inbox.json");
    std::fs::remove_file(&file).unwrap();
    std::fs::create_dir(&file).unwrap();
    assert_eq!(lib.unsubscribe(KEY), Ok(()));
    assert!(lib.entries().is_empty());
    assert!(!data.path().join("repos/tuna/aa.git").exists());
}

#[test]
fn inbox_needs_push_permission() {
    let hosts = Hosts::new();
    let data = tempfile::tempdir().unwrap();
    let lib = hosts.open(data.path());
    lib.subscribe(OTHER).unwrap();
    let head = hosts.propose("other", PR, add_new_bundle).to_string();
    assert_eq!(
        lib.fetch_incoming(OTHER, PR, &head, None),
        Err(AppError::NoPermission)
    );
    assert_eq!(
        lib.review(OTHER, PR, &[]).map(|r| r.total),
        Err(AppError::NoPermission)
    );
    assert_eq!(
        lib.accept(OTHER, PR, &head, &[], &[], &tuna(), "수락")
            .map(|o| o.conflicts),
        Err(AppError::NoPermission)
    );
    // 쓸 권한이 확인되면 볼 수 있다
    lib.set_can_push(OTHER, Some(true)).unwrap();
    lib.fetch_incoming(OTHER, PR, &head, None).unwrap();
    assert_eq!(lib.review(OTHER, PR, &[]).unwrap().total, 1);
}

#[test]
fn review_shows_before_and_after() {
    let hosts = Hosts::new();
    let (_data, lib) = hosts.mine();
    let head = hosts.propose("tuna", PR, |s| {
        set_body(s, "새 본문");
        add_new_bundle(s);
    });
    lib.fetch_incoming(KEY, PR, &head.to_string(), None)
        .unwrap();
    let review = lib.review(KEY, PR, &[]).unwrap();
    assert_eq!(review.number, PR);
    assert_eq!(review.head, head.to_string());
    assert_eq!(review.base, hosts.main_tip("tuna").to_string());
    assert_eq!(review.total, 2, "{review:?}");
    assert_eq!(review.summary.aa_modified, 1);
    assert_eq!(review.summary.bundles_added, 1);
    let groups: Vec<(&str, &str, usize)> = review
        .groups
        .iter()
        .map(|g| (g.id.as_str(), g.title.as_str(), g.count))
        .collect();
    assert_eq!(groups, [(BUNDLE, "가", 1), (NEW_BUNDLE, "새것", 1)]);
    assert!(review.groups.iter().all(|g| g.path.is_empty()));
    assert!(review.conflicts.is_empty());
    let at = lib.review_item(KEY, PR, &[], BUNDLE, ORIGINAL).unwrap();
    assert_eq!(body(&at.before), "옛 본문");
    assert_eq!(body(&at.after), "새 본문");
    assert_eq!(at.after.unwrap().bundle_title, "가");
    // 한 무리의 변경만
    assert_eq!(
        lib.review_changes(KEY, PR, &[], NEW_BUNDLE).unwrap(),
        [ChangeView::BundleAdded {
            id: NEW_BUNDLE.into(),
            title: "새것".into()
        }]
    );
    assert_eq!(lib.review_changes(KEY, PR, &[], BUNDLE).unwrap().len(), 1);
    assert!(lib.review_changes(KEY, PR, &[], "").unwrap().is_empty());
    // 바뀌지 않은 항목
    assert!(matches!(
        lib.review_item(KEY, PR, &[], BUNDLE, "nothing001"),
        Err(AppError::UnknownEntry { .. })
    ));
}

#[test]
fn review_without_fetching_is_refused() {
    let hosts = Hosts::new();
    let (_data, lib) = hosts.mine();
    hosts.propose("tuna", PR, add_new_bundle);
    assert!(matches!(
        lib.review(KEY, PR, &[]),
        Err(AppError::Internal { .. })
    ));
}

#[test]
fn review_ignores_my_unpublished_changes() {
    let hosts = Hosts::new();
    let (_data, lib) = hosts.mine();
    let head = hosts.propose("tuna", PR, add_new_bundle);
    lib.fetch_incoming(KEY, PR, &head.to_string(), None)
        .unwrap();
    let before = lib.review(KEY, PR, &[]).unwrap();
    edit_new_bundle(&lib, "비밀");
    assert!(repo(&lib).dirty);
    let after = lib.review(KEY, PR, &[]).unwrap();
    assert_eq!(after.total, before.total);
    assert_eq!(after.total, 1);
    assert_eq!(after.groups, before.groups);
}

#[test]
fn conflicts_come_with_options_and_choices_change_the_result() {
    let hosts = Hosts::new();
    let (_data, lib) = hosts.mine();
    let head = hosts.propose("tuna", PR, |s| set_body(s, "제안의 본문"));
    hosts.change_main("tuna", |s| set_body(s, "기본 브랜치의 본문"));
    lib.fetch_incoming(KEY, PR, &head.to_string(), None)
        .unwrap();
    let review = lib.review(KEY, PR, &[]).unwrap();
    assert_eq!(review.conflicts.len(), 1, "{review:?}");
    let c = &review.conflicts[0];
    assert_eq!(c.key, body_key());
    assert_eq!(c.options, ["keep_both", "published", "other"]);
    assert_eq!(c.resolution, "keep_both");
    assert_eq!(c.label.as_deref(), Some("제안의 본문"));

    let choices = [Choice {
        key: body_key(),
        resolution: "other".into(),
    }];
    let review = lib.review(KEY, PR, &choices).unwrap();
    assert_eq!(review.conflicts[0].resolution, "other");
    let at = lib
        .review_item(KEY, PR, &choices, BUNDLE, ORIGINAL)
        .unwrap();
    assert_eq!(body(&at.before), "기본 브랜치의 본문");
    assert_eq!(body(&at.after), "제안의 본문");
    // 기본값(둘 다 남김)이면 기본 브랜치의 것이 그 자리에 남는다
    let at = lib.review_item(KEY, PR, &[], BUNDLE, ORIGINAL).unwrap();
    assert_eq!(body(&at.after), "기본 브랜치의 본문");
}

#[test]
fn choice_json_is_flat() {
    let choice: Choice = serde_json::from_value(serde_json::json!({
        "target": "item",
        "id": ORIGINAL,
        "field": "body",
        "extra": null,
        "resolution": "other",
    }))
    .unwrap();
    assert_eq!(choice.key, body_key());
    assert_eq!(choice.resolution, "other");
}

#[test]
fn bad_choice_is_rejected() {
    let hosts = Hosts::new();
    let (_data, lib) = hosts.mine();
    let head = hosts.propose("tuna", PR, |s| set_body(s, "제안의 본문"));
    hosts.change_main("tuna", |s| set_body(s, "기본 브랜치의 본문"));
    lib.fetch_incoming(KEY, PR, &head.to_string(), None)
        .unwrap();
    let internal = |choice: Choice| {
        let result = lib.review(KEY, PR, &[choice]);
        assert!(
            matches!(result, Err(AppError::Internal { .. })),
            "{result:?}"
        );
    };
    // 본문에는 지우기가 없다
    internal(Choice {
        key: body_key(),
        resolution: "delete".into(),
    });
    internal(Choice {
        key: body_key(),
        resolution: "모름".into(),
    });
    internal(Choice {
        key: ChoiceKey {
            target: "모름".into(),
            ..body_key()
        },
        resolution: "other".into(),
    });
    internal(Choice {
        key: ChoiceKey {
            field: "모름".into(),
            ..body_key()
        },
        resolution: "other".into(),
    });
    // 이름 없는 extra
    internal(Choice {
        key: ChoiceKey {
            field: "extra".into(),
            ..body_key()
        },
        resolution: "other".into(),
    });
    // ID 없는 항목
    internal(Choice {
        key: ChoiceKey {
            id: None,
            ..body_key()
        },
        resolution: "other".into(),
    });
}

#[test]
fn accept_pushes_a_two_parent_commit_and_updates_views() {
    let hosts = Hosts::new();
    let (data, lib) = hosts.mine();
    let head = hosts.propose("tuna", PR, add_new_bundle);
    let head_s = head.to_string();
    lib.set_inbox(KEY, vec![incoming(PR, &head_s), incoming(8, "bbb")])
        .unwrap();
    lib.fetch_incoming(KEY, PR, &head_s, None).unwrap();
    assert!(lib.review(KEY, PR, &[]).unwrap().conflicts.is_empty());
    let old_main = hosts.main_tip("tuna");

    let out = lib
        .accept(KEY, PR, &head_s, &[], &[], &tuna(), "새것을 더함")
        .unwrap();
    assert_eq!(out.conflicts, 0);
    let remote = hosts.store("tuna");
    let tip = hosts.main_tip("tuna");
    assert_eq!(out.commit, tip.to_string());
    assert_eq!(remote.parents(tip).unwrap(), [old_main, head]);
    assert_eq!(
        remote.author(tip).unwrap().email,
        noreply_signature("tuna", 7).email
    );
    assert_eq!(remote.message(tip).unwrap(), "제안 #7 수락: 새것을 더함");
    assert_eq!(remote_titles(&hosts), ["가", "새것"]);

    // 이 컴퓨터
    assert_eq!(repo(&lib).inbox, 1);
    assert_eq!(lib.inbox(KEY)[0].number, 8);
    let here = local(data.path());
    assert_eq!(here.tip("refs/aalib/pull/7").unwrap(), None);
    assert_eq!(here.tip("refs/remotes/origin/main").unwrap(), Some(tip));
    assert_eq!(here.tip(MAIN_REF).unwrap(), Some(tip));
    assert!(
        titles(&lib).contains(&"새것".to_string()),
        "{:?}",
        titles(&lib)
    );
    assert!(!repo(&lib).dirty);
}

#[test]
fn accept_keeps_my_unpublished_changes_private() {
    let hosts = Hosts::new();
    let (_data, lib) = hosts.mine();
    edit_new_bundle(&lib, "비밀");
    let head = hosts.propose("tuna", PR, add_new_bundle);
    let head_s = head.to_string();
    lib.fetch_incoming(KEY, PR, &head_s, None).unwrap();
    lib.accept(KEY, PR, &head_s, &[], &[], &tuna(), "수락")
        .unwrap();
    assert_eq!(remote_titles(&hosts), ["가", "새것"]);
    let shown = titles(&lib);
    assert!(shown.contains(&"비밀".to_string()), "{shown:?}");
    assert!(shown.contains(&"새것".to_string()), "{shown:?}");
    assert!(repo(&lib).dirty);
}

#[test]
fn accept_as_another_account_is_refused() {
    let hosts = Hosts::new();
    let (_data, lib) = hosts.mine();
    let head = hosts.propose("tuna", PR, add_new_bundle).to_string();
    lib.fetch_incoming(KEY, PR, &head, None).unwrap();
    let before = hosts.main_tip("tuna");
    assert_eq!(
        lib.accept(
            KEY,
            PR,
            &head,
            &[],
            &[],
            &Credentials::new("kim", 9, "t"),
            "수락"
        )
        .map(|o| o.conflicts),
        Err(AppError::WrongAccount {
            owner: "tuna".into()
        })
    );
    assert_eq!(hosts.main_tip("tuna"), before);
}

#[test]
fn accept_stops_when_proposal_changed() {
    let hosts = Hosts::new();
    let (data, lib) = hosts.mine();
    let head = hosts.propose("tuna", PR, add_new_bundle);
    let head_s = head.to_string();
    lib.fetch_incoming(KEY, PR, &head_s, None).unwrap();
    lib.review(KEY, PR, &[]).unwrap();
    // 보낸 사람이 다시 게시했다
    let newer = hosts.propose("tuna", PR, |s| set_body(s, "다시 고침"));
    let newer_s = newer.to_string();
    let before = hosts.main_tip("tuna");
    assert_eq!(
        lib.fetch_incoming(KEY, PR, &head_s, None),
        Err(AppError::ProposalChanged)
    );
    // 받아 둔 것은 검토한 옛것 그대로다
    let here = local(data.path());
    assert_eq!(here.tip("refs/aalib/pull/7").unwrap(), Some(head));
    assert_eq!(
        lib.accept(KEY, PR, &newer_s, &[], &[], &tuna(), "수락")
            .map(|o| o.conflicts),
        Err(AppError::ProposalChanged)
    );
    assert_eq!(hosts.main_tip("tuna"), before);
    assert_eq!(here.tip("refs/remotes/origin/main").unwrap(), Some(before));
    // 새 끝을 받아 검토하면 수락할 수 있다
    lib.fetch_incoming(KEY, PR, &newer_s, None).unwrap();
    let out = lib
        .accept(KEY, PR, &newer_s, &[], &[], &tuna(), "수락")
        .unwrap();
    let remote = hosts.store("tuna");
    let tip = hosts.main_tip("tuna");
    assert_eq!(out.commit, tip.to_string());
    assert_eq!(remote.parents(tip).unwrap(), [before, newer]);
}

#[test]
fn accept_stops_on_new_overlap() {
    let hosts = Hosts::new();
    let (data, lib) = hosts.mine();
    let head = hosts.propose("tuna", PR, |s| set_body(s, "제안의 본문"));
    let head_s = head.to_string();
    lib.fetch_incoming(KEY, PR, &head_s, None).unwrap();
    assert!(lib.review(KEY, PR, &[]).unwrap().conflicts.is_empty());
    // 검토한 뒤 기본 브랜치가 같은 AA를 고쳐 앞서 갔다
    let ahead = hosts.change_main("tuna", |s| set_body(s, "앞선 본문"));
    assert_eq!(
        lib.accept(KEY, PR, &head_s, &[], &[], &tuna(), "수락")
            .map(|o| o.conflicts),
        Err(AppError::ReviewChanged)
    );
    assert_eq!(hosts.main_tip("tuna"), ahead);
    let here = local(data.path());
    assert_eq!(here.tip("refs/aalib/pull/7").unwrap(), Some(head));
    // 새로 겹친 것을 보고 고르면 수락된다
    let out = lib
        .accept(
            KEY,
            PR,
            &head_s,
            &[body_key()],
            &[Choice {
                key: body_key(),
                resolution: "other".into(),
            }],
            &tuna(),
            "수락",
        )
        .unwrap();
    assert_eq!(out.conflicts, 1);
    let remote = hosts.store("tuna");
    let tip = hosts.main_tip("tuna");
    assert_eq!(remote.parents(tip).unwrap(), [ahead, head]);
    let snap = remote.read_snapshot(tip).unwrap();
    match &snap.bundles[0].entries[..] {
        [Entry::Aa(a)] => assert_eq!(a.body, "제안의 본문"),
        other => panic!("{other:?}"),
    }
}

#[test]
fn accept_merges_over_unrelated_new_commits() {
    let hosts = Hosts::new();
    let (_data, lib) = hosts.mine();
    let head = hosts.propose("tuna", PR, add_new_bundle);
    let head_s = head.to_string();
    lib.fetch_incoming(KEY, PR, &head_s, None).unwrap();
    lib.review(KEY, PR, &[]).unwrap();
    let ahead = hosts.change_main("tuna", |s| {
        s.bundles.push(bundle("other00001", "다른것", Vec::new()));
    });
    let out = lib
        .accept(KEY, PR, &head_s, &[], &[], &tuna(), "수락")
        .unwrap();
    let remote = hosts.store("tuna");
    let tip = hosts.main_tip("tuna");
    assert_eq!(out.commit, tip.to_string());
    assert_eq!(remote.parents(tip).unwrap(), [ahead, head]);
    let mut shown = remote_titles(&hosts);
    shown.sort();
    assert_eq!(shown, ["가", "다른것", "새것"]);
}

// 디렉터리 권한으로 올리기 거절을 흉내 내므로 유닉스에서만 돌린다.
#[cfg(unix)]
#[test]
fn declined_push_reports_reason_and_changes_nothing() {
    let hosts = Hosts::new();
    let (data, lib) = hosts.mine();
    let head = hosts.propose("tuna", PR, add_new_bundle);
    let head_s = head.to_string();
    lib.set_inbox(KEY, vec![incoming(PR, &head_s)]).unwrap();
    lib.fetch_incoming(KEY, PR, &head_s, None).unwrap();
    let here = local(data.path());
    let refs = |s: &Store| {
        [
            MAIN_REF,
            "refs/remotes/origin/main",
            "refs/aalib/pull/7",
            "refs/aalib/draft/main",
        ]
        .map(|r| s.tip(r).unwrap())
    };
    let before = refs(&here);
    let remote_before = hosts.main_tip("tuna");
    // libgit2의 로컬 전송은 서버 훅을 돌리지 않는다. 원격의 ref를 바꿀 수 없게 해 서버의 거절을 흉내 낸다.
    let heads = hosts.path("tuna").join("refs/heads");
    let mode = |m: u32| {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&heads, std::fs::Permissions::from_mode(m)).unwrap();
    };
    mode(0o555);
    let failed = lib.accept(KEY, PR, &head_s, &[], &[], &tuna(), "수락");
    mode(0o755);
    assert!(
        matches!(failed, Err(AppError::PushDeclined { .. })),
        "{failed:?}"
    );
    assert_eq!(refs(&here), before);
    assert_eq!(lib.inbox(KEY).len(), 1);
    assert_eq!(hosts.main_tip("tuna"), remote_before);
}

#[test]
fn already_included_proposal_still_makes_merge_commit() {
    let hosts = Hosts::new();
    let (_data, lib) = hosts.mine();
    let head = hosts.propose("tuna", PR, add_new_bundle);
    // 기본 브랜치가 제안의 커밋을 이미 품고 더 나아갔다
    let store = hosts.store("tuna");
    let mut snap = store.read_snapshot(head).unwrap();
    snap.manifest.title = "새 제목".into();
    store.force_ref(MAIN_REF, head).unwrap();
    let d = store
        .commit_snapshot(
            MAIN_REF,
            &[head],
            &snap,
            &noreply_signature("tuna", 7),
            "더",
        )
        .unwrap();
    let head_s = head.to_string();
    lib.fetch_incoming(KEY, PR, &head_s, None).unwrap();
    assert_eq!(lib.review(KEY, PR, &[]).unwrap().total, 0);
    let out = lib
        .accept(KEY, PR, &head_s, &[], &[], &tuna(), "수락")
        .unwrap();
    let tip = hosts.main_tip("tuna");
    assert_eq!(out.commit, tip.to_string());
    let remote = hosts.store("tuna");
    assert_eq!(remote.parents(tip).unwrap(), [d, head]);
    assert_eq!(remote.tree_of(tip).unwrap(), remote.tree_of(d).unwrap());
}

#[test]
fn unreadable_proposal_is_reported() {
    let hosts = Hosts::new();
    let (_data, lib) = hosts.mine();
    let store = hosts.store("tuna");
    let main = hosts.main_tip("tuna");
    let head = store
        .commit_raw_files(
            "refs/pull/7/head",
            &[main],
            &[("readme.txt", "AA가 아님".as_bytes())],
            &noreply_signature("kim", 9),
            "제안",
        )
        .unwrap();
    let head_s = head.to_string();
    lib.fetch_incoming(KEY, PR, &head_s, None).unwrap();
    assert_eq!(
        lib.review(KEY, PR, &[]).map(|r| r.total),
        Err(AppError::NotAaRepo)
    );
    assert_eq!(
        lib.accept(KEY, PR, &head_s, &[], &[], &tuna(), "수락")
            .map(|o| o.conflicts),
        Err(AppError::NotAaRepo)
    );
    assert_eq!(hosts.main_tip("tuna"), main);
    // 형식이 새것인 제안
    let manifest = format!(r#"{{"format":{},"title":"새 형식"}}"#, FORMAT + 1);
    let newer = store
        .commit_raw_files(
            "refs/pull/8/head",
            &[main],
            &[(MANIFEST_PATH, manifest.as_bytes())],
            &noreply_signature("kim", 9),
            "제안",
        )
        .unwrap();
    lib.fetch_incoming(KEY, 8, &newer.to_string(), None)
        .unwrap();
    assert_eq!(
        lib.review(KEY, 8, &[]).map(|r| r.total),
        Err(AppError::NeedsAppUpdate)
    );
}

#[test]
fn large_proposal_is_summarized() {
    let ids: Vec<String> = (0..300).map(|i| format!("bund{i:06}")).collect();
    let hosts = Hosts::with(Snapshot {
        manifest: Manifest::new("서고"),
        folders: Vec::new(),
        bundles: ids
            .iter()
            .enumerate()
            .map(|(i, id)| bundle(id, &format!("묶음 {i:03}"), Vec::new()))
            .collect(),
    });
    let (_data, lib) = hosts.mine();
    let head = hosts.propose("tuna", PR, |s| {
        for (i, b) in s.bundles.iter_mut().enumerate() {
            b.entries.push(aa(&format!("aaaa{i:06}"), "새 AA"));
        }
    });
    lib.fetch_incoming(KEY, PR, &head.to_string(), None)
        .unwrap();
    let review = lib.review(KEY, PR, &[]).unwrap();
    assert_eq!(review.groups.len(), 300);
    assert_eq!(review.total, 300);
    assert!(review.groups.iter().all(|g| g.count == 1));
    let titles: Vec<&str> = review.groups.iter().map(|g| g.title.as_str()).collect();
    let mut sorted = titles.clone();
    sorted.sort();
    assert_eq!(titles, sorted);
    let changes = lib.review_changes(KEY, PR, &[], &ids[42]).unwrap();
    assert_eq!(changes.len(), 1);
    assert!(
        matches!(&changes[0], ChangeView::ItemAdded { bundle_id, .. } if *bundle_id == ids[42]),
        "{changes:?}"
    );
}

#[test]
fn groups_follow_folder_paths() {
    let hosts = Hosts::with(Snapshot {
        manifest: Manifest::new("서고"),
        folders: vec![Folder {
            id: "folder0001".into(),
            name: "폴더".into(),
            parent: None,
            extra: Extra::new(),
        }],
        bundles: vec![bundle(BUNDLE, "가", vec![aa(ORIGINAL, "옛 본문")])],
    });
    let (_data, lib) = hosts.mine();
    let head = hosts.propose("tuna", PR, |s| {
        // 폴더 안의 묶음, 최상위의 묶음, 저장소 정보
        let mut inside = bundle("inside0001", "가나", Vec::new());
        inside.meta.parent = Some("folder0001".into());
        s.bundles.push(inside);
        s.bundles.push(bundle("zzzz000001", "하", Vec::new()));
        s.manifest.title = "새 서고".into();
    });
    lib.fetch_incoming(KEY, PR, &head.to_string(), None)
        .unwrap();
    let review = lib.review(KEY, PR, &[]).unwrap();
    let groups: Vec<(&str, Vec<&str>, usize)> = review
        .groups
        .iter()
        .map(|g| {
            (
                g.id.as_str(),
                g.path.iter().map(String::as_str).collect(),
                g.count,
            )
        })
        .collect();
    assert_eq!(
        groups,
        [
            ("", vec![], 1),
            ("zzzz000001", vec![], 1),
            ("inside0001", vec!["폴더"], 1),
        ]
    );
    assert_eq!(
        lib.review_changes(KEY, PR, &[], "").unwrap(),
        [ChangeView::RepoModified]
    );
}

#[test]
fn accept_with_push_permission_updates_someone_elses_default() {
    let hosts = Hosts::new();
    let data = tempfile::tempdir().unwrap();
    let lib = hosts.open(data.path());
    lib.subscribe(OTHER).unwrap();
    lib.set_can_push(OTHER, Some(true)).unwrap();
    let old_main = hosts.main_tip("other");
    let head = hosts.propose("other", PR, add_new_bundle);
    let head_s = head.to_string();
    lib.fetch_incoming(OTHER, PR, &head_s, None).unwrap();
    let out = lib
        .accept(OTHER, PR, &head_s, &[], &[], &tuna(), "수락")
        .unwrap();
    let tip = hosts.main_tip("other");
    assert_eq!(out.commit, tip.to_string());
    assert_eq!(hosts.store("other").parents(tip).unwrap(), [old_main, head]);
    let here = Store::open(&data.path().join("repos/other/aa.git")).unwrap();
    assert_eq!(here.tip("refs/remotes/origin/main").unwrap(), Some(tip));
    // 주인이 남인 저장소의 기본 브랜치에는 `refs/heads/`를 만들지 않는다
    assert_eq!(here.tip(MAIN_REF).unwrap(), None);
    let shown: Vec<String> = lib
        .children(OTHER, None)
        .unwrap()
        .bundles
        .into_iter()
        .map(|b| b.title)
        .collect();
    assert!(shown.contains(&"새것".to_string()), "{shown:?}");
}

#[test]
fn drop_incoming_keeps_the_item_when_the_ref_cannot_be_deleted() {
    let hosts = Hosts::new();
    let (data, lib) = hosts.mine();
    let head = hosts.propose("tuna", PR, add_new_bundle).to_string();
    lib.set_inbox(KEY, vec![incoming(PR, &head)]).unwrap();
    lib.fetch_incoming(KEY, PR, &head, None).unwrap();
    // 다른 쪽이 ref를 잠가 두어 지우기가 실패한다
    let lock = data
        .path()
        .join(format!("repos/tuna/aa.git/refs/aalib/pull/{PR}.lock"));
    std::fs::write(&lock, "").unwrap();
    assert!(lib.drop_incoming(KEY, PR).is_err());
    // 오류를 냈으면 목록에서도 빠지지 않았다(다시 할 수 있다)
    assert_eq!(lib.inbox(KEY).len(), 1);
    std::fs::remove_file(&lock).unwrap();
    lib.drop_incoming(KEY, PR).unwrap();
    assert!(lib.inbox(KEY).is_empty());
    assert_eq!(local(data.path()).tip(&aa_app::pull_ref(PR)).unwrap(), None);
}

#[test]
fn fetch_incoming_succeeds_when_the_index_cannot_follow() {
    let hosts = Hosts::new();
    let data = tempfile::tempdir().unwrap();
    let lib = hosts.open(data.path());
    lib.subscribe(OTHER).unwrap();
    lib.set_can_push(OTHER, Some(true)).unwrap();
    // 원격의 기본 브랜치가 앞서 가서 받으면 색인을 맞춰야 한다
    let main = hosts.change_main("other", add_new_bundle);
    let head = hosts.propose("other", PR, |s| set_body(s, "새 본문"));
    // 다른 연결이 색인의 쓰기 잠금을 쥐고 있다
    let blocker = rusqlite::Connection::open(data.path().join("index.sqlite")).unwrap();
    blocker.execute_batch("BEGIN IMMEDIATE").unwrap();
    let fetched = lib.fetch_incoming(OTHER, PR, &head.to_string(), None);
    blocker.execute_batch("ROLLBACK").unwrap();
    drop(blocker);
    // ref는 이미 바뀌었으므로 오류를 내지 않는다
    assert_eq!(fetched, Ok(()));
    let here = Store::open(&data.path().join("repos/other/aa.git")).unwrap();
    assert_eq!(here.tip(&aa_app::pull_ref(PR)).unwrap(), Some(head));
    assert_eq!(here.tip("refs/remotes/origin/main").unwrap(), Some(main));
    assert_eq!(lib.review(OTHER, PR, &[]).unwrap().total, 1);
}

#[test]
fn included_in_default_reports_merged_heads() {
    let hosts = Hosts::new();
    let (_data, lib) = hosts.mine();
    let a = hosts.propose("tuna", PR, add_new_bundle).to_string();
    // 제안 8은 7과 같은 커밋, 9는 다른 커밋
    let c = hosts
        .propose("tuna", 9, |s| set_body(s, "다른 본문"))
        .to_string();
    lib.set_inbox(
        KEY,
        vec![incoming(PR, &a), incoming(8, &a), incoming(9, &c)],
    )
    .unwrap();
    lib.fetch_incoming(KEY, PR, &a, None).unwrap();
    lib.fetch_incoming(KEY, 9, &c, None).unwrap();
    lib.accept(KEY, PR, &a, &[], &[], &tuna(), "수락").unwrap();
    let heads = [a.clone(), a, c, "없는값".to_string()];
    assert_eq!(
        lib.included_in_default(KEY, &heads).unwrap(),
        [true, true, false, false]
    );
}

#[test]
fn own_publish_then_review_shows_overlap_and_accept_refuses() {
    let hosts = Hosts::new();
    let (_data, lib) = hosts.mine();
    let head = hosts.propose("tuna", PR, |s| set_body(s, "제안의 본문"));
    let head_s = head.to_string();
    lib.fetch_incoming(KEY, PR, &head_s, None).unwrap();
    let seen = lib.review(KEY, PR, &[]).unwrap();
    assert!(seen.conflicts.is_empty());
    // 제안을 연 뒤 주인이 같은 AA를 고쳐 게시했다
    let mine = hosts.change_main("tuna", |s| set_body(s, "주인의 본문"));
    lib.fetch_incoming(KEY, PR, &head_s, None).unwrap();
    let again = lib.review(KEY, PR, &[]).unwrap();
    assert_eq!(again.conflicts.len(), 1);
    assert_ne!(again.base, seen.base);
    assert_eq!(
        lib.accept(KEY, PR, &head_s, &[], &[], &tuna(), "수락")
            .map(|o| o.conflicts),
        Err(AppError::ReviewChanged)
    );
    assert_eq!(hosts.main_tip("tuna"), mine);
    let snap = hosts.store("tuna").read_snapshot(mine).unwrap();
    match &snap.bundles[0].entries[..] {
        [Entry::Aa(a)] => assert_eq!(a.body, "주인의 본문"),
        other => panic!("{other:?}"),
    }
}
