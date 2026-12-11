//! 연동되지 않은 저장소를 처음 게시해 연동된(주인이 나인) 저장소로 바꾸기.
//!
//! GitHub에 빈 저장소를 만드는 것은 부르는 쪽의 일이다. 여기서는 이력을 계정 작성자로 다시 만들어
//! 그 빈 저장소의 기본 브랜치에 올린 뒤, 폴더와 목록 항목과 색인을 새 키로 옮긴다.

use crate::account::Credentials;
use crate::address::{RepoAddr, parse_address, valid_name};
use crate::error::{AppError, push_error};
use crate::library::{Library, internal, lock, now, remove_dir_if_exists};
use crate::local::LOCAL_OWNER;
use crate::publish::INCOMING_REF;
use crate::refs::{
    LOCAL_DEFAULT, ORIGIN, brought_ref, draft_ref, head_ref, pushed_ref, remote_ref,
};
use crate::registry::RepoEntry;
use crate::view::RepoInfo;
use aa_git::{GitError, Oid, Store};
use serde::Serialize;
use std::path::Path;

/// 제목에서 쓸 글자가 하나도 남지 않을 때의 이름.
const FALLBACK_NAME: &str = "aa-library";

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FirstPublishCheck {
    /// 제목에서 만든 이름의 기본값. 쓸 글자가 없으면 "aa-library"
    pub suggested_name: String,
    /// 함께 올라갈 저장 지점 수("init" 커밋은 세지 않는다)
    pub save_points: usize,
    /// 저장 지점 이후 변경이 있다(맨 위의 커밋 하나가 된다)
    pub has_pending: bool,
    /// 저장소의 제목(GitHub 저장소의 설명으로 쓴다)
    pub title: String,
}

/// 저장소 이름으로 쓸 수 있으면 다듬은 값. 아니면 BadAddress.
///
/// 앞뒤 공백을 뗀 뒤: 영문자, 숫자, `-`, `_`, `.`만; 1~100자; `.`과 `..`은 안 되고 `.git`으로 끝나지 않는다.
pub fn clean_repo_name(input: &str) -> Result<String, AppError> {
    let s = input.trim();
    if !valid_name(s) || s.to_ascii_lowercase().ends_with(".git") {
        return Err(AppError::BadAddress);
    }
    Ok(s.to_string())
}

/// 제목에서 이름의 기본값을 만든다. 공백은 `-`로 바꾸고, 쓸 수 없는 글자는 버리고,
/// 이어진 `-`는 하나로 줄이고, 앞뒤의 `-`와 `.`을 뗀다. 남는 것이 없으면 `aa-library`.
fn suggest_name(title: &str) -> String {
    let mut out = String::new();
    for c in title.chars() {
        let c = if c.is_whitespace() { '-' } else { c };
        if !(c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.')) {
            continue;
        }
        if c == '-' && out.ends_with('-') {
            continue;
        }
        out.push(c);
    }
    let trim = |s: &str| s.trim_matches(['-', '.']).to_string();
    let mut name = trim(&out);
    // 길이와 `.git`으로 끝나지 않을 것도 맞춘다.
    loop {
        if name.len() > 100 {
            name = trim(&name[..100]);
        } else if name.to_ascii_lowercase().ends_with(".git") {
            name = trim(&name[..name.len() - 4]);
        } else {
            break;
        }
    }
    match clean_repo_name(&name) {
        Ok(n) => n,
        Err(_) => FALLBACK_NAME.to_string(),
    }
}

/// 기본 브랜치의 초안이 있고 그 내용이 `main`과 다르면 초안.
fn pending_draft(store: &Store, main: Oid) -> Result<Option<Oid>, AppError> {
    match store.tip(&draft_ref(LOCAL_DEFAULT))? {
        Some(d) if store.tree_of(d)? != store.tree_of(main)? => Ok(Some(d)),
        _ => Ok(None),
    }
}

fn saved_main(store: &Store) -> Result<Oid, AppError> {
    store
        .tip(&head_ref(LOCAL_DEFAULT))?
        .ok_or_else(|| internal("로컬 저장소에 저장된 상태가 없습니다"))
}

impl Library {
    /// 처음 게시할 수 있는 저장소(연동되지 않은 것만). 아니면 `ReadOnly`.
    fn local_for_publish(&self, key: &str) -> Result<RepoEntry, AppError> {
        let entry = self.entry(key)?;
        if entry.linked() {
            return Err(AppError::ReadOnly { key: key.into() });
        }
        Ok(entry)
    }

    fn ensure_not_added(&self, key: &str) -> Result<(), AppError> {
        if lock(&self.registry).get(key).is_some() {
            return Err(AppError::AlreadyAdded { key: key.into() });
        }
        Ok(())
    }

    /// 처음 게시하기 전에 보여 줄 것.
    pub fn first_publish_check(&self, key: &str) -> Result<FirstPublishCheck, AppError> {
        let entry = self.local_for_publish(key)?;
        let store = Store::open(&self.entry_path(&entry)?)?;
        let main = saved_main(&store)?;
        let draft = pending_draft(&store, main)?;
        let title = store.read_manifest(draft.unwrap_or(main))?.title;
        let save_points = store
            .first_parents(main, usize::MAX)?
            .len()
            .saturating_sub(1);
        Ok(FirstPublishCheck {
            suggested_name: suggest_name(&title),
            save_points,
            has_pending: draft.is_some(),
            title,
        })
    }

    /// GitHub에 `creds.login/name` 저장소가 이미 있다고 보고(만드는 것은 부르는 쪽의 일) 정한 것 18, 19를 한다.
    /// `pending_message`는 저장 지점 이후 변경으로 만드는 커밋의 설명이다(변경이 없으면 쓰지 않는다).
    ///
    /// 순서: 검사 → 두 키의 `begin`과 편집 잠금 → 기본 브랜치(`main`)의 초안이 있으면 그 내용으로 커밋(부모
    /// `main`) → `refs/heads/*`의 모든 브랜치의 커밋을 계정 작성자로 다시 만듦(객체만 쓴다. 같은 커밋은 같은
    /// 커밋으로 다시 만들어지므로 `main`과 나눠 가진 이력은 그대로 나눠진다. 합친 커밋은 부모를 모두 다시 만든다.
    /// 가져온 기본 브랜치와 원격에서 본 표시도 다시 만든 커밋으로 옮긴다) → 원격이 비어 있으면 `main`만 올리기. 비어 있지 않으면 `already_published`가
    /// 지난 시도가 올린 것으로 보는 때만 올리지 않고 넘어가고, 아니면 `NameTaken`.
    /// 여기까지 실패하면 새로 만든 커밋 객체 말고는 아무것도 바뀌지 않는다(ref, 폴더, 목록, 색인, 실행 취소 목록).
    ///
    /// 올리기에 성공하면(또는 원격이 이미 그 내용이면) 원격이 참이다. 그 뒤의 로컬 단계는 ref를 되돌리지 않는다.
    /// 단계마다 실패했을 때 남는 모습:
    /// 0. 실행 취소 목록은 맨 먼저 비운다(실패하지 않는다).
    /// 1. 브랜치들을 새 끝으로 옮기기, `main`의 초안 지우기: `Internal`. 옛 키의 연동되지 않은 저장소로 남는다. `main`이 옮겨졌으면
    ///    이력은 다시 만든 것이고(내용은 같다), 초안이 남았으면 그 내용이 `main`과 같아 서고를 다시 열 때 지워진다.
    /// 2. 폴더 옮기기: `Internal`. 옛 자리에서 옛 키의 연동되지 않은 저장소로 열린다.
    /// 3. 목록 바꾸기: `Internal`. 폴더를 옛 자리로 되돌려 2와 같게 한다. 되돌리기마저 실패하면 옛 항목은
    ///    폴더가 없어 열 때 오류가 적히고(이 컴퓨터에서 지우기로 목록에서 뺄 수 있다), 새 자리의 폴더는
    ///    등록되지 않은 찌꺼기라 그 주소를 등록할 때 지워진다.
    /// 4. 색인 맞추기: 목록은 이미 새 키라 게시는 끝났다. 오류를 내지 않고 새 키의 오류로 적어 둔다.
    ///    색인은 캐시라 다음 편집의 `ensure_synced`나 서고를 열 때의 재색인이 새 키로 다시 채운다.
    ///    옛 키의 줄이 남아도 검색은 등록되지 않은 키를 버린다.
    ///
    /// 1~3에서, 또는 올리기의 응답을 받지 못해(올리기 뒤 임시 ref 지우기의 실패는 오류가 아니다) 옛 키의
    /// 연동되지 않은 저장소로 남으면 같은 이름으로 다시 처음 게시하면 된다. 원격이 이미 그 내용이므로 올리지 않고 0부터
    /// 다시 한다(`already_published`). 3에서 폴더 되돌리기마저 실패한 때만은 옛 항목이 열리지 않으므로,
    /// 그 주소를 등록하면(`subscribe`) 게시된 내용을 내 저장소로 받는다.
    pub fn first_publish(
        &self,
        key: &str,
        creds: &Credentials,
        name: &str,
        pending_message: &str,
    ) -> Result<RepoInfo, AppError> {
        self.local_for_publish(key)?;
        let name = clean_repo_name(name)?;
        let addr = parse_address(&format!("{}/{}", creds.login, name))?;
        let new_key = addr.key();
        self.ensure_not_added(&new_key)?;

        let _old_guard = self.begin(key)?;
        let _new_guard = self.begin(&new_key)?;
        let edit_lock = self.edit_lock(key);
        let _serial = lock(&edit_lock);
        // 목록이 새 키로 바뀐 뒤 색인을 맞출 때까지 새 키의 편집도 기다리게 한다.
        let new_edit_lock = self.edit_lock(&new_key);
        let _new_serial = lock(&new_edit_lock);
        // 잠금을 잡기 전에 바뀌었을 수 있어 다시 본다.
        let entry = self.local_for_publish(key)?;
        self.ensure_not_added(&new_key)?;
        let old_path = self.entry_path(&entry)?;
        let store = Store::open(&old_path)?;
        let main = saved_main(&store)?;
        let draft = pending_draft(&store, main)?;
        let message = pending_message.trim();
        if draft.is_some() && message.is_empty() {
            return Err(AppError::InvalidName);
        }

        let sig = creds.signature();
        let top = match draft {
            Some(d) => store.commit_changes(d, &[main], &[], &sig, message)?,
            None => main,
        };
        let tip = store.rewrite_authors(top, &sig)?;
        // 다른 브랜치도 같은 서명으로 다시 만든다. `main`은 위에서 만든 끝을 쓴다. 가져온 기본 브랜치와
        // 원격에서 본 표시도 옛 이력을 가리키므로 다시 만든 커밋으로 옮긴다(다시 만들기는 같은 커밋에 같은
        // 커밋을 내므로 다시 만든 `main`의 그 커밋이 된다). 그대로 두면 다음 게시가 옛 작성자의 이력을
        // 둘째 부모로 올린다. 초안은 트리만 쓰고 올라가지 않으므로 옮기지 않는다.
        let mut others = Vec::new();
        for (branch, old) in store.refs_under("refs/heads/")? {
            if branch != LOCAL_DEFAULT {
                others.push((head_ref(&branch), store.rewrite_authors(old, &sig)?));
            }
        }
        for prefix in [brought_ref(""), pushed_ref("")] {
            for (branch, old) in store.refs_under(&prefix)? {
                others.push((
                    format!("{prefix}{branch}"),
                    store.rewrite_authors(old, &sig)?,
                ));
            }
        }

        let url = (self.remote)(&addr);
        let tip = if aa_git::remote_is_empty(&url, Some(creds.token())).map_err(push_error)? {
            match store.push_commit(&url, tip, LOCAL_DEFAULT, creds.token()) {
                Ok(()) => tip,
                // 비어 있던 원격에 그 사이 무언가 올라왔다.
                Err(GitError::NotFastForward) => return Err(AppError::NameTaken),
                Err(e) => return Err(push_error(e)),
            }
        } else {
            already_published(&store, &url, creds, tip, draft.is_some())?
                .ok_or(AppError::NameTaken)?
        };

        self.adopt_first_publish(key, entry, store, &old_path, &addr, (tip, &others))
            .map_err(|e| match e {
                AppError::Internal { .. } => e,
                other => internal(other),
            })
    }

    /// 올리기에 성공한 뒤(또는 원격이 이미 `tip`의 내용일 때)의 로컬 단계. `others`는 `main` 밖의 브랜치,
    /// 가져온 기본 브랜치, 원격에서 본 표시의 ref 이름과 그 다시 만든 커밋이다.
    /// 단계마다 실패했을 때 남는 모습은 `first_publish`의 주석에 있다.
    fn adopt_first_publish(
        &self,
        old_key: &str,
        old: RepoEntry,
        store: Store,
        old_path: &Path,
        addr: &RepoAddr,
        (tip, others): (Oid, &[(String, Oid)]),
    ) -> Result<RepoInfo, AppError> {
        let new_key = addr.key();
        // 0. 실행 취소 단계는 옛 커밋 위의 초안이므로 버린다. ref를 하나라도 옮기기 전에 버려,
        //    아래가 실패해도 옛 초안으로 되돌아가는 단계가 남지 않게 한다.
        self.forget_history(old_key);
        // 1. ref.
        store.force_ref(&head_ref(LOCAL_DEFAULT), tip)?;
        for (refname, rewritten) in others {
            store.force_ref(refname, *rewritten)?;
        }
        store.force_ref(&remote_ref(ORIGIN, LOCAL_DEFAULT), tip)?;
        store.delete_ref(&draft_ref(LOCAL_DEFAULT))?;
        drop(store);

        // 2. 폴더. 새 키는 등록되지 않았으므로(잠금 아래에서 확인했다) 그 자리의 폴더는 지난 실패의 찌꺼기다.
        let new_path = self.repo_path(addr);
        if let Some(dir) = new_path.parent() {
            std::fs::create_dir_all(dir).map_err(internal)?;
        }
        remove_dir_if_exists(&new_path).map_err(internal)?;
        std::fs::rename(old_path, &new_path).map_err(internal)?;

        // 3. 목록. 실패하면 폴더를 되돌린다.
        let entry = RepoEntry {
            key: new_key.clone(),
            owner: addr.owner.clone(),
            name: addr.name.clone(),
            added_at: old.added_at,
            refreshed_at: Some(now()),
            format: old.format,
            last_error: None,
            default_branch: LOCAL_DEFAULT.to_string(),
            current: old.current,
            can_push: None,
            fork: None,
        };
        if let Err(e) = lock(&self.registry).replace(old_key, entry.clone()) {
            return Err(match std::fs::rename(&new_path, old_path) {
                Ok(()) => {
                    if let Some(dir) = new_path.parent() {
                        let _ = std::fs::remove_dir(dir);
                    }
                    e
                }
                Err(r) => internal(format!("목록 바꾸기 실패: {e}; 폴더 되돌리기도 실패: {r}")),
            });
        }
        let _ = std::fs::remove_dir(self.repos_dir().join(LOCAL_OWNER));
        // 옛 키의 기록은 새 키의 브랜치를 가리키지 않는다. 게시는 끝났으므로 지우지 못해도 오류를 내지 않는다.
        let _ = self.forget_sent(old_key);
        let _ = self.forget_inbox(old_key);

        // 4. 색인. 여기부터는 게시가 끝났으므로 오류를 내지 않는다. 화면은 새 항목을 받아야 한다.
        //    색인은 지금 보는 브랜치(`current`)의 작업 커밋에 맞춘다. 기본 브랜치가 아니면 `tip`이 아니다.
        let store = Store::open(&new_path).map_err(AppError::from);
        let shown = store.as_ref().map_err(Clone::clone).and_then(|s| {
            let commit = self.work(&entry, s)?.tip(s)?.unwrap_or(tip);
            self.index().sync(&new_key, s, commit)?;
            Ok(commit)
        });
        let shown = shown.unwrap_or_else(|e| {
            self.record_error(&new_key, e);
            tip
        });
        let _ = self.index().remove_repo(old_key);

        // 목록을 색인에서 읽지 않고 만든다.
        let title = store
            .ok()
            .and_then(|s| s.read_manifest(shown).ok())
            .map(|m| m.title)
            .unwrap_or_else(|| entry.name.clone());
        let entry = lock(&self.registry).get(&new_key).cloned().unwrap_or(entry);
        Ok(self.repo_info(entry, title, false))
    }
}

/// 비어 있지 않은 원격이 지난 처음 게시가 올린 그대로인지 본다. 그렇다면 받아들일 커밋, 아니면 `None`.
///
/// 올리기에는 성공했지만 로컬 단계가 실패했거나(`first_publish`의 1~3), 올리기의 응답을 받지 못한 뒤
/// 다시 하는 경우를 받아들인다. 이력 다시 만들기는 같은 입력에 같은 커밋을 내므로:
/// - 초안이 없으면(지난 시도가 `main`을 이미 옮겼거나 처음부터 초안이 없었다) 다시 만든 끝 `tip`이
///   원격의 끝과 같은 커밋이어야 한다.
/// - 초안이 남았으면(지난 시도가 ref를 옮기기 전에 멈췄다) 맨 위 커밋은 이번에 새로 만들어 시각이나 설명이
///   다를 수 있다. 원격의 끝이 `tip`과 같은 부모(다시 만든 저장 지점들), 같은 트리, 같은 작성자를 가져야 한다.
///   이때 받아들일 커밋은 원격의 것이다.
///
/// 그 밖에는 모두 `None`(원격에 `main`이 없거나, 그 위에 더 올라왔거나, 다른 이력이다). 받아 본 ref는 지운다.
fn already_published(
    store: &Store,
    url: &str,
    creds: &Credentials,
    tip: Oid,
    rebuilt_top: bool,
) -> Result<Option<Oid>, AppError> {
    let fetched = store
        .fetch_branch(url, LOCAL_DEFAULT, INCOMING_REF, Some(creds.token()))
        .map_err(push_error);
    let _ = store.delete_ref(INCOMING_REF);
    let Some(remote) = fetched? else {
        return Ok(None);
    };
    if remote == tip {
        return Ok(Some(remote));
    }
    let same = rebuilt_top
        && store.parents(remote)? == store.parents(tip)?
        && store.tree_of(remote)? == store.tree_of(tip)?
        && store.author(remote)? == creds.signature();
    Ok(same.then_some(remote))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn suggest_name_follows_the_rules() {
        assert_eq!(suggest_name("My AA 모음"), "My-AA");
        assert_eq!(suggest_name("얼굴 모음"), FALLBACK_NAME);
        assert_eq!(suggest_name("..."), FALLBACK_NAME);
        assert_eq!(suggest_name("a\t\nb"), "a-b");
        assert_eq!(suggest_name("x.git.git"), "x");
        let long = format!("{}-{}", "a".repeat(99), "b".repeat(10));
        assert_eq!(suggest_name(&long), "a".repeat(99));
    }
}
