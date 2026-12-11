//! 저장 지점 이후 바뀐 것의 목록.

use crate::error::AppError;
use crate::library::{Library, lock};
use crate::view::{ChangeView, PendingView, SummaryView};
use aa_format::{Bundle, Entry, Folder, Manifest, Snapshot, bundle_path};
use aa_git::{GitError, Oid, Store};
use aa_merge::Change;
use std::collections::{BTreeMap, BTreeSet, HashMap};

impl Library {
    /// 지금 브랜치의 바탕과 작업 커밋의 차이. 초안이 없으면 빈 값이다.
    pub fn pending(&self, key: &str) -> Result<PendingView, AppError> {
        self.entry(key)?;
        let edit_lock = self.edit_lock(key);
        let _serial = lock(&edit_lock);
        // 기다리는 사이 지금 브랜치가 바뀌었을 수 있어 잠금을 잡은 뒤 다시 읽는다.
        let entry = self.entry(key)?;
        let store = Store::open(&self.entry_path(&entry)?)?;
        let work = self.work(&entry, &store)?;
        let (views, bundles, summary) = match store.tip(&work.draft_ref)? {
            Some(draft) => {
                let (old, new) = partial_snapshots(&store, work.base, draft)?;
                let changes = aa_merge::diff(&old, &new);
                let summary = aa_merge::summarize(&changes);
                let (views, bundles) = describe(&changes, &old, &new);
                (views, bundles, summary)
            }
            None => (Vec::new(), Vec::new(), Default::default()),
        };
        Ok(self.pending_view(key, &work, views, bundles, summary))
    }

    fn pending_view(
        &self,
        key: &str,
        work: &crate::library::Work,
        changes: Vec<ChangeView>,
        bundles: Vec<String>,
        summary: aa_merge::Summary,
    ) -> PendingView {
        let (can_undo, can_redo) = self.history_flags(key, work);
        PendingView {
            summary: SummaryView::from(summary),
            changes,
            bundles,
            can_undo,
            can_redo,
        }
    }
}

/// 바탕(`base`)에서 초안(`draft`)까지 게시하지 않은 변경의 건수. `pending`의 변경 목록과 같은 수다.
pub(crate) fn pending_count(
    store: &Store,
    base: Option<Oid>,
    draft: Oid,
) -> Result<usize, AppError> {
    let (old, new) = partial_snapshots(store, base, draft)?;
    Ok(aa_merge::diff(&old, &new).len())
}

/// 두 커밋에서 blob ID가 다른 묶음만 읽는다. `old`가 없으면 빈 저장소와 비교한다(새 쪽의 묶음을 모두 읽는다).
/// 묶음 ID순이다.
pub(crate) fn changed_bundles(
    store: &Store,
    old: Option<Oid>,
    new: Oid,
) -> Result<(Vec<Bundle>, Vec<Bundle>), AppError> {
    let old_blobs: BTreeMap<String, Oid> = match old {
        Some(c) => store.bundle_blobs(c)?.into_iter().collect(),
        None => BTreeMap::new(),
    };
    let new_blobs: BTreeMap<String, Oid> = store.bundle_blobs(new)?.into_iter().collect();
    let ids: BTreeSet<&String> = old_blobs.keys().chain(new_blobs.keys()).collect();
    let (mut old_bundles, mut new_bundles) = (Vec::new(), Vec::new());
    for id in ids {
        let (o, n) = (old_blobs.get(id), new_blobs.get(id));
        if o == n {
            continue;
        }
        if let Some(blob) = o {
            old_bundles.push(store.read_bundle_at(*blob, &bundle_path(id))?);
        }
        if let Some(blob) = n {
            new_bundles.push(store.read_bundle_at(*blob, &bundle_path(id))?);
        }
    }
    Ok((old_bundles, new_bundles))
}

/// 매니페스트가 없는 커밋(AA 저장소가 되기 전의 커밋)은 `None`.
fn manifest_at(store: &Store, commit: Oid) -> Result<Option<Manifest>, AppError> {
    match store.read_manifest(commit) {
        Ok(m) => Ok(Some(m)),
        Err(GitError::NotAaRepo) => Ok(None),
        Err(e) => Err(e.into()),
    }
}

/// blob ID가 다른 파일만 읽어 두 쪽의 부분 스냅샷을 만든다. 바뀌지 않은 묶음은 양쪽에서 뺀다.
///
/// `old`가 없으면 빈 저장소와 비교한다: 폴더와 묶음은 없고, 매니페스트는 새 쪽의 것과 같다고 본다.
/// 저장소를 만든 것은 서고 정보를 고친 것이 아니므로 `ManifestModified`가 나오지 않게 한다.
/// 한쪽에만 매니페스트가 없으면 다른 쪽의 것을 쓴다(둘 다 없으면 빈 제목).
pub(crate) fn partial_snapshots(
    store: &Store,
    old: Option<Oid>,
    new: Oid,
) -> Result<(Snapshot, Snapshot), AppError> {
    let (old_bundles, new_bundles) = changed_bundles(store, old, new)?;
    let new_manifest = manifest_at(store, new)?;
    let old_manifest = match old {
        Some(c) => manifest_at(store, c)?,
        None => None,
    };
    let new_manifest = new_manifest
        .or_else(|| old_manifest.clone())
        .unwrap_or_else(|| Manifest::new(""));
    let old_manifest = old_manifest.unwrap_or_else(|| new_manifest.clone());
    let (old_folders, new_folders) = match old {
        None => (Vec::new(), store.read_folders(new)?),
        Some(c) if store.folders_blob(c)? == store.folders_blob(new)? => {
            let f = store.read_folders(new)?;
            (f.clone(), f)
        }
        Some(c) => (store.read_folders(c)?, store.read_folders(new)?),
    };
    Ok((
        Snapshot {
            manifest: old_manifest,
            folders: old_folders,
            bundles: old_bundles,
        },
        Snapshot {
            manifest: new_manifest,
            folders: new_folders,
            bundles: new_bundles,
        },
    ))
}

/// 한쪽 스냅샷에서 이름을 찾는 표.
struct Side<'a> {
    bundles: HashMap<&'a str, &'a Bundle>,
    folders: HashMap<&'a str, &'a Folder>,
}

impl<'a> Side<'a> {
    fn new(s: &'a Snapshot) -> Self {
        Side {
            bundles: s.bundles.iter().map(|b| (b.meta.id.as_str(), b)).collect(),
            folders: s.folders.iter().map(|f| (f.id.as_str(), f)).collect(),
        }
    }

    fn bundle_title(&self, id: &str) -> Option<String> {
        self.bundles.get(id).map(|b| b.meta.title.clone())
    }

    fn folder_name(&self, id: &str) -> Option<String> {
        self.folders.get(id).map(|f| f.name.clone())
    }

    fn label(&self, bundle: &str, id: &str) -> Option<String> {
        let entry = self
            .bundles
            .get(bundle)?
            .entries
            .iter()
            .find(|e| e.id() == id)?;
        Some(entry_label(entry))
    }
}

/// 제목, 없으면 본문의 비어 있지 않은 첫 줄(앞뒤 공백은 뗀다).
pub(crate) fn entry_label(entry: &Entry) -> String {
    match entry {
        Entry::Section(s) => s.title.clone(),
        Entry::Aa(a) => match a.title.as_deref() {
            Some(t) if !t.is_empty() => t.to_string(),
            _ => a
                .body
                .lines()
                .map(str::trim)
                .find(|l| !l.is_empty())
                .unwrap_or("")
                .to_string(),
        },
    }
}

pub(crate) fn describe(
    changes: &[Change],
    old: &Snapshot,
    new: &Snapshot,
) -> (Vec<ChangeView>, Vec<String>) {
    let (o, n) = (Side::new(old), Side::new(new));
    let folder_old_first = |id: &str| {
        o.folder_name(id)
            .or_else(|| n.folder_name(id))
            .unwrap_or_default()
    };
    let folder_new_first = |id: &str| {
        n.folder_name(id)
            .or_else(|| o.folder_name(id))
            .unwrap_or_default()
    };
    let bundle_old_first = |id: &str| {
        o.bundle_title(id)
            .or_else(|| n.bundle_title(id))
            .unwrap_or_default()
    };
    let bundle_new_first = |id: &str| {
        n.bundle_title(id)
            .or_else(|| o.bundle_title(id))
            .unwrap_or_default()
    };
    let label_new = |b: &str, id: &str| {
        n.label(b, id)
            .or_else(|| o.label(b, id))
            .unwrap_or_default()
    };
    let mut touched: BTreeSet<String> = BTreeSet::new();
    let mut out = Vec::new();
    for c in changes {
        out.push(match c {
            Change::ManifestModified { .. } => ChangeView::RepoModified,
            Change::FolderAdded { id } => ChangeView::FolderAdded {
                name: folder_new_first(id),
                id: id.clone(),
            },
            Change::FolderRemoved { id } => ChangeView::FolderRemoved {
                name: folder_old_first(id),
                id: id.clone(),
            },
            Change::FolderModified { id, .. } => ChangeView::FolderModified {
                name: folder_new_first(id),
                id: id.clone(),
            },
            Change::BundleAdded { id } => {
                touched.insert(id.clone());
                ChangeView::BundleAdded {
                    title: bundle_new_first(id),
                    id: id.clone(),
                }
            }
            Change::BundleRemoved { id } => ChangeView::BundleRemoved {
                title: bundle_old_first(id),
                id: id.clone(),
            },
            Change::BundleModified { id, .. } => {
                touched.insert(id.clone());
                ChangeView::BundleModified {
                    title: bundle_new_first(id),
                    id: id.clone(),
                }
            }
            Change::BundleReordered { id } => {
                touched.insert(id.clone());
                ChangeView::BundleReordered {
                    title: bundle_new_first(id),
                    id: id.clone(),
                }
            }
            Change::ItemAdded {
                bundle,
                id,
                is_section,
            } => {
                touched.insert(bundle.clone());
                ChangeView::ItemAdded {
                    label: label_new(bundle, id),
                    bundle_id: bundle.clone(),
                    id: id.clone(),
                    section: *is_section,
                }
            }
            Change::ItemRemoved {
                bundle,
                id,
                is_section,
            } => {
                touched.insert(bundle.clone());
                ChangeView::ItemRemoved {
                    label: o
                        .label(bundle, id)
                        .or_else(|| n.label(bundle, id))
                        .unwrap_or_default(),
                    bundle_id: bundle.clone(),
                    id: id.clone(),
                    section: *is_section,
                }
            }
            Change::ItemModified {
                bundle,
                id,
                is_section,
                ..
            } => {
                touched.insert(bundle.clone());
                ChangeView::ItemModified {
                    label: label_new(bundle, id),
                    bundle_id: bundle.clone(),
                    id: id.clone(),
                    section: *is_section,
                }
            }
            Change::ItemMoved {
                id,
                from,
                to,
                is_section,
            } => {
                touched.insert(from.clone());
                touched.insert(to.clone());
                ChangeView::ItemMoved {
                    label: n
                        .label(to, id)
                        .or_else(|| o.label(from, id))
                        .unwrap_or_default(),
                    bundle_id: to.clone(),
                    id: id.clone(),
                    section: *is_section,
                }
            }
        });
    }
    // 지워진 묶음은 뺀다.
    let bundles = touched
        .into_iter()
        .filter(|id| n.bundles.contains_key(id.as_str()))
        .collect();
    (out, bundles)
}
