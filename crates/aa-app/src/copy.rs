//! 폴더, 묶음, AA의 복사. 주는 저장소는 읽기만 하고, 받는 저장소의 초안에 커밋 하나를 만든다.

use crate::edit::{Working, file_changes};
use crate::error::AppError;
use crate::library::{Library, internal, lock};
use crate::local::{clean_name, local_signature};
use aa_format::{Bundle, Entry, FORMAT, Folder, new_id};
use aa_git::{Oid, Store};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum CopySource {
    Folder { id: String },
    Bundle { id: String },
    Entries { bundle: String, ids: Vec<String> },
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum CopyDest {
    /// 폴더나 묶음을 놓을 곳. `parent`가 `None`이면 최상위. `name`이 있으면 복사본 맨 위의 이름으로 쓴다.
    Folder {
        parent: Option<String>,
        name: Option<String>,
    },
    /// 항목을 놓을 곳. `before` 앞(`None`이면 맨 끝).
    Bundle {
        bundle: String,
        before: Option<String>,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdPair {
    pub from: String,
    pub to: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CopyOutcome {
    /// 복사본의 맨 위 ID. 폴더나 묶음이면 하나, 항목이면 놓인 순서대로.
    pub created: Vec<String>,
    /// 복사된 묶음의 원래 ID와 새 ID(폴더를 복사하면 그 안의 전부). 항목만 복사했으면 빈다.
    pub bundles: Vec<IdPair>,
    pub changed: bool,
    pub dirty: bool,
    pub can_undo: bool,
    pub can_redo: bool,
}

/// 이번 복사에서 뽑은 ID와 받는 저장소에 이미 있는 ID를 기억하고, 겹치지 않는 새 ID를 준다.
pub(crate) struct Ids(pub(crate) HashSet<String>);

impl Ids {
    pub(crate) fn fresh(&mut self) -> String {
        loop {
            let id = new_id();
            if self.0.insert(id.clone()) {
                return id;
            }
        }
    }
}

/// 항목 하나를 새 ID로 복사한다. 태그와 `extra`는 그대로 옮긴다.
fn copy_entry(e: &Entry, ids: &mut Ids) -> Entry {
    let mut e = e.clone();
    match &mut e {
        Entry::Aa(a) => a.id = ids.fresh(),
        Entry::Section(s) => s.id = ids.fresh(),
    }
    e
}

/// 읽어 온 원본. 받는 저장소를 고치기 전에 모두 읽는다.
enum Picked {
    Folder {
        /// 맨 위 폴더가 먼저고, 부모는 항상 자식보다 앞에 있다.
        folders: Vec<Folder>,
        bundles: Vec<Bundle>,
    },
    Bundle(Bundle),
    Entries(Vec<Entry>),
}

impl Library {
    /// `from_key`의 지금 상태(초안 포함)에서 읽어 `to_key`의 초안에 복사한다. 두 키가 같아도 된다.
    pub fn copy(
        &self,
        from_key: &str,
        source: CopySource,
        to_key: &str,
        dest: CopyDest,
    ) -> Result<CopyOutcome, AppError> {
        self.editable_entry(to_key)?;
        let from_entry = self.entry(from_key)?;
        let rename = match (&source, &dest) {
            (
                CopySource::Folder { .. } | CopySource::Bundle { .. },
                CopyDest::Folder { name, .. },
            ) => name.as_deref().map(clean_name).transpose()?,
            (CopySource::Entries { .. }, CopyDest::Bundle { .. }) => None,
            _ => return Err(AppError::BadDestination),
        };
        let edit_lock = self.edit_lock(to_key);
        let _serial = lock(&edit_lock);
        // 기다리는 사이 지금 브랜치가 바뀌었을 수 있어 잠금을 잡은 뒤 다시 읽는다.
        let to_entry = self.entry(to_key)?;
        let store = Store::open(&self.entry_path(&to_entry)?)?;
        let branch = self.editable_work(&to_entry, &store)?;
        let main = branch.base()?;
        let work = branch
            .tip(&store)?
            .ok_or_else(|| internal("브랜치에 저장된 상태가 없습니다"))?;
        if store.read_manifest(work)?.format > FORMAT {
            return Err(AppError::NeedsAppUpdate);
        }
        self.ensure_synced(to_key, &store, &branch)?;

        let picked = self.pick(from_key, &from_entry, &source)?;
        let dest_bundle = match &dest {
            CopyDest::Bundle { bundle, .. } => vec![bundle.as_str()],
            CopyDest::Folder { .. } => Vec::new(),
        };
        let mut w = self.read_working_with(to_key, &store, work, &dest_bundle)?;
        let mut used = Ids(w.folders.iter().map(|f| f.id.clone()).collect());
        used.0.extend(w.names.iter().cloned());
        for b in w.bundles.values() {
            used.0.extend(b.entries.iter().map(|e| e.id().to_string()));
        }
        // 원본이 남의 저장소(연동돼 있고 주인이 내가 아님)이고 다른 저장소로 옮기는 묶음에는 출처를 적는다.
        let credit =
            (from_key != to_key && from_entry.linked() && !self.owned(&from_entry)).then(|| {
                format!(
                    "https://github.com/{}/{}",
                    from_entry.owner, from_entry.name
                )
            });

        let mut created = Vec::new();
        let mut pairs = Vec::new();
        match (picked, dest) {
            (Picked::Folder { folders, bundles }, CopyDest::Folder { parent, .. }) => {
                w.check_folder(&parent)?;
                let top = copy_folders(&mut w, &folders, parent, rename, &mut used);
                created.push(top[&folders[0].id].clone());
                for mut b in bundles {
                    let old = b.meta.id.clone();
                    let new_parent = b.meta.parent.as_ref().and_then(|p| top.get(p)).cloned();
                    place_bundle(
                        &mut w,
                        &mut b,
                        new_parent,
                        None,
                        credit.as_deref(),
                        &mut used,
                    );
                    pairs.push(IdPair {
                        from: old,
                        to: b.meta.id.clone(),
                    });
                    w.bundles.insert(b.meta.id.clone(), b);
                }
                w.folders_dirty = true;
            }
            (Picked::Bundle(mut b), CopyDest::Folder { parent, .. }) => {
                w.check_folder(&parent)?;
                let old = b.meta.id.clone();
                place_bundle(&mut w, &mut b, parent, rename, credit.as_deref(), &mut used);
                created.push(b.meta.id.clone());
                pairs.push(IdPair {
                    from: old,
                    to: b.meta.id.clone(),
                });
                w.bundles.insert(b.meta.id.clone(), b);
            }
            (Picked::Entries(list), CopyDest::Bundle { bundle, before }) => {
                let at = {
                    let b = w
                        .bundles
                        .get(&bundle)
                        .ok_or_else(|| w.unknown_bundle(&bundle))?;
                    match &before {
                        None => b.entries.len(),
                        Some(id) => b
                            .entries
                            .iter()
                            .position(|e| e.id() == id)
                            .ok_or_else(|| w.unknown_entry(&bundle, id))?,
                    }
                };
                if !list.is_empty() {
                    let copies: Vec<Entry> =
                        list.iter().map(|e| copy_entry(e, &mut used)).collect();
                    created.extend(copies.iter().map(|e| e.id().to_string()));
                    w.bundles_dirty.insert(bundle.clone());
                    if let Some(b) = w.bundles.get_mut(&bundle) {
                        b.entries.splice(at..at, copies);
                    }
                }
            }
            _ => return Err(AppError::BadDestination),
        }

        let changes = file_changes(&w)?;
        if changes.is_empty() {
            let o = self.outcome(to_key, &store, &branch, None, false)?;
            return Ok(CopyOutcome {
                created: Vec::new(),
                bundles: Vec::new(),
                changed: false,
                dirty: o.dirty,
                can_undo: o.can_undo,
                can_redo: o.can_redo,
            });
        }
        let commit = store.commit_changes(work, &[main], &changes, &local_signature(), "draft")?;
        let prev = store.tip(&branch.draft_ref)?;
        self.set_draft(to_key, &store, &branch, main, Some(commit), prev)?;
        self.push_history(to_key, &store, &branch, prev)?;
        let o = self.outcome(to_key, &store, &branch, None, true)?;
        Ok(CopyOutcome {
            created,
            bundles: pairs,
            changed: true,
            dirty: o.dirty,
            can_undo: o.can_undo,
            can_redo: o.can_redo,
        })
    }
}

/// 폴더의 복사본을 `w`에 넣는다. 맨 위 폴더는 `parent` 아래에 `rename` 이름으로, 나머지는 새 ID끼리 잇는다.
/// 원래 ID에서 새 ID로 가는 표를 돌려준다.
fn copy_folders(
    w: &mut Working,
    folders: &[Folder],
    parent: Option<String>,
    rename: Option<String>,
    used: &mut Ids,
) -> HashMap<String, String> {
    let mut map: HashMap<String, String> = HashMap::new();
    for (i, f) in folders.iter().enumerate() {
        let id = used.fresh();
        map.insert(f.id.clone(), id.clone());
        let mut copy = f.clone();
        copy.id = id;
        if i == 0 {
            copy.parent = parent.clone();
            if let Some(name) = &rename {
                copy.name = name.clone();
            }
        } else {
            copy.parent = f.parent.as_ref().and_then(|p| map.get(p)).cloned();
        }
        w.folders.push(copy);
    }
    map
}

/// 묶음 하나를 새 ID로 바꿔 놓을 곳에 맞춘다. 파일로 쓰도록 표시하지만 `w.bundles`에는 넣지 않는다.
fn place_bundle(
    w: &mut Working,
    b: &mut Bundle,
    parent: Option<String>,
    rename: Option<String>,
    credit: Option<&str>,
    used: &mut Ids,
) {
    let id = used.fresh();
    b.meta.id = id.clone();
    b.meta.parent = parent;
    b.meta.format = FORMAT;
    if let Some(title) = rename {
        b.meta.title = title;
    }
    if b.meta.source.is_none() {
        b.meta.source = credit.map(str::to_string);
    }
    for e in &mut b.entries {
        *e = copy_entry(e, used);
    }
    w.names.insert(id.clone());
    w.bundles_dirty.insert(id);
}

impl Library {
    /// 원본을 읽는다. 받는 저장소를 건드리기 전에 끝낸다. 오류의 키는 주는 저장소다.
    fn pick(
        &self,
        key: &str,
        entry: &crate::registry::RepoEntry,
        source: &CopySource,
    ) -> Result<Picked, AppError> {
        let unknown_bundle = |bundle: &str| AppError::UnknownBundle {
            key: key.into(),
            bundle: bundle.into(),
        };
        let unknown_folder = |folder: &str| AppError::UnknownFolder {
            key: key.into(),
            folder: folder.into(),
        };
        let store = Store::open(&self.entry_path(entry)?)?;
        let branch = self.work(entry, &store)?;
        let Some(work) = branch.tip(&store)? else {
            // 아직 아무것도 받지 못한 저장소
            return Err(match source {
                CopySource::Folder { id } => unknown_folder(id),
                CopySource::Bundle { id } => unknown_bundle(id),
                CopySource::Entries { bundle, .. } => unknown_bundle(bundle),
            });
        };
        if store.read_manifest(work)?.format > FORMAT {
            return Err(AppError::NeedsAppUpdate);
        }
        self.ensure_synced(key, &store, &branch)?;
        let read = |blob: &str, id: &str| -> Result<Bundle, AppError> {
            let oid = Oid::from_str(blob).map_err(internal)?;
            let bundle = store.read_bundle_at(oid, &aa_format::bundle_path(id))?;
            if bundle.meta.id != id {
                return Err(aa_git::GitError::BundleIdMismatch {
                    file: aa_format::bundle_path(id),
                    id: bundle.meta.id,
                }
                .into());
            }
            if bundle.meta.format > FORMAT {
                return Err(AppError::NeedsAppUpdate);
            }
            Ok(bundle)
        };
        let one = |id: &str| -> Result<Bundle, AppError> {
            let row = self
                .index()
                .bundle(key, id)?
                .ok_or_else(|| unknown_bundle(id))?;
            read(&row.blob_oid, id)
        };
        match source {
            CopySource::Bundle { id } => Ok(Picked::Bundle(one(id)?)),
            CopySource::Entries { bundle, ids } => {
                let b = one(bundle)?;
                if let Some(missing) = ids.iter().find(|i| !b.entries.iter().any(|e| e.id() == *i))
                {
                    return Err(AppError::UnknownEntry {
                        key: key.into(),
                        bundle: bundle.clone(),
                        entry: missing.clone(),
                    });
                }
                let wanted: HashSet<&str> = ids.iter().map(String::as_str).collect();
                Ok(Picked::Entries(
                    b.entries
                        .into_iter()
                        .filter(|e| wanted.contains(e.id()))
                        .collect(),
                ))
            }
            CopySource::Folder { id } => {
                let all = store.read_folders(work)?;
                if !all.iter().any(|f| &f.id == id) {
                    return Err(unknown_folder(id));
                }
                let mut tree: Vec<Folder> = Vec::new();
                let mut seen: HashSet<String> = HashSet::new();
                let mut queue = vec![id.clone()];
                let mut i = 0;
                while i < queue.len() {
                    let cur = queue[i].clone();
                    i += 1;
                    if !seen.insert(cur.clone()) {
                        continue;
                    }
                    if let Some(f) = all.iter().find(|f| f.id == cur) {
                        tree.push(f.clone());
                    }
                    queue.extend(
                        all.iter()
                            .filter(|f| f.parent.as_deref() == Some(cur.as_str()))
                            .map(|f| f.id.clone()),
                    );
                }
                let mut bundles = Vec::new();
                for f in &tree {
                    let rows = self.index().children(key, Some(&f.id))?.1;
                    for row in rows {
                        bundles.push(read(&row.blob_oid, &row.id)?);
                    }
                }
                Ok(Picked::Folder {
                    folders: tree,
                    bundles,
                })
            }
        }
    }
}
