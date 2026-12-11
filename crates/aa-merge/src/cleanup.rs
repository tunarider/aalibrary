//! 병합 뒤 구조 정리: 없는 폴더를 가리키는 `parent`, 폴더 순환.

use std::collections::{BTreeMap, BTreeSet};

use aa_format::{BundleMeta, Folder};

use crate::types::{Cleanup, Target};

/// 없는 폴더를 가리키는 `parent`를 `None`으로 바꾼다. 폴더를 먼저, 묶음을 그 뒤에 낸다.
pub(crate) fn fix_orphans(folders: &mut [Folder], bundles: &mut [BundleMeta]) -> Vec<Cleanup> {
    let ids: BTreeSet<String> = folders.iter().map(|f| f.id.clone()).collect();
    let mut out = Vec::new();
    let mut fix = |parent: &mut Option<String>, target: Target| {
        if let Some(p) = parent.as_ref().filter(|p| !ids.contains(*p)) {
            out.push(Cleanup::MovedToTop {
                target,
                missing_parent: p.clone(),
            });
            *parent = None;
        }
    };
    for f in folders.iter_mut() {
        fix(&mut f.parent, Target::Folder(f.id.clone()));
    }
    for b in bundles.iter_mut() {
        fix(&mut b.parent, Target::Bundle(b.id.clone()));
    }
    out
}

/// 순환에 든 폴더의 ID. 없는 폴더를 가리키는 `parent`는 사슬의 끝으로 본다.
fn cycle_members(folders: &[Folder]) -> BTreeSet<String> {
    let parent_of: BTreeMap<&str, Option<&str>> = folders
        .iter()
        .map(|f| (f.id.as_str(), f.parent.as_deref()))
        .collect();
    let mut members = BTreeSet::new();
    for start in parent_of.keys() {
        let mut cur = parent_of[start];
        // 사슬이 폴더 수보다 길어지면 start로 돌아오지 못하는 것이다.
        for _ in 0..parent_of.len() {
            match cur {
                Some(id) if id == *start => {
                    members.insert(start.to_string());
                    break;
                }
                Some(id) => cur = parent_of.get(id).copied().flatten(),
                None => break,
            }
        }
    }
    members
}

/// 폴더 순환을 끊는다. `published`는 게시된 쪽의 폴더 목록이다.
pub(crate) fn break_cycles(folders: &mut [Folder], published: &[Folder]) -> Vec<Cleanup> {
    let published_parent: BTreeMap<&str, &Option<String>> = published
        .iter()
        .map(|f| (f.id.as_str(), &f.parent))
        .collect();
    let mut out = Vec::new();
    loop {
        let members = cycle_members(folders);
        if members.is_empty() {
            return out;
        }
        // 게시된 쪽에 없던 폴더의 게시된 값은 `None`으로 본다.
        let restored = |f: &Folder| -> Option<String> {
            published_parent
                .get(f.id.as_str())
                .and_then(|p| (*p).clone())
        };
        let moved = folders
            .iter()
            .filter(|f| members.contains(&f.id) && f.parent != restored(f))
            .min_by(|a, b| a.id.cmp(&b.id))
            .map(|f| f.id.clone());
        let (id, kept) = match moved {
            Some(id) => {
                let f = folders.iter().find(|f| f.id == id).expect("방금 찾은 폴더");
                let kept = restored(f);
                (id, kept)
            }
            // 게시된 쪽에 이미 순환이 있었다.
            None => (members.iter().next().expect("비어 있지 않음").clone(), None),
        };
        let f = folders
            .iter_mut()
            .find(|f| f.id == id)
            .expect("순환의 폴더");
        let dropped = std::mem::replace(&mut f.parent, kept.clone());
        out.push(Cleanup::MoveCancelled {
            folder: id,
            kept_parent: kept,
            dropped_parent: dropped,
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testkit::{folder, meta};
    use crate::types::Target;

    #[test]
    fn orphan_bundle_and_folder_move_to_top() {
        let mut folders = vec![folder("a", "A", None), folder("b", "B", Some("gone"))];
        let mut bundles = vec![meta("x", "X", Some("gone2")), meta("y", "Y", Some("a"))];
        let out = fix_orphans(&mut folders, &mut bundles);
        assert_eq!(folders[1].parent, None);
        assert_eq!(bundles[0].parent, None);
        assert_eq!(bundles[1].parent.as_deref(), Some("a"));
        assert_eq!(
            out,
            vec![
                Cleanup::MovedToTop {
                    target: Target::Folder("b".into()),
                    missing_parent: "gone".into()
                },
                Cleanup::MovedToTop {
                    target: Target::Bundle("x".into()),
                    missing_parent: "gone2".into()
                },
            ]
        );
    }

    #[test]
    fn cycle_cancels_the_non_published_move() {
        let published = vec![folder("a", "A", None), folder("b", "B", Some("a"))];
        let mut merged = vec![folder("a", "A", Some("b")), folder("b", "B", Some("a"))];
        let out = break_cycles(&mut merged, &published);
        assert_eq!(merged[0].parent, None);
        assert_eq!(merged[1].parent.as_deref(), Some("a"));
        assert_eq!(
            out,
            vec![Cleanup::MoveCancelled {
                folder: "a".into(),
                kept_parent: None,
                dropped_parent: Some("b".into())
            }]
        );
    }

    #[test]
    fn preexisting_cycle_is_cut_at_smallest_id() {
        let published = vec![folder("a", "A", Some("b")), folder("b", "B", Some("a"))];
        let mut merged = published.clone();
        let out = break_cycles(&mut merged, &published);
        assert_eq!(merged[0].parent, None);
        assert_eq!(merged[1].parent.as_deref(), Some("a"));
        assert_eq!(out.len(), 1);
    }

    #[test]
    fn self_parent_and_missing_parent_terminate() {
        let published = vec![folder("a", "A", Some("a"))];
        let mut merged = vec![folder("a", "A", Some("a")), folder("b", "B", Some("zz"))];
        break_cycles(&mut merged, &published);
        assert_eq!(merged[0].parent, None);
        assert_eq!(merged[1].parent.as_deref(), Some("zz"));
    }

    #[test]
    fn no_cycle_changes_nothing() {
        let published = vec![folder("a", "A", None)];
        let mut merged = vec![folder("a", "A", None), folder("b", "B", Some("a"))];
        assert!(break_cycles(&mut merged, &published).is_empty());
    }
}
