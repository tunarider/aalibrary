use aa_app::{AppError, Library};
use std::path::Path;

fn open(data: &Path) -> Library {
    Library::open_with(
        data,
        None,
        Box::new(|_| panic!("로컬 저장소는 네트워크를 쓰지 않는다")),
    )
    .unwrap()
}

fn dirs(path: &Path) -> Vec<String> {
    match std::fs::read_dir(path) {
        Ok(rd) => rd
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect(),
        Err(_) => Vec::new(),
    }
}

#[test]
fn create_local_makes_an_empty_repo() {
    let data = tempfile::tempdir().unwrap();
    let lib = open(data.path());
    let info = lib.create_local("내 AA").unwrap();
    assert!(!info.linked && !info.owned && info.editable);
    assert_eq!(
        (info.default_branch.as_str(), info.branch.as_str()),
        ("main", "main")
    );
    let id = info.key.strip_prefix("@local/").unwrap();
    assert_eq!(id.len(), 10);
    assert!(aa_format::is_valid_id(id));
    assert_eq!(info.title, "내 AA");
    assert!(!info.dirty);
    assert!(!info.empty);
    assert!(!info.needs_app_update);
    assert!(data.path().join(format!("repos/@local/{id}.git")).exists());
    let c = lib.children(&info.key, None).unwrap();
    assert!(c.folders.is_empty() && c.bundles.is_empty());
    let json = serde_json::to_value(&info).unwrap();
    assert_eq!(json["linked"], false);
    assert_eq!(json["dirty"], false);
}

#[test]
fn create_local_trims_and_validates_title() {
    let data = tempfile::tempdir().unwrap();
    let lib = open(data.path());
    assert_eq!(lib.create_local("  내 AA  ").unwrap().title, "내 AA");
    for bad in ["", "   ", "a\nb", "a\u{7}b"] {
        assert_eq!(lib.create_local(bad), Err(AppError::InvalidName), "{bad:?}");
    }
    assert_eq!(lib.repos().unwrap().len(), 1);
    assert_eq!(dirs(&data.path().join("repos/@local")).len(), 1);
}

#[test]
fn local_repo_survives_reopen() {
    let data = tempfile::tempdir().unwrap();
    let key = open(data.path()).create_local("내 AA").unwrap().key;
    let lib = open(data.path());
    let repos = lib.repos().unwrap();
    assert_eq!(repos.len(), 1);
    assert_eq!(repos[0].key, key);
    assert!(!repos[0].linked);
    assert_eq!(repos[0].title, "내 AA");
}

#[test]
fn refresh_local_is_a_noop_without_network() {
    let data = tempfile::tempdir().unwrap();
    let lib = open(data.path());
    let key = lib.create_local("내 AA").unwrap().key;
    let out = lib.refresh(&key).unwrap();
    assert!(!out.changed);
    let e = &lib.entries()[0];
    assert_eq!(e.refreshed_at, None);
    assert_eq!(e.last_error, None);
}

#[test]
fn unsubscribe_local_is_refused() {
    let data = tempfile::tempdir().unwrap();
    let lib = open(data.path());
    let key = lib.create_local("내 AA").unwrap().key;
    assert_eq!(
        lib.unsubscribe(&key),
        Err(AppError::ReadOnly { key: key.clone() })
    );
    assert_eq!(lib.repos().unwrap().len(), 1);
    assert_eq!(dirs(&data.path().join("repos/@local")).len(), 1);
}

#[test]
fn delete_local_moves_folder_to_trash() {
    let data = tempfile::tempdir().unwrap();
    let lib = open(data.path());
    let key = lib.create_local("내 AA").unwrap().key;
    let id = key.strip_prefix("@local/").unwrap().to_string();
    lib.delete_local(&key).unwrap();
    assert!(!data.path().join(format!("repos/@local/{id}.git")).exists());
    let trash = dirs(&data.path().join("trash"));
    assert_eq!(trash.len(), 1);
    assert!(trash[0].starts_with(&format!("{id}-")), "{trash:?}");
    assert!(lib.repos().unwrap().is_empty());
    assert!(lib.with_index(|i| i.repos().unwrap()).is_empty());
    assert_eq!(lib.delete_local(&key), Err(AppError::UnknownRepo { key }));
}

#[test]
fn delete_local_on_subscription_is_read_only() {
    let data = tempfile::tempdir().unwrap();
    std::fs::write(
        data.path().join("library.json"),
        r#"{"version":2,"repos":[{"key":"a/one","owner":"a","name":"one","added_at":1,"refreshed_at":null,"format":null,"last_error":null,"default_branch":"main","current":"main","can_push":null,"fork":null}]}"#,
    )
    .unwrap();
    let lib = open(data.path());
    assert_eq!(
        lib.delete_local("a/one"),
        Err(AppError::ReadOnly {
            key: "a/one".into()
        })
    );
    assert_eq!(lib.entries().len(), 1);
}

#[test]
fn subscribe_rejects_local_looking_address() {
    let data = tempfile::tempdir().unwrap();
    let lib = open(data.path());
    assert_eq!(
        lib.subscribe("@local/abcdefghij"),
        Err(AppError::BadAddress)
    );
    assert!(lib.entries().is_empty());
}

#[test]
fn tampered_local_entry_is_rejected() {
    let outer = tempfile::tempdir().unwrap();
    let data = outer.path().join("data");
    std::fs::create_dir_all(&data).unwrap();
    std::fs::write(outer.path().join("keep.txt"), "x").unwrap();
    std::fs::write(
        data.join("library.json"),
        r#"{"version":2,"repos":[{"key":"@local/../x","owner":"@local","name":"../x","added_at":1,"refreshed_at":null,"format":null,"last_error":null,"default_branch":"main","current":"main","can_push":null,"fork":null}]}"#,
    )
    .unwrap();
    let lib = open(&data);
    let entries = lib.entries();
    assert!(matches!(
        entries[0].last_error,
        Some(AppError::Internal { .. })
    ));
    assert!(matches!(
        lib.refresh("@local/../x"),
        Err(AppError::Internal { .. })
    ));
    assert!(!lib.repos().unwrap()[0].dirty);
    assert_eq!(lib.delete_local("@local/../x"), Ok(()));
    assert!(lib.entries().is_empty());
    assert!(outer.path().join("keep.txt").exists());
    assert!(!data.join("trash").join("../x").exists());
}

#[test]
fn draft_ref_makes_repo_dirty_and_working_commit_is_indexed_on_reopen() {
    let data = tempfile::tempdir().unwrap();
    let key = open(data.path()).create_local("내 AA").unwrap().key;
    let id = key.strip_prefix("@local/").unwrap();
    let store = aa_git::Store::open(&data.path().join(format!("repos/@local/{id}.git"))).unwrap();
    let main = store.tip(&aa_app::head_ref("main")).unwrap().unwrap();
    let snap = aa_format::Snapshot {
        manifest: aa_format::Manifest::new("바뀐 제목"),
        folders: vec![],
        bundles: vec![],
    };
    store
        .commit_snapshot(
            &aa_app::draft_ref("main"),
            &[main],
            &snap,
            &aa_app::local_signature(),
            "d",
        )
        .unwrap();
    drop(store);
    let lib = open(data.path());
    let info = &lib.repos().unwrap()[0];
    assert!(info.dirty);
    assert_eq!(info.title, "바뀐 제목");
}
