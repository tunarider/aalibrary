//! `merge` 전체의 시나리오 시험.

use aa_format::{Entry, Snapshot, check, derived_id};
use aa_merge::testkit::*;
use aa_merge::*;
use serde_json::json;

const A1: &str = "a000000001";
const A2: &str = "a000000002";
const A3: &str = "a000000003";
const B1: &str = "b000000001";
const B2: &str = "b000000002";
const B3: &str = "b000000003";
const F1: &str = "f000000001";

/// 시나리오 하나의 입력.
struct Case {
    base: Snapshot,
    published: Snapshot,
    other: Snapshot,
    choices: Choices,
}

fn case(base: Snapshot, published: Snapshot, other: Snapshot) -> Case {
    Case {
        base,
        published,
        other,
        choices: Choices::new(),
    }
}

fn run(c: &Case) -> Merged {
    merge(&c.base, &c.published, &c.other, &c.choices).unwrap()
}

fn find<'a>(s: &'a Snapshot, id: &str) -> &'a aa_format::Bundle {
    s.bundles
        .iter()
        .find(|b| b.meta.id == id)
        .unwrap_or_else(|| panic!("묶음 {id}가 없다"))
}

fn body<'a>(s: &'a Snapshot, id: &str) -> &'a str {
    s.bundles
        .iter()
        .flat_map(|b| &b.entries)
        .find_map(|e| match e {
            Entry::Aa(a) if a.id == id => Some(a.body.as_str()),
            _ => None,
        })
        .unwrap_or_else(|| panic!("AA {id}가 없다"))
}

fn item_key(id: &str, field: Field) -> ConflictKey {
    ConflictKey {
        target: Target::Item(id.into()),
        field,
    }
}

fn with_extra(mut e: Entry, key: &str, value: &str) -> Entry {
    match &mut e {
        Entry::Aa(a) => a.extra.insert(key.into(), json!(value)),
        Entry::Section(s) => s.extra.insert(key.into(), json!(value)),
    };
    e
}

fn with_meta_extra(mut b: aa_format::Bundle, key: &str, value: &str) -> aa_format::Bundle {
    b.meta.extra.insert(key.into(), json!(value));
    b
}

// ---- 시나리오 ----

fn s_other_adds_to_deleted_bundle() -> Case {
    case(
        snap(vec![], vec![bundle(B1, None, vec![aa(A1, "1")])]),
        snap(vec![], vec![]),
        snap(
            vec![],
            vec![bundle(B1, None, vec![aa(A1, "1"), aa(A2, "새로 더함")])],
        ),
    )
}

fn s_body_conflict() -> Case {
    case(
        snap(vec![], vec![bundle(B1, None, vec![aa(A1, "0")])]),
        snap(vec![], vec![bundle(B1, None, vec![aa(A1, "P")])]),
        snap(vec![], vec![bundle(B1, None, vec![aa(A1, "O")])]),
    )
}

fn s_both_append() -> Case {
    case(
        snap(vec![], vec![bundle(B1, None, vec![aa(A1, "1")])]),
        snap(
            vec![],
            vec![bundle(B1, None, vec![aa(A1, "1"), aa(A2, "게시")])],
        ),
        snap(
            vec![],
            vec![bundle(B1, None, vec![aa(A1, "1"), aa(A3, "제안")])],
        ),
    )
}

fn s_moved_vs_edited() -> Case {
    case(
        snap(
            vec![],
            vec![
                bundle(B1, None, vec![aa(A1, "0")]),
                bundle(B2, None, vec![]),
            ],
        ),
        snap(
            vec![],
            vec![
                bundle(B1, None, vec![]),
                bundle(B2, None, vec![aa(A1, "0")]),
            ],
        ),
        snap(
            vec![],
            vec![
                bundle(B1, None, vec![aa(A1, "고침")]),
                bundle(B2, None, vec![]),
            ],
        ),
    )
}

fn s_moved_to_different_bundles() -> Case {
    let empty = |id| bundle(id, None, vec![]);
    case(
        snap(
            vec![],
            vec![bundle(B1, None, vec![aa(A1, "0")]), empty(B2), empty(B3)],
        ),
        snap(
            vec![],
            vec![empty(B1), bundle(B2, None, vec![aa(A1, "0")]), empty(B3)],
        ),
        snap(
            vec![],
            vec![empty(B1), empty(B2), bundle(B3, None, vec![aa(A1, "0")])],
        ),
    )
}

fn s_delete_vs_move() -> Case {
    case(
        snap(
            vec![],
            vec![
                bundle(B1, None, vec![aa(A1, "0")]),
                bundle(B2, None, vec![]),
            ],
        ),
        snap(
            vec![],
            vec![bundle(B1, None, vec![]), bundle(B2, None, vec![])],
        ),
        snap(
            vec![],
            vec![
                bundle(B1, None, vec![]),
                bundle(B2, None, vec![aa(A1, "0")]),
            ],
        ),
    )
}

fn s_bundle_deleted_vs_item_edited() -> Case {
    case(
        snap(
            vec![],
            vec![bundle(B1, None, vec![aa(A1, "0"), aa(A2, "x")])],
        ),
        snap(vec![], vec![]),
        snap(
            vec![],
            vec![bundle(B1, None, vec![aa(A1, "고침"), aa(A2, "x")])],
        ),
    )
}

fn s_bundle_deleted_vs_item_edited_delete() -> Case {
    let mut c = s_bundle_deleted_vs_item_edited();
    c.choices
        .insert(item_key(A1, Field::Existence), Resolution::Delete);
    c
}

fn s_new_bundle_on_other() -> Case {
    case(
        snap(vec![], vec![bundle(B1, None, vec![aa(A1, "0")])]),
        snap(vec![], vec![bundle(B1, None, vec![aa(A1, "0")])]),
        snap(
            vec![folder(F1, "새 폴더", None)],
            vec![
                bundle(B1, None, vec![aa(A1, "0")]),
                bundle(B2, Some(F1), vec![aa(A2, "새")]),
            ],
        ),
    )
}

fn s_bundle_into_deleted_folder() -> Case {
    let f = vec![folder(F1, "폴더", None)];
    case(
        snap(f.clone(), vec![]),
        snap(vec![], vec![]),
        snap(f, vec![bundle(B1, Some(F1), vec![aa(A1, "0")])]),
    )
}

fn s_clone_after_original() -> Case {
    case(
        snap(
            vec![],
            vec![bundle(B1, None, vec![aa(A1, "0"), aa(A2, "뒤")])],
        ),
        snap(
            vec![],
            vec![bundle(B1, None, vec![aa(A1, "P"), aa(A2, "뒤")])],
        ),
        snap(
            vec![],
            vec![bundle(B1, None, vec![aa(A1, "O"), aa(A2, "뒤")])],
        ),
    )
}

fn s_extra_survives() -> Case {
    let base = snap(
        vec![],
        vec![bundle(B1, None, vec![aa(A1, "0"), sec(A2, "구획")])],
    );
    let published = snap(
        vec![],
        vec![with_meta_extra(
            bundle(
                B1,
                None,
                vec![
                    with_extra(aa(A1, "0"), "meta_p", "게시"),
                    with_extra(sec(A2, "구획"), "unknown_p", "1"),
                ],
            ),
            "meta_bp",
            "게시",
        )],
    );
    let other = snap(
        vec![],
        vec![with_meta_extra(
            bundle(
                B1,
                None,
                vec![
                    with_extra(aa(A1, "0"), "unknown_o", "2"),
                    with_extra(sec(A2, "구획"), "meta_o", "다른"),
                ],
            ),
            "zz_unknown",
            "다른",
        )],
    );
    case(base, published, other)
}

fn s_three_conflicts() -> Case {
    let f = |name| vec![folder(F1, name, None)];
    case(
        snap(
            f("0"),
            vec![bundle(B1, None, vec![aa(A1, "0"), aa_t(A2, "0", "x")])],
        ),
        snap(
            f("P"),
            vec![bundle(B1, None, vec![aa(A1, "P"), aa_t(A2, "P", "x")])],
        ),
        snap(
            f("O"),
            vec![bundle(B1, None, vec![aa(A1, "O"), aa_t(A2, "O", "x")])],
        ),
    )
}

fn s_duplicate() -> (Snapshot, Snapshot) {
    let dup = snap(
        vec![],
        vec![
            bundle(B1, None, vec![aa(A1, "x")]),
            bundle(B2, None, vec![aa(A1, "y")]),
        ],
    );
    (snap(vec![], vec![]), dup)
}

// ---- 시험 ----

#[test]
fn other_adds_to_a_bundle_the_published_side_deleted() {
    let m = run(&s_other_adds_to_deleted_bundle());
    let b = m
        .snapshot
        .bundles
        .iter()
        .find(|b| b.meta.id == B1)
        .expect("묶음이 되살아나야 한다");
    assert_eq!(ids(b), vec![A2]); // 안 바뀐 A1은 지워지고 더한 A2만 남는다
    assert!(
        m.cleanups
            .contains(&Cleanup::BundleRevived { bundle: B1.into() })
    );
}

#[test]
fn merging_the_same_proposal_twice_does_not_duplicate_the_clone() {
    let c = s_body_conflict();
    let once = run(&c).snapshot;
    let twice = merge(&c.base, &once, &c.other, &Choices::new())
        .unwrap()
        .snapshot;
    assert_eq!(once, twice);
    assert_eq!(
        ids(&once.bundles[0]),
        vec![A1.to_string(), derived_id(&["keep-both", A1, "O"])]
    );
}

#[test]
fn duplicate_ids_are_refused() {
    let (ok, dup) = s_duplicate();
    let err = merge(&ok, &ok, &dup, &Choices::new()).unwrap_err();
    assert!(matches!(
        err,
        MergeError::Invalid {
            side: Side::Other,
            ..
        }
    ));
    let err = merge(&dup, &ok, &ok, &Choices::new()).unwrap_err();
    assert!(matches!(
        err,
        MergeError::Invalid {
            side: Side::Base,
            ..
        }
    ));
    let err = merge(&ok, &dup, &ok, &Choices::new()).unwrap_err();
    assert!(matches!(
        err,
        MergeError::Invalid {
            side: Side::Published,
            ..
        }
    ));
}

#[test]
fn both_append_to_same_bundle() {
    let m = run(&s_both_append());
    assert_eq!(ids(find(&m.snapshot, B1)), vec![A1, A2, A3]);
    assert!(m.conflicts.is_empty());
}

#[test]
fn moved_on_one_side_edited_on_other() {
    let m = run(&s_moved_vs_edited());
    assert_eq!(ids(find(&m.snapshot, B1)), Vec::<String>::new());
    assert_eq!(ids(find(&m.snapshot, B2)), vec![A1]);
    assert_eq!(body(&m.snapshot, A1), "고침");
    assert!(m.conflicts.is_empty());
}

#[test]
fn moved_to_different_bundles_takes_published() {
    let m = run(&s_moved_to_different_bundles());
    assert_eq!(ids(find(&m.snapshot, B1)), Vec::<String>::new());
    assert_eq!(ids(find(&m.snapshot, B2)), vec![A1]);
    assert_eq!(ids(find(&m.snapshot, B3)), Vec::<String>::new());
    assert!(m.conflicts.is_empty());
}

#[test]
fn delete_vs_move_only_deletes() {
    let m = run(&s_delete_vs_move());
    assert!(m.snapshot.bundles.iter().all(|b| b.entries.is_empty()));
    assert!(m.conflicts.is_empty());
}

#[test]
fn bundle_deleted_vs_item_edited_revives() {
    let m = run(&s_bundle_deleted_vs_item_edited());
    assert_eq!(m.snapshot.bundles.len(), 1);
    assert_eq!(ids(find(&m.snapshot, B1)), vec![A1]);
    assert_eq!(body(&m.snapshot, A1), "고침");
    let keys: Vec<_> = m.conflicts.iter().map(|c| c.key.clone()).collect();
    assert_eq!(keys, vec![item_key(A1, Field::Existence)]);
    assert_eq!(m.conflicts[0].resolution, Resolution::Keep);
    assert_eq!(
        m.cleanups,
        vec![Cleanup::BundleRevived { bundle: B1.into() }]
    );
}

#[test]
fn bundle_deleted_vs_item_edited_choice_delete() {
    let m = run(&s_bundle_deleted_vs_item_edited_delete());
    assert!(m.snapshot.bundles.is_empty());
    assert!(m.cleanups.is_empty());
    assert_eq!(m.conflicts[0].resolution, Resolution::Delete);
}

#[test]
fn new_bundle_on_other_side() {
    let m = run(&s_new_bundle_on_other());
    assert_eq!(m.snapshot.folders, vec![folder(F1, "새 폴더", None)]);
    let b2 = find(&m.snapshot, B2);
    assert_eq!(b2.meta.parent.as_deref(), Some(F1));
    assert_eq!(ids(b2), vec![A2]);
    assert!(m.conflicts.is_empty() && m.cleanups.is_empty());
}

#[test]
fn bundle_into_deleted_folder_moves_to_top() {
    let m = run(&s_bundle_into_deleted_folder());
    assert!(m.snapshot.folders.is_empty());
    assert_eq!(find(&m.snapshot, B1).meta.parent, None);
    assert_eq!(
        m.cleanups,
        vec![Cleanup::MovedToTop {
            target: Target::Bundle(B1.into()),
            missing_parent: F1.into(),
        }]
    );
}

#[test]
fn clone_sits_right_after_original() {
    let m = run(&s_clone_after_original());
    let clone = derived_id(&["keep-both", A1, "O"]);
    assert_eq!(
        ids(find(&m.snapshot, B1)),
        vec![A1.to_string(), clone.clone(), A2.to_string()]
    );
    assert_eq!(body(&m.snapshot, &clone), "O");
    assert_eq!(m.conflicts[0].clone_id, Some(clone));
}

#[test]
fn extra_and_unknown_files_survive() {
    let m = run(&s_extra_survives());
    let b = find(&m.snapshot, B1);
    assert_eq!(b.meta.extra["meta_bp"], json!("게시"));
    assert_eq!(b.meta.extra["zz_unknown"], json!("다른"));
    let Entry::Aa(a) = &b.entries[0] else {
        panic!()
    };
    assert_eq!(a.extra["meta_p"], json!("게시"));
    assert_eq!(a.extra["unknown_o"], json!("2"));
    let Entry::Section(s) = &b.entries[1] else {
        panic!()
    };
    assert_eq!(s.extra["unknown_p"], json!("1"));
    assert_eq!(s.extra["meta_o"], json!("다른"));
    assert!(m.conflicts.is_empty());
}

#[test]
fn conflicts_are_sorted_and_complete() {
    let m = run(&s_three_conflicts());
    let keys: Vec<_> = m.conflicts.iter().map(|c| c.key.clone()).collect();
    assert_eq!(
        keys,
        vec![
            ConflictKey {
                target: Target::Folder(F1.into()),
                field: Field::Name,
            },
            item_key(A1, Field::Body),
            item_key(A2, Field::Title),
        ]
    );
}

#[test]
fn result_passes_check() {
    let cases = [
        s_other_adds_to_deleted_bundle(),
        s_body_conflict(),
        s_both_append(),
        s_moved_vs_edited(),
        s_moved_to_different_bundles(),
        s_delete_vs_move(),
        s_bundle_deleted_vs_item_edited(),
        s_bundle_deleted_vs_item_edited_delete(),
        s_new_bundle_on_other(),
        s_bundle_into_deleted_folder(),
        s_clone_after_original(),
        s_extra_survives(),
        s_three_conflicts(),
    ];
    for (i, c) in cases.iter().enumerate() {
        assert_eq!(check(&run(c).snapshot), vec![], "시나리오 {i}");
    }
}

// ---- 성질 시험이 찾은 반례: 한 번 병합한 결과를 규칙대로 고정한다 ----

const F2: &str = "f000000002";
const F3: &str = "f000000003";

fn existence_conflict(m: &Merged, target: Target) -> &Conflict {
    m.conflicts
        .iter()
        .find(|c| c.key.target == target && c.key.field == Field::Existence)
        .expect("Existence 겹침이 있어야 한다")
}

/// 게시된 쪽이 F2를 F1 아래로 옮기고, 다른 쪽이 F1과 F2를 지웠다.
#[test]
fn kept_folder_under_deleted_parent_moves_to_top() {
    let top = |id| folder(id, "폴더", None);
    let m = run(&case(
        snap(vec![top(F1), top(F2)], vec![]),
        snap(vec![top(F1), folder(F2, "폴더", Some(F1))], vec![]),
        snap(vec![], vec![]),
    ));
    assert_eq!(m.snapshot.folders, vec![top(F2)]);
    let c = existence_conflict(&m, Target::Folder(F2.into()));
    assert_eq!(c.resolution, Resolution::Keep);
    assert_eq!(
        m.cleanups,
        vec![Cleanup::MovedToTop {
            target: Target::Folder(F2.into()),
            missing_parent: F1.into(),
        }]
    );
}

/// 게시된 쪽이 묶음 B1을 F1 안으로 옮기고, 다른 쪽이 F1과 B1을 지웠다.
#[test]
fn kept_bundle_under_deleted_folder_moves_to_top() {
    let f = vec![folder(F1, "폴더", None)];
    let m = run(&case(
        snap(f.clone(), vec![bundle(B1, None, vec![])]),
        snap(f, vec![bundle(B1, Some(F1), vec![])]),
        snap(vec![], vec![]),
    ));
    assert!(m.snapshot.folders.is_empty());
    assert_eq!(find(&m.snapshot, B1).meta.parent, None);
    let c = existence_conflict(&m, Target::Bundle(B1.into()));
    assert_eq!(c.resolution, Resolution::Keep);
    assert_eq!(
        m.cleanups,
        vec![Cleanup::MovedToTop {
            target: Target::Bundle(B1.into()),
            missing_parent: F1.into(),
        }]
    );
}

/// F1의 위치가 겹쳐 게시된 쪽(F2 아래)을 골랐는데, 다른 쪽이 F2를 지웠다.
#[test]
fn published_parent_choice_to_deleted_folder_moves_to_top() {
    let top = |id| folder(id, "폴더", None);
    let m = run(&case(
        snap(vec![top(F1), top(F2), folder(F3, "폴더", Some(F2))], vec![]),
        snap(
            vec![
                folder(F1, "폴더", Some(F2)),
                top(F2),
                folder(F3, "폴더", Some(F2)),
            ],
            vec![],
        ),
        snap(vec![folder(F1, "폴더", Some(F3)), top(F3)], vec![]),
    ));
    assert_eq!(m.snapshot.folders, vec![top(F1), top(F3)]);
    let parent = m
        .conflicts
        .iter()
        .find(|c| c.key.target == Target::Folder(F1.into()) && c.key.field == Field::Parent)
        .expect("Parent 겹침이 있어야 한다");
    assert_eq!(parent.resolution, Resolution::Published);
    assert_eq!(
        m.cleanups,
        vec![Cleanup::MovedToTop {
            target: Target::Folder(F1.into()),
            missing_parent: F2.into(),
        }]
    );
}
