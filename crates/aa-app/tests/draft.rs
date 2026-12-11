use aa_app::{AppError, ChangeView, EditOp, EditOutcome, EntryView, Library};
use aa_format::*;
use aa_git::Store;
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

fn created(o: EditOutcome) -> String {
    assert!(o.changed);
    o.created.unwrap()
}

fn new_bundle(lib: &Library, key: &str, title: &str) -> String {
    created(
        lib.edit(
            key,
            EditOp::CreateBundle {
                parent: None,
                title: title.into(),
            },
        )
        .unwrap(),
    )
}

fn add_aa(lib: &Library, key: &str, bundle: &str, title: Option<&str>, body: &str) -> String {
    created(
        lib.edit(
            key,
            EditOp::AddAa {
                bundle: bundle.into(),
                after: None,
                title: title.map(Into::into),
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

fn dirty(lib: &Library, key: &str) -> bool {
    lib.repos()
        .unwrap()
        .into_iter()
        .find(|r| r.key == key)
        .unwrap()
        .dirty
}

fn set_title(lib: &Library, key: &str, bundle: &str, id: &str, title: &str) -> EditOutcome {
    lib.edit(
        key,
        EditOp::SetEntryTitle {
            bundle: bundle.into(),
            id: id.into(),
            title: Some(title.into()),
        },
    )
    .unwrap()
}

#[test]
fn undo_redo_walks_through_edits() {
    let (_d, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "묶음");
    lib.save_point(&key, "기준").unwrap();
    let x = add_aa(&lib, &key, &b, None, "x");
    let o = lib
        .edit(
            &key,
            EditOp::AddAa {
                bundle: b.clone(),
                after: Some(x.clone()),
                title: None,
                body: "y".into(),
            },
        )
        .unwrap();
    assert!(o.can_undo && !o.can_redo);
    assert_eq!(ids(&lib, &key, &b).len(), 2);

    let o = lib.undo(&key).unwrap();
    assert!(o.changed && o.dirty && o.can_undo && o.can_redo);
    assert_eq!(ids(&lib, &key, &b), std::slice::from_ref(&x));

    let o = lib.undo(&key).unwrap();
    assert!(o.changed && !o.dirty && !o.can_undo && o.can_redo);
    assert!(ids(&lib, &key, &b).is_empty());
    assert!(!dirty(&lib, &key));

    let o = lib.redo(&key).unwrap();
    assert!(o.changed && o.dirty && o.can_undo && o.can_redo);
    assert_eq!(ids(&lib, &key, &b), std::slice::from_ref(&x));

    let o = lib
        .edit(
            &key,
            EditOp::SetBody {
                bundle: b.clone(),
                id: x,
                body: "z".into(),
            },
        )
        .unwrap();
    assert!(!o.can_redo && o.can_undo);
}

#[test]
fn undo_with_nothing_to_undo_changes_nothing() {
    let (data, lib, key) = lib_with_local();
    let store = store_of(&data, &key);
    let main = store.tip(MAIN).unwrap();
    let o = lib.undo(&key).unwrap();
    assert!(!o.changed && !o.dirty && !o.can_undo && !o.can_redo);
    let o = lib.redo(&key).unwrap();
    assert!(!o.changed);
    assert_eq!(store.tip(MAIN).unwrap(), main);
    assert_eq!(store.tip(DRAFT).unwrap(), None);
}

#[test]
fn editing_back_to_saved_state_clears_dirty() {
    let (data, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "묶음");
    let a = add_aa(&lib, &key, &b, Some("원래"), "x");
    lib.save_point(&key, "기준").unwrap();
    let o = set_title(&lib, &key, &b, &a, "바뀐");
    assert!(o.dirty);
    assert!(!lib.pending(&key).unwrap().changes.is_empty());
    let o = set_title(&lib, &key, &b, &a, "원래");
    assert!(o.changed && !o.dirty && o.can_undo);
    assert!(!dirty(&lib, &key));
    assert_eq!(store_of(&data, &key).tip(DRAFT).unwrap(), None);
    let p = lib.pending(&key).unwrap();
    assert!(p.changes.is_empty() && p.bundles.is_empty());
    // 색인은 저장된 상태를 가리킨다.
    assert_eq!(
        lib.search("바뀐", 10).unwrap().len() + lib.search("원래", 10).unwrap().len(),
        1
    );
    // 실행 취소는 "바뀐"으로 돌아간다.
    let o = lib.undo(&key).unwrap();
    assert!(o.dirty);
    assert_eq!(lib.search("바뀐", 10).unwrap().len(), 1);
}

#[test]
fn undo_limit_is_100() {
    let (_d, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "묶음");
    let a = add_aa(&lib, &key, &b, Some("t"), "x");
    // new_bundle, add_aa가 이미 2단계를 쌓았다. 합쳐 105번이 되게 한다.
    for i in 0..103 {
        set_title(&lib, &key, &b, &a, &format!("제목{i}"));
    }
    for _ in 0..100 {
        assert!(lib.undo(&key).unwrap().changed);
    }
    let o = lib.undo(&key).unwrap();
    assert!(!o.changed && !o.can_undo && o.can_redo);
}

#[test]
fn pending_lists_changes() {
    let (_d, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "기존");
    let a1 = add_aa(&lib, &key, &b, Some("지울제목"), "일");
    let a2 = add_aa(&lib, &key, &b, Some("고칠제목"), "이");
    let old_folder = created(
        lib.edit(
            &key,
            EditOp::CreateFolder {
                parent: None,
                name: "옛폴더".into(),
            },
        )
        .unwrap(),
    );
    let old_bundle = new_bundle(&lib, &key, "옛묶음");
    lib.save_point(&key, "기준").unwrap();

    // 지워지는 것의 이름은 저장된 쪽에서 가져온다.
    lib.edit(
        &key,
        EditOp::RenameFolder {
            id: old_folder.clone(),
            name: "바뀐폴더".into(),
        },
    )
    .unwrap();
    lib.edit(
        &key,
        EditOp::DeleteFolder {
            id: old_folder.clone(),
        },
    )
    .unwrap();
    lib.edit(
        &key,
        EditOp::RenameBundle {
            id: old_bundle.clone(),
            title: "바뀐묶음".into(),
        },
    )
    .unwrap();
    lib.edit(
        &key,
        EditOp::DeleteBundle {
            id: old_bundle.clone(),
        },
    )
    .unwrap();
    // 고쳐진 항목의 라벨은 초안 쪽에서 가져온다.
    lib.edit(
        &key,
        EditOp::SetEntryTitle {
            bundle: b.clone(),
            id: a2.clone(),
            title: Some("새제목".into()),
        },
    )
    .unwrap();

    lib.edit(
        &key,
        EditOp::CreateFolder {
            parent: None,
            name: "새 폴더".into(),
        },
    )
    .unwrap();
    let nb = new_bundle(&lib, &key, "새 묶음");
    let n1 = add_aa(&lib, &key, &b, None, "\n  첫줄\n둘째줄");
    add_aa(&lib, &key, &b, Some("제목있음"), "삼");
    lib.edit(
        &key,
        EditOp::SetBody {
            bundle: b.clone(),
            id: a2.clone(),
            body: "고침".into(),
        },
    )
    .unwrap();
    lib.edit(
        &key,
        EditOp::DeleteEntries {
            bundle: b.clone(),
            ids: vec![a1.clone()],
        },
    )
    .unwrap();
    lib.edit(
        &key,
        EditOp::AddSection {
            bundle: b.clone(),
            after: None,
            title: "구획".into(),
        },
    )
    .unwrap();

    let p = lib.pending(&key).unwrap();
    assert_eq!(p.summary.aa_added, 2);
    assert_eq!(p.summary.aa_modified, 1);
    assert_eq!(p.summary.aa_removed, 1);
    assert_eq!(p.summary.folders_added, 1);
    assert_eq!(p.summary.folders_removed, 1);
    assert_eq!(p.summary.bundles_removed, 1);
    assert_eq!(p.summary.bundles_added, 1);
    assert!(p.changes.iter().any(|c| matches!(c,
        ChangeView::FolderRemoved { id, name } if *id == old_folder && name == "옛폴더")));
    assert!(p.changes.iter().any(|c| matches!(c,
        ChangeView::BundleRemoved { id, title } if *id == old_bundle && title == "옛묶음")));
    assert_eq!(p.summary.sections_changed, 1);
    assert!(p.can_undo && !p.can_redo);
    assert!(p.changes.iter().any(|c| matches!(c,
        ChangeView::ItemAdded { id, label, section: false, bundle_id }
            if *id == n1 && label == "첫줄" && *bundle_id == b)));
    assert!(p.changes.iter().any(|c| matches!(c,
        ChangeView::ItemRemoved { id, label, bundle_id, .. }
            if *id == a1 && label == "지울제목" && *bundle_id == b)));
    assert!(p.changes.iter().any(|c| matches!(c,
        ChangeView::ItemModified { id, label, .. } if *id == a2 && label == "새제목")));
    assert!(p.changes.iter().any(
        |c| matches!(c, ChangeView::BundleAdded { id, title } if *id == nb && title == "새 묶음")
    ));
    assert!(p.changes.iter().any(
        |c| matches!(c, ChangeView::ItemAdded { label, section: true, .. } if label == "구획")
    ));
    let mut want = vec![b, nb];
    want.sort();
    assert_eq!(p.bundles, want);
}

#[test]
fn pending_mentions_only_changed_bundles() {
    let (_d, lib, key) = lib_with_local();
    let all: Vec<String> = (0..50)
        .map(|i| new_bundle(&lib, &key, &format!("묶음 {i}")))
        .collect();
    lib.save_point(&key, "기준").unwrap();
    let p = lib.pending(&key).unwrap();
    assert!(p.changes.is_empty() && p.bundles.is_empty() && p.summary.bundles_added == 0);
    let a = add_aa(&lib, &key, &all[7], None, "x");
    let p = lib.pending(&key).unwrap();
    assert_eq!(p.changes.len(), 1);
    assert!(matches!(&p.changes[0], ChangeView::ItemAdded { id, .. } if *id == a));
    assert_eq!(p.bundles, [all[7].clone()]);
}

#[test]
fn pending_json_shape() {
    let v = ChangeView::ItemAdded {
        bundle_id: "b".into(),
        id: "i".into(),
        label: "l".into(),
        section: false,
    };
    assert_eq!(
        serde_json::to_value(&v).unwrap(),
        serde_json::json!({"kind":"item_added","bundleId":"b","id":"i","label":"l","section":false})
    );
    let v = ChangeView::RepoModified;
    assert_eq!(
        serde_json::to_value(&v).unwrap(),
        serde_json::json!({"kind":"repo_modified"})
    );
    let (_d, lib, key) = lib_with_local();
    let p = lib.pending(&key).unwrap();
    let j = serde_json::to_value(&p).unwrap();
    assert_eq!(j["summary"]["aaAdded"], 0);
    assert_eq!(j["canUndo"], false);
    assert!(j["bundles"].is_array());
}

#[test]
fn pending_reports_repo_title() {
    let (_d, lib, key) = lib_with_local();
    lib.edit(
        &key,
        EditOp::SetRepoTitle {
            title: "새 제목".into(),
        },
    )
    .unwrap();
    let p = lib.pending(&key).unwrap();
    assert_eq!(p.changes, [ChangeView::RepoModified]);
    assert!(p.summary.manifest_modified);
}

#[test]
fn save_point_moves_main_and_clears_draft() {
    let (data, lib, key) = lib_with_local();
    let store = store_of(&data, &key);
    let before = store.tip(MAIN).unwrap().unwrap();
    let b = new_bundle(&lib, &key, "묶음");
    add_aa(&lib, &key, &b, None, "x");
    assert!(lib.save_point(&key, "  AA 2개 추가 ").unwrap());
    let o = lib.undo(&key).unwrap();
    assert!(!o.changed && !o.dirty && !o.can_undo && !o.can_redo);
    assert!(!dirty(&lib, &key));
    assert!(lib.pending(&key).unwrap().changes.is_empty());
    let tip = store.tip(MAIN).unwrap().unwrap();
    assert_ne!(tip, before);
    assert_eq!(store.message(tip).unwrap(), "AA 2개 추가");
    assert_eq!(store.parents(tip).unwrap(), [before]);
    assert_eq!(store.author(tip).unwrap(), aa_app::local_signature());
    assert_eq!(store.tip(DRAFT).unwrap(), None);
    // 색인은 그대로 새 상태를 보여 준다.
    assert_eq!(ids(&lib, &key, &b).len(), 1);
    // 저장 지점 뒤의 편집은 새 main 위에 쌓인다.
    add_aa(&lib, &key, &b, None, "y");
    let draft = store.tip(DRAFT).unwrap().unwrap();
    assert_eq!(store.parents(draft).unwrap(), [tip]);
}

#[test]
fn save_point_without_changes_returns_false() {
    let (data, lib, key) = lib_with_local();
    let store = store_of(&data, &key);
    let main = store.tip(MAIN).unwrap();
    assert!(!lib.save_point(&key, "아무것도").unwrap());
    assert_eq!(store.tip(MAIN).unwrap(), main);
}

#[test]
fn save_point_blank_message_is_invalid() {
    let (data, lib, key) = lib_with_local();
    new_bundle(&lib, &key, "묶음");
    let store = store_of(&data, &key);
    let main = store.tip(MAIN).unwrap();
    assert_eq!(
        lib.save_point(&key, "  \n ").unwrap_err(),
        AppError::InvalidName
    );
    assert_eq!(store.tip(MAIN).unwrap(), main);
    assert!(dirty(&lib, &key));
}

#[test]
fn draft_survives_reopen() {
    let (data, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "묶음");
    let a = add_aa(&lib, &key, &b, None, "x");
    drop(lib);
    let lib = open(data.path());
    assert_eq!(ids(&lib, &key, &b), [a]);
    assert!(dirty(&lib, &key));
    let p = lib.pending(&key).unwrap();
    assert!(!p.can_undo && !p.can_redo);
    assert!(!lib.undo(&key).unwrap().changed);
    assert_eq!(p.summary.bundles_added, 1);
}

#[test]
fn search_finds_draft_content() {
    let (_d, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "묶음");
    let a = add_aa(&lib, &key, &b, Some("처음"), "x");
    lib.save_point(&key, "기준").unwrap();
    set_title(&lib, &key, &b, &a, "초안제목");
    assert_eq!(lib.search("초안제목", 10).unwrap().len(), 1);
    lib.undo(&key).unwrap();
    assert_eq!(lib.search("초안제목", 10).unwrap().len(), 0);
    lib.redo(&key).unwrap();
    assert_eq!(lib.search("초안제목", 10).unwrap().len(), 1);
}

#[test]
fn ops_on_subscription_are_read_only() {
    aa_git::isolate_from_user_config().unwrap();
    let remotes = tempfile::tempdir().unwrap();
    let remote = remotes.path().join("owner/name.git");
    std::fs::create_dir_all(&remote).unwrap();
    let rs = Store::init_bare(&remote).unwrap();
    rs.set_head(MAIN).unwrap();
    let snap = Snapshot {
        manifest: Manifest::new("원격"),
        folders: vec![],
        bundles: vec![],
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
    let key = lib.subscribe("owner/name").unwrap().key;
    let ro = AppError::ReadOnly { key: key.clone() };
    assert_eq!(lib.undo(&key).unwrap_err(), ro);
    assert_eq!(lib.redo(&key).unwrap_err(), ro);
    assert_eq!(lib.save_point(&key, "x").unwrap_err(), ro);
    let p = lib.pending(&key).unwrap();
    assert!(p.changes.is_empty() && p.bundles.is_empty() && !p.can_undo && !p.can_redo);
}

#[test]
fn delete_local_drops_history() {
    let (_d, lib, key) = lib_with_local();
    new_bundle(&lib, &key, "묶음");
    lib.delete_local(&key).unwrap();
    assert!(matches!(
        lib.undo(&key).unwrap_err(),
        AppError::UnknownRepo { .. }
    ));
}

#[test]
fn undo_with_missing_commit_is_internal_and_clears_history() {
    let (data, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "묶음");
    add_aa(&lib, &key, &b, None, "x");
    // 커밋 객체를 모두 지운다(있어서는 안 되는 일).
    let id = key.strip_prefix("@local/").unwrap();
    let objects = data.path().join(format!("repos/@local/{id}.git/objects"));
    for dir in std::fs::read_dir(&objects).unwrap().flatten() {
        let name = dir.file_name();
        if name.len() == 2 && dir.path().is_dir() {
            std::fs::remove_dir_all(dir.path()).unwrap();
        }
    }
    let err = lib.undo(&key).unwrap_err();
    assert!(matches!(err, AppError::Internal { .. }), "{err:?}");
    // 목록이 비었으므로 다시 해도 할 것이 없다.
    let o = lib.undo(&key).unwrap();
    assert!(!o.changed && !o.can_undo);
}

#[test]
fn concurrent_edits_are_serialized() {
    let (_d, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "묶음");
    std::thread::scope(|s| {
        for t in 0..8 {
            let (lib, key, b) = (&lib, &key, &b);
            s.spawn(move || {
                for i in 0..10 {
                    lib.edit(
                        key,
                        EditOp::AddAa {
                            bundle: b.clone(),
                            after: None,
                            title: None,
                            body: format!("{t}-{i}"),
                        },
                    )
                    .unwrap();
                }
            });
        }
    });
    assert_eq!(ids(&lib, &key, &b).len(), 80);
}

#[test]
fn delete_folder_after_stale_index_removes_all_its_bundles() {
    let (data, lib, key) = lib_with_local();
    let f = created(
        lib.edit(
            &key,
            EditOp::CreateFolder {
                parent: None,
                name: "폴더".into(),
            },
        )
        .unwrap(),
    );
    let mk = |t: &str| {
        created(
            lib.edit(
                &key,
                EditOp::CreateBundle {
                    parent: Some(f.clone()),
                    title: t.into(),
                },
            )
            .unwrap(),
        )
    };
    let (b1, b2) = (mk("하나"), mk("둘"));
    // 다른 연결로 색인의 이 저장소 행을 지워 색인이 뒤처지게 한다.
    let mut other = aa_index::Index::open(&data.path().join("index.sqlite")).unwrap();
    other.remove_repo(&key).unwrap();
    drop(other);
    lib.edit(&key, EditOp::DeleteFolder { id: f }).unwrap();
    let store = store_of(&data, &key);
    // 고아 묶음이 없으면 저장된 상태로 돌아가 초안이 사라진다.
    let work = store
        .tip(DRAFT)
        .unwrap()
        .or_else(|| store.tip(MAIN).unwrap())
        .unwrap();
    let left: Vec<String> = store
        .bundle_blobs(work)
        .unwrap()
        .into_iter()
        .map(|(id, _)| id)
        .collect();
    assert!(!left.contains(&b1) && !left.contains(&b2), "{left:?}");
    assert!(matches!(
        lib.bundle(&key, &b1).unwrap_err(),
        AppError::UnknownBundle { .. }
    ));
}

/// 저장 지점을 만들다 멈춘 흔적: `main`이 이미 초안의 커밋이고 초안 ref만 남았다.
fn crash_between_main_and_draft_delete(store: &Store) {
    let draft = store.tip(DRAFT).unwrap().unwrap();
    store.force_ref(MAIN, draft).unwrap();
}

#[test]
fn draft_equal_to_main_is_dropped_on_open() {
    let (data, lib, key) = lib_with_local();
    new_bundle(&lib, &key, "묶음");
    let store = store_of(&data, &key);
    crash_between_main_and_draft_delete(&store);
    assert!(store.tip(DRAFT).unwrap().is_some());
    drop(lib);
    let lib = open(data.path());
    assert!(!dirty(&lib, &key));
    assert_eq!(store.tip(DRAFT).unwrap(), None);
    assert!(lib.pending(&key).unwrap().changes.is_empty());
}

#[test]
fn save_point_on_draft_equal_to_main_makes_nothing() {
    let (data, lib, key) = lib_with_local();
    new_bundle(&lib, &key, "묶음");
    let store = store_of(&data, &key);
    crash_between_main_and_draft_delete(&store);
    let main = store.tip(MAIN).unwrap();
    assert!(!lib.save_point(&key, "아무것도").unwrap());
    assert_eq!(store.tip(MAIN).unwrap(), main);
    assert_eq!(store.tip(DRAFT).unwrap(), None);
    assert!(!dirty(&lib, &key));
}
