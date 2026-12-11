use aa_app::{AppError, CopyDest, CopyOutcome, CopySource, EditOp, EntryView, Library};
use aa_format::*;
use aa_git::{Oid, Store};
use serde_json::json;
use std::path::{Path, PathBuf};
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

fn created(lib: &Library, key: &str, op: EditOp) -> String {
    lib.edit(key, op).unwrap().created.unwrap()
}

fn folder(lib: &Library, key: &str, name: &str, parent: Option<&str>) -> String {
    created(
        lib,
        key,
        EditOp::CreateFolder {
            parent: parent.map(Into::into),
            name: name.into(),
        },
    )
}

fn new_bundle(lib: &Library, key: &str, title: &str, parent: Option<&str>) -> String {
    created(
        lib,
        key,
        EditOp::CreateBundle {
            parent: parent.map(Into::into),
            title: title.into(),
        },
    )
}

fn add_aa(lib: &Library, key: &str, bundle: &str, title: Option<&str>, body: &str) -> String {
    created(
        lib,
        key,
        EditOp::AddAa {
            bundle: bundle.into(),
            after: None,
            title: title.map(Into::into),
            body: body.into(),
        },
    )
}

fn add_section(lib: &Library, key: &str, bundle: &str, title: &str) -> String {
    created(
        lib,
        key,
        EditOp::AddSection {
            bundle: bundle.into(),
            after: None,
            title: title.into(),
        },
    )
}

/// (ID, 종류, 제목, 본문) 목록.
fn rows(
    lib: &Library,
    key: &str,
    bundle: &str,
) -> Vec<(String, &'static str, Option<String>, String)> {
    lib.bundle(key, bundle)
        .unwrap()
        .entries
        .into_iter()
        .map(|e| match e {
            EntryView::Aa {
                id, title, body, ..
            } => (id, "aa", title, body),
            EntryView::Section { id, title } => (id, "section", Some(title), String::new()),
        })
        .collect()
}

fn ids(lib: &Library, key: &str, bundle: &str) -> Vec<String> {
    rows(lib, key, bundle).into_iter().map(|r| r.0).collect()
}

fn to_folder(parent: Option<&str>, name: Option<&str>) -> CopyDest {
    CopyDest::Folder {
        parent: parent.map(Into::into),
        name: name.map(Into::into),
    }
}

fn to_bundle(bundle: &str, before: Option<&str>) -> CopyDest {
    CopyDest::Bundle {
        bundle: bundle.into(),
        before: before.map(Into::into),
    }
}

fn entries(bundle: &str, ids: &[&str]) -> CopySource {
    CopySource::Entries {
        bundle: bundle.into(),
        ids: ids.iter().map(|s| s.to_string()).collect(),
    }
}

fn bundle_source(id: &str) -> CopySource {
    CopySource::Bundle { id: id.into() }
}

fn folder_source(id: &str) -> CopySource {
    CopySource::Folder { id: id.into() }
}

/// 묶음의 source는 파일을 직접 읽어 본다.
fn source_of(data: &TempDir, key: &str, bundle: &str) -> Option<String> {
    let store = store_of(data, key);
    let snap = store.read_snapshot(working(&store)).unwrap();
    snap.bundles
        .into_iter()
        .find(|b| b.meta.id == bundle)
        .unwrap()
        .meta
        .source
}

fn parent_of(lib: &Library, key: &str, bundle: &str) -> Option<String> {
    lib.bundle(key, bundle).unwrap().info.parent_id
}

// ---------- 구독 저장소 ----------

fn derived(parts: &[&str]) -> String {
    derived_id(parts)
}

fn aa(label: &str, title: Option<&str>, body: &str) -> Entry {
    Entry::Aa(Aa {
        id: derived(&["aa", label]),
        title: title.map(Into::into),
        tags: vec![],
        body: body.into(),
        extra: Extra::new(),
    })
}

fn sub_bundle(label: &str, parent: Option<&str>, source: Option<&str>, n: usize) -> Bundle {
    Bundle {
        meta: BundleMeta {
            format: 1,
            id: derived(&["bundle", label]),
            title: format!("구독 묶음 {label}"),
            parent: parent.map(Into::into),
            tags: vec![],
            source: source.map(Into::into),
            extra: Extra::new(),
        },
        entries: (0..n)
            .map(|i| {
                aa(
                    &format!("{label}{i}"),
                    Some(&format!("제목{i}")),
                    &format!("본문{label}{i}"),
                )
            })
            .collect(),
    }
}

fn sub_folder(label: &str, parent: Option<&str>) -> Folder {
    Folder {
        id: derived(&["folder", label]),
        name: format!("폴더 {label}"),
        parent: parent.map(Into::into),
        extra: Extra::new(),
    }
}

struct Subscribed {
    _remote: TempDir,
    data: TempDir,
    lib: Library,
    key: String,
}

/// `tester/src`를 구독한 저장소와 빈 로컬 저장소 둘.
fn subscribed(snap: Snapshot) -> (Subscribed, String) {
    aa_git::isolate_from_user_config().unwrap();
    let remote = tempfile::tempdir().unwrap();
    let path: PathBuf = remote.path().join("tester").join("src.git");
    std::fs::create_dir_all(&path).unwrap();
    let store = Store::init_bare(&path).unwrap();
    store.set_head(MAIN).unwrap();
    store
        .commit_snapshot(MAIN, &[], &snap, &aa_app::local_signature(), "시험")
        .unwrap();
    let root = remote.path().to_path_buf();
    let data = tempfile::tempdir().unwrap();
    let lib = Library::open_with(
        data.path(),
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
    .unwrap();
    let key = lib.subscribe("tester/src").unwrap().key;
    let local = lib.create_local("받는 곳").unwrap().key;
    (
        Subscribed {
            _remote: remote,
            data,
            lib,
            key,
        },
        local,
    )
}

fn simple_snapshot(bundles: Vec<Bundle>, folders: Vec<Folder>) -> Snapshot {
    Snapshot {
        manifest: Manifest::new("원본"),
        folders,
        bundles,
    }
}

// ---------- 시험 ----------

#[test]
fn copy_bundle_within_repo_gets_new_ids() {
    let (data, lib, key) = lib_with_local();
    let f = folder(&lib, &key, "폴더", None);
    let b = new_bundle(&lib, &key, "基本", None);
    add_aa(&lib, &key, &b, Some("첫째"), "본문1");
    add_section(&lib, &key, &b, "구획");
    add_aa(&lib, &key, &b, None, "본문2");
    let before = rows(&lib, &key, &b);
    let o = lib
        .copy(
            &key,
            bundle_source(&b),
            &key,
            to_folder(Some(&f), Some("基本 사본")),
        )
        .unwrap();
    assert!(o.changed && o.dirty && o.can_undo && !o.can_redo);
    assert_eq!(o.created.len(), 1);
    assert_eq!(o.bundles.len(), 1);
    assert_eq!(o.bundles[0].from, b);
    assert_eq!(o.bundles[0].to, o.created[0]);
    let copy = &o.created[0];
    let view = lib.bundle(&key, copy).unwrap();
    assert_eq!(view.info.title, "基本 사본");
    assert_eq!(view.info.parent_id.as_deref(), Some(f.as_str()));
    let after = rows(&lib, &key, copy);
    assert_eq!(after.len(), 3);
    for (old, new) in before.iter().zip(&after) {
        assert_ne!(old.0, new.0);
        assert_eq!((&old.1, &old.2, &old.3), (&new.1, &new.2, &new.3));
    }
    assert!(before.iter().all(|r| !after.iter().any(|a| a.0 == r.0)));
    assert_eq!(rows(&lib, &key, &b), before);
    assert_eq!(source_of(&data, &key, copy), None);
}

#[test]
fn copy_bundle_without_name_keeps_title() {
    let (_d, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "원래", None);
    let o = lib
        .copy(&key, bundle_source(&b), &key, to_folder(None, None))
        .unwrap();
    assert_eq!(lib.bundle(&key, &o.created[0]).unwrap().info.title, "원래");
    assert_eq!(parent_of(&lib, &key, &o.created[0]), None);
}

#[test]
fn copy_bundle_from_subscription_sets_source() {
    let b = sub_bundle("a", None, None, 2);
    let id = b.meta.id.clone();
    let (s, local) = subscribed(simple_snapshot(vec![b], vec![]));
    let o = s
        .lib
        .copy(&s.key, bundle_source(&id), &local, to_folder(None, None))
        .unwrap();
    let store = store_of(&s.data, &local);
    let snap = store.read_snapshot(working(&store)).unwrap();
    let copied = snap
        .bundles
        .iter()
        .find(|b| b.meta.id == o.created[0])
        .unwrap();
    assert_eq!(
        copied.meta.source.as_deref(),
        Some("https://github.com/tester/src")
    );
    assert_eq!(copied.entries.len(), 2);
}

#[test]
fn copy_bundle_keeps_existing_source() {
    let b = sub_bundle("a", None, Some("https://example.com/x"), 1);
    let id = b.meta.id.clone();
    let (s, local) = subscribed(simple_snapshot(vec![b], vec![]));
    let o = s
        .lib
        .copy(&s.key, bundle_source(&id), &local, to_folder(None, None))
        .unwrap();
    assert_eq!(
        source_of(&s.data, &local, &o.created[0]).as_deref(),
        Some("https://example.com/x")
    );
}

#[test]
fn copy_bundle_between_local_repos_has_no_source() {
    let (data, lib, a) = lib_with_local();
    let b = lib.create_local("둘째").unwrap().key;
    let bundle = new_bundle(&lib, &a, "묶음", None);
    add_aa(&lib, &a, &bundle, None, "x");
    let before = working(&store_of(&data, &a));
    let o = lib
        .copy(&a, bundle_source(&bundle), &b, to_folder(None, None))
        .unwrap();
    assert_eq!(source_of(&data, &b, &o.created[0]), None);
    assert_eq!(rows(&lib, &b, &o.created[0]).len(), 1);
    assert_eq!(working(&store_of(&data, &a)), before);
}

#[test]
fn copy_folder_copies_subtree() {
    let fa = sub_folder("a", None);
    let fb = sub_folder("b", Some(&fa.id));
    let b1 = sub_bundle("1", Some(&fa.id), None, 1);
    let b2 = sub_bundle("2", Some(&fb.id), None, 2);
    let b3 = sub_bundle("3", Some(&fb.id), Some("https://example.com/y"), 1);
    let (s, local) = subscribed(simple_snapshot(
        vec![b1.clone(), b2.clone(), b3.clone()],
        vec![fa.clone(), fb.clone()],
    ));
    let o = s
        .lib
        .copy(&s.key, folder_source(&fa.id), &local, to_folder(None, None))
        .unwrap();
    assert_eq!(o.created.len(), 1);
    assert_eq!(o.bundles.len(), 3);
    let store = store_of(&s.data, &local);
    let snap = store.read_snapshot(working(&store)).unwrap();
    assert_eq!(snap.folders.len(), 2);
    let top = snap.folders.iter().find(|f| f.id == o.created[0]).unwrap();
    assert_eq!(top.name, "폴더 a");
    assert_eq!(top.parent, None);
    let child = snap.folders.iter().find(|f| f.id != top.id).unwrap();
    assert_eq!(child.name, "폴더 b");
    assert_eq!(child.parent.as_deref(), Some(top.id.as_str()));
    assert_ne!(top.id, fa.id);
    assert_ne!(child.id, fb.id);
    assert_eq!(snap.bundles.len(), 3);
    for orig in [&b1, &b2, &b3] {
        let pair = o.bundles.iter().find(|p| p.from == orig.meta.id).unwrap();
        let copy = snap.bundles.iter().find(|b| b.meta.id == pair.to).unwrap();
        let want_parent = if orig.meta.parent.as_deref() == Some(fa.id.as_str()) {
            &top.id
        } else {
            &child.id
        };
        assert_eq!(copy.meta.parent.as_deref(), Some(want_parent.as_str()));
        assert_eq!(copy.meta.title, orig.meta.title);
        assert_eq!(copy.entries.len(), orig.entries.len());
        let want = orig
            .meta
            .source
            .clone()
            .unwrap_or_else(|| "https://github.com/tester/src".into());
        assert_eq!(copy.meta.source.as_deref(), Some(want.as_str()));
    }
}

#[test]
fn copy_folder_into_itself_is_allowed() {
    let (_d, lib, key) = lib_with_local();
    let a = folder(&lib, &key, "a", None);
    let inner = new_bundle(&lib, &key, "안", Some(&a));
    add_aa(&lib, &key, &inner, None, "x");
    let o = lib
        .copy(&key, folder_source(&a), &key, to_folder(Some(&a), None))
        .unwrap();
    let copy = &o.created[0];
    let under_a = lib.children(&key, Some(&a)).unwrap();
    assert_eq!(under_a.folders.len(), 1);
    assert_eq!(&under_a.folders[0].id, copy);
    assert_eq!(under_a.bundles.len(), 1);
    let under_copy = lib.children(&key, Some(copy)).unwrap();
    assert!(under_copy.folders.is_empty());
    assert_eq!(under_copy.bundles.len(), 1);
    assert_ne!(under_copy.bundles[0].id, inner);
}

#[test]
fn copy_entries_to_end_and_before() {
    let (_d, lib, key) = lib_with_local();
    let src = new_bundle(&lib, &key, "원본", None);
    let x = add_aa(&lib, &key, &src, Some("x"), "X");
    let y = add_aa(&lib, &key, &src, Some("y"), "Y");
    let z = add_aa(&lib, &key, &src, Some("z"), "Z");
    assert_eq!(ids(&lib, &key, &src), [x.clone(), y.clone(), z.clone()]);
    let dst = new_bundle(&lib, &key, "받는", None);
    let p = add_aa(&lib, &key, &dst, Some("p"), "P");
    let q = add_aa(&lib, &key, &dst, Some("q"), "Q");
    let o = lib
        .copy(
            &key,
            entries(&src, &[&z, &x]),
            &key,
            to_bundle(&dst, Some(&q)),
        )
        .unwrap();
    assert_eq!(o.created.len(), 2);
    assert!(o.bundles.is_empty());
    let r = rows(&lib, &key, &dst);
    let order: Vec<&str> = r.iter().map(|r| r.0.as_str()).collect();
    assert_eq!(
        order,
        [
            p.as_str(),
            o.created[0].as_str(),
            o.created[1].as_str(),
            q.as_str()
        ]
    );
    assert_eq!(r[1].3, "X");
    assert_eq!(r[2].3, "Z");
    // before가 없으면 맨 끝
    let o = lib
        .copy(&key, entries(&src, &[&y]), &key, to_bundle(&dst, None))
        .unwrap();
    let r = ids(&lib, &key, &dst);
    assert_eq!(r.last(), Some(&o.created[0]));
    assert_eq!(r.len(), 5);
}

#[test]
fn copy_entries_into_same_bundle_duplicates() {
    let (_d, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "b", None);
    let x = add_aa(&lib, &key, &b, Some("x"), "X");
    let y = add_aa(&lib, &key, &b, Some("y"), "Y");
    let o = lib
        .copy(&key, entries(&b, &[&x]), &key, to_bundle(&b, Some(&y)))
        .unwrap();
    assert_eq!(ids(&lib, &key, &b), [x, o.created[0].clone(), y]);
}

#[test]
fn copy_entries_includes_sections() {
    let (_d, lib, key) = lib_with_local();
    let s = new_bundle(&lib, &key, "s", None);
    let sec = add_section(&lib, &key, &s, "구획");
    let a = add_aa(&lib, &key, &s, Some("a"), "A");
    let d = new_bundle(&lib, &key, "d", None);
    let o = lib
        .copy(&key, entries(&s, &[&sec, &a]), &key, to_bundle(&d, None))
        .unwrap();
    let r = rows(&lib, &key, &d);
    assert_eq!(r.len(), 2);
    assert_eq!(r[0].1, "section");
    assert_eq!(r[0].2.as_deref(), Some("구획"));
    assert_eq!(r[1].1, "aa");
    assert_eq!(o.created, [r[0].0.clone(), r[1].0.clone()]);
    assert_ne!(r[0].0, sec);
}

#[test]
fn copy_preserves_tags_and_unknown_keys() {
    let (data, lib, key) = lib_with_local();
    drop(lib);
    let store = store_of(&data, &key);
    let main = store.tip(MAIN).unwrap().unwrap();
    let mut snap = store.read_snapshot(main).unwrap();
    let ex = |k: &str| -> Extra { [(k.to_string(), json!({"v": [1, 2]}))].into() };
    snap.folders.push(Folder {
        id: derived(&["f"]),
        name: "폴더".into(),
        parent: None,
        extra: ex("folder_unknown"),
    });
    snap.bundles.push(Bundle {
        meta: BundleMeta {
            format: 1,
            id: derived(&["b"]),
            title: "묶음".into(),
            parent: Some(derived(&["f"])),
            tags: vec!["묶음태그".into(), "둘".into()],
            source: None,
            extra: ex("meta_x"),
        },
        entries: vec![
            Entry::Aa(Aa {
                id: derived(&["a"]),
                title: Some("t".into()),
                tags: vec!["태그1".into(), "태그2".into()],
                body: "본문".into(),
                extra: ex("meta_y"),
            }),
            Entry::Section(Section {
                id: derived(&["s"]),
                title: "구획".into(),
                extra: ex("mystery"),
            }),
        ],
    });
    store
        .commit_snapshot(MAIN, &[main], &snap, &aa_app::local_signature(), "시험")
        .unwrap();
    let lib = open(data.path());
    let o = lib
        .copy(
            &key,
            folder_source(&derived(&["f"])),
            &key,
            to_folder(None, None),
        )
        .unwrap();
    let store = store_of(&data, &key);
    let snap = store.read_snapshot(working(&store)).unwrap();
    let new_folder = snap.folders.iter().find(|f| f.id == o.created[0]).unwrap();
    assert_eq!(new_folder.extra, ex("folder_unknown"));
    let new_b = snap
        .bundles
        .iter()
        .find(|b| b.meta.id == o.bundles[0].to)
        .unwrap();
    assert_eq!(new_b.meta.tags, ["묶음태그", "둘"]);
    assert_eq!(new_b.meta.extra, ex("meta_x"));
    match (&new_b.entries[0], &new_b.entries[1]) {
        (Entry::Aa(a), Entry::Section(s)) => {
            assert_eq!(a.tags, ["태그1", "태그2"]);
            assert_eq!(a.extra, ex("meta_y"));
            assert_eq!(s.extra, ex("mystery"));
        }
        other => panic!("{other:?}"),
    }
    // 항목만 복사해도 같다
    let d = new_bundle(&lib, &key, "d", None);
    let o = lib
        .copy(
            &key,
            entries(&derived(&["b"]), &[&derived(&["a"]), &derived(&["s"])]),
            &key,
            to_bundle(&d, None),
        )
        .unwrap();
    let store = store_of(&data, &key);
    let snap = store.read_snapshot(working(&store)).unwrap();
    let dest = snap.bundles.iter().find(|b| b.meta.id == d).unwrap();
    assert_eq!(dest.entries.len(), 2);
    assert_eq!(dest.entries[0].id(), o.created[0]);
    if let Entry::Aa(a) = &dest.entries[0] {
        assert_eq!(a.tags, ["태그1", "태그2"]);
        assert_eq!(a.extra, ex("meta_y"));
    } else {
        panic!()
    }
}

#[test]
fn copy_is_one_undo_step() {
    let (_d, lib, key) = lib_with_local();
    let a = folder(&lib, &key, "a", None);
    let b = new_bundle(&lib, &key, "b", Some(&a));
    add_aa(&lib, &key, &b, None, "x");
    assert!(lib.save_point(&key, "기준").unwrap());
    let o = lib
        .copy(&key, folder_source(&a), &key, to_folder(None, None))
        .unwrap();
    assert!(o.dirty);
    let u = lib.undo(&key).unwrap();
    assert!(u.changed && !u.dirty);
    assert_eq!(lib.children(&key, None).unwrap().folders.len(), 1);
    assert!(
        lib.children(&key, Some(&o.created[0]))
            .unwrap()
            .bundles
            .is_empty()
    );
}

#[test]
fn copy_reads_draft_of_source() {
    let (_d, lib, a) = lib_with_local();
    let b = lib.create_local("둘째").unwrap().key;
    let bundle = new_bundle(&lib, &a, "묶음", None);
    let x = add_aa(&lib, &a, &bundle, None, "처음");
    assert!(lib.save_point(&a, "저장").unwrap());
    lib.edit(
        &a,
        EditOp::SetBody {
            bundle: bundle.clone(),
            id: x,
            body: "고친 뒤".into(),
        },
    )
    .unwrap();
    let o = lib
        .copy(&a, bundle_source(&bundle), &b, to_folder(None, None))
        .unwrap();
    assert_eq!(rows(&lib, &b, &o.created[0])[0].3, "고친 뒤");
}

#[test]
fn copy_into_subscription_is_read_only() {
    let b = sub_bundle("a", None, None, 1);
    let id = b.meta.id.clone();
    let (s, local) = subscribed(simple_snapshot(vec![b], vec![]));
    let r = s.lib.copy(
        &local,
        bundle_source("zzzzzzzzzz"),
        &s.key,
        to_folder(None, None),
    );
    assert_eq!(r.unwrap_err(), AppError::ReadOnly { key: s.key.clone() });
    let r = s
        .lib
        .copy(&s.key, bundle_source(&id), &s.key, to_folder(None, None));
    assert_eq!(r.unwrap_err(), AppError::ReadOnly { key: s.key.clone() });
}

#[test]
fn copy_wrong_destination_kind() {
    let (_d, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "b", None);
    let f = folder(&lib, &key, "f", None);
    let x = add_aa(&lib, &key, &b, None, "x");
    for src in [bundle_source(&b), folder_source(&f)] {
        assert_eq!(
            lib.copy(&key, src, &key, to_bundle(&b, None)).unwrap_err(),
            AppError::BadDestination
        );
    }
    assert_eq!(
        lib.copy(&key, entries(&b, &[&x]), &key, to_folder(None, None))
            .unwrap_err(),
        AppError::BadDestination
    );
}

#[test]
fn copy_unknown_source_and_destination() {
    let (_d, lib, a) = lib_with_local();
    let b = lib.create_local("둘째").unwrap().key;
    let bundle = new_bundle(&lib, &a, "b", None);
    let x = add_aa(&lib, &a, &bundle, None, "x");
    let dst = new_bundle(&lib, &b, "d", None);
    let none = "zzzzzzzzzz";
    assert_eq!(
        lib.copy(&a, folder_source(none), &b, to_folder(None, None))
            .unwrap_err(),
        AppError::UnknownFolder {
            key: a.clone(),
            folder: none.into()
        }
    );
    assert_eq!(
        lib.copy(&a, bundle_source(none), &b, to_folder(None, None))
            .unwrap_err(),
        AppError::UnknownBundle {
            key: a.clone(),
            bundle: none.into()
        }
    );
    assert_eq!(
        lib.copy(&a, entries(none, &[&x]), &b, to_bundle(&dst, None))
            .unwrap_err(),
        AppError::UnknownBundle {
            key: a.clone(),
            bundle: none.into()
        }
    );
    assert_eq!(
        lib.copy(&a, entries(&bundle, &[none]), &b, to_bundle(&dst, None))
            .unwrap_err(),
        AppError::UnknownEntry {
            key: a.clone(),
            bundle: bundle.clone(),
            entry: none.into()
        }
    );
    assert_eq!(
        lib.copy(&a, bundle_source(&bundle), &b, to_folder(Some(none), None))
            .unwrap_err(),
        AppError::UnknownFolder {
            key: b.clone(),
            folder: none.into()
        }
    );
    assert_eq!(
        lib.copy(&a, entries(&bundle, &[&x]), &b, to_bundle(none, None))
            .unwrap_err(),
        AppError::UnknownBundle {
            key: b.clone(),
            bundle: none.into()
        }
    );
    assert_eq!(
        lib.copy(&a, entries(&bundle, &[&x]), &b, to_bundle(&dst, Some(none)))
            .unwrap_err(),
        AppError::UnknownEntry {
            key: b.clone(),
            bundle: dst.clone(),
            entry: none.into()
        }
    );
}

#[test]
fn copy_entries_all_or_nothing() {
    let (_d, lib, key) = lib_with_local();
    let s = new_bundle(&lib, &key, "s", None);
    let x = add_aa(&lib, &key, &s, None, "x");
    let d = new_bundle(&lib, &key, "d", None);
    let before = ids(&lib, &key, &d);
    assert!(
        lib.copy(
            &key,
            entries(&s, &[&x, "zzzzzzzzzz"]),
            &key,
            to_bundle(&d, None)
        )
        .is_err()
    );
    assert_eq!(ids(&lib, &key, &d), before);
}

#[test]
fn copy_empty_ids_changes_nothing() {
    let (_d, lib, key) = lib_with_local();
    let s = new_bundle(&lib, &key, "s", None);
    assert!(lib.save_point(&key, "기준").unwrap());
    let o = lib
        .copy(&key, entries(&s, &[]), &key, to_bundle(&s, None))
        .unwrap();
    assert!(!o.changed && !o.dirty && o.created.is_empty() && !o.can_undo);
}

#[test]
fn copy_invalid_name() {
    let (_d, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "b", None);
    for name in ["  ", "a\nb"] {
        assert_eq!(
            lib.copy(&key, bundle_source(&b), &key, to_folder(None, Some(name)))
                .unwrap_err(),
            AppError::InvalidName
        );
    }
}

fn raw_with_format(data: &TempDir, key: &str, manifest_format: u32, bundle_format: u32) -> String {
    let store = store_of(data, key);
    let main = store.tip(MAIN).unwrap().unwrap();
    let id = derived(&["newer"]);
    let bundle = format!(
        "{{\"format\":{bundle_format},\"id\":\"{id}\",\"title\":\"새\",\"parent\":null,\"tags\":[],\"source\":null}}\n"
    );
    let manifest = format!(
        "{{\"format\":{manifest_format},\"title\":\"x\",\"description\":\"\",\"language\":\"ko\"}}\n"
    );
    let path = format!("bundles/{id}.jsonl");
    let files: Vec<(&str, &[u8])> = vec![
        (MANIFEST_PATH, manifest.as_bytes()),
        (path.as_str(), bundle.as_bytes()),
    ];
    store
        .commit_raw_files(MAIN, &[main], &files, &aa_app::local_signature(), "시험")
        .unwrap();
    id
}

#[test]
fn copy_newer_format_needs_app_update() {
    // 원본 묶음
    let (data, lib, a) = lib_with_local();
    let b = lib.create_local("받는").unwrap().key;
    drop(lib);
    let newer = raw_with_format(&data, &a, 1, 2);
    let lib = open(data.path());
    assert_eq!(
        lib.copy(&a, bundle_source(&newer), &b, to_folder(None, None))
            .unwrap_err(),
        AppError::NeedsAppUpdate
    );
    // 받는 묶음
    let src = new_bundle(&lib, &b, "원본", None);
    let x = add_aa(&lib, &b, &src, None, "x");
    assert!(lib.save_point(&b, "저장").unwrap());
    assert_eq!(
        lib.copy(&b, entries(&src, &[&x]), &a, to_bundle(&newer, None))
            .unwrap_err(),
        AppError::NeedsAppUpdate
    );
    // 받는 저장소의 매니페스트
    drop(lib);
    let (data, lib, c) = lib_with_local();
    let d = lib.create_local("원본").unwrap().key;
    let bundle = new_bundle(&lib, &d, "b", None);
    drop(lib);
    raw_with_format(&data, &c, 2, 1);
    let lib = open(data.path());
    assert_eq!(
        lib.copy(&d, bundle_source(&bundle), &c, to_folder(None, None))
            .unwrap_err(),
        AppError::NeedsAppUpdate
    );
}

#[test]
fn failed_copy_leaves_destination_unchanged() {
    let (data, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "b", None);
    let x = add_aa(&lib, &key, &b, None, "x");
    let other = lib.create_local("원본").unwrap().key;
    let ob = new_bundle(&lib, &other, "ob", None);
    let before = working(&store_of(&data, &key));
    assert!(
        lib.copy(
            &other,
            bundle_source(&ob),
            &key,
            to_folder(Some("zzzzzzzzzz"), None)
        )
        .is_err()
    );
    assert!(
        lib.copy(
            &key,
            entries(&b, &[&x, "zzzzzzzzzz"]),
            &key,
            to_bundle(&b, None)
        )
        .is_err()
    );
    assert!(
        lib.copy(&key, bundle_source(&b), &key, to_folder(None, Some(" ")))
            .is_err()
    );
    assert_eq!(working(&store_of(&data, &key)), before);
    let u = lib.undo(&key).unwrap();
    assert!(u.changed); // 앞선 편집의 실행 취소 목록은 그대로다
    assert_eq!(lib.children(&key, None).unwrap().bundles.len(), 1);
}

#[test]
fn copy_json_shape() {
    let s: CopySource =
        serde_json::from_value(json!({"kind":"entries","bundle":"b","ids":["x"]})).unwrap();
    assert!(matches!(s, CopySource::Entries { .. }));
    let s: CopySource = serde_json::from_value(json!({"kind":"folder","id":"f"})).unwrap();
    assert!(matches!(s, CopySource::Folder { .. }));
    let d: CopyDest =
        serde_json::from_value(json!({"kind":"folder","parent":null,"name":"a 사본"})).unwrap();
    assert!(matches!(
        d,
        CopyDest::Folder {
            parent: None,
            name: Some(_)
        }
    ));
    let d: CopyDest =
        serde_json::from_value(json!({"kind":"bundle","bundle":"b","before":null})).unwrap();
    assert!(matches!(d, CopyDest::Bundle { before: None, .. }));
    let (_d, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "b", None);
    let o: CopyOutcome = lib
        .copy(&key, bundle_source(&b), &key, to_folder(None, None))
        .unwrap();
    assert_eq!(
        serde_json::to_value(&o).unwrap(),
        json!({
            "created": o.created,
            "bundles": [{"from": b, "to": o.created[0]}],
            "changed": true,
            "dirty": true,
            "canUndo": true,
            "canRedo": false
        })
    );
    assert_eq!(
        serde_json::to_value(AppError::BadDestination).unwrap(),
        json!({"code":"bad_destination"})
    );
}
