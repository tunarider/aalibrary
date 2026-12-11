//! 보낸 제안의 기록과 제안으로 보낼 것의 확인. 원격과 사본은 file:// bare 저장소다.

use aa_app::{
    AppError, BranchProposal, Credentials, EditOp, Library, Me, Place, ProposalHead, SentProposal,
    SentState,
};
use aa_format::*;
use aa_git::{Store, noreply_signature};
use std::path::{Path, PathBuf};

const THEIRS: &str = "other/aa";
const MINE: &str = "tuna/aa";
const MAIN_REF: &str = "refs/heads/main";
const BRANCH: &str = "고침";
const BUNDLE: &str = "bundle0001";
const ORIGINAL: &str = "orig00aa01";

fn tuna() -> Credentials {
    Credentials::new("tuna", 7, "t")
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

/// 원격 여럿을 담는 임시 폴더. `<owner>/<name>.git`.
struct Hosts {
    root: tempfile::TempDir,
}

impl Hosts {
    /// `other/aa`(main에 묶음 하나, AA 하나)와 그 사본 `tuna/aa`.
    fn new() -> Hosts {
        aa_git::isolate_from_user_config().unwrap();
        let hosts = Hosts {
            root: tempfile::tempdir().unwrap(),
        };
        let store = hosts.init("other", "aa");
        store
            .commit_snapshot(
                MAIN_REF,
                &[],
                &original_snapshot(),
                &noreply_signature("other", 1),
                "처음",
            )
            .unwrap();
        let fork = hosts.init("tuna", "aa");
        let url = format!("file://{}", hosts.path("other", "aa").display());
        fork.fetch(&url, &["+refs/heads/*:refs/heads/*"], None, None)
            .unwrap();
        hosts
    }

    fn path(&self, owner: &str, name: &str) -> PathBuf {
        self.root.path().join(owner).join(format!("{name}.git"))
    }

    fn init(&self, owner: &str, name: &str) -> Store {
        let path = self.path(owner, name);
        std::fs::create_dir_all(&path).unwrap();
        let store = Store::init_bare(&path).unwrap();
        store.set_head(MAIN_REF).unwrap();
        store
    }

    fn store(&self, owner: &str, name: &str) -> Store {
        Store::open(&self.path(owner, name)).unwrap()
    }

    /// 원격 `other/aa`의 main을 `change`로 고친 커밋을 놓는다.
    fn change_main(&self, change: impl FnOnce(&mut Snapshot)) {
        let store = self.store("other", "aa");
        let tip = store.tip(MAIN_REF).unwrap().unwrap();
        let mut snap = store.read_snapshot(tip).unwrap();
        change(&mut snap);
        store
            .commit_snapshot(
                MAIN_REF,
                &[tip],
                &snap,
                &noreply_signature("other", 1),
                "더",
            )
            .unwrap();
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

    /// `other/aa`를 등록하고 사본 `tuna/aa`를 적어 둔 서고.
    fn theirs(&self) -> (tempfile::TempDir, Library) {
        let data = tempfile::tempdir().unwrap();
        let lib = self.open(data.path());
        lib.subscribe(THEIRS).unwrap();
        lib.set_fork(THEIRS, Some(&aa_app::parse_address(MINE).unwrap()))
            .unwrap();
        (data, lib)
    }

    /// 주인이 나인 `tuna/aa`를 등록한 서고.
    fn mine(&self) -> (tempfile::TempDir, Library) {
        let data = tempfile::tempdir().unwrap();
        let lib = self.open(data.path());
        lib.subscribe(MINE).unwrap();
        (data, lib)
    }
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

fn add_aa(lib: &Library, key: &str, body: &str) {
    lib.edit(
        key,
        EditOp::AddAa {
            bundle: BUNDLE.into(),
            after: None,
            title: None,
            body: body.into(),
        },
    )
    .unwrap();
}

fn set_original_body(lib: &Library, key: &str, body: &str) {
    lib.edit(
        key,
        EditOp::SetBody {
            bundle: BUNDLE.into(),
            id: ORIGINAL.into(),
            body: body.into(),
        },
    )
    .unwrap();
}

/// 브랜치 `name`을 만들어 묶음 "나"를 더하고 게시한다.
fn publish_branch(lib: &Library, key: &str, name: &str) {
    lib.create_branch(key, name, false).unwrap();
    new_bundle(lib, key, "나");
    assert!(lib.publish(key, &tuna(), "게시").unwrap().published);
}

fn sent(number: u64, state: SentState, at: i64) -> SentProposal {
    SentProposal {
        key: THEIRS.into(),
        branch: BRANCH.into(),
        number,
        title: "오타 고침".into(),
        sent_at: at,
        target_owner: "other".into(),
        target_name: "aa".into(),
        state,
        url: format!("https://github.com/other/aa/pull/{number}"),
        reply: None,
    }
}

fn proposal_of(lib: &Library, key: &str, name: &str) -> Option<BranchProposal> {
    lib.branches(key)
        .unwrap()
        .into_iter()
        .find(|b| b.name == name)
        .unwrap_or_else(|| panic!("{name} 없음"))
        .proposal
}

#[test]
fn head_names_my_copy_for_someone_elses_repo() {
    let hosts = Hosts::new();
    let (_data, lib) = hosts.theirs();
    publish_branch(&lib, THEIRS, BRANCH);
    assert_eq!(
        lib.proposal_head(THEIRS, "오타 고침\n\n자세한 설명"),
        Ok(ProposalHead {
            branch: BRANCH.into(),
            base: "main".into(),
            head_owner: "tuna".into(),
            title: "오타 고침".into(),
            body: "오타 고침\n\n자세한 설명".into(),
        })
    );
}

#[test]
fn head_names_the_repo_for_my_own_repo() {
    let hosts = Hosts::new();
    let (_data, lib) = hosts.mine();
    publish_branch(&lib, MINE, "주제");
    let head = lib.proposal_head(MINE, "주제를 더함").unwrap();
    assert_eq!(head.head_owner, "tuna");
    assert_eq!(head.branch, "주제");
    assert_eq!(head.base, "main");
    assert_eq!(head.title, "주제를 더함");
}

#[test]
fn branch_equal_to_default_has_nothing_to_send() {
    let hosts = Hosts::new();
    let (_data, lib) = hosts.theirs();
    lib.create_branch(THEIRS, BRANCH, false).unwrap();
    assert!(lib.publish(THEIRS, &tuna(), "게시").unwrap().published);
    assert_eq!(
        lib.proposal_head(THEIRS, "보냄"),
        Err(AppError::NothingToSend)
    );
}

#[test]
fn branch_behind_the_default_with_nothing_of_its_own_has_nothing_to_send() {
    let hosts = Hosts::new();
    let (_data, lib) = hosts.mine();
    lib.create_branch(MINE, "주제", false).unwrap();
    assert!(lib.publish(MINE, &tuna(), "게시").unwrap().published);
    // 그 뒤 기본 브랜치가 앞서 가면 트리는 달라도 브랜치에는 제 것이 없다.
    lib.switch_branch(MINE, "main").unwrap();
    new_bundle(&lib, MINE, "기본에 더함");
    assert!(lib.publish(MINE, &tuna(), "기본 게시").unwrap().published);
    lib.switch_branch(MINE, "주제").unwrap();
    assert_eq!(
        lib.proposal_head(MINE, "보냄"),
        Err(AppError::NothingToSend)
    );
}

#[test]
fn publish_and_head_for_a_branch_refuse_when_the_current_branch_changed() {
    let hosts = Hosts::new();
    let (_data, lib) = hosts.mine();
    publish_branch(&lib, MINE, "주제");
    lib.create_branch(MINE, "다른", false).unwrap();
    new_bundle(&lib, MINE, "다른 묶음");
    // 보내기를 누른 뒤 지금 브랜치가 "다른"으로 바뀌었다.
    assert_eq!(
        lib.publish_branch(MINE, "주제", &tuna(), "게시"),
        Err(AppError::BranchChanged)
    );
    assert!(
        hosts
            .store("tuna", "aa")
            .tip("refs/heads/다른")
            .unwrap()
            .is_none()
    );
    assert_eq!(
        lib.proposal_head_for(MINE, "주제", "보냄"),
        Err(AppError::BranchChanged)
    );
    lib.switch_branch(MINE, "주제").unwrap();
    assert_eq!(
        lib.proposal_head_for(MINE, "주제", "보냄").unwrap().branch,
        "주제"
    );
}

#[test]
fn default_and_foreign_branches_cannot_be_proposed() {
    let hosts = Hosts::new();
    let other = hosts.store("other", "aa");
    let tip = other.tip(MAIN_REF).unwrap().unwrap();
    other.force_ref("refs/heads/v2", tip).unwrap();
    let (_data, lib) = hosts.theirs();
    let read_only = Err(AppError::ReadOnly { key: THEIRS.into() });
    assert_eq!(lib.proposal_head(THEIRS, "보냄"), read_only);
    lib.switch_branch(THEIRS, "v2").unwrap();
    assert_eq!(lib.proposal_head(THEIRS, "보냄"), read_only);
    // 주인이 나인 저장소의 기본 브랜치도 제안으로 보내지 않는다
    let (_mine_data, mine) = hosts.mine();
    assert_eq!(
        mine.proposal_head(MINE, "보냄"),
        Err(AppError::ReadOnly { key: MINE.into() })
    );
}

#[test]
fn unpublished_changes_must_be_published_first() {
    let hosts = Hosts::new();
    let (_data, lib) = hosts.theirs();
    // 원격에 없는 브랜치
    lib.create_branch(THEIRS, BRANCH, false).unwrap();
    new_bundle(&lib, THEIRS, "나");
    assert!(matches!(
        lib.proposal_head(THEIRS, "보냄"),
        Err(AppError::Internal { .. })
    ));
    // 게시한 뒤 게시하지 않은 변경이 남은 브랜치
    lib.publish(THEIRS, &tuna(), "게시").unwrap();
    add_aa(&lib, THEIRS, "더 고침");
    assert!(matches!(
        lib.proposal_head(THEIRS, "보냄"),
        Err(AppError::Internal { .. })
    ));
}

#[test]
fn empty_message_gets_the_default_title() {
    let hosts = Hosts::new();
    let (_data, lib) = hosts.theirs();
    publish_branch(&lib, THEIRS, BRANCH);
    let head = lib.proposal_head(THEIRS, "  \n").unwrap();
    assert_eq!(head.title, "AA 서고에서 보낸 제안");
    assert_eq!(head.body, "");
    // 첫 줄은 72자까지
    let long = "가".repeat(80);
    let head = lib.proposal_head(THEIRS, &long).unwrap();
    assert_eq!(head.title, "가".repeat(72));
    assert_eq!(head.body, long);
}

#[test]
fn record_replaces_the_branch_latest_and_shows_on_branch() {
    let hosts = Hosts::new();
    let (_data, lib) = hosts.theirs();
    publish_branch(&lib, THEIRS, BRANCH);
    lib.record_sent(sent(3, SentState::Declined, 100)).unwrap();
    lib.record_sent(sent(5, SentState::Open, 200)).unwrap();
    let all = lib.sent();
    assert_eq!(all.len(), 1, "{all:?}");
    assert_eq!(all[0].number, 5);
    let expected = BranchProposal {
        number: 5,
        state: SentState::Open,
        url: "https://github.com/other/aa/pull/5".into(),
        reply: None,
    };
    assert_eq!(proposal_of(&lib, THEIRS, BRANCH), Some(expected.clone()));
    assert_eq!(proposal_of(&lib, THEIRS, "main"), None);
    // 기다리는 제안은 미리보기에도 보인다
    assert_eq!(lib.proposal_preview(THEIRS).unwrap().open, Some(expected));
}

#[test]
fn sent_lists_latest_first_and_needs_a_known_repo() {
    let hosts = Hosts::new();
    let (_data, lib) = hosts.theirs();
    lib.record_sent(sent(1, SentState::Open, 100)).unwrap();
    lib.record_sent(SentProposal {
        branch: "다른".into(),
        ..sent(2, SentState::Open, 300)
    })
    .unwrap();
    lib.record_sent(SentProposal {
        branch: "셋째".into(),
        ..sent(3, SentState::Open, 200)
    })
    .unwrap();
    let numbers: Vec<u64> = lib.sent().into_iter().map(|p| p.number).collect();
    assert_eq!(numbers, [2, 3, 1]);
    assert_eq!(
        lib.record_sent(SentProposal {
            key: "nobody/aa".into(),
            ..sent(9, SentState::Open, 400)
        }),
        Err(AppError::UnknownRepo {
            key: "nobody/aa".into()
        })
    );
    assert_eq!(lib.sent().len(), 3);
}

#[test]
fn settle_reports_change_once() {
    let hosts = Hosts::new();
    let (_data, lib) = hosts.theirs();
    lib.record_sent(sent(5, SentState::Open, 100)).unwrap();
    assert_eq!(
        lib.settle_sent(
            THEIRS,
            BRANCH,
            SentState::Accepted,
            Some("고맙습니다".into())
        ),
        Ok(true)
    );
    assert_eq!(
        lib.settle_sent(
            THEIRS,
            BRANCH,
            SentState::Accepted,
            Some("고맙습니다".into())
        ),
        Ok(false)
    );
    let p = &lib.sent()[0];
    assert_eq!(p.state, SentState::Accepted);
    assert_eq!(p.reply.as_deref(), Some("고맙습니다"));
    // 기록이 없는 브랜치는 바뀐 것이 없다
    assert_eq!(
        lib.settle_sent(THEIRS, "없음", SentState::Declined, None),
        Ok(false)
    );
}

#[test]
fn preview_shows_diff_against_default_including_unpublished() {
    let hosts = Hosts::new();
    let (_data, lib) = hosts.theirs();
    publish_branch(&lib, THEIRS, BRANCH);
    add_aa(&lib, THEIRS, "게시하지 않은 AA");
    let preview = lib.proposal_preview(THEIRS).unwrap();
    assert_eq!(preview.place, Place::Fork);
    assert_eq!(preview.diff.bundles_added, 1, "{preview:?}");
    assert!(preview.diff.aa_added >= 1, "{preview:?}");
    let publish = preview.publish.expect("먼저 올라갈 변경이 있다");
    assert!(publish.outgoing.aa_added >= 1, "{publish:?}");
    assert_eq!(preview.behind, 0);
    assert_eq!(preview.open, None);
}

#[test]
fn preview_without_anything_to_publish_has_no_publish_step() {
    let hosts = Hosts::new();
    let (_data, lib) = hosts.theirs();
    publish_branch(&lib, THEIRS, BRANCH);
    let preview = lib.proposal_preview(THEIRS).unwrap();
    assert_eq!(preview.publish, None);
    assert_eq!(preview.diff.bundles_added, 1);
    // 기본 브랜치가 앞서 가면 뒤처진 수를 센다(차이에는 넣지 않는다)
    hosts.change_main(|snap| snap.manifest.title = "새 제목".into());
    lib.refresh(THEIRS).unwrap();
    let preview = lib.proposal_preview(THEIRS).unwrap();
    assert_eq!(preview.behind, 1);
    assert!(!preview.diff.manifest_modified, "{preview:?}");
    assert_eq!(preview.diff.bundles_added, 1);
    // 기본 브랜치는 미리보기도 없다
    lib.switch_branch(THEIRS, "main").unwrap();
    assert_eq!(
        lib.proposal_preview(THEIRS).map(|p| p.behind),
        Err(AppError::ReadOnly { key: THEIRS.into() })
    );
}

#[test]
fn overlap_lists_items_changed_on_both_sides() {
    let hosts = Hosts::new();
    let (_data, lib) = hosts.theirs();
    lib.create_branch(THEIRS, BRANCH, false).unwrap();
    set_original_body(&lib, THEIRS, "내 본문");
    lib.publish(THEIRS, &tuna(), "게시").unwrap();
    assert_eq!(lib.sent_overlap(THEIRS, BRANCH), Ok(Vec::new()));
    hosts.change_main(|snap| match &mut snap.bundles[0].entries[0] {
        Entry::Aa(a) => a.body = "기본 브랜치의 본문".into(),
        _ => unreachable!(),
    });
    lib.refresh(THEIRS).unwrap();
    let overlap = lib.sent_overlap(THEIRS, BRANCH).unwrap();
    assert_eq!(overlap.len(), 1, "{overlap:?}");
    assert_eq!(overlap[0].target, "item");
    assert_eq!(overlap[0].id.as_deref(), Some(ORIGINAL));
    assert_eq!(overlap[0].field, "body");
}

#[test]
fn records_survive_reopen_and_die_with_the_repo() {
    let hosts = Hosts::new();
    let (data, lib) = hosts.theirs();
    lib.record_sent(sent(5, SentState::Open, 100)).unwrap();
    lib.settle_sent(THEIRS, BRANCH, SentState::Declined, Some("아니요".into()))
        .unwrap();
    let before = lib.sent();
    drop(lib);
    let lib = hosts.open(data.path());
    assert_eq!(lib.sent(), before);
    lib.unsubscribe(THEIRS).unwrap();
    assert!(lib.sent().is_empty());
    drop(lib);
    assert!(hosts.open(data.path()).sent().is_empty());
}

#[test]
fn deleting_a_branch_forgets_its_record() {
    let hosts = Hosts::new();
    let (_data, lib) = hosts.theirs();
    lib.create_branch(THEIRS, BRANCH, false).unwrap();
    lib.create_branch(THEIRS, "남김", false).unwrap();
    lib.record_sent(sent(5, SentState::Withdrawn, 100)).unwrap();
    lib.record_sent(SentProposal {
        branch: "남김".into(),
        ..sent(6, SentState::Open, 200)
    })
    .unwrap();
    lib.delete_branch(THEIRS, BRANCH).unwrap();
    let left: Vec<String> = lib.sent().into_iter().map(|p| p.branch).collect();
    assert_eq!(left, ["남김"]);
}

#[test]
fn first_publish_forgets_the_old_keys_records() {
    let hosts = Hosts::new();
    let data = tempfile::tempdir().unwrap();
    let lib = hosts.open(data.path());
    let key = lib.create_local("내 AA").unwrap().key;
    lib.record_sent(SentProposal {
        key: key.clone(),
        ..sent(1, SentState::Open, 100)
    })
    .unwrap();
    hosts.init("tuna", "my-aa");
    let info = lib.first_publish(&key, &tuna(), "my-aa", "").unwrap();
    assert_eq!(info.key, "tuna/my-aa");
    assert!(lib.sent().is_empty());
}

#[test]
fn newer_file_format_refuses_to_open() {
    aa_git::isolate_from_user_config().unwrap();
    let data = tempfile::tempdir().unwrap();
    std::fs::write(
        data.path().join("proposals.json"),
        r#"{"version":3,"proposals":[]}"#,
    )
    .unwrap();
    assert!(matches!(
        Library::open(data.path(), None),
        Err(AppError::Internal { .. })
    ));
    // 파일은 그대로 둔다
    assert!(data.path().join("proposals.json").exists());
}

#[test]
fn sent_proposal_json_shape() {
    let value = serde_json::to_value(sent(5, SentState::Open, 100)).unwrap();
    assert_eq!(
        value,
        serde_json::json!({
            "key": "other/aa",
            "branch": "고침",
            "number": 5,
            "title": "오타 고침",
            "sentAt": 100,
            "targetOwner": "other",
            "targetName": "aa",
            "state": "open",
            "url": "https://github.com/other/aa/pull/5",
            "reply": null,
        })
    );
}

#[test]
fn preview_after_bringing_default_does_not_show_its_changes() {
    let hosts = Hosts::new();
    let (_data, lib) = hosts.theirs();
    publish_branch(&lib, THEIRS, BRANCH);
    hosts.change_main(|snap| {
        snap.manifest.title = "새 제목".into();
        match &mut snap.bundles[0].entries[0] {
            Entry::Aa(a) => a.body = "기본 브랜치의 본문".into(),
            _ => unreachable!(),
        }
    });
    lib.refresh(THEIRS).unwrap();
    assert!(lib.bring_default(THEIRS).unwrap().changed);
    let preview = lib.proposal_preview(THEIRS).unwrap();
    // 가져온 기본 브랜치의 변경은 제안의 차이가 아니다
    assert!(!preview.diff.manifest_modified, "{preview:?}");
    assert_eq!(preview.diff.aa_modified, 0, "{preview:?}");
    assert_eq!(preview.diff.bundles_modified, 0, "{preview:?}");
    assert_eq!(preview.diff.bundles_added, 1, "{preview:?}");
    assert_eq!(preview.behind, 0);
}

/// 기록 파일을 같은 이름의 폴더로 바꿔 쓸 수 없게 한다.
fn block_records(data: &Path) {
    let file = data.join("proposals.json");
    std::fs::remove_file(&file).unwrap();
    std::fs::create_dir(&file).unwrap();
}

#[test]
fn unsubscribe_succeeds_when_records_cannot_be_cleared() {
    let hosts = Hosts::new();
    let (data, lib) = hosts.theirs();
    lib.record_sent(sent(5, SentState::Open, 100)).unwrap();
    block_records(data.path());
    assert_eq!(lib.unsubscribe(THEIRS), Ok(()));
    assert!(lib.entries().is_empty());
    assert!(!data.path().join("repos/other/aa.git").exists());
}

#[test]
fn deleting_a_branch_succeeds_when_records_cannot_be_cleared() {
    let hosts = Hosts::new();
    let (data, lib) = hosts.theirs();
    lib.create_branch(THEIRS, BRANCH, false).unwrap();
    lib.create_branch(THEIRS, "남김", false).unwrap();
    lib.record_sent(sent(5, SentState::Withdrawn, 100)).unwrap();
    block_records(data.path());
    assert_eq!(lib.delete_branch(THEIRS, BRANCH), Ok(()));
    let names: Vec<String> = lib
        .branches(THEIRS)
        .unwrap()
        .into_iter()
        .map(|b| b.name)
        .collect();
    assert!(!names.contains(&BRANCH.to_string()), "{names:?}");
}
