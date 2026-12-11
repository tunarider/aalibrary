//! 폴더, 묶음, AA의 편집. 건드린 파일만 다시 써서 초안 커밋을 만든다.
//!
//! 동작의 적용(`apply`)은 파일 입출력 없이 `Working`만 고친다. 읽기와 쓰기는 `Library::edit`가 한다.

use crate::error::AppError;
use crate::library::{Library, Work, internal, lock};
use crate::local::{clean_name, local_signature};
use aa_format::{
    Aa, Bundle, BundleMeta, Entry, Extra, FOLDERS_PATH, FORMAT, Folder, MANIFEST_PATH, Manifest,
    Section, bundle_path, new_id, serialize_bundle, serialize_folders, serialize_manifest,
};
use aa_git::{FileChange, Oid, Store};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashMap};

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub enum EditOp {
    SetRepoTitle {
        title: String,
    },
    CreateFolder {
        parent: Option<String>,
        name: String,
    },
    RenameFolder {
        id: String,
        name: String,
    },
    MoveFolder {
        id: String,
        parent: Option<String>,
    },
    DeleteFolder {
        id: String,
    },
    CreateBundle {
        parent: Option<String>,
        title: String,
    },
    RenameBundle {
        id: String,
        title: String,
    },
    MoveBundle {
        id: String,
        parent: Option<String>,
    },
    DeleteBundle {
        id: String,
    },
    AddAa {
        bundle: String,
        after: Option<String>,
        title: Option<String>,
        body: String,
    },
    AddSection {
        bundle: String,
        after: Option<String>,
        title: String,
    },
    SetEntryTitle {
        bundle: String,
        id: String,
        title: Option<String>,
    },
    SetBody {
        bundle: String,
        id: String,
        body: String,
    },
    DeleteEntries {
        bundle: String,
        ids: Vec<String>,
    },
    /// ids를 지금의 순서대로 to의 before 앞(None이면 맨 끝)에 놓는다. from == to면 순서 바꾸기다.
    MoveEntries {
        from: String,
        ids: Vec<String>,
        to: String,
        before: Option<String>,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EditOutcome {
    /// 새로 만든 폴더, 묶음, 항목의 ID.
    pub created: Option<String>,
    /// 실제로 무언가 바뀌었으면 true. false면 커밋도 실행 취소 단계도 생기지 않았다.
    pub changed: bool,
    pub dirty: bool,
    pub can_undo: bool,
    pub can_redo: bool,
}

/// 동작이 읽고 고치는 상태. 읽은 파일과 건드렸다는 표시를 든다.
pub(crate) struct Working {
    pub(crate) key: String,
    pub(crate) manifest: Manifest,
    pub(crate) manifest_dirty: bool,
    pub(crate) folders: Vec<Folder>,
    pub(crate) folders_dirty: bool,
    /// 저장소에 있는 모든 묶음 ID.
    pub(crate) names: BTreeSet<String>,
    /// 이 동작을 위해 읽은 묶음.
    pub(crate) bundles: BTreeMap<String, Bundle>,
    pub(crate) bundles_dirty: BTreeSet<String>,
    pub(crate) bundles_removed: BTreeSet<String>,
    /// 폴더 ID → 그 폴더에 든 묶음 ID(폴더를 지울 때만 채운다).
    pub(crate) bundles_in_folder: HashMap<String, Vec<String>>,
}

impl Working {
    pub(crate) fn unknown_entry(&self, bundle: &str, entry: &str) -> AppError {
        AppError::UnknownEntry {
            key: self.key.clone(),
            bundle: bundle.into(),
            entry: entry.into(),
        }
    }

    pub(crate) fn unknown_folder(&self, folder: &str) -> AppError {
        AppError::UnknownFolder {
            key: self.key.clone(),
            folder: folder.into(),
        }
    }

    pub(crate) fn unknown_bundle(&self, bundle: &str) -> AppError {
        AppError::UnknownBundle {
            key: self.key.clone(),
            bundle: bundle.into(),
        }
    }

    /// 이 저장소에서 아직 쓰지 않은 새 ID. 읽은 폴더, 묶음 파일 이름, 읽은 묶음의 항목과 겹치지 않는다.
    fn fresh_id(&self) -> String {
        loop {
            let id = new_id();
            let used = self.folders.iter().any(|f| f.id == id)
                || self.names.contains(&id)
                || self
                    .bundles
                    .values()
                    .any(|b| b.entries.iter().any(|e| e.id() == id));
            if !used {
                return id;
            }
        }
    }

    pub(crate) fn check_folder(&self, folder: &Option<String>) -> Result<(), AppError> {
        match folder {
            Some(id) if !self.folders.iter().any(|f| &f.id == id) => Err(self.unknown_folder(id)),
            _ => Ok(()),
        }
    }

    fn folder_mut(&mut self, id: &str) -> Result<&mut Folder, AppError> {
        let err = self.unknown_folder(id);
        self.folders.iter_mut().find(|f| f.id == id).ok_or(err)
    }

    fn bundle_mut(&mut self, id: &str) -> Result<&mut Bundle, AppError> {
        let err = self.unknown_bundle(id);
        let b = self.bundles.get_mut(id).ok_or(err)?;
        self.bundles_dirty.insert(id.to_string());
        Ok(b)
    }

    /// `root` 아래의 모든 폴더 ID(자기 자신 포함).
    pub(crate) fn subtree(&self, root: &str) -> Vec<String> {
        let mut out = vec![root.to_string()];
        let mut i = 0;
        while i < out.len() {
            let cur = out[i].clone();
            let kids: Vec<String> = self
                .folders
                .iter()
                .filter(|f| f.parent.as_deref() == Some(cur.as_str()) && !out.contains(&f.id))
                .map(|f| f.id.clone())
                .collect();
            out.extend(kids);
            i += 1;
        }
        out
    }
}

/// 이 동작이 읽어야 하는 묶음.
fn needed_bundles(op: &EditOp) -> Vec<&str> {
    match op {
        EditOp::RenameBundle { id, .. }
        | EditOp::MoveBundle { id, .. }
        | EditOp::DeleteBundle { id } => vec![id],
        EditOp::AddAa { bundle, .. }
        | EditOp::AddSection { bundle, .. }
        | EditOp::SetEntryTitle { bundle, .. }
        | EditOp::SetBody { bundle, .. }
        | EditOp::DeleteEntries { bundle, .. } => vec![bundle],
        EditOp::MoveEntries { from, to, .. } => vec![from, to],
        _ => Vec::new(),
    }
}

fn normalize_body(body: &str) -> String {
    body.replace("\r\n", "\n").replace('\r', "\n")
}

/// AA의 제목. 다듬은 뒤 비면 `None`(제목 없음), 제어 문자가 있으면 거절한다.
fn aa_title(title: Option<&str>) -> Result<Option<String>, AppError> {
    match title.map(str::trim) {
        None | Some("") => Ok(None),
        Some(t) => clean_name(t).map(Some),
    }
}

fn position(entries: &[Entry], id: &str) -> Option<usize> {
    entries.iter().position(|e| e.id() == id)
}

/// `after` 뒤의 자리(없으면 맨 끝).
fn slot_after(w: &Working, bundle: &str, after: &Option<String>) -> Result<usize, AppError> {
    let b = w
        .bundles
        .get(bundle)
        .ok_or_else(|| w.unknown_bundle(bundle))?;
    match after {
        None => Ok(b.entries.len()),
        Some(a) => position(&b.entries, a)
            .map(|i| i + 1)
            .ok_or_else(|| w.unknown_entry(bundle, a)),
    }
}

/// 동작을 적용한다. 새로 만든 ID가 있으면 돌려준다. 실패하면 `w`는 버려야 한다.
fn apply(op: EditOp, w: &mut Working) -> Result<Option<String>, AppError> {
    match op {
        EditOp::SetRepoTitle { title } => {
            let title = clean_name(&title)?;
            if w.manifest.title != title {
                w.manifest.title = title;
                w.manifest_dirty = true;
            }
        }
        EditOp::CreateFolder { parent, name } => {
            let name = clean_name(&name)?;
            w.check_folder(&parent)?;
            let id = w.fresh_id();
            w.folders.push(Folder {
                id: id.clone(),
                name,
                parent,
                extra: Extra::new(),
            });
            w.folders_dirty = true;
            return Ok(Some(id));
        }
        EditOp::RenameFolder { id, name } => {
            let name = clean_name(&name)?;
            let f = w.folder_mut(&id)?;
            if f.name != name {
                f.name = name;
                w.folders_dirty = true;
            }
        }
        EditOp::MoveFolder { id, parent } => {
            w.folder_mut(&id)?;
            w.check_folder(&parent)?;
            if let Some(p) = &parent
                && w.subtree(&id).contains(p)
            {
                return Err(AppError::FolderCycle);
            }
            let f = w.folder_mut(&id)?;
            if f.parent != parent {
                f.parent = parent;
                w.folders_dirty = true;
            }
        }
        EditOp::DeleteFolder { id } => {
            w.folder_mut(&id)?;
            let doomed = w.subtree(&id);
            for f in &doomed {
                for b in w.bundles_in_folder.get(f).cloned().unwrap_or_default() {
                    w.bundles.remove(&b);
                    w.bundles_dirty.remove(&b);
                    w.names.remove(&b);
                    w.bundles_removed.insert(b);
                }
            }
            w.folders.retain(|f| !doomed.contains(&f.id));
            w.folders_dirty = true;
        }
        EditOp::CreateBundle { parent, title } => {
            let title = clean_name(&title)?;
            w.check_folder(&parent)?;
            let id = w.fresh_id();
            w.names.insert(id.clone());
            w.bundles.insert(
                id.clone(),
                Bundle {
                    meta: BundleMeta {
                        format: FORMAT,
                        id: id.clone(),
                        title,
                        parent,
                        tags: Vec::new(),
                        source: None,
                        extra: Extra::new(),
                    },
                    entries: Vec::new(),
                },
            );
            w.bundles_dirty.insert(id.clone());
            return Ok(Some(id));
        }
        EditOp::RenameBundle { id, title } => {
            let title = clean_name(&title)?;
            let b = w.bundle_mut(&id)?;
            if b.meta.title == title {
                w.bundles_dirty.remove(&id);
            } else {
                b.meta.title = title;
            }
        }
        EditOp::MoveBundle { id, parent } => {
            w.check_folder(&parent)?;
            let b = w.bundle_mut(&id)?;
            if b.meta.parent == parent {
                w.bundles_dirty.remove(&id);
            } else {
                b.meta.parent = parent;
            }
        }
        EditOp::DeleteBundle { id } => {
            if w.bundles.remove(&id).is_none() {
                return Err(w.unknown_bundle(&id));
            }
            w.bundles_dirty.remove(&id);
            w.names.remove(&id);
            w.bundles_removed.insert(id);
        }
        EditOp::AddAa {
            bundle,
            after,
            title,
            body,
        } => {
            let title = aa_title(title.as_deref())?;
            let at = slot_after(w, &bundle, &after)?;
            let id = w.fresh_id();
            let aa = Aa {
                id: id.clone(),
                title,
                tags: Vec::new(),
                body: normalize_body(&body),
                extra: Extra::new(),
            };
            w.bundle_mut(&bundle)?.entries.insert(at, Entry::Aa(aa));
            return Ok(Some(id));
        }
        EditOp::AddSection {
            bundle,
            after,
            title,
        } => {
            let title = clean_name(&title)?;
            let at = slot_after(w, &bundle, &after)?;
            let id = w.fresh_id();
            let section = Section {
                id: id.clone(),
                title,
                extra: Extra::new(),
            };
            w.bundle_mut(&bundle)?
                .entries
                .insert(at, Entry::Section(section));
            return Ok(Some(id));
        }
        EditOp::SetEntryTitle { bundle, id, title } => {
            let err = w.unknown_entry(&bundle, &id);
            let b = w.bundle_mut(&bundle)?;
            let entry = b.entries.iter_mut().find(|e| e.id() == id).ok_or(err)?;
            let changed = match entry {
                Entry::Aa(a) => {
                    let new = aa_title(title.as_deref())?;
                    let changed = a.title != new;
                    a.title = new;
                    changed
                }
                Entry::Section(s) => {
                    let new = clean_name(title.as_deref().unwrap_or(""))?;
                    let changed = s.title != new;
                    s.title = new;
                    changed
                }
            };
            if !changed {
                w.bundles_dirty.remove(&bundle);
            }
        }
        EditOp::SetBody { bundle, id, body } => {
            let err = w.unknown_entry(&bundle, &id);
            let body = normalize_body(&body);
            let b = w.bundle_mut(&bundle)?;
            let changed = match b.entries.iter_mut().find(|e| e.id() == id) {
                Some(Entry::Aa(a)) => {
                    let changed = a.body != body;
                    a.body = body;
                    changed
                }
                _ => return Err(err),
            };
            if !changed {
                w.bundles_dirty.remove(&bundle);
            }
        }
        EditOp::DeleteEntries { bundle, ids } => {
            let b = w
                .bundles
                .get(&bundle)
                .ok_or_else(|| w.unknown_bundle(&bundle))?;
            if let Some(missing) = ids.iter().find(|i| position(&b.entries, i).is_none()) {
                return Err(w.unknown_entry(&bundle, missing));
            }
            if !ids.is_empty() {
                w.bundle_mut(&bundle)?
                    .entries
                    .retain(|e| !ids.iter().any(|i| i == e.id()));
            }
        }
        EditOp::MoveEntries {
            from,
            ids,
            to,
            before,
        } => return move_entries(w, &from, &ids, &to, before.as_deref()).map(|()| None),
    }
    Ok(None)
}

/// `ids`를 `from`에서 빼 `to`의 `before` 앞에 놓는다. 순서가 그대로면 아무것도 건드리지 않는다.
fn move_entries(
    w: &mut Working,
    from: &str,
    ids: &[String],
    to: &str,
    before: Option<&str>,
) -> Result<(), AppError> {
    let src = w.bundles.get(from).ok_or_else(|| w.unknown_bundle(from))?;
    let dst = w.bundles.get(to).ok_or_else(|| w.unknown_bundle(to))?;
    if let Some(missing) = ids.iter().find(|i| position(&src.entries, i).is_none()) {
        return Err(w.unknown_entry(from, missing));
    }
    if let Some(b) = before
        && position(&dst.entries, b).is_none()
    {
        return Err(w.unknown_entry(to, b));
    }
    if ids.is_empty() {
        return Ok(());
    }
    let moving = |e: &Entry| ids.iter().any(|i| i == e.id());
    // 옮길 항목은 지금의 순서대로, 놓을 자리는 옮기는 것을 뺀 목록에서 찾는다.
    let moved: Vec<Entry> = src.entries.iter().filter(|e| moving(e)).cloned().collect();
    let dst_old = &dst.entries;
    let mut dst_rest: Vec<Entry> = dst_old.iter().filter(|e| !moving(e)).cloned().collect();
    let slot = match before {
        None => dst_rest.len(),
        Some(b) => {
            // before가 옮기는 것이면 그 뒤에서 처음 남는 항목 앞이 자리다.
            let start = position(dst_old, b).unwrap_or(0);
            let next = dst_old[start..].iter().find(|e| !moving(e));
            match next {
                Some(e) => position(&dst_rest, e.id()).unwrap_or(dst_rest.len()),
                None => dst_rest.len(),
            }
        }
    };
    dst_rest.splice(slot..slot, moved);
    if from == to {
        if dst_rest == *dst_old {
            return Ok(());
        }
        w.bundle_mut(to)?.entries = dst_rest;
        return Ok(());
    }
    let src_rest: Vec<Entry> = src.entries.iter().filter(|e| !moving(e)).cloned().collect();
    w.bundle_mut(from)?.entries = src_rest;
    w.bundle_mut(to)?.entries = dst_rest;
    Ok(())
}

impl Library {
    /// 이 컴퓨터의 저장소를 고친다. 같은 저장소의 편집은 차례로 처리한다.
    /// 지금 브랜치를 고칠 수 없으면 `ReadOnly`, 형식이 앱보다 새로우면 `NeedsAppUpdate`.
    pub fn edit(&self, key: &str, op: EditOp) -> Result<EditOutcome, AppError> {
        self.editable_entry(key)?;
        let edit_lock = self.edit_lock(key);
        let _serial = lock(&edit_lock);
        // 기다리는 사이 지금 브랜치가 바뀌었을 수 있어 잠금을 잡은 뒤 다시 읽는다.
        let entry = self.entry(key)?;
        let store = Store::open(&self.entry_path(&entry)?)?;
        let branch = self.editable_work(&entry, &store)?;
        let main = branch.base()?;
        let work = branch
            .tip(&store)?
            .ok_or_else(|| internal("브랜치에 저장된 상태가 없습니다"))?;
        // DeleteFolder는 색인에서 폴더 안의 묶음을 찾으므로, 읽기 전에 색인을 맞춘다.
        // 형식이 새로운 저장소는 색인에 올리지 않고 거절한다.
        if store.read_manifest(work)?.format > FORMAT {
            return Err(AppError::NeedsAppUpdate);
        }
        self.ensure_synced(key, &store, &branch)?;
        let mut w = self.read_working(key, &store, work, &op)?;
        let created = apply(op, &mut w)?;
        let changes = file_changes(&w)?;
        if changes.is_empty() {
            return self.outcome(key, &store, &branch, None, false);
        }
        let commit = store.commit_changes(work, &[main], &changes, &local_signature(), "draft")?;
        let prev = store.tip(&branch.draft_ref)?;
        self.set_draft(key, &store, &branch, main, Some(commit), prev)?;
        self.push_history(key, &store, &branch, prev)?;
        self.outcome(key, &store, &branch, created, true)
    }

    pub(crate) fn outcome(
        &self,
        key: &str,
        store: &Store,
        branch: &Work,
        created: Option<String>,
        changed: bool,
    ) -> Result<EditOutcome, AppError> {
        let (can_undo, can_redo) = self.history_flags(key, branch);
        Ok(EditOutcome {
            created,
            changed,
            dirty: store.tip(&branch.draft_ref)?.is_some(),
            can_undo,
            can_redo,
        })
    }

    /// 동작에 필요한 파일만 읽는다.
    fn read_working(
        &self,
        key: &str,
        store: &Store,
        work: Oid,
        op: &EditOp,
    ) -> Result<Working, AppError> {
        let mut w = self.read_working_with(key, store, work, &needed_bundles(op))?;
        // 폴더를 지울 때 그 아래의 묶음을 알아야 한다. 묶음 파일을 다 읽는 대신 색인에 묻는다.
        if let EditOp::DeleteFolder { id } = op
            && w.folders.iter().any(|f| &f.id == id)
        {
            let index = self.index();
            for f in w.subtree(id) {
                let (_, bundles) = index.children(key, Some(&f))?;
                w.bundles_in_folder
                    .insert(f, bundles.into_iter().map(|b| b.id).collect());
            }
        }
        Ok(w)
    }

    /// 매니페스트, 폴더, 묶음 이름과 `needed` 묶음을 읽는다.
    pub(crate) fn read_working_with(
        &self,
        key: &str,
        store: &Store,
        work: Oid,
        needed: &[&str],
    ) -> Result<Working, AppError> {
        let manifest = store.read_manifest(work)?;
        if manifest.format > FORMAT {
            return Err(AppError::NeedsAppUpdate);
        }
        let blobs: BTreeMap<String, Oid> = store.bundle_blobs(work)?.into_iter().collect();
        let mut w = Working {
            key: key.to_string(),
            manifest,
            manifest_dirty: false,
            folders: store.read_folders(work)?,
            folders_dirty: false,
            names: blobs.keys().cloned().collect(),
            bundles: BTreeMap::new(),
            bundles_dirty: BTreeSet::new(),
            bundles_removed: BTreeSet::new(),
            bundles_in_folder: HashMap::new(),
        };
        for &id in needed {
            if w.bundles.contains_key(id) {
                continue;
            }
            let blob = blobs.get(id).ok_or_else(|| w.unknown_bundle(id))?;
            w.bundles
                .insert(id.to_string(), read_bundle_checked(store, *blob, id)?);
        }
        Ok(w)
    }
}

/// 묶음 파일 하나를 읽는다. 파일 이름과 ID가 다르면 `Damaged`, 형식이 앱보다 새로우면 `NeedsAppUpdate`.
pub(crate) fn read_bundle_checked(store: &Store, blob: Oid, id: &str) -> Result<Bundle, AppError> {
    let bundle = store.read_bundle_at(blob, &bundle_path(id))?;
    if bundle.meta.id != id {
        return Err(aa_git::GitError::BundleIdMismatch {
            file: bundle_path(id),
            id: bundle.meta.id,
        }
        .into());
    }
    if bundle.meta.format > FORMAT {
        return Err(AppError::NeedsAppUpdate);
    }
    Ok(bundle)
}

/// 건드린 파일만 변경으로 만든다.
pub(crate) fn file_changes(w: &Working) -> Result<Vec<FileChange>, AppError> {
    let mut out = Vec::new();
    if w.manifest_dirty {
        out.push(FileChange::Put {
            path: MANIFEST_PATH.into(),
            text: serialize_manifest(&w.manifest)?,
        });
    }
    if w.folders_dirty {
        out.push(FileChange::Put {
            path: FOLDERS_PATH.into(),
            text: serialize_folders(&w.folders)?,
        });
    }
    for id in &w.bundles_removed {
        out.push(FileChange::Remove {
            path: bundle_path(id),
        });
    }
    for id in &w.bundles_dirty {
        if let Some(b) = w.bundles.get(id) {
            out.push(FileChange::Put {
                path: bundle_path(id),
                text: serialize_bundle(b)?,
            });
        }
    }
    Ok(out)
}
