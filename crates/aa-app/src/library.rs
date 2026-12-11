//! 데이터 폴더를 가진 서고. 등록, 해제와 브랜치를 어디서 읽는지를 맡는다.
//!
//! 서고 하나가 서랍 하나다(`profile::profile_dir`). 폴더 모양: `library.json`, `index.sqlite`, `proposals.json`,
//! `inbox.json`, `view.json`, `repos/<owner>/<name>.git`(둘 다 키의 소문자 표기).

use crate::account::Me;
use crate::address::{RepoAddr, parse_address};
use crate::error::AppError;
use crate::refs::{LOCAL_DEFAULT, ORIGIN, draft_ref, head_ref, remote_ref};
use crate::registry::{Registry, RepoEntry};
use crate::settings::{load_settings, save_settings};
use crate::view::{
    BundleInfo, BundleView, Children, EntryView, FolderInfo, HitKind, ItemInfo, RepoInfo, SearchHit,
};
use aa_git::{Oid, RemoteHeads, Store};
use aa_index::Index;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

/// 저장소 주소에서 받아 올 곳의 주소를 만드는 함수.
pub type RemoteResolver = Box<dyn Fn(&RepoAddr) -> String + Send + Sync>;

pub struct Library {
    pub(crate) data_dir: PathBuf,
    pub(crate) registry: Mutex<Registry>,
    index: Mutex<Index>,
    /// 등록이나 새로고침, 해제가 돌고 있는 키.
    busy: Mutex<HashSet<String>>,
    /// 화면 상태 파일을 쓰는 동안 잡는다(임시 파일이 겹치지 않게).
    view_lock: Mutex<()>,
    /// 저장소마다 하나. 같은 저장소의 편집을 차례로 처리한다.
    edit_locks: Mutex<HashMap<String, Arc<Mutex<()>>>>,
    /// 저장소와 브랜치마다 실행 취소와 다시 실행 목록(메모리에만 둔다). 키는 `history_key`.
    pub(crate) history: Mutex<HashMap<String, crate::draft::History>>,
    pub(crate) remote: RemoteResolver,
    /// 로그인한 계정. 주인이 나인 저장소를 알아보는 데 쓴다.
    me: Mutex<Option<Me>>,
    /// 보낸 제안의 기록(`proposals.json`).
    pub(crate) outbox: Mutex<crate::outbox::Outbox>,
    /// 받은 제안의 마지막 목록(`inbox.json`).
    pub(crate) received: Mutex<crate::inbox::Inbox>,
}

/// 브랜치 하나를 어디서 읽고 고칠 수 있는지(`Library::work_of`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Work {
    pub branch: String,
    /// 바탕을 읽는 ref(`refs/heads/<b>`나 `refs/remotes/origin/<b>`).
    pub base_ref: String,
    /// 빈 저장소면 `None`.
    pub base: Option<Oid>,
    pub draft_ref: String,
    pub editable: bool,
}

impl Work {
    /// 초안이 있으면 초안, 없으면 바탕.
    pub(crate) fn tip(&self, store: &Store) -> Result<Option<Oid>, AppError> {
        match store.tip(&self.draft_ref)? {
            Some(draft) => Ok(Some(draft)),
            None => Ok(self.base),
        }
    }

    /// 고칠 바탕. 빈 저장소면 `Internal`(고칠 수 있는 브랜치에는 바탕이 있다).
    pub(crate) fn base(&self) -> Result<Oid, AppError> {
        self.base
            .ok_or_else(|| internal("브랜치에 저장된 상태가 없습니다"))
    }
}

/// 실행 취소 목록의 키: `"<저장소 키>\n<브랜치>"`.
pub(crate) fn history_key(key: &str, branch: &str) -> String {
    format!("{key}\n{branch}")
}

/// 원격이 알려 준 기본 브랜치. 모르면 `main`이 있으면 그것, 없으면 첫 브랜치, 브랜치가 없으면 `main`.
pub(crate) fn default_branch_of(heads: &RemoteHeads) -> String {
    if let Some(b) = &heads.default_branch {
        return b.clone();
    }
    if heads.branches.iter().any(|(b, _)| b == LOCAL_DEFAULT) {
        return LOCAL_DEFAULT.to_string();
    }
    heads
        .branches
        .first()
        .map(|(b, _)| b.clone())
        .unwrap_or_else(|| LOCAL_DEFAULT.to_string())
}

/// 범위를 벗어나면 키를 작업 중 목록에서 뺀다.
pub(crate) struct BusyGuard<'a> {
    set: &'a Mutex<HashSet<String>>,
    key: String,
}

impl Drop for BusyGuard<'_> {
    fn drop(&mut self) {
        lock(self.set).remove(&self.key);
    }
}

pub(crate) fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

pub(crate) fn internal(e: impl std::fmt::Display) -> AppError {
    AppError::Internal {
        detail: e.to_string(),
    }
}

pub(crate) fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// 커밋의 매니페스트 형식. 이 앱이 아는 것보다 높으면 `Newer`.
pub(crate) enum ManifestFormat {
    Known(u32),
    Newer(u32),
}

pub(crate) fn manifest_format(store: &Store, commit: Oid) -> Result<ManifestFormat, AppError> {
    let format = store.read_manifest(commit)?.format;
    Ok(if format > aa_format::FORMAT {
        ManifestFormat::Newer(format)
    } else {
        ManifestFormat::Known(format)
    })
}

fn remove_file_if_exists(path: &Path) -> std::io::Result<()> {
    match std::fs::remove_file(path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

/// 색인을 연다. 열 수 없으면(데이터베이스가 아니거나 깨졌으면) 파일을 지우고 새로 만든다.
/// 색인은 캐시라 열 때의 재색인이 다시 채운다.
fn open_index(path: &Path) -> Result<Index, AppError> {
    match Index::open(path) {
        Ok(index) => Ok(index),
        Err(_) => {
            for suffix in ["", "-wal", "-shm"] {
                let mut p = path.as_os_str().to_owned();
                p.push(suffix);
                remove_file_if_exists(Path::new(&p)).map_err(internal)?;
            }
            Ok(Index::open(path)?)
        }
    }
}

pub(crate) fn remove_dir_if_exists(path: &Path) -> std::io::Result<()> {
    match std::fs::remove_dir_all(path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

impl Library {
    /// 원격 주소는 `RepoAddr::url`이다.
    ///
    /// `data_dir`는 서랍의 폴더(`profile_dir`)여야 한다. 데이터 폴더 뿌리에서 열면 옛 `library.json`을
    /// 옮겨 버린다.
    pub fn open(data_dir: &Path, me: Option<Me>) -> Result<Library, AppError> {
        Self::open_with(data_dir, me, Box::new(|a| a.url()))
    }

    pub fn open_with(
        data_dir: &Path,
        me: Option<Me>,
        remote: RemoteResolver,
    ) -> Result<Library, AppError> {
        // 사용자의 git 설정을 읽지 않게 한다(여러 번 불러도 된다).
        aa_git::isolate_from_user_config()?;
        std::fs::create_dir_all(data_dir.join("repos")).map_err(internal)?;
        let registry = Registry::load(&data_dir.join("library.json"))?;
        let index = open_index(&data_dir.join("index.sqlite"))?;
        let outbox = crate::outbox::Outbox::load(&data_dir.join("proposals.json"))?;
        let received = crate::inbox::Inbox::load(&data_dir.join("inbox.json"))?;
        let lib = Library {
            data_dir: data_dir.to_path_buf(),
            registry: Mutex::new(registry),
            index: Mutex::new(index),
            busy: Mutex::new(HashSet::new()),
            view_lock: Mutex::new(()),
            edit_locks: Mutex::new(HashMap::new()),
            history: Mutex::new(HashMap::new()),
            remote,
            me: Mutex::new(me),
            outbox: Mutex::new(outbox),
            received: Mutex::new(received),
        };
        lib.remove_stale_tmp();
        lib.reindex_on_open();
        Ok(lib)
    }

    pub fn me(&self) -> Option<Me> {
        lock(&self.me).clone()
    }

    /// 로그인 이름이 바뀐 때 부른다.
    pub fn set_me(&self, me: Option<Me>) {
        *lock(&self.me) = me;
    }

    /// 연동돼 있고 주인이 로그인한 계정인가(대소문자 무시).
    pub(crate) fn owned(&self, entry: &RepoEntry) -> bool {
        entry.linked() && self.owns(&entry.owner)
    }

    /// 주인 이름이 로그인한 계정인가(대소문자 무시).
    pub(crate) fn owns(&self, owner: &str) -> bool {
        lock(&self.me)
            .as_ref()
            .is_some_and(|me| me.login.eq_ignore_ascii_case(owner))
    }

    /// 지금 보는 브랜치.
    pub(crate) fn work(&self, entry: &RepoEntry, store: &Store) -> Result<Work, AppError> {
        self.work_of(entry, store, &entry.current)
    }

    /// 브랜치의 바탕과 고칠 수 있는지.
    ///
    /// 1. `refs/heads/<b>`가 있으면 그것이 바탕이고 고칠 수 있다. 단 형식이 이 앱보다 새것이거나, 원격의
    ///    같은 브랜치(`remote_of`)와 공통 조상이 없거나(통째로 바뀜), 연동된 저장소의 기본 브랜치인데
    ///    주인이 내가 아니면 읽기만 한다.
    /// 2. 없고 `refs/remotes/origin/<b>`가 있으면 그것이 바탕이고 읽기만 한다.
    /// 3. 둘 다 없으면 `UnknownBranch`. 다만 기본 브랜치는 빈 저장소로 본다(바탕 없음, 읽기만).
    pub(crate) fn work_of(
        &self,
        entry: &RepoEntry,
        store: &Store,
        branch: &str,
    ) -> Result<Work, AppError> {
        let head = head_ref(branch);
        let origin = remote_ref(ORIGIN, branch);
        let work = |base_ref: String, base: Option<Oid>, editable: bool| Work {
            branch: branch.to_string(),
            base_ref,
            base,
            draft_ref: draft_ref(branch),
            editable,
        };
        let is_default = branch == entry.default_branch;
        if let Some(base) = store.tip(&head)? {
            let someone_elses_default = entry.linked() && is_default && !self.owned(entry);
            let read_only = someone_elses_default
                || newer_format(store, base)
                || replaced(store, base, self.remote_of(entry, branch).as_deref())?;
            return Ok(work(head, Some(base), !read_only));
        }
        if let Some(base) = store.tip(&origin)? {
            return Ok(work(origin, Some(base), false));
        }
        if is_default {
            let base_ref = if entry.linked() && !self.owned(entry) {
                origin
            } else {
                head
            };
            return Ok(work(base_ref, None, false));
        }
        Err(AppError::UnknownBranch {
            key: entry.key.clone(),
            branch: branch.to_string(),
        })
    }

    /// 주소의 원격 위치. 셸이 사본이 준비됐는지 볼 때 쓴다.
    pub fn remote_url_of(&self, addr: &RepoAddr) -> String {
        (self.remote)(addr)
    }

    pub fn entries(&self) -> Vec<RepoEntry> {
        lock(&self.registry).entries().to_vec()
    }

    /// 시험이 색인을 들여다보는 길.
    #[doc(hidden)]
    pub fn with_index<R>(&self, f: impl FnOnce(&Index) -> R) -> R {
        f(&self.index())
    }

    pub(crate) fn index(&self) -> MutexGuard<'_, Index> {
        lock(&self.index)
    }

    pub(crate) fn entry(&self, key: &str) -> Result<RepoEntry, AppError> {
        lock(&self.registry)
            .get(key)
            .cloned()
            .ok_or_else(|| AppError::UnknownRepo { key: key.into() })
    }

    /// 등록한 순서.
    pub fn repos(&self) -> Result<Vec<RepoInfo>, AppError> {
        let titles: HashMap<String, String> = self
            .index()
            .repos()?
            .into_iter()
            .map(|r| (r.key, r.title))
            .collect();
        Ok(self
            .entries()
            .into_iter()
            .map(|e| {
                let title = titles.get(&e.key).cloned();
                let empty = title.is_none() && e.format.is_none();
                let title = title.unwrap_or_else(|| e.name.clone());
                self.repo_info(e, title, empty)
            })
            .collect())
    }

    /// 화면에 줄 저장소 정보. 지금 브랜치를 읽지 못하면 고칠 수 없고 바뀐 것이 없는 것으로 낸다.
    pub(crate) fn repo_info(&self, e: RepoEntry, title: String, empty: bool) -> RepoInfo {
        let (editable, dirty, pending) = self.branch_state(&e).unwrap_or((false, false, 0));
        let owned = self.owned(&e);
        RepoInfo {
            title,
            empty,
            needs_app_update: e.format.is_some_and(|f| f > aa_format::FORMAT),
            linked: e.linked(),
            owned,
            can_push: owned || e.can_push == Some(true),
            branch: e.current.clone(),
            default_branch: e.default_branch,
            editable,
            dirty,
            pending,
            inbox: self.inbox_count(&e.key),
            refreshed_at: e.refreshed_at,
            last_error: e.last_error,
            key: e.key,
            owner: e.owner,
            name: e.name,
        }
    }

    /// 지금 브랜치의 (고칠 수 있는가, 초안이 있는가, 게시하지 않은 변경의 건수).
    fn branch_state(&self, e: &RepoEntry) -> Option<(bool, bool, usize)> {
        let store = Store::open(&self.entry_path(e).ok()?).ok()?;
        let work = self.work(e, &store).ok()?;
        let draft = store.tip(&work.draft_ref).ok()?;
        let pending = match draft {
            Some(d) => crate::pending::pending_count(&store, work.base, d).unwrap_or(0),
            None => 0,
        };
        Some((work.editable, draft.is_some(), pending))
    }

    pub fn children(&self, key: &str, parent: Option<&str>) -> Result<Children, AppError> {
        self.entry(key)?;
        let (folders, bundles) = self.index().children(key, parent)?;
        Ok(Children {
            folders: folders.into_iter().map(Into::into).collect(),
            bundles: bundles.into_iter().map(Into::into).collect(),
        })
    }

    pub fn items(&self, key: &str, bundle: &str) -> Result<Vec<ItemInfo>, AppError> {
        self.entry(key)?;
        Ok(self
            .index()
            .items(key, bundle)?
            .into_iter()
            .map(Into::into)
            .collect())
    }

    /// 본문은 색인이 가리키는 묶음 파일을 Git에서 읽는다.
    pub fn bundle(&self, key: &str, bundle: &str) -> Result<BundleView, AppError> {
        let entry = self.entry(key)?;
        // 색인의 잠금은 행을 읽는 동안만 잡고, Git에서 읽기 전에 놓는다.
        let (row, folders) = {
            let index = self.index();
            let row = index
                .bundle(key, bundle)?
                .ok_or_else(|| AppError::UnknownBundle {
                    key: key.into(),
                    bundle: bundle.into(),
                })?;
            let folders = match &row.parent_id {
                Some(parent) => index.folder_path(key, parent)?,
                None => Vec::new(),
            };
            (row, folders)
        };
        let store = Store::open(&self.entry_path(&entry)?)?;
        let blob = Oid::from_str(&row.blob_oid).map_err(internal)?;
        let parsed = store.read_bundle_at(blob, &aa_format::bundle_path(bundle))?;
        let entries = parsed.entries.into_iter().map(EntryView::from).collect();
        Ok(BundleView {
            info: BundleInfo::from(row),
            folders: folders.into_iter().map(FolderInfo::from).collect(),
            entries,
        })
    }

    /// 최상위부터 그 폴더까지. 모르는 폴더면 빈 목록.
    pub fn folder(&self, key: &str, folder: &str) -> Result<Vec<FolderInfo>, AppError> {
        self.entry(key)?;
        Ok(self
            .index()
            .folder_path(key, folder)?
            .into_iter()
            .map(Into::into)
            .collect())
    }

    /// 빈 검색어는 빈 목록. 이미 등록에서 빠진 저장소의 결과는 버린다.
    pub fn search(&self, query: &str, limit: usize) -> Result<Vec<SearchHit>, AppError> {
        if query.trim().is_empty() {
            return Ok(Vec::new());
        }
        let registered: HashSet<String> = self.entries().into_iter().map(|e| e.key).collect();
        let index = self.index();
        let titles: HashMap<String, String> = index
            .repos()?
            .into_iter()
            .map(|r| (r.key, r.title))
            .collect();
        // 등록에서 빠진 저장소의 결과를 버린 뒤에도 `limit`개를 채울 수 있게, 모자라면 더 많이 묻는다.
        let mut ask = limit;
        let hits = loop {
            let raw = index.search(query, ask)?;
            let exhausted = raw.len() < ask;
            let kept: Vec<_> = raw
                .into_iter()
                .filter(|h| registered.contains(&h.repo_key))
                .collect();
            if exhausted || kept.len() >= limit {
                break kept.into_iter().take(limit).collect::<Vec<_>>();
            }
            ask = ask.saturating_mul(2).max(limit + 1);
        };
        let mut out = Vec::new();
        for hit in hits {
            let key = hit.repo_key.as_str();
            let mut bundle_title = None;
            let mut folders = Vec::new();
            match hit.kind {
                aa_index::HitKind::Folder => {
                    folders = index.folder_path(key, &hit.id)?;
                    folders.pop();
                }
                aa_index::HitKind::Bundle | aa_index::HitKind::Aa => {
                    let bundle_id = match hit.kind {
                        aa_index::HitKind::Aa => hit.bundle_id.as_deref(),
                        _ => Some(hit.id.as_str()),
                    };
                    if let Some(row) = bundle_id
                        .map(|b| index.bundle(key, b))
                        .transpose()?
                        .flatten()
                    {
                        if hit.kind == aa_index::HitKind::Aa {
                            bundle_title = Some(row.title.clone());
                        }
                        if let Some(parent) = &row.parent_id {
                            folders = index.folder_path(key, parent)?;
                        }
                    }
                }
            }
            out.push(SearchHit {
                repo_title: titles.get(key).cloned().unwrap_or_default(),
                repo_key: hit.repo_key,
                kind: match hit.kind {
                    aa_index::HitKind::Folder => HitKind::Folder,
                    aa_index::HitKind::Bundle => HitKind::Bundle,
                    aa_index::HitKind::Aa => HitKind::Aa,
                },
                id: hit.id,
                bundle_id: hit.bundle_id,
                bundle_title,
                title: hit.title,
                tags: hit.tags,
                folders: folders.into_iter().map(Into::into).collect(),
            });
        }
        Ok(out)
    }

    /// 이 서랍의 화면 상태(`view.json`). 파일이 없으면 `{}`.
    pub fn view_state(&self) -> Result<serde_json::Value, AppError> {
        let _guard = lock(&self.view_lock);
        load_settings(&self.data_dir.join("view.json"))
    }

    /// 객체가 아니면 `Internal`.
    pub fn set_view_state(&self, value: &serde_json::Value) -> Result<(), AppError> {
        let _guard = lock(&self.view_lock);
        save_settings(&self.data_dir.join("view.json"), value)
    }

    /// 주소를 등록한다. 원격을 origin으로 받고 `default_branch`와 `current`를 원격의 기본 브랜치로 둔다.
    /// 주인이 나이고 기본 브랜치가 있으면 `refs/heads/<기본>`을 원격의 끝에 만든다.
    pub fn subscribe(&self, input: &str) -> Result<RepoEntry, AppError> {
        let addr = parse_address(input)?;
        let key = addr.key();
        let _guard = self.begin(&key)?;
        if lock(&self.registry).get(&key).is_some() {
            return Err(AppError::AlreadyAdded { key });
        }
        let path = self.repo_path(&addr);
        // 등록되지 않은 채 남은 폴더와 색인 행은 지난 실패나 옮겨 둔 목록의 찌꺼기다.
        remove_dir_if_exists(&path).map_err(internal)?;
        self.index().remove_repo(&key)?;
        self.register(&addr, &key, &path, None)
    }

    /// 등록하고 실패하면 폴더와 색인 행을 치운다. `starter`가 있으면 매니페스트 없는 저장소를 시작한다.
    pub(crate) fn register(
        &self,
        addr: &RepoAddr,
        key: &str,
        path: &Path,
        starter: Option<&crate::account::Credentials>,
    ) -> Result<RepoEntry, AppError> {
        let result = self.subscribe_inner(addr, key, path, starter);
        if result.is_err() {
            let _ = remove_dir_if_exists(&tmp_path(path));
            let _ = remove_dir_if_exists(path);
            let _ = self.index().remove_repo(key);
            remove_owner_dir_if_empty(path);
        }
        result
    }

    fn subscribe_inner(
        &self,
        addr: &RepoAddr,
        key: &str,
        path: &Path,
        starter: Option<&crate::account::Credentials>,
    ) -> Result<RepoEntry, AppError> {
        let tmp = tmp_path(path);
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(internal)?;
        }
        remove_dir_if_exists(&tmp).map_err(internal)?;
        let store = Store::init_bare(&tmp)?;
        let url = (self.remote)(addr);
        let heads = store.fetch_heads(&url, ORIGIN, None)?;
        let default = default_branch_of(&heads);
        let origin = remote_ref(ORIGIN, &default);
        let owned = self.owns(&addr.owner);
        let mut tip = store.tip(&origin)?;
        let mut can_push = None;
        if let (Some(commit), Some(creds)) = (tip, starter)
            && !store.has_manifest(commit)?
        {
            let started =
                crate::start::start_in_existing(&store, &url, &default, commit, &addr.name, creds)?;
            store.force_ref(&origin, started)?;
            tip = Some(started);
            // 방금 올렸으므로 쓸 권한이 있다.
            if !owned {
                can_push = Some(true);
            }
        }
        let format = match tip {
            Some(commit) => match manifest_format(&store, commit)? {
                ManifestFormat::Known(f) => Some(f),
                ManifestFormat::Newer(_) => return Err(AppError::NeedsAppUpdate),
            },
            None => None,
        };
        if let (true, Some(commit)) = (owned, tip) {
            store.force_ref(&head_ref(&default), commit)?;
        }
        drop(store);
        std::fs::rename(&tmp, path).map_err(internal)?;
        if let Some(commit) = tip {
            let store = Store::open(path)?;
            self.index().sync(key, &store, commit)?;
        }
        let entry = RepoEntry {
            key: key.to_string(),
            owner: addr.owner.clone(),
            name: addr.name.clone(),
            added_at: now(),
            refreshed_at: Some(now()),
            format,
            last_error: None,
            current: default.clone(),
            default_branch: default,
            can_push,
            fork: None,
        };
        lock(&self.registry).insert(entry.clone())?;
        Ok(entry)
    }

    /// 연동된 저장소를 지운다. 브랜치와 초안(저장소 폴더와 함께), 보낸 제안의 기록, 받은 제안의 목록, 실행 취소
    /// 목록까지 함께 지운다.
    /// 연동되지 않은 저장소는 `ReadOnly`(이 컴퓨터에서 지우기로 뺀다).
    pub fn unsubscribe(&self, key: &str) -> Result<(), AppError> {
        let _guard = self.begin(key)?;
        // 돌고 있는 편집이 끝나기를 기다린다. 지운 저장소의 ref나 색인 줄을 편집이 되살리지 못하게 한다.
        let edit_lock = self.edit_lock(key);
        let _serial = lock(&edit_lock);
        if !self.entry(key)?.linked() {
            return Err(AppError::ReadOnly { key: key.into() });
        }
        let entry = lock(&self.registry).remove(key)?;
        self.index().remove_repo(key)?;
        // 등록에서 이미 뺐으므로 기록을 지우지 못해도 오류를 내지 않는다. 등록에서 뺀 뒤에 지워야 해제한
        // 저장소의 기록이 새로 생기지 않는다(`record_sent`, `set_inbox`가 등록을 확인한다).
        let _ = self.forget_sent(key);
        let _ = self.forget_inbox(key);
        self.forget_history(key);
        // 손으로 고친 목록의 이상한 항목은 디스크를 건드리지 않는다.
        let Ok(addr) = self.entry_addr(&entry) else {
            return Ok(());
        };
        let path = self.repo_path(&addr);
        remove_dir_if_exists(&path).map_err(internal)?;
        remove_owner_dir_if_empty(&path);
        Ok(())
    }

    /// 마지막으로 확인한 쓸 권한을 적는다. 값이 바뀌었으면 `true`.
    pub fn set_can_push(&self, key: &str, can_push: Option<bool>) -> Result<bool, AppError> {
        let mut registry = lock(&self.registry);
        let entry = registry
            .get(key)
            .ok_or_else(|| AppError::UnknownRepo { key: key.into() })?;
        if entry.can_push == can_push {
            return Ok(false);
        }
        registry.update(key, |e| e.can_push = can_push)?;
        Ok(true)
    }

    /// 확인된 내 사본을 적는다(`None`이면 지운다).
    pub fn set_fork(&self, key: &str, fork: Option<&RepoAddr>) -> Result<(), AppError> {
        let fork = fork.map(|a| format!("{}/{}", a.owner, a.name));
        let mut registry = lock(&self.registry);
        if registry
            .get(key)
            .ok_or_else(|| AppError::UnknownRepo { key: key.into() })?
            .fork
            == fork
        {
            return Ok(());
        }
        registry.update(key, |e| e.fork = fork)
    }

    /// 그 저장소의 모든 브랜치의 실행 취소 목록을 버린다.
    pub(crate) fn forget_history(&self, key: &str) {
        let prefix = history_key(key, "");
        lock(&self.history).retain(|k, _| !k.starts_with(&prefix));
    }

    /// 그 저장소의 편집 잠금.
    pub(crate) fn edit_lock(&self, key: &str) -> Arc<Mutex<()>> {
        lock(&self.edit_locks)
            .entry(key.to_string())
            .or_default()
            .clone()
    }

    pub(crate) fn begin(&self, key: &str) -> Result<BusyGuard<'_>, AppError> {
        if lock(&self.busy).insert(key.to_string()) {
            Ok(BusyGuard {
                set: &self.busy,
                key: key.to_string(),
            })
        } else {
            Err(AppError::Busy { key: key.into() })
        }
    }

    /// 항목의 소유자와 이름을 다시 읽어 확인한다. 디스크 경로는 이 결과로만 만든다.
    pub(crate) fn entry_addr(&self, entry: &RepoEntry) -> Result<RepoAddr, AppError> {
        let addr = parse_address(&format!("{}/{}", entry.owner, entry.name))
            .map_err(|_| internal("목록의 항목이 올바른 주소가 아닙니다"))?;
        if addr.key() != entry.key {
            return Err(internal("목록 항목의 키가 소유자, 이름과 다릅니다"));
        }
        Ok(addr)
    }

    /// 항목의 디스크 경로. 연동된 저장소는 주소를, 연동되지 않은 저장소는 `@local/<id>` 꼴을 다시 읽어 확인한다.
    pub(crate) fn entry_path(&self, entry: &RepoEntry) -> Result<PathBuf, AppError> {
        if entry.linked() {
            return Ok(self.repo_path(&self.entry_addr(entry)?));
        }
        if !aa_format::is_valid_id(&entry.name)
            || entry.key != format!("{}/{}", entry.owner, entry.name)
        {
            return Err(internal("목록의 로컬 저장소 항목이 올바르지 않습니다"));
        }
        Ok(self
            .repos_dir()
            .join(&entry.owner)
            .join(format!("{}.git", entry.name)))
    }

    pub(crate) fn repos_dir(&self) -> PathBuf {
        self.data_dir.join("repos")
    }

    /// 검증된 주소의 소문자 표기로 만든다.
    pub(crate) fn repo_path(&self, addr: &RepoAddr) -> PathBuf {
        let key = addr.key();
        let (owner, name) = key.split_once('/').unwrap_or((&key, ""));
        self.repos_dir().join(owner).join(format!("{name}.git"))
    }

    pub(crate) fn record_error(&self, key: &str, error: AppError) {
        let _ = lock(&self.registry).update(key, |e| e.last_error = Some(error));
    }

    /// 지난 등록이 끝나지 못하고 남긴 임시 폴더를 지운다.
    fn remove_stale_tmp(&self) {
        let Ok(owners) = std::fs::read_dir(self.repos_dir()) else {
            return;
        };
        for owner in owners.flatten() {
            let Ok(repos) = std::fs::read_dir(owner.path()) else {
                continue;
            };
            for repo in repos.flatten() {
                if repo.file_name().to_string_lossy().ends_with(".git.tmp") {
                    let _ = remove_dir_if_exists(&repo.path());
                }
            }
            let _ = std::fs::remove_dir(owner.path());
        }
    }

    /// 받아 둔 저장소의 지금 브랜치가 색인과 다르면 색인을 맞춘다(네트워크 없음).
    fn reindex_on_open(&self) {
        for entry in self.entries() {
            let key = entry.key.clone();
            if let Err(e) = self.reindex(&entry) {
                self.record_error(&key, e);
            }
        }
    }

    pub(crate) fn reindex(&self, entry: &RepoEntry) -> Result<(), AppError> {
        let store = Store::open(&self.entry_path(entry)?)?;
        let work = self.work(entry, &store)?;
        self.drop_redundant_draft(&entry.key, &store, &work)?;
        let Some(commit) = work.tip(&store)? else {
            return Ok(());
        };
        if self.index().indexed_commit(&entry.key)?.as_deref() == Some(commit.to_string().as_str())
        {
            return Ok(());
        }
        match manifest_format(&store, commit)? {
            ManifestFormat::Known(_) => {
                self.index().sync(&entry.key, &store, commit)?;
            }
            ManifestFormat::Newer(f) => {
                lock(&self.registry).update(&entry.key, |e| {
                    e.format = Some(f);
                    e.last_error = None;
                })?;
            }
        }
        Ok(())
    }
}

fn tmp_path(path: &Path) -> PathBuf {
    let mut s = path.as_os_str().to_owned();
    s.push(".tmp");
    PathBuf::from(s)
}

/// `repos/<owner>`가 비었으면 지운다.
pub(crate) fn remove_owner_dir_if_empty(repo_path: &Path) {
    if let Some(dir) = repo_path.parent() {
        let _ = std::fs::remove_dir(dir);
    }
}

/// 매니페스트의 형식이 이 앱보다 새것인가. 읽을 수 없으면 아니라고 본다(읽는 쪽이 오류를 낸다).
fn newer_format(store: &Store, commit: Oid) -> bool {
    store
        .read_manifest(commit)
        .is_ok_and(|m| m.format > aa_format::FORMAT)
}

/// 원격의 같은 브랜치(`remote`)가 `base`와 공통 조상이 없는가(통째로 바뀜). 원격에 없으면 아니다.
fn replaced(store: &Store, base: Oid, remote: Option<&str>) -> Result<bool, AppError> {
    let Some(remote) = remote else {
        return Ok(false);
    };
    Ok(match store.tip(remote)? {
        Some(remote) if remote != base => store.merge_base(base, remote)?.is_none(),
        _ => false,
    })
}
