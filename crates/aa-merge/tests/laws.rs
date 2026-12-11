//! `merge`가 지켜야 할 성질. 조상을 만들고 양쪽에 무작위 편집을 얹어 확인한다.

use std::collections::BTreeSet;

use aa_format::{Aa, Bundle, Entry, Folder, Section, Snapshot, check, derived_id};
use aa_merge::testkit::{bundle, folder, snap};
use aa_merge::{Choices, merge};
use proptest::prelude::*;
use serde_json::json;

// ---- 값 ----

fn body(c: u8) -> String {
    ["", "가", "나", "다\n라"][c as usize % 4].to_string()
}

fn title(c: u8) -> Option<String> {
    [None, Some("제목1"), Some("제목2")][c as usize % 3].map(str::to_string)
}

fn name(c: u8) -> String {
    format!("이름{}", c % 3)
}

fn tags(c: u8) -> Vec<String> {
    let all = ["t", "u"];
    all[..c as usize % 3]
        .iter()
        .map(|t| t.to_string())
        .collect()
}

/// 새 ID를 낸다. 조상, 게시된 쪽, 다른 쪽이 접두 글자로 갈라져 서로 겹치지 않는다.
struct Ids {
    prefix: char,
    next: u32,
}

impl Ids {
    fn new(prefix: char) -> Self {
        Ids { prefix, next: 0 }
    }
    fn take(&mut self) -> String {
        self.next += 1;
        format!("{}{:09}", self.prefix, self.next)
    }
}

fn new_aa(id: String, c: u8) -> Entry {
    Entry::Aa(Aa {
        id,
        title: title(c / 4),
        tags: Vec::new(),
        body: body(c),
        extra: Default::default(),
    })
}

fn new_section(id: String, c: u8) -> Entry {
    Entry::Section(Section {
        id,
        title: name(c),
        extra: Default::default(),
    })
}

// ---- 조상 ----

type EntrySpec = (bool, u8);
type BundleSpec = (u8, u8, Vec<EntrySpec>);

fn base_spec() -> impl Strategy<Value = (Vec<(u8, u8)>, Vec<BundleSpec>)> {
    let folders = prop::collection::vec((any::<u8>(), any::<u8>()), 0..=4);
    let entry = (prop::bool::weighted(0.85), any::<u8>());
    let bundles = prop::collection::vec(
        (
            any::<u8>(),
            any::<u8>(),
            prop::collection::vec(entry, 0..=6),
        ),
        0..=4,
    );
    (folders, bundles)
}

fn build_base(spec: (Vec<(u8, u8)>, Vec<BundleSpec>)) -> Snapshot {
    let mut ids = Ids::new('b');
    let mut folders: Vec<Folder> = Vec::new();
    for (parent, n) in spec.0 {
        // 앞서 만든 폴더만 부모로 고르므로 순환이 없다.
        let parent = pick_folder(&folders, parent);
        folders.push(folder(&ids.take(), &name(n), parent.as_deref()));
    }
    let mut bundles: Vec<Bundle> = Vec::new();
    for (parent, t, entries) in spec.1 {
        let parent = pick_folder(&folders, parent);
        let id = ids.take();
        let entries = entries
            .into_iter()
            .map(|(is_aa, c)| {
                if is_aa {
                    new_aa(ids.take(), c)
                } else {
                    new_section(ids.take(), c)
                }
            })
            .collect();
        let mut b = bundle(&id, parent.as_deref(), entries);
        b.meta.title = name(t);
        bundles.push(b);
    }
    snap(folders, bundles)
}

/// 0이면 최상위, 아니면 폴더 하나.
fn pick_folder(folders: &[Folder], c: u8) -> Option<String> {
    match c as usize % (folders.len() + 1) {
        0 => None,
        i => Some(folders[i - 1].id.clone()),
    }
}

// ---- 편집 ----

type Op = (u8, u8, u8, u8);

fn edits() -> impl Strategy<Value = Vec<Op>> {
    // 고를 대상의 번호는 작은 값에 몰아, 양쪽이 같은 것을 건드리는 일이 잦게 한다.
    let index = || prop_oneof![3 => 0u8..3, 1 => any::<u8>()];
    // 본문 수정(4)과 항목 편집(0~9)을 가장 자주 고른다. 폴더 삭제(15)와 옮기기(17)는 순환과
    // 없는 부모가 생기도록 따로 더 자주 고른다. 종류 바꾸기(19)는 양쪽이 같은 항목을 건드리는
    // 경우(본문 수정과 겹치는 경우)가 나오도록 항목 편집만큼 고른다.
    let kind = prop_oneof![
        3 => Just(4u8),
        5 => 0u8..10,
        3 => 10u8..19,
        1 => Just(15u8),
        1 => Just(17u8),
        2 => Just(19u8),
    ];
    prop::collection::vec((kind, index(), index(), any::<u8>()), 0..=8)
}

/// 모든 항목의 (묶음 번호, 항목 번호).
fn positions(s: &Snapshot) -> Vec<(usize, usize)> {
    s.bundles
        .iter()
        .enumerate()
        .flat_map(|(bi, b)| (0..b.entries.len()).map(move |ei| (bi, ei)))
        .collect()
}

fn pick<T: Copy>(list: &[T], c: u8) -> Option<T> {
    (!list.is_empty()).then(|| list[c as usize % list.len()])
}

fn is_descendant(folders: &[Folder], id: &str, ancestor: &str) -> bool {
    let mut cur = Some(id.to_string());
    for _ in 0..=folders.len() {
        match cur {
            Some(c) if c == ancestor => return true,
            Some(c) => {
                cur = folders
                    .iter()
                    .find(|f| f.id == c)
                    .and_then(|f| f.parent.clone())
            }
            None => return false,
        }
    }
    false
}

fn apply(s: &mut Snapshot, ids: &mut Ids, (kind, a, b, c): Op) {
    let nb = s.bundles.len();
    match kind % 20 {
        // AA 추가(자주), 구획 추가
        0..=2 => {
            if nb == 0 {
                return;
            }
            let bundle = &mut s.bundles[a as usize % nb];
            let at = b as usize % (bundle.entries.len() + 1);
            let entry = if kind % 20 == 2 {
                new_section(ids.take(), c)
            } else {
                new_aa(ids.take(), c)
            };
            bundle.entries.insert(at, entry);
        }
        // 항목 삭제
        3 => {
            if let Some((bi, ei)) = pick(&positions(s), a) {
                s.bundles[bi].entries.remove(ei);
            }
        }
        // 본문(구획은 제목), 제목, 태그, 확장 키 수정
        4..=7 => {
            let Some((bi, ei)) = pick(&positions(s), a) else {
                return;
            };
            match &mut s.bundles[bi].entries[ei] {
                Entry::Aa(aa) => match kind % 20 {
                    4 => aa.body = body(c),
                    5 => aa.title = title(c),
                    6 => aa.tags = tags(c),
                    _ => edit_extra(&mut aa.extra, c),
                },
                Entry::Section(sec) => match kind % 20 {
                    7 => edit_extra(&mut sec.extra, c),
                    _ => sec.title = name(c),
                },
            }
        }
        // 묶음 안 순서 바꾸기
        8 => {
            if nb == 0 {
                return;
            }
            let entries = &mut s.bundles[a as usize % nb].entries;
            if entries.is_empty() {
                return;
            }
            let e = entries.remove(b as usize % entries.len());
            let at = c as usize % (entries.len() + 1);
            entries.insert(at, e);
        }
        // 다른 묶음으로 옮기기
        9 => {
            let Some((bi, ei)) = pick(&positions(s), a) else {
                return;
            };
            let to = b as usize % nb;
            if to == bi {
                return;
            }
            let e = s.bundles[bi].entries.remove(ei);
            let entries = &mut s.bundles[to].entries;
            let at = c as usize % (entries.len() + 1);
            entries.insert(at, e);
        }
        // 묶음 추가
        10 => {
            let parent = pick_folder(&s.folders, a);
            let mut new = bundle(&ids.take(), parent.as_deref(), Vec::new());
            new.meta.title = name(c);
            s.bundles.push(new);
        }
        // 묶음 삭제(항목도 함께)
        11 => {
            if nb > 0 {
                s.bundles.remove(a as usize % nb);
            }
        }
        // 묶음 이름 바꾸기
        12 => {
            if nb > 0 {
                s.bundles[a as usize % nb].meta.title = name(c);
            }
        }
        // 묶음 옮기기
        13 => {
            if nb > 0 {
                let parent = pick_folder(&s.folders, b);
                s.bundles[a as usize % nb].meta.parent = parent;
            }
        }
        // 폴더 추가
        14 => {
            let parent = pick_folder(&s.folders, a);
            let f = folder(&ids.take(), &name(c), parent.as_deref());
            s.folders.push(f);
        }
        // 폴더 삭제: 안의 폴더와 묶음은 최상위로
        15 => {
            if s.folders.is_empty() {
                return;
            }
            let gone = s.folders.remove(a as usize % s.folders.len()).id;
            for f in &mut s.folders {
                if f.parent.as_deref() == Some(&gone) {
                    f.parent = None;
                }
            }
            for b in &mut s.bundles {
                if b.meta.parent.as_deref() == Some(&gone) {
                    b.meta.parent = None;
                }
            }
        }
        // 폴더 이름 바꾸기
        16 => {
            if !s.folders.is_empty() {
                let n = s.folders.len();
                s.folders[a as usize % n].name = name(c);
            }
        }
        // 폴더 옮기기: 자기 하위로는 옮기지 않는다
        17 => {
            if s.folders.is_empty() {
                return;
            }
            let i = a as usize % s.folders.len();
            let id = s.folders[i].id.clone();
            let parent = pick_folder(&s.folders, b);
            if let Some(p) = &parent
                && is_descendant(&s.folders, p, &id)
            {
                return;
            }
            s.folders[i].parent = parent;
        }
        // 항목의 종류 바꾸기: 같은 ID로 AA를 구획으로, 구획을 AA로
        19 => {
            let Some((bi, ei)) = pick(&positions(s), a) else {
                return;
            };
            let entry = &mut s.bundles[bi].entries[ei];
            let id = entry.id().to_string();
            *entry = match entry {
                Entry::Aa(_) => new_section(id, c),
                Entry::Section(_) => new_aa(id, c),
            };
        }
        // 묶음 메타의 확장 키
        _ => {
            if nb > 0 {
                edit_extra(&mut s.bundles[a as usize % nb].meta.extra, c);
            }
        }
    }
}

fn edit_extra(extra: &mut aa_format::Extra, c: u8) {
    match c % 3 {
        0 => extra.remove("meta_x"),
        n => extra.insert("meta_x".into(), json!(n)),
    };
}

fn edited(base: &Snapshot, prefix: char, ops: Vec<Op>) -> Snapshot {
    let mut s = base.clone();
    let mut ids = Ids::new(prefix);
    for op in ops {
        apply(&mut s, &mut ids, op);
    }
    // 결과의 묶음은 ID 순이므로 입력도 그렇게 맞춘다.
    s.bundles.sort_by(|x, y| x.meta.id.cmp(&y.meta.id));
    s
}

fn scenario() -> impl Strategy<Value = (Snapshot, Snapshot, Snapshot)> {
    (base_spec(), edits(), edits()).prop_map(|(spec, pe, oe)| {
        let base = build_base(spec);
        let published = edited(&base, 'p', pe);
        let other = edited(&base, 'q', oe);
        (base, published, other)
    })
}

fn sorted(s: &Snapshot) -> Snapshot {
    let mut s = s.clone();
    s.folders.sort_by(|x, y| x.id.cmp(&y.id));
    s.bundles.sort_by(|x, y| x.meta.id.cmp(&y.meta.id));
    s
}

/// 결과의 모든 AA의 (ID, 본문).
fn aa_bodies(s: &Snapshot) -> BTreeSet<(&str, &str)> {
    s.bundles
        .iter()
        .flat_map(|b| &b.entries)
        .filter_map(|e| match e {
            Entry::Aa(a) => Some((a.id.as_str(), a.body.as_str())),
            Entry::Section(_) => None,
        })
        .collect()
}

fn base_body<'a>(base: &'a Snapshot, id: &str) -> Option<&'a str> {
    base.bundles
        .iter()
        .flat_map(|b| &b.entries)
        .find_map(|e| match e {
            Entry::Aa(a) if a.id == id => Some(a.body.as_str()),
            _ => None,
        })
}

proptest! {
    #![proptest_config(ProptestConfig {
        cases: 4096,
        // 반례는 tests/merge.rs에 이름 붙인 시험으로 옮기므로 파일로 남기지 않는다.
        failure_persistence: None,
        ..ProptestConfig::default()
    })]

    #[test]
    fn generator_keeps_snapshots_valid((b, p, o) in scenario()) {
        prop_assert_eq!(check(&b), vec![]);
        prop_assert_eq!(check(&p), vec![]);
        prop_assert_eq!(check(&o), vec![]);
    }

    #[test]
    fn other_unchanged_gives_published((b, p, _o) in scenario()) {
        let m = merge(&b, &p, &b, &Choices::new()).unwrap();
        prop_assert_eq!(&m.snapshot, &p);
        prop_assert_eq!(m.conflicts, vec![]);
        prop_assert_eq!(m.cleanups, vec![]);
    }

    #[test]
    fn published_unchanged_gives_other((b, _p, o) in scenario()) {
        let m = merge(&b, &b, &o, &Choices::new()).unwrap();
        prop_assert_eq!(sorted(&m.snapshot), sorted(&o));
        prop_assert_eq!(m.conflicts, vec![]);
        prop_assert_eq!(m.cleanups, vec![]);
    }

    #[test]
    fn identical_sides_give_that_side((b, p, _o) in scenario()) {
        let m = merge(&b, &p, &p, &Choices::new()).unwrap();
        prop_assert_eq!(&m.snapshot, &p);
    }

    #[test]
    fn result_is_valid((b, p, o) in scenario()) {
        let m = merge(&b, &p, &o, &Choices::new()).unwrap();
        // check는 폴더, 묶음, 항목 전체의 ID 중복도 본다.
        prop_assert_eq!(check(&m.snapshot), vec![]);
    }

    #[test]
    fn no_body_is_lost_by_default((b, p, o) in scenario()) {
        let m = merge(&b, &p, &o, &Choices::new()).unwrap();
        let result = aa_bodies(&m.snapshot);
        for side in [&p, &o] {
            for e in side.bundles.iter().flat_map(|x| &x.entries) {
                let Entry::Aa(a) = e else { continue };
                if base_body(&b, &a.id) != Some(a.body.as_str()) {
                    // 본문 값이 몇 가지뿐이라, 우연히 같은 본문에 속지 않도록 원래 ID나 사본 ID에서 찾는다.
                    let clone = derived_id(&["keep-both", &a.id, &a.body]);
                    let found = result.contains(&(a.id.as_str(), a.body.as_str()))
                        || result.contains(&(clone.as_str(), a.body.as_str()));
                    prop_assert!(found, "{} 본문 {:?}가 없다", a.id, a.body);
                }
            }
        }
    }

    #[test]
    fn merge_is_deterministic((b, p, o) in scenario()) {
        let m1 = merge(&b, &p, &o, &Choices::new()).unwrap();
        let m2 = merge(&b, &p, &o, &Choices::new()).unwrap();
        prop_assert_eq!(m1, m2);
    }

    #[test]
    fn remerge_is_stable((b, p, o) in scenario()) {
        let m1 = merge(&b, &p, &o, &Choices::new()).unwrap();
        // 정리 단계는 parent를 조상 값으로 되돌릴 수 있다(없는 폴더를 가리켜 최상위로 올린 경우).
        // 그러면 낡은 조상으로 다시 병합할 때 그쪽을 "바꾸지 않음"으로 읽는 것이 규칙대로다.
        // 실제로는 병합 커밋이 other를 부모로 가지므로 다음 병합의 조상은 other이고,
        // 낡은 조상으로 다시 병합하는 일은 없다. 그래서 정리가 없었던 병합에서만 본다.
        prop_assume!(m1.cleanups.is_empty());
        let m2 = merge(&b, &m1.snapshot, &o, &Choices::new()).unwrap();
        prop_assert_eq!(m2.snapshot, m1.snapshot);
    }

    #[test]
    fn remerge_never_duplicates_clones((b, p, o) in scenario()) {
        let m1 = merge(&b, &p, &o, &Choices::new()).unwrap();
        let m2 = merge(&b, &m1.snapshot, &o, &Choices::new()).unwrap();
        let ids: Vec<&str> = m2
            .snapshot
            .bundles
            .iter()
            .flat_map(|x| &x.entries)
            .map(|e| e.id())
            .collect();
        let unique: BTreeSet<&str> = ids.iter().copied().collect();
        prop_assert_eq!(unique.len(), ids.len(), "항목 ID가 겹친다");
        for clone in m1.conflicts.iter().filter_map(|c| c.clone_id.as_deref()) {
            let n = ids.iter().filter(|id| **id == clone).count();
            prop_assert!(n <= 1, "사본 {}가 {}번 있다", clone, n);
        }
    }
}
