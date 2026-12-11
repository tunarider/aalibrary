use aa_format::*;
use aa_git::{Oid, Signature, Store, noreply_signature};

use crate::{Index, IndexError, SyncStats};

const REF: &str = "refs/heads/main";

fn sig() -> Signature {
    noreply_signature("chamchi", 4242)
}

fn init_store() -> (tempfile::TempDir, Store) {
    aa_git::isolate_from_user_config().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let store = Store::init_bare(dir.path()).unwrap();
    (dir, store)
}

fn id(prefix: &str, n: usize) -> String {
    format!("{prefix}{n:0>width$}", width = 10 - prefix.len())
}

fn aa(n: usize, title: Option<&str>, tags: &[&str], body: &str) -> Entry {
    Entry::Aa(Aa {
        id: id("a", n),
        title: title.map(str::to_string),
        tags: tags.iter().map(|t| t.to_string()).collect(),
        body: body.to_string(),
        extra: Extra::new(),
    })
}

fn section(n: usize, title: &str) -> Entry {
    Entry::Section(Section {
        id: id("s", n),
        title: title.to_string(),
        extra: Extra::new(),
    })
}

fn bundle(n: usize, tags: &[&str], entries: Vec<Entry>) -> Bundle {
    Bundle {
        meta: BundleMeta {
            format: 1,
            id: id("b", n),
            title: format!("묶음{n}"),
            parent: Some(id("f", 1)),
            tags: tags.iter().map(|t| t.to_string()).collect(),
            source: None,
            extra: Extra::new(),
        },
        entries,
    }
}

fn folder(n: usize, name: &str) -> Folder {
    Folder {
        id: id("f", n),
        name: name.to_string(),
        parent: None,
        extra: Extra::new(),
    }
}

fn snap(folders: Vec<Folder>, bundles: Vec<Bundle>) -> Snapshot {
    Snapshot {
        manifest: Manifest::new("서고"),
        folders,
        bundles,
    }
}

/// 이전 커밋이 있으면 그 위에 쌓는다.
fn commit(store: &Store, prev: Option<Oid>, s: &Snapshot) -> Oid {
    let parents: Vec<Oid> = prev.into_iter().collect();
    store
        .commit_snapshot(REF, &parents, s, &sig(), "시험")
        .unwrap()
}

fn count(index: &Index, table: &str) -> i64 {
    index
        .conn
        .query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))
        .unwrap()
}

fn count_where(index: &Index, table: &str, cond: &str) -> i64 {
    index
        .conn
        .query_row(
            &format!("SELECT count(*) FROM {table} WHERE {cond}"),
            [],
            |r| r.get(0),
        )
        .unwrap()
}

fn two_bundles() -> Snapshot {
    snap(
        vec![folder(1, "동물"), folder(2, "탈것")],
        vec![
            bundle(
                1,
                &["고양이"],
                vec![
                    aa(1, Some("첫째"), &["a"], "x"),
                    aa(2, None, &[], "y"),
                    section(1, "구획"),
                    aa(3, Some("셋째"), &[], "z"),
                ],
            ),
            bundle(2, &[], vec![aa(4, None, &[], "p"), aa(5, None, &[], "q")]),
        ],
    )
}

#[test]
fn fts5_trigram_is_available() {
    Index::open_in_memory().unwrap();
}

#[test]
fn first_sync_indexes_everything() {
    let (_d, store) = init_store();
    let c = commit(&store, None, &two_bundles());
    let mut index = Index::open_in_memory().unwrap();
    let stats = index.sync("local/x", &store, c).unwrap();
    assert_eq!(
        stats,
        SyncStats {
            bundles_read: 2,
            bundles_removed: 0,
            folders_replaced: true,
            skipped: false
        }
    );
    assert_eq!(count(&index, "folders"), 2);
    assert_eq!(count(&index, "bundles"), 2);
    assert_eq!(count(&index, "items"), 6);
    let counts: Vec<i64> = index
        .conn
        .prepare("SELECT aa_count FROM bundles ORDER BY id")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert_eq!(counts, vec![3, 2]);
    assert_eq!(
        index.indexed_commit("local/x").unwrap(),
        Some(c.to_string())
    );
    let title: String = index
        .conn
        .query_row("SELECT title FROM repos", [], |r| r.get(0))
        .unwrap();
    assert_eq!(title, "서고");
    // 묶음 태그 1, AA 태그 1.
    assert_eq!(count(&index, "tags"), 2);
    // 폴더 2, 묶음 2, 제목 또는 태그가 있는 AA 2(첫째, 셋째).
    assert_eq!(count(&index, "search_rows"), 2 + 2 + 2);
    assert_eq!(count(&index, "search"), 6);
}

#[test]
fn same_commit_is_skipped() {
    let (_d, store) = init_store();
    let c = commit(&store, None, &two_bundles());
    let mut index = Index::open_in_memory().unwrap();
    index.sync("local/x", &store, c).unwrap();
    let stats = index.sync("local/x", &store, c).unwrap();
    assert_eq!(
        stats,
        SyncStats {
            skipped: true,
            ..SyncStats::default()
        }
    );
}

#[test]
fn only_changed_bundle_is_reread() {
    let (_d, store) = init_store();
    let mut s = two_bundles();
    let c1 = commit(&store, None, &s);
    let mut index = Index::open_in_memory().unwrap();
    index.sync("local/x", &store, c1).unwrap();
    s.bundles[1].entries.push(aa(6, Some("새"), &[], "n"));
    let c2 = commit(&store, Some(c1), &s);
    let stats = index.sync("local/x", &store, c2).unwrap();
    assert_eq!(
        stats,
        SyncStats {
            bundles_read: 1,
            bundles_removed: 0,
            folders_replaced: false,
            skipped: false
        }
    );
    assert_eq!(count(&index, "items"), 7);
    assert_eq!(count_where(&index, "items", "bundle_id = 'b000000001'"), 4);
    assert_eq!(count_where(&index, "items", "bundle_id = 'b000000002'"), 3);
    assert_eq!(
        count_where(&index, "bundles", "id = 'b000000002' AND aa_count = 3"),
        1
    );
    // 다시 읽어도 검색 행이 겹치지 않는다: 폴더 2, 묶음 2, AA 2 + 새 AA 1.
    assert_eq!(count(&index, "search_rows"), 7);
    assert_eq!(count(&index, "search"), 7);
}

#[test]
fn removed_bundle_is_dropped() {
    let (_d, store) = init_store();
    let mut s = two_bundles();
    let c1 = commit(&store, None, &s);
    let mut index = Index::open_in_memory().unwrap();
    index.sync("local/x", &store, c1).unwrap();
    s.bundles.remove(0);
    let c2 = commit(&store, Some(c1), &s);
    let stats = index.sync("local/x", &store, c2).unwrap();
    assert_eq!(stats.bundles_removed, 1);
    assert_eq!(stats.bundles_read, 0);
    assert_eq!(count(&index, "bundles"), 1);
    assert_eq!(count_where(&index, "items", "bundle_id = 'b000000001'"), 0);
    assert_eq!(count(&index, "tags"), 0);
    assert_eq!(
        count_where(&index, "search_rows", "bundle_id = 'b000000001'"),
        0
    );
    // 폴더 2 + 남은 묶음 1.
    assert_eq!(count(&index, "search_rows"), 3);
    assert_eq!(count(&index, "search"), 3);
}

#[test]
fn folders_change_replaces_folders_only() {
    let (_d, store) = init_store();
    let mut s = two_bundles();
    let c1 = commit(&store, None, &s);
    let mut index = Index::open_in_memory().unwrap();
    index.sync("local/x", &store, c1).unwrap();
    s.folders[0].name = "새 이름".into();
    let c2 = commit(&store, Some(c1), &s);
    let stats = index.sync("local/x", &store, c2).unwrap();
    assert_eq!(
        stats,
        SyncStats {
            bundles_read: 0,
            bundles_removed: 0,
            folders_replaced: true,
            skipped: false
        }
    );
    let name: String = index
        .conn
        .query_row(
            "SELECT name FROM folders WHERE id = 'f000000001'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(name, "새 이름");
    assert_eq!(count(&index, "folders"), 2);
    assert_eq!(count_where(&index, "search_rows", "kind = 'folder'"), 2);
    assert_eq!(count(&index, "search"), 6);
    let hit: i64 = index
        .conn
        .query_row(
            "SELECT count(*) FROM search WHERE search MATCH '\"새 이름\"'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(hit, 1);
}

#[test]
fn search_rows_only_for_titled_or_tagged_aa() {
    let (_d, store) = init_store();
    let s = snap(
        vec![],
        vec![bundle(
            1,
            &[],
            vec![
                aa(1, Some("제목"), &[], "a"),
                aa(2, None, &["태그"], "b"),
                aa(3, None, &[], "c"),
                section(1, "구획"),
            ],
        )],
    );
    let c = commit(&store, None, &s);
    let mut index = Index::open_in_memory().unwrap();
    index.sync("local/x", &store, c).unwrap();
    assert_eq!(count_where(&index, "search_rows", "kind = 'aa'"), 2);
    assert_eq!(count_where(&index, "search_rows", "kind = 'bundle'"), 1);
    // 제목 없는 AA의 title은 빈 문자열이다.
    let (title, tags): (String, String) = index
        .conn
        .query_row(
            "SELECT s.title, s.tags FROM search s JOIN search_rows r ON r.rowid = s.rowid
             WHERE r.target_id = 'a000000002'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!((title.as_str(), tags.as_str()), ("", "태그"));
    // 구획의 제목은 items에 들어간다.
    let t: Option<String> = index
        .conn
        .query_row("SELECT title FROM items WHERE kind = 'section'", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(t.as_deref(), Some("구획"));
    let none: Option<String> = index
        .conn
        .query_row("SELECT title FROM items WHERE id = 'a000000003'", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(none, None);
}

#[test]
fn preview_is_first_nonblank_line_cut_at_80_chars() {
    let (_d, store) = init_store();
    let body = format!("\n　\n{}\n둘째", "あ".repeat(100));
    let s = snap(
        vec![],
        vec![bundle(
            1,
            &[],
            vec![aa(1, None, &[], &body), section(1, "구획")],
        )],
    );
    let c = commit(&store, None, &s);
    let mut index = Index::open_in_memory().unwrap();
    index.sync("local/x", &store, c).unwrap();
    let p: String = index
        .conn
        .query_row("SELECT preview FROM items WHERE kind = 'aa'", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(p, "あ".repeat(80));
    let p: String = index
        .conn
        .query_row(
            "SELECT preview FROM items WHERE kind = 'section'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(p, "");
}

#[test]
fn two_repos_do_not_collide() {
    let (_d1, store1) = init_store();
    let (_d2, store2) = init_store();
    let c1 = commit(&store1, None, &two_bundles());
    let c2 = commit(&store2, None, &two_bundles());
    let mut index = Index::open_in_memory().unwrap();
    index.sync("a/one", &store1, c1).unwrap();
    index.sync("b/two", &store2, c2).unwrap();
    assert_eq!(count(&index, "repos"), 2);
    assert_eq!(count(&index, "bundles"), 4);
    assert_eq!(count(&index, "items"), 12);
    assert_eq!(count(&index, "folders"), 4);
    assert_eq!(count(&index, "search_rows"), 12);
    index.remove_repo("a/one").unwrap();
    assert_eq!(count(&index, "bundles"), 2);
    assert_eq!(count(&index, "items"), 6);
    assert_eq!(count(&index, "search"), 6);
    assert_eq!(index.indexed_commit("b/two").unwrap(), Some(c2.to_string()));
}

#[test]
fn remove_repo_clears_all_tables() {
    let (_d, store) = init_store();
    let c = commit(&store, None, &two_bundles());
    let mut index = Index::open_in_memory().unwrap();
    index.sync("local/x", &store, c).unwrap();
    index.remove_repo("local/x").unwrap();
    for t in [
        "repos",
        "folders",
        "bundles",
        "items",
        "tags",
        "search_rows",
        "search",
    ] {
        assert_eq!(count(&index, t), 0, "{t}");
    }
    assert_eq!(index.indexed_commit("local/x").unwrap(), None);
    // 모르는 key는 아무 일도 하지 않는다.
    index.remove_repo("nope/none").unwrap();
}

#[test]
fn failed_sync_rolls_back() {
    let (_d, store) = init_store();
    let c1 = commit(&store, None, &two_bundles());
    let mut index = Index::open_in_memory().unwrap();
    index.sync("local/x", &store, c1).unwrap();
    let before: Vec<i64> = ["repos", "bundles", "items", "tags", "search_rows", "search"]
        .iter()
        .map(|t| count(&index, t))
        .collect();

    // 파일 이름(b000000009)과 안의 ID(b000000008)가 다른 묶음.
    let bad = serialize_bundle(&bundle(8, &[], vec![aa(9, None, &[], "x")])).unwrap();
    let manifest = serialize_manifest(&Manifest::new("서고")).unwrap();
    let c2 = store
        .commit_raw_files(
            REF,
            &[c1],
            &[
                (MANIFEST_PATH, manifest.as_bytes()),
                ("bundles/b000000009.jsonl", bad.as_bytes()),
            ],
            &sig(),
            "나쁜 커밋",
        )
        .unwrap();
    let err = index.sync("local/x", &store, c2).unwrap_err();
    assert!(
        matches!(&err, IndexError::BundleIdMismatch { file, id } if file == "bundles/b000000009.jsonl" && id == "b000000008"),
        "{err:?}"
    );
    let after: Vec<i64> = ["repos", "bundles", "items", "tags", "search_rows", "search"]
        .iter()
        .map(|t| count(&index, t))
        .collect();
    assert_eq!(before, after);
    assert_eq!(
        index.indexed_commit("local/x").unwrap(),
        Some(c1.to_string())
    );

    // 새 저장소의 첫 동기화가 실패하면 repos 행도 남지 않는다.
    let (_d2, store2) = init_store();
    let c3 = store2
        .commit_raw_files(
            REF,
            &[],
            &[
                (MANIFEST_PATH, manifest.as_bytes()),
                ("bundles/b000000009.jsonl", bad.as_bytes()),
            ],
            &sig(),
            "나쁜 커밋",
        )
        .unwrap();
    index.sync("local/y", &store2, c3).unwrap_err();
    assert_eq!(count(&index, "repos"), 1);
    assert_eq!(index.indexed_commit("local/y").unwrap(), None);
}

#[test]
fn schema_version_mismatch_rebuilds() {
    let (_d, store) = init_store();
    let c = commit(&store, None, &two_bundles());
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("index.db");
    {
        let mut index = Index::open(&path).unwrap();
        index.sync("local/x", &store, c).unwrap();
        assert_eq!(count(&index, "items"), 6);
        index.conn.pragma_update(None, "user_version", 99).unwrap();
    }
    let index = Index::open(&path).unwrap();
    for t in ["repos", "bundles", "items", "search_rows", "search"] {
        assert_eq!(count(&index, t), 0, "{t}");
    }
    let v: i64 = index
        .conn
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .unwrap();
    assert_eq!(v, 1);
}

#[test]
fn too_new_format_is_still_indexed() {
    let (_d, store) = init_store();
    let text = serialize_bundle(&bundle(1, &[], vec![aa(1, Some("t"), &[], "x")])).unwrap();
    assert!(text.contains("\"format\":1"));
    let text = text.replacen("\"format\":1", "\"format\":2", 1);
    let manifest = serialize_manifest(&Manifest::new("서고")).unwrap();
    let c = store
        .commit_raw_files(
            REF,
            &[],
            &[
                (MANIFEST_PATH, manifest.as_bytes()),
                ("bundles/b000000001.jsonl", text.as_bytes()),
            ],
            &sig(),
            "형식 2",
        )
        .unwrap();
    let mut index = Index::open_in_memory().unwrap();
    let stats = index.sync("local/x", &store, c).unwrap();
    assert_eq!(stats.bundles_read, 1);
    assert_eq!(count(&index, "items"), 1);
    // folders.jsonl이 없는 저장소.
    assert!(!stats.folders_replaced);
    let fb: Option<String> = index
        .conn
        .query_row("SELECT folders_blob FROM repos", [], |r| r.get(0))
        .unwrap();
    assert_eq!(fb, None);
}

#[test]
fn duplicate_item_ids_across_bundles_keep_their_own_rows() {
    let (_d, store) = init_store();
    let mut s = snap(
        vec![],
        vec![
            bundle(1, &[], vec![aa(1, Some("가"), &["갑"], "x")]),
            bundle(2, &[], vec![aa(1, Some("나"), &["을"], "y")]),
        ],
    );
    let c1 = commit(&store, None, &s);
    let mut index = Index::open_in_memory().unwrap();
    index.sync("local/x", &store, c1).unwrap();
    assert_eq!(count(&index, "items"), 2);
    assert_eq!(count_where(&index, "tags", "target_kind = 'aa'"), 2);
    assert_eq!(count_where(&index, "search_rows", "kind = 'aa'"), 2);

    s.bundles[0].entries = vec![aa(1, Some("다"), &["병"], "x")];
    let c2 = commit(&store, Some(c1), &s);
    let stats = index.sync("local/x", &store, c2).unwrap();
    assert_eq!(stats.bundles_read, 1);

    let tag_of = |bundle: &str| -> String {
        index
            .conn
            .query_row(
                "SELECT tag FROM tags WHERE bundle_id = ?1 AND target_kind = 'aa'",
                [bundle],
                |r| r.get(0),
            )
            .unwrap()
    };
    assert_eq!(tag_of("b000000001"), "병");
    assert_eq!(tag_of("b000000002"), "을");
    let title_of = |bundle: &str| -> String {
        index
            .conn
            .query_row(
                "SELECT s.title FROM search s JOIN search_rows r ON r.rowid = s.rowid
                 WHERE r.kind = 'aa' AND r.bundle_id = ?1",
                [bundle],
                |r| r.get(0),
            )
            .unwrap()
    };
    assert_eq!(title_of("b000000001"), "다");
    assert_eq!(title_of("b000000002"), "나");
    assert_eq!(count(&index, "items"), 2);
    assert_eq!(count_where(&index, "tags", "target_kind = 'aa'"), 2);
    assert_eq!(count_where(&index, "search_rows", "kind = 'aa'"), 2);
}

#[test]
fn broken_bundle_error_names_its_path() {
    let (_d, store) = init_store();
    let manifest = serialize_manifest(&Manifest::new("서고")).unwrap();
    let c = store
        .commit_raw_files(
            REF,
            &[],
            &[
                (MANIFEST_PATH, manifest.as_bytes()),
                ("bundles/b000000001.jsonl", b"{\n"),
            ],
            &sig(),
            "깨진 묶음",
        )
        .unwrap();
    let mut index = Index::open_in_memory().unwrap();
    let err = index.sync("local/x", &store, c).unwrap_err();
    assert!(
        matches!(&err, IndexError::Git(aa_git::GitError::Format(FormatError::Json { file, line: 1, .. })) if file == "bundles/b000000001.jsonl"),
        "{err:?}"
    );
}

#[test]
fn duplicate_ids_in_one_file_keep_the_first() {
    let (_d, store) = init_store();
    let manifest = serialize_manifest(&Manifest::new("서고")).unwrap();
    // 같은 ID(a000000001)가 AA, AA, 구획으로 세 번 나온다.
    let dup_section = Entry::Section(Section {
        id: id("a", 1),
        title: "구획".into(),
        extra: Extra::new(),
    });
    let b = bundle(
        1,
        &[],
        vec![
            aa(1, Some("처음"), &["갑"], "x"),
            aa(1, Some("나중"), &["을"], "y"),
            aa(2, None, &[], "z"),
            dup_section,
        ],
    );
    let bundle_text = serialize_bundle(&b).unwrap();
    let folders_text =
        serialize_folders(&[folder(1, "처음"), folder(1, "나중"), folder(2, "둘")]).unwrap();
    let c = store
        .commit_raw_files(
            REF,
            &[],
            &[
                (MANIFEST_PATH, manifest.as_bytes()),
                (FOLDERS_PATH, folders_text.as_bytes()),
                ("bundles/b000000001.jsonl", bundle_text.as_bytes()),
            ],
            &sig(),
            "중복",
        )
        .unwrap();
    let mut index = Index::open_in_memory().unwrap();
    index.sync("local/x", &store, c).unwrap();

    let items = index.items("local/x", &id("b", 1)).unwrap();
    let got: Vec<(&str, usize, Option<&str>, Vec<&str>)> = items
        .iter()
        .map(|i| {
            (
                i.id.as_str(),
                i.position,
                i.title.as_deref(),
                i.tags.iter().map(String::as_str).collect(),
            )
        })
        .collect();
    assert_eq!(
        got,
        vec![
            ("a000000001", 0, Some("처음"), vec!["갑"]),
            ("a000000002", 2, None, vec![]),
        ]
    );
    assert_eq!(
        index
            .bundle("local/x", &id("b", 1))
            .unwrap()
            .unwrap()
            .aa_count,
        2
    );
    assert_eq!(count_where(&index, "tags", "target_kind = 'aa'"), 1);
    assert_eq!(count_where(&index, "search_rows", "kind = 'aa'"), 1);
    assert!(index.search("나중", 10).unwrap().is_empty());

    let (folders, _) = index.children("local/x", None).unwrap();
    let got: Vec<(&str, &str)> = folders
        .iter()
        .map(|f| (f.id.as_str(), f.name.as_str()))
        .collect();
    assert_eq!(got, vec![("f000000002", "둘"), ("f000000001", "처음")]);
    assert_eq!(count_where(&index, "search_rows", "kind = 'folder'"), 2);
}

#[test]
fn folders_file_removed_in_next_commit() {
    let (_d, store) = init_store();
    let s = two_bundles();
    let c1 = commit(&store, None, &s);
    let mut index = Index::open_in_memory().unwrap();
    index.sync("local/x", &store, c1).unwrap();
    assert_eq!(count(&index, "folders"), 2);

    let manifest = serialize_manifest(&s.manifest).unwrap();
    let b1 = serialize_bundle(&s.bundles[0]).unwrap();
    let b2 = serialize_bundle(&s.bundles[1]).unwrap();
    let c2 = store
        .commit_raw_files(
            REF,
            &[c1],
            &[
                (MANIFEST_PATH, manifest.as_bytes()),
                ("bundles/b000000001.jsonl", b1.as_bytes()),
                ("bundles/b000000002.jsonl", b2.as_bytes()),
            ],
            &sig(),
            "폴더 파일 삭제",
        )
        .unwrap();
    let stats = index.sync("local/x", &store, c2).unwrap();
    assert_eq!(
        stats,
        SyncStats {
            bundles_read: 0,
            bundles_removed: 0,
            folders_replaced: true,
            skipped: false
        }
    );
    assert_eq!(count(&index, "folders"), 0);
    assert_eq!(count_where(&index, "search_rows", "kind = 'folder'"), 0);
    assert_eq!(count(&index, "search"), count(&index, "search_rows"));
    let fb: Option<String> = index
        .conn
        .query_row("SELECT folders_blob FROM repos", [], |r| r.get(0))
        .unwrap();
    assert_eq!(fb, None);
    // 폴더가 사라져 묶음은 최상위에 보인다.
    let (_, bundles) = index.children("local/x", None).unwrap();
    assert_eq!(bundles.len(), 2);
}

// ---------- 조회 ----------

use crate::{BundleRow, FolderRow, ItemKind};

fn named_folder(n: usize, name: &str, parent: Option<usize>) -> Folder {
    Folder {
        id: id("f", n),
        name: name.to_string(),
        parent: parent.map(|p| id("f", p)),
        extra: Extra::new(),
    }
}

fn titled_bundle(n: usize, title: &str, parent: Option<usize>, tags: &[&str]) -> Bundle {
    let mut b = bundle(n, tags, vec![aa(n, None, &[], "x")]);
    b.meta.title = title.to_string();
    b.meta.parent = parent.map(|p| id("f", p));
    b
}

/// 폴더 や(1) 아래 やる夫(2), 최상위 か(3). 묶음 基本(1, やる夫 안), 表情(2, や 안), 雑(3, 최상위).
fn tree_snapshot() -> Snapshot {
    snap(
        vec![
            named_folder(1, "や", None),
            named_folder(2, "やる夫", Some(1)),
            named_folder(3, "か", None),
        ],
        vec![
            titled_bundle(1, "基本", Some(2), &["やる夫"]),
            titled_bundle(2, "表情", Some(1), &[]),
            titled_bundle(3, "雑", None, &[]),
        ],
    )
}

fn synced(s: &Snapshot) -> (tempfile::TempDir, Store, Index, Oid) {
    let (d, store) = init_store();
    let c = commit(&store, None, s);
    let mut index = Index::open_in_memory().unwrap();
    index.sync("local/x", &store, c).unwrap();
    (d, store, index, c)
}

fn folder_names(v: &[FolderRow]) -> Vec<&str> {
    v.iter().map(|f| f.name.as_str()).collect()
}

fn bundle_titles(v: &[BundleRow]) -> Vec<&str> {
    v.iter().map(|b| b.title.as_str()).collect()
}

#[test]
fn repos_sorted_by_key() {
    let (_d, store, mut index, c) = synced(&tree_snapshot());
    index.sync("a/z", &store, c).unwrap();
    let repos = index.repos().unwrap();
    let keys: Vec<&str> = repos.iter().map(|r| r.key.as_str()).collect();
    assert_eq!(keys, vec!["a/z", "local/x"]);
    assert_eq!(repos[0].title, "서고");
    assert_eq!(repos[0].indexed_commit, Some(c.to_string()));
}

#[test]
fn children_of_root_and_folder() {
    let (_d, _s, index, _c) = synced(&tree_snapshot());
    let (folders, bundles) = index.children("local/x", None).unwrap();
    assert_eq!(folder_names(&folders), vec!["か", "や"]);
    assert_eq!(bundle_titles(&bundles), vec!["雑"]);
    let (folders, bundles) = index.children("local/x", Some(&id("f", 1))).unwrap();
    assert_eq!(folder_names(&folders), vec!["やる夫"]);
    assert_eq!(folders[0].parent_id, Some(id("f", 1)));
    assert_eq!(bundle_titles(&bundles), vec!["表情"]);
}

#[test]
fn children_of_root_include_those_with_missing_parent() {
    let s = snap(
        vec![
            named_folder(1, "있음", None),
            named_folder(2, "고아", Some(9)),
            named_folder(3, "안", Some(1)),
        ],
        vec![
            titled_bundle(1, "고아 묶음", Some(8), &[]),
            titled_bundle(2, "최상위", None, &[]),
            titled_bundle(3, "안 묶음", Some(1), &[]),
        ],
    );
    let (_d, _s, index, _c) = synced(&s);
    let (folders, bundles) = index.children("local/x", None).unwrap();
    assert_eq!(folder_names(&folders), vec!["고아", "있음"]);
    assert_eq!(bundle_titles(&bundles), vec!["고아 묶음", "최상위"]);
    // 부모가 있는 것은 그 부모 아래에만 나온다.
    let (folders, bundles) = index.children("local/x", Some(&id("f", 1))).unwrap();
    assert_eq!(folder_names(&folders), vec!["안"]);
    assert_eq!(bundle_titles(&bundles), vec!["안 묶음"]);
}

#[test]
fn children_sorted_by_name_then_id() {
    let s = snap(
        vec![
            named_folder(2, "같음", None),
            named_folder(1, "같음", None),
            named_folder(3, "가", None),
        ],
        vec![
            titled_bundle(5, "같음", None, &[]),
            titled_bundle(4, "같음", None, &[]),
        ],
    );
    let (_d, _s, index, _c) = synced(&s);
    let (folders, bundles) = index.children("local/x", None).unwrap();
    let ids: Vec<&str> = folders.iter().map(|f| f.id.as_str()).collect();
    assert_eq!(ids, vec!["f000000003", "f000000001", "f000000002"]);
    let ids: Vec<&str> = bundles.iter().map(|b| b.id.as_str()).collect();
    assert_eq!(ids, vec!["b000000004", "b000000005"]);
}

#[test]
fn items_in_position_order_with_tags() {
    let (_d, _s, index, _c) = synced(&two_bundles());
    let items = index.items("local/x", &id("b", 1)).unwrap();
    type Got<'a> = (usize, ItemKind, Option<&'a str>, &'a str, Vec<&'a str>);
    let got: Vec<Got> = items
        .iter()
        .map(|i| {
            (
                i.position,
                i.kind,
                i.title.as_deref(),
                i.preview.as_str(),
                i.tags.iter().map(String::as_str).collect(),
            )
        })
        .collect();
    assert_eq!(
        got,
        vec![
            (0, ItemKind::Aa, Some("첫째"), "x", vec!["a"]),
            (1, ItemKind::Aa, None, "y", vec![]),
            (2, ItemKind::Section, Some("구획"), "", vec![]),
            (3, ItemKind::Aa, Some("셋째"), "z", vec![]),
        ]
    );
    assert_eq!(items[0].id, id("a", 1));
    assert_eq!(items[2].id, id("s", 1));
}

#[test]
fn tags_keep_file_order_and_bundles_are_separate() {
    // 같은 AA ID가 두 묶음에 있어도 태그가 섞이지 않는다.
    let s = snap(
        vec![],
        vec![
            bundle(
                1,
                &["다", "가", "나"],
                vec![aa(1, None, &["z", "b", "m"], "x")],
            ),
            bundle(2, &[], vec![aa(1, None, &["q"], "x")]),
        ],
    );
    let (_d, _s, index, _c) = synced(&s);
    let items = index.items("local/x", &id("b", 1)).unwrap();
    assert_eq!(items[0].tags, vec!["z", "b", "m"]);
    let items = index.items("local/x", &id("b", 2)).unwrap();
    assert_eq!(items[0].tags, vec!["q"]);
    let b = index.bundle("local/x", &id("b", 1)).unwrap().unwrap();
    assert_eq!(b.tags, vec!["다", "가", "나"]);
    assert_eq!(b.aa_count, 1);
}

#[test]
fn bundle_row_has_blob_and_tags() {
    let (_d, store, index, c) = synced(&tree_snapshot());
    let b = index.bundle("local/x", &id("b", 1)).unwrap().unwrap();
    let blobs = store.bundle_blobs(c).unwrap();
    let blob = blobs.iter().find(|(n, _)| *n == id("b", 1)).unwrap().1;
    assert_eq!(b.blob_oid, blob.to_string());
    assert_eq!(b.tags, vec!["やる夫"]);
    assert_eq!(b.title, "基本");
    assert_eq!(b.parent_id, Some(id("f", 2)));
    assert_eq!(b.source, None);
    assert_eq!(b.aa_count, 1);
}

#[test]
fn folder_path_from_root() {
    let (_d, _s, index, _c) = synced(&tree_snapshot());
    let path = index.folder_path("local/x", &id("f", 2)).unwrap();
    assert_eq!(folder_names(&path), vec!["や", "やる夫"]);
    let path = index.folder_path("local/x", &id("f", 3)).unwrap();
    assert_eq!(folder_names(&path), vec!["か"]);
}

#[test]
fn folder_path_of_folder_without_ancestors_is_itself() {
    let s = snap(
        vec![
            named_folder(1, "최상위", None),
            named_folder(2, "고아", Some(9)),
        ],
        vec![],
    );
    let (_d, _s, index, _c) = synced(&s);
    let path = index.folder_path("local/x", &id("f", 1)).unwrap();
    assert_eq!(
        path,
        vec![FolderRow {
            id: id("f", 1),
            name: "최상위".into(),
            parent_id: None
        }]
    );
    // 부모가 없는 폴더를 가리키면 그 폴더에서 멈춘다.
    let path = index.folder_path("local/x", &id("f", 2)).unwrap();
    assert_eq!(folder_names(&path), vec!["고아"]);
}

#[test]
fn bundles_under_includes_descendants() {
    let (_d, _s, index, _c) = synced(&tree_snapshot());
    let b = index.bundles_under("local/x", &id("f", 1)).unwrap();
    assert_eq!(bundle_titles(&b), vec!["基本", "表情"]);
    assert_eq!(b[0].tags, vec!["やる夫"]);
    let b = index.bundles_under("local/x", &id("f", 2)).unwrap();
    assert_eq!(bundle_titles(&b), vec!["基本"]);
}

#[test]
fn cyclic_folders_terminate() {
    let s = snap(
        vec![named_folder(1, "a", Some(2)), named_folder(2, "b", Some(1))],
        vec![
            titled_bundle(1, "x", Some(1), &["t"]),
            titled_bundle(2, "y", Some(2), &[]),
        ],
    );
    let (_d, _s, index, _c) = synced(&s);
    let path = index.folder_path("local/x", &id("f", 1)).unwrap();
    let path_ids: Vec<&str> = path.iter().map(|f| f.id.as_str()).collect();
    // 위로 올라가다 이미 본 폴더에서 멈춘다. 중복이 없고 마지막이 요청한 폴더다.
    assert_eq!(path_ids, vec!["f000000002", "f000000001"]);
    let b = index.bundles_under("local/x", &id("f", 1)).unwrap();
    let mut ids: Vec<&str> = b.iter().map(|b| b.id.as_str()).collect();
    let n = ids.len();
    ids.sort();
    ids.dedup();
    assert_eq!(ids.len(), n);
}

#[test]
fn unknown_key_and_ids_are_empty() {
    let (_d, _s, index, _c) = synced(&tree_snapshot());
    assert_eq!(index.children("nope", None).unwrap(), (vec![], vec![]));
    assert_eq!(index.bundle("nope", &id("b", 1)).unwrap(), None);
    assert!(index.items("nope", &id("b", 1)).unwrap().is_empty());
    assert!(index.folder_path("nope", &id("f", 1)).unwrap().is_empty());
    assert!(index.bundles_under("nope", &id("f", 1)).unwrap().is_empty());
    assert_eq!(index.bundle("local/x", "b999999999").unwrap(), None);
    assert!(index.items("local/x", "b999999999").unwrap().is_empty());
    assert!(
        index
            .folder_path("local/x", "f999999999")
            .unwrap()
            .is_empty()
    );
    assert!(
        index
            .bundles_under("local/x", "f999999999")
            .unwrap()
            .is_empty()
    );
    assert_eq!(
        index.children("local/x", Some("f999999999")).unwrap(),
        (vec![], vec![])
    );
}

// ---------- 검색 ----------

use crate::{Hit, HitKind};

const WEIRD: &str = "100% \"진짜\" a_b*c -d";

/// 저장소 `local/x`와 `local/y`. 고정 데이터는 계획의 Task 10 참조.
fn search_fixture() -> (Vec<tempfile::TempDir>, Vec<Store>, Index, Oid, Oid) {
    let (d1, s1) = init_store();
    let (d2, s2) = init_store();
    let first = snap(
        vec![folder(1, "やる夫系")],
        vec![bundle(
            1,
            &["やる夫"],
            vec![
                aa(1, Some("웃는 얼굴"), &["웃음"], "a"),
                aa(2, Some("우는 얼굴"), &[], "b"),
                aa(3, Some(WEIRD), &[], "c"),
                aa(4, None, &[], "웃음"),
            ],
        )],
    );
    let mut b = bundle(2, &[], vec![aa(5, Some("웃는 고양이"), &[], "d")]);
    b.meta.title = "다른".to_string();
    let second = snap(vec![], vec![b]);
    let mut first = first;
    first.bundles[0].meta.title = "基本表情".to_string();
    let c1 = commit(&s1, None, &first);
    let c2 = commit(&s2, None, &second);
    let mut index = Index::open_in_memory().unwrap();
    index.sync("local/x", &s1, c1).unwrap();
    index.sync("local/y", &s2, c2).unwrap();
    (vec![d1, d2], vec![s1, s2], index, c1, c2)
}

/// (repo_key, 종류, 제목) 목록.
fn summary(hits: &[Hit]) -> Vec<(&str, HitKind, &str)> {
    hits.iter()
        .map(|h| (h.repo_key.as_str(), h.kind, h.title.as_str()))
        .collect()
}

fn titles(hits: &[Hit]) -> Vec<&str> {
    hits.iter().map(|h| h.title.as_str()).collect()
}

#[test]
fn three_char_substring() {
    let (_d, _s, index, ..) = search_fixture();
    let hits = index.search("やる夫", 50).unwrap();
    assert_eq!(
        summary(&hits),
        vec![
            ("local/x", HitKind::Folder, "やる夫系"),
            ("local/x", HitKind::Bundle, "基本表情"),
        ]
    );
    assert_eq!(hits[1].tags, vec!["やる夫"]);
    assert_eq!(hits[1].bundle_id, None);
    assert_eq!(hits[0].id, id("f", 1));
}

#[test]
fn two_char_query_uses_scan() {
    let (_d, _s, index, ..) = search_fixture();
    let hits = index.search("웃음", 50).unwrap();
    assert_eq!(summary(&hits), vec![("local/x", HitKind::Aa, "웃는 얼굴")]);
    assert_eq!(hits[0].tags, vec!["웃음"]);
    assert_eq!(hits[0].id, id("a", 1));
    assert_eq!(hits[0].bundle_id, Some(id("b", 1)));
}

#[test]
fn one_char_query() {
    let (_d, _s, index, ..) = search_fixture();
    let hits = index.search("夫", 50).unwrap();
    assert_eq!(
        summary(&hits),
        vec![
            ("local/x", HitKind::Folder, "やる夫系"),
            ("local/x", HitKind::Bundle, "基本表情"),
        ]
    );
}

#[test]
fn all_words_must_match() {
    let (_d, _s, index, ..) = search_fixture();
    let hits = index.search("웃는 얼굴", 50).unwrap();
    assert_eq!(titles(&hits), vec!["웃는 얼굴"]);
}

#[test]
fn mixed_short_and_long_words() {
    let (_d, _s, index, ..) = search_fixture();
    assert_eq!(
        titles(&index.search("얼굴 웃는", 50).unwrap()),
        vec!["웃는 얼굴"]
    );
    assert_eq!(
        titles(&index.search("웃 얼굴", 50).unwrap()),
        vec!["웃는 얼굴"]
    );
}

#[test]
fn across_repositories() {
    let (_d, _s, index, ..) = search_fixture();
    let hits = index.search("웃는", 50).unwrap();
    assert_eq!(
        summary(&hits),
        vec![
            ("local/y", HitKind::Aa, "웃는 고양이"),
            ("local/x", HitKind::Aa, "웃는 얼굴"),
        ]
    );
}

#[test]
fn body_is_not_searched() {
    let (_d, _s, index, ..) = search_fixture();
    let hits = index.search("웃음", 50).unwrap();
    assert!(hits.iter().all(|h| h.id != id("a", 4)));
}

#[test]
fn fts_syntax_characters_are_literal() {
    let (_d, _s, index, ..) = search_fixture();
    for q in ["\"진짜\"", "a_b*c", "-d", "100%", "\""] {
        let hits = index.search(q, 50).unwrap();
        assert_eq!(titles(&hits), vec![WEIRD], "query {q}");
    }
    for q in ["AND", "("] {
        assert!(index.search(q, 50).unwrap().is_empty(), "query {q}");
    }
}

#[test]
fn like_wildcards_are_literal() {
    let (_d, _s, index, ..) = search_fixture();
    for q in ["%", "_"] {
        assert_eq!(titles(&index.search(q, 50).unwrap()), vec![WEIRD], "{q}");
    }
    assert!(index.search("\\", 50).unwrap().is_empty());
}

#[test]
fn ascii_case_insensitive() {
    let (_d, _s, index, ..) = search_fixture();
    assert_eq!(titles(&index.search("A_B", 50).unwrap()), vec![WEIRD]);
    assert_eq!(titles(&index.search("A_B*C", 50).unwrap()), vec![WEIRD]);
}

#[test]
fn empty_and_whitespace_query() {
    let (_d, _s, index, ..) = search_fixture();
    assert!(index.search("", 50).unwrap().is_empty());
    assert!(index.search("  ", 50).unwrap().is_empty());
}

#[test]
fn limit_and_order() {
    let (_d, _s, index, ..) = search_fixture();
    let hits = index.search("얼굴", 1).unwrap();
    assert_eq!(titles(&hits), vec!["우는 얼굴"]);
    assert_eq!(titles(&index.search("얼굴", 50).unwrap()).len(), 2);
    assert!(index.search("얼굴", 0).unwrap().is_empty());
}

#[test]
fn removed_repo_is_not_found() {
    let (_d, _s, mut index, ..) = search_fixture();
    index.remove_repo("local/x").unwrap();
    let hits = index.search("웃는", 50).unwrap();
    assert_eq!(
        summary(&hits),
        vec![("local/y", HitKind::Aa, "웃는 고양이")]
    );
}

#[test]
fn search_follows_resync() {
    let (_d, stores, mut index, c1, _) = search_fixture();
    let mut snapshot = stores[0].read_snapshot(c1).unwrap();
    if let Entry::Aa(a) = &mut snapshot.bundles[0].entries[1] {
        a.title = Some("새로운 표정".to_string());
    }
    let c = commit(&stores[0], Some(c1), &snapshot);
    index.sync("local/x", &stores[0], c).unwrap();
    assert!(index.search("우는", 50).unwrap().is_empty());
    assert_eq!(
        titles(&index.search("새로운", 50).unwrap()),
        vec!["새로운 표정"]
    );
}
