//! 두 스냅샷의 차이와 그 요약. 순수 함수만 쓴다.

use std::collections::{BTreeMap, BTreeSet};

use aa_format::{Bundle, BundleMeta, Entry, Extra, Folder, Manifest, Snapshot};

use crate::types::Field;

/// 두 스냅샷 사이의 변경 하나. `fields`는 바뀐 필드를 오름차순으로 담는다.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Change {
    /// 매니페스트의 필드가 바뀌었다. 형식 버전만 바뀐 것은 내지 않는다.
    ManifestModified { fields: Vec<Field> },
    /// 폴더가 생겼다.
    FolderAdded { id: String },
    /// 폴더가 없어졌다.
    FolderRemoved { id: String },
    /// 폴더의 이름, 부모, 확장 키가 바뀌었다.
    FolderModified { id: String, fields: Vec<Field> },
    /// 묶음이 생겼다. 안의 항목은 `ItemAdded`로 따로 낸다.
    BundleAdded { id: String },
    /// 묶음이 없어졌다. 안의 항목은 `ItemRemoved`나 `ItemMoved`로 따로 낸다.
    BundleRemoved { id: String },
    /// 묶음 메타가 바뀌었다. 형식 버전만 바뀐 것은 내지 않는다.
    BundleModified { id: String, fields: Vec<Field> },
    /// 양쪽에 다 있는 항목끼리의 순서가 바뀌었다.
    BundleReordered { id: String },
    /// 항목이 생겼다. 같은 ID라도 종류가 바뀌었으면 새 종류로 여기서 낸다.
    ItemAdded {
        bundle: String,
        id: String,
        is_section: bool,
    },
    /// 항목이 없어졌다. 같은 ID라도 종류가 바뀌었으면 옛 종류로 여기서 낸다.
    ItemRemoved {
        bundle: String,
        id: String,
        is_section: bool,
    },
    /// 항목의 필드가 바뀌었다. `bundle`은 새 상태에서 든 묶음이다.
    ItemModified {
        bundle: String,
        id: String,
        is_section: bool,
        fields: Vec<Field>,
    },
    /// 항목이 `from` 묶음에서 `to` 묶음으로 옮겨졌다.
    ItemMoved {
        id: String,
        from: String,
        to: String,
        is_section: bool,
    },
}

/// `diff`가 낸 변경을 사람이 읽을 개수로 줄인 것.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Summary {
    /// 매니페스트(서고 제목, 설명, 언어, 확장 키)가 바뀌었다.
    pub manifest_modified: bool,
    /// 새로 생긴 AA 수. 종류가 구획에서 AA로 바뀐 것도 센다.
    pub aa_added: usize,
    /// 필드가 바뀐 AA 수.
    pub aa_modified: usize,
    /// 없어진 AA 수. 종류가 AA에서 구획으로 바뀐 것도 센다.
    pub aa_removed: usize,
    /// 다른 묶음으로 옮겨진 AA 수.
    pub aa_moved: usize,
    /// 구획의 추가, 삭제, 수정, 이동을 모두 합한 수.
    pub sections_changed: usize,
    /// 새로 생긴 묶음 수.
    pub bundles_added: usize,
    /// 메타나 항목 순서가 바뀐 묶음 수. 둘 다 바뀌어도 한 번 센다.
    pub bundles_modified: usize,
    /// 없어진 묶음 수.
    pub bundles_removed: usize,
    /// 새로 생긴 폴더 수.
    pub folders_added: usize,
    /// 이름, 부모, 확장 키가 바뀐 폴더 수.
    pub folders_modified: usize,
    /// 없어진 폴더 수.
    pub folders_removed: usize,
}

impl Summary {
    /// 센 것이 하나도 없다. `diff`가 빈 목록일 때만 참이다.
    pub fn is_empty(&self) -> bool {
        *self == Summary::default()
    }
}

/// 항목 하나와 그 항목이 든 묶음 ID.
struct Placed<'a> {
    entry: &'a Entry,
    bundle: &'a str,
}

fn is_section(e: &Entry) -> bool {
    matches!(e, Entry::Section(_))
}

/// 같은 ID가 겹치면 처음 것만 쓴다. 묶음도 마찬가지다.
fn first_bundles(snap: &Snapshot) -> BTreeMap<&str, &Bundle> {
    let mut map = BTreeMap::new();
    for b in &snap.bundles {
        map.entry(b.meta.id.as_str()).or_insert(b);
    }
    map
}

/// (묶음 ID, 위치) 순으로 정렬된 항목 목록과 ID 표.
fn placed<'a>(
    bundles: &BTreeMap<&'a str, &'a Bundle>,
) -> (Vec<Placed<'a>>, BTreeMap<&'a str, usize>) {
    let mut list: Vec<Placed> = Vec::new();
    let mut index: BTreeMap<&str, usize> = BTreeMap::new();
    for (&bundle, b) in bundles {
        for entry in &b.entries {
            if index.contains_key(entry.id()) {
                continue;
            }
            index.insert(entry.id(), list.len());
            list.push(Placed { entry, bundle });
        }
    }
    (list, index)
}

fn extra_fields(old: &Extra, new: &Extra, out: &mut Vec<Field>) {
    let keys: BTreeSet<&String> = old.keys().chain(new.keys()).collect();
    for k in keys {
        if old.get(k) != new.get(k) {
            out.push(Field::Extra(k.clone()));
        }
    }
}

fn sorted(mut fields: Vec<Field>) -> Vec<Field> {
    fields.sort();
    fields
}

fn manifest_fields(old: &Manifest, new: &Manifest) -> Vec<Field> {
    let mut f = Vec::new();
    if old.title != new.title {
        f.push(Field::Title);
    }
    if old.description != new.description {
        f.push(Field::Description);
    }
    if old.language != new.language {
        f.push(Field::Language);
    }
    extra_fields(&old.extra, &new.extra, &mut f);
    sorted(f)
}

fn folder_fields(old: &Folder, new: &Folder) -> Vec<Field> {
    let mut f = Vec::new();
    if old.name != new.name {
        f.push(Field::Name);
    }
    if old.parent != new.parent {
        f.push(Field::Parent);
    }
    extra_fields(&old.extra, &new.extra, &mut f);
    sorted(f)
}

fn meta_fields(old: &BundleMeta, new: &BundleMeta) -> Vec<Field> {
    let mut f = Vec::new();
    if old.title != new.title {
        f.push(Field::Title);
    }
    if old.parent != new.parent {
        f.push(Field::Parent);
    }
    if old.tags != new.tags {
        f.push(Field::Tags);
    }
    if old.source != new.source {
        f.push(Field::Source);
    }
    extra_fields(&old.extra, &new.extra, &mut f);
    sorted(f)
}

/// 종류가 같은 두 항목의 바뀐 필드.
fn entry_fields(old: &Entry, new: &Entry) -> Vec<Field> {
    let mut f = Vec::new();
    match (old, new) {
        (Entry::Aa(o), Entry::Aa(n)) => {
            if o.title != n.title {
                f.push(Field::Title);
            }
            if o.tags != n.tags {
                f.push(Field::Tags);
            }
            if o.body != n.body {
                f.push(Field::Body);
            }
            extra_fields(&o.extra, &n.extra, &mut f);
        }
        (Entry::Section(o), Entry::Section(n)) => {
            if o.title != n.title {
                f.push(Field::Title);
            }
            extra_fields(&o.extra, &n.extra, &mut f);
        }
        _ => {}
    }
    sorted(f)
}

/// 두 상태에 다 있는 항목만 놓고 본 묶음 안의 순서가 같은지.
fn reordered(old: &Bundle, new: &Bundle) -> bool {
    let ids = |b: &Bundle| -> Vec<String> {
        let mut seen = BTreeSet::new();
        b.entries
            .iter()
            .map(|e| e.id())
            .filter(|id| seen.insert(*id))
            .map(str::to_string)
            .collect()
    };
    let (o, n) = (ids(old), ids(new));
    let in_new: BTreeSet<&String> = n.iter().collect();
    let in_old: BTreeSet<&String> = o.iter().collect();
    let o: Vec<&String> = o.iter().filter(|x| in_new.contains(x)).collect();
    let n: Vec<&String> = n.iter().filter(|x| in_old.contains(x)).collect();
    o != n
}

pub fn diff(old: &Snapshot, new: &Snapshot) -> Vec<Change> {
    let mut out = Vec::new();

    // 매니페스트.
    let fields = manifest_fields(&old.manifest, &new.manifest);
    if !fields.is_empty() {
        out.push(Change::ManifestModified { fields });
    }

    // 폴더, ID순.
    let table = |s: &Snapshot| -> BTreeMap<String, Folder> {
        let mut m = BTreeMap::new();
        for f in &s.folders {
            m.entry(f.id.clone()).or_insert_with(|| f.clone());
        }
        m
    };
    let (of, nf) = (table(old), table(new));
    let ids: BTreeSet<&String> = of.keys().chain(nf.keys()).collect();
    for id in ids {
        match (of.get(id), nf.get(id)) {
            (None, Some(_)) => out.push(Change::FolderAdded { id: id.clone() }),
            (Some(_), None) => out.push(Change::FolderRemoved { id: id.clone() }),
            (Some(o), Some(n)) => {
                let fields = folder_fields(o, n);
                if !fields.is_empty() {
                    out.push(Change::FolderModified {
                        id: id.clone(),
                        fields,
                    });
                }
            }
            (None, None) => {}
        }
    }

    // 묶음, ID순.
    let (ob, nb) = (first_bundles(old), first_bundles(new));
    let ids: BTreeSet<&str> = ob.keys().chain(nb.keys()).copied().collect();
    for id in ids {
        let id_s = id.to_string();
        match (ob.get(id), nb.get(id)) {
            (None, Some(_)) => out.push(Change::BundleAdded { id: id_s }),
            (Some(_), None) => out.push(Change::BundleRemoved { id: id_s }),
            (Some(o), Some(n)) => {
                let fields = meta_fields(&o.meta, &n.meta);
                if !fields.is_empty() {
                    out.push(Change::BundleModified {
                        id: id_s.clone(),
                        fields,
                    });
                }
                if reordered(o, n) {
                    out.push(Change::BundleReordered { id: id_s });
                }
            }
            (None, None) => {}
        }
    }

    // 항목. 새 상태의 (묶음 ID, 위치)순으로 추가, 이동, 수정.
    let (old_items, old_index) = placed(&ob);
    let (new_items, new_index) = placed(&nb);
    for item in &new_items {
        let id = item.entry.id();
        let prev = old_index
            .get(id)
            .map(|&i| &old_items[i])
            .filter(|p| is_section(p.entry) == is_section(item.entry));
        let Some(prev) = prev else {
            out.push(Change::ItemAdded {
                bundle: item.bundle.to_string(),
                id: id.to_string(),
                is_section: is_section(item.entry),
            });
            continue;
        };
        if prev.bundle != item.bundle {
            out.push(Change::ItemMoved {
                id: id.to_string(),
                from: prev.bundle.to_string(),
                to: item.bundle.to_string(),
                is_section: is_section(item.entry),
            });
        }
        let fields = entry_fields(prev.entry, item.entry);
        if !fields.is_empty() {
            out.push(Change::ItemModified {
                bundle: item.bundle.to_string(),
                id: id.to_string(),
                is_section: is_section(item.entry),
                fields,
            });
        }
    }

    // 삭제. 옛 상태의 (묶음 ID, 위치)순. 종류가 바뀐 항목도 여기서 낸다.
    for item in &old_items {
        let id = item.entry.id();
        let kept = new_index
            .get(id)
            .is_some_and(|&i| is_section(new_items[i].entry) == is_section(item.entry));
        if !kept {
            out.push(Change::ItemRemoved {
                bundle: item.bundle.to_string(),
                id: id.to_string(),
                is_section: is_section(item.entry),
            });
        }
    }
    out
}

pub fn summarize(changes: &[Change]) -> Summary {
    let mut s = Summary::default();
    let mut touched_bundles: BTreeSet<&str> = BTreeSet::new();
    for c in changes {
        match c {
            Change::ManifestModified { .. } => s.manifest_modified = true,
            Change::FolderAdded { .. } => s.folders_added += 1,
            Change::FolderRemoved { .. } => s.folders_removed += 1,
            Change::FolderModified { .. } => s.folders_modified += 1,
            Change::BundleAdded { .. } => s.bundles_added += 1,
            Change::BundleRemoved { .. } => s.bundles_removed += 1,
            Change::BundleModified { id, .. } | Change::BundleReordered { id } => {
                touched_bundles.insert(id);
            }
            Change::ItemAdded { is_section, .. } => {
                if *is_section {
                    s.sections_changed += 1;
                } else {
                    s.aa_added += 1;
                }
            }
            Change::ItemRemoved { is_section, .. } => {
                if *is_section {
                    s.sections_changed += 1;
                } else {
                    s.aa_removed += 1;
                }
            }
            Change::ItemModified { is_section, .. } => {
                if *is_section {
                    s.sections_changed += 1;
                } else {
                    s.aa_modified += 1;
                }
            }
            Change::ItemMoved { is_section, .. } => {
                if *is_section {
                    s.sections_changed += 1;
                } else {
                    s.aa_moved += 1;
                }
            }
        }
    }
    s.bundles_modified = touched_bundles.len();
    s
}
