//! 브랜치 목록, 만들기, 바꾸기, 지우기와 새로고침이 내 브랜치를 알아보는 동작.
//! 원격과 사본은 file:// bare 저장소다.

use aa_app::{
    AppError, BranchInfo, Credentials, EditOp, Library, Me, Place, RefreshNote, RemoteBranch,
    RepoInfo, RestoreOp, SavedTarget, SentProposal, SentState,
};
use aa_format::*;
use aa_git::{Oid, Signature, Store, noreply_signature};
use std::path::{Path, PathBuf};

fn me() -> Option<Me> {
    Some(Me {
        login: "tuna".into(),
        id: 7,
    })
}

fn chamchi() -> Signature {
    noreply_signature("chamchi", 4242)
}

fn snapshot() -> Snapshot {
    Snapshot {
        manifest: Manifest::new("서고"),
        folders: Vec::new(),
        bundles: Vec::new(),
    }
}

fn bundle(title: &str) -> Bundle {
    Bundle {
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

    fn url(&self, owner: &str, name: &str) -> String {
        format!("file://{}", self.path(owner, name).display())
    }

    /// 기본 브랜치가 `main`인 빈 원격.
    fn create_empty(&self, owner: &str, name: &str) -> Store {
        let path = self.path(owner, name);
        std::fs::create_dir_all(&path).unwrap();
        let store = Store::init_bare(&path).unwrap();
        store.set_head("refs/heads/main").unwrap();
        store
    }

    /// `main`에 스냅샷 하나가 있는 원격.
    fn create_with_content(&self, owner: &str, name: &str) -> Store {
        let store = self.create_empty(owner, name);
        store
            .commit_snapshot("refs/heads/main", &[], &snapshot(), &chamchi(), "시험")
            .unwrap();
        store
    }

    /// `from`의 브랜치를 모두 복사해 든 사본(기본 브랜치 `main`).
    fn fork(&self, from_owner: &str, name: &str, owner: &str) -> Store {
        let store = self.create_empty(owner, name);
        store
            .fetch(
                &self.url(from_owner, name),
                &["+refs/heads/*:refs/heads/*"],
                None,
                None,
            )
            .unwrap();
        store
    }

    fn store(&self, owner: &str, name: &str) -> Store {
        Store::open(&self.path(owner, name)).unwrap()
    }

    /// 원격 `branch`(없으면 `main`에서 갈라)에 묶음 하나를 더한 커밋을 `sig`로 놓는다.
    fn add_bundle_on(
        &self,
        owner: &str,
        name: &str,
        branch: &str,
        title: &str,
        sig: &Signature,
    ) -> Oid {
        let store = self.store(owner, name);
        let refname = format!("refs/heads/{branch}");
        let tip = store
            .tip(&refname)
            .unwrap()
            .or_else(|| store.tip("refs/heads/main").unwrap())
            .unwrap();
        let mut snap = store.read_snapshot(tip).unwrap();
        snap.bundles.push(bundle(title));
        store
            .commit_snapshot(&refname, &[tip], &snap, sig, "더")
            .unwrap()
    }

    /// 원격 `branch`를 공통 조상이 없는 커밋으로 바꾼다.
    fn rewrite(&self, owner: &str, name: &str, branch: &str) {
        let mut snap = snapshot();
        snap.bundles.push(bundle("새 이력"));
        let store = self.store(owner, name);
        store.delete_ref(&format!("refs/heads/{branch}")).unwrap();
        store
            .commit_snapshot(
                &format!("refs/heads/{branch}"),
                &[],
                &snap,
                &chamchi(),
                "새",
            )
            .unwrap();
    }

    fn delete_branch(&self, owner: &str, name: &str, branch: &str) {
        self.store(owner, name)
            .delete_ref(&format!("refs/heads/{branch}"))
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

fn names(lib: &Library, key: &str) -> Vec<String> {
    lib.branches(key)
        .unwrap()
        .into_iter()
        .map(|b| b.name)
        .collect()
}

fn info(lib: &Library, key: &str, name: &str) -> BranchInfo {
    lib.branches(key)
        .unwrap()
        .into_iter()
        .find(|b| b.name == name)
        .unwrap_or_else(|| panic!("{name} 없음"))
}

/// `tuna/aa`(주인이 나)를 등록한 서고.
fn mine() -> (Remotes, tempfile::TempDir, Library) {
    let remotes = Remotes::new();
    remotes.create_with_content("tuna", "aa");
    let data = tempfile::tempdir().unwrap();
    let lib = remotes.open(data.path(), me());
    lib.subscribe("tuna/aa").unwrap();
    (remotes, data, lib)
}

/// `other/aa`를 등록하고, 사본 `tuna/aa`에 `branches`를 만들어(각각 묶음 하나) 알아보게 한 서고.
fn with_fork(branches: &[&str]) -> (Remotes, tempfile::TempDir, Library) {
    let remotes = Remotes::new();
    remotes.create_with_content("other", "aa");
    remotes.fork("other", "aa", "tuna");
    for b in branches {
        remotes.add_bundle_on("tuna", "aa", b, &format!("{b} 묶음"), &chamchi());
    }
    let data = tempfile::tempdir().unwrap();
    let lib = remotes.open(data.path(), me());
    lib.subscribe("other/aa").unwrap();
    let fork = aa_app::parse_address("tuna/aa").unwrap();
    lib.set_fork("other/aa", Some(&fork)).unwrap();
    let out = lib.refresh("other/aa").unwrap();
    assert_eq!(out.notes.len(), branches.len(), "{out:?}");
    (remotes, data, lib)
}

#[test]
fn new_branch_starts_from_current_look_and_switches() {
    let (_remotes, _data, lib) = mine();
    lib.edit("tuna/aa", create_bundle("가")).unwrap();
    let r = lib.create_branch("tuna/aa", "주제", false).unwrap();
    assert_eq!(r.branch, "주제");
    assert!(r.editable && r.dirty, "{r:?}");
    assert_eq!(repo(&lib, "tuna/aa").branch, "주제");
    assert_eq!(bundle_titles(&lib, "tuna/aa"), ["가"]);
    let r = lib.switch_branch("tuna/aa", "main").unwrap();
    assert_eq!(r.branch, "main");
    assert!(r.dirty);
    assert_eq!(bundle_titles(&lib, "tuna/aa"), ["가"]);
}

#[test]
fn moving_changes_empties_the_source() {
    let (_remotes, _data, lib) = mine();
    lib.edit("tuna/aa", create_bundle("가")).unwrap();
    lib.create_branch("tuna/aa", "주제", true).unwrap();
    let r = lib.switch_branch("tuna/aa", "main").unwrap();
    assert!(!r.dirty, "{r:?}");
    assert!(bundle_titles(&lib, "tuna/aa").is_empty());
    let r = lib.switch_branch("tuna/aa", "주제").unwrap();
    assert!(r.dirty, "{r:?}");
    assert_eq!(bundle_titles(&lib, "tuna/aa"), ["가"]);
}

#[test]
fn changes_stay_on_their_own_branch() {
    let (_remotes, _data, lib) = mine();
    lib.create_branch("tuna/aa", "주제", false).unwrap();
    lib.edit("tuna/aa", create_bundle("나")).unwrap();
    lib.switch_branch("tuna/aa", "main").unwrap();
    assert!(bundle_titles(&lib, "tuna/aa").is_empty());
    lib.switch_branch("tuna/aa", "주제").unwrap();
    assert_eq!(bundle_titles(&lib, "tuna/aa"), ["나"]);
    lib.switch_branch("tuna/aa", "main").unwrap();
    let out = lib.undo("tuna/aa").unwrap();
    assert!(!out.changed, "{out:?}");
    // "주제"의 편집이 되돌려지지 않았다
    lib.switch_branch("tuna/aa", "주제").unwrap();
    assert_eq!(bundle_titles(&lib, "tuna/aa"), ["나"]);
}

#[test]
fn branch_from_read_only_branch_is_editable_and_local() {
    let remotes = Remotes::new();
    remotes.create_with_content("other", "aa");
    let data = tempfile::tempdir().unwrap();
    let lib = remotes.open(data.path(), me());
    lib.subscribe("other/aa").unwrap();
    assert!(!repo(&lib, "other/aa").editable);
    let r = lib.create_branch("other/aa", "고침", false).unwrap();
    assert!(r.editable && !r.dirty, "{r:?}");
    let b = info(&lib, "other/aa", "고침");
    assert_eq!(b.place, Place::Fork);
    assert!(b.mine && b.editable && !b.published && !b.gone, "{b:?}");
    lib.edit("other/aa", create_bundle("고친 것")).unwrap();
    assert_eq!(bundle_titles(&lib, "other/aa"), ["고친 것"]);
}

#[test]
fn branch_names_are_checked() {
    let (remotes, _data, lib) = mine();
    let create = |name: &str| lib.create_branch("tuna/aa", name, false).map(|r| r.branch);
    for bad in ["", "  ", "-x", "a..b", "a b", "x.lock", "a~b"] {
        assert_eq!(create(bad), Err(AppError::InvalidBranchName), "{bad:?}");
    }
    assert_eq!(create(" 주제/하나 ").unwrap(), "주제/하나");
    assert_eq!(create("주제"), Err(AppError::BranchExists));
    assert_eq!(create("주제/하나/둘"), Err(AppError::BranchExists));
    assert_eq!(create("주제/하나"), Err(AppError::BranchExists));
    assert_eq!(create("Main"), Err(AppError::BranchExists));
    // 조합형으로 만든 뒤 완성형
    let nfd = "\u{1112}\u{1161}\u{11ab}\u{1100}\u{1173}\u{11af}";
    assert_eq!(create(nfd).unwrap(), "한글");
    assert_eq!(create("한글"), Err(AppError::BranchExists));
    // 원격에만 있는 브랜치
    remotes.add_bundle_on("tuna", "aa", "v2", "v2 묶음", &chamchi());
    lib.refresh("tuna/aa").unwrap();
    assert!(!info(&lib, "tuna/aa", "v2").mine);
    assert_eq!(create("v2"), Err(AppError::BranchExists));
    assert_eq!(create("V2"), Err(AppError::BranchExists));
    // 거절한 이름은 아무것도 만들지 않았다
    let store = local_store(_data.path(), "tuna/aa");
    let heads: Vec<String> = store
        .refs_under("refs/heads/")
        .unwrap()
        .into_iter()
        .map(|(b, _)| b)
        .collect();
    assert_eq!(heads, ["main", "주제/하나", "한글"]);
}

#[test]
fn listing_orders_and_flags_branches() {
    let remotes = Remotes::new();
    remotes.create_with_content("other", "aa");
    remotes.add_bundle_on("other", "aa", "v2", "v2 묶음", &chamchi());
    let data = tempfile::tempdir().unwrap();
    let lib = remotes.open(data.path(), me());
    lib.subscribe("other/aa").unwrap();
    lib.create_branch("other/aa", "고침", false).unwrap();
    assert_eq!(names(&lib, "other/aa"), ["main", "고침", "v2"]);
    let main = info(&lib, "other/aa", "main");
    assert!(main.is_default && !main.editable && !main.mine, "{main:?}");
    assert!(main.published && main.proposal.is_none(), "{main:?}");
    let v2 = info(&lib, "other/aa", "v2");
    assert!(!v2.is_default && !v2.mine && !v2.editable, "{v2:?}");
    assert_eq!(v2.place, Place::Fork);
    let fix = info(&lib, "other/aa", "고침");
    assert!(fix.mine && fix.editable && !fix.is_default, "{fix:?}");
    assert_eq!(fix.pending, 0);
    let json = serde_json::to_value(&fix).unwrap();
    for field in [
        "name",
        "isDefault",
        "mine",
        "editable",
        "place",
        "published",
        "gone",
        "replaced",
        "pending",
        "behind",
        "proposal",
    ] {
        assert!(json.get(field).is_some(), "{field}: {json}");
    }
    assert_eq!(json["place"], "fork");
}

#[test]
fn local_repo_branches_are_local() {
    let remotes = Remotes::new();
    let data = tempfile::tempdir().unwrap();
    let lib = remotes.open(data.path(), me());
    let key = lib.create_local("내 AA").unwrap().key;
    lib.create_branch(&key, "주제", false).unwrap();
    assert_eq!(names(&lib, &key), ["main", "주제"]);
    for b in lib.branches(&key).unwrap() {
        assert_eq!(b.place, Place::Local);
        assert!(b.editable && !b.published, "{b:?}");
    }
}

#[test]
fn branch_without_manifest_is_hidden() {
    let remotes = Remotes::new();
    let store = remotes.create_with_content("other", "aa");
    store
        .commit_raw_files(
            "refs/heads/gh-pages",
            &[],
            &[("README.md", b"hi")],
            &chamchi(),
            "페이지",
        )
        .unwrap();
    let data = tempfile::tempdir().unwrap();
    let lib = remotes.open(data.path(), me());
    lib.subscribe("other/aa").unwrap();
    assert_eq!(names(&lib, "other/aa"), ["main"]);
}

#[test]
fn stale_copies_in_my_fork_are_not_mine() {
    let remotes = Remotes::new();
    remotes.create_with_content("other", "aa");
    remotes.add_bundle_on("other", "aa", "v2", "v2 묶음", &chamchi());
    remotes.fork("other", "aa", "tuna");
    remotes.add_bundle_on("tuna", "aa", "내것", "내 묶음", &chamchi());
    let data = tempfile::tempdir().unwrap();
    let lib = remotes.open(data.path(), me());
    lib.subscribe("other/aa").unwrap();
    let fork = aa_app::parse_address("tuna/aa").unwrap();
    lib.set_fork("other/aa", Some(&fork)).unwrap();
    let out = lib.refresh("other/aa").unwrap();
    assert_eq!(
        out.notes,
        [RefreshNote::Adopted {
            branch: "내것".into()
        }]
    );
    assert_eq!(names(&lib, "other/aa"), ["main", "내것", "v2"]);
    assert!(!info(&lib, "other/aa", "v2").mine);
    assert!(!info(&lib, "other/aa", "main").mine);
    let own = info(&lib, "other/aa", "내것");
    assert!(own.mine && own.editable && own.published, "{own:?}");
    let store = local_store(data.path(), "other/aa");
    assert_eq!(store.tip("refs/heads/main").unwrap(), None);
    assert_eq!(store.tip("refs/heads/v2").unwrap(), None);
    assert_eq!(
        store.tip("refs/aalib/pushed/내것").unwrap(),
        store.tip("refs/remotes/fork/내것").unwrap()
    );
    // 다시 새로고침해도 또 알리지 않는다
    assert!(lib.refresh("other/aa").unwrap().notes.is_empty());
}

#[test]
fn my_branch_in_my_repo_is_recognized_by_author() {
    let remotes = Remotes::new();
    let store = remotes.create_with_content("tuna", "aa");
    remotes.add_bundle_on("tuna", "aa", "주제A", "A", &noreply_signature("tuna", 7));
    remotes.add_bundle_on("tuna", "aa", "주제B", "B", &noreply_signature("other", 9));
    let main = store.tip("refs/heads/main").unwrap().unwrap();
    store.force_ref("refs/heads/주제C", main).unwrap();
    let data = tempfile::tempdir().unwrap();
    let lib = remotes.open(data.path(), me());
    lib.subscribe("tuna/aa").unwrap();
    let out = lib.refresh("tuna/aa").unwrap();
    assert_eq!(
        out.notes,
        [RefreshNote::Adopted {
            branch: "주제A".into()
        }]
    );
    assert!(info(&lib, "tuna/aa", "주제A").mine);
    assert!(!info(&lib, "tuna/aa", "주제B").mine);
    assert!(!info(&lib, "tuna/aa", "주제C").mine);
    assert_eq!(info(&lib, "tuna/aa", "주제A").place, Place::Origin);
}

#[test]
fn refresh_advances_my_branch_and_keeps_changes() {
    let (remotes, data, lib) = with_fork(&["고침"]);
    lib.switch_branch("other/aa", "고침").unwrap();
    lib.edit("other/aa", create_bundle("이쪽")).unwrap();
    let tip = remotes.add_bundle_on("tuna", "aa", "고침", "저쪽", &chamchi());
    let out = lib.refresh("other/aa").unwrap();
    assert!(out.changed && out.notes.is_empty(), "{out:?}");
    assert_eq!(
        bundle_titles(&lib, "other/aa"),
        ["고침 묶음", "이쪽", "저쪽"]
    );
    let store = local_store(data.path(), "other/aa");
    assert_eq!(store.tip("refs/heads/고침").unwrap(), Some(tip));
    assert_eq!(store.tip("refs/aalib/pushed/고침").unwrap(), Some(tip));
    let r = repo(&lib, "other/aa");
    assert!(r.editable && r.dirty, "{r:?}");
}

#[test]
fn deleted_remote_branch_of_mine_stays_local() {
    let (remotes, data, lib) = with_fork(&["고침"]);
    lib.switch_branch("other/aa", "고침").unwrap();
    lib.edit("other/aa", create_bundle("이쪽")).unwrap();
    remotes.delete_branch("tuna", "aa", "고침");
    let out = lib.refresh("other/aa").unwrap();
    assert!(out.notes.is_empty(), "{out:?}");
    let b = info(&lib, "other/aa", "고침");
    assert!(b.mine && b.gone && !b.published && b.editable, "{b:?}");
    assert_eq!(b.pending, 1);
    let store = local_store(data.path(), "other/aa");
    assert!(store.tip("refs/heads/고침").unwrap().is_some());
    assert!(store.tip("refs/aalib/draft/고침").unwrap().is_some());
    assert_eq!(repo(&lib, "other/aa").branch, "고침");
}

#[test]
fn viewed_foreign_branch_that_disappears_falls_back_to_default() {
    let remotes = Remotes::new();
    remotes.create_with_content("other", "aa");
    remotes.add_bundle_on("other", "aa", "v2", "v2 묶음", &chamchi());
    let data = tempfile::tempdir().unwrap();
    let lib = remotes.open(data.path(), me());
    lib.subscribe("other/aa").unwrap();
    let r = lib.switch_branch("other/aa", "v2").unwrap();
    assert!(!r.editable);
    assert_eq!(bundle_titles(&lib, "other/aa"), ["v2 묶음"]);
    remotes.delete_branch("other", "aa", "v2");
    let out = lib.refresh("other/aa").unwrap();
    assert_eq!(
        out.notes,
        [RefreshNote::BranchGone {
            branch: "v2".into()
        }]
    );
    assert_eq!(repo(&lib, "other/aa").branch, "main");
    assert!(bundle_titles(&lib, "other/aa").is_empty());
}

#[test]
fn rewritten_remote_branch_is_marked_replaced_and_read_only() {
    let (remotes, data, lib) = with_fork(&["고침"]);
    lib.switch_branch("other/aa", "고침").unwrap();
    lib.edit("other/aa", create_bundle("이쪽")).unwrap();
    let before = local_store(data.path(), "other/aa")
        .tip("refs/heads/고침")
        .unwrap();
    remotes.rewrite("tuna", "aa", "고침");
    let out = lib.refresh("other/aa").unwrap();
    assert_eq!(
        out.notes,
        [RefreshNote::BranchReplaced {
            branch: "고침".into()
        }]
    );
    let b = info(&lib, "other/aa", "고침");
    assert!(b.replaced && !b.editable && b.mine && b.published, "{b:?}");
    assert!(b.pending > 0, "{b:?}");
    assert_eq!(
        local_store(data.path(), "other/aa")
            .tip("refs/heads/고침")
            .unwrap(),
        before
    );
    assert!(!repo(&lib, "other/aa").editable);
    assert_eq!(bundle_titles(&lib, "other/aa"), ["고침 묶음", "이쪽"]);
    // 다시 새로고침해도 또 알리지 않는다
    assert!(lib.refresh("other/aa").unwrap().notes.is_empty());
}

#[test]
fn replaced_branch_can_still_move_or_drop_its_changes() {
    let (remotes, data, lib) = with_fork(&["고침", "고침3"]);
    for b in ["고침", "고침3"] {
        lib.switch_branch("other/aa", b).unwrap();
        lib.edit("other/aa", create_bundle("이쪽")).unwrap();
        remotes.rewrite("tuna", "aa", b);
    }
    lib.refresh("other/aa").unwrap();
    lib.switch_branch("other/aa", "고침").unwrap();
    assert!(!repo(&lib, "other/aa").editable);
    let r = lib.create_branch("other/aa", "고침2", true).unwrap();
    assert!(r.editable && r.dirty, "{r:?}");
    assert!(info(&lib, "other/aa", "고침2").pending > 0);
    assert_eq!(info(&lib, "other/aa", "고침").pending, 0);
    assert_eq!(bundle_titles(&lib, "other/aa"), ["고침 묶음", "이쪽"]);

    lib.switch_branch("other/aa", "고침3").unwrap();
    let read_only = Err(AppError::ReadOnly {
        key: "other/aa".into(),
    });
    assert_eq!(
        lib.edit("other/aa", create_bundle("x")).map(|_| ()),
        read_only
    );
    // 되돌리기도 편집이라 읽기만 되는 브랜치에서는 거절한다
    assert_eq!(
        lib.restore(
            "other/aa",
            RestoreOp::Saved {
                target: SavedTarget::Repo,
            },
        )
        .map(|_| ()),
        read_only
    );
    assert!(info(&lib, "other/aa", "고침3").pending > 0);
    lib.discard_changes("other/aa").unwrap();
    assert_eq!(info(&lib, "other/aa", "고침3").pending, 0);
    assert!(!repo(&lib, "other/aa").dirty);
    assert_eq!(bundle_titles(&lib, "other/aa"), ["고침3 묶음"]);
    let store = local_store(data.path(), "other/aa");
    assert_eq!(store.tip("refs/aalib/draft/고침3").unwrap(), None);
    assert_eq!(
        lib.with_index(|i| i.indexed_commit("other/aa").unwrap()),
        store
            .tip("refs/heads/고침3")
            .unwrap()
            .map(|c| c.to_string())
    );
}

#[test]
fn discard_changes_drops_everything_on_an_editable_branch() {
    let (_remotes, data, lib) = mine();
    // 초안이 없으면 아무것도 하지 않는다
    lib.discard_changes("tuna/aa").unwrap();
    lib.edit("tuna/aa", create_bundle("가")).unwrap();
    lib.edit(
        "tuna/aa",
        EditOp::SetRepoTitle {
            title: "바꾼 제목".into(),
        },
    )
    .unwrap();
    assert_eq!(repo(&lib, "tuna/aa").pending, 2);
    lib.discard_changes("tuna/aa").unwrap();
    let r = repo(&lib, "tuna/aa");
    assert!(!r.dirty && r.editable, "{r:?}");
    assert_eq!(r.pending, 0);
    assert_eq!(r.title, "서고");
    assert!(bundle_titles(&lib, "tuna/aa").is_empty());
    assert_eq!(
        local_store(data.path(), "tuna/aa")
            .tip("refs/aalib/draft/main")
            .unwrap(),
        None
    );
    // 실행 취소 목록도 비었다
    let out = lib.undo("tuna/aa").unwrap();
    assert!(!out.changed && !out.can_undo, "{out:?}");
}

#[test]
fn missing_fork_is_forgotten_and_my_branches_stay() {
    let (remotes, data, lib) = with_fork(&["고침"]);
    lib.switch_branch("other/aa", "고침").unwrap();
    lib.edit("other/aa", create_bundle("이쪽")).unwrap();
    remotes.add_bundle_on("other", "aa", "main", "원본 새것", &chamchi());
    std::fs::remove_dir_all(remotes.path("tuna", "aa")).unwrap();
    let out = lib.refresh("other/aa").unwrap();
    assert!(out.notes.is_empty(), "{out:?}");
    assert_eq!(lib.entries()[0].fork, None);
    let store = local_store(data.path(), "other/aa");
    assert!(store.refs_under("refs/remotes/fork/").unwrap().is_empty());
    // 원본의 결과는 그대로 들어왔다
    assert_eq!(
        store.tip("refs/remotes/origin/main").unwrap(),
        remotes.store("other", "aa").tip("refs/heads/main").unwrap()
    );
    let b = info(&lib, "other/aa", "고침");
    assert!(b.mine && b.editable && !b.published && b.gone, "{b:?}");
    assert_eq!(b.pending, 1);
    assert_eq!(repo(&lib, "other/aa").branch, "고침");
    assert_eq!(bundle_titles(&lib, "other/aa"), ["고침 묶음", "이쪽"]);
}

#[test]
fn unreachable_fork_leaves_its_refs_and_refresh_succeeds() {
    let (remotes, data, lib) = with_fork(&["고침"]);
    drop(lib);
    let before = local_store(data.path(), "other/aa")
        .refs_under("refs/remotes/fork/")
        .unwrap();
    assert_eq!(before.len(), 2, "{before:?}");
    remotes.add_bundle_on("other", "aa", "main", "원본 새것", &chamchi());
    // 사본만 닿지 않는 주소(연결이 거절되는 로컬 포트)로 연다
    let root = remotes.root.path().to_path_buf();
    let lib = Library::open_with(
        data.path(),
        me(),
        Box::new(move |a| {
            if a.owner == "tuna" {
                "http://127.0.0.1:1/tuna/aa.git".to_string()
            } else {
                format!(
                    "file://{}",
                    root.join(&a.owner)
                        .join(format!("{}.git", a.name))
                        .display()
                )
            }
        }),
    )
    .unwrap();
    let out = lib.refresh("other/aa").unwrap();
    assert!(out.changed && out.notes.is_empty(), "{out:?}");
    assert_eq!(lib.entries()[0].fork.as_deref(), Some("tuna/aa"));
    let store = local_store(data.path(), "other/aa");
    assert_eq!(store.refs_under("refs/remotes/fork/").unwrap(), before);
    assert_eq!(bundle_titles(&lib, "other/aa"), ["원본 새것"]);
    let b = info(&lib, "other/aa", "고침");
    assert!(b.mine && b.published && !b.gone, "{b:?}");
}

#[test]
fn delete_branch_rules() {
    let (remotes, data, lib) = mine();
    remotes.add_bundle_on(
        "tuna",
        "aa",
        "공개",
        "공개 묶음",
        &noreply_signature("tuna", 7),
    );
    lib.refresh("tuna/aa").unwrap();
    assert!(info(&lib, "tuna/aa", "공개").mine);
    lib.create_branch("tuna/aa", "주제", false).unwrap();
    assert_eq!(
        lib.delete_branch("tuna/aa", "주제"),
        Err(AppError::BranchInUse)
    );
    assert_eq!(
        lib.delete_branch("tuna/aa", "main"),
        Err(AppError::BranchInUse)
    );
    assert_eq!(
        lib.delete_branch("tuna/aa", "공개"),
        Err(AppError::BranchPublished)
    );
    assert!(matches!(
        lib.delete_branch("tuna/aa", "없음"),
        Err(AppError::UnknownBranch { .. })
    ));

    lib.edit("tuna/aa", create_bundle("지울 것")).unwrap();
    let store = local_store(data.path(), "tuna/aa");
    let head = store.tip("refs/heads/주제").unwrap().unwrap();
    store.force_ref("refs/aalib/brought/주제", head).unwrap();
    store.force_ref("refs/aalib/pushed/주제", head).unwrap();
    lib.switch_branch("tuna/aa", "main").unwrap();
    lib.delete_branch("tuna/aa", "주제").unwrap();
    for r in [
        "refs/heads/주제",
        "refs/aalib/draft/주제",
        "refs/aalib/brought/주제",
        "refs/aalib/pushed/주제",
    ] {
        assert_eq!(store.tip(r).unwrap(), None, "{r}");
    }
    assert_eq!(names(&lib, "tuna/aa"), ["main", "공개"]);
    // 같은 이름으로 다시 만들면 지난 실행 취소 목록이 없다
    lib.create_branch("tuna/aa", "주제", false).unwrap();
    assert!(!lib.undo("tuna/aa").unwrap().changed);
}

#[test]
fn behind_counts_default_branch_commits() {
    let (remotes, _data, lib) = mine();
    lib.create_branch("tuna/aa", "주제", false).unwrap();
    remotes.add_bundle_on("tuna", "aa", "main", "하나", &chamchi());
    remotes.add_bundle_on("tuna", "aa", "main", "둘", &chamchi());
    lib.refresh("tuna/aa").unwrap();
    assert_eq!(info(&lib, "tuna/aa", "주제").behind, 2);
    assert_eq!(info(&lib, "tuna/aa", "main").behind, 0);
    // 지금 브랜치("주제")는 기본 브랜치가 앞서 가도 그대로 보인다
    assert!(bundle_titles(&lib, "tuna/aa").is_empty());
}

#[test]
fn first_publish_shows_the_current_branch() {
    let remotes = Remotes::new();
    remotes.create_empty("tuna", "my-aa");
    let data = tempfile::tempdir().unwrap();
    let lib = remotes.open(data.path(), me());
    let key = lib.create_local("내 AA").unwrap().key;
    lib.create_branch(&key, "주제", false).unwrap();
    lib.edit(&key, create_bundle("주제 묶음")).unwrap();
    let creds = Credentials::new("tuna", 7, "t");
    let info = lib.first_publish(&key, &creds, "my-aa", "").unwrap();
    assert_eq!(info.branch, "주제");
    assert_eq!(info.title, "내 AA");
    assert!(info.editable && info.dirty, "{info:?}");
    assert_eq!(bundle_titles(&lib, "tuna/my-aa"), ["주제 묶음"]);
    let store = local_store(data.path(), "tuna/my-aa");
    let tip = store.tip("refs/aalib/draft/주제").unwrap().unwrap();
    assert_eq!(
        lib.with_index(|i| i.indexed_commit("tuna/my-aa").unwrap()),
        Some(tip.to_string())
    );
}

#[test]
fn adopting_a_branch_that_clashes_with_a_local_one_is_skipped() {
    let (remotes, data, lib) = mine();
    lib.create_branch("tuna/aa", "주제", false).unwrap();
    lib.create_branch("tuna/aa", "Topic/하나", false).unwrap();
    // 다른 컴퓨터가 같은 앞머리나 대소문자만 다른 이름으로 올린 내 브랜치
    let sig = noreply_signature("tuna", 7);
    for b in ["주제/하나", "topic"] {
        remotes.add_bundle_on("tuna", "aa", b, b, &sig);
    }
    remotes.add_bundle_on("tuna", "aa", "따로", "따로", &sig);
    let out = lib.refresh("tuna/aa").unwrap();
    assert_eq!(
        out.notes,
        [RefreshNote::Adopted {
            branch: "따로".into()
        }]
    );
    let store = local_store(data.path(), "tuna/aa");
    for r in ["refs/heads/주제/하나", "refs/aalib/pushed/주제/하나"] {
        assert_eq!(store.tip(r).unwrap(), None, "{r}");
    }
    assert!(store.tip("refs/heads/주제").unwrap().is_some());
    assert!(store.tip("refs/heads/Topic/하나").unwrap().is_some());
    // 다음 새로고침도 실패하지 않는다
    assert!(lib.refresh("tuna/aa").unwrap().notes.is_empty());
}

#[test]
fn delete_branch_normalizes_the_name() {
    let (_remotes, data, lib) = mine();
    let nfc = "\u{d55c}"; // 한
    let nfd = "\u{1112}\u{1161}\u{11ab}";
    lib.create_branch("tuna/aa", nfc, false).unwrap();
    assert_eq!(
        lib.delete_branch("tuna/aa", nfd),
        Err(AppError::BranchInUse)
    );
    lib.switch_branch("tuna/aa", "main").unwrap();
    lib.delete_branch("tuna/aa", nfd).unwrap();
    let store = local_store(data.path(), "tuna/aa");
    assert_eq!(store.tip(&format!("refs/heads/{nfc}")).unwrap(), None);
    assert_eq!(names(&lib, "tuna/aa"), ["main"]);
}

#[test]
fn case_only_spellings_never_touch_another_branch() {
    let (_remotes, data, lib) = mine();
    lib.create_branch("tuna/aa", "Topic", false).unwrap();
    lib.edit("tuna/aa", create_bundle("주제 쪽")).unwrap();
    lib.create_branch("tuna/aa", "Other", false).unwrap();
    lib.switch_branch("tuna/aa", "Topic").unwrap();
    let store = local_store(data.path(), "tuna/aa");
    let refs = |s: &Store| {
        [
            "refs/heads/Topic",
            "refs/aalib/draft/Topic",
            "refs/heads/Other",
            "refs/aalib/draft/Other",
            "refs/heads/main",
        ]
        .map(|r| s.tip(r).unwrap())
    };
    let before = refs(&store);
    assert!(before.iter().all(Option::is_some), "{before:?}");

    // 지금 브랜치와 기본 브랜치의 대소문자만 다른 이름
    assert_eq!(
        lib.delete_branch("tuna/aa", "topic"),
        Err(AppError::BranchInUse)
    );
    assert_eq!(
        lib.delete_branch("tuna/aa", "MAIN"),
        Err(AppError::BranchInUse)
    );
    // 지울 수 있는 브랜치의 대소문자만 다른 이름은 없는 브랜치로 본다
    assert!(matches!(
        lib.delete_branch("tuna/aa", "other"),
        Err(AppError::UnknownBranch { .. })
    ));
    // 바꾸기도 글자 그대로의 이름만 받는다
    assert!(matches!(
        lib.switch_branch("tuna/aa", "other"),
        Err(AppError::UnknownBranch { .. })
    ));
    assert_eq!(repo(&lib, "tuna/aa").branch, "Topic");
    assert_eq!(refs(&store), before);
    assert_eq!(names(&lib, "tuna/aa"), ["main", "Other", "Topic"]);
}

fn sent(key: &str, branch: &str, state: SentState) -> SentProposal {
    SentProposal {
        key: key.into(),
        branch: branch.into(),
        number: 4,
        title: "제목".into(),
        sent_at: 10,
        target_owner: "other".into(),
        target_name: "aa".into(),
        state,
        url: "https://github.com/other/aa/pull/4".into(),
        reply: Some("고마워요".into()),
    }
}

fn remote_branch(owner: &str, name: &str, branch: &str) -> RemoteBranch {
    RemoteBranch {
        owner: owner.into(),
        name: name.into(),
        branch: branch.into(),
    }
}

#[test]
fn branch_remote_rules() {
    let (remotes, _data, lib) = mine();
    remotes.add_bundle_on(
        "tuna",
        "aa",
        "공개",
        "공개 묶음",
        &noreply_signature("tuna", 7),
    );
    remotes.add_bundle_on("tuna", "aa", "남의것", "남의 묶음", &chamchi());
    lib.refresh("tuna/aa").unwrap();
    lib.create_branch("tuna/aa", "여기만", false).unwrap();
    lib.create_branch("tuna/aa", "주제", false).unwrap();
    assert_eq!(
        lib.branch_remote("tuna/aa", "주제"),
        Err(AppError::BranchInUse)
    );
    assert_eq!(
        lib.branch_remote("tuna/aa", "main"),
        Err(AppError::BranchInUse)
    );
    assert!(matches!(
        lib.branch_remote("tuna/aa", "없음"),
        Err(AppError::UnknownBranch { .. })
    ));
    assert_eq!(
        lib.branch_remote("tuna/aa", "남의것"),
        Err(AppError::BranchPublished)
    );
    assert_eq!(lib.branch_remote("tuna/aa", "여기만"), Ok(None));
    // 내 저장소의 올라간 브랜치는 그 저장소에서 지운다
    assert_eq!(
        lib.branch_remote("tuna/aa", "공개"),
        Ok(Some(remote_branch("tuna", "aa", "공개")))
    );

    // 남의 저장소의 내 브랜치는 내 사본에서 지운다
    let (_remotes, _data, lib) = with_fork(&["고침"]);
    assert_eq!(
        lib.branch_remote("other/aa", "고침"),
        Ok(Some(remote_branch("tuna", "aa", "고침")))
    );
}

#[test]
fn delete_published_branch_removes_tracking_ref_and_drafts() {
    let (remotes, data, lib) = with_fork(&["고침"]);
    lib.switch_branch("other/aa", "고침").unwrap();
    lib.edit("other/aa", create_bundle("게시하지 않은 것"))
        .unwrap();
    let store = local_store(data.path(), "other/aa");
    let head = store.tip("refs/heads/고침").unwrap().unwrap();
    store.force_ref("refs/aalib/brought/고침", head).unwrap();
    lib.switch_branch("other/aa", "main").unwrap();
    let before_origin = store.refs_under("refs/remotes/origin/").unwrap();
    // GitHub에서 지운 뒤
    remotes.delete_branch("tuna", "aa", "고침");
    lib.delete_published_branch("other/aa", "고침").unwrap();
    for r in [
        "refs/heads/고침",
        "refs/aalib/draft/고침",
        "refs/aalib/brought/고침",
        "refs/aalib/pushed/고침",
        "refs/remotes/fork/고침",
    ] {
        assert_eq!(store.tip(r).unwrap(), None, "{r}");
    }
    assert_eq!(
        store.refs_under("refs/remotes/origin/").unwrap(),
        before_origin
    );
    assert_eq!(names(&lib, "other/aa"), ["main"]);
    // 지운 뒤에는 원격에도 이 컴퓨터에도 없는 브랜치다
    assert!(matches!(
        lib.delete_published_branch("other/aa", "고침"),
        Err(AppError::UnknownBranch { .. })
    ));
}

#[test]
fn delete_published_branch_refuses_what_delete_branch_refuses() {
    let (remotes, _data, lib) = mine();
    remotes.add_bundle_on("tuna", "aa", "남의것", "남의 묶음", &chamchi());
    lib.refresh("tuna/aa").unwrap();
    lib.create_branch("tuna/aa", "주제", false).unwrap();
    assert_eq!(
        lib.delete_published_branch("tuna/aa", "주제"),
        Err(AppError::BranchInUse)
    );
    assert_eq!(
        lib.delete_published_branch("tuna/aa", "main"),
        Err(AppError::BranchInUse)
    );
    assert_eq!(
        lib.delete_published_branch("tuna/aa", "남의것"),
        Err(AppError::BranchPublished)
    );
}

#[test]
fn delete_published_branch_marks_open_proposal_withdrawn() {
    let (_remotes, _data, lib) = with_fork(&["고침", "끝남"]);
    lib.record_sent(sent("other/aa", "고침", SentState::Open))
        .unwrap();
    lib.record_sent(sent("other/aa", "끝남", SentState::Accepted))
        .unwrap();
    lib.delete_published_branch("other/aa", "고침").unwrap();
    lib.delete_published_branch("other/aa", "끝남").unwrap();
    let mut records: Vec<_> = lib
        .sent()
        .into_iter()
        .map(|p| (p.branch, p.state, p.reply))
        .collect();
    records.sort_by(|a, b| a.0.cmp(&b.0));
    assert_eq!(
        records,
        [
            (
                "고침".to_string(),
                SentState::Withdrawn,
                Some("고마워요".to_string())
            ),
            (
                "끝남".to_string(),
                SentState::Accepted,
                Some("고마워요".to_string())
            ),
        ]
    );
}

#[test]
fn create_branch_forgets_a_settled_proposal_of_the_same_name() {
    let (_remotes, _data, lib) = mine();
    lib.record_sent(sent("tuna/aa", "주제", SentState::Withdrawn))
        .unwrap();
    lib.record_sent(sent("tuna/aa", "다른것", SentState::Declined))
        .unwrap();
    lib.create_branch("tuna/aa", "주제", false).unwrap();
    let left: Vec<_> = lib.sent().into_iter().map(|p| p.branch).collect();
    assert_eq!(left, ["다른것"]);
    assert_eq!(info(&lib, "tuna/aa", "주제").proposal, None);
}

#[test]
fn branch_remote_needs_login_when_signed_out() {
    let (remotes, _data, lib) = mine();
    remotes.add_bundle_on(
        "tuna",
        "aa",
        "공개",
        "공개 묶음",
        &noreply_signature("tuna", 7),
    );
    lib.refresh("tuna/aa").unwrap();
    lib.create_branch("tuna/aa", "여기만", false).unwrap();
    lib.switch_branch("tuna/aa", "main").unwrap();
    lib.set_me(None);
    assert_eq!(
        lib.branch_remote("tuna/aa", "공개"),
        Err(AppError::LoginRequired)
    );
    assert_eq!(lib.branch_remote("tuna/aa", "여기만"), Ok(None));
}
