//! `diff`와 `summarize`의 시나리오 시험.

use aa_format::{Entry, Snapshot};
use aa_merge::testkit::*;
use aa_merge::*;
use serde_json::json;

const A1: &str = "a000000001";
const A2: &str = "a000000002";
const A3: &str = "a000000003";
const A4: &str = "a000000004";
const A5: &str = "a000000005";
const B1: &str = "b000000001";
const B2: &str = "b000000002";
const S1: &str = "s000000001";
const F1: &str = "f000000001";

fn s(x: &str) -> String {
    x.to_string()
}

fn one(entries: Vec<Entry>) -> Snapshot {
    snap(vec![], vec![bundle(B1, None, entries)])
}

#[test]
fn manifest_change_alone_is_in_summary() {
    let old = one(vec![]);
    let mut new = old.clone();
    new.manifest.title = "새 제목".into();
    let sum = summarize(&diff(&old, &new));
    assert!(sum.manifest_modified);
    assert!(!sum.is_empty());
    assert_eq!(
        Summary {
            manifest_modified: false,
            ..sum
        },
        Summary::default()
    );
}

#[test]
fn nonempty_diff_gives_nonempty_summary() {
    assert!(summarize(&[]).is_empty());
    let base = snap(
        vec![folder(F1, "f", None)],
        vec![
            bundle(B1, Some(F1), vec![aa(A1, "a"), sec(S1, "s")]),
            bundle(B2, None, vec![aa(A2, "b")]),
        ],
    );
    let mut manifest = base.clone();
    manifest.manifest.extra.insert("x".into(), json!(1));
    let mut section_moved = base.clone();
    let sec_entry = section_moved.bundles[0].entries.remove(1);
    section_moved.bundles[1].entries.push(sec_entry);
    let mut reordered = base.clone();
    reordered.bundles[0].entries.swap(0, 1);
    let mut folder_renamed = base.clone();
    folder_renamed.folders[0].name = "g".into();
    let mut kind_changed = base.clone();
    kind_changed.bundles[1].entries[0] = sec(A2, "구획");
    for new in [
        manifest,
        section_moved,
        reordered,
        folder_renamed,
        kind_changed,
        snap(vec![], vec![]),
    ] {
        for (old, new) in [(&base, &new), (&new, &base)] {
            let changes = diff(old, new);
            assert!(!changes.is_empty());
            assert!(!summarize(&changes).is_empty(), "{changes:?}");
        }
    }
}

#[test]
fn identical_snapshots_have_no_changes() {
    let a = snap(
        vec![folder(F1, "폴더", None)],
        vec![bundle(B1, Some(F1), vec![aa(A1, "x"), sec(S1, "구획")])],
    );
    assert_eq!(diff(&a, &a.clone()), vec![]);
    assert_eq!(summarize(&[]), Summary::default());
}

#[test]
fn added_modified_removed_items() {
    let old = one(vec![aa(A1, "one"), aa(A2, "two")]);
    let new = one(vec![aa(A1, "ONE"), aa(A3, "3"), aa(A4, "4"), aa(A5, "5")]);
    let changes = diff(&old, &new);
    assert_eq!(
        changes,
        vec![
            Change::ItemModified {
                bundle: s(B1),
                id: s(A1),
                is_section: false,
                fields: vec![Field::Body]
            },
            Change::ItemAdded {
                bundle: s(B1),
                id: s(A3),
                is_section: false
            },
            Change::ItemAdded {
                bundle: s(B1),
                id: s(A4),
                is_section: false
            },
            Change::ItemAdded {
                bundle: s(B1),
                id: s(A5),
                is_section: false
            },
            Change::ItemRemoved {
                bundle: s(B1),
                id: s(A2),
                is_section: false
            },
        ]
    );
    let sum = summarize(&changes);
    assert_eq!((sum.aa_added, sum.aa_modified, sum.aa_removed), (3, 1, 1));
    assert_eq!(sum.aa_moved, 0);
}

#[test]
fn moved_and_edited_item() {
    let old = snap(
        vec![],
        vec![
            bundle(B1, None, vec![aa_t(A1, "옛", "x")]),
            bundle(B2, None, vec![]),
        ],
    );
    let new = snap(
        vec![],
        vec![
            bundle(B1, None, vec![]),
            bundle(B2, None, vec![aa_t(A1, "새", "x")]),
        ],
    );
    let changes = diff(&old, &new);
    assert_eq!(
        changes,
        vec![
            Change::ItemMoved {
                id: s(A1),
                from: s(B1),
                to: s(B2),
                is_section: false
            },
            Change::ItemModified {
                bundle: s(B2),
                id: s(A1),
                is_section: false,
                fields: vec![Field::Title]
            },
        ]
    );
    let sum = summarize(&changes);
    assert_eq!((sum.aa_moved, sum.aa_modified), (1, 1));
    assert_eq!((sum.aa_added, sum.aa_removed), (0, 0));
}

#[test]
fn new_bundle_reports_its_items() {
    let old = snap(vec![], vec![]);
    let new = one(vec![aa(A1, "a"), aa(A2, "b")]);
    let changes = diff(&old, &new);
    assert_eq!(
        changes,
        vec![
            Change::BundleAdded { id: s(B1) },
            Change::ItemAdded {
                bundle: s(B1),
                id: s(A1),
                is_section: false
            },
            Change::ItemAdded {
                bundle: s(B1),
                id: s(A2),
                is_section: false
            },
        ]
    );
    let sum = summarize(&changes);
    assert_eq!((sum.bundles_added, sum.aa_added), (1, 2));
}

#[test]
fn removed_bundle_reports_its_items() {
    let changes = diff(&one(vec![aa(A1, "a")]), &snap(vec![], vec![]));
    assert_eq!(
        changes,
        vec![
            Change::BundleRemoved { id: s(B1) },
            Change::ItemRemoved {
                bundle: s(B1),
                id: s(A1),
                is_section: false
            },
        ]
    );
}

#[test]
fn moved_item_out_of_removed_bundle_is_not_removed() {
    let old = snap(
        vec![],
        vec![
            bundle(B1, None, vec![aa(A1, "a")]),
            bundle(B2, None, vec![]),
        ],
    );
    let new = snap(vec![], vec![bundle(B2, None, vec![aa(A1, "a")])]);
    let changes = diff(&old, &new);
    assert_eq!(
        changes,
        vec![
            Change::BundleRemoved { id: s(B1) },
            Change::ItemMoved {
                id: s(A1),
                from: s(B1),
                to: s(B2),
                is_section: false
            },
        ]
    );
}

#[test]
fn reorder_only() {
    let old = one(vec![aa(A1, "a"), aa(A2, "b"), aa(A3, "c")]);
    let new = one(vec![aa(A3, "c"), aa(A1, "a"), aa(A2, "b")]);
    let changes = diff(&old, &new);
    assert_eq!(changes, vec![Change::BundleReordered { id: s(B1) }]);
    assert_eq!(summarize(&changes).bundles_modified, 1);
}

#[test]
fn append_is_not_a_reorder() {
    let old = one(vec![aa(A1, "a")]);
    let new = one(vec![aa(A1, "a"), aa(A2, "b")]);
    let changes = diff(&old, &new);
    assert!(
        !changes
            .iter()
            .any(|c| matches!(c, Change::BundleReordered { .. }))
    );
    assert_eq!(changes.len(), 1);
}

#[test]
fn removal_in_the_middle_is_not_a_reorder() {
    let old = one(vec![aa(A1, "a"), aa(A2, "b"), aa(A3, "c")]);
    let new = one(vec![aa(A1, "a"), aa(A3, "c")]);
    assert_eq!(
        diff(&old, &new),
        vec![Change::ItemRemoved {
            bundle: s(B1),
            id: s(A2),
            is_section: false
        }]
    );
}

#[test]
fn modified_and_reordered_bundle_counts_once() {
    let old = snap(
        vec![],
        vec![bundle(B1, None, vec![aa(A1, "a"), aa(A2, "b")])],
    );
    let mut new = snap(
        vec![],
        vec![bundle(B1, None, vec![aa(A2, "b"), aa(A1, "a")])],
    );
    new.bundles[0].meta.title = "새 제목".into();
    new.bundles[0].meta.source = Some("출처".into());
    new.bundles[0].meta.tags = vec!["t".into()];
    new.bundles[0].meta.extra.insert("k".into(), json!(1));
    new.bundles[0].meta.format = 2;
    let changes = diff(&old, &new);
    assert_eq!(
        changes,
        vec![
            Change::BundleModified {
                id: s(B1),
                fields: vec![
                    Field::Title,
                    Field::Tags,
                    Field::Source,
                    Field::Extra("k".into())
                ]
            },
            Change::BundleReordered { id: s(B1) },
        ]
    );
    assert_eq!(summarize(&changes).bundles_modified, 1);
}

#[test]
fn format_change_alone_is_not_reported() {
    let old = one(vec![]);
    let mut new = old.clone();
    new.bundles[0].meta.format = 2;
    assert_eq!(diff(&old, &new), vec![]);
}

#[test]
fn folder_and_manifest_changes() {
    let old = snap(
        vec![folder(F1, "옛", None), folder("f000000002", "다른", None)],
        vec![],
    );
    let mut new = snap(
        vec![
            folder(F1, "새", Some("f000000002")),
            folder("f000000002", "다른", None),
            folder("f000000003", "추가", None),
        ],
        vec![],
    );
    new.manifest.title = "제목".into();
    new.manifest.description = "설명".into();
    new.manifest.language = "en".into();
    new.manifest.extra.insert("x".into(), json!(true));
    new.folders[2].extra.insert("y".into(), json!(1));
    let changes = diff(&old, &new);
    assert_eq!(
        changes,
        vec![
            Change::ManifestModified {
                fields: vec![
                    Field::Title,
                    Field::Description,
                    Field::Language,
                    Field::Extra("x".into())
                ]
            },
            Change::FolderModified {
                id: s(F1),
                fields: vec![Field::Name, Field::Parent]
            },
            Change::FolderAdded {
                id: s("f000000003")
            },
        ]
    );
    let sum = summarize(&changes);
    assert_eq!((sum.folders_added, sum.folders_modified), (1, 1));
    let removed = diff(&new, &old);
    assert!(removed.contains(&Change::FolderRemoved {
        id: s("f000000003")
    }));
}

#[test]
fn section_changes_counted_separately() {
    let old = one(vec![sec(S1, "옛")]);
    let new = one(vec![sec(S1, "새"), sec("s000000002", "추가")]);
    let changes = diff(&old, &new);
    assert_eq!(changes.len(), 2);
    let sum = summarize(&changes);
    assert_eq!(sum.sections_changed, 2);
    assert_eq!(
        (sum.aa_added, sum.aa_modified, sum.aa_removed, sum.aa_moved),
        (0, 0, 0, 0)
    );
}

#[test]
fn moved_section_is_not_an_aa_move() {
    let old = snap(
        vec![],
        vec![
            bundle(B1, None, vec![sec(S1, "구획")]),
            bundle(B2, None, vec![]),
        ],
    );
    let new = snap(
        vec![],
        vec![
            bundle(B1, None, vec![]),
            bundle(B2, None, vec![sec(S1, "구획")]),
        ],
    );
    let changes = diff(&old, &new);
    assert_eq!(
        changes,
        vec![Change::ItemMoved {
            id: s(S1),
            from: s(B1),
            to: s(B2),
            is_section: true
        }]
    );
    let sum = summarize(&changes);
    assert_eq!((sum.aa_moved, sum.sections_changed), (0, 1));
    assert!(!sum.is_empty());
}

#[test]
fn kind_change_is_remove_plus_add() {
    let old = one(vec![aa(A1, "a")]);
    let new = one(vec![sec(A1, "구획")]);
    assert_eq!(
        diff(&old, &new),
        vec![
            Change::ItemAdded {
                bundle: s(B1),
                id: s(A1),
                is_section: true
            },
            Change::ItemRemoved {
                bundle: s(B1),
                id: s(A1),
                is_section: false
            },
        ]
    );
}

#[test]
fn aa_field_changes_are_sorted() {
    let old = one(vec![aa_t(A1, "a", "x")]);
    let mut new = old.clone();
    if let Entry::Aa(a) = &mut new.bundles[0].entries[0] {
        a.title = None;
        a.tags = vec!["t".into()];
        a.body = "y".into();
        a.extra.insert("m".into(), json!(1));
    }
    assert_eq!(
        diff(&old, &new),
        vec![Change::ItemModified {
            bundle: s(B1),
            id: s(A1),
            is_section: false,
            fields: vec![
                Field::Body,
                Field::Title,
                Field::Tags,
                Field::Extra("m".into())
            ]
        }]
    );
}

#[test]
fn duplicate_ids_do_not_panic() {
    // 처음 나온 것("a")이 쓰인다. 뒤의 것("c")이 쓰였다면 바뀐 것이 없었을 것이다.
    let dup = one(vec![aa(A1, "a"), aa(A1, "c")]);
    let single = one(vec![aa(A1, "c")]);
    let modified = vec![Change::ItemModified {
        bundle: s(B1),
        id: s(A1),
        is_section: false,
        fields: vec![Field::Body],
    }];
    assert_eq!(diff(&dup, &single), modified);
    assert_eq!(diff(&single, &dup), modified);
}

#[test]
fn diff_then_merge_roundtrip() {
    let b = snap(
        vec![folder(F1, "f", None)],
        vec![
            bundle(B1, Some(F1), vec![aa(A1, "a"), aa(A2, "b"), sec(S1, "s")]),
            bundle(B2, None, vec![aa(A3, "c")]),
        ],
    );
    let mut o1 = b.clone();
    o1.bundles[0].entries.swap(0, 1);
    o1.bundles[1].entries.push(aa(A4, "new"));
    o1.manifest.title = "다른".into();
    let o2 = snap(vec![], vec![bundle(B2, None, vec![aa(A1, "a2")])]);
    let o3 = snap(vec![], vec![]);
    for o in [b.clone(), o1, o2, o3] {
        let merged = merge(&b, &b, &o, &Choices::new()).unwrap();
        assert_eq!(diff(&b, &merged.snapshot), diff(&b, &o));
    }
}
