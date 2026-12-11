use aa_app::{
    AppError, EditOp, EntryView, ImportFile, Library, MAX_MLT_BYTES, Progress, ScannedFile,
    SkipReason,
};
use aa_mlt::Encoding;
use std::cell::RefCell;
use std::path::{Path, PathBuf};
use tempfile::TempDir;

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

fn none(_: Progress) {}

fn write(dir: &Path, rel: &str, bytes: &[u8]) -> PathBuf {
    let p = dir.join(rel);
    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
    std::fs::write(&p, bytes).unwrap();
    p
}

fn as_import(files: &[ScannedFile]) -> Vec<ImportFile> {
    files
        .iter()
        .map(|f| ImportFile {
            path: f.path.clone(),
            folders: f.folders.clone(),
            title: f.title.clone(),
            encoding: f.encoding,
        })
        .collect()
}

fn bodies(lib: &Library, key: &str, bundle: &str) -> Vec<String> {
    lib.bundle(key, bundle)
        .unwrap()
        .entries
        .into_iter()
        .map(|e| match e {
            EntryView::Aa { body, title, .. } => {
                assert!(title.is_none());
                body
            }
            EntryView::Section { .. } => panic!("구획이 없어야 한다"),
        })
        .collect()
}

#[test]
fn scan_single_file() {
    let (_d, lib, _) = lib_with_local();
    let t = tempfile::tempdir().unwrap();
    let body: String = (1..=30).map(|i| format!("줄{i}\n")).collect();
    let text = format!("{body}[SPLIT]\n둘째\n[SPLIT]\n셋째\n");
    let p = write(t.path(), "고양이.mlt", text.as_bytes());
    let r = lib.scan_mlt(std::slice::from_ref(&p), &none).unwrap();
    assert!(r.skipped.is_empty());
    let f = &r.files[0];
    assert_eq!(f.path, p.to_str().unwrap());
    assert_eq!(f.title, "고양이");
    assert_eq!(f.aa_count, 3);
    assert!(f.folders.is_empty());
    assert_eq!(f.encoding, Encoding::Utf8);
    assert!(f.sure);
    assert_eq!(f.preview.lines().count(), 20);
    assert!(f.preview.starts_with("줄1\n줄2"));
    assert!(f.preview.ends_with("줄20"));
}

#[test]
fn scan_folder_builds_folder_names() {
    let (_d, lib, _) = lib_with_local();
    let t = tempfile::tempdir().unwrap();
    let root = t.path().join("root");
    write(&root, "b/c/y.MLT", b"y");
    write(&root, "a/x.mlt", b"x");
    let r = lib.scan_mlt(&[root], &none).unwrap();
    let got: Vec<(Vec<String>, String)> = r
        .files
        .iter()
        .map(|f| (f.folders.clone(), f.title.clone()))
        .collect();
    let v = |s: &[&str]| s.iter().map(|x| x.to_string()).collect::<Vec<_>>();
    assert_eq!(
        got,
        vec![
            (v(&["root", "a"]), "x".into()),
            (v(&["root", "b", "c"]), "y".into())
        ]
    );
}

#[test]
fn scan_folder_ignores_other_extensions_hidden_and_symlinks() {
    let (_d, lib, _) = lib_with_local();
    let t = tempfile::tempdir().unwrap();
    let root = t.path().join("root");
    write(&root, "ok.mlt", b"ok");
    write(&root, "note.txt", b"no");
    write(&root, ".hidden.mlt", b"no");
    write(&root, ".dir/in.mlt", b"no");
    write(&root, "empty_dir/readme.md", b"no");
    #[cfg(unix)]
    {
        let outside = write(t.path(), "outside.mlt", b"no");
        std::os::unix::fs::symlink(&outside, root.join("link.mlt")).unwrap();
        std::os::unix::fs::symlink(root.join("."), root.join("loop")).unwrap();
    }
    let r = lib.scan_mlt(&[root], &none).unwrap();
    assert!(r.skipped.is_empty());
    let titles: Vec<&str> = r.files.iter().map(|f| f.title.as_str()).collect();
    assert_eq!(titles, ["ok"]);
}

#[test]
fn scan_skips_empty_and_too_large() {
    let (_d, lib, _) = lib_with_local();
    let t = tempfile::tempdir().unwrap();
    let root = t.path().join("r");
    write(&root, "empty.mlt", b"  \n[SPLIT]\n\n");
    let big = write(&root, "big.mlt", b"");
    std::fs::File::options()
        .write(true)
        .open(&big)
        .unwrap()
        .set_len(MAX_MLT_BYTES + 1)
        .unwrap();
    write(&root, "good.mlt", b"a");
    let r = lib.scan_mlt(std::slice::from_ref(&root), &none).unwrap();
    assert_eq!(r.files.len(), 1);
    let mut s: Vec<(String, SkipReason)> = r
        .skipped
        .iter()
        .map(|s| (s.path.clone(), s.reason))
        .collect();
    s.sort_by(|a, b| a.0.cmp(&b.0));
    assert_eq!(
        s,
        vec![
            (
                root.join("big.mlt").to_str().unwrap().into(),
                SkipReason::TooLarge
            ),
            (
                root.join("empty.mlt").to_str().unwrap().into(),
                SkipReason::Empty
            ),
        ]
    );
}

#[test]
fn scan_reports_unsure() {
    let (_d, lib, _) = lib_with_local();
    let t = tempfile::tempdir().unwrap();
    let p = write(t.path(), "u.mlt", &[0xB0, 0xA1]);
    let r = lib.scan_mlt(&[p], &none).unwrap();
    assert!(!r.files[0].sure);
    assert_eq!(r.files[0].encoding, Encoding::ShiftJis);
}

#[test]
fn scan_missing_folder_is_io() {
    let (_d, lib, _) = lib_with_local();
    let t = tempfile::tempdir().unwrap();
    let missing = t.path().join("없음");
    let e = lib
        .scan_mlt(std::slice::from_ref(&missing), &none)
        .unwrap_err();
    assert_eq!(
        e,
        AppError::Io {
            path: missing.to_str().unwrap().into()
        }
    );
    assert_eq!(
        serde_json::to_value(&e).unwrap(),
        serde_json::json!({"code":"io","path":missing.to_str().unwrap()})
    );
}

#[test]
fn scan_progress_reaches_total() {
    let (_d, lib, _) = lib_with_local();
    let t = tempfile::tempdir().unwrap();
    let root = t.path().join("r");
    for n in 0..4 {
        write(&root, &format!("{n}.mlt"), b"a");
    }
    write(&root, "empty.mlt", b"");
    let seen = RefCell::new(Vec::new());
    lib.scan_mlt(&[root], &|p| seen.borrow_mut().push((p.done, p.total)))
        .unwrap();
    assert_eq!(
        seen.into_inner(),
        vec![(1, 5), (2, 5), (3, 5), (4, 5), (5, 5)]
    );
}

#[test]
fn rescan_changes_decoding() {
    let (_d, lib, _) = lib_with_local();
    let t = tempfile::tempdir().unwrap();
    let p = write(t.path(), "k.mlt", &[0xB0, 0xA1]);
    let first = lib
        .scan_mlt(std::slice::from_ref(&p), &none)
        .unwrap()
        .files
        .remove(0);
    assert!(!first.preview.contains('가'));
    let again = lib.rescan_mlt(&p, Encoding::Cp949).unwrap();
    assert_eq!(again.preview, "가");
    assert_eq!(again.encoding, Encoding::Cp949);
    assert!(again.sure);
    assert!(again.folders.is_empty());
    assert_eq!(again.title, "k");
}

#[test]
fn import_files_into_folder() {
    let (_d, lib, key) = lib_with_local();
    let f = lib
        .edit(
            &key,
            EditOp::CreateFolder {
                parent: None,
                name: "f".into(),
            },
        )
        .unwrap()
        .created
        .unwrap();
    let t = tempfile::tempdir().unwrap();
    let a = write(t.path(), "a.mlt", "하나\n[SPLIT]\n둘\n".as_bytes());
    let b = write(t.path(), "b.mlt", "셋\r\n".as_bytes());
    let scan = lib.scan_mlt(&[a, b], &none).unwrap();
    let o = lib
        .import_mlt(&key, Some(&f), &as_import(&scan.files), &none)
        .unwrap();
    assert_eq!((o.folders, o.bundles, o.aas), (0, 2, 3));
    assert!(o.changed && o.dirty && o.can_undo && !o.can_redo);
    assert!(o.skipped.is_empty());
    let c = lib.children(&key, Some(&f)).unwrap();
    let mut titles: Vec<&str> = c.bundles.iter().map(|b| b.title.as_str()).collect();
    titles.sort();
    assert_eq!(titles, ["a", "b"]);
    let a_id = &c.bundles.iter().find(|b| b.title == "a").unwrap().id;
    assert_eq!(o.first.as_deref(), Some(a_id.as_str()));
    assert_eq!(bodies(&lib, &key, a_id), ["하나", "둘"]);
    assert!(c.bundles.iter().all(|b| b.source.is_none()));
}

#[test]
fn import_folder_tree() {
    let (_d, lib, key) = lib_with_local();
    let t = tempfile::tempdir().unwrap();
    let root = t.path().join("root");
    write(&root, "a/one.mlt", b"1");
    write(&root, "a/two.mlt", b"2");
    write(&root, "b/c/three.mlt", b"3");
    let scan = lib.scan_mlt(&[root], &none).unwrap();
    let o = lib
        .import_mlt(&key, None, &as_import(&scan.files), &none)
        .unwrap();
    assert_eq!((o.folders, o.bundles, o.aas), (4, 3, 3));
    let top = lib.children(&key, None).unwrap();
    assert_eq!(top.folders.len(), 1);
    assert_eq!(top.folders[0].name, "root");
    let mid = lib.children(&key, Some(&top.folders[0].id)).unwrap();
    let mut names: Vec<&str> = mid.folders.iter().map(|f| f.name.as_str()).collect();
    names.sort();
    assert_eq!(names, ["a", "b"]);
    let a = mid.folders.iter().find(|f| f.name == "a").unwrap();
    assert_eq!(lib.children(&key, Some(&a.id)).unwrap().bundles.len(), 2);
    let b = mid.folders.iter().find(|f| f.name == "b").unwrap();
    let bc = lib.children(&key, Some(&b.id)).unwrap();
    assert!(bc.bundles.is_empty());
    assert_eq!(bc.folders[0].name, "c");
    let c = lib.children(&key, Some(&bc.folders[0].id)).unwrap();
    assert_eq!(c.bundles[0].title, "three");
}

#[test]
fn import_is_one_undo_step() {
    let (_d, lib, key) = lib_with_local();
    let t = tempfile::tempdir().unwrap();
    let root = t.path().join("root");
    for n in 0..3 {
        write(&root, &format!("d{n}/f.mlt"), b"x");
    }
    let scan = lib.scan_mlt(&[root], &none).unwrap();
    let o = lib
        .import_mlt(&key, None, &as_import(&scan.files), &none)
        .unwrap();
    assert!(o.dirty);
    let u = lib.undo(&key).unwrap();
    assert!(u.changed && !u.dirty);
    let c = lib.children(&key, None).unwrap();
    assert!(c.folders.is_empty() && c.bundles.is_empty());
}

#[test]
fn import_skips_unreadable_but_keeps_rest() {
    let (_d, lib, key) = lib_with_local();
    let t = tempfile::tempdir().unwrap();
    let a = write(t.path(), "a.mlt", b"a");
    let b = write(t.path(), "b.mlt", b"b");
    let scan = lib.scan_mlt(&[a, b.clone()], &none).unwrap();
    std::fs::remove_file(&b).unwrap();
    let o = lib
        .import_mlt(&key, None, &as_import(&scan.files), &none)
        .unwrap();
    assert_eq!((o.bundles, o.aas), (1, 1));
    assert_eq!(o.skipped.len(), 1);
    assert_eq!(o.skipped[0].path, b.to_str().unwrap());
    assert_eq!(o.skipped[0].reason, SkipReason::Read);
}

#[test]
fn import_nothing_makes_no_commit() {
    let (_d, lib, key) = lib_with_local();
    let t = tempfile::tempdir().unwrap();
    let a = write(t.path(), "a.mlt", b"a");
    let scan = lib.scan_mlt(std::slice::from_ref(&a), &none).unwrap();
    std::fs::remove_file(&a).unwrap();
    let o = lib
        .import_mlt(&key, None, &as_import(&scan.files), &none)
        .unwrap();
    assert!(!o.changed && !o.dirty && !o.can_undo);
    assert_eq!(o.first, None);
    assert_eq!((o.folders, o.bundles, o.aas), (0, 0, 0));
    assert_eq!(o.skipped.len(), 1);
}

#[test]
fn import_into_subscription_is_read_only() {
    use aa_format::*;
    use aa_git::Store;
    let remote = tempfile::tempdir().unwrap();
    let path = remote.path().join("tester").join("r.git");
    std::fs::create_dir_all(&path).unwrap();
    let rstore = Store::init_bare(&path).unwrap();
    rstore.set_head("refs/heads/main").unwrap();
    let snap = Snapshot {
        manifest: Manifest::new("원격"),
        folders: vec![],
        bundles: vec![],
    };
    rstore
        .commit_snapshot(
            "refs/heads/main",
            &[],
            &snap,
            &aa_app::local_signature(),
            "x",
        )
        .unwrap();
    let root = remote.path().to_path_buf();
    let data = tempfile::tempdir().unwrap();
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
    let key = lib.subscribe("tester/r").unwrap().key;
    let e = lib.import_mlt(&key, None, &[], &none).unwrap_err();
    assert_eq!(e, AppError::ReadOnly { key });
}

#[test]
fn import_unknown_parent() {
    let (_d, lib, key) = lib_with_local();
    let e = lib.import_mlt(&key, Some("nope"), &[], &none).unwrap_err();
    assert_eq!(
        e,
        AppError::UnknownFolder {
            key,
            folder: "nope".into()
        }
    );
}

#[test]
fn import_keeps_duplicate_names() {
    let (_d, lib, key) = lib_with_local();
    lib.edit(
        &key,
        EditOp::CreateBundle {
            parent: None,
            title: "same".into(),
        },
    )
    .unwrap();
    lib.edit(
        &key,
        EditOp::CreateFolder {
            parent: None,
            name: "dir".into(),
        },
    )
    .unwrap();
    let t = tempfile::tempdir().unwrap();
    let p = write(t.path().join("dir").as_path(), "same.mlt", b"x");
    let scan = lib.scan_mlt(&[t.path().join("dir")], &none).unwrap();
    assert_eq!(scan.files[0].path, p.to_str().unwrap());
    lib.import_mlt(&key, None, &as_import(&scan.files), &none)
        .unwrap();
    let c = lib.children(&key, None).unwrap();
    assert_eq!(c.bundles.iter().filter(|b| b.title == "same").count(), 1);
    assert_eq!(c.folders.iter().filter(|f| f.name == "dir").count(), 2);
    let files = [ImportFile {
        path: p.to_str().unwrap().into(),
        folders: vec![],
        title: "same".into(),
        encoding: Encoding::Utf8,
    }];
    lib.import_mlt(&key, None, &files, &none).unwrap();
    let c = lib.children(&key, None).unwrap();
    assert_eq!(c.bundles.iter().filter(|b| b.title == "same").count(), 2);
}

#[test]
fn import_pending_summary() {
    let (_d, lib, key) = lib_with_local();
    let t = tempfile::tempdir().unwrap();
    let root = t.path().join("root");
    write(&root, "a/one.mlt", "1\n[SPLIT]\n2".as_bytes());
    write(&root, "two.mlt", b"3");
    let scan = lib.scan_mlt(&[root], &none).unwrap();
    lib.import_mlt(&key, None, &as_import(&scan.files), &none)
        .unwrap();
    let s = lib.pending(&key).unwrap().summary;
    assert_eq!((s.folders_added, s.bundles_added, s.aa_added), (2, 2, 3));
}
