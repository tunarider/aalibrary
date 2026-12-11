//! 기본 브랜치의 변경 가져오기.
//!
//! 기본 브랜치의 지금 모습(`D`)을 지금 브랜치의 작업 커밋과 합쳐 게시하지 않은 변경(초안)으로 남기고,
//! 합쳐 넣은 `D`를 `refs/aalib/brought/<b>`에 적는다. 다음 게시나 저장 지점이 그것을 둘째 부모로 쓰고 지운다.
//! 이 ref를 쓰는 곳은 여기뿐이고, 게시가 편집 잠금 아래에서 한 번 읽으므로 여기서도 편집 잠금 아래에서 쓴다.

use crate::draft::{Mark, set_or_delete};
use crate::error::AppError;
use crate::library::{Library, internal, lock};
use crate::local::local_signature;
use crate::publish::merge_onto;
use crate::refs::brought_ref;
use crate::view::BringOutcome;
use aa_git::Store;
use aa_merge::Choices;

impl Library {
    /// 기본 브랜치의 지금 모습을 지금 브랜치에 합쳐 게시하지 않은 변경으로 남긴다. 네트워크를 쓰지 않는다.
    ///
    /// 지금 브랜치가 기본 브랜치거나 고칠 수 없으면 `ReadOnly`(바탕의 형식이 새것이면 `NeedsAppUpdate`).
    /// 기본 브랜치의 끝은 뒤처진 수(`behind`)와 같은 규칙으로 정한다. 공통 조상이 없으면 `RemoteReplaced`,
    /// 이미 가져왔거나 기본 브랜치가 그대로면 `changed: false`. 겹친 것은 기본값으로 풀고 알린다.
    /// 실행 취소 목록에 한 단계로 들어간다(되돌리면 가져온 기본 브랜치도 앞의 값으로 돌아간다).
    pub fn bring_default(&self, key: &str) -> Result<BringOutcome, AppError> {
        let _guard = self.begin(key)?;
        let edit_lock = self.edit_lock(key);
        let _serial = lock(&edit_lock);
        let entry = self.entry(key)?;
        let store = Store::open(&self.entry_path(&entry)?)?;
        if entry.current == entry.default_branch {
            return Err(AppError::ReadOnly { key: key.into() });
        }
        let work = self.editable_work(&entry, &store)?;
        let base = work.base()?;
        let unchanged = || BringOutcome {
            changed: false,
            conflicts: Vec::new(),
        };
        let Some(d) = self.default_tip(&entry, &store)? else {
            return Ok(unchanged());
        };
        let brought_ref = brought_ref(&work.branch);
        let brought = store.tip(&brought_ref)?;
        let ancestor = store
            .merge_base(brought.unwrap_or(base), d)?
            .ok_or(AppError::RemoteReplaced)?;
        if ancestor == d {
            return Ok(unchanged());
        }
        self.ensure_synced(key, &store, &work)?;
        let tip = work.tip(&store)?.unwrap_or(base);
        let plan = merge_onto(&store, ancestor, d, tip, &Choices::new())?;
        let commit =
            store.commit_changes(d, &[base], &plan.changes()?, &local_signature(), "draft")?;
        let prev = Mark {
            draft: store.tip(&work.draft_ref)?,
            brought,
        };
        store.force_ref(&brought_ref, d)?;
        // 색인이 실패하면 set_draft가 초안을 되돌리고, 가져온 기본 브랜치는 여기서 되돌린다.
        if let Err(e) = self.set_draft(key, &store, &work, base, Some(commit), prev.draft) {
            return Err(match set_or_delete(&store, &brought_ref, brought) {
                Ok(()) => e,
                Err(r) => internal(format!("{e}; 가져온 기본 브랜치 되돌리기도 실패: {r}")),
            });
        }
        self.push_mark(key, &work, prev);
        Ok(BringOutcome {
            changed: true,
            conflicts: plan.conflict_views(),
        })
    }
}
