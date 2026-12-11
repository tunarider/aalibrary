//! 순수 로직의 병합. 파일, 네트워크, 시계, 난수를 쓰지 않는다.

mod cleanup;
mod container;
mod diff;
mod entry;
mod field;
mod order;
#[doc(hidden)]
pub mod testkit;
mod types;

pub use diff::{Change, Summary, diff, summarize};
pub use types::*;

use cleanup::{break_cycles, fix_orphans};
use container::{merge_bundle_meta, merge_folders, merge_manifest};
use entry::merge_entry;
use field::{Pick, three_way};
use order::merge_order;

use std::collections::{BTreeMap, BTreeSet};

use aa_format::{Bundle, BundleMeta, Entry, Problem, Snapshot, check};

/// 항목 ID → (항목, 그 항목이 든 묶음 ID).
fn item_table(snap: &Snapshot) -> BTreeMap<&str, (&Entry, &str)> {
    snap.bundles
        .iter()
        .flat_map(|b| {
            b.entries
                .iter()
                .map(move |e| (e.id(), (e, b.meta.id.as_str())))
        })
        .collect()
}

fn bundle_table(snap: &Snapshot) -> BTreeMap<&str, &Bundle> {
    snap.bundles
        .iter()
        .map(|b| (b.meta.id.as_str(), b))
        .collect()
}

fn entry_ids(bundle: Option<&&Bundle>) -> Vec<String> {
    bundle.map_or_else(Vec::new, |b| {
        b.entries.iter().map(|e| e.id().to_string()).collect()
    })
}

/// base는 공통 조상, published는 저장소에 이미 올라가 있는 쪽, other는 그 위에 얹을 쪽이다.
pub fn merge(
    base: &Snapshot,
    published: &Snapshot,
    other: &Snapshot,
    choices: &Choices,
) -> Result<Merged, MergeError> {
    // 1. 중복 ID만 막는다. 없는 부모와 순환은 8에서 고친다.
    for (side, snap) in [
        (Side::Base, base),
        (Side::Published, published),
        (Side::Other, other),
    ] {
        let problems: Vec<Problem> = check(snap)
            .into_iter()
            .filter(|p| matches!(p, Problem::DuplicateId { .. }))
            .collect();
        if !problems.is_empty() {
            return Err(MergeError::Invalid { side, problems });
        }
    }
    let mut conflicts: Vec<Conflict> = Vec::new();
    let mut cleanups: Vec<Cleanup> = Vec::new();

    // 2. 매니페스트와 폴더.
    let (manifest, c) = merge_manifest(
        &base.manifest,
        &published.manifest,
        &other.manifest,
        choices,
    );
    conflicts.extend(c);
    let (mut folders, c) =
        merge_folders(&base.folders, &published.folders, &other.folders, choices);
    conflicts.extend(c);

    // 3, 4. 항목마다 병합하고, 살아남은 항목의 묶음을 정한다.
    let (bi, pi, oi) = (item_table(base), item_table(published), item_table(other));
    let item_ids: BTreeSet<&str> = bi
        .keys()
        .chain(pi.keys())
        .chain(oi.keys())
        .copied()
        .collect();
    let mut entries: BTreeMap<&str, Entry> = BTreeMap::new();
    let mut location: BTreeMap<&str, &str> = BTreeMap::new();
    let mut members: BTreeMap<&str, BTreeSet<String>> = BTreeMap::new();
    let mut clones: Vec<(&str, aa_format::Aa)> = Vec::new();
    for id in item_ids {
        let (b, p, o) = (bi.get(id), pi.get(id), oi.get(id));
        let out = merge_entry(id, b.map(|x| x.0), p.map(|x| x.0), o.map(|x| x.0), choices);
        conflicts.extend(out.conflicts);
        let Some(entry) = out.entry else { continue };
        let at = match (p, o) {
            (Some(p), Some(o)) => match three_way(b.map(|b| &b.1), &p.1, &o.1) {
                // 겹치면 게시된 쪽. 겹친 항목으로 올리지 않는다.
                Pick::Other => o.1,
                Pick::Same | Pick::Published | Pick::Conflict => p.1,
            },
            (Some(only), None) | (None, Some(only)) => only.1,
            (None, None) => continue,
        };
        entries.insert(id, entry);
        location.insert(id, at);
        members.entry(at).or_default().insert(id.to_string());
        if let Some(clone) = out.clone {
            clones.push((id, clone));
        }
    }

    // 5. 묶음 메타. 지워졌어도 배정된 항목이 있으면 되살린다.
    let (bb, pb, ob) = (
        bundle_table(base),
        bundle_table(published),
        bundle_table(other),
    );
    let bundle_ids: BTreeSet<&str> = bb
        .keys()
        .chain(pb.keys())
        .chain(ob.keys())
        .copied()
        .collect();
    let mut metas: Vec<BundleMeta> = Vec::new();
    for id in bundle_ids {
        let [b, p, o] = [&bb, &pb, &ob].map(|t| t.get(id).map(|x| &x.meta));
        let (meta, c) = merge_bundle_meta(id, b, p, o, choices);
        conflicts.extend(c);
        let meta = match meta {
            Some(m) => m,
            None if members.contains_key(id) => {
                let kept = p
                    .or(o)
                    .or(b)
                    .expect("묶음 ID는 세 스냅샷 가운데 어딘가에서 왔다");
                cleanups.push(Cleanup::BundleRevived {
                    bundle: id.to_string(),
                });
                kept.clone()
            }
            None => continue,
        };
        metas.push(meta);
    }

    // 6. 묶음마다 순서.
    let mut orders: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for meta in &metas {
        let id = meta.id.as_str();
        let empty = BTreeSet::new();
        let order = merge_order(
            &entry_ids(bb.get(id)),
            &entry_ids(pb.get(id)),
            &entry_ids(ob.get(id)),
            members.get(id).unwrap_or(&empty),
        );
        orders.insert(meta.id.clone(), order);
    }

    // 7. 사본은 원본과 같은 묶음의 원본 바로 뒤에. 이미 있는 ID면 넣지 않는다.
    let mut clone_entries: BTreeMap<String, Entry> = BTreeMap::new();
    for (original, clone) in clones {
        if entries.contains_key(clone.id.as_str()) || clone_entries.contains_key(&clone.id) {
            continue;
        }
        let order = orders
            .get_mut(location[original])
            .expect("배정된 묶음은 5에서 남았다");
        match order.iter().position(|x| x == original) {
            Some(at) => order.insert(at + 1, clone.id.clone()),
            None => order.push(clone.id.clone()),
        }
        clone_entries.insert(clone.id.clone(), Entry::Aa(clone));
    }

    // 8. 없는 부모와 순환. 되돌린 부모가 지워진 폴더일 수 있어 아무 일도 없을 때까지 되풀이한다.
    for _ in 0..=folders.len() {
        let mut round = fix_orphans(&mut folders, &mut metas);
        round.extend(break_cycles(&mut folders, &published.folders));
        if round.is_empty() {
            break;
        }
        cleanups.extend(round);
    }

    // 9. 묶음은 ID 오름차순(metas가 이미 그렇다), 겹친 항목은 key 오름차순.
    let bundles = metas
        .into_iter()
        .map(|meta| {
            let entries = orders[&meta.id]
                .iter()
                .map(|id| {
                    entries
                        .get(id.as_str())
                        .or_else(|| clone_entries.get(id))
                        .expect("순서의 ID는 남은 항목이나 사본이다")
                        .clone()
                })
                .collect();
            Bundle { meta, entries }
        })
        .collect();
    conflicts.sort_by(|a, b| a.key.cmp(&b.key));
    Ok(Merged {
        snapshot: Snapshot {
            manifest,
            folders,
            bundles,
        },
        conflicts,
        cleanups,
    })
}
