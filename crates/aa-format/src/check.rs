//! 스냅샷의 일관성 점검. 고치지 않고 문제만 알린다.

use std::collections::{BTreeMap, BTreeSet};

use crate::model::Snapshot;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Problem {
    /// 폴더, 묶음, 항목 전체에서 같은 ID가 둘 이상 있다.
    DuplicateId { id: String },
    /// `target`(폴더나 묶음)의 `parent`가 없는 폴더를 가리킨다.
    MissingParent { target: String, parent: String },
    /// 폴더 부모 사슬이 고리를 이룬다. `folder`는 고리에서 ID가 가장 작은 폴더.
    FolderCycle { folder: String },
}

impl Problem {
    /// 정렬 기준이 되는 ID.
    fn key(&self) -> &str {
        match self {
            Problem::DuplicateId { id } => id,
            Problem::MissingParent { target, .. } => target,
            Problem::FolderCycle { folder } => folder,
        }
    }

    fn rank(&self) -> u8 {
        match self {
            Problem::DuplicateId { .. } => 0,
            Problem::MissingParent { .. } => 1,
            Problem::FolderCycle { .. } => 2,
        }
    }
}

/// 문제 목록을 ID 오름차순(같은 ID면 종류 순)으로 돌려준다.
pub fn check(snap: &Snapshot) -> Vec<Problem> {
    let mut problems = Vec::new();

    // 중복 ID
    let mut counts: BTreeMap<&str, usize> = BTreeMap::new();
    let all_ids =
        snap.folders
            .iter()
            .map(|f| f.id.as_str())
            .chain(snap.bundles.iter().flat_map(|b| {
                std::iter::once(b.meta.id.as_str()).chain(b.entries.iter().map(|e| e.id()))
            }));
    for id in all_ids {
        *counts.entry(id).or_default() += 1;
    }
    for (id, n) in counts {
        if n > 1 {
            problems.push(Problem::DuplicateId { id: id.to_string() });
        }
    }

    // 없는 부모
    let folder_ids: BTreeSet<&str> = snap.folders.iter().map(|f| f.id.as_str()).collect();
    let parents = snap
        .folders
        .iter()
        .map(|f| (f.id.as_str(), f.parent.as_deref()))
        .chain(
            snap.bundles
                .iter()
                .map(|b| (b.meta.id.as_str(), b.meta.parent.as_deref())),
        );
    for (target, parent) in parents {
        if let Some(parent) = parent
            && !folder_ids.contains(parent)
        {
            problems.push(Problem::MissingParent {
                target: target.to_string(),
                parent: parent.to_string(),
            });
        }
    }

    // 폴더 고리: 부모 사슬을 따라가다 다시 만나는 폴더를 찾고, 고리마다 가장 작은 ID를 한 번 보고한다.
    let parent_of: BTreeMap<&str, &str> = snap
        .folders
        .iter()
        .filter_map(|f| f.parent.as_deref().map(|p| (f.id.as_str(), p)))
        .collect();
    let mut reported: BTreeSet<&str> = BTreeSet::new();
    for start in parent_of.keys() {
        let mut path: Vec<&str> = Vec::new();
        let mut cur = *start;
        let closes_cycle = loop {
            if path.contains(&cur) {
                break true;
            }
            path.push(cur);
            match parent_of.get(cur) {
                Some(next) => cur = next,
                None => break false,
            }
        };
        if closes_cycle {
            let pos = path.iter().position(|p| *p == cur).expect("path에 있다");
            let smallest = path[pos..].iter().min().expect("고리는 비어 있지 않다");
            reported.insert(smallest);
        }
    }
    for folder in reported {
        problems.push(Problem::FolderCycle {
            folder: folder.to_string(),
        });
    }

    problems.sort_by(|a, b| a.key().cmp(b.key()).then(a.rank().cmp(&b.rank())));
    problems
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::*;

    fn folder(id: &str, parent: Option<&str>) -> Folder {
        Folder {
            id: id.into(),
            name: id.into(),
            parent: parent.map(String::from),
            extra: Extra::new(),
        }
    }

    fn aa(id: &str) -> Entry {
        Entry::Aa(Aa {
            id: id.into(),
            title: None,
            tags: vec![],
            body: String::new(),
            extra: Extra::new(),
        })
    }

    fn bundle(id: &str, parent: Option<&str>, entries: Vec<Entry>) -> Bundle {
        Bundle {
            meta: BundleMeta {
                format: FORMAT,
                id: id.into(),
                title: id.into(),
                parent: parent.map(String::from),
                tags: vec![],
                source: None,
                extra: Extra::new(),
            },
            entries,
        }
    }

    fn snap(folders: Vec<Folder>, bundles: Vec<Bundle>) -> Snapshot {
        Snapshot {
            manifest: Manifest::new("t"),
            folders,
            bundles,
        }
    }

    #[test]
    fn clean_snapshot_has_no_problems() {
        let s = snap(
            vec![
                folder("f000000001", None),
                folder("f000000002", Some("f000000001")),
            ],
            vec![bundle(
                "b000000001",
                Some("f000000002"),
                vec![aa("a000000001")],
            )],
        );
        assert_eq!(check(&s), vec![]);
    }

    #[test]
    fn duplicate_id_across_folder_and_bundle_is_reported_once() {
        let s = snap(
            vec![folder("x000000001", None)],
            vec![bundle("x000000001", None, vec![])],
        );
        assert_eq!(
            check(&s),
            vec![Problem::DuplicateId {
                id: "x000000001".into()
            }]
        );
    }

    #[test]
    fn duplicate_id_across_bundles_is_reported_once_per_id() {
        let s = snap(
            vec![],
            vec![
                bundle("b000000001", None, vec![aa("d000000002"), aa("d000000001")]),
                bundle("b000000002", None, vec![aa("d000000001"), aa("d000000002")]),
            ],
        );
        assert_eq!(
            check(&s),
            vec![
                Problem::DuplicateId {
                    id: "d000000001".into()
                },
                Problem::DuplicateId {
                    id: "d000000002".into()
                },
            ]
        );
    }

    #[test]
    fn missing_parent_names_the_child() {
        let s = snap(
            vec![folder("f000000001", Some("f0000000zz"))],
            vec![bundle("b000000001", Some("f0000000yy"), vec![])],
        );
        assert_eq!(
            check(&s),
            vec![
                Problem::MissingParent {
                    target: "b000000001".into(),
                    parent: "f0000000yy".into()
                },
                Problem::MissingParent {
                    target: "f000000001".into(),
                    parent: "f0000000zz".into()
                },
            ]
        );
    }

    #[test]
    fn folder_cycle_is_reported_once_at_smallest_id() {
        let s = snap(
            vec![
                folder("fb00000000", Some("fa00000000")),
                folder("fa00000000", Some("fb00000000")),
                // 고리에 매달린 폴더는 고리가 아니다
                folder("fc00000000", Some("fa00000000")),
            ],
            vec![],
        );
        assert_eq!(
            check(&s),
            vec![Problem::FolderCycle {
                folder: "fa00000000".into()
            }]
        );
    }

    #[test]
    fn self_parent_is_a_cycle() {
        let s = snap(vec![folder("f000000001", Some("f000000001"))], vec![]);
        assert_eq!(
            check(&s),
            vec![Problem::FolderCycle {
                folder: "f000000001".into()
            }]
        );
    }
}
