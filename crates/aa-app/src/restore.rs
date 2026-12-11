//! 이전 모습으로 되돌리기와 지운 것 되살리기.
//!
//! "그때"는 고른 저장 지점의 모습이고, `Saved`에서는 저장된 모습(`main`)이다. "지금"은 초안을 포함한
//! 지금 모습이다. 되돌리기는 편집과 같은 흐름으로 초안에 커밋 하나, 실행 취소 한 단계를 만든다(정한 것 23).
//! 모든 검사를 마친 뒤에만 `Working`을 고친다. 거절하면 아무것도 쓰지 않는다.
//! `Point`는 지금 브랜치의 모습 전체를 그 저장 지점의 모습으로 바꾼다(설계 7절). 이력은 건드리지 않는다.

use crate::draft::{Mark, set_or_delete};
use crate::edit::{EditOutcome, Working, file_changes, read_bundle_checked};
use crate::error::AppError;
use crate::library::{Library, Work, internal, lock};
use crate::local::local_signature;
use crate::pending::changed_bundles;
use crate::refs::brought_ref;
use aa_format::{Bundle, Entry, FORMAT, Folder};
use aa_git::{Oid, Store};
use serde::Deserialize;
use std::collections::{BTreeMap, HashSet};

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum RestoreOp {
    /// AA(또는 구획) 하나를 그 저장 지점의 모습으로. 지금 없으면 되살린다.
    /// `only_missing`이면 지금 있을 때 고치지 않고 `AlreadyExists`로 거절한다(되살리기 전용).
    Item {
        point: String,
        id: String,
        #[serde(default)]
        only_missing: bool,
    },
    /// 지금 없는 묶음을 그 저장 지점의 모습으로 되살린다.
    Bundle { point: String, id: String },
    /// 지금 없는 폴더를 그 저장 지점의 모습으로, 그 안의 지금 없는 폴더, 묶음, AA와 함께 되살린다.
    Folder { point: String, id: String },
    /// "저장 지점 이후 변경"의 한 줄을 저장된 모습으로.
    Saved { target: SavedTarget },
    /// 지금 브랜치 전체를 그 저장 지점의 모습으로. `None`은 바탕(마지막 저장 지점, 게시한 저장소는
    /// 게시된 모습)이다. 담지 않은 변경과 가져온 기본 브랜치가 함께 물러난다.
    Point { point: Option<String> },
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SavedTarget {
    Repo,
    Folder { id: String },
    Bundle { id: String },
    BundleOrder { id: String },
    Item { id: String },
}

impl Library {
    /// 이 컴퓨터의 저장소에서 되돌리거나 되살린다. 고칠 수 없으면 `ReadOnly`, 이력에 없는 저장 지점은 `UnknownPoint`.
    /// 바뀐 것이 없으면 커밋 없이 `changed: false`. `created`는 되살린 것의 ID다.
    pub fn restore(&self, key: &str, op: RestoreOp) -> Result<EditOutcome, AppError> {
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
        if store.read_manifest(work)?.format > FORMAT {
            return Err(AppError::NeedsAppUpdate);
        }
        // 빈 폴더인지 색인에 묻는다.
        self.ensure_synced(key, &store, &branch)?;
        let then = match &op {
            RestoreOp::Item { point, .. }
            | RestoreOp::Bundle { point, .. }
            | RestoreOp::Folder { point, .. }
            | RestoreOp::Point { point: Some(point) } => {
                self.locate(key, &store, Some(main), point)?
            }
            RestoreOp::Saved { .. } | RestoreOp::Point { point: None } => main,
        };
        if let RestoreOp::Point { .. } = op {
            return self.go_back(key, &store, &branch, work, then);
        }
        let w = self.read_working_with(key, &store, work, &[])?;
        let mut r = Restorer {
            lib: self,
            store: &store,
            then,
            work,
            blobs: store.bundle_blobs(work)?.into_iter().collect(),
            w,
        };
        let created = match op {
            RestoreOp::Item {
                id, only_missing, ..
            } => r.item(&id, false, only_missing)?,
            RestoreOp::Bundle { id, .. } => r.revive_bundle(&id)?,
            RestoreOp::Folder { id, .. } => r.revive_folder(&id)?,
            RestoreOp::Saved { target } => match target {
                SavedTarget::Repo => r.repo()?,
                SavedTarget::Folder { id } => r.folder(&id)?,
                SavedTarget::Bundle { id } => r.saved_bundle(&id)?,
                SavedTarget::BundleOrder { id } => r.order(&id)?,
                SavedTarget::Item { id } => r.item(&id, true, false)?,
            },
            RestoreOp::Point { .. } => unreachable!("위에서 처리했다"),
        };
        let changes = file_changes(&r.w)?;
        if changes.is_empty() {
            return self.outcome(key, &store, &branch, None, false);
        }
        let commit = store.commit_changes(work, &[main], &changes, &local_signature(), "draft")?;
        let prev = store.tip(&branch.draft_ref)?;
        // 트리가 main과 같아지면 set_draft가 초안을 지운다(dirty false).
        self.set_draft(key, &store, &branch, main, Some(commit), prev)?;
        self.push_history(key, &store, &branch, prev)?;
        self.outcome(key, &store, &branch, created, true)
    }

    /// 지금 브랜치(`branch`, 지금 모습 `work`)를 `then`의 트리 그대로인 초안으로 바꾸고 가져온 기본 브랜치를
    /// 지운다. 실행 취소 한 단계로 둘 다 돌아온다. 트리가 같고 가져온 것도 없으면 `changed: false`.
    fn go_back(
        &self,
        key: &str,
        store: &Store,
        branch: &Work,
        work: Oid,
        then: Oid,
    ) -> Result<EditOutcome, AppError> {
        if store.read_manifest(then)?.format > FORMAT {
            return Err(AppError::NeedsAppUpdate);
        }
        let main = branch.base()?;
        let brought_ref = brought_ref(&branch.branch);
        // 가져온 것을 지우기 전에 잡아 둔다(push_history는 부를 때의 값을 읽는다).
        let prev = Mark {
            draft: store.tip(&branch.draft_ref)?,
            brought: store.tip(&brought_ref)?,
        };
        let brought = crate::publish::second_parent(store, prev.brought, main)?;
        if brought.is_none() && store.tree_of(then)? == store.tree_of(work)? {
            return self.outcome(key, store, branch, None, false);
        }
        // 바뀐 것 없이 `then`에서 만든 커밋은 `then`의 트리 그대로다.
        let commit = store.commit_changes(then, &[main], &[], &local_signature(), "draft")?;
        store.delete_ref(&brought_ref)?;
        // 트리가 main과 같으면 set_draft가 초안을 지운다. 색인이 실패하면 set_draft가 초안을 되돌리고,
        // 가져온 기본 브랜치는 여기서 되돌린다.
        if let Err(e) = self.set_draft(key, store, branch, main, Some(commit), prev.draft) {
            return Err(match set_or_delete(store, &brought_ref, prev.brought) {
                Ok(()) => e,
                Err(r) => internal(format!("{e}; 가져온 기본 브랜치 되돌리기도 실패: {r}")),
            });
        }
        self.push_mark(key, branch, prev);
        self.outcome(key, store, branch, None, true)
    }
}

/// 항목의 그때 모습과 지금 자리.
struct Found {
    /// 그때 든 묶음(그때 모습)과 그 항목.
    then: Option<(Bundle, Entry)>,
    /// 지금 든 묶음의 ID.
    now: Option<String>,
}

struct Restorer<'a> {
    lib: &'a Library,
    store: &'a Store,
    then: Oid,
    work: Oid,
    /// 지금 모습의 묶음 ID → blob.
    blobs: BTreeMap<String, Oid>,
    w: Working,
}

fn position(entries: &[Entry], id: &str) -> Option<usize> {
    entries.iter().position(|e| e.id() == id)
}

/// 정한 것 20의 자리: 그때 순서에서 `id` 앞에 있던 것 가운데 지금도 `now`에 있는 가장 가까운 것 뒤,
/// 없으면 맨 앞.
fn slot(then_order: &[Entry], id: &str, now: &[Entry]) -> usize {
    let at = position(then_order, id).unwrap_or(0);
    then_order[..at]
        .iter()
        .rev()
        .find_map(|e| position(now, e.id()))
        .map_or(0, |i| i + 1)
}

impl Restorer<'_> {
    fn key(&self) -> &str {
        &self.w.key
    }

    fn unknown_entry(&self, id: &str) -> AppError {
        // 어느 묶음인지 모르므로 `bundle`은 빈 문자열(history_item과 같다).
        self.w.unknown_entry("", id)
    }

    /// 지금 모습의 묶음을 `w`에 읽어 둔다.
    fn load(&mut self, id: &str) -> Result<(), AppError> {
        if self.w.bundles.contains_key(id) {
            return Ok(());
        }
        let blob = *self
            .blobs
            .get(id)
            .ok_or_else(|| self.w.unknown_bundle(id))?;
        let bundle = read_bundle_checked(self.store, blob, id)?;
        self.w.bundles.insert(id.to_string(), bundle);
        Ok(())
    }

    fn entries(&self, id: &str) -> &[Entry] {
        self.w.bundles.get(id).map_or(&[], |b| b.entries.as_slice())
    }

    /// 읽어 둔 묶음의 항목을 바꾼다. 같으면 건드리지 않는다.
    fn set_entries(&mut self, id: &str, entries: Vec<Entry>) {
        if let Some(b) = self.w.bundles.get_mut(id)
            && b.entries != entries
        {
            b.entries = entries;
            self.w.bundles_dirty.insert(id.to_string());
        }
    }

    /// 그때 모습의 묶음 하나.
    fn bundle_then(&self, id: &str) -> Result<Option<Bundle>, AppError> {
        let blob = self
            .store
            .bundle_blobs(self.then)?
            .into_iter()
            .find(|(b, _)| b == id);
        blob.map(|(_, blob)| read_bundle_checked(self.store, blob, id))
            .transpose()
    }

    /// 그때와 지금 사이에 blob이 다른 묶음만 읽어 항목을 찾는다.
    ///
    /// 항목이 생기거나 지워지거나 바뀌거나 옮겨지면 그것이 든 묶음의 blob이 바뀐다. 그래서 그때나 지금 그
    /// 항목이 든 묶음이 바뀐 묶음에 없으면, 그 항목은 양쪽에서 같은 묶음에 같은 모습으로 있거나 어디에도
    /// 없다. 그때만 바뀌지 않은 묶음을 훑어 둘을 가린다.
    fn find(&self, id: &str) -> Result<Found, AppError> {
        let (old, new) = changed_bundles(self.store, Some(self.then), self.work)?;
        let hit = |bundles: &[Bundle]| {
            bundles
                .iter()
                .find_map(|b| position(&b.entries, id).map(|i| (b.clone(), b.entries[i].clone())))
        };
        let then = hit(&old);
        let now = hit(&new).map(|(b, _)| b.meta.id);
        if then.is_some() || now.is_some() {
            return Ok(Found { then, now });
        }
        let then_blobs: BTreeMap<String, Oid> =
            self.store.bundle_blobs(self.then)?.into_iter().collect();
        for (bid, blob) in &self.blobs {
            if then_blobs.get(bid) != Some(blob) {
                continue;
            }
            let b = read_bundle_checked(self.store, *blob, bid)?;
            if let Some(i) = position(&b.entries, id) {
                let e = b.entries[i].clone();
                return Ok(Found {
                    then: Some((b, e)),
                    now: Some(bid.clone()),
                });
            }
        }
        Ok(Found {
            then: None,
            now: None,
        })
    }

    /// 항목 하나를 그때 모습으로. `saved`면 `Saved { Item }`의 규칙(지금만 있으면 지우고, 다른 묶음에
    /// 있으면 그때 묶음으로 되옮긴다)을, 아니면 `Item`의 규칙(자리는 그대로)을 따른다.
    /// `only_missing`이면 지금 어디에든 있을 때 아무것도 고치지 않고 거절한다.
    fn item(
        &mut self,
        id: &str,
        saved: bool,
        only_missing: bool,
    ) -> Result<Option<String>, AppError> {
        let found = self.find(id)?;
        if only_missing && found.now.is_some() {
            return Err(AppError::AlreadyExists);
        }
        let Some((then_b, then_e)) = found.then else {
            return match found.now {
                Some(now) if saved => {
                    self.load(&now)?;
                    let rest = self
                        .entries(&now)
                        .iter()
                        .filter(|e| e.id() != id)
                        .cloned()
                        .collect();
                    self.set_entries(&now, rest);
                    Ok(None)
                }
                _ => Err(self.unknown_entry(id)),
            };
        };
        let home = then_b.meta.id.as_str();
        match found.now {
            // 자리는 그대로 두고 내용(제목, 태그, 본문, 모르는 키)만 그때 것으로(정한 것 19).
            Some(now) if !saved || now == home => {
                self.load(&now)?;
                let mut entries = self.entries(&now).to_vec();
                if let Some(i) = position(&entries, id) {
                    entries[i] = then_e;
                }
                self.set_entries(&now, entries);
                Ok(None)
            }
            // 저장된 묶음으로 되옮기고 내용도 저장된 것으로.
            Some(now) => {
                if !self.w.names.contains(home) {
                    return Err(self.w.unknown_bundle(home));
                }
                self.load(&now)?;
                self.load(home)?;
                let rest = self
                    .entries(&now)
                    .iter()
                    .filter(|e| e.id() != id)
                    .cloned()
                    .collect();
                self.set_entries(&now, rest);
                self.insert(&then_b, then_e);
                Ok(None)
            }
            // 지금 없으면 그때 묶음에 되살린다(정한 것 20).
            None => {
                if !self.w.names.contains(home) {
                    return Err(self.w.unknown_bundle(home));
                }
                self.load(home)?;
                self.insert(&then_b, then_e);
                Ok(Some(id.to_string()))
            }
        }
    }

    /// 읽어 둔 묶음 `then_b`(같은 ID의 지금 묶음)에 정한 것 20의 자리로 넣는다.
    fn insert(&mut self, then_b: &Bundle, entry: Entry) {
        let home = then_b.meta.id.as_str();
        let mut entries = self.entries(home).to_vec();
        let at = slot(&then_b.entries, entry.id(), &entries);
        entries.insert(at, entry);
        self.set_entries(home, entries);
    }

    /// 지금 없는 묶음을 그때 모습, 같은 ID로 되살린다(정한 것 21). 그때의 폴더가 지금 없으면 그 폴더와
    /// 없어진 위 폴더들을 이름만 되살린다. 그 폴더들의 다른 내용은 되살리지 않는다.
    fn revive_bundle(&mut self, id: &str) -> Result<Option<String>, AppError> {
        let b = self
            .bundle_then(id)?
            .ok_or_else(|| self.w.unknown_bundle(id))?;
        if self.w.names.contains(id) {
            return Err(AppError::AlreadyExists);
        }
        let alive = self.alive_entries()?;
        let then_folders = self.store.read_folders(self.then)?;
        self.revive_parents(b.meta.parent.as_deref(), &then_folders);
        self.put_bundle(b, &alive);
        Ok(Some(id.to_string()))
    }

    /// 지금 없는 폴더를 그때 모습, 같은 ID로 되살린다. 없어진 위 폴더들은 `revive_bundle`처럼, 그때 그 아래
    /// 있던 폴더와 묶음은 지금 없는 것만 되살린다. 지금 살아 있는 것은 옮기지 않는다.
    fn revive_folder(&mut self, id: &str) -> Result<Option<String>, AppError> {
        let then_folders = self.store.read_folders(self.then)?;
        let root = then_folders
            .iter()
            .find(|f| f.id == id)
            .ok_or_else(|| self.w.unknown_folder(id))?;
        if self.has_folder(id) {
            return Err(AppError::AlreadyExists);
        }
        let alive = self.alive_entries()?;
        let inside = subtree_of(&then_folders, id);
        // 고치기 전에 되살릴 묶음을 모두 읽어 둔다.
        let mut bundles = Vec::new();
        for (bid, blob) in self.store.bundle_blobs(self.then)? {
            if self.w.names.contains(&bid) {
                continue;
            }
            let b = read_bundle_checked(self.store, blob, &bid)?;
            if b.meta.parent.as_ref().is_some_and(|p| inside.contains(p)) {
                bundles.push(b);
            }
        }
        self.revive_parents(root.parent.as_deref(), &then_folders);
        // 그때의 순서로 넣는다. 부모는 되살린 폴더이거나 지금 살아 있는 폴더다.
        for f in &then_folders {
            if inside.contains(&f.id) && !self.has_folder(&f.id) {
                self.put_folder(f.clone(), &then_folders);
            }
        }
        for b in bundles {
            self.put_bundle(b, &alive);
        }
        Ok(Some(id.to_string()))
    }

    fn has_folder(&self, id: &str) -> bool {
        self.w.folders.iter().any(|f| f.id == id)
    }

    /// 그때 있던 항목 가운데 지금 다른 묶음에 살아 있는 것의 ID. 옮겨 간 묶음은 blob이 바뀌었으므로 바뀐
    /// 묶음만 보면 된다.
    fn alive_entries(&self) -> Result<HashSet<String>, AppError> {
        let (_, new) = changed_bundles(self.store, Some(self.then), self.work)?;
        Ok(new
            .iter()
            .flat_map(|nb| nb.entries.iter().map(|e| e.id().to_string()))
            .collect())
    }

    /// 그때 모습의 묶음을 지금에 넣는다. 지금 살아 있는 항목은 뺀다.
    fn put_bundle(&mut self, mut b: Bundle, alive: &HashSet<String>) {
        b.entries.retain(|e| !alive.contains(e.id()));
        if let Some(p) = &b.meta.parent
            && !self.has_folder(p)
        {
            b.meta.parent = None;
        }
        let id = b.meta.id.clone();
        self.w.names.insert(id.clone());
        self.w.bundles_dirty.insert(id.clone());
        self.w.bundles.insert(id, b);
    }

    /// 그때 모습의 폴더를 정한 것 20의 자리에 넣는다.
    fn put_folder(&mut self, f: Folder, then_folders: &[Folder]) {
        let at = slot_folder(then_folders, &f.id, &self.w.folders);
        self.w.folders.insert(at, f);
        self.w.folders_dirty = true;
    }

    /// 그때의 부모 `parent`에서 위로 올라가며, 지금 있는 폴더를 만날 때까지 지금 없는 폴더를 그때의 이름으로
    /// 되살린다. 사슬의 끝까지 없으면 사슬의 맨 위 폴더가 최상위에 온다.
    fn revive_parents(&mut self, parent: Option<&str>, then_folders: &[Folder]) {
        let mut chain: Vec<Folder> = Vec::new();
        let mut next = parent;
        while let Some(p) = next
            && !self.has_folder(p)
            && !chain.iter().any(|f| f.id == p)
            && let Some(f) = then_folders.iter().find(|f| f.id == p)
        {
            chain.push(f.clone());
            next = f.parent.as_deref();
        }
        if let Some(top) = chain.last_mut()
            && let Some(p) = &top.parent
            && !self.has_folder(p)
        {
            top.parent = None;
        }
        for f in chain.into_iter().rev() {
            self.put_folder(f, then_folders);
        }
    }

    fn repo(&mut self) -> Result<Option<String>, AppError> {
        let saved = self.store.read_manifest(self.then)?;
        if self.w.manifest != saved {
            self.w.manifest = saved;
            self.w.manifest_dirty = true;
        }
        Ok(None)
    }

    fn saved_bundle(&mut self, id: &str) -> Result<Option<String>, AppError> {
        let saved = self.bundle_then(id)?;
        let now = self.w.names.contains(id);
        match (saved, now) {
            (None, false) => Err(self.w.unknown_bundle(id)),
            (Some(_), false) => self.revive_bundle(id),
            (None, true) => {
                self.w.names.remove(id);
                self.w.bundles.remove(id);
                self.w.bundles_dirty.remove(id);
                self.w.bundles_removed.insert(id.to_string());
                Ok(None)
            }
            (Some(s), true) => {
                self.load(id)?;
                // 저장된 폴더가 지금 없으면 폴더는 그대로 둔다.
                let parent_ok = match &s.meta.parent {
                    None => true,
                    Some(p) => self.w.folders.iter().any(|f| &f.id == p),
                };
                if let Some(b) = self.w.bundles.get_mut(id) {
                    let mut meta = b.meta.clone();
                    meta.title = s.meta.title;
                    meta.tags = s.meta.tags;
                    meta.source = s.meta.source;
                    meta.extra = s.meta.extra;
                    if parent_ok {
                        meta.parent = s.meta.parent;
                    }
                    if meta != b.meta {
                        b.meta = meta;
                        self.w.bundles_dirty.insert(id.to_string());
                    }
                }
                Ok(None)
            }
        }
    }

    /// 양쪽에 다 있는 항목들을, 지금 그 항목들이 차지한 자리들 안에서 저장된 순서로 다시 놓는다.
    fn order(&mut self, id: &str) -> Result<Option<String>, AppError> {
        let saved = self
            .bundle_then(id)?
            .ok_or_else(|| self.w.unknown_bundle(id))?;
        self.load(id)?;
        let now = self.entries(id).to_vec();
        let common: Vec<&Entry> = saved
            .entries
            .iter()
            .filter(|e| position(&now, e.id()).is_some())
            .collect();
        let slots = now
            .iter()
            .enumerate()
            .filter(|(_, e)| position(&saved.entries, e.id()).is_some())
            .map(|(i, _)| i);
        let mut entries = now.clone();
        for (at, s) in slots.zip(common) {
            if let Some(i) = position(&now, s.id()) {
                entries[at] = now[i].clone();
            }
        }
        self.set_entries(id, entries);
        Ok(None)
    }

    fn folder(&mut self, id: &str) -> Result<Option<String>, AppError> {
        let saved_all = self.store.read_folders(self.then)?;
        let saved = saved_all.iter().find(|f| f.id == id).cloned();
        let now = self.w.folders.iter().position(|f| f.id == id);
        match (saved, now) {
            (None, None) => Err(self.w.unknown_folder(id)),
            (None, Some(i)) => {
                let has_folder = self
                    .w
                    .folders
                    .iter()
                    .any(|f| f.parent.as_deref() == Some(id));
                let (_, bundles) = self.lib.index().children(self.key(), Some(id))?;
                if has_folder || !bundles.is_empty() {
                    return Err(AppError::NotEmpty);
                }
                self.w.folders.remove(i);
                self.w.folders_dirty = true;
                Ok(None)
            }
            (Some(s), Some(i)) => {
                if let Some(p) = &s.parent
                    && (!self.w.folders.iter().any(|f| &f.id == p)
                        || self.w.subtree(id).contains(p))
                {
                    return Err(AppError::BadDestination);
                }
                let f = &mut self.w.folders[i];
                if f.name != s.name || f.parent != s.parent {
                    f.name = s.name;
                    f.parent = s.parent;
                    self.w.folders_dirty = true;
                }
                Ok(None)
            }
            (Some(mut s), None) => {
                if let Some(p) = &s.parent
                    && !self.w.folders.iter().any(|f| &f.id == p)
                {
                    s.parent = None;
                }
                // 파일 안의 순서도 저장된 것을 따른다. 다 되돌리면 저장된 파일과 같아진다.
                let at = slot_folder(&saved_all, id, &self.w.folders);
                self.w.folders.insert(at, s);
                self.w.folders_dirty = true;
                Ok(Some(id.to_string()))
            }
        }
    }
}

/// `folders`에서 `root` 아래의 모든 폴더 ID(자기 자신 포함).
fn subtree_of(folders: &[Folder], root: &str) -> HashSet<String> {
    let mut out = HashSet::from([root.to_string()]);
    let mut grew = true;
    while grew {
        grew = false;
        for f in folders {
            if let Some(p) = &f.parent
                && out.contains(p)
                && out.insert(f.id.clone())
            {
                grew = true;
            }
        }
    }
    out
}

/// 정한 것 20과 같은 규칙으로 폴더 목록에서 되살린 폴더의 자리.
fn slot_folder(saved: &[Folder], id: &str, now: &[Folder]) -> usize {
    let at = saved.iter().position(|f| f.id == id).unwrap_or(0);
    saved[..at]
        .iter()
        .rev()
        .find_map(|s| now.iter().position(|f| f.id == s.id))
        .map_or(0, |i| i + 1)
}
