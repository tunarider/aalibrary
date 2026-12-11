//! 브랜치 목록, 만들기, 바꾸기, 지우기.
//!
//! 모두 그 저장소의 편집 잠금 아래에서 한다. 색인은 지금 브랜치만 담으므로 바꾸기는 색인을 그 브랜치의
//! 작업 커밋에 맞추고, 실패하면 `current`를 되돌린다.

use crate::address::parse_address;
use crate::draft::set_or_delete;
use crate::error::AppError;
use crate::library::{Library, ManifestFormat, internal, lock, manifest_format};
use crate::pending::pending_count;
use crate::refs::{
    FORK, ORIGIN, brought_ref, clean_branch_name, draft_ref, head_ref, pushed_ref, remote_ref,
};
use crate::registry::RepoEntry;
use crate::view::{BranchInfo, Place, RepoInfo};
use aa_git::{Oid, Store};
use std::collections::BTreeSet;
use unicode_normalization::UnicodeNormalization;

/// 새 브랜치 이름과 견주는 ref의 앞머리. 원격 둘과, 이 서랍이 브랜치마다 두는 ref들.
fn name_spaces() -> [String; 6] {
    [
        head_ref(""),
        remote_ref(ORIGIN, ""),
        remote_ref(FORK, ""),
        draft_ref(""),
        pushed_ref(""),
        brought_ref(""),
    ]
}

/// 견주기 위한 이름: NFC로 맞추고 소문자로(macOS의 파일 시스템은 대소문자만 다른 ref를 같은 것으로 본다).
fn fold(name: &str) -> String {
    name.nfc().collect::<String>().to_lowercase()
}

/// `name`이 이미 있는 이름과 대소문자를 무시하고 같거나, 한쪽이 다른 쪽의 `/` 앞머리이면 `BranchExists`.
pub(crate) fn check_new_name(store: &Store, entry: &RepoEntry, name: &str) -> Result<(), AppError> {
    let new = fold(name);
    let clashes = |existing: &str| {
        let old = fold(existing);
        old == new || old.starts_with(&format!("{new}/")) || new.starts_with(&format!("{old}/"))
    };
    if clashes(&entry.default_branch) {
        return Err(AppError::BranchExists);
    }
    for space in name_spaces() {
        if store
            .refs_under(&space)?
            .iter()
            .any(|(existing, _)| clashes(existing))
        {
            return Err(AppError::BranchExists);
        }
    }
    Ok(())
}

/// 이 서랍이 브랜치마다 두는 ref 가운데 `name`의 ref를 쓰지 못하게 막는 것이 있는가: 대소문자와 NFC를
/// 무시하면 같지만 글자가 다른 이름, 한쪽이 다른 쪽의 `/` 앞머리인 이름. 새로고침이 다른 컴퓨터의 내
/// 브랜치를 알아볼 때 본다(원격의 이름이라 `check_new_name`처럼 원격의 ref와는 견주지 않는다).
pub(crate) fn clashes_here(store: &Store, name: &str) -> Result<bool, AppError> {
    let new = fold(name);
    for space in [head_ref(""), draft_ref(""), pushed_ref(""), brought_ref("")] {
        for (existing, _) in store.refs_under(&space)? {
            let old = fold(&existing);
            if (old == new && existing != name)
                || old.starts_with(&format!("{new}/"))
                || new.starts_with(&format!("{old}/"))
            {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

/// `name`이 이 저장소의 브랜치 목록(기본 브랜치, `refs/heads/*`, `refs/remotes/origin/*`)에 글자 그대로 있는가.
/// macOS의 파일 시스템은 대소문자와 조합형만 다른 ref를 같은 파일로 보므로 `store.tip`으로는 가릴 수 없다.
pub(crate) fn listed(store: &Store, entry: &RepoEntry, name: &str) -> Result<bool, AppError> {
    if name == entry.default_branch {
        return Ok(true);
    }
    for space in [head_ref(""), remote_ref(ORIGIN, "")] {
        if store.refs_under(&space)?.iter().any(|(b, _)| b == name) {
            return Ok(true);
        }
    }
    Ok(false)
}

/// 기본 브랜치의 끝(`default_tip`)에 있고 브랜치의 끝(`tip`: 가져온 기본 브랜치가 있으면 그것, 없으면
/// 바탕)에는 없는 커밋의 수. 둘 중 하나가 없으면 0.
pub(crate) fn behind_count(
    store: &Store,
    default_tip: Option<Oid>,
    tip: Option<Oid>,
) -> Result<usize, AppError> {
    Ok(match (default_tip, tip) {
        (Some(d), Some(t)) => store.ahead(d, t)?,
        _ => 0,
    })
}

/// GitHub에 올라간 브랜치를 지울 곳: 저장소 주인과 이름, 브랜치 이름.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemoteBranch {
    pub owner: String,
    pub name: String,
    pub branch: String,
}

/// 브랜치 하나가 이 서랍에 둔 ref를 모두 지운다.
fn remove_branch_refs(store: &Store, name: &str) -> Result<(), AppError> {
    for r in [
        head_ref(name),
        draft_ref(name),
        brought_ref(name),
        pushed_ref(name),
    ] {
        store.delete_ref(&r)?;
    }
    Ok(())
}

impl Library {
    /// 이 저장소의 브랜치를 게시하면 올라가는 곳.
    pub(crate) fn place(&self, entry: &RepoEntry) -> Place {
        if !entry.linked() {
            Place::Local
        } else if self.owned(entry) {
            Place::Origin
        } else {
            Place::Fork
        }
    }

    /// 브랜치가 원격에 있으면 있을 ref. 연동된 저장소의 기본 브랜치는 그 저장소(`origin`), 그 밖에는
    /// 게시하면 올라가는 곳. 연동되지 않았으면 `None`.
    pub(crate) fn remote_of(&self, entry: &RepoEntry, branch: &str) -> Option<String> {
        match self.place(entry) {
            Place::Local => None,
            Place::Fork if branch != entry.default_branch => Some(remote_ref(FORK, branch)),
            _ => Some(remote_ref(ORIGIN, branch)),
        }
    }

    /// 기본 브랜치의 끝: 주인이 남인 저장소는 그 저장소에 올라가 있는 것, 그 밖에는 `refs/heads/<기본>`.
    /// 뒤처진 수(`behind`)와 가져오기가 이것을 기준으로 삼는다.
    pub(crate) fn default_tip(
        &self,
        entry: &RepoEntry,
        store: &Store,
    ) -> Result<Option<Oid>, AppError> {
        let default = entry.default_branch.as_str();
        Ok(match self.place(entry) {
            Place::Fork => store.tip(&remote_ref(ORIGIN, default))?,
            Place::Local | Place::Origin => store.tip(&head_ref(default))?,
        })
    }

    /// 기본 브랜치가 맨 앞, 그 뒤로 고칠 수 있는 것, 읽기만 되는 것 순. 각각 이름순.
    ///
    /// 목록은 `refs/heads/*`와 `refs/remotes/origin/*`(사본의 브랜치는 `refs/heads/`에 같은 이름이 있는
    /// 것만 들므로 따로 더하지 않는다). 끝 커밋에 매니페스트가 없는 브랜치는 뺀다(기본 브랜치는 빼지 않는다).
    pub fn branches(&self, key: &str) -> Result<Vec<BranchInfo>, AppError> {
        self.entry(key)?;
        let edit_lock = self.edit_lock(key);
        let _serial = lock(&edit_lock);
        let entry = self.entry(key)?;
        let store = Store::open(&self.entry_path(&entry)?)?;
        let default = entry.default_branch.as_str();
        let default_tip = self.default_tip(&entry, &store)?;
        let mut proposals = self.branch_proposals(key);
        let mut names = BTreeSet::from([default.to_string()]);
        for space in [head_ref(""), remote_ref(ORIGIN, "")] {
            names.extend(store.refs_under(&space)?.into_iter().map(|(b, _)| b));
        }
        let mut out = Vec::new();
        for name in names {
            let is_default = name == default;
            let work = self.work_of(&entry, &store, &name)?;
            if !is_default
                && let Some(base) = work.base
                && !store.has_manifest(base)?
            {
                continue;
            }
            let head = store.tip(&head_ref(&name))?;
            let remote = match self.remote_of(&entry, &name) {
                Some(r) => store.tip(&r)?,
                None => None,
            };
            let replaced = match (remote, head) {
                (Some(r), Some(h)) if r != h => store.merge_base(h, r)?.is_none(),
                _ => false,
            };
            let pending = match store.tip(&work.draft_ref)? {
                Some(d) => pending_count(&store, work.base, d)?,
                None => 0,
            };
            let behind = if is_default {
                0
            } else {
                let tip = store.tip(&brought_ref(&name))?.or(work.base);
                behind_count(&store, default_tip, tip)?
            };
            out.push(BranchInfo {
                is_default,
                mine: !is_default && head.is_some(),
                editable: work.editable,
                place: self.place(&entry),
                published: remote.is_some(),
                gone: remote.is_none() && store.tip(&pushed_ref(&name))?.is_some(),
                replaced,
                pending,
                behind,
                proposal: proposals.remove(&name),
                name,
            });
        }
        out.sort_by(|a, b| {
            (!a.is_default, !a.editable, &a.name).cmp(&(!b.is_default, !b.editable, &b.name))
        });
        Ok(out)
    }

    /// 지금 브랜치의 지금 모습에서 갈라진 브랜치를 만들고 그 브랜치로 바꾼다.
    /// move_changes면 지금 브랜치의 게시하지 않은 변경(초안과 가져온 기본 브랜치)을 가져가고 원래 쪽을
    /// 비운다. 아니면 양쪽에 같은 변경이 남는다.
    ///
    /// 지금 브랜치가 읽기만 되어도 된다(원격이 통째로 바뀐 내 브랜치의 변경을 옮길 길). 빈 저장소면 `ReadOnly`.
    /// 이름은 아무것도 만들기 전에 검사한다(`InvalidBranchName`, `BranchExists`). 도중에 실패하면 만든 ref를
    /// 지우고 옮긴 초안을 되돌린다.
    pub fn create_branch(
        &self,
        key: &str,
        name: &str,
        move_changes: bool,
    ) -> Result<RepoInfo, AppError> {
        let name = clean_branch_name(name)?;
        self.entry(key)?;
        let edit_lock = self.edit_lock(key);
        let _serial = lock(&edit_lock);
        let entry = self.entry(key)?;
        let store = Store::open(&self.entry_path(&entry)?)?;
        let from = self.work(&entry, &store)?;
        let Some(base) = from.base else {
            return Err(AppError::ReadOnly { key: key.into() });
        };
        if let ManifestFormat::Newer(_) = manifest_format(&store, base)? {
            return Err(AppError::NeedsAppUpdate);
        }
        check_new_name(&store, &entry, &name)?;
        let draft = store.tip(&from.draft_ref)?;
        let from_brought = brought_ref(&from.branch);
        let brought = store.tip(&from_brought)?;
        let moving = move_changes && (draft.is_some() || brought.is_some());
        let made = (|| {
            store.force_ref(&head_ref(&name), base)?;
            if let Some(d) = draft {
                store.force_ref(&draft_ref(&name), d)?;
            }
            if let Some(b) = brought {
                store.force_ref(&brought_ref(&name), b)?;
            }
            if moving {
                store.delete_ref(&from.draft_ref)?;
                store.delete_ref(&from_brought)?;
            }
            self.switch_locked(&entry, &store, &name)
        })();
        if let Err(e) = made {
            let _ = remove_branch_refs(&store, &name);
            if moving {
                let _ = set_or_delete(&store, &from.draft_ref, draft);
                let _ = set_or_delete(&store, &from_brought, brought);
            }
            return Err(e);
        }
        if moving {
            // 옮겨 간 변경으로 되돌아가는 단계가 원래 브랜치에 남지 않게 한다.
            self.forget_branch_history(key, &from.branch);
        }
        // 지운 브랜치와 같은 이름이면 그 브랜치로 보낸 끝난 제안이 새 브랜치에 보이지 않게 한다. 브랜치는
        // 이미 만들었으므로 지우지 못해도 오류를 내지 않는다.
        let _ = self.forget_settled_branch_sent(key, &name);
        self.repo_info_of(key)
    }

    /// 지금 보는 브랜치를 바꾸고 색인을 그 브랜치의 작업 커밋에 맞춘다. 없는 브랜치(목록에 들지 않는
    /// 것 포함)는 `UnknownBranch`.
    pub fn switch_branch(&self, key: &str, name: &str) -> Result<RepoInfo, AppError> {
        self.entry(key)?;
        let edit_lock = self.edit_lock(key);
        let _serial = lock(&edit_lock);
        let entry = self.entry(key)?;
        let store = Store::open(&self.entry_path(&entry)?)?;
        self.switch_locked(&entry, &store, name)?;
        self.repo_info_of(key)
    }

    /// `switch_branch`의 몸통. 부르는 쪽이 편집 잠금을 잡고 있어야 한다.
    /// 색인이 실패하면 `current`를 되돌린다.
    pub(crate) fn switch_locked(
        &self,
        entry: &RepoEntry,
        store: &Store,
        name: &str,
    ) -> Result<(), AppError> {
        let key = entry.key.as_str();
        let unknown = || AppError::UnknownBranch {
            key: key.into(),
            branch: name.into(),
        };
        // 대소문자나 조합형만 다른 이름은 다른 브랜치의 ref 파일을 가리킬 수 있어 받지 않는다.
        if !listed(store, entry, name)? {
            return Err(unknown());
        }
        let work = self.work_of(entry, store, name)?;
        if name != entry.default_branch
            && let Some(base) = work.base
            && !store.has_manifest(base)?
        {
            return Err(unknown());
        }
        if let Some(tip) = work.tip(store)?
            && let ManifestFormat::Newer(_) = manifest_format(store, tip)?
        {
            return Err(AppError::NeedsAppUpdate);
        }
        let previous = entry.current.clone();
        lock(&self.registry).update(key, |e| e.current = name.to_string())?;
        if let Err(e) = self.ensure_synced(key, store, &work) {
            let _ = lock(&self.registry).update(key, |e| e.current = previous);
            return Err(e);
        }
        Ok(())
    }

    /// 지우기 전의 검사. 부르는 쪽이 편집 잠금을 잡고 있어야 한다. 기본 브랜치와 지금 보는 브랜치는
    /// `BranchInUse`, 목록에 없으면 `UnknownBranch`, 이 서랍의 브랜치가 아니면 `BranchPublished`.
    /// 통과하면 원격에 있는지를 돌려준다.
    fn check_deletable(
        &self,
        key: &str,
        entry: &RepoEntry,
        store: &Store,
        name: &str,
    ) -> Result<bool, AppError> {
        // 대소문자만 다른 이름도 같은 ref 파일을 가리킬 수 있으므로 견주기용 이름으로 본다.
        if fold(name) == fold(&entry.default_branch) || fold(name) == fold(&entry.current) {
            return Err(AppError::BranchInUse);
        }
        // 목록에 적힌 그대로의 이름만 받는다. 글자가 다른 이름으로 다른 브랜치의 ref를 지우지 않게 한다.
        if !listed(store, entry, name)? {
            return Err(AppError::UnknownBranch {
                key: key.into(),
                branch: name.into(),
            });
        }
        // 이 서랍의 브랜치가 아니면 원격에만 있는 브랜치다.
        let work = self.work_of(entry, store, name)?;
        if work.base_ref != head_ref(name) {
            return Err(AppError::BranchPublished);
        }
        Ok(match self.remote_of(entry, name) {
            Some(r) => store.tip(&r)?.is_some(),
            None => false,
        })
    }

    /// 이 컴퓨터에만 있는 브랜치만. 기본 브랜치와 지금 보는 브랜치는 `BranchInUse`, 원격에 있으면 `BranchPublished`.
    /// 브랜치의 ref(저장된 모습, 초안, 가져온 기본 브랜치, 원격에서 본 표시), 실행 취소 목록, 보낸 제안의 기록을
    /// 함께 지운다.
    pub fn delete_branch(&self, key: &str, name: &str) -> Result<(), AppError> {
        // 만들 때처럼 NFC로 맞춘다. macOS의 파일 시스템은 조합형과 완성형의 ref 파일을 같은 것으로 본다.
        let name: String = name.nfc().collect();
        let name = name.as_str();
        self.entry(key)?;
        let edit_lock = self.edit_lock(key);
        let _serial = lock(&edit_lock);
        let entry = self.entry(key)?;
        let store = Store::open(&self.entry_path(&entry)?)?;
        if self.check_deletable(key, &entry, &store, name)? {
            return Err(AppError::BranchPublished);
        }
        remove_branch_refs(&store, name)?;
        self.forget_branch_history(key, name);
        // 브랜치는 이미 지웠으므로 기록을 지우지 못해도 오류를 내지 않는다.
        let _ = self.forget_branch_sent(key, name);
        Ok(())
    }

    /// 지울 수 있는지 본다(`delete_branch`와 같은 검사). 통과하면 원격에 올라가 있을 때 지울 곳(주인이 나인
    /// 저장소는 그 저장소, 그 밖에는 내 사본), 이 컴퓨터에만 있으면 `None`. 원본 저장소는 돌려주지 않는다.
    /// 사본에 올라가 있는데 목록에 사본이 없으면 `CopyNeeded`. 로그인하지 않았는데 원격에서 본 브랜치면
    /// `LoginRequired`.
    pub fn branch_remote(&self, key: &str, name: &str) -> Result<Option<RemoteBranch>, AppError> {
        let name: String = name.nfc().collect();
        self.entry(key)?;
        let edit_lock = self.edit_lock(key);
        let _serial = lock(&edit_lock);
        let entry = self.entry(key)?;
        let store = Store::open(&self.entry_path(&entry)?)?;
        let on_remote = self.check_deletable(key, &entry, &store, &name)?;
        // 로그인하지 않았으면 올라갈 곳(내 저장소인지 사본인지)을 알 수 없다. 어느 원격에서든 본 적이 있으면
        // 이 컴퓨터에만 있는 브랜치로 보지 않고 로그인을 먼저 묻는다.
        if entry.linked() && self.me().is_none() {
            let seen = store.tip(&remote_ref(ORIGIN, &name))?.is_some()
                || store.tip(&remote_ref(FORK, &name))?.is_some();
            if seen {
                return Err(AppError::LoginRequired);
            }
        }
        if !on_remote {
            return Ok(None);
        }
        let addr = match self.place(&entry) {
            Place::Local => return Ok(None),
            Place::Origin => self.entry_addr(&entry)?,
            Place::Fork => {
                let fork = entry.fork.as_deref().ok_or(AppError::CopyNeeded)?;
                parse_address(fork).map_err(|_| internal("목록의 사본 주소가 올바르지 않습니다"))?
            }
        };
        Ok(Some(RemoteBranch {
            owner: addr.owner,
            name: addr.name,
            branch: name,
        }))
    }

    /// GitHub에서 지운 뒤 부른다. `delete_branch`와 같은 검사를 하고(원격에 남아 있어도 된다), 그 브랜치의
    /// 열린 보낸 제안을 거둔 것으로 적은 뒤(기록은 지우지 않는다) 원격에서 본 ref(`remote_of`)와
    /// `delete_branch`가 지우는 것을 지운다. 원본 저장소의 같은 이름 브랜치(`refs/remotes/origin/<b>`, 사본에
    /// 올리는 저장소일 때)는 남의 것이라 건드리지 않는다.
    pub fn delete_published_branch(&self, key: &str, name: &str) -> Result<(), AppError> {
        let name: String = name.nfc().collect();
        let name = name.as_str();
        self.entry(key)?;
        let edit_lock = self.edit_lock(key);
        let _serial = lock(&edit_lock);
        let entry = self.entry(key)?;
        let store = Store::open(&self.entry_path(&entry)?)?;
        self.check_deletable(key, &entry, &store, name)?;
        // 기록을 먼저 적는다. 실패하면 아무것도 지우지 않아 다시 해 볼 수 있다.
        self.withdraw_branch_sent(key, name)?;
        // 원격에서 본 ref를 먼저 지운다. 그 뒤에 실패해도 이 컴퓨터에만 있는 브랜치로 남아 `delete_branch`로
        // 지울 수 있다.
        if let Some(r) = self.remote_of(&entry, name) {
            store.delete_ref(&r)?;
        }
        remove_branch_refs(&store, name)?;
        self.forget_branch_history(key, name);
        Ok(())
    }

    /// 게시된 모습으로 되돌리기: 지금 브랜치의 게시하지 않은 변경을 모두 버린다. 초안 ref와 가져온 기본
    /// 브랜치(`refs/aalib/brought/<b>`)를 지우고 색인을 바탕에 맞추고 그 브랜치의 실행 취소 목록을 비운다.
    /// 읽기만 되게 바뀐 내 브랜치(원격이 통째로 바뀐 브랜치, 주인이 아니게 된 기본 브랜치)에서도 된다.
    /// 둘 다 없으면 아무것도 하지 않는다.
    pub fn discard_changes(&self, key: &str) -> Result<(), AppError> {
        let _guard = self.begin(key)?;
        let edit_lock = self.edit_lock(key);
        let _serial = lock(&edit_lock);
        let entry = self.entry(key)?;
        let store = Store::open(&self.entry_path(&entry)?)?;
        let work = self.work(&entry, &store)?;
        let draft = store.tip(&work.draft_ref)?;
        let brought = brought_ref(&work.branch);
        if draft.is_none() && store.tip(&brought)?.is_none() {
            return Ok(());
        }
        if let Some(draft) = draft {
            // 색인이 실패하면 set_draft가 초안을 되돌린다.
            self.set_draft(key, &store, &work, work.base()?, None, Some(draft))?;
        }
        // 실행 취소 목록은 가져온 것을 지우기 전에 버린다. 지우지 못해도 버린 초안으로 되돌아가는 단계가
        // 남지 않는다.
        self.forget_branch_history(key, &work.branch);
        store.delete_ref(&brought)?;
        Ok(())
    }

    /// 목록에 보이는 그 저장소의 정보(`repos`의 그 줄과 같다). 다른 저장소의 브랜치 상태는 읽지 않는다.
    pub fn repo_info_of(&self, key: &str) -> Result<RepoInfo, AppError> {
        let entry = self.entry(key)?;
        let title = self
            .index()
            .repos()?
            .into_iter()
            .find(|r| r.key == key)
            .map(|r| r.title);
        let empty = title.is_none() && entry.format.is_none();
        let title = title.unwrap_or_else(|| entry.name.clone());
        Ok(self.repo_info(entry, title, empty))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::edit::EditOp;
    use std::time::Duration;

    #[test]
    fn edit_waiting_during_a_switch_goes_to_the_new_branch() {
        aa_git::isolate_from_user_config().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open(dir.path(), None).unwrap();
        let key = lib.create_local("내 AA").unwrap().key;
        lib.create_branch(&key, "주제", false).unwrap();
        let edit_lock = lib.edit_lock(&key);
        let running = lock(&edit_lock);
        std::thread::scope(|s| {
            let editing = s.spawn(|| {
                lib.edit(
                    &key,
                    EditOp::CreateBundle {
                        parent: None,
                        title: "늦은 편집".into(),
                    },
                )
            });
            std::thread::sleep(Duration::from_millis(150));
            assert!(!editing.is_finished());
            // 편집이 기다리는 사이 다른 명령이 기본 브랜치로 바꿨다
            let entry = lib.entry(&key).unwrap();
            let store = Store::open(&lib.entry_path(&entry).unwrap()).unwrap();
            lib.switch_locked(&entry, &store, "main").unwrap();
            drop(running);
            editing.join().unwrap().unwrap();
        });
        let entry = lib.entry(&key).unwrap();
        let store = Store::open(&lib.entry_path(&entry).unwrap()).unwrap();
        let main_draft = store.tip(&draft_ref("main")).unwrap();
        assert!(main_draft.is_some());
        assert_eq!(store.tip(&draft_ref("주제")).unwrap(), None);
        assert_eq!(
            lib.with_index(|i| i.indexed_commit(&key).unwrap()),
            main_draft.map(|d| d.to_string())
        );
    }
}
