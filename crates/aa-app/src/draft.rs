//! 초안 옮기기, 실행 취소와 다시 실행, 저장 지점 만들기.

use crate::edit::EditOutcome;
use crate::error::AppError;
use crate::library::{Library, ManifestFormat, Work, history_key, internal, lock, manifest_format};
use crate::local::local_signature;
use crate::refs::brought_ref;
use crate::registry::RepoEntry;
use aa_git::{Oid, Store};

/// 브랜치마다 남기는 실행 취소의 최대 단계.
const MAX_UNDO: usize = 100;

/// 실행 취소의 한 단계: 그때의 초안과 가져온 기본 브랜치(`None`은 없던 상태).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Mark {
    pub(crate) draft: Option<Oid>,
    pub(crate) brought: Option<Oid>,
}

#[derive(Default)]
pub(crate) struct History {
    undo: Vec<Mark>,
    redo: Vec<Mark>,
}

impl Library {
    /// 지금 브랜치를 고칠 수 있는 저장소의 등록 항목. 고칠 수 없으면 `ReadOnly`
    /// (바탕의 형식이 이 앱보다 새것이면 `NeedsAppUpdate`).
    pub(crate) fn editable_entry(&self, key: &str) -> Result<RepoEntry, AppError> {
        let entry = self.entry(key)?;
        let store = Store::open(&self.entry_path(&entry)?)?;
        self.editable_work(&entry, &store)?;
        Ok(entry)
    }

    /// 지금 브랜치. 고칠 수 없으면 `editable_entry`와 같은 오류.
    pub(crate) fn editable_work(&self, entry: &RepoEntry, store: &Store) -> Result<Work, AppError> {
        let work = self.work(entry, store)?;
        if work.editable {
            return Ok(work);
        }
        if let Some(base) = work.base
            && let ManifestFormat::Newer(_) = manifest_format(store, base)?
        {
            return Err(AppError::NeedsAppUpdate);
        }
        Err(AppError::ReadOnly {
            key: entry.key.clone(),
        })
    }

    pub(crate) fn history_flags(&self, key: &str, work: &Work) -> (bool, bool) {
        lock(&self.history)
            .get(&history_key(key, &work.branch))
            .map(|h| (!h.undo.is_empty(), !h.redo.is_empty()))
            .unwrap_or((false, false))
    }

    /// 편집이 끝났다. 직전의 초안(`prev`)과 지금의 가져온 기본 브랜치(편집은 바꾸지 않는다)를 실행 취소
    /// 목록에 넣고 다시 실행 목록을 비운다.
    pub(crate) fn push_history(
        &self,
        key: &str,
        store: &Store,
        work: &Work,
        prev: Option<Oid>,
    ) -> Result<(), AppError> {
        let brought = store.tip(&brought_ref(&work.branch))?;
        self.push_mark(
            key,
            work,
            Mark {
                draft: prev,
                brought,
            },
        );
        Ok(())
    }

    /// 직전의 상태 `prev`를 실행 취소 목록에 넣고 다시 실행 목록을 비운다.
    pub(crate) fn push_mark(&self, key: &str, work: &Work, prev: Mark) {
        let mut all = lock(&self.history);
        let h = all.entry(history_key(key, &work.branch)).or_default();
        h.redo.clear();
        push_capped(&mut h.undo, prev);
    }

    /// 그 브랜치의 실행 취소 목록을 버린다.
    pub(crate) fn forget_branch_history(&self, key: &str, branch: &str) {
        lock(&self.history).remove(&history_key(key, branch));
    }

    /// 색인이 작업 커밋을 가리키게 한다(이미 그러면 아무것도 하지 않는다).
    pub(crate) fn ensure_synced(
        &self,
        key: &str,
        store: &Store,
        work: &Work,
    ) -> Result<(), AppError> {
        let Some(tip) = work.tip(store)? else {
            return Ok(());
        };
        if self.index().indexed_commit(key)?.as_deref() == Some(tip.to_string().as_str()) {
            return Ok(());
        }
        self.index().sync(key, store, tip)?;
        Ok(())
    }

    /// 브랜치의 초안 ref를 `target`으로 옮기고 색인을 맞춘다. `target`의 트리가 바탕(`main`)과 같으면
    /// 초안을 지운다. 색인이 실패하면 ref를 `prev`로 되돌린다. 되돌리기도 실패하면 두 오류를 함께
    /// `Internal`로 낸다.
    pub(crate) fn set_draft(
        &self,
        key: &str,
        store: &Store,
        work: &Work,
        main: Oid,
        target: Option<Oid>,
        prev: Option<Oid>,
    ) -> Result<(), AppError> {
        let draft_ref = work.draft_ref.as_str();
        let target = match target {
            Some(t) if store.tree_of(t)? == store.tree_of(main)? => None,
            other => other,
        };
        match target {
            Some(t) => store.force_ref(draft_ref, t)?,
            None => store.delete_ref(draft_ref)?,
        }
        if let Err(e) = self.index().sync(key, store, target.unwrap_or(main)) {
            let restored = match prev {
                Some(p) => store.force_ref(draft_ref, p),
                None => store.delete_ref(draft_ref),
            };
            return Err(match restored {
                Ok(()) => e.into(),
                Err(r) => internal(format!("색인 동기화 실패: {e}; 초안 되돌리기도 실패: {r}")),
            });
        }
        Ok(())
    }

    /// 초안의 트리가 바탕과 같으면(저장 지점을 만들다 멈춘 흔적) 초안 ref를 지우고 색인을 바탕에 맞춘다.
    /// 지웠으면 `true`. 호출하는 쪽이 `edit_lock`을 잡고 있거나 아직 다른 일이 없는 때여야 한다.
    pub(crate) fn drop_redundant_draft(
        &self,
        key: &str,
        store: &Store,
        work: &Work,
    ) -> Result<bool, AppError> {
        let (Some(draft), Some(main)) = (store.tip(&work.draft_ref)?, work.base) else {
            return Ok(false);
        };
        if store.tree_of(draft)? != store.tree_of(main)? {
            return Ok(false);
        }
        self.set_draft(key, store, work, main, Some(draft), Some(draft))?;
        Ok(true)
    }

    /// 마지막 편집을 되돌린다. 할 것이 없으면 `changed: false`.
    pub fn undo(&self, key: &str) -> Result<EditOutcome, AppError> {
        self.step(key, false)
    }

    /// 되돌린 편집을 다시 한다. 할 것이 없으면 `changed: false`.
    pub fn redo(&self, key: &str) -> Result<EditOutcome, AppError> {
        self.step(key, true)
    }

    fn step(&self, key: &str, redo: bool) -> Result<EditOutcome, AppError> {
        self.editable_entry(key)?;
        let edit_lock = self.edit_lock(key);
        let _serial = lock(&edit_lock);
        // 기다리는 사이 지금 브랜치가 바뀌었을 수 있어 잠금을 잡은 뒤 다시 읽는다.
        let entry = self.entry(key)?;
        let store = Store::open(&self.entry_path(&entry)?)?;
        let work = self.editable_work(&entry, &store)?;
        let main = work.base()?;
        self.ensure_synced(key, &store, &work)?;
        let hkey = history_key(key, &work.branch);
        let target = {
            let all = lock(&self.history);
            all.get(&hkey)
                .and_then(|h| if redo { h.redo.last() } else { h.undo.last() }.copied())
        };
        let Some(target) = target else {
            return self.outcome(key, &store, &work, None, false);
        };
        if let Err(e) = [target.draft, target.brought]
            .into_iter()
            .flatten()
            .try_for_each(|c| store.tree_of(c).map(|_| ()))
        {
            lock(&self.history).remove(&hkey);
            return Err(internal(format!("실행 취소 지점을 읽지 못했습니다: {e}")));
        }
        let brought_ref = brought_ref(&work.branch);
        let cur = Mark {
            draft: store.tip(&work.draft_ref)?,
            brought: store.tip(&brought_ref)?,
        };
        set_or_delete(&store, &brought_ref, target.brought)?;
        if let Err(e) = self.set_draft(key, &store, &work, main, target.draft, cur.draft) {
            return Err(match set_or_delete(&store, &brought_ref, cur.brought) {
                Ok(()) => e,
                Err(r) => internal(format!("{e}; 가져온 기본 브랜치 되돌리기도 실패: {r}")),
            });
        }
        {
            let mut all = lock(&self.history);
            let h = all.entry(hkey).or_default();
            let (from, to) = if redo {
                (&mut h.redo, &mut h.undo)
            } else {
                (&mut h.undo, &mut h.redo)
            };
            from.pop();
            push_capped(to, cur);
        }
        self.outcome(key, &store, &work, None, true)
    }

    /// 지금 브랜치의 초안을 그 브랜치의 새 저장 지점으로 만든다. 바뀐 것이 없으면 아무것도 하지 않고 `false`.
    /// 저장 지점은 연동되지 않은 저장소에서만 만든다(연동된 저장소의 브랜치는 게시가 옮긴다). 아니면 `ReadOnly`.
    /// `refs/aalib/brought/<b>`가 있고 아직 바탕의 조상이 아니면 그것을 둘째 부모로 삼고(초안이 없어도
    /// 만든다) 지운다.
    pub fn save_point(&self, key: &str, message: &str) -> Result<bool, AppError> {
        let entry = self.entry(key)?;
        if entry.linked() {
            return Err(AppError::ReadOnly { key: key.into() });
        }
        let message = message.trim();
        if message.is_empty() {
            return Err(AppError::InvalidName);
        }
        let edit_lock = self.edit_lock(key);
        let _serial = lock(&edit_lock);
        // 기다리는 사이 지금 브랜치가 바뀌었을 수 있어 잠금을 잡은 뒤 다시 읽는다.
        let entry = self.entry(key)?;
        let store = Store::open(&self.entry_path(&entry)?)?;
        let work = self.editable_work(&entry, &store)?;
        let main = work.base()?;
        self.ensure_synced(key, &store, &work)?;
        let brought_ref = brought_ref(&work.branch);
        let brought = crate::publish::second_parent(&store, store.tip(&brought_ref)?, main)?;
        // 내용이 바탕과 같은 초안은 저장할 것이 없는 것과 같다. 가져온 기본 브랜치가 있으면 그래도 만든다.
        let draft = if self.drop_redundant_draft(key, &store, &work)? {
            None
        } else {
            store.tip(&work.draft_ref)?
        };
        if draft.is_none() && brought.is_none() {
            return Ok(false);
        }
        let parents: Vec<Oid> = std::iter::once(main).chain(brought).collect();
        let commit = store.commit_changes(
            draft.unwrap_or(main),
            &parents,
            &[],
            &local_signature(),
            message,
        )?;
        let moved = store
            .force_ref(&work.base_ref, commit)
            .and_then(|()| store.delete_ref(&work.draft_ref));
        let synced = match moved {
            Ok(()) => self
                .index()
                .sync(key, &store, commit)
                .map(|_| ())
                .map_err(|e| e.to_string()),
            Err(e) => Err(e.to_string()),
        };
        if let Err(first) = synced {
            let restored = store
                .force_ref(&work.base_ref, main)
                .and_then(|()| match draft {
                    Some(d) => store.force_ref(&work.draft_ref, d),
                    None => store.delete_ref(&work.draft_ref),
                });
            return Err(match restored {
                Ok(()) => internal(first),
                Err(r) => internal(format!(
                    "저장 지점 만들기 실패: {first}; 되돌리기도 실패: {r}"
                )),
            });
        }
        self.forget_branch_history(key, &work.branch);
        // 가져온 것은 이제 저장 지점의 조상이다. 지우지 못해도 저장은 끝났다: 다음 저장 지점은 이미 조상인
        // 그것을 부모로 삼지 않는다.
        let _ = store.delete_ref(&brought_ref);
        Ok(true)
    }
}

/// `target`이 있으면 ref를 그리로 옮기고, 없으면 지운다.
pub(crate) fn set_or_delete(
    store: &Store,
    name: &str,
    target: Option<Oid>,
) -> Result<(), AppError> {
    match target {
        Some(t) => store.force_ref(name, t)?,
        None => store.delete_ref(name)?,
    }
    Ok(())
}

fn push_capped(stack: &mut Vec<Mark>, state: Mark) {
    stack.push(state);
    if stack.len() > MAX_UNDO {
        stack.remove(0);
    }
}
