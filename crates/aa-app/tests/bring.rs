//! 기본 브랜치의 변경 가져오기. 원격과 사본은 file:// bare 저장소다.

use aa_app::{AppError, BranchInfo, Credentials, EditOp, Library, Me, RepoInfo};
use aa_format::*;
use aa_git::{Oid, Store, noreply_signature};
use std::path::{Path, PathBuf};

const THEIRS: &str = "other/aa";
const MINE: &str = "tuna/aa";
const MAIN_REF: &str = "refs/heads/main";
const BRANCH: &str = "고침";
const BROUGHT: &str = "refs/aalib/brought/고침";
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

    /// 원격의 main을 `change`로 고친 커밋을 놓고 그 커밋을 돌려준다.
    fn change_main(&self, change: impl FnOnce(&mut Snapshot)) -> Oid {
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
            .unwrap()
    }

    /// 원격 main에 묶음 `title`을 더한다.
    fn add_bundle_on_main(&self, title: &str) -> Oid {
        self.change_main(|snap| {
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
            })
        })
    }

    /// 로그인한 `tuna`(번호 7)의 서고에 `other/aa`를 등록하고 사본 `tuna/aa`를 적어 둔다.
    fn theirs(&self) -> (tempfile::TempDir, Library) {
        let data = tempfile::tempdir().unwrap();
        let root = self.root.path().to_path_buf();
        let lib = Library::open_with(
            data.path(),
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
        .unwrap();
        lib.subscribe(THEIRS).unwrap();
        lib.set_fork(THEIRS, Some(&aa_app::parse_address(MINE).unwrap()))
            .unwrap();
        (data, lib)
    }
}

fn local(data: &Path) -> Store {
    Store::open(&data.join("repos/other/aa.git")).unwrap()
}

fn new_bundle(lib: &Library, title: &str) {
    lib.edit(
        THEIRS,
        EditOp::CreateBundle {
            parent: None,
            title: title.into(),
        },
    )
    .unwrap();
}

fn set_original_body(lib: &Library, body: &str) {
    lib.edit(
        THEIRS,
        EditOp::SetBody {
            bundle: BUNDLE.into(),
            id: ORIGINAL.into(),
            body: body.into(),
        },
    )
    .unwrap();
}

fn titles(lib: &Library) -> Vec<String> {
    let mut titles: Vec<String> = lib
        .children(THEIRS, None)
        .unwrap()
        .bundles
        .into_iter()
        .map(|b| b.title)
        .collect();
    titles.sort();
    titles
}

fn repo(lib: &Library) -> RepoInfo {
    lib.repos()
        .unwrap()
        .into_iter()
        .find(|r| r.key == THEIRS)
        .unwrap()
}

fn info(lib: &Library, name: &str) -> BranchInfo {
    lib.branches(THEIRS)
        .unwrap()
        .into_iter()
        .find(|b| b.name == name)
        .unwrap_or_else(|| panic!("{name} 없음"))
}

/// 브랜치 "고침"을 만들어 묶음 "나"를 더하고, 원격 main에 묶음 "다"를 놓고 새로고침한 서고와 원격 main의 끝.
fn behind_by_one(hosts: &Hosts) -> (tempfile::TempDir, Library, Oid) {
    let (data, lib) = hosts.theirs();
    lib.create_branch(THEIRS, BRANCH, false).unwrap();
    new_bundle(&lib, "나");
    let d = hosts.add_bundle_on_main("다");
    lib.refresh(THEIRS).unwrap();
    assert_eq!(info(&lib, BRANCH).behind, 1);
    (data, lib, d)
}

#[test]
fn brings_default_branch_changes_into_my_branch() {
    let hosts = Hosts::new();
    let (data, lib, d) = behind_by_one(&hosts);
    let out = lib.bring_default(THEIRS).unwrap();
    assert!(out.changed, "{out:?}");
    assert!(out.conflicts.is_empty(), "{out:?}");
    assert_eq!(titles(&lib), ["나", "다", "묶음"]);
    let r = repo(&lib);
    assert!(r.dirty && r.branch == BRANCH, "{r:?}");
    assert_eq!(info(&lib, BRANCH).behind, 0);
    let store = local(data.path());
    assert_eq!(store.tip(BROUGHT).unwrap(), Some(d));
    // 초안은 기본 브랜치의 모습 위에 있고 부모는 브랜치의 저장된 모습이다
    let draft = store.tip("refs/aalib/draft/고침").unwrap().unwrap();
    let head = store.tip("refs/heads/고침").unwrap().unwrap();
    assert_eq!(store.parents(draft).unwrap(), [head]);
    // 기본 브랜치와 원격은 그대로다
    assert_eq!(
        hosts.store("tuna", "aa").tip("refs/heads/고침").unwrap(),
        None
    );
    assert_eq!(
        lib.with_index(|i| i.indexed_commit(THEIRS).unwrap()),
        Some(draft.to_string())
    );
}

#[test]
fn overlapping_edits_use_defaults_and_are_reported() {
    let hosts = Hosts::new();
    let (_data, lib) = hosts.theirs();
    lib.create_branch(THEIRS, BRANCH, false).unwrap();
    set_original_body(&lib, "내 본문");
    hosts.change_main(|snap| match &mut snap.bundles[0].entries[0] {
        Entry::Aa(a) => a.body = "기본 브랜치의 본문".into(),
        _ => unreachable!(),
    });
    lib.refresh(THEIRS).unwrap();
    let out = lib.bring_default(THEIRS).unwrap();
    assert!(out.changed, "{out:?}");
    assert_eq!(out.conflicts.len(), 1, "{out:?}");
    assert_eq!(out.conflicts[0].resolution, "keep_both");
    assert_eq!(out.conflicts[0].id.as_deref(), Some(ORIGINAL));
    let mut bodies: Vec<String> = lib
        .bundle(THEIRS, BUNDLE)
        .unwrap()
        .entries
        .into_iter()
        .filter_map(|e| match e {
            aa_app::EntryView::Aa { body, .. } => Some(body),
            _ => None,
        })
        .collect();
    bodies.sort();
    assert_eq!(bodies, ["기본 브랜치의 본문", "내 본문"]);
}

#[test]
fn nothing_to_bring_is_not_a_change() {
    let hosts = Hosts::new();
    let (data, lib) = hosts.theirs();
    lib.create_branch(THEIRS, BRANCH, false).unwrap();
    let out = lib.bring_default(THEIRS).unwrap();
    assert!(!out.changed && out.conflicts.is_empty(), "{out:?}");
    assert!(!repo(&lib).dirty);
    assert_eq!(local(data.path()).tip(BROUGHT).unwrap(), None);
    assert!(!lib.pending(THEIRS).unwrap().can_undo);
}

#[test]
fn bringing_twice_brings_only_what_is_new() {
    let hosts = Hosts::new();
    let (data, lib, _) = behind_by_one(&hosts);
    lib.bring_default(THEIRS).unwrap();
    // 가져온 뒤 더 가져올 것이 없다
    assert!(!lib.bring_default(THEIRS).unwrap().changed);
    let d2 = hosts.add_bundle_on_main("라");
    lib.refresh(THEIRS).unwrap();
    assert_eq!(info(&lib, BRANCH).behind, 1);
    let out = lib.bring_default(THEIRS).unwrap();
    assert!(out.changed && out.conflicts.is_empty(), "{out:?}");
    assert_eq!(titles(&lib), ["나", "다", "라", "묶음"]);
    assert_eq!(local(data.path()).tip(BROUGHT).unwrap(), Some(d2));
    assert_eq!(info(&lib, BRANCH).behind, 0);
}

#[test]
fn published_branch_after_bring_is_not_behind() {
    let hosts = Hosts::new();
    let (data, lib, d) = behind_by_one(&hosts);
    lib.bring_default(THEIRS).unwrap();
    let out = lib.publish(THEIRS, &tuna(), "가져와 게시").unwrap();
    assert!(out.published, "{out:?}");
    let fork = hosts.store("tuna", "aa");
    let tip = fork.tip("refs/heads/고침").unwrap().unwrap();
    let parents = fork.parents(tip).unwrap();
    assert_eq!(parents.len(), 2, "{parents:?}");
    assert_eq!(parents[1], d);
    let mut got: Vec<String> = fork
        .read_snapshot(tip)
        .unwrap()
        .bundles
        .into_iter()
        .map(|b| b.meta.title)
        .collect();
    got.sort();
    assert_eq!(got, ["나", "다", "묶음"]);
    assert_eq!(local(data.path()).tip(BROUGHT).unwrap(), None);
    let b = info(&lib, BRANCH);
    assert_eq!(b.behind, 0, "{b:?}");
    assert_eq!(b.pending, 0, "{b:?}");
}

#[test]
fn bring_can_be_undone() {
    let hosts = Hosts::new();
    let (data, lib, d) = behind_by_one(&hosts);
    let before = local(data.path()).tip("refs/aalib/draft/고침").unwrap();
    lib.bring_default(THEIRS).unwrap();
    let out = lib.undo(THEIRS).unwrap();
    assert!(out.changed && out.dirty, "{out:?}");
    assert_eq!(titles(&lib), ["나", "묶음"]);
    assert_eq!(info(&lib, BRANCH).behind, 1);
    let store = local(data.path());
    assert_eq!(store.tip("refs/aalib/draft/고침").unwrap(), before);
    assert_eq!(store.tip(BROUGHT).unwrap(), None);
    // 다시 하면 가져온 것도 돌아온다
    let out = lib.redo(THEIRS).unwrap();
    assert!(out.changed, "{out:?}");
    assert_eq!(titles(&lib), ["나", "다", "묶음"]);
    assert_eq!(store.tip(BROUGHT).unwrap(), Some(d));
    assert_eq!(info(&lib, BRANCH).behind, 0);
    // 그 앞의 편집까지 되돌리면 가져온 것은 없던 그대로다
    lib.undo(THEIRS).unwrap();
    lib.undo(THEIRS).unwrap();
    assert!(titles(&lib) == ["묶음"] && !repo(&lib).dirty);
    assert_eq!(store.tip(BROUGHT).unwrap(), None);
}

#[test]
fn edits_after_a_bring_keep_what_was_brought_when_undone() {
    let hosts = Hosts::new();
    let (data, lib, d) = behind_by_one(&hosts);
    lib.bring_default(THEIRS).unwrap();
    new_bundle(&lib, "마");
    lib.undo(THEIRS).unwrap();
    assert_eq!(titles(&lib), ["나", "다", "묶음"]);
    assert_eq!(local(data.path()).tip(BROUGHT).unwrap(), Some(d));
}

#[test]
fn default_branch_cannot_bring() {
    let hosts = Hosts::new();
    let (_data, lib) = hosts.theirs();
    assert_eq!(repo(&lib).branch, "main");
    assert_eq!(
        lib.bring_default(THEIRS).map(|o| o.changed),
        Err(AppError::ReadOnly { key: THEIRS.into() })
    );
}

#[test]
fn foreign_branch_cannot_bring() {
    let hosts = Hosts::new();
    let other = hosts.store("other", "aa");
    let tip = other.tip(MAIN_REF).unwrap().unwrap();
    other.force_ref("refs/heads/v2", tip).unwrap();
    let (_data, lib) = hosts.theirs();
    lib.switch_branch(THEIRS, "v2").unwrap();
    hosts.add_bundle_on_main("다");
    lib.refresh(THEIRS).unwrap();
    assert_eq!(
        lib.bring_default(THEIRS).map(|o| o.changed),
        Err(AppError::ReadOnly { key: THEIRS.into() })
    );
}

// ---- 가져온 기본 브랜치는 그 초안과 함께 다닌다 ----

#[test]
fn discarding_changes_drops_what_was_brought() {
    let hosts = Hosts::new();
    let (data, lib, _) = behind_by_one(&hosts);
    lib.bring_default(THEIRS).unwrap();
    lib.discard_changes(THEIRS).unwrap();
    let store = local(data.path());
    assert_eq!(store.tip("refs/aalib/draft/고침").unwrap(), None);
    assert_eq!(store.tip(BROUGHT).unwrap(), None);
    assert_eq!(titles(&lib), ["묶음"]);
    let b = info(&lib, BRANCH);
    assert!(b.behind == 1 && b.pending == 0, "{b:?}");
}

#[test]
fn moving_changes_to_a_new_branch_takes_what_was_brought() {
    let hosts = Hosts::new();
    let (data, lib, d) = behind_by_one(&hosts);
    lib.bring_default(THEIRS).unwrap();
    lib.create_branch(THEIRS, "옮김", true).unwrap();
    let store = local(data.path());
    assert_eq!(store.tip("refs/aalib/brought/옮김").unwrap(), Some(d));
    assert_eq!(store.tip(BROUGHT).unwrap(), None);
    assert_eq!(store.tip("refs/aalib/draft/고침").unwrap(), None);
    assert_eq!(titles(&lib), ["나", "다", "묶음"]);
    assert_eq!(info(&lib, "옮김").behind, 0);
    assert_eq!(info(&lib, BRANCH).behind, 1);
}

#[test]
fn copying_changes_to_a_new_branch_keeps_what_was_brought_on_both() {
    let hosts = Hosts::new();
    let (data, lib, d) = behind_by_one(&hosts);
    lib.bring_default(THEIRS).unwrap();
    lib.create_branch(THEIRS, "복사", false).unwrap();
    let store = local(data.path());
    assert_eq!(store.tip("refs/aalib/brought/복사").unwrap(), Some(d));
    assert_eq!(store.tip(BROUGHT).unwrap(), Some(d));
}
