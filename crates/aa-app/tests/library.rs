use aa_app::{
    AppError, DamageReason, EntryView, HitKind, ItemKind, Library, RefreshOutcome, RepoInfo,
};
use aa_format::*;
use aa_git::{Oid, Signature, Store, noreply_signature};
use std::path::{Path, PathBuf};

const REF: &str = "refs/heads/main";

fn sig() -> Signature {
    noreply_signature("chamchi", 4242)
}

fn id(prefix: &str, n: usize) -> String {
    format!("{prefix}{n:0>width$}", width = 10 - prefix.len())
}

fn aa(n: usize) -> Entry {
    Entry::Aa(Aa {
        id: id("a", n),
        title: Some(format!("AA{n}")),
        tags: vec![],
        body: format!("본문{n}"),
        extra: Extra::new(),
    })
}

fn bundle(n: usize, aa_numbers: &[usize]) -> Bundle {
    Bundle {
        meta: BundleMeta {
            format: 1,
            id: id("b", n),
            title: format!("묶음{n}"),
            parent: Some(id("f", 1)),
            tags: vec![],
            source: None,
            extra: Extra::new(),
        },
        entries: aa_numbers.iter().map(|&i| aa(i)).collect(),
    }
}

fn folder() -> Folder {
    Folder {
        id: id("f", 1),
        name: "폴더".into(),
        parent: None,
        extra: Extra::new(),
    }
}

fn snapshot(bundles: Vec<Bundle>) -> Snapshot {
    Snapshot {
        manifest: Manifest::new("서고"),
        folders: vec![folder()],
        bundles,
    }
}

/// 시험용 원격들이 들어 있는 임시 폴더. `<owner>/<name>.git`.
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

    /// 빈 원격.
    fn create(&self, owner: &str, name: &str) -> Store {
        let path = self.path(owner, name);
        std::fs::create_dir_all(&path).unwrap();
        let store = Store::init_bare(&path).unwrap();
        store.set_head(REF).unwrap();
        store
    }

    fn open_library(&self, data_dir: &Path) -> Library {
        let root = self.root.path().to_path_buf();
        Library::open_with(
            data_dir,
            None,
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

fn commit(store: &Store, prev: Option<Oid>, s: &Snapshot) -> Oid {
    let parents: Vec<Oid> = prev.into_iter().collect();
    store
        .commit_snapshot(REF, &parents, s, &sig(), "시험")
        .unwrap()
}

struct Fixture {
    remotes: Remotes,
    data: tempfile::TempDir,
    lib: Library,
}

fn fixture() -> Fixture {
    let remotes = Remotes::new();
    let data = tempfile::tempdir().unwrap();
    let lib = remotes.open_library(data.path());
    Fixture { remotes, data, lib }
}

fn repo_keys(lib: &Library) -> Vec<String> {
    lib.with_index(|i| i.repos().unwrap())
        .into_iter()
        .map(|r| r.key)
        .collect()
}

fn item_count(lib: &Library, key: &str, bundle: &str) -> usize {
    lib.with_index(|i| i.items(key, bundle).unwrap().len())
}

/// `repos/` 아래에 남은 것의 이름들(재귀).
fn leftovers(data: &Path) -> Vec<String> {
    fn walk(dir: &Path, out: &mut Vec<String>) {
        let Ok(rd) = std::fs::read_dir(dir) else {
            return;
        };
        for e in rd {
            let p = e.unwrap().path();
            out.push(p.display().to_string());
            if p.is_dir() {
                walk(&p, out);
            }
        }
    }
    let mut out = Vec::new();
    walk(&data.join("repos"), &mut out);
    out
}

#[test]
fn subscribe_indexes_the_repository() {
    let f = fixture();
    let remote = f.remotes.create("owner", "name");
    commit(&remote, None, &snapshot(vec![bundle(1, &[1, 2])]));

    let entry = f.lib.subscribe("owner/name").unwrap();
    assert_eq!(entry.key, "owner/name");

    let entries = f.lib.entries();
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0].format, Some(1));
    assert_eq!(entries[0].last_error, None);
    assert!(entries[0].refreshed_at.is_some());
    assert!(f.data.path().join("repos/owner/name.git").is_dir());
    assert!(
        leftovers(f.data.path())
            .iter()
            .all(|p| !p.ends_with(".tmp"))
    );
    assert_eq!(repo_keys(&f.lib), ["owner/name"]);
    assert_eq!(item_count(&f.lib, "owner/name", &id("b", 1)), 2);
}

#[test]
fn repo_info_of_reads_one_repo_like_repos() {
    let f = fixture();
    let remote = f.remotes.create("owner", "name");
    commit(&remote, None, &snapshot(vec![bundle(1, &[1])]));
    f.lib.subscribe("owner/name").unwrap();
    f.remotes.create("owner", "empty");
    f.lib.subscribe("owner/empty").unwrap();
    let local = f.lib.create_local("내 AA").unwrap().key;
    let all = f.lib.repos().unwrap();
    for key in ["owner/name", "owner/empty", local.as_str()] {
        let one = f.lib.repo_info_of(key).unwrap();
        assert_eq!(Some(&one), all.iter().find(|r| r.key == key));
    }
    assert_eq!(
        f.lib.repo_info_of("no/such"),
        Err(AppError::UnknownRepo {
            key: "no/such".into()
        })
    );
}

#[test]
fn subscribe_twice_is_already_added() {
    let f = fixture();
    let remote = f.remotes.create("owner", "name");
    commit(&remote, None, &snapshot(vec![bundle(1, &[1])]));
    f.lib.subscribe("owner/name").unwrap();
    assert_eq!(
        f.lib.subscribe("Owner/Name"),
        Err(AppError::AlreadyAdded {
            key: "owner/name".into()
        })
    );
    assert_eq!(f.lib.entries().len(), 1);
}

#[test]
fn subscribe_to_missing_remote_leaves_nothing() {
    let f = fixture();
    assert!(f.lib.subscribe("owner/missing").is_err());
    assert!(f.lib.entries().is_empty());
    assert_eq!(leftovers(f.data.path()), Vec::<String>::new());
    assert!(repo_keys(&f.lib).is_empty());
}

#[test]
fn subscribe_to_non_aa_repository_is_rejected() {
    let f = fixture();
    let remote = f.remotes.create("owner", "plain");
    remote
        .commit_raw_files(
            REF,
            &[],
            &[("README.md", b"hello".as_slice())],
            &sig(),
            "readme",
        )
        .unwrap();
    assert_eq!(f.lib.subscribe("owner/plain"), Err(AppError::NotAaRepo));
    assert!(f.lib.entries().is_empty());
    assert_eq!(leftovers(f.data.path()), Vec::<String>::new());
    assert!(repo_keys(&f.lib).is_empty());
}

#[test]
fn subscribe_to_empty_remote_is_accepted() {
    let f = fixture();
    f.remotes.create("owner", "empty");
    let entry = f.lib.subscribe("owner/empty").unwrap();
    assert_eq!(entry.format, None);
    assert_eq!(f.lib.entries().len(), 1);
    assert!(f.data.path().join("repos/owner/empty.git").is_dir());
    assert!(repo_keys(&f.lib).is_empty());
}

#[test]
fn refresh_picks_up_changes() {
    let f = fixture();
    let remote = f.remotes.create("owner", "name");
    let c1 = commit(&remote, None, &snapshot(vec![bundle(1, &[1, 2])]));
    f.lib.subscribe("owner/name").unwrap();

    commit(&remote, Some(c1), &snapshot(vec![bundle(1, &[1, 2, 3])]));
    assert_eq!(
        f.lib.refresh("owner/name").unwrap(),
        RefreshOutcome {
            changed: true,
            merged_conflicts: 0,
            notes: vec![],
        }
    );
    assert_eq!(item_count(&f.lib, "owner/name", &id("b", 1)), 3);
    assert_eq!(
        f.lib.refresh("owner/name").unwrap(),
        RefreshOutcome {
            changed: false,
            merged_conflicts: 0,
            notes: vec![],
        }
    );
}

#[test]
fn refresh_of_unknown_key_is_unknown_repo() {
    let f = fixture();
    assert_eq!(
        f.lib.refresh("nope/nope"),
        Err(AppError::UnknownRepo {
            key: "nope/nope".into()
        })
    );
}

#[test]
fn refresh_of_empty_remote_that_got_content() {
    let f = fixture();
    let remote = f.remotes.create("owner", "empty");
    f.lib.subscribe("owner/empty").unwrap();
    assert_eq!(
        f.lib.refresh("owner/empty").unwrap(),
        RefreshOutcome {
            changed: false,
            merged_conflicts: 0,
            notes: vec![],
        }
    );

    commit(&remote, None, &snapshot(vec![bundle(1, &[1])]));
    assert_eq!(
        f.lib.refresh("owner/empty").unwrap(),
        RefreshOutcome {
            changed: true,
            merged_conflicts: 0,
            notes: vec![],
        }
    );
    assert_eq!(f.lib.entries()[0].format, Some(1));
    assert_eq!(item_count(&f.lib, "owner/empty", &id("b", 1)), 1);
}

#[test]
fn refresh_offline_keeps_content() {
    let f = fixture();
    let remote = f.remotes.create("owner", "name");
    commit(&remote, None, &snapshot(vec![bundle(1, &[1, 2])]));
    drop(remote);
    f.lib.subscribe("owner/name").unwrap();

    std::fs::remove_dir_all(f.remotes.path("owner", "name")).unwrap();
    assert!(f.lib.refresh("owner/name").is_err());
    let entries = f.lib.entries();
    assert!(entries[0].last_error.is_some());
    assert_eq!(entries[0].format, Some(1));
    assert_eq!(item_count(&f.lib, "owner/name", &id("b", 1)), 2);
}

#[test]
fn refresh_with_damaged_bundle_keeps_previous_state() {
    let f = fixture();
    let remote = f.remotes.create("owner", "name");
    let good = snapshot(vec![bundle(1, &[1, 2])]);
    let c1 = commit(&remote, None, &good);
    f.lib.subscribe("owner/name").unwrap();

    // 묶음 파일의 3번째 줄을 깨뜨린 커밋.
    let manifest = serialize_manifest(&good.manifest).unwrap();
    let folders = serialize_folders(&good.folders).unwrap();
    let text = serialize_bundle(&good.bundles[0]).unwrap();
    let mut lines: Vec<&str> = text.lines().collect();
    assert!(lines.len() >= 3);
    lines[2] = "{ not json";
    let broken = lines.join("\n") + "\n";
    let path = bundle_path(&id("b", 1));
    let c2 = remote
        .commit_raw_files(
            REF,
            &[c1],
            &[
                ("aa-repo.json", manifest.as_bytes()),
                ("folders.jsonl", folders.as_bytes()),
                (path.as_str(), broken.as_bytes()),
            ],
            &sig(),
            "깨짐",
        )
        .unwrap();

    assert_eq!(
        f.lib.refresh("owner/name"),
        Err(AppError::Damaged {
            file: path.clone(),
            line: Some(3),
            reason: DamageReason::Json
        })
    );
    assert!(matches!(
        f.lib.entries()[0].last_error,
        Some(AppError::Damaged { .. })
    ));
    assert_eq!(item_count(&f.lib, "owner/name", &id("b", 1)), 2);

    // 원격을 고친 커밋.
    commit(&remote, Some(c2), &good);
    assert!(f.lib.refresh("owner/name").is_ok());
    assert_eq!(f.lib.entries()[0].last_error, None);
    assert_eq!(item_count(&f.lib, "owner/name", &id("b", 1)), 2);
}

#[test]
fn reopen_rebuilds_a_deleted_index() {
    let remotes = Remotes::new();
    let data = tempfile::tempdir().unwrap();
    let remote = remotes.create("owner", "name");
    commit(&remote, None, &snapshot(vec![bundle(1, &[1, 2])]));
    {
        let lib = remotes.open_library(data.path());
        lib.subscribe("owner/name").unwrap();
    }
    std::fs::remove_file(data.path().join("index.sqlite")).unwrap();

    let lib = remotes.open_library(data.path());
    assert_eq!(repo_keys(&lib), ["owner/name"]);
    assert_eq!(item_count(&lib, "owner/name", &id("b", 1)), 2);
    assert_eq!(lib.entries()[0].last_error, None);
}

#[test]
fn open_removes_stale_tmp_folders() {
    let remotes = Remotes::new();
    let data = tempfile::tempdir().unwrap();
    let stale = data.path().join("repos/owner/name.git.tmp");
    std::fs::create_dir_all(&stale).unwrap();
    std::fs::write(stale.join("junk"), "x").unwrap();
    let _lib = remotes.open_library(data.path());
    assert!(!stale.exists());
}

#[test]
fn unsubscribe_removes_everything() {
    let f = fixture();
    let remote = f.remotes.create("owner", "name");
    commit(&remote, None, &snapshot(vec![bundle(1, &[1])]));
    f.lib.subscribe("owner/name").unwrap();

    f.lib.unsubscribe("owner/name").unwrap();
    assert!(f.lib.entries().is_empty());
    assert!(repo_keys(&f.lib).is_empty());
    assert!(!f.data.path().join("repos/owner/name.git").exists());
    assert_eq!(
        f.lib.unsubscribe("owner/name"),
        Err(AppError::UnknownRepo {
            key: "owner/name".into()
        })
    );
}

#[test]
fn library_is_send_and_sync() {
    fn assert<T: Send + Sync>() {}
    assert::<Library>();
}

#[test]
fn hand_edited_entry_never_touches_paths_outside_the_data_folder() {
    let remotes = Remotes::new();
    let outer = tempfile::tempdir().unwrap();
    let data = outer.path().join("data");
    std::fs::create_dir_all(&data).unwrap();
    std::fs::write(outer.path().join("keep.txt"), "x").unwrap();
    std::fs::write(
        data.join("library.json"),
        r#"{"version":2,"repos":[{"key":"../../x","owner":"..","name":"x","added_at":1,"refreshed_at":null,"format":null,"last_error":null,"default_branch":"main","current":"main","can_push":null,"fork":null}]}"#,
    )
    .unwrap();
    let names = |dir: &Path| {
        let mut v: Vec<_> = std::fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        v.sort();
        v
    };
    let outer_before = names(outer.path());

    let lib = remotes.open_library(&data);
    let entries = lib.entries();
    assert_eq!(entries.len(), 1);
    assert!(matches!(
        entries[0].last_error,
        Some(AppError::Internal { .. })
    ));
    assert!(matches!(
        lib.refresh("../../x"),
        Err(AppError::Internal { .. })
    ));
    assert_eq!(lib.unsubscribe("../../x"), Ok(()));
    assert!(lib.entries().is_empty());
    assert_eq!(names(outer.path()), outer_before);
    assert!(outer.path().join("keep.txt").exists());
}

// ---- 화면에 넘기는 조회와 설정 ----

const FACE_BODY: &str = "  (^_^)\n /|  |\\\n";

/// 폴더 `やる夫系` > `やる夫`, 그 안의 묶음 `基本`(구획, AA 둘), 최상위의 묶음 `雑`.
fn tree_snapshot() -> Snapshot {
    let folder = |n: usize, name: &str, parent: Option<usize>| Folder {
        id: id("f", n),
        name: name.into(),
        parent: parent.map(|p| id("f", p)),
        extra: Extra::new(),
    };
    let basic = Bundle {
        meta: BundleMeta {
            format: 1,
            id: id("b", 1),
            title: "基本".into(),
            parent: Some(id("f", 2)),
            tags: vec![],
            source: Some("https://example.com".into()),
            extra: Extra::new(),
        },
        entries: vec![
            Entry::Section(Section {
                id: id("s", 1),
                title: "表情".into(),
                extra: Extra::new(),
            }),
            Entry::Aa(Aa {
                id: id("a", 1),
                title: Some("기본 정면".into()),
                tags: vec!["웃음".into()],
                body: FACE_BODY.into(),
                extra: Extra::new(),
            }),
            Entry::Aa(Aa {
                id: id("a", 2),
                title: None,
                tags: vec![],
                body: "제목 없음\n".into(),
                extra: Extra::new(),
            }),
        ],
    };
    let misc = Bundle {
        meta: BundleMeta {
            format: 1,
            id: id("b", 2),
            title: "雑".into(),
            parent: None,
            tags: vec![],
            source: None,
            extra: Extra::new(),
        },
        entries: vec![Entry::Aa(Aa {
            id: id("a", 3),
            title: Some("낙서".into()),
            tags: vec![],
            body: "x\n".into(),
            extra: Extra::new(),
        })],
    };
    Snapshot {
        manifest: Manifest::new("やる夫 서고"),
        folders: vec![folder(1, "やる夫系", None), folder(2, "やる夫", Some(1))],
        bundles: vec![basic, misc],
    }
}

fn subscribed_tree() -> (Fixture, Store, Oid) {
    let f = fixture();
    let remote = f.remotes.create("owner", "name");
    let c = commit(&remote, None, &tree_snapshot());
    f.lib.subscribe("owner/name").unwrap();
    (f, remote, c)
}

fn names(folders: &[aa_app::FolderInfo]) -> Vec<&str> {
    folders.iter().map(|f| f.name.as_str()).collect()
}

#[test]
fn repos_reports_title_and_flags() {
    let (f, remote, _) = subscribed_tree();
    drop(remote);
    f.remotes.create("owner", "empty");
    f.lib.subscribe("owner/empty").unwrap();

    let repos = f.lib.repos().unwrap();
    assert_eq!(repos.len(), 2);
    assert_eq!(repos[0].key, "owner/name");
    assert_eq!(repos[0].title, "やる夫 서고");
    assert!(!repos[0].empty);
    assert!(!repos[0].needs_app_update);
    assert!(repos[0].refreshed_at.is_some());
    assert_eq!(repos[1].key, "owner/empty");
    assert_eq!(repos[1].title, "empty");
    assert!(repos[1].empty);
    assert!(!repos[1].needs_app_update);
}

/// 이 앱이 아는 것보다 높은 형식의 매니페스트 한 줄.
fn newer_manifest() -> String {
    let text = serialize_manifest(&Manifest::new("새 서고")).unwrap();
    let mut v: serde_json::Value = serde_json::from_str(text.trim()).unwrap();
    v["format"] = serde_json::json!(FORMAT + 1);
    format!("{v}\n")
}

/// 매니페스트만 든, 더 새로운 형식의 커밋.
fn commit_newer(store: &Store, prev: Option<Oid>) -> Oid {
    let parents: Vec<Oid> = prev.into_iter().collect();
    let manifest = newer_manifest();
    store
        .commit_raw_files(
            REF,
            &parents,
            &[("aa-repo.json", manifest.as_bytes())],
            &sig(),
            "새 형식",
        )
        .unwrap()
}

#[test]
fn subscribe_to_newer_format_needs_app_update_and_leaves_nothing() {
    let f = fixture();
    let remote = f.remotes.create("owner", "newer");
    commit_newer(&remote, None);
    assert_eq!(
        f.lib.subscribe("owner/newer"),
        Err(AppError::NeedsAppUpdate)
    );
    assert!(f.lib.entries().is_empty());
    assert_eq!(leftovers(f.data.path()), Vec::<String>::new());
    assert!(repo_keys(&f.lib).is_empty());
}

#[test]
fn refresh_to_newer_format_keeps_content_and_flags_update() {
    let (f, remote, c1) = subscribed_tree();
    commit_newer(&remote, Some(c1));
    assert_eq!(
        f.lib.refresh("owner/name"),
        Ok(RefreshOutcome {
            changed: false,
            merged_conflicts: 0,
            notes: vec![],
        })
    );
    let check = |lib: &Library| {
        let repo = lib.repos().unwrap().remove(0);
        assert!(repo.needs_app_update);
        assert_eq!(repo.last_error, None);
        assert!(!repo.empty);
        assert_eq!(repo.title, "やる夫 서고");
        assert_eq!(lib.entries()[0].format, Some(FORMAT + 1));
        // 새 커밋에는 묶음 파일이 없지만, 색인이 가리키는 옛 blob은 그대로 읽힌다.
        let view = lib.bundle("owner/name", &id("b", 1)).unwrap();
        assert_eq!(view.entries.len(), 3);
        assert_eq!(
            view.entries[1],
            EntryView::Aa {
                id: id("a", 1),
                title: Some("기본 정면".into()),
                tags: vec!["웃음".into()],
                body: FACE_BODY.into()
            }
        );
        assert_eq!(item_count(lib, "owner/name", &id("b", 1)), 3);
    };
    check(&f.lib);
    // 다시 열 때의 재색인도 같은 상태를 지킨다.
    let lib = f.remotes.open_library(f.data.path());
    check(&lib);
}

#[test]
fn reopen_after_fetching_newer_format_flags_update() {
    let (f, remote, c1) = subscribed_tree();
    commit_newer(&remote, Some(c1));
    // 받아 오기는 끝났지만 색인을 맞추기 전에 앱이 꺼진 상태를 만든다.
    let local = Store::open(&f.data.path().join("repos/owner/name.git")).unwrap();
    let url = format!("file://{}", f.remotes.path("owner", "name").display());
    local.fetch_heads(&url, "origin", None).unwrap();
    drop(local);

    let lib = f.remotes.open_library(f.data.path());
    let repo = lib.repos().unwrap().remove(0);
    assert!(repo.needs_app_update);
    assert_eq!(repo.last_error, None);
    assert_eq!(
        lib.bundle("owner/name", &id("b", 1)).unwrap().entries.len(),
        3
    );
}

#[test]
fn children_walks_the_tree() {
    let (f, _r, _) = subscribed_tree();
    let top = f.lib.children("owner/name", None).unwrap();
    assert_eq!(names(&top.folders), ["やる夫系"]);
    assert_eq!(top.bundles.len(), 1);
    assert_eq!(top.bundles[0].title, "雑");

    let mid = f.lib.children("owner/name", Some(&id("f", 1))).unwrap();
    assert_eq!(names(&mid.folders), ["やる夫"]);
    assert_eq!(mid.folders[0].parent_id, Some(id("f", 1)));
    assert!(mid.bundles.is_empty());

    let leaf = f.lib.children("owner/name", Some(&id("f", 2))).unwrap();
    assert!(leaf.folders.is_empty());
    assert_eq!(leaf.bundles.len(), 1);
    assert_eq!(leaf.bundles[0].title, "基本");
    assert_eq!(leaf.bundles[0].aa_count, 2);
    assert_eq!(
        leaf.bundles[0].source.as_deref(),
        Some("https://example.com")
    );

    assert_eq!(
        f.lib.children("nope/nope", None),
        Err(AppError::UnknownRepo {
            key: "nope/nope".into()
        })
    );
}

#[test]
fn items_lists_previews() {
    let (f, _r, _) = subscribed_tree();
    let items = f.lib.items("owner/name", &id("b", 1)).unwrap();
    assert_eq!(items.len(), 3);
    assert_eq!(items[0].kind, ItemKind::Section);
    assert_eq!(items[1].kind, ItemKind::Aa);
    assert_eq!(items[1].tags, ["웃음"]);
    assert_eq!(items[2].title, None);
}

#[test]
fn bundle_returns_bodies_in_order() {
    let (f, _r, _) = subscribed_tree();
    let view = f.lib.bundle("owner/name", &id("b", 1)).unwrap();
    assert_eq!(view.info.title, "基本");
    assert_eq!(view.info.aa_count, 2);
    assert_eq!(names(&view.folders), ["やる夫系", "やる夫"]);
    assert_eq!(view.entries.len(), 3);
    assert_eq!(
        view.entries[0],
        EntryView::Section {
            id: id("s", 1),
            title: "表情".into()
        }
    );
    assert_eq!(
        view.entries[1],
        EntryView::Aa {
            id: id("a", 1),
            title: Some("기본 정면".into()),
            tags: vec!["웃음".into()],
            body: FACE_BODY.into()
        }
    );
    assert_eq!(
        view.entries[2],
        EntryView::Aa {
            id: id("a", 2),
            title: None,
            tags: vec![],
            body: "제목 없음\n".into()
        }
    );

    let top = f.lib.bundle("owner/name", &id("b", 2)).unwrap();
    assert!(top.folders.is_empty());
}

#[test]
fn bundle_view_matches_index_after_failed_refresh() {
    let (f, remote, c1) = subscribed_tree();
    let s = tree_snapshot();
    let manifest = serialize_manifest(&s.manifest).unwrap();
    let folders = serialize_folders(&s.folders).unwrap();
    let text = serialize_bundle(&s.bundles[0]).unwrap();
    let mut lines: Vec<&str> = text.lines().collect();
    lines[2] = "{ not json";
    let broken = lines.join("\n") + "\n";
    let path = bundle_path(&id("b", 1));
    remote
        .commit_raw_files(
            REF,
            &[c1],
            &[
                ("aa-repo.json", manifest.as_bytes()),
                ("folders.jsonl", folders.as_bytes()),
                (path.as_str(), broken.as_bytes()),
            ],
            &sig(),
            "깨짐",
        )
        .unwrap();
    assert!(f.lib.refresh("owner/name").is_err());

    let view = f.lib.bundle("owner/name", &id("b", 1)).unwrap();
    assert_eq!(view.entries.len(), 3);
    assert_eq!(
        view.entries[1],
        EntryView::Aa {
            id: id("a", 1),
            title: Some("기본 정면".into()),
            tags: vec!["웃음".into()],
            body: FACE_BODY.into()
        }
    );
    let repos = f.lib.repos().unwrap();
    assert!(matches!(
        repos[0].last_error,
        Some(AppError::Damaged { .. })
    ));
}

#[test]
fn folder_returns_path_from_top() {
    let (f, _r, _) = subscribed_tree();
    let path = f.lib.folder("owner/name", &id("f", 2)).unwrap();
    assert_eq!(names(&path), ["やる夫系", "やる夫"]);
    assert!(f.lib.folder("owner/name", &id("f", 9)).unwrap().is_empty());
}

#[test]
fn unknown_bundle_and_repo() {
    let (f, _r, _) = subscribed_tree();
    assert_eq!(
        f.lib.bundle("owner/name", &id("b", 9)),
        Err(AppError::UnknownBundle {
            key: "owner/name".into(),
            bundle: id("b", 9)
        })
    );
    assert_eq!(
        f.lib.bundle("nope/nope", &id("b", 1)),
        Err(AppError::UnknownRepo {
            key: "nope/nope".into()
        })
    );
    assert_eq!(
        f.lib.items("nope/nope", &id("b", 1)),
        Err(AppError::UnknownRepo {
            key: "nope/nope".into()
        })
    );
}

#[test]
fn search_adds_context() {
    let (f, _r, _) = subscribed_tree();
    let hits = f.lib.search("웃음", 50).unwrap();
    assert_eq!(hits.len(), 1);
    let h = &hits[0];
    assert_eq!(h.kind, HitKind::Aa);
    assert_eq!(h.id, id("a", 1));
    assert_eq!(h.bundle_id, Some(id("b", 1)));
    assert_eq!(h.bundle_title.as_deref(), Some("基本"));
    assert_eq!(h.repo_title, "やる夫 서고");
    assert_eq!(names(&h.folders), ["やる夫系", "やる夫"]);

    let hits = f.lib.search("やる夫", 50).unwrap();
    let folder = hits
        .iter()
        .find(|h| h.kind == HitKind::Folder && h.title == "やる夫")
        .unwrap();
    assert_eq!(names(&folder.folders), ["やる夫系"]);

    assert!(f.lib.search("   ", 50).unwrap().is_empty());
    assert!(f.lib.search("", 50).unwrap().is_empty());
}

#[test]
fn search_drops_hits_of_unregistered_repos() {
    let (f, _r, _) = subscribed_tree();
    // 목록에서만 빼고 색인에는 남긴다.
    let path = f.data.path().join("library.json");
    let text = std::fs::read_to_string(&path).unwrap();
    let mut v: serde_json::Value = serde_json::from_str(&text).unwrap();
    v["repos"] = serde_json::json!([]);
    std::fs::write(&path, v.to_string()).unwrap();
    let lib = f.remotes.open_library(f.data.path());
    assert!(lib.search("웃음", 50).unwrap().is_empty());
}

#[test]
fn view_state_round_trip() {
    let remotes = Remotes::new();
    let data = tempfile::tempdir().unwrap();
    {
        let lib = remotes.open_library(data.path());
        assert_eq!(lib.view_state().unwrap(), serde_json::json!({}));
        lib.set_view_state(&serde_json::json!({"zoom":150}))
            .unwrap();
        assert_eq!(lib.view_state().unwrap(), serde_json::json!({"zoom":150}));
        assert!(lib.set_view_state(&serde_json::json!([1, 2])).is_err());
        assert_eq!(lib.view_state().unwrap(), serde_json::json!({"zoom":150}));
    }
    let lib = remotes.open_library(data.path());
    assert_eq!(lib.view_state().unwrap(), serde_json::json!({"zoom":150}));
    assert!(!data.path().join("view.json.tmp").exists());
}

#[test]
fn dto_json_shape() {
    use serde_json::json;
    assert_eq!(
        serde_json::to_value(EntryView::Section {
            id: "s".into(),
            title: "t".into()
        })
        .unwrap(),
        json!({"kind":"section","id":"s","title":"t"})
    );
    let (f, _r, _) = subscribed_tree();
    let repo: RepoInfo = f.lib.repos().unwrap().remove(0);
    let v = serde_json::to_value(&repo).unwrap();
    let obj = v.as_object().unwrap();
    for k in [
        "needsAppUpdate",
        "refreshedAt",
        "lastError",
        "linked",
        "owned",
        "canPush",
        "defaultBranch",
        "branch",
        "editable",
        "pending",
        "inbox",
        "empty",
    ] {
        assert!(obj.contains_key(k), "{k} 없음: {v}");
    }
    assert!(!obj.contains_key("kind"), "{v}");
    assert_eq!(obj["linked"], json!(true));
    assert_eq!(obj["editable"], json!(false));
    assert_eq!(serde_json::to_value(HitKind::Aa).unwrap(), json!("aa"));
    assert_eq!(
        serde_json::to_value(ItemKind::Section).unwrap(),
        json!("section")
    );
}

// ---- 열 때의 복구 ----

/// 데이터 폴더에서 `prefix`로 시작하는 파일 이름들.
fn files_starting_with(data: &Path, prefix: &str) -> Vec<String> {
    let mut v: Vec<String> = std::fs::read_dir(data)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .filter(|n| n.starts_with(prefix))
        .collect();
    v.sort();
    v
}

#[test]
fn open_replaces_a_corrupt_index() {
    let remotes = Remotes::new();
    let data = tempfile::tempdir().unwrap();
    let remote = remotes.create("owner", "name");
    commit(&remote, None, &snapshot(vec![bundle(1, &[1, 2])]));
    {
        let lib = remotes.open_library(data.path());
        lib.subscribe("owner/name").unwrap();
    }
    let garbage = vec![0xA5u8; 8192];
    std::fs::write(data.path().join("index.sqlite"), &garbage).unwrap();
    std::fs::write(data.path().join("index.sqlite-wal"), &garbage).unwrap();
    std::fs::write(data.path().join("index.sqlite-shm"), &garbage).unwrap();

    let lib = remotes.open_library(data.path());
    assert_eq!(repo_keys(&lib), ["owner/name"]);
    assert_eq!(item_count(&lib, "owner/name", &id("b", 1)), 2);
    assert_eq!(lib.entries()[0].last_error, None);
}

#[test]
fn open_moves_a_broken_registry_aside() {
    let remotes = Remotes::new();
    let data = tempfile::tempdir().unwrap();
    std::fs::write(data.path().join("library.json"), "{ not json").unwrap();
    let lib = remotes.open_library(data.path());
    assert!(lib.entries().is_empty());
    assert!(!data.path().join("library.json").exists());
    let broken = files_starting_with(data.path(), "library.json.broken-");
    assert_eq!(broken.len(), 1, "{broken:?}");
    let secs = broken[0].trim_start_matches("library.json.broken-");
    assert!(secs.parse::<u64>().is_ok(), "{secs}");
    assert_eq!(
        std::fs::read_to_string(data.path().join(&broken[0])).unwrap(),
        "{ not json"
    );
}

#[test]
fn broken_or_non_object_view_state_is_moved_aside() {
    for text in ["{ not json", "[1, 2]"] {
        let remotes = Remotes::new();
        let data = tempfile::tempdir().unwrap();
        std::fs::write(data.path().join("view.json"), text).unwrap();
        let lib = remotes.open_library(data.path());
        assert_eq!(lib.view_state().unwrap(), serde_json::json!({}));
        assert!(!data.path().join("view.json").exists());
        let broken = files_starting_with(data.path(), "view.json.broken-");
        assert_eq!(broken.len(), 1, "{broken:?}");
        assert_eq!(
            std::fs::read_to_string(data.path().join(&broken[0])).unwrap(),
            text
        );
        // 그 뒤의 저장은 새 파일에 쓴다.
        lib.set_view_state(&serde_json::json!({"zoom": 120}))
            .unwrap();
        assert_eq!(lib.view_state().unwrap(), serde_json::json!({"zoom": 120}));
    }
}

#[test]
fn subscribe_over_unregistered_leftovers() {
    let (f, remote, c1) = subscribed_tree();
    // 목록에서만 빠지고 폴더와 색인 행이 남은 상태(옮겨 둔 목록, 끊긴 해제).
    let path = f.data.path().join("library.json");
    std::fs::write(&path, r#"{"version":2,"repos":[]}"#).unwrap();
    let repo_dir = f.data.path().join("repos/owner/name.git");
    std::fs::write(repo_dir.join("junk"), "x").unwrap();
    // 원격은 그 사이에 묶음 하나로 바뀌었다.
    commit(&remote, Some(c1), &snapshot(vec![bundle(7, &[1])]));

    let lib = f.remotes.open_library(f.data.path());
    lib.subscribe("owner/name").unwrap();
    assert!(!repo_dir.join("junk").exists());
    assert_eq!(repo_keys(&lib), ["owner/name"]);
    assert_eq!(item_count(&lib, "owner/name", &id("b", 7)), 1);
    assert_eq!(item_count(&lib, "owner/name", &id("b", 1)), 0);
    assert!(lib.children("owner/name", None).unwrap().bundles.is_empty());
}

#[test]
fn subscribe_fails_cleanly_over_unregistered_index_rows() {
    let (f, remote, _) = subscribed_tree();
    std::fs::write(
        f.data.path().join("library.json"),
        r#"{"version":2,"repos":[]}"#,
    )
    .unwrap();
    drop(remote);
    std::fs::remove_dir_all(f.remotes.path("owner", "name")).unwrap();
    let lib = f.remotes.open_library(f.data.path());
    assert!(lib.subscribe("owner/name").is_err());
    assert!(repo_keys(&lib).is_empty());
    assert_eq!(leftovers(f.data.path()), Vec::<String>::new());
}

#[test]
fn refresh_recreates_a_deleted_repository_folder() {
    let (f, remote, c1) = subscribed_tree();
    std::fs::remove_dir_all(f.data.path().join("repos/owner/name.git")).unwrap();
    assert_eq!(
        f.lib.refresh("owner/name"),
        Ok(RefreshOutcome {
            changed: false,
            merged_conflicts: 0,
            notes: vec![],
        })
    );
    assert_eq!(f.lib.entries()[0].last_error, None);
    assert_eq!(
        f.lib
            .bundle("owner/name", &id("b", 1))
            .unwrap()
            .entries
            .len(),
        3
    );

    commit(&remote, Some(c1), &snapshot(vec![bundle(1, &[1, 2])]));
    assert_eq!(
        f.lib.refresh("owner/name"),
        Ok(RefreshOutcome {
            changed: true,
            merged_conflicts: 0,
            notes: vec![],
        })
    );
}

#[test]
fn search_limit_counts_only_registered_repos() {
    let f = fixture();
    for name in ["a", "b"] {
        let remote = f.remotes.create("owner", name);
        commit(&remote, None, &tree_snapshot());
        f.lib.subscribe(&format!("owner/{name}")).unwrap();
    }
    // owner/a는 목록에서만 뺀다. 같은 제목이면 key순이라 owner/a의 결과가 앞선다.
    let path = f.data.path().join("library.json");
    let mut v: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
    let kept: Vec<serde_json::Value> = v["repos"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|r| r["key"] == "owner/b")
        .cloned()
        .collect();
    v["repos"] = serde_json::Value::Array(kept);
    std::fs::write(&path, v.to_string()).unwrap();
    let lib = f.remotes.open_library(f.data.path());

    let hits = lib.search("웃음", 1).unwrap();
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].repo_key, "owner/b");
    let hits = lib.search("やる夫", 2).unwrap();
    assert_eq!(hits.len(), 2);
    assert!(hits.iter().all(|h| h.repo_key == "owner/b"));
}
