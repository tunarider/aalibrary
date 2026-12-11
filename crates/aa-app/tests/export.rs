use aa_app::{AppError, EditOp, ExportSource, ImportFile, Library, Progress, file_stem};
use aa_mlt::Encoding;
use std::cell::RefCell;
use std::path::Path;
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

fn folder(lib: &Library, key: &str, parent: Option<&str>, name: &str) -> String {
    lib.edit(
        key,
        EditOp::CreateFolder {
            parent: parent.map(Into::into),
            name: name.into(),
        },
    )
    .unwrap()
    .created
    .unwrap()
}

fn bundle(lib: &Library, key: &str, parent: Option<&str>, title: &str, bodies: &[&str]) -> String {
    let id = lib
        .edit(
            key,
            EditOp::CreateBundle {
                parent: parent.map(Into::into),
                title: title.into(),
            },
        )
        .unwrap()
        .created
        .unwrap();
    for body in bodies {
        lib.edit(
            key,
            EditOp::AddAa {
                bundle: id.clone(),
                after: None,
                title: None,
                body: (*body).into(),
            },
        )
        .unwrap();
    }
    id
}

/// 디렉터리의 이름들(정렬).
fn names(dir: &Path) -> Vec<String> {
    let mut v: Vec<String> = std::fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    v.sort();
    v
}

#[test]
fn file_stem_replaces_forbidden() {
    assert_eq!(file_stem("a/b:c?"), "a_b_c_");
    assert_eq!(file_stem("a\\b*\"<>|\u{7}x"), "a_b______x");
}

#[test]
fn file_stem_trims_dots_and_spaces() {
    assert_eq!(file_stem("x. "), "x");
    assert_eq!(file_stem("x . . "), "x");
}

#[test]
fn file_stem_empty_is_default() {
    assert_eq!(file_stem(""), "묶음");
    assert_eq!(file_stem("..."), "묶음");
    assert_eq!(file_stem("  "), "묶음");
}

#[test]
fn file_stem_reserved() {
    assert_eq!(file_stem("con"), "_con");
    assert_eq!(file_stem("NUL"), "_NUL");
    assert_eq!(file_stem("Com9"), "_Com9");
    assert_eq!(file_stem("lpt1"), "_lpt1");
    assert_eq!(file_stem("NUL.txt"), "_NUL.txt");
    assert_eq!(file_stem("con1"), "con1");
    assert_eq!(file_stem("console"), "console");
}

#[test]
fn file_stem_long_title_is_cut() {
    // 한 바이트 글자면 글자 수 한도(100자)가 먼저 걸린다
    let long = "a".repeat(300);
    assert_eq!(file_stem(&long).chars().count(), 100);
    // 자른 자리가 점이나 공백이면 다시 뗀다.
    let t = format!("{}{}", "a".repeat(99), " ".repeat(10));
    assert_eq!(file_stem(&t), "a".repeat(99));
}

#[test]
fn file_stem_long_hangul_fits_in_200_bytes() {
    // 한글은 3바이트라 100자면 300바이트다. 흔한 리눅스 파일 시스템의 255바이트 한도를 넘지 않게 자른다.
    let long = "가".repeat(150);
    let stem = file_stem(&long);
    assert!(stem.len() <= 200, "{}", stem.len());
    assert_eq!(stem, "가".repeat(66));
    // 자른 자리 앞이 공백이나 점이면 떼어 낸다
    let mixed = format!("{} .{}", "가".repeat(66), "나".repeat(80));
    let stem = file_stem(&mixed);
    assert!(stem.len() <= 200);
    assert_eq!(stem, "가".repeat(66));
}

#[test]
fn export_bundle_writes_blocks() {
    let (_d, lib, key) = lib_with_local();
    let b = bundle(&lib, &key, None, "t", &["a", "b"]);
    // 구획은 a 뒤에 둔다.
    let view = lib.bundle(&key, &b).unwrap();
    let first = match &view.entries[0] {
        aa_app::EntryView::Aa { id, .. } => id.clone(),
        _ => panic!(),
    };
    lib.edit(
        &key,
        EditOp::AddSection {
            bundle: b.clone(),
            after: Some(first),
            title: "구획제목".into(),
        },
    )
    .unwrap();
    let out = tempfile::tempdir().unwrap();
    let dest = out.path().join("x.mlt");
    let o = lib
        .export_mlt(
            &key,
            &ExportSource::Bundle { id: b },
            &dest,
            Encoding::Utf8,
            &none,
        )
        .unwrap();
    assert_eq!((o.files, o.root.as_str()), (1, dest.to_str().unwrap()));
    let text = std::fs::read_to_string(&dest).unwrap();
    assert_eq!(text, "a\r\n[SPLIT]\r\n구획제목\r\n[SPLIT]\r\nb\r\n");
}

#[test]
fn export_empty_bundle_is_empty_file() {
    let (_d, lib, key) = lib_with_local();
    let b = bundle(&lib, &key, None, "t", &[]);
    let out = tempfile::tempdir().unwrap();
    let dest = out.path().join("x.mlt");
    lib.export_mlt(
        &key,
        &ExportSource::Bundle { id: b },
        &dest,
        Encoding::Utf8,
        &none,
    )
    .unwrap();
    assert_eq!(std::fs::read(&dest).unwrap(), b"");
}

#[test]
fn export_bundle_overwrites_dest() {
    let (_d, lib, key) = lib_with_local();
    let b = bundle(&lib, &key, None, "t", &["새"]);
    let out = tempfile::tempdir().unwrap();
    let dest = out.path().join("x.mlt");
    std::fs::write(&dest, "옛").unwrap();
    lib.export_mlt(
        &key,
        &ExportSource::Bundle { id: b },
        &dest,
        Encoding::Utf8,
        &none,
    )
    .unwrap();
    assert_eq!(std::fs::read_to_string(&dest).unwrap(), "새\r\n");
}

#[test]
fn export_bundle_failure_leaves_no_temp_file() {
    let (_d, lib, key) = lib_with_local();
    let b = bundle(&lib, &key, None, "t", &["새"]);
    let out = tempfile::tempdir().unwrap();
    // 고른 경로가 폴더라 그 자리에 파일을 놓을 수 없다
    let dest = out.path().join("x.mlt");
    std::fs::create_dir(&dest).unwrap();
    std::fs::write(dest.join("안.txt"), "그대로").unwrap();
    let e = lib
        .export_mlt(
            &key,
            &ExportSource::Bundle { id: b },
            &dest,
            Encoding::Utf8,
            &none,
        )
        .unwrap_err();
    assert_eq!(
        e,
        AppError::Io {
            path: dest.to_str().unwrap().into()
        }
    );
    assert_eq!(names(out.path()), ["x.mlt"]);
    assert_eq!(
        std::fs::read_to_string(dest.join("안.txt")).unwrap(),
        "그대로"
    );
}

#[test]
fn export_bundle_writes_through_temp_file_in_same_dir() {
    let (_d, lib, key) = lib_with_local();
    let b = bundle(&lib, &key, None, "t", &["새"]);
    let out = tempfile::tempdir().unwrap();
    let dest = out.path().join("x.mlt");
    std::fs::write(&dest, "옛").unwrap();
    lib.export_mlt(
        &key,
        &ExportSource::Bundle { id: b },
        &dest,
        Encoding::Utf8,
        &none,
    )
    .unwrap();
    assert_eq!(names(out.path()), ["x.mlt"]);
}

#[test]
fn export_bundle_sjis_bytes() {
    let (_d, lib, key) = lib_with_local();
    let b = bundle(&lib, &key, None, "t", &["二つ目", "ｱｲｳ ヽ(´ー｀)ノ"]);
    let out = tempfile::tempdir().unwrap();
    let dest = out.path().join("x.mlt");
    lib.export_mlt(
        &key,
        &ExportSource::Bundle { id: b },
        &dest,
        Encoding::ShiftJis,
        &none,
    )
    .unwrap();
    let bytes = std::fs::read(&dest).unwrap();
    let (text, bad) = aa_mlt::decode(&bytes, Encoding::ShiftJis);
    assert!(!bad);
    assert_eq!(text, "二つ目\r\n[SPLIT]\r\nｱｲｳ ヽ(´ー｀)ノ\r\n");
}

#[test]
fn export_then_import_roundtrip() {
    let (_d, lib, key) = lib_with_local();
    let b = bundle(&lib, &key, None, "원본", &["첫째", "둘째\n줄"]);
    let view = lib.bundle(&key, &b).unwrap();
    let first = match &view.entries[0] {
        aa_app::EntryView::Aa { id, .. } => id.clone(),
        _ => panic!(),
    };
    lib.edit(
        &key,
        EditOp::AddSection {
            bundle: b.clone(),
            after: Some(first),
            title: "구획".into(),
        },
    )
    .unwrap();
    let out = tempfile::tempdir().unwrap();
    let dest = out.path().join("원본.mlt");
    lib.export_mlt(
        &key,
        &ExportSource::Bundle { id: b },
        &dest,
        Encoding::Utf8,
        &none,
    )
    .unwrap();

    let scan = lib.scan_mlt(std::slice::from_ref(&dest), &none).unwrap();
    assert!(scan.skipped.is_empty());
    let files: Vec<ImportFile> = scan
        .files
        .iter()
        .map(|f| ImportFile {
            path: f.path.clone(),
            folders: f.folders.clone(),
            title: f.title.clone(),
            encoding: f.encoding,
        })
        .collect();
    let o = lib.import_mlt(&key, None, &files, &none).unwrap();
    let id = o.first.unwrap();
    let got: Vec<String> = lib
        .bundle(&key, &id)
        .unwrap()
        .entries
        .into_iter()
        .map(|e| match e {
            aa_app::EntryView::Aa { body, .. } => body,
            aa_app::EntryView::Section { .. } => panic!("구획은 AA가 된다"),
        })
        .collect();
    assert_eq!(got, ["첫째", "구획", "둘째\n줄"]);
}

#[test]
fn export_folder_keeps_structure() {
    let (_d, lib, key) = lib_with_local();
    let f = folder(&lib, &key, None, "f");
    let g = folder(&lib, &key, Some(&f), "g");
    folder(&lib, &key, Some(&f), "h");
    bundle(&lib, &key, Some(&f), "x", &["1"]);
    bundle(&lib, &key, Some(&g), "y", &["2"]);
    bundle(&lib, &key, None, "밖", &["3"]);
    let out = tempfile::tempdir().unwrap();
    let seen = RefCell::new(Vec::new());
    let o = lib
        .export_mlt(
            &key,
            &ExportSource::Folder { id: f },
            out.path(),
            Encoding::Utf8,
            &|p| seen.borrow_mut().push(p),
        )
        .unwrap();
    assert_eq!(o.files, 2);
    assert_eq!(o.root, out.path().join("f").to_str().unwrap());
    assert_eq!(names(out.path()), ["f"]);
    assert_eq!(names(&out.path().join("f")), ["g", "h", "x.mlt"]);
    assert_eq!(names(&out.path().join("f/g")), ["y.mlt"]);
    assert!(names(&out.path().join("f/h")).is_empty());
    assert_eq!(
        std::fs::read_to_string(out.path().join("f/g/y.mlt")).unwrap(),
        "2\r\n"
    );
    assert_eq!(
        *seen.borrow(),
        [
            Progress { done: 1, total: 2 },
            Progress { done: 2, total: 2 }
        ]
    );
}

#[test]
fn export_folder_dedups_names() {
    let (_d, lib, key) = lib_with_local();
    let f = folder(&lib, &key, None, "f");
    bundle(&lib, &key, Some(&f), "t", &["1"]);
    bundle(&lib, &key, Some(&f), "t", &["2"]);
    bundle(&lib, &key, Some(&f), "A", &["3"]);
    bundle(&lib, &key, Some(&f), "a", &["4"]);
    // 폴더와 파일은 같은 이름 공간이다.
    folder(&lib, &key, Some(&f), "t.mlt");
    let out = tempfile::tempdir().unwrap();
    lib.export_mlt(
        &key,
        &ExportSource::Folder { id: f },
        out.path(),
        Encoding::Utf8,
        &none,
    )
    .unwrap();
    assert_eq!(
        names(&out.path().join("f")),
        ["A.mlt", "a (2).mlt", "t (2).mlt", "t (3).mlt", "t.mlt"]
    );
}

#[test]
fn export_folder_never_overwrites() {
    let (_d, lib, key) = lib_with_local();
    let f = folder(&lib, &key, None, "f");
    bundle(&lib, &key, Some(&f), "x", &["1"]);
    let out = tempfile::tempdir().unwrap();
    std::fs::create_dir(out.path().join("f")).unwrap();
    std::fs::write(out.path().join("f/keep.txt"), "그대로").unwrap();
    let o = lib
        .export_mlt(
            &key,
            &ExportSource::Folder { id: f },
            out.path(),
            Encoding::Utf8,
            &none,
        )
        .unwrap();
    assert_eq!(o.root, out.path().join("f (2)").to_str().unwrap());
    assert_eq!(names(out.path()), ["f", "f (2)"]);
    assert_eq!(names(&out.path().join("f")), ["keep.txt"]);
    assert_eq!(names(&out.path().join("f (2)")), ["x.mlt"]);
}

#[test]
fn export_hostile_titles_stay_inside() {
    let (_d, lib, key) = lib_with_local();
    let f = folder(&lib, &key, None, "..");
    bundle(&lib, &key, Some(&f), "../../evil", &["1"]);
    bundle(&lib, &key, Some(&f), &"가".repeat(300), &["2"]);
    let out = tempfile::tempdir().unwrap();
    lib.export_mlt(
        &key,
        &ExportSource::Folder { id: f },
        out.path(),
        Encoding::Utf8,
        &none,
    )
    .unwrap();
    assert_eq!(names(out.path()), ["묶음"]);
    let inner = names(&out.path().join("묶음"));
    assert_eq!(inner.len(), 2);
    assert!(inner.contains(&".._.._evil.mlt".to_string()));
    // 한글 제목은 200바이트(66자)에서 잘린다
    assert!(inner.contains(&format!("{}.mlt", "가".repeat(66))));
}

#[test]
fn export_repo_uses_title() {
    let (_d, lib, key) = lib_with_local();
    let f = folder(&lib, &key, None, "f");
    bundle(&lib, &key, Some(&f), "x", &["1"]);
    bundle(&lib, &key, None, "루트", &["2"]);
    let out = tempfile::tempdir().unwrap();
    let o = lib
        .export_mlt(&key, &ExportSource::Repo, out.path(), Encoding::Utf8, &none)
        .unwrap();
    assert_eq!(o.files, 2);
    assert_eq!(names(out.path()), ["내 AA"]);
    assert_eq!(names(&out.path().join("내 AA")), ["f", "루트.mlt"]);
    assert_eq!(names(&out.path().join("내 AA/f")), ["x.mlt"]);
}

#[test]
fn export_uses_draft_state() {
    let (_d, lib, key) = lib_with_local();
    let b = bundle(&lib, &key, None, "t", &["옛 본문"]);
    assert!(lib.save_point(&key, "저장").unwrap());
    let id = match &lib.bundle(&key, &b).unwrap().entries[0] {
        aa_app::EntryView::Aa { id, .. } => id.clone(),
        _ => panic!(),
    };
    lib.edit(
        &key,
        EditOp::SetBody {
            bundle: b.clone(),
            id,
            body: "고친 본문".into(),
        },
    )
    .unwrap();
    let out = tempfile::tempdir().unwrap();
    let dest = out.path().join("x.mlt");
    lib.export_mlt(
        &key,
        &ExportSource::Bundle { id: b },
        &dest,
        Encoding::Utf8,
        &none,
    )
    .unwrap();
    assert_eq!(std::fs::read_to_string(&dest).unwrap(), "고친 본문\r\n");
}

#[test]
fn export_from_subscription_works() {
    use aa_format::*;
    use aa_git::Store;
    let remote = tempfile::tempdir().unwrap();
    let path = remote.path().join("tester").join("r.git");
    std::fs::create_dir_all(&path).unwrap();
    let rstore = Store::init_bare(&path).unwrap();
    rstore.set_head("refs/heads/main").unwrap();
    let bid = new_id();
    let snap = Snapshot {
        manifest: Manifest::new("원격"),
        folders: vec![],
        bundles: vec![Bundle {
            meta: BundleMeta {
                format: 1,
                id: bid.clone(),
                title: "구독 묶음".into(),
                parent: None,
                tags: vec![],
                source: None,
                extra: Extra::new(),
            },
            entries: vec![Entry::Aa(Aa {
                id: new_id(),
                title: None,
                tags: vec![],
                body: "원격 본문".into(),
                extra: Extra::new(),
            })],
        }],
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
    let out = tempfile::tempdir().unwrap();
    let o = lib
        .export_mlt(&key, &ExportSource::Repo, out.path(), Encoding::Utf8, &none)
        .unwrap();
    assert_eq!(o.files, 1);
    assert_eq!(
        std::fs::read_to_string(out.path().join("원격/구독 묶음.mlt")).unwrap(),
        "원격 본문\r\n"
    );
}

#[test]
fn check_export_counts_unmappable() {
    let (_d, lib, key) = lib_with_local();
    let hangul = bundle(&lib, &key, None, "한글", &["가나다"]);
    bundle(&lib, &key, None, "일본어", &["ｱｲｳ"]);
    let r = lib
        .check_export(&key, &ExportSource::Repo, Encoding::ShiftJis)
        .unwrap();
    assert_eq!((r.bundles, r.aas), (2, 2));
    assert_eq!(r.unmappable.len(), 1);
    assert_eq!(r.unmappable[0].bundle_id, hangul);
    assert_eq!(r.unmappable[0].title, "한글");
    assert_eq!(r.unmappable[0].count, 3);
    let r = lib
        .check_export(&key, &ExportSource::Repo, Encoding::Utf8)
        .unwrap();
    assert!(r.unmappable.is_empty());
    assert_eq!((r.bundles, r.aas), (2, 2));
    let v = serde_json::to_value(&r).unwrap();
    assert!(v.get("unmappable").is_some());
}

#[test]
fn export_cp949_is_refused() {
    let (_d, lib, key) = lib_with_local();
    let b = bundle(&lib, &key, None, "t", &["1"]);
    let out = tempfile::tempdir().unwrap();
    let dest = out.path().join("x.mlt");
    let e = lib
        .export_mlt(
            &key,
            &ExportSource::Bundle { id: b.clone() },
            &dest,
            Encoding::Cp949,
            &none,
        )
        .unwrap_err();
    assert_eq!(
        e,
        AppError::Internal {
            detail: "encoding".into()
        }
    );
    assert!(!dest.exists());
    assert!(
        lib.check_export(&key, &ExportSource::Bundle { id: b }, Encoding::Cp949)
            .is_err()
    );
}

#[test]
fn export_unknown_bundle_and_folder() {
    let (_d, lib, key) = lib_with_local();
    let out = tempfile::tempdir().unwrap();
    let e = lib
        .export_mlt(
            &key,
            &ExportSource::Bundle { id: "nope".into() },
            &out.path().join("x.mlt"),
            Encoding::Utf8,
            &none,
        )
        .unwrap_err();
    assert_eq!(
        e,
        AppError::UnknownBundle {
            key: key.clone(),
            bundle: "nope".into()
        }
    );
    let e = lib
        .export_mlt(
            &key,
            &ExportSource::Folder { id: "nope".into() },
            out.path(),
            Encoding::Utf8,
            &none,
        )
        .unwrap_err();
    assert_eq!(
        e,
        AppError::UnknownFolder {
            key,
            folder: "nope".into()
        }
    );
    assert!(names(out.path()).is_empty());
}

#[test]
fn export_missing_dest_is_io() {
    let (_d, lib, key) = lib_with_local();
    let b = bundle(&lib, &key, None, "t", &["1"]);
    let out = tempfile::tempdir().unwrap();
    let missing = out.path().join("없는 폴더");
    let e = lib
        .export_mlt(&key, &ExportSource::Repo, &missing, Encoding::Utf8, &none)
        .unwrap_err();
    assert_eq!(
        e,
        AppError::Io {
            path: missing.to_str().unwrap().into()
        }
    );
    let file = missing.join("x.mlt");
    let e = lib
        .export_mlt(
            &key,
            &ExportSource::Bundle { id: b },
            &file,
            Encoding::Utf8,
            &none,
        )
        .unwrap_err();
    assert_eq!(
        e,
        AppError::Io {
            path: file.to_str().unwrap().into()
        }
    );
}

#[test]
fn export_source_deserializes() {
    let s: ExportSource = serde_json::from_str(r#"{"kind":"bundle","id":"abc"}"#).unwrap();
    assert!(matches!(s, ExportSource::Bundle { id } if id == "abc"));
    let s: ExportSource = serde_json::from_str(r#"{"kind":"repo"}"#).unwrap();
    assert!(matches!(s, ExportSource::Repo));
}

#[test]
fn export_folder_keeps_both_when_names_look_alike_to_the_file_system() {
    let (_d, lib, key) = lib_with_local();
    let f = folder(&lib, &key, None, "f");
    let nfc = "\u{D55C}";
    let nfd = "\u{1112}\u{1161}\u{11AB}";
    bundle(&lib, &key, Some(&f), nfc, &["첫째"]);
    bundle(&lib, &key, Some(&f), nfd, &["둘째"]);
    let out = tempfile::tempdir().unwrap();
    let o = lib
        .export_mlt(
            &key,
            &ExportSource::Folder { id: f },
            out.path(),
            Encoding::Utf8,
            &none,
        )
        .unwrap();
    assert_eq!(o.files, 2);
    let dir = out.path().join("f");
    let mut contents: Vec<String> = names(&dir)
        .iter()
        .map(|n| std::fs::read_to_string(dir.join(n)).unwrap())
        .collect();
    contents.sort();
    assert_eq!(contents, ["둘째\r\n", "첫째\r\n"]);
}

#[test]
fn export_repo_includes_orphans() {
    use aa_format::*;
    use aa_git::Store;
    let remote = tempfile::tempdir().unwrap();
    let path = remote.path().join("tester").join("r.git");
    std::fs::create_dir_all(&path).unwrap();
    let rstore = Store::init_bare(&path).unwrap();
    rstore.set_head("refs/heads/main").unwrap();
    let b = |title: &str, parent: Option<&str>| Bundle {
        meta: BundleMeta {
            format: 1,
            id: new_id(),
            title: title.into(),
            parent: parent.map(Into::into),
            tags: vec![],
            source: None,
            extra: Extra::new(),
        },
        entries: vec![Entry::Aa(Aa {
            id: new_id(),
            title: None,
            tags: vec![],
            body: title.into(),
            extra: Extra::new(),
        })],
    };
    let fid = |id: &str, name: &str, parent: Option<&str>| Folder {
        id: id.into(),
        name: name.into(),
        parent: parent.map(Into::into),
        extra: Extra::new(),
    };
    let (ca, cb) = ("ccccccccc1", "ccccccccc2");
    assert!(is_valid_id(ca) && is_valid_id(cb));
    let missing = "mmmmmmmmm1";
    assert!(is_valid_id(missing));
    let snap = Snapshot {
        manifest: Manifest::new("원격"),
        folders: vec![
            fid(ca, "순환A", Some(cb)),
            fid(cb, "순환B", Some(ca)),
            fid("oooooooo01", "떨어진폴더", Some(missing)),
        ],
        bundles: vec![
            b("정상", None),
            b("떨어진묶음", Some(missing)),
            b("순환안", Some(cb)),
            b("떨어진폴더안", Some("oooooooo01")),
        ],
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
    let check = lib
        .check_export(&key, &ExportSource::Repo, Encoding::Utf8)
        .unwrap();
    assert_eq!((check.bundles, check.aas), (4, 4));
    let out = tempfile::tempdir().unwrap();
    let o = lib
        .export_mlt(&key, &ExportSource::Repo, out.path(), Encoding::Utf8, &none)
        .unwrap();
    assert_eq!(o.files, 4);
    let root = out.path().join("원격");
    // 순환은 ID가 가장 작은 폴더(순환A)에서 끊겨 맨 위로 오고, 순환B가 그 아래로 간다.
    assert_eq!(
        names(&root),
        ["떨어진묶음.mlt", "떨어진폴더", "순환A", "정상.mlt"]
    );
    assert_eq!(names(&root.join("떨어진폴더")), ["떨어진폴더안.mlt"]);
    assert_eq!(names(&root.join("순환A")), ["순환B"]);
    assert_eq!(names(&root.join("순환A/순환B")), ["순환안.mlt"]);
}
