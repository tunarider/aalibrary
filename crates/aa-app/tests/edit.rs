use aa_app::{AppError, EditOp, EditOutcome, EntryView, Library};
use aa_format::*;
use aa_git::{Oid, Store};
use std::path::Path;
use tempfile::TempDir;

const MAIN: &str = "refs/heads/main";
const DRAFT: &str = "refs/aalib/draft/main";

fn open(data: &Path) -> Library {
    Library::open_with(
        data,
        None,
        Box::new(|_| panic!("로컬 저장소는 네트워크를 쓰지 않는다")),
    )
    .unwrap()
}

fn lib_with_local() -> (TempDir, Library, String) {
    let data = tempfile::tempdir().unwrap();
    let lib = open(data.path());
    let key = lib.create_local("내 AA").unwrap().key;
    (data, lib, key)
}

fn store_of(data: &TempDir, key: &str) -> Store {
    let id = key.strip_prefix("@local/").unwrap();
    Store::open(&data.path().join(format!("repos/@local/{id}.git"))).unwrap()
}

fn working(store: &Store) -> Oid {
    store
        .tip(DRAFT)
        .unwrap()
        .or_else(|| store.tip(MAIN).unwrap())
        .unwrap()
}

fn created(o: EditOutcome) -> String {
    assert!(o.changed);
    o.created.unwrap()
}

fn folder(lib: &Library, key: &str, name: &str, parent: Option<&str>) -> String {
    created(
        lib.edit(
            key,
            EditOp::CreateFolder {
                parent: parent.map(Into::into),
                name: name.into(),
            },
        )
        .unwrap(),
    )
}

fn new_bundle(lib: &Library, key: &str, title: &str, parent: Option<&str>) -> String {
    created(
        lib.edit(
            key,
            EditOp::CreateBundle {
                parent: parent.map(Into::into),
                title: title.into(),
            },
        )
        .unwrap(),
    )
}

fn add_aa(lib: &Library, key: &str, bundle: &str, after: Option<&str>, body: &str) -> String {
    created(
        lib.edit(
            key,
            EditOp::AddAa {
                bundle: bundle.into(),
                after: after.map(Into::into),
                title: None,
                body: body.into(),
            },
        )
        .unwrap(),
    )
}

fn ids(lib: &Library, key: &str, bundle: &str) -> Vec<String> {
    lib.bundle(key, bundle)
        .unwrap()
        .entries
        .into_iter()
        .map(|e| match e {
            EntryView::Aa { id, .. } | EntryView::Section { id, .. } => id,
        })
        .collect()
}

fn body_of(lib: &Library, key: &str, bundle: &str, id: &str) -> String {
    lib.bundle(key, bundle)
        .unwrap()
        .entries
        .into_iter()
        .find_map(|e| match e {
            EntryView::Aa { id: i, body, .. } if i == id => Some(body),
            _ => None,
        })
        .unwrap()
}

fn dirty(lib: &Library, key: &str) -> bool {
    lib.repos()
        .unwrap()
        .into_iter()
        .find(|r| r.key == key)
        .unwrap()
        .dirty
}

/// 묶음 파일을 직접 써 넣은 main으로 저장소를 다시 연다.
fn with_snapshot(f: impl FnOnce(&mut Snapshot)) -> (TempDir, Library, String) {
    let (data, lib, key) = lib_with_local();
    drop(lib);
    let store = store_of(&data, &key);
    let main = store.tip(MAIN).unwrap().unwrap();
    let mut snap = store.read_snapshot(main).unwrap();
    f(&mut snap);
    store
        .commit_snapshot(MAIN, &[main], &snap, &aa_app::local_signature(), "시험")
        .unwrap();
    let lib = open(data.path());
    (data, lib, key)
}

fn bundle_of(id: &str, entries: Vec<Entry>) -> Bundle {
    Bundle {
        meta: BundleMeta {
            format: 1,
            id: id.into(),
            title: format!("묶음 {id}"),
            parent: None,
            tags: vec!["묶음태그".into()],
            source: Some("출처".into()),
            extra: Extra::new(),
        },
        entries,
    }
}

fn aa_entry(id: &str, title: Option<&str>, body: &str) -> Entry {
    Entry::Aa(Aa {
        id: id.into(),
        title: title.map(Into::into),
        tags: vec![],
        body: body.into(),
        extra: Extra::new(),
    })
}

/// 형식 검사 없이 main에 파일을 써 넣은 저장소로 다시 연다.
fn with_raw(files: &[(&str, String)]) -> (TempDir, Library, String) {
    let (data, lib, key) = lib_with_local();
    drop(lib);
    let store = store_of(&data, &key);
    let main = store.tip(MAIN).unwrap().unwrap();
    let files: Vec<(&str, &[u8])> = files.iter().map(|(p, t)| (*p, t.as_bytes())).collect();
    store
        .commit_raw_files(MAIN, &[main], &files, &aa_app::local_signature(), "시험")
        .unwrap();
    let lib = open(data.path());
    (data, lib, key)
}

// ---------- 폴더와 묶음 ----------

#[test]
fn create_folder_at_top_and_nested() {
    let (_d, lib, key) = lib_with_local();
    let a = folder(&lib, &key, "  가  ", None);
    let b = folder(&lib, &key, "나", Some(&a));
    let top = lib.children(&key, None).unwrap();
    assert_eq!(top.folders.len(), 1);
    assert_eq!(top.folders[0].id, a);
    assert_eq!(top.folders[0].name, "가");
    assert_eq!(lib.children(&key, Some(&a)).unwrap().folders[0].id, b);
    assert!(dirty(&lib, &key));
}

#[test]
fn outcome_reports_dirty_and_undo_flags() {
    let (_d, lib, key) = lib_with_local();
    let o = lib
        .edit(
            &key,
            EditOp::CreateFolder {
                parent: None,
                name: "가".into(),
            },
        )
        .unwrap();
    assert!(o.changed && o.dirty && o.can_undo && !o.can_redo);
    let json = serde_json::to_value(&o).unwrap();
    assert_eq!(json["canUndo"], true);
    assert!(json["created"].is_string());
}

#[test]
fn create_folder_under_missing_parent() {
    let (_d, lib, key) = lib_with_local();
    let err = lib
        .edit(
            &key,
            EditOp::CreateFolder {
                parent: Some("zzzzzzzzzz".into()),
                name: "가".into(),
            },
        )
        .unwrap_err();
    assert_eq!(
        err,
        AppError::UnknownFolder {
            key: key.clone(),
            folder: "zzzzzzzzzz".into()
        }
    );
    assert!(!dirty(&lib, &key));
}

#[test]
fn rename_folder() {
    let (_d, lib, key) = lib_with_local();
    let a = folder(&lib, &key, "가", None);
    let o = lib
        .edit(
            &key,
            EditOp::RenameFolder {
                id: a.clone(),
                name: "새 이름".into(),
            },
        )
        .unwrap();
    assert!(o.changed && o.created.is_none());
    assert_eq!(lib.children(&key, None).unwrap().folders[0].name, "새 이름");
    let err = lib
        .edit(
            &key,
            EditOp::RenameFolder {
                id: "zzzzzzzzzz".into(),
                name: "x".into(),
            },
        )
        .unwrap_err();
    assert!(matches!(err, AppError::UnknownFolder { .. }));
}

#[test]
fn rename_folder_to_same_name_changes_nothing() {
    let (_d, lib, key) = lib_with_local();
    // 저장 지점만 있는 상태에서 시작해야 dirty가 변하지 않는지 볼 수 있다.
    let (_d2, lib2, key2) = with_snapshot(|s| {
        s.folders.push(Folder {
            id: "f000000001".into(),
            name: "가".into(),
            parent: None,
            extra: Extra::new(),
        })
    });
    let o = lib2
        .edit(
            &key2,
            EditOp::RenameFolder {
                id: "f000000001".into(),
                name: " 가 ".into(),
            },
        )
        .unwrap();
    assert!(!o.changed && !o.dirty);
    assert!(!dirty(&lib2, &key2));
    drop((lib, key));
}

#[test]
fn move_folder_and_cycle() {
    let (_d, lib, key) = lib_with_local();
    let a = folder(&lib, &key, "가", None);
    let b = folder(&lib, &key, "나", Some(&a));
    let c = folder(&lib, &key, "다", Some(&b));
    for target in [&a, &b, &c] {
        let err = lib
            .edit(
                &key,
                EditOp::MoveFolder {
                    id: a.clone(),
                    parent: Some(target.clone()),
                },
            )
            .unwrap_err();
        assert_eq!(err, AppError::FolderCycle);
    }
    let o = lib
        .edit(
            &key,
            EditOp::MoveFolder {
                id: c.clone(),
                parent: None,
            },
        )
        .unwrap();
    assert!(o.changed);
    assert_eq!(lib.children(&key, None).unwrap().folders.len(), 2);
    assert!(lib.children(&key, Some(&b)).unwrap().folders.is_empty());
}

#[test]
fn delete_folder_removes_everything_under_it() {
    let (_d, lib, key) = lib_with_local();
    let a = folder(&lib, &key, "가", None);
    let b = folder(&lib, &key, "나", Some(&a));
    let b1 = new_bundle(&lib, &key, "하나", Some(&b));
    let b2 = new_bundle(&lib, &key, "둘", Some(&b));
    let keep = new_bundle(&lib, &key, "남김", None);
    lib.edit(&key, EditOp::DeleteFolder { id: a.clone() })
        .unwrap();
    let top = lib.children(&key, None).unwrap();
    assert!(top.folders.is_empty());
    assert_eq!(top.bundles.len(), 1);
    assert_eq!(top.bundles[0].id, keep);
    for gone in [&b1, &b2] {
        assert!(matches!(
            lib.bundle(&key, gone),
            Err(AppError::UnknownBundle { .. })
        ));
    }
}

#[test]
fn bundle_lifecycle() {
    let (_d, lib, key) = lib_with_local();
    let f = folder(&lib, &key, "가", None);
    let b = new_bundle(&lib, &key, "  제목  ", None);
    let view = lib.bundle(&key, &b).unwrap();
    assert_eq!(view.info.title, "제목");
    assert!(view.entries.is_empty());
    lib.edit(
        &key,
        EditOp::RenameBundle {
            id: b.clone(),
            title: "새 제목".into(),
        },
    )
    .unwrap();
    assert_eq!(lib.bundle(&key, &b).unwrap().info.title, "새 제목");
    lib.edit(
        &key,
        EditOp::MoveBundle {
            id: b.clone(),
            parent: Some(f.clone()),
        },
    )
    .unwrap();
    assert_eq!(lib.children(&key, Some(&f)).unwrap().bundles.len(), 1);
    assert!(lib.children(&key, None).unwrap().bundles.is_empty());
    let same = lib
        .edit(
            &key,
            EditOp::MoveBundle {
                id: b.clone(),
                parent: Some(f.clone()),
            },
        )
        .unwrap();
    assert!(!same.changed);
    lib.edit(&key, EditOp::DeleteBundle { id: b.clone() })
        .unwrap();
    assert!(matches!(
        lib.bundle(&key, &b),
        Err(AppError::UnknownBundle { .. })
    ));
    assert!(matches!(
        lib.edit(&key, EditOp::DeleteBundle { id: b }),
        Err(AppError::UnknownBundle { .. })
    ));
    assert!(matches!(
        lib.edit(
            &key,
            EditOp::MoveBundle {
                id: "zzzzzzzzzz".into(),
                parent: None
            }
        ),
        Err(AppError::UnknownBundle { .. })
    ));
}

#[test]
fn set_repo_title() {
    let (_d, lib, key) = lib_with_local();
    let o = lib
        .edit(
            &key,
            EditOp::SetRepoTitle {
                title: " 새 서고 ".into(),
            },
        )
        .unwrap();
    assert!(o.changed);
    let info = lib
        .repos()
        .unwrap()
        .into_iter()
        .find(|r| r.key == key)
        .unwrap();
    assert_eq!(info.title, "새 서고");
    assert!(!info.linked && info.editable);
    let same = lib
        .edit(
            &key,
            EditOp::SetRepoTitle {
                title: "새 서고".into(),
            },
        )
        .unwrap();
    assert!(!same.changed);
}

// ---------- 항목 ----------

#[test]
fn add_aa_at_end_and_after() {
    let (_d, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "묶음", None);
    let x = add_aa(&lib, &key, &b, None, "x");
    let n1 = add_aa(&lib, &key, &b, None, "n1");
    assert_eq!(ids(&lib, &key, &b), [x.clone(), n1.clone()]);
    let n2 = add_aa(&lib, &key, &b, Some(&x), "n2");
    assert_eq!(ids(&lib, &key, &b), [x, n2, n1]);
}

#[test]
fn add_aa_after_missing_entry() {
    let (_d, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "묶음", None);
    let err = lib
        .edit(
            &key,
            EditOp::AddAa {
                bundle: b.clone(),
                after: Some("zzzzzzzzzz".into()),
                title: None,
                body: "x".into(),
            },
        )
        .unwrap_err();
    assert_eq!(
        err,
        AppError::UnknownEntry {
            key: key.clone(),
            bundle: b,
            entry: "zzzzzzzzzz".into()
        }
    );
}

#[test]
fn add_section_and_rename() {
    let (_d, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "묶음", None);
    let s = created(
        lib.edit(
            &key,
            EditOp::AddSection {
                bundle: b.clone(),
                after: None,
                title: "구획".into(),
            },
        )
        .unwrap(),
    );
    lib.edit(
        &key,
        EditOp::SetEntryTitle {
            bundle: b.clone(),
            id: s.clone(),
            title: Some("  새 구획 ".into()),
        },
    )
    .unwrap();
    match &lib.bundle(&key, &b).unwrap().entries[0] {
        EntryView::Section { title, .. } => assert_eq!(title, "새 구획"),
        other => panic!("{other:?}"),
    }
}

#[test]
fn empty_section_title_is_invalid() {
    let (_d, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "묶음", None);
    assert_eq!(
        lib.edit(
            &key,
            EditOp::AddSection {
                bundle: b.clone(),
                after: None,
                title: " ".into()
            }
        ),
        Err(AppError::InvalidName)
    );
    let s = created(
        lib.edit(
            &key,
            EditOp::AddSection {
                bundle: b.clone(),
                after: None,
                title: "구획".into(),
            },
        )
        .unwrap(),
    );
    for title in [None, Some("  ".to_string())] {
        assert_eq!(
            lib.edit(
                &key,
                EditOp::SetEntryTitle {
                    bundle: b.clone(),
                    id: s.clone(),
                    title
                }
            ),
            Err(AppError::InvalidName)
        );
    }
}

#[test]
fn set_entry_title_none_and_blank_clear_title() {
    let (_d, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "묶음", None);
    let a = created(
        lib.edit(
            &key,
            EditOp::AddAa {
                bundle: b.clone(),
                after: None,
                title: Some(" 제목 ".into()),
                body: "x".into(),
            },
        )
        .unwrap(),
    );
    let title = |lib: &Library| match &lib.bundle(&key, &b).unwrap().entries[0] {
        EntryView::Aa { title, .. } => title.clone(),
        other => panic!("{other:?}"),
    };
    assert_eq!(title(&lib), Some("제목".to_string()));
    for t in [Some("  ".to_string()), None] {
        lib.edit(
            &key,
            EditOp::SetEntryTitle {
                bundle: b.clone(),
                id: a.clone(),
                title: Some("다시".into()),
            },
        )
        .unwrap();
        assert_eq!(title(&lib), Some("다시".to_string()));
        let o = lib
            .edit(
                &key,
                EditOp::SetEntryTitle {
                    bundle: b.clone(),
                    id: a.clone(),
                    title: t,
                },
            )
            .unwrap();
        assert!(o.changed);
        assert_eq!(title(&lib), None);
    }
    let same = lib
        .edit(
            &key,
            EditOp::SetEntryTitle {
                bundle: b,
                id: a,
                title: None,
            },
        )
        .unwrap();
    assert!(!same.changed);
}

#[test]
fn set_body_normalizes_only_line_endings() {
    let (_d, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "묶음", None);
    let a = add_aa(&lib, &key, &b, None, "처음");
    lib.edit(
        &key,
        EditOp::SetBody {
            bundle: b.clone(),
            id: a.clone(),
            body: "\r\n\u{3000}a  \r\n\r\n".into(),
        },
    )
    .unwrap();
    assert_eq!(body_of(&lib, &key, &b, &a), "\n\u{3000}a  \n\n");
    lib.edit(
        &key,
        EditOp::SetBody {
            bundle: b.clone(),
            id: a.clone(),
            body: "a\rb".into(),
        },
    )
    .unwrap();
    assert_eq!(body_of(&lib, &key, &b, &a), "a\nb");
}

#[test]
fn set_body_empty_is_allowed() {
    let (_d, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "묶음", None);
    let a = add_aa(&lib, &key, &b, None, "처음");
    let o = lib
        .edit(
            &key,
            EditOp::SetBody {
                bundle: b.clone(),
                id: a.clone(),
                body: String::new(),
            },
        )
        .unwrap();
    assert!(o.changed);
    assert_eq!(body_of(&lib, &key, &b, &a), "");
}

#[test]
fn set_body_same_value_changes_nothing() {
    let (_d, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "묶음", None);
    let a = add_aa(&lib, &key, &b, None, "같은 글");
    let store = store_of(&_d, &key);
    let before = working(&store);
    let o = lib
        .edit(
            &key,
            EditOp::SetBody {
                bundle: b,
                id: a,
                body: "같은 글".into(),
            },
        )
        .unwrap();
    assert!(!o.changed);
    assert_eq!(working(&store), before);
}

#[test]
fn set_body_on_section_is_unknown_entry() {
    let (_d, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "묶음", None);
    let s = created(
        lib.edit(
            &key,
            EditOp::AddSection {
                bundle: b.clone(),
                after: None,
                title: "구획".into(),
            },
        )
        .unwrap(),
    );
    let err = lib
        .edit(
            &key,
            EditOp::SetBody {
                bundle: b.clone(),
                id: s.clone(),
                body: "x".into(),
            },
        )
        .unwrap_err();
    assert_eq!(
        err,
        AppError::UnknownEntry {
            key: key.clone(),
            bundle: b,
            entry: s
        }
    );
}

#[test]
fn delete_entries_all_or_nothing() {
    let (_d, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "묶음", None);
    let x = add_aa(&lib, &key, &b, None, "x");
    let y = add_aa(&lib, &key, &b, None, "y");
    let err = lib
        .edit(
            &key,
            EditOp::DeleteEntries {
                bundle: b.clone(),
                ids: vec![x.clone(), "zzzzzzzzzz".into()],
            },
        )
        .unwrap_err();
    assert!(matches!(err, AppError::UnknownEntry { .. }));
    assert_eq!(ids(&lib, &key, &b), [x.clone(), y.clone()]);
    let none = lib
        .edit(
            &key,
            EditOp::DeleteEntries {
                bundle: b.clone(),
                ids: vec![],
            },
        )
        .unwrap();
    assert!(!none.changed);
    lib.edit(
        &key,
        EditOp::DeleteEntries {
            bundle: b.clone(),
            ids: vec![x],
        },
    )
    .unwrap();
    assert_eq!(ids(&lib, &key, &b), [y]);
}

fn four(lib: &Library, key: &str) -> (String, Vec<String>) {
    let b = new_bundle(lib, key, "묶음", None);
    let mut v: Vec<String> = Vec::new();
    for n in ["a", "b", "c", "d"] {
        let after = v.last().cloned();
        v.push(add_aa(lib, key, &b, after.as_deref(), n));
    }
    (b, v)
}

fn mv(lib: &Library, key: &str, b: &str, ids: &[&String], before: Option<&String>) -> EditOutcome {
    lib.edit(
        key,
        EditOp::MoveEntries {
            from: b.into(),
            ids: ids.iter().map(|s| s.to_string()).collect(),
            to: b.into(),
            before: before.cloned(),
        },
    )
    .unwrap()
}

#[test]
fn move_entries_reorders_within_bundle() {
    let (_d, lib, key) = lib_with_local();
    let (b, v) = four(&lib, &key);
    let (a, bb, c, d) = (&v[0], &v[1], &v[2], &v[3]);
    assert!(mv(&lib, &key, &b, &[a, c], Some(d)).changed);
    assert_eq!(
        ids(&lib, &key, &b),
        [bb.clone(), a.clone(), c.clone(), d.clone()]
    );
    // 순서를 [a,b,c,d]로 되돌린다: before가 옮기는 것이면 그다음 항목 앞.
    assert!(mv(&lib, &key, &b, &[a], Some(bb)).changed);
    assert_eq!(ids(&lib, &key, &b), v);
    let o = mv(&lib, &key, &b, &[bb, c], Some(c));
    assert!(!o.changed);
    assert_eq!(ids(&lib, &key, &b), v);
    assert!(mv(&lib, &key, &b, &[a], None).changed);
    assert_eq!(
        ids(&lib, &key, &b),
        [bb.clone(), c.clone(), d.clone(), a.clone()]
    );
    // ids의 순서가 아니라 지금의 순서로 놓는다.
    assert!(mv(&lib, &key, &b, &[a, bb], Some(d)).changed);
    assert_eq!(
        ids(&lib, &key, &b),
        [c.clone(), bb.clone(), a.clone(), d.clone()]
    );
}

#[test]
fn move_entries_with_missing_ids_changes_nothing() {
    let (_d, lib, key) = lib_with_local();
    let (b, v) = four(&lib, &key);
    let missing = "zzzzzzzzzz".to_string();
    for (ids_, before) in [
        (vec![v[0].clone(), missing.clone()], None),
        (vec![v[0].clone()], Some(missing.clone())),
    ] {
        let err = lib
            .edit(
                &key,
                EditOp::MoveEntries {
                    from: b.clone(),
                    ids: ids_,
                    to: b.clone(),
                    before,
                },
            )
            .unwrap_err();
        assert!(matches!(err, AppError::UnknownEntry { .. }));
    }
    assert_eq!(ids(&lib, &key, &b), v);
}

#[test]
fn move_entries_to_other_bundle_keeps_ids() {
    let (_d, lib, key) = lib_with_local();
    let (b, v) = four(&lib, &key);
    let other = new_bundle(&lib, &key, "다른", None);
    let o1 = add_aa(&lib, &key, &other, None, "o1");
    let o2 = add_aa(&lib, &key, &other, Some(&o1), "o2");
    let o = lib
        .edit(
            &key,
            EditOp::MoveEntries {
                from: b.clone(),
                ids: vec![v[1].clone(), v[3].clone()],
                to: other.clone(),
                before: Some(o2.clone()),
            },
        )
        .unwrap();
    assert!(o.changed);
    assert_eq!(ids(&lib, &key, &b), [v[0].clone(), v[2].clone()]);
    assert_eq!(
        ids(&lib, &key, &other),
        [o1, v[1].clone(), v[3].clone(), o2]
    );
    assert_eq!(body_of(&lib, &key, &other, &v[1]), "b");
}

// ---------- 보존 ----------

#[test]
fn edits_preserve_unknown_keys_and_tags() {
    let text = concat!(
        r#"{"format":1,"id":"b000000001","title":"묶음","parent":null,"tags":["묶음태그"],"source":"출처","meta_b":1,"mystery":{"x":[1]}}"#,
        "\n",
        r#"{"id":"a000000001","title":"제목","tags":["고양이","점"],"meta_x":"보존","unknown":true,"body":"본문"}"#,
        "\n",
        r#"{"type":"section","id":"s000000001","title":"구획","meta_s":2}"#,
        "\n"
    );
    let parsed = parse_bundle(text).unwrap();
    let (data, lib, key) = with_snapshot(|s| s.bundles.push(parsed.clone()));
    lib.edit(
        &key,
        EditOp::SetEntryTitle {
            bundle: "b000000001".into(),
            id: "a000000001".into(),
            title: Some("새 제목".into()),
        },
    )
    .unwrap();
    lib.edit(
        &key,
        EditOp::SetBody {
            bundle: "b000000001".into(),
            id: "a000000001".into(),
            body: "새 본문".into(),
        },
    )
    .unwrap();
    lib.edit(
        &key,
        EditOp::RenameBundle {
            id: "b000000001".into(),
            title: "새 묶음".into(),
        },
    )
    .unwrap();
    lib.edit(
        &key,
        EditOp::SetEntryTitle {
            bundle: "b000000001".into(),
            id: "s000000001".into(),
            title: Some("새 구획".into()),
        },
    )
    .unwrap();
    let store = store_of(&data, &key);
    let blob = store
        .bundle_blobs(working(&store))
        .unwrap()
        .into_iter()
        .next()
        .unwrap()
        .1;
    let after = store.read_bundle_blob(blob).unwrap();
    let mut expected = parsed;
    expected.meta.title = "새 묶음".into();
    match &mut expected.entries[0] {
        Entry::Aa(a) => {
            a.title = Some("새 제목".into());
            a.body = "새 본문".into();
        }
        _ => unreachable!(),
    }
    match &mut expected.entries[1] {
        Entry::Section(s) => s.title = "새 구획".into(),
        _ => unreachable!(),
    }
    assert_eq!(after, expected);
    assert!(!after.meta.extra.is_empty());
}

#[test]
fn edit_touches_only_one_bundle_file() {
    let (data, lib, key) = with_snapshot(|s| {
        for n in 1..=3 {
            s.bundles.push(bundle_of(
                &format!("b00000000{n}"),
                vec![aa_entry(&format!("a00000000{n}"), None, "x")],
            ));
        }
        s.folders.push(Folder {
            id: "f000000001".into(),
            name: "폴더".into(),
            parent: None,
            extra: Extra::new(),
        });
    });
    let store = store_of(&data, &key);
    let before = working(&store);
    lib.edit(
        &key,
        EditOp::RenameBundle {
            id: "b000000002".into(),
            title: "고침".into(),
        },
    )
    .unwrap();
    let after = working(&store);
    assert_ne!(before, after);
    let blobs = |c| store.bundle_blobs(c).unwrap();
    let (b, a) = (blobs(before), blobs(after));
    assert_eq!(b.len(), 3);
    assert_eq!(b[0], a[0]);
    assert_ne!(b[1], a[1]);
    assert_eq!(b[2], a[2]);
    assert_eq!(
        store.folders_blob(before).unwrap(),
        store.folders_blob(after).unwrap()
    );
    // 초안은 main 하나를 부모로 둔다.
    let main = store.tip(MAIN).unwrap().unwrap();
    assert_eq!(store.parents(after).unwrap(), [main]);
    assert_eq!(store.message(after).unwrap(), "draft");
}

// ---------- 거절 ----------

#[test]
fn edit_on_subscription_is_read_only() {
    aa_git::isolate_from_user_config().unwrap();
    let remotes = tempfile::tempdir().unwrap();
    let remote = remotes.path().join("owner/name.git");
    std::fs::create_dir_all(&remote).unwrap();
    let rs = Store::init_bare(&remote).unwrap();
    rs.set_head(MAIN).unwrap();
    let snap = Snapshot {
        manifest: Manifest::new("원격"),
        folders: vec![],
        bundles: vec![bundle_of("b000000001", vec![])],
    };
    rs.commit_snapshot(MAIN, &[], &snap, &aa_app::local_signature(), "시험")
        .unwrap();
    let data = tempfile::tempdir().unwrap();
    let root = remotes.path().to_path_buf();
    let lib = Library::open_with(
        data.path(),
        None,
        Box::new(move |a| {
            format!(
                "file://{}",
                root.join(&a.owner)
                    .join(format!("{}.git", a.name))
                    .display()
            )
        }),
    )
    .unwrap();
    let entry = lib.subscribe("owner/name").unwrap();
    let err = lib
        .edit(
            &entry.key,
            EditOp::AddAa {
                bundle: "b000000001".into(),
                after: None,
                title: None,
                body: "x".into(),
            },
        )
        .unwrap_err();
    assert_eq!(
        err,
        AppError::ReadOnly {
            key: entry.key.clone()
        }
    );
    let store = Store::open(&data.path().join("repos/owner/name.git")).unwrap();
    assert_eq!(store.tip(DRAFT).unwrap(), None);
    assert!(matches!(
        lib.edit("nobody/none", EditOp::SetRepoTitle { title: "x".into() }),
        Err(AppError::UnknownRepo { .. })
    ));
}

#[test]
fn edit_on_newer_format_repo_needs_app_update() {
    let (_d, lib, key) = with_raw(&[(
        "aa-repo.json",
        format!(r#"{{"format":{},"title":"새 형식"}}"#, FORMAT + 1),
    )]);
    let err = lib
        .edit(&key, EditOp::SetRepoTitle { title: "x".into() })
        .unwrap_err();
    assert_eq!(err, AppError::NeedsAppUpdate);
}

#[test]
fn edit_on_newer_format_bundle_needs_app_update() {
    let manifest = serialize_manifest(&Manifest::new("서고")).unwrap();
    let newer = format!(
        "{{\"format\":{},\"id\":\"b000000001\",\"title\":\"새\",\"parent\":null}}\n{{\"id\":\"a000000001\",\"body\":\"x\"}}\n",
        FORMAT + 1
    );
    let (data, lib, key) = with_raw(&[
        ("aa-repo.json", manifest),
        ("bundles/b000000001.jsonl", newer),
        (
            "bundles/b000000002.jsonl",
            serialize_bundle(&bundle_of("b000000002", vec![])).unwrap(),
        ),
    ]);
    let store = store_of(&data, &key);
    let before = working(&store);
    let err = lib
        .edit(
            &key,
            EditOp::SetBody {
                bundle: "b000000001".into(),
                id: "a000000001".into(),
                body: "y".into(),
            },
        )
        .unwrap_err();
    assert_eq!(err, AppError::NeedsAppUpdate);
    // 다른 묶음은 고칠 수 있다.
    lib.edit(
        &key,
        EditOp::RenameBundle {
            id: "b000000002".into(),
            title: "고침".into(),
        },
    )
    .unwrap();
    assert_ne!(working(&store), before);
}

#[test]
fn invalid_names() {
    let (_d, lib, key) = lib_with_local();
    let f = folder(&lib, &key, "가", None);
    let b = new_bundle(&lib, &key, "묶음", None);
    for bad in ["", "   ", "a\nb", "a\u{0007}b"] {
        let ops = vec![
            EditOp::CreateFolder {
                parent: None,
                name: bad.into(),
            },
            EditOp::RenameFolder {
                id: f.clone(),
                name: bad.into(),
            },
            EditOp::CreateBundle {
                parent: None,
                title: bad.into(),
            },
            EditOp::RenameBundle {
                id: b.clone(),
                title: bad.into(),
            },
            EditOp::AddSection {
                bundle: b.clone(),
                after: None,
                title: bad.into(),
            },
            EditOp::SetRepoTitle { title: bad.into() },
        ];
        for op in ops {
            assert_eq!(
                lib.edit(&key, op.clone()),
                Err(AppError::InvalidName),
                "{bad:?} {op:?}"
            );
        }
    }
    // AA의 제목은 제어 문자만 거절한다(빈 값은 제목 없음).
    for bad in ["a\nb", "a\u{0007}b"] {
        assert_eq!(
            lib.edit(
                &key,
                EditOp::AddAa {
                    bundle: b.clone(),
                    after: None,
                    title: Some(bad.into()),
                    body: String::new()
                }
            ),
            Err(AppError::InvalidName)
        );
    }
}

#[test]
fn failed_edit_leaves_everything_unchanged() {
    let (d, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "묶음", None);
    let x = add_aa(&lib, &key, &b, None, "x");
    let store = store_of(&d, &key);
    let before = working(&store);
    let draft_before = store.tip(DRAFT).unwrap();
    let err = lib
        .edit(
            &key,
            EditOp::DeleteEntries {
                bundle: b.clone(),
                ids: vec![x.clone(), "zzzzzzzzzz".into()],
            },
        )
        .unwrap_err();
    assert!(matches!(err, AppError::UnknownEntry { .. }));
    assert_eq!(working(&store), before);
    assert_eq!(store.tip(DRAFT).unwrap(), draft_before);
    assert_eq!(ids(&lib, &key, &b), [x]);
}

#[test]
fn edits_survive_reopen_and_index_follows_draft() {
    let (d, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "묶음", None);
    let a = add_aa(&lib, &key, &b, None, "고양이");
    lib.edit(
        &key,
        EditOp::SetEntryTitle {
            bundle: b.clone(),
            id: a.clone(),
            title: Some("고양이 그림".into()),
        },
    )
    .unwrap();
    drop(lib);
    let lib = open(d.path());
    assert!(dirty(&lib, &key));
    assert_eq!(body_of(&lib, &key, &b, &a), "고양이");
    let hits = lib.search("고양이", 10).unwrap();
    assert_eq!(hits.len(), 1);
}

#[test]
fn concurrent_edits_in_one_repo_are_serialized() {
    let (_d, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "묶음", None);
    let lib = std::sync::Arc::new(lib);
    let handles: Vec<_> = (0..8)
        .map(|i| {
            let (lib, key, b) = (lib.clone(), key.clone(), b.clone());
            std::thread::spawn(move || {
                lib.edit(
                    &key,
                    EditOp::AddAa {
                        bundle: b,
                        after: None,
                        title: None,
                        body: format!("본문{i}"),
                    },
                )
                .unwrap()
            })
        })
        .collect();
    for h in handles {
        h.join().unwrap();
    }
    assert_eq!(ids(&lib, &key, &b).len(), 8);
}

// ---------- 직렬화 ----------

#[test]
fn edit_op_json_shape() {
    let op: EditOp = serde_json::from_str(
        r#"{"op":"add_aa","bundle":"b","after":null,"title":null,"body":"x"}"#,
    )
    .unwrap();
    assert_eq!(
        op,
        EditOp::AddAa {
            bundle: "b".into(),
            after: None,
            title: None,
            body: "x".into()
        }
    );
    let op: EditOp = serde_json::from_str(
        r#"{"op":"move_entries","from":"a","ids":["x"],"to":"b","before":null}"#,
    )
    .unwrap();
    assert_eq!(
        op,
        EditOp::MoveEntries {
            from: "a".into(),
            ids: vec!["x".into()],
            to: "b".into(),
            before: None
        }
    );
    let op: EditOp = serde_json::from_str(r#"{"op":"set_repo_title","title":"t"}"#).unwrap();
    assert_eq!(op, EditOp::SetRepoTitle { title: "t".into() });
}
