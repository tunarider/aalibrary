//! 서랍: 폴더, 요약, 다른 서랍으로 옮기기, 순서, 지우기.
//! 원격은 file:// bare 저장소다.

use aa_app::{
    AppError, DrawerSummary, EditOp, Library, Me, MergedRepo, ProfileId, RenamedBranch, RepoInfo,
    delete_profile, load_settings, profile_dir, save_settings,
};
use aa_format::*;
use aa_git::{Signature, Store, noreply_signature};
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

fn create_bundle(title: &str) -> EditOp {
    EditOp::CreateBundle {
        parent: None,
        title: title.into(),
    }
}

/// 원격들과 데이터 폴더 하나.
struct Env {
    remotes: tempfile::TempDir,
    data: tempfile::TempDir,
}

impl Env {
    fn new() -> Env {
        aa_git::isolate_from_user_config().unwrap();
        Env {
            remotes: tempfile::tempdir().unwrap(),
            data: tempfile::tempdir().unwrap(),
        }
    }

    fn remote_path(&self, owner: &str, name: &str) -> PathBuf {
        self.remotes
            .path()
            .join(owner.to_lowercase())
            .join(format!("{}.git", name.to_lowercase()))
    }

    /// `main`에 스냅샷 하나가 있는 원격.
    fn create_remote(&self, owner: &str, name: &str) {
        let path = self.remote_path(owner, name);
        std::fs::create_dir_all(&path).unwrap();
        let store = Store::init_bare(&path).unwrap();
        store.set_head("refs/heads/main").unwrap();
        store
            .commit_snapshot("refs/heads/main", &[], &snapshot(), &chamchi(), "시험")
            .unwrap();
    }

    fn dir(&self, id: &ProfileId) -> PathBuf {
        profile_dir(self.data.path(), id)
    }

    fn open(&self, id: &ProfileId, me: Option<Me>) -> Library {
        let root = self.remotes.path().to_path_buf();
        Library::open_with(
            &self.dir(id),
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

    fn anon(&self) -> Library {
        self.open(&ProfileId::Anon, None)
    }

    fn u7(&self) -> Library {
        self.open(&ProfileId::User(7), me())
    }
}

fn repo(lib: &Library, key: &str) -> RepoInfo {
    lib.repos()
        .unwrap()
        .into_iter()
        .find(|r| r.key == key)
        .unwrap_or_else(|| panic!("{key} 없음"))
}

fn keys(lib: &Library) -> Vec<String> {
    lib.entries().into_iter().map(|e| e.key).collect()
}

fn titles(lib: &Library, key: &str) -> Vec<String> {
    let mut t: Vec<String> = lib
        .children(key, None)
        .unwrap()
        .bundles
        .into_iter()
        .map(|b| b.title)
        .collect();
    t.sort();
    t
}

fn branch_names(lib: &Library, key: &str) -> Vec<String> {
    lib.branches(key)
        .unwrap()
        .into_iter()
        .map(|b| b.name)
        .collect()
}

fn repo_dir(drawer: &Path, key: &str) -> PathBuf {
    let rest = key.to_lowercase();
    let (owner, name) = rest.split_once('/').unwrap();
    drawer.join(format!("repos/{owner}/{name}.git"))
}

const OTHER: &str = "other/aa";

#[test]
fn profile_dirs() {
    assert_eq!(ProfileId::Anon.dir_name(), "anon");
    assert_eq!(ProfileId::User(7).dir_name(), "u7");
    assert_eq!(ProfileId::parse("anon"), Some(ProfileId::Anon));
    assert_eq!(ProfileId::parse("u7"), Some(ProfileId::User(7)));
    for bad in [
        "../x", "", "u", "u+7", "u07", "u-1", "U7", "anon/", "u7x", "x",
    ] {
        assert_eq!(ProfileId::parse(bad), None, "{bad:?}");
    }
    assert_eq!(
        profile_dir(Path::new("/d"), &ProfileId::User(7)),
        Path::new("/d/profiles/u7")
    );
    assert_eq!(
        profile_dir(Path::new("/d"), &ProfileId::Anon),
        Path::new("/d/profiles/anon")
    );
}

#[test]
fn settings_round_trip_at_any_path() {
    let env = Env::new();
    let path = env.data.path().join("settings.json");
    assert_eq!(load_settings(&path).unwrap(), serde_json::json!({}));
    save_settings(&path, &serde_json::json!({"font": "a"})).unwrap();
    assert_eq!(
        load_settings(&path).unwrap(),
        serde_json::json!({"font": "a"})
    );
    assert!(save_settings(&path, &serde_json::json!([1])).is_err());
}

#[test]
fn view_state_lives_in_the_drawer() {
    let env = Env::new();
    let anon = env.anon();
    let u7 = env.u7();
    assert_eq!(anon.view_state().unwrap(), serde_json::json!({}));
    anon.set_view_state(&serde_json::json!({"tabs": [1]}))
        .unwrap();
    assert_eq!(u7.view_state().unwrap(), serde_json::json!({}));
    assert!(env.dir(&ProfileId::Anon).join("view.json").exists());
    assert!(!env.data.path().join("view.json").exists());
    drop(anon);
    assert_eq!(
        env.anon().view_state().unwrap(),
        serde_json::json!({"tabs": [1]})
    );
}

#[test]
fn drawers_do_not_see_each_other() {
    let env = Env::new();
    env.create_remote("other", "aa");
    let anon = env.anon();
    let u7 = env.u7();
    anon.subscribe(OTHER).unwrap();
    assert_eq!(keys(&anon), [OTHER]);
    assert!(u7.repos().unwrap().is_empty());
    assert!(repo_dir(&env.dir(&ProfileId::Anon), OTHER).exists());
    assert!(!repo_dir(&env.dir(&ProfileId::User(7)), OTHER).exists());
}

#[test]
fn summary_counts_what_would_be_lost() {
    let env = Env::new();
    env.create_remote("other", "aa");
    let anon = env.anon();
    assert_eq!(
        anon.drawer_summary().unwrap(),
        DrawerSummary {
            repos: 0,
            dirty_branches: 0,
            unpublished_branches: 0,
            unlinked_repos: 0
        }
    );
    anon.create_local("로컬").unwrap();
    anon.subscribe(OTHER).unwrap();
    anon.create_branch(OTHER, "고침", false).unwrap();
    anon.edit(OTHER, create_bundle("고친 묶음")).unwrap();
    assert_eq!(
        anon.drawer_summary().unwrap(),
        DrawerSummary {
            repos: 2,
            dirty_branches: 1,
            unpublished_branches: 1,
            unlinked_repos: 1
        }
    );
}

#[test]
fn summary_skips_a_repo_it_cannot_open() {
    let env = Env::new();
    env.create_remote("other", "aa");
    let anon = env.anon();
    let broken = anon.create_local("깨진 것").unwrap().key;
    anon.create_local("로컬").unwrap();
    anon.subscribe(OTHER).unwrap();
    anon.create_branch(OTHER, "고침", false).unwrap();
    anon.edit(OTHER, create_bundle("고친 묶음")).unwrap();
    anon.edit(&broken, create_bundle("잃을 묶음")).unwrap();
    // 저장소 폴더를 열 수 없게 한다(같은 이름의 파일로 바꾼다)
    let dir = repo_dir(&env.dir(&ProfileId::Anon), &broken);
    std::fs::remove_dir_all(&dir).unwrap();
    std::fs::write(&dir, b"x").unwrap();
    assert_eq!(
        anon.drawer_summary().unwrap(),
        DrawerSummary {
            repos: 3,
            dirty_branches: 1,
            unpublished_branches: 1,
            unlinked_repos: 2
        }
    );
}

#[test]
fn adopt_moves_repos_with_branches_and_changes() {
    let env = Env::new();
    env.create_remote("other", "aa");
    let anon = env.anon();
    anon.subscribe(OTHER).unwrap();
    anon.create_branch(OTHER, "고침", false).unwrap();
    anon.edit(OTHER, create_bundle("고친 묶음")).unwrap();
    anon.set_can_push(OTHER, Some(true)).unwrap();
    let fork = aa_app::parse_address("tuna/aa").unwrap();
    anon.set_fork(OTHER, Some(&fork)).unwrap();
    let local = anon.create_local("로컬").unwrap().key;
    let u7 = env.u7();

    let report = u7.adopt_from(&anon, None).unwrap();
    let mut moved = report.moved.clone();
    moved.sort();
    let mut want = vec![OTHER.to_string(), local.clone()];
    want.sort();
    assert_eq!(moved, want);
    assert!(report.merged.is_empty());
    assert!(anon.repos().unwrap().is_empty());
    assert!(!repo_dir(&env.dir(&ProfileId::Anon), OTHER).exists());
    assert!(anon.with_index(|i| i.repos().unwrap()).is_empty());

    // 등록 항목은 옮기되 쓸 권한과 사본은 이 계정에서 다시 확인한다
    let entry = u7.entries().into_iter().find(|e| e.key == OTHER).unwrap();
    assert_eq!(entry.can_push, None);
    assert_eq!(entry.fork, None);
    assert_eq!(entry.current, "고침");
    let r = u7.switch_branch(OTHER, "고침").unwrap();
    assert!(r.dirty, "{r:?}");
    assert_eq!(titles(&u7, OTHER), ["고친 묶음"]);
    assert!(
        u7.search("고친 묶음", 10)
            .unwrap()
            .iter()
            .any(|h| h.repo_key == OTHER),
    );
    assert_eq!(titles(&u7, &local), Vec::<String>::new());
    assert_eq!(repo(&u7, &local).title, "로컬");

    // 다시 열어도 그대로다
    drop(u7);
    drop(anon);
    assert!(env.anon().entries().is_empty());
    let u7 = env.u7();
    assert_eq!(u7.entries().len(), 2);
    assert!(repo(&u7, OTHER).dirty);
}

#[test]
fn adopting_my_own_repo_makes_it_owned() {
    let env = Env::new();
    env.create_remote("tuna", "aa");
    let anon = env.anon();
    anon.subscribe("tuna/aa").unwrap();
    assert!(!repo(&anon, "tuna/aa").owned);
    assert!(!repo(&anon, "tuna/aa").editable);
    let u7 = env.u7();
    let report = u7.adopt_from(&anon, None).unwrap();
    assert_eq!(report.moved, ["tuna/aa"]);
    u7.refresh("tuna/aa").unwrap();
    let r = repo(&u7, "tuna/aa");
    assert!(r.owned && r.editable, "{r:?}");
}

#[test]
fn adopted_own_repo_is_editable_before_any_refresh() {
    let env = Env::new();
    env.create_remote("tuna", "aa");
    let anon = env.anon();
    anon.subscribe("tuna/aa").unwrap();
    let u7 = env.u7();
    assert_eq!(u7.adopt_from(&anon, None).unwrap().moved, ["tuna/aa"]);
    let r = repo(&u7, "tuna/aa");
    assert!(r.owned && r.editable, "{r:?}");
    let store = Store::open(&repo_dir(&env.dir(&ProfileId::User(7)), "tuna/aa")).unwrap();
    assert_eq!(
        store.tip("refs/heads/main").unwrap(),
        store.tip("refs/remotes/origin/main").unwrap()
    );
}

#[test]
fn adopted_foreign_repo_gets_no_default_head() {
    let env = Env::new();
    env.create_remote("other", "aa");
    let anon = env.anon();
    anon.subscribe(OTHER).unwrap();
    let u7 = env.u7();
    assert_eq!(u7.adopt_from(&anon, None).unwrap().moved, [OTHER]);
    assert!(!repo(&u7, OTHER).editable);
    let store = Store::open(&repo_dir(&env.dir(&ProfileId::User(7)), OTHER)).unwrap();
    assert_eq!(store.tip("refs/heads/main").unwrap(), None);
}

#[test]
fn adopt_merges_into_existing_repo() {
    let env = Env::new();
    env.create_remote("other", "aa");
    let anon = env.anon();
    anon.subscribe(OTHER).unwrap();
    anon.create_branch(OTHER, "고침", false).unwrap();
    anon.edit(OTHER, create_bundle("anon 묶음")).unwrap();
    let u7 = env.u7();
    u7.subscribe(OTHER).unwrap();
    u7.create_branch(OTHER, "고침", false).unwrap();
    u7.edit(OTHER, create_bundle("u7 묶음")).unwrap();

    let report = u7.adopt_from(&anon, None).unwrap();
    assert!(report.moved.is_empty());
    assert_eq!(
        report.merged,
        [MergedRepo {
            key: OTHER.into(),
            branches: vec![RenamedBranch {
                from: "고침".into(),
                to: "고침-로그인전".into()
            }]
        }]
    );
    let names = branch_names(&u7, OTHER);
    assert!(names.contains(&"고침".to_string()), "{names:?}");
    assert!(names.contains(&"고침-로그인전".to_string()), "{names:?}");
    // 지금 브랜치는 그대로다
    assert_eq!(repo(&u7, OTHER).branch, "고침");
    assert_eq!(titles(&u7, OTHER), ["u7 묶음"]);
    let r = u7.switch_branch(OTHER, "고침-로그인전").unwrap();
    assert!(r.dirty && r.editable, "{r:?}");
    assert_eq!(titles(&u7, OTHER), ["anon 묶음"]);
    assert!(anon.repos().unwrap().is_empty());
    assert!(!repo_dir(&env.dir(&ProfileId::Anon), OTHER).exists());
}

#[test]
fn adopt_merge_keeps_counting_suffixes() {
    let env = Env::new();
    env.create_remote("other", "aa");
    let anon = env.anon();
    anon.subscribe(OTHER).unwrap();
    anon.create_branch(OTHER, "고침", false).unwrap();
    anon.edit(OTHER, create_bundle("anon 묶음")).unwrap();
    let u7 = env.u7();
    u7.subscribe(OTHER).unwrap();
    u7.create_branch(OTHER, "고침", false).unwrap();
    u7.create_branch(OTHER, "고침-로그인전", false).unwrap();
    let report = u7.adopt_from(&anon, None).unwrap();
    assert_eq!(
        report.merged[0].branches,
        [RenamedBranch {
            from: "고침".into(),
            to: "고침-로그인전2".into()
        }]
    );
    u7.switch_branch(OTHER, "고침-로그인전2").unwrap();
    assert_eq!(titles(&u7, OTHER), ["anon 묶음"]);
}

#[test]
fn adopt_merge_skips_a_branch_that_is_already_the_same() {
    let env = Env::new();
    env.create_remote("other", "aa");
    let anon = env.anon();
    anon.subscribe(OTHER).unwrap();
    anon.create_branch(OTHER, "같음", false).unwrap();
    anon.create_branch(OTHER, "고침", false).unwrap();
    anon.edit(OTHER, create_bundle("anon 묶음")).unwrap();
    let u7 = env.u7();
    u7.subscribe(OTHER).unwrap();
    u7.create_branch(OTHER, "같음", false).unwrap();
    u7.create_branch(OTHER, "고침", false).unwrap();

    let report = u7.adopt_from(&anon, None).unwrap();
    // 끝이 같고 초안이 없는 "같음"은 가져오지 않는다. 초안이 있는 "고침"은 이름을 바꿔 가져온다
    assert_eq!(
        report.merged,
        [MergedRepo {
            key: OTHER.into(),
            branches: vec![RenamedBranch {
                from: "고침".into(),
                to: "고침-로그인전".into()
            }]
        }]
    );
    let names = branch_names(&u7, OTHER);
    assert!(names.contains(&"같음".to_string()), "{names:?}");
    assert!(!names.contains(&"같음-로그인전".to_string()), "{names:?}");
    assert!(anon.repos().unwrap().is_empty());
}

#[test]
fn adopt_only_selected_keys() {
    let env = Env::new();
    let anon = env.anon();
    let k1 = anon.create_local("하나").unwrap().key;
    let k2 = anon.create_local("둘").unwrap().key;
    let u7 = env.u7();
    let report = u7
        .adopt_from(&anon, Some(std::slice::from_ref(&k1)))
        .unwrap();
    assert_eq!(report.moved, std::slice::from_ref(&k1));
    assert_eq!(keys(&anon), [k2]);
    assert_eq!(keys(&u7), [k1]);
}

#[test]
fn move_repo_reorders_and_survives_reopen() {
    let env = Env::new();
    let lib = env.u7();
    let a = lib.create_local("가").unwrap().key;
    let b = lib.create_local("나").unwrap().key;
    let c = lib.create_local("다").unwrap().key;
    lib.move_repo(&c, Some(&a)).unwrap();
    assert_eq!(keys(&lib), [c.clone(), a.clone(), b.clone()]);
    lib.move_repo(&c, None).unwrap();
    assert_eq!(keys(&lib), [a.clone(), b.clone(), c.clone()]);
    lib.move_repo(&b, Some(&b)).unwrap();
    assert_eq!(keys(&lib), [a.clone(), b.clone(), c.clone()]);
    lib.move_repo(&a, Some(&c)).unwrap();
    assert_eq!(keys(&lib), [b.clone(), a.clone(), c.clone()]);
    assert_eq!(
        lib.move_repo("nope/x", None),
        Err(AppError::UnknownRepo {
            key: "nope/x".into()
        })
    );
    assert_eq!(
        lib.move_repo(&a, Some("nope/x")),
        Err(AppError::UnknownRepo {
            key: "nope/x".into()
        })
    );
    drop(lib);
    assert_eq!(keys(&env.u7()), [b, a, c]);
}

#[test]
fn delete_profile_refuses_anon_and_removes_user() {
    let env = Env::new();
    drop(env.anon());
    drop(env.u7());
    assert!(matches!(
        delete_profile(env.data.path(), &ProfileId::Anon),
        Err(AppError::Internal { .. })
    ));
    assert!(env.dir(&ProfileId::Anon).exists());
    assert!(env.dir(&ProfileId::User(7)).exists());
    delete_profile(env.data.path(), &ProfileId::User(7)).unwrap();
    assert!(!env.dir(&ProfileId::User(7)).exists());
    assert!(env.dir(&ProfileId::Anon).exists());
    assert_eq!(delete_profile(env.data.path(), &ProfileId::User(7)), Ok(()));
}
