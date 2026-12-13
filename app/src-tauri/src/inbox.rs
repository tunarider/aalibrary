//! 받은 제안: 목록 확인, 검토 열기, 수락, 거절.
//! REST를 부르는 동안 `Library`의 잠금을 잡지 않는다. 토큰은 오류 값, 로그, 주소 어디에도 싣지 않는다.

use crate::access::{Checked, recheck};
use crate::account::{Accounts, api_error};
use crate::copy::InFlight;
use crate::outbox::client;
use crate::publish::{drawer_credentials, on_lib};
use aa_app::{AppError, Choice, ChoiceKey, Incoming, Library, ReviewView};
use serde::Serialize;
use std::sync::Arc;

/// 수락 명령이 화면에 돌려주는 값.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AcceptResult {
    /// 합치며 겹친 것의 수.
    pub conflicts: usize,
    /// 수락은 됐지만 답변을 남기지 못했다.
    pub reply_failed: bool,
}

/// 거절 명령이 화면에 돌려주는 값.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeclineResult {
    /// 거절은 됐지만 답변을 남기지 못했다.
    pub reply_failed: bool,
}

/// 받은 제안을 볼 저장소.
struct Target {
    owner: String,
    name: String,
    default_branch: String,
}

/// 받은 제안을 볼 수 있는 저장소(연동돼 있고 주인이 나이거나 쓸 권한이 확인됨)면 그 주소. 아니면 `NoPermission`.
async fn target(lib: &Arc<Library>, key: &str) -> Result<Target, AppError> {
    let k = key.to_string();
    let info = on_lib(lib, move |l| l.repo_info_of(&k)).await?;
    if !(info.linked && info.can_push) {
        return Err(AppError::NoPermission);
    }
    Ok(Target {
        owner: info.owner,
        name: info.name,
        default_branch: info.default_branch,
    })
}

/// 목록에서 빼고 받아 둔 내용을 지운다. 실패해도 오류를 내지 않는다(다음 확인이 목록을 맞춘다).
async fn forget(lib: &Arc<Library>, key: &str, number: u64) {
    let k = key.to_string();
    let _ = on_lib(lib, move |l| l.drop_incoming(&k, number)).await;
}

/// 받은 제안의 목록을 GitHub에서 받아 적고 그 수를 돌려준다. 기본 브랜치로 온 열린 제안만 센다.
/// 주인이 나이거나 쓸 권한이 확인된 저장소만 묻는다. 아니면 묻지 않고 남은 목록을 비운다(0).
pub async fn check(
    lib: &Arc<Library>,
    accounts: &Arc<Accounts>,
    key: &str,
) -> Result<usize, AppError> {
    read_inbox(lib, accounts, key, None).await
}

/// `check`와 같되, `accepted`가 있으면(방금 수락한 번호) GitHub의 답에서 그 번호와, 이 컴퓨터가 받아 둔
/// 기본 브랜치에 이미 들어 있는 끝의 제안을 뺀다. 수락 직후의 답은 낡아서 방금 합친 제안을 아직 열린 것으로
/// 돌려줄 수 있기 때문이다. 평소의 `check`는 거르지 않는다(이미 품은 제안도 열려 있으면 보인다).
async fn read_inbox(
    lib: &Arc<Library>,
    accounts: &Arc<Accounts>,
    key: &str,
    accepted: Option<u64>,
) -> Result<usize, AppError> {
    let t = match target(lib, key).await {
        Ok(t) => t,
        Err(AppError::NoPermission) => {
            let k = key.to_string();
            on_lib(lib, move |l| l.set_inbox(&k, Vec::new())).await?;
            return Ok(0);
        }
        Err(e) => return Err(e),
    };
    let creds = drawer_credentials(lib, accounts).await?;
    let pulls = client(accounts, &creds)
        .open_pulls(&t.owner, &t.name)
        .await
        .map_err(api_error)?;
    let pulls: Vec<_> = pulls
        .into_iter()
        .filter(|p| p.base_ref == t.default_branch && Some(p.number) != accepted)
        .collect();
    let keep = if accepted.is_some() {
        let (k, heads) = (
            key.to_string(),
            pulls.iter().map(|p| p.head_sha.clone()).collect::<Vec<_>>(),
        );
        // 읽을 수 없으면 거르지 않는다(다음 확인이 맞춘다).
        on_lib(lib, move |l| l.included_in_default(&k, &heads))
            .await
            .unwrap_or_else(|_| vec![false; pulls.len()])
    } else {
        vec![false; pulls.len()]
    };
    let items: Vec<Incoming> = pulls
        .into_iter()
        .zip(keep)
        .filter(|(_, included)| !included)
        .map(|(p, _)| Incoming {
            number: p.number,
            title: p.title,
            mine: p.author.eq_ignore_ascii_case(&creds.login),
            author: p.author,
            created_at: p.created_at,
            body: p.body,
            head_sha: p.head_sha,
            url: p.html_url,
            unreadable: false,
        })
        .collect();
    let count = items.len();
    let k = key.to_string();
    on_lib(lib, move |l| l.set_inbox(&k, items)).await?;
    Ok(count)
}

/// 받은 제안의 검토를 연다: 상태와 끝을 다시 읽고(닫혔으면 목록에서 빼고 `ProposalClosed`), 내용을 받아
/// 고른 해결 없이 합쳐 본다. 앱이 읽을 수 없는 내용이면(`NotAaRepo`, `NeedsAppUpdate`) 그렇게 적고 그 오류.
pub async fn open(
    lib: &Arc<Library>,
    accounts: &Arc<Accounts>,
    key: &str,
    number: u64,
) -> Result<ReviewView, AppError> {
    let t = match target(lib, key).await {
        Ok(t) => t,
        Err(AppError::NoPermission) => return open_sent(lib, accounts, key, number).await,
        Err(e) => return Err(e),
    };
    let creds = drawer_credentials(lib, accounts).await?;
    let pull = client(accounts, &creds)
        .pull(&t.owner, &t.name, number)
        .await
        .map_err(api_error)?;
    if pull.state != "open" {
        // 내가 보낸 제안이면 끝난 뒤에도 보기만 할 수 있다.
        let k = key.to_string();
        if on_lib(lib, move |l| Ok(l.sent_here(&k, number))).await? {
            return view_sent(lib, key, number, pull.head_sha, creds.token()).await;
        }
        forget(lib, key, number).await;
        return Err(AppError::ProposalClosed);
    }
    let (k, token) = (key.to_string(), creds.token().to_string());
    let result = on_lib(lib, move |l| {
        l.fetch_incoming(&k, number, &pull.head_sha, Some(&token))?;
        l.review(&k, number, &[])
    })
    .await;
    match result {
        Err(e @ (AppError::NotAaRepo | AppError::NeedsAppUpdate)) => {
            let k = key.to_string();
            let _ = on_lib(lib, move |l| l.mark_unreadable(&k, number)).await;
            Err(e)
        }
        Err(AppError::ProposalClosed) => {
            forget(lib, key, number).await;
            Err(AppError::ProposalClosed)
        }
        r => r,
    }
}

/// 내가 보낸 제안을 본다(받은 제안을 볼 수 없는 저장소에서): 상태와 상관없이 그 끝을 읽어 내용을 받고
/// 기본 브랜치의 지금 모습과 견준다. 이 서랍에서 그 저장소로 보낸 제안이 아니면 `NoPermission`.
async fn open_sent(
    lib: &Arc<Library>,
    accounts: &Arc<Accounts>,
    key: &str,
    number: u64,
) -> Result<ReviewView, AppError> {
    let k = key.to_string();
    let info = on_lib(lib, move |l| {
        if !l.sent_here(&k, number) {
            return Err(AppError::NoPermission);
        }
        l.repo_info_of(&k)
    })
    .await?;
    let creds = drawer_credentials(lib, accounts).await?;
    let pull = client(accounts, &creds)
        .pull(&info.owner, &info.name, number)
        .await
        .map_err(api_error)?;
    view_sent(lib, key, number, pull.head_sha, creds.token()).await
}

/// 보낸 제안의 내용을 받아 고른 해결 없이 합쳐 본다. 목록이나 읽을 수 없다는 표시는 건드리지 않는다.
async fn view_sent(
    lib: &Arc<Library>,
    key: &str,
    number: u64,
    head: String,
    token: &str,
) -> Result<ReviewView, AppError> {
    let (k, token) = (key.to_string(), token.to_string());
    on_lib(lib, move |l| {
        l.fetch_incoming(&k, number, &head, Some(&token))?;
        l.review(&k, number, &[])
    })
    .await
}

/// 검토한 제안(끝 `head`, 본 겹침 `seen`, 고른 해결 `choices`)을 기본 브랜치에 합쳐 올린다.
///
/// 닫혔으면 목록에서 빼고 `ProposalClosed`. 끝이 바뀌었으면 새 내용을 받아 두고 `ProposalChanged`(아무것도
/// 올리지 않는다). 올리기가 거절되거나(`PushDeclined`) 권한이 없으면(`NoPermission`, 적어 둔 권한이 없어
/// 묻기 전에 그친 것 포함) 쓸 권한을 간격과 상관없이 다시 확인한 뒤 그 오류. 올린 뒤 `reply`가 비지 않았으면 답변을 남기고(실패해도 수락은 성공,
/// `reply_failed`), 그 저장소의 받은 제안과 보낸 제안을 다시 확인한다(자기 제안을 수락했으면 브랜치의
/// 상태가 바로 바뀐다). 같은 키의 게시, 보내기, 수락, 거절이 돌고 있으면 `Busy`.
#[allow(clippy::too_many_arguments)]
pub async fn accept(
    lib: &Arc<Library>,
    accounts: &Arc<Accounts>,
    checked: &Checked,
    in_flight: &InFlight,
    key: &str,
    number: u64,
    head: &str,
    seen: Vec<ChoiceKey>,
    choices: Vec<Choice>,
    reply: &str,
) -> Result<AcceptResult, AppError> {
    let _busy = in_flight.begin(key)?;
    let head = head.trim();
    let t = match target(lib, key).await {
        Ok(t) => t,
        Err(AppError::NoPermission) => {
            // 적어 둔 권한이 낡았을 수 있다: 다시 확인해 두면 화면이 맞는 모습을 보인다.
            recheck(lib, accounts, checked, vec![key.to_string()], true).await;
            return Err(AppError::NoPermission);
        }
        Err(e) => return Err(e),
    };
    let creds = drawer_credentials(lib, accounts).await?;
    let client = client(accounts, &creds);
    let pull = client
        .pull(&t.owner, &t.name, number)
        .await
        .map_err(api_error)?;
    if pull.state != "open" {
        forget(lib, key, number).await;
        return Err(AppError::ProposalClosed);
    }
    if !pull.head_sha.eq_ignore_ascii_case(head) {
        let (k, token, sha) = (
            key.to_string(),
            creds.token().to_string(),
            pull.head_sha.clone(),
        );
        let _ = on_lib(lib, move |l| {
            l.fetch_incoming(&k, number, &sha, Some(&token))
        })
        .await;
        return Err(AppError::ProposalChanged);
    }
    let (k, h, c) = (key.to_string(), head.to_string(), creds.clone());
    let title = pull.title.clone();
    let accepted = on_lib(lib, move |l| {
        l.accept(&k, number, &h, &seen, &choices, &c, &title)
    })
    .await;
    let outcome = match accepted {
        Ok(o) => o,
        Err(e @ (AppError::PushDeclined { .. } | AppError::NoPermission)) => {
            recheck(lib, accounts, checked, vec![key.to_string()], true).await;
            return Err(e);
        }
        Err(e) => return Err(e),
    };
    let reply = reply.trim();
    let reply_failed = !reply.is_empty()
        && client
            .comment(&t.owner, &t.name, number, reply)
            .await
            .is_err();
    let _ = read_inbox(lib, accounts, key, Some(number)).await;
    let _ = crate::outbox::check(lib, accounts, Some(key)).await;
    Ok(AcceptResult {
        conflicts: outcome.conflicts,
        reply_failed,
    })
}

/// 받은 제안을 거절한다: 상태를 다시 읽어 열려 있고 기본 브랜치로 온 제안일 때만(아니면 목록에서 빼고
/// `ProposalClosed`, 아무것도 쓰지 않는다) 닫고, `reply`가 비지 않았으면 그 뒤에 답변을 남기고(실패해도
/// 거절은 성공, `reply_failed`), 목록에서 뺀다. 닫기 전에 답변을 남기지 않으므로 닫기가 실패해 다시 눌러도
/// 답변이 둘 남지 않는다. 같은 키의 게시, 보내기, 수락, 거절이 돌고 있으면 `Busy`.
pub async fn decline(
    lib: &Arc<Library>,
    accounts: &Arc<Accounts>,
    in_flight: &InFlight,
    key: &str,
    number: u64,
    reply: &str,
) -> Result<DeclineResult, AppError> {
    let _busy = in_flight.begin(key)?;
    let t = target(lib, key).await?;
    let creds = drawer_credentials(lib, accounts).await?;
    let client = client(accounts, &creds);
    let pull = client
        .pull(&t.owner, &t.name, number)
        .await
        .map_err(api_error)?;
    if pull.state != "open" || pull.base_ref != t.default_branch {
        forget(lib, key, number).await;
        return Err(AppError::ProposalClosed);
    }
    client
        .close_pull(&t.owner, &t.name, number)
        .await
        .map_err(api_error)?;
    let reply = reply.trim();
    let reply_failed = !reply.is_empty()
        && client
            .comment(&t.owner, &t.name, number, reply)
            .await
            .is_err();
    // GitHub에서는 이미 닫혔다. 목록에서 빼지 못해도 다음 확인이 맞춘다.
    forget(lib, key, number).await;
    Ok(DeclineResult { reply_failed })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::outbox::tests::{Env, pull_json, repo_json};
    use aa_app::{SentState, head_ref, pull_ref};
    use aa_git::{Store, noreply_signature};
    use serde_json::json;

    impl Env {
        async fn accept(
            &self,
            key: &str,
            number: u64,
            head: &str,
            reply: &str,
        ) -> Result<AcceptResult, AppError> {
            accept(
                &self.lib,
                &self.accounts,
                &self.checked,
                &self.in_flight,
                key,
                number,
                head,
                Vec::new(),
                Vec::new(),
                reply,
            )
            .await
        }

        async fn decline(
            &self,
            key: &str,
            number: u64,
            reply: &str,
        ) -> Result<DeclineResult, AppError> {
            decline(
                &self.lib,
                &self.accounts,
                &self.in_flight,
                key,
                number,
                reply,
            )
            .await
        }

        /// 내 저장소 `tuna/aa`에 온 제안 7(보낸 사람 kim). 목록을 받아 두고 검토를 연다. 제안의 끝을 돌려준다.
        async fn opened_proposal(&self) -> (String, String) {
            self.upstream("tuna", "aa");
            let key = self.register("tuna/aa");
            let head = self.propose("tuna", "aa", 7, "제안");
            self.open_pulls(
                "tuna/aa",
                json!([pull_json(7, "open", false, &head, "main")]),
            )
            .await;
            self.pull(
                "tuna/aa",
                7,
                pull_json(7, "open", false, &head, "main"),
                None,
            )
            .await;
            assert_eq!(check(&self.lib, &self.accounts, &key).await.unwrap(), 1);
            let view = open(&self.lib, &self.accounts, &key, 7).await.unwrap();
            assert_eq!(view.head, head);
            (key, head)
        }

        fn local(&self, key: &str) -> Store {
            Store::open(&self.data.path().join(format!("repos/{key}.git"))).unwrap()
        }
    }

    #[tokio::test]
    async fn inbox_lists_only_proposals_to_default_branch() {
        let env = Env::new().await;
        env.upstream("tuna", "aa");
        let key = env.register("tuna/aa");
        let mut mine = pull_json(2, "open", false, "b", "main");
        mine["user"] = json!({"login": "Tuna"});
        env.open_pulls(
            "tuna/aa",
            json!([
                pull_json(1, "open", false, "a", "main"),
                mine,
                pull_json(3, "open", false, "c", "v2")
            ]),
        )
        .await;
        assert_eq!(check(&env.lib, &env.accounts, &key).await.unwrap(), 2);
        let list = env.lib.inbox(&key);
        assert_eq!(list.iter().map(|i| i.number).collect::<Vec<_>>(), [1, 2]);
        assert_eq!(list[0].author, "kim");
        assert!(!list[0].mine);
        assert!(list[1].mine);
        assert_eq!(list[0].head_sha, "a");
        assert_eq!(list[0].title, "제안 제목");
        assert_eq!(list[0].url, "https://github.com/x/y/pull/1");
        assert!(list[0].created_at > 0);
        assert_eq!(env.lib.repo_info_of(&key).unwrap().inbox, 2);
        env.assert_only_allowed_writes().await;
    }

    #[tokio::test]
    async fn inbox_is_not_fetched_without_permission() {
        let env = Env::new().await;
        env.upstream("other", "aa");
        let key = env.register("other/aa");
        assert_eq!(check(&env.lib, &env.accounts, &key).await.unwrap(), 0);
        assert!(env.requests().await.is_empty());
        // 권한이 없어지면 남아 있던 목록도 비운다.
        env.lib.set_can_push(&key, Some(true)).unwrap();
        env.open_pulls(
            "other/aa",
            json!([pull_json(1, "open", false, "a", "main")]),
        )
        .await;
        assert_eq!(check(&env.lib, &env.accounts, &key).await.unwrap(), 1);
        env.lib.set_can_push(&key, Some(false)).unwrap();
        assert_eq!(check(&env.lib, &env.accounts, &key).await.unwrap(), 0);
        assert!(env.lib.inbox(&key).is_empty());
        assert_eq!(env.requests().await.len(), 1);
    }

    #[tokio::test]
    async fn unreadable_mark_survives_a_check_with_the_same_head() {
        let env = Env::new().await;
        env.upstream("tuna", "aa");
        let key = env.register("tuna/aa");
        // 매니페스트가 없는 내용을 보낸 제안.
        let remote = env.remote("tuna", "aa");
        let main = remote.tip(&head_ref("main")).unwrap().unwrap();
        let bad = remote
            .commit_raw_files(
                "refs/pull/5/head",
                &[main],
                &[("README.md", b"hello".as_slice())],
                &noreply_signature("kim", 9),
                "제안",
            )
            .unwrap()
            .to_string();
        env.open_pulls(
            "tuna/aa",
            json!([pull_json(5, "open", false, &bad, "main")]),
        )
        .await;
        env.pull(
            "tuna/aa",
            5,
            pull_json(5, "open", false, &bad, "main"),
            None,
        )
        .await;
        check(&env.lib, &env.accounts, &key).await.unwrap();
        let e = open(&env.lib, &env.accounts, &key, 5).await.unwrap_err();
        assert!(
            matches!(e, AppError::NotAaRepo | AppError::NeedsAppUpdate),
            "{e:?}"
        );
        assert!(env.lib.inbox(&key)[0].unreadable);
        check(&env.lib, &env.accounts, &key).await.unwrap();
        assert!(env.lib.inbox(&key)[0].unreadable);
    }

    #[tokio::test]
    async fn open_refuses_closed_proposal_and_drops_it() {
        let env = Env::new().await;
        env.upstream("tuna", "aa");
        let key = env.register("tuna/aa");
        env.open_pulls("tuna/aa", json!([pull_json(7, "open", false, "a", "main")]))
            .await;
        env.pull(
            "tuna/aa",
            7,
            pull_json(7, "closed", false, "a", "main"),
            None,
        )
        .await;
        check(&env.lib, &env.accounts, &key).await.unwrap();
        assert_eq!(
            open(&env.lib, &env.accounts, &key, 7).await,
            Err(AppError::ProposalClosed)
        );
        assert!(env.lib.inbox(&key).is_empty());
    }

    #[tokio::test]
    async fn a_sent_proposal_can_be_viewed_where_i_cannot_review() {
        let env = Env::new().await;
        let key = env.foreign_with_copy("고침");
        // 보낸 적 없는 번호는 볼 수 없고 GitHub에 묻지도 않는다.
        assert_eq!(
            open(&env.lib, &env.accounts, &key, 12).await,
            Err(AppError::NoPermission)
        );
        assert_eq!(env.count("GET /repos/other/aa/pulls/12").await, 0);
        env.lib
            .record_sent(crate::outbox::tests::record(&key, "고침", 12))
            .unwrap();
        let head = env.propose("other", "aa", 12, "제안");
        // 닫힌 뒤에도 본다.
        env.pull(
            "other/aa",
            12,
            pull_json(12, "closed", false, &head, "main"),
            None,
        )
        .await;
        let view = open(&env.lib, &env.accounts, &key, 12).await.unwrap();
        assert_eq!(view.head, head);
        assert!(view.total > 0);
        // 받은 목록을 다시 맞춰도 받아 둔 내용이 남아 다시 계산할 수 있다.
        check(&env.lib, &env.accounts, &key).await.unwrap();
        assert!(env.lib.inbox(&key).is_empty());
        assert_eq!(env.lib.review(&key, 12, &[]).unwrap().head, head);
        // 수락과 거절은 여전히 못 한다.
        assert_eq!(env.decline(&key, 12, "").await, Err(AppError::NoPermission));
        env.assert_only_allowed_writes().await;
    }

    #[tokio::test]
    async fn accept_merges_comments_and_clears() {
        let env = Env::new().await;
        let (key, head) = env.opened_proposal().await;
        let before = env.remote_tip("tuna", "aa", "main").unwrap();
        // 수락한 뒤 다시 받은 목록에는 없다.
        env.server.reset().await;
        env.open_pulls("tuna/aa", json!([])).await;
        env.pull(
            "tuna/aa",
            7,
            pull_json(7, "open", false, &head, "main"),
            None,
        )
        .await;
        env.mount("POST", "/repos/tuna/aa/issues/7/comments", 201, json!({}))
            .await;
        let out = env.accept(&key, 7, &head, " 고맙습니다 ").await.unwrap();
        assert_eq!(
            out,
            AcceptResult {
                conflicts: 0,
                reply_failed: false
            }
        );
        let remote = env.remote("tuna", "aa");
        let tip = env.remote_tip("tuna", "aa", "main").unwrap();
        assert_eq!(
            remote.parents(tip).unwrap(),
            [before, head.parse().unwrap()]
        );
        assert_eq!(remote.author(tip).unwrap(), noreply_signature("tuna", 7));
        assert_eq!(
            env.bodies("POST", "/repos/tuna/aa/issues/7/comments").await,
            [json!({"body": "고맙습니다"})]
        );
        assert!(env.lib.inbox(&key).is_empty());
        assert_eq!(env.local(&key).tip(&pull_ref(7)).unwrap(), None);
        // 이 컴퓨터의 기본 브랜치도 수락한 모습이다.
        assert_eq!(env.local(&key).tip(&head_ref("main")).unwrap(), Some(tip));
        env.assert_only_allowed_writes().await;
    }

    #[tokio::test]
    async fn accept_drops_pulls_github_still_reports_open() {
        let env = Env::new().await;
        let (key, head) = env.opened_proposal().await;
        // 수락 직후에도 GitHub가 낡은 답을 한다: 7과 같은 커밋의 8, 다른 커밋의 9가 열려 있다고.
        env.server.reset().await;
        env.open_pulls(
            "tuna/aa",
            json!([
                pull_json(7, "open", false, &head, "main"),
                pull_json(8, "open", false, &head, "main"),
                pull_json(9, "open", false, "c", "main")
            ]),
        )
        .await;
        env.pull(
            "tuna/aa",
            7,
            pull_json(7, "open", false, &head, "main"),
            None,
        )
        .await;
        env.accept(&key, 7, &head, "").await.unwrap();
        let numbers: Vec<u64> = env.lib.inbox(&key).iter().map(|i| i.number).collect();
        assert_eq!(numbers, [9]);
        assert_eq!(env.lib.repo_info_of(&key).unwrap().inbox, 1);
    }

    #[tokio::test]
    async fn plain_check_keeps_an_open_pull_already_in_default() {
        let env = Env::new().await;
        let (key, head) = env.opened_proposal().await;
        env.server.reset().await;
        env.open_pulls("tuna/aa", json!([])).await;
        env.pull(
            "tuna/aa",
            7,
            pull_json(7, "open", false, &head, "main"),
            None,
        )
        .await;
        env.accept(&key, 7, &head, "").await.unwrap();
        assert_eq!(
            env.lib
                .included_in_default(&key, std::slice::from_ref(&head))
                .unwrap(),
            [true]
        );
        // 평소의 새로고침은 GitHub의 답을 그대로 쓴다: 내용이 이미 들어 있어도 열려 있는 8은 남는다.
        env.server.reset().await;
        env.open_pulls(
            "tuna/aa",
            json!([pull_json(8, "open", false, &head, "main")]),
        )
        .await;
        assert_eq!(check(&env.lib, &env.accounts, &key).await.unwrap(), 1);
        let numbers: Vec<u64> = env.lib.inbox(&key).iter().map(|i| i.number).collect();
        assert_eq!(numbers, [8]);
        assert_eq!(env.lib.repo_info_of(&key).unwrap().inbox, 1);
    }

    #[tokio::test]
    async fn accept_without_reply_sends_no_comment() {
        let env = Env::new().await;
        let (key, head) = env.opened_proposal().await;
        env.accept(&key, 7, &head, "  ").await.unwrap();
        assert!(
            env.requests()
                .await
                .iter()
                .all(|r| !r.contains("/comments"))
        );
    }

    #[tokio::test]
    async fn accept_with_failed_comment_still_succeeds() {
        let env = Env::new().await;
        let (key, head) = env.opened_proposal().await;
        let before = env.remote_tip("tuna", "aa", "main");
        env.mount("POST", "/repos/tuna/aa/issues/7/comments", 500, json!({}))
            .await;
        let out = env.accept(&key, 7, &head, "고맙습니다").await.unwrap();
        assert!(out.reply_failed);
        assert_ne!(env.remote_tip("tuna", "aa", "main"), before);
        assert_eq!(env.count("POST /repos/tuna/aa/issues/7/comments").await, 1);
    }

    #[tokio::test]
    async fn accept_refuses_changed_proposal_without_pushing() {
        let env = Env::new().await;
        let (key, head) = env.opened_proposal().await;
        let before = env.remote_tip("tuna", "aa", "main");
        // 보낸 사람이 다시 게시했다.
        let newer = env.propose("tuna", "aa", 7, "다시");
        assert_ne!(newer, head);
        env.server.reset().await;
        env.pull(
            "tuna/aa",
            7,
            pull_json(7, "open", false, &newer, "main"),
            None,
        )
        .await;
        assert_eq!(
            env.accept(&key, 7, &head, "고맙습니다").await,
            Err(AppError::ProposalChanged)
        );
        assert_eq!(env.remote_tip("tuna", "aa", "main"), before);
        assert!(
            env.requests()
                .await
                .iter()
                .all(|r| !r.contains("/comments"))
        );
        // 새 내용을 받아 두었으므로 다시 검토하면 새 끝이 보인다.
        assert_eq!(
            env.local(&key)
                .tip(&pull_ref(7))
                .unwrap()
                .map(|o| o.to_string()),
            Some(newer.clone())
        );
        assert_eq!(env.lib.review(&key, 7, &[]).unwrap().head, newer);
    }

    #[tokio::test]
    async fn accept_refuses_closed_proposal() {
        let env = Env::new().await;
        let (key, head) = env.opened_proposal().await;
        let before = env.remote_tip("tuna", "aa", "main");
        env.server.reset().await;
        env.pull(
            "tuna/aa",
            7,
            pull_json(7, "closed", false, &head, "main"),
            None,
        )
        .await;
        assert_eq!(
            env.accept(&key, 7, &head, "").await,
            Err(AppError::ProposalClosed)
        );
        assert!(env.lib.inbox(&key).is_empty());
        assert_eq!(env.remote_tip("tuna", "aa", "main"), before);
    }

    // 디렉터리 권한으로 올리기 거절을 흉내 내므로 유닉스에서만 돌린다.
    #[cfg(unix)]
    #[tokio::test]
    async fn declined_push_rechecks_permission() {
        let env = Env::new().await;
        env.upstream("other", "aa");
        let key = env.register("other/aa");
        env.lib.set_can_push(&key, Some(true)).unwrap();
        let head = env.propose("other", "aa", 7, "제안");
        env.pull(
            "other/aa",
            7,
            pull_json(7, "open", false, &head, "main"),
            None,
        )
        .await;
        open(&env.lib, &env.accounts, &key, 7).await.unwrap();
        env.mount(
            "GET",
            "/repos/other/aa",
            200,
            repo_json("other", "aa", false),
        )
        .await;
        // 원격이 올리기를 받지 않는다(file://는 훅을 돌리지 않으므로 refs/heads를 읽기 전용으로 둔다).
        let heads = env.remote_path("other", "aa").join("refs/heads");
        let mode = |m: u32| {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&heads, std::fs::Permissions::from_mode(m)).unwrap();
        };
        mode(0o555);
        let out = env.accept(&key, 7, &head, "고맙습니다").await;
        mode(0o755);
        assert!(matches!(out, Err(AppError::PushDeclined { .. })), "{out:?}");
        // 쓸 권한을 간격과 상관없이 다시 확인해 적었다. 답변은 남기지 않았다.
        assert_eq!(env.count("GET /repos/other/aa").await, 1);
        assert_eq!(
            env.lib
                .entries()
                .iter()
                .find(|e| e.key == key)
                .unwrap()
                .can_push,
            Some(false)
        );
        assert!(
            env.requests()
                .await
                .iter()
                .all(|r| !r.contains("/comments"))
        );
    }

    #[tokio::test]
    async fn accept_without_recorded_permission_rechecks_it() {
        let env = Env::new().await;
        env.upstream("other", "aa");
        let key = env.register("other/aa");
        env.lib.set_can_push(&key, Some(false)).unwrap();
        env.mount(
            "GET",
            "/repos/other/aa",
            200,
            repo_json("other", "aa", true),
        )
        .await;
        assert_eq!(
            env.accept(&key, 7, "abc", "").await,
            Err(AppError::NoPermission)
        );
        // 적어 둔 권한이 없어도 간격과 상관없이 다시 확인해 적는다. 제안은 묻지 않았다.
        assert_eq!(env.count("GET /repos/other/aa").await, 1);
        assert!(env.requests().await.iter().all(|r| !r.contains("/pulls")));
        assert_eq!(
            env.lib
                .entries()
                .iter()
                .find(|e| e.key == key)
                .unwrap()
                .can_push,
            Some(true)
        );
    }

    #[tokio::test]
    async fn accept_takes_a_head_with_surrounding_spaces() {
        let env = Env::new().await;
        let (key, head) = env.opened_proposal().await;
        let before = env.remote_tip("tuna", "aa", "main");
        env.accept(&key, 7, &format!("  {head}\n"), "")
            .await
            .unwrap();
        assert_ne!(env.remote_tip("tuna", "aa", "main"), before);
    }

    #[tokio::test]
    async fn decline_closes_then_comments() {
        let env = Env::new().await;
        let (key, head) = env.opened_proposal().await;
        let before = env.remote_tip("tuna", "aa", "main");
        env.mount("POST", "/repos/tuna/aa/issues/7/comments", 201, json!({}))
            .await;
        env.mount(
            "PATCH",
            "/repos/tuna/aa/pulls/7",
            200,
            pull_json(7, "closed", false, &head, "main"),
        )
        .await;
        let out = env.decline(&key, 7, "아쉽네요").await.unwrap();
        assert!(!out.reply_failed);
        let writes: Vec<String> = env
            .requests()
            .await
            .into_iter()
            .filter(|r| !r.starts_with("GET "))
            .collect();
        // 닫은 뒤에 답변을 남긴다: 닫기가 실패해 다시 눌러도 답변이 둘 남지 않는다.
        assert_eq!(
            writes,
            [
                "PATCH /repos/tuna/aa/pulls/7",
                "POST /repos/tuna/aa/issues/7/comments"
            ]
        );
        assert_eq!(
            env.bodies("POST", "/repos/tuna/aa/issues/7/comments").await,
            [json!({"body": "아쉽네요"})]
        );
        assert!(env.lib.inbox(&key).is_empty());
        assert_eq!(env.local(&key).tip(&pull_ref(7)).unwrap(), None);
        assert_eq!(env.remote_tip("tuna", "aa", "main"), before);
        env.assert_only_allowed_writes().await;
    }

    #[tokio::test]
    async fn decline_reports_a_failed_reply_after_closing() {
        let env = Env::new().await;
        let (key, head) = env.opened_proposal().await;
        env.mount("POST", "/repos/tuna/aa/issues/7/comments", 500, json!({}))
            .await;
        env.mount(
            "PATCH",
            "/repos/tuna/aa/pulls/7",
            200,
            pull_json(7, "closed", false, &head, "main"),
        )
        .await;
        let out = env.decline(&key, 7, "아쉽네요").await.unwrap();
        assert!(out.reply_failed);
        assert!(env.lib.inbox(&key).is_empty());
        assert_eq!(
            serde_json::to_value(&out).unwrap(),
            json!({"replyFailed": true})
        );
    }

    #[tokio::test]
    async fn decline_posts_no_reply_when_closing_fails() {
        let env = Env::new().await;
        let (key, _head) = env.opened_proposal().await;
        env.mount("POST", "/repos/tuna/aa/issues/7/comments", 201, json!({}))
            .await;
        env.mount("PATCH", "/repos/tuna/aa/pulls/7", 500, json!({}))
            .await;
        assert!(env.decline(&key, 7, "아쉽네요").await.is_err());
        assert_eq!(env.count("POST /repos/tuna/aa/issues/7/comments").await, 0);
        assert_eq!(env.lib.inbox(&key).len(), 1);
    }

    #[tokio::test]
    async fn decline_of_a_proposal_handled_elsewhere_writes_nothing() {
        let env = Env::new().await;
        let (key, head) = env.opened_proposal().await;
        env.server.reset().await;
        env.pull(
            "tuna/aa",
            7,
            pull_json(7, "closed", true, &head, "main"),
            None,
        )
        .await;
        assert_eq!(
            env.decline(&key, 7, "아쉽네요").await,
            Err(AppError::ProposalClosed)
        );
        assert_eq!(env.requests().await, ["GET /repos/tuna/aa/pulls/7"]);
        assert!(env.lib.inbox(&key).is_empty());
        assert_eq!(env.local(&key).tip(&pull_ref(7)).unwrap(), None);
    }

    #[tokio::test]
    async fn decline_refuses_a_proposal_to_another_branch() {
        let env = Env::new().await;
        env.upstream("tuna", "aa");
        let key = env.register("tuna/aa");
        env.pull("tuna/aa", 9, pull_json(9, "open", false, "x", "v2"), None)
            .await;
        assert_eq!(
            env.decline(&key, 9, "아쉽네요").await,
            Err(AppError::ProposalClosed)
        );
        assert_eq!(env.requests().await, ["GET /repos/tuna/aa/pulls/9"]);
    }

    #[tokio::test]
    async fn accepting_my_own_proposal_updates_branch_state() {
        let env = Env::new().await;
        let key = env.mine_with_branch("주제");
        env.open_by_head("tuna/aa", "tuna:주제", json!([])).await;
        env.mount(
            "POST",
            "/repos/tuna/aa/pulls",
            201,
            pull_json(5, "open", false, "x", "main"),
        )
        .await;
        env.send(&key, false).await.unwrap();
        // GitHub이 만든 것처럼 제안의 끝을 원격에 놓는다.
        let remote = env.remote("tuna", "aa");
        let tip = remote.tip(&head_ref("주제")).unwrap().unwrap();
        remote.force_ref("refs/pull/5/head", tip).unwrap();
        let head = tip.to_string();
        let mut open_pull = pull_json(5, "open", false, &head, "main");
        open_pull["user"] = json!({"login": "tuna"});
        env.open_pulls("tuna/aa", json!([open_pull.clone()])).await;
        // 열기와 수락이 볼 때는 열려 있고, 그 뒤로는 합쳐졌다.
        env.pull("tuna/aa", 5, open_pull, Some(2)).await;
        env.pull(
            "tuna/aa",
            5,
            pull_json(5, "closed", true, &head, "main"),
            None,
        )
        .await;
        env.comments("tuna/aa", 5, json!([])).await;
        assert_eq!(check(&env.lib, &env.accounts, &key).await.unwrap(), 1);
        assert!(env.lib.inbox(&key)[0].mine);
        open(&env.lib, &env.accounts, &key, 5).await.unwrap();
        env.accept(&key, 5, &head, "").await.unwrap();
        let branches = env.lib.branches(&key).unwrap();
        let b = branches.iter().find(|b| b.name == "주제").unwrap();
        assert_eq!(b.proposal.as_ref().unwrap().state, SentState::Accepted);
        assert_eq!(env.lib.sent()[0].state, SentState::Accepted);
        env.assert_only_allowed_writes().await;
    }

    #[tokio::test]
    async fn inbox_commands_need_the_drawer_owner() {
        let env = Env::new().await;
        env.upstream("tuna", "aa");
        let key = env.register("tuna/aa");
        env.accounts.sign_in_for_test("kim", 9, "gho_other");
        assert_eq!(
            check(&env.lib, &env.accounts, &key).await,
            Err(AppError::WrongAccount {
                owner: "tuna".into()
            })
        );
        assert_eq!(
            env.decline(&key, 7, "").await,
            Err(AppError::WrongAccount {
                owner: "tuna".into()
            })
        );
        assert!(env.requests().await.is_empty());
    }
}
