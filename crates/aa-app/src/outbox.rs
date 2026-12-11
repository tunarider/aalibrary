//! 보낸 제안의 기록(`proposals.json`, 형식 2)과 제안으로 보내기 전의 확인.
//!
//! GitHub에 제안을 열고 상태를 묻는 것은 셸이 한다. 여기서는 보내기 전에 보여 줄 것(`proposal_preview`),
//! 제안을 열 때 쓸 값(`proposal_head`), 보낸 뒤의 기록(`record_sent`, `settle_sent`), 기다리는 제안이
//! 기본 브랜치와 겹치는 것(`sent_overlap`)을 맡는다. 기록은 저장소와 브랜치마다 가장 최근 것 하나다.

use crate::error::AppError;
use crate::library::{Library, Work, internal, lock};
use crate::pending::partial_snapshots;
use crate::publish::merge_onto;
use crate::refs::{brought_ref, head_ref};
use crate::registry::RepoEntry;
use crate::view::{
    BranchProposal, ConflictView, Place, ProposalHead, ProposalPreview, SentProposal, SentState,
    SummaryView,
};
use aa_git::{Oid, Store};
use aa_merge::Choices;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

const VERSION: u32 = 2;
/// 메시지의 첫 줄이 비었을 때의 제목.
const DEFAULT_TITLE: &str = "AA 서고에서 보낸 제안";
const TITLE_CHARS: usize = 72;

/// 제목은 메시지의 첫 줄(72자까지), 본문은 메시지 전체. 둘 다 앞뒤 공백을 뗀다.
fn title_and_body(message: &str) -> (String, String) {
    let body = message.trim().to_string();
    let first = body.lines().next().unwrap_or("").trim();
    let title = if first.is_empty() {
        DEFAULT_TITLE.to_string()
    } else {
        first.chars().take(TITLE_CHARS).collect()
    };
    (title, body)
}

#[derive(Deserialize)]
struct Header {
    version: u32,
}

#[derive(Serialize, Deserialize)]
struct FileData {
    version: u32,
    proposals: Vec<SentProposal>,
}

/// `proposals.json`. 바꿀 때마다 바로 쓰고, 쓰기에 성공한 뒤에만 메모리를 바꾼다.
pub(crate) struct Outbox {
    path: PathBuf,
    proposals: Vec<SentProposal>,
}

impl Outbox {
    /// 파일이 없으면 빈 기록. 해석할 수 없으면(형식이 다른 것 포함) `proposals.json.broken-<유닉스 초>`로
    /// 옮겨 두고 빈 기록으로 시작한다. 더 새로운 형식이면 `Internal`이고 파일은 그대로 둔다.
    pub(crate) fn load(path: &Path) -> Result<Outbox, AppError> {
        let empty = || Outbox {
            path: path.to_path_buf(),
            proposals: Vec::new(),
        };
        let bytes = match std::fs::read(path) {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(empty()),
            Err(e) => return Err(internal(e)),
        };
        if let Ok(header) = serde_json::from_slice::<Header>(&bytes)
            && header.version > VERSION
        {
            return Err(internal(format!(
                "proposals.json 형식 {}은(는) 너무 새롭습니다",
                header.version
            )));
        }
        match serde_json::from_slice::<FileData>(&bytes) {
            Ok(data) if data.version == VERSION => Ok(Outbox {
                path: path.to_path_buf(),
                proposals: data.proposals,
            }),
            _ => {
                crate::settings::move_aside(path)?;
                Ok(empty())
            }
        }
    }

    fn get(&self, key: &str, branch: &str) -> Option<&SentProposal> {
        self.proposals
            .iter()
            .find(|p| p.key == key && p.branch == branch)
    }

    /// 같은 저장소와 브랜치의 기록을 `p`로 바꾼다(없으면 더한다).
    fn put(&mut self, p: SentProposal) -> Result<(), AppError> {
        let mut next = self.proposals.clone();
        next.retain(|q| !(q.key == p.key && q.branch == p.branch));
        next.push(p);
        self.commit(next)
    }

    /// 상태나 답변이 바뀌었으면 쓰고 `true`. 기록이 없으면 `false`.
    fn settle(
        &mut self,
        key: &str,
        branch: &str,
        state: SentState,
        reply: Option<String>,
    ) -> Result<bool, AppError> {
        let mut next = self.proposals.clone();
        let Some(p) = next.iter_mut().find(|p| p.key == key && p.branch == branch) else {
            return Ok(false);
        };
        if p.state == state && p.reply == reply {
            return Ok(false);
        }
        p.state = state;
        p.reply = reply;
        self.commit(next)?;
        Ok(true)
    }

    /// `gone`이 참인 기록을 지운다. 지울 것이 없으면 파일을 건드리지 않는다.
    fn remove_where(&mut self, gone: impl Fn(&SentProposal) -> bool) -> Result<(), AppError> {
        if !self.proposals.iter().any(&gone) {
            return Ok(());
        }
        let next = self
            .proposals
            .iter()
            .filter(|p| !gone(p))
            .cloned()
            .collect();
        self.commit(next)
    }

    fn commit(&mut self, next: Vec<SentProposal>) -> Result<(), AppError> {
        let data = FileData {
            version: VERSION,
            proposals: next,
        };
        // 같은 폴더의 임시 파일에 쓴 뒤 이름을 바꿔 덮는다.
        crate::settings::save_settings(
            &self.path,
            &serde_json::to_value(&data).map_err(internal)?,
        )?;
        self.proposals = data.proposals;
        Ok(())
    }
}

fn view_of(p: &SentProposal) -> BranchProposal {
    BranchProposal {
        number: p.number,
        state: p.state,
        url: p.url.clone(),
        reply: p.reply.clone(),
    }
}

/// 기본 브랜치(`default_tip`)에서 브랜치의 끝(`tip`)이 갈라진 곳. 가져온 기본 브랜치(`brought`)가 기본
/// 브랜치에 들어 있으면 다음 게시가 그것을 둘째 부모로 삼으므로, 갈라진 곳은 그것까지 앞으로 온다.
fn fork_point(
    store: &Store,
    default_tip: Option<Oid>,
    tip: Oid,
    brought: Option<Oid>,
) -> Result<Option<Oid>, AppError> {
    let Some(default_tip) = default_tip else {
        return Ok(None);
    };
    let point = store.merge_base(default_tip, tip)?;
    let Some(b) = brought else {
        return Ok(point);
    };
    if store.merge_base(b, default_tip)? != Some(b) {
        return Ok(point);
    }
    Ok(match point {
        // 갈라진 곳이 이미 가져온 것보다 뒤에 있다.
        Some(p) if store.merge_base(p, b)? != Some(p) => Some(p),
        _ => Some(b),
    })
}

impl Library {
    /// 제안으로 보낼 수 있는 브랜치: 게시할 수 있는 내 브랜치이고 기본 브랜치가 아니어야 한다(`ReadOnly`).
    fn proposable(&self, entry: &RepoEntry, store: &Store) -> Result<Work, AppError> {
        let work = self.publishable(entry, store)?;
        if work.branch == entry.default_branch {
            return Err(AppError::ReadOnly {
                key: entry.key.clone(),
            });
        }
        Ok(work)
    }

    /// 그 브랜치에서 보낸 제안의 기록을 화면의 모양으로.
    fn branch_proposal(&self, key: &str, branch: &str) -> Option<BranchProposal> {
        lock(&self.outbox).get(key, branch).map(view_of)
    }

    /// 그 저장소의 브랜치마다 보낸 제안. `branches`가 쓴다.
    pub(crate) fn branch_proposals(&self, key: &str) -> HashMap<String, BranchProposal> {
        lock(&self.outbox)
            .proposals
            .iter()
            .filter(|p| p.key == key)
            .map(|p| (p.branch.clone(), view_of(p)))
            .collect()
    }

    /// 지금 브랜치를 제안으로 보내기 전에 보여 줄 것. 게시 미리보기처럼 올릴 곳의 같은 브랜치를 받아 본다
    /// (ref는 `INCOMING_REF`만 바뀐다). 기본 브랜치나 남의 브랜치는 `ReadOnly`.
    pub fn proposal_preview(&self, key: &str) -> Result<ProposalPreview, AppError> {
        self.publishable_entry(key)?;
        let edit_lock = self.edit_lock(key);
        let _serial = lock(&edit_lock);
        let entry = self.entry(key)?;
        let store = Store::open(&self.entry_path(&entry)?)?;
        let work = self.proposable(&entry, &store)?;
        let publish = Some(self.preview_locked(&entry, &store, &work)?).filter(|p| p.publishes);
        let tip = match work.tip(&store)? {
            Some(t) => t,
            None => work.base()?,
        };
        let brought = store.tip(&brought_ref(&work.branch))?;
        let default_tip = self.default_tip(&entry, &store)?;
        let since = fork_point(&store, default_tip, tip, brought)?;
        let (old, new) = partial_snapshots(&store, since, tip)?;
        let diff = SummaryView::from(aa_merge::summarize(&aa_merge::diff(&old, &new)));
        let behind = crate::branch::behind_count(&store, default_tip, brought.or(work.base))?;
        let open = self
            .branch_proposal(key, &work.branch)
            .filter(|p| p.state == SentState::Open);
        Ok(ProposalPreview {
            place: self.place(&entry),
            publish,
            diff,
            behind,
            open,
        })
    }

    /// 게시를 마친 뒤 부른다. 내 브랜치이고, 원격에 있고, 게시하지 않은 변경이 없고, 기본 브랜치와 트리가
    /// 다르고, 기본 브랜치에 아직 들지 않은 제 커밋이 있어야 한다.
    ///
    /// 기본 브랜치나 남의 브랜치는 `ReadOnly`, 기본 브랜치와 트리가 같거나 브랜치의 끝이 기본 브랜치의
    /// 조상(또는 같은 커밋)이면 `NothingToSend`, 원격에 없거나
    /// 게시하지 않은 변경(초안이나 가져온 기본 브랜치)이 남았으면 `Internal`(셸이 먼저 게시한다).
    pub fn proposal_head(&self, key: &str, message: &str) -> Result<ProposalHead, AppError> {
        self.proposal_head_inner(key, None, message)
    }

    /// `proposal_head`와 같지만 지금 브랜치가 `branch`일 때만. 잠금을 잡은 뒤의 지금 브랜치가 다르면
    /// `BranchChanged`.
    pub fn proposal_head_for(
        &self,
        key: &str,
        branch: &str,
        message: &str,
    ) -> Result<ProposalHead, AppError> {
        self.proposal_head_inner(key, Some(branch), message)
    }

    fn proposal_head_inner(
        &self,
        key: &str,
        branch: Option<&str>,
        message: &str,
    ) -> Result<ProposalHead, AppError> {
        self.publishable_entry(key)?;
        let edit_lock = self.edit_lock(key);
        let _serial = lock(&edit_lock);
        let entry = self.entry(key)?;
        if branch.is_some_and(|b| b != entry.current) {
            return Err(AppError::BranchChanged);
        }
        let store = Store::open(&self.entry_path(&entry)?)?;
        let work = self.proposable(&entry, &store)?;
        let remote = match self.remote_of(&entry, &work.branch) {
            Some(r) => store.tip(&r)?,
            None => None,
        };
        let remote = remote.ok_or_else(|| internal("브랜치가 아직 원격에 없습니다"))?;
        let base = work.base()?;
        let unpublished = store.tip(&brought_ref(&work.branch))?.is_some()
            || match store.tip(&work.draft_ref)? {
                Some(d) => store.tree_of(d)? != store.tree_of(base)?,
                None => false,
            };
        if unpublished {
            return Err(internal("게시하지 않은 변경이 남아 있습니다"));
        }
        // 기본 브랜치와 트리가 같거나, 브랜치의 끝이 기본 브랜치에 이미 들어 있으면(제 것이 없다) 보낼 것이 없다.
        if let Some(d) = self.default_tip(&entry, &store)?
            && (store.tree_of(d)? == store.tree_of(remote)? || store.is_ancestor(remote, d)?)
        {
            return Err(AppError::NothingToSend);
        }
        let head_owner = match self.place(&entry) {
            Place::Fork => {
                let fork = entry.fork.as_deref().ok_or(AppError::CopyNeeded)?;
                crate::address::parse_address(fork)
                    .map_err(|_| internal("목록의 사본 주소가 올바르지 않습니다"))?
                    .owner
            }
            Place::Origin => entry.owner.clone(),
            Place::Local => return Err(AppError::ReadOnly { key: key.into() }),
        };
        let (title, body) = title_and_body(message);
        Ok(ProposalHead {
            branch: work.branch,
            base: entry.default_branch,
            head_owner,
            title,
            body,
        })
    }

    /// 보낸 제안을 적는다. 같은 저장소와 브랜치의 기록은 이것으로 바뀐다. 모르는 저장소면 `UnknownRepo`.
    pub fn record_sent(&self, p: SentProposal) -> Result<(), AppError> {
        // 기록의 잠금을 잡은 채 저장소를 확인한다. 해제는 목록에서 뺀 뒤 기록을 지우므로, 해제한 저장소의
        // 기록이 남지 않는다.
        let mut outbox = lock(&self.outbox);
        self.entry(&p.key)?;
        outbox.put(p)
    }

    /// 보낸 때의 역순.
    pub fn sent(&self) -> Vec<SentProposal> {
        let mut out = lock(&self.outbox).proposals.clone();
        out.sort_by(|a, b| b.sent_at.cmp(&a.sent_at));
        out
    }

    /// 상태나 답변이 바뀌었으면 true.
    pub fn settle_sent(
        &self,
        key: &str,
        branch: &str,
        state: SentState,
        reply: Option<String>,
    ) -> Result<bool, AppError> {
        lock(&self.outbox).settle(key, branch, state, reply)
    }

    /// 기다리는 제안이 기본 브랜치의 지금 모습과 겹치는 항목.
    ///
    /// 제안의 내용은 원격에 올라간 그 브랜치(없으면 `refs/heads/<b>`)다. 기본 브랜치와 갈라진 곳을 공통
    /// 조상으로 합쳐 보고 겹친 것을 낸다. 해결(`resolution`)은 기본 브랜치를 게시된 쪽으로 본 기본값이다.
    /// 목록에 없는 브랜치는 `UnknownBranch`. 기본 브랜치가 비었거나 공통 조상이 없으면 빈 목록.
    pub fn sent_overlap(&self, key: &str, branch: &str) -> Result<Vec<ConflictView>, AppError> {
        self.entry(key)?;
        let edit_lock = self.edit_lock(key);
        let _serial = lock(&edit_lock);
        let entry = self.entry(key)?;
        let store = Store::open(&self.entry_path(&entry)?)?;
        let unknown = || AppError::UnknownBranch {
            key: key.into(),
            branch: branch.into(),
        };
        // 대소문자나 조합형만 다른 이름은 다른 브랜치의 ref 파일을 가리킬 수 있어 받지 않는다.
        if !crate::branch::listed(&store, &entry, branch)? {
            return Err(unknown());
        }
        let remote = match self.remote_of(&entry, branch) {
            Some(r) => store.tip(&r)?,
            None => None,
        };
        let tip = match remote {
            Some(t) => t,
            None => store.tip(&head_ref(branch))?.ok_or_else(unknown)?,
        };
        let Some(default_tip) = self.default_tip(&entry, &store)? else {
            return Ok(Vec::new());
        };
        let Some(ancestor) = store.merge_base(default_tip, tip)? else {
            return Ok(Vec::new());
        };
        // 한쪽이 갈라진 뒤 그대로면 겹칠 것이 없다.
        if ancestor == default_tip || ancestor == tip {
            return Ok(Vec::new());
        }
        let plan = merge_onto(&store, ancestor, default_tip, tip, &Choices::new())?;
        Ok(plan.conflict_views())
    }

    /// 그 저장소의 기록을 모두 지운다(해제, 처음 게시로 키가 바뀔 때).
    pub(crate) fn forget_sent(&self, key: &str) -> Result<(), AppError> {
        lock(&self.outbox).remove_where(|p| p.key == key)
    }

    /// 그 브랜치의 기록을 지운다(브랜치를 지울 때).
    pub(crate) fn forget_branch_sent(&self, key: &str, branch: &str) -> Result<(), AppError> {
        lock(&self.outbox).remove_where(|p| p.key == key && p.branch == branch)
    }

    /// 그 브랜치의 기록이 끝난(열려 있지 않은) 것이면 지운다(같은 이름의 브랜치를 새로 만들 때).
    pub(crate) fn forget_settled_branch_sent(
        &self,
        key: &str,
        branch: &str,
    ) -> Result<(), AppError> {
        lock(&self.outbox)
            .remove_where(|p| p.key == key && p.branch == branch && p.state != SentState::Open)
    }

    /// 그 브랜치의 기록이 열려 있으면 거둔 것으로 적는다(답변은 그대로). GitHub에서 브랜치를 지우면 제안이
    /// 닫히므로, 나중의 확인이 그것을 거절된 것으로 읽지 않게 한다.
    pub(crate) fn withdraw_branch_sent(&self, key: &str, branch: &str) -> Result<(), AppError> {
        let mut outbox = lock(&self.outbox);
        let reply = match outbox.get(key, branch) {
            Some(p) if p.state == SentState::Open => p.reply.clone(),
            _ => return Ok(()),
        };
        outbox.settle(key, branch, SentState::Withdrawn, reply)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn record(key: &str, branch: &str) -> SentProposal {
        SentProposal {
            key: key.into(),
            branch: branch.into(),
            number: 1,
            title: "제목".into(),
            sent_at: 10,
            target_owner: "other".into(),
            target_name: "aa".into(),
            state: SentState::Open,
            url: "https://github.com/other/aa/pull/1".into(),
            reply: None,
        }
    }

    #[test]
    fn unreadable_file_is_moved_aside() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("proposals.json");
        std::fs::write(&path, r#"{"version":1,"proposals":[{"id":"x"}]}"#).unwrap();
        let outbox = Outbox::load(&path).unwrap();
        assert!(outbox.proposals.is_empty());
        assert!(!path.exists());
        let moved = std::fs::read_dir(dir.path()).unwrap().flatten().any(|e| {
            e.file_name()
                .to_string_lossy()
                .starts_with("proposals.json.broken-")
        });
        assert!(moved);
    }

    #[test]
    fn removing_nothing_does_not_write() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("proposals.json");
        let mut outbox = Outbox::load(&path).unwrap();
        outbox.remove_where(|_| true).unwrap();
        assert!(!path.exists());
        outbox.put(record("a/b", "x")).unwrap();
        outbox.remove_where(|p| p.branch == "y").unwrap();
        assert_eq!(Outbox::load(&path).unwrap().proposals.len(), 1);
    }

    #[test]
    fn title_is_the_first_line() {
        assert_eq!(
            title_and_body("  첫 줄  \n둘째 줄\n"),
            ("첫 줄".to_string(), "첫 줄  \n둘째 줄".to_string())
        );
    }
}
