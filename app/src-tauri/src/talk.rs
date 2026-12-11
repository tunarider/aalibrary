//! 제안에 오간 말을 읽고 댓글을 남긴다.
//! 대상은 내가 보낸 제안과 내 저장소가 받은 제안뿐이다. 그 밖의 번호는 GitHub에 묻지도 쓰지도 않는다.
//! REST를 부르는 동안 `Library`의 잠금을 잡지 않는다. 토큰은 오류 값, 로그, 주소 어디에도 싣지 않는다.

use crate::account::{Accounts, api_error};
use crate::outbox::client;
use crate::publish::{drawer_credentials, on_lib};
use aa_app::{AppError, Library};
use serde::Serialize;
use std::sync::Arc;

/// 댓글 하나에 받는 글자 수(GitHub의 한도는 65536).
pub const COMMENT_MAX: usize = 10_000;

/// 제안에 달린 말 하나.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Comment {
    pub author: String,
    pub body: String,
    /// 쓴 때(유닉스 초). 읽을 수 없으면 0.
    pub at: i64,
    /// 지금 로그인한 계정이 썼다.
    pub mine: bool,
}

/// 그 제안이 있는 저장소(주인, 이름). 내가 보낸 제안이면 받은 저장소, 받은 제안이면 이 저장소다.
/// 둘 다 아니면 `ProposalClosed`.
async fn place(lib: &Arc<Library>, key: &str, number: u64) -> Result<(String, String), AppError> {
    let k = key.to_string();
    on_lib(lib, move |l| {
        if let Some(p) = l
            .sent()
            .into_iter()
            .find(|p| p.key == k && p.number == number)
        {
            return Ok((p.target_owner, p.target_name));
        }
        if l.inbox(&k).iter().any(|i| i.number == number) {
            let info = l.repo_info_of(&k)?;
            return Ok((info.owner, info.name));
        }
        Err(AppError::ProposalClosed)
    })
    .await
}

/// 제안 하나에 남이 마지막으로 남긴 댓글.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Activity {
    pub key: String,
    pub number: u64,
    /// 쓴 때(유닉스 초).
    pub at: i64,
    pub author: String,
}

/// 내가 보낸 제안과 받은 제안마다 남이 마지막으로 남긴 댓글(없으면 싣지 않는다). 새 댓글 표시에 쓴다.
/// 제안이 있는 저장소마다 한 번 묻고(최근 댓글 100개 안에서 찾는다), 묻지 못한 저장소는 건너뛴다.
/// 토큰이 거절되면 `LoginExpired`. 검토 의견에 붙은 글은 여기에 잡히지 않는다.
pub async fn activity(
    lib: &Arc<Library>,
    accounts: &Arc<Accounts>,
) -> Result<Vec<Activity>, AppError> {
    // (키, 번호, 주인, 이름)
    let mut wanted: Vec<(String, u64, String, String)> = on_lib(lib, |l| {
        let mut out: Vec<(String, u64, String, String)> = l
            .sent()
            .into_iter()
            .map(|p| (p.key, p.number, p.target_owner, p.target_name))
            .collect();
        for e in l.entries() {
            for i in l.inbox(&e.key) {
                out.push((e.key.clone(), i.number, e.owner.clone(), e.name.clone()));
            }
        }
        Ok(out)
    })
    .await?;
    wanted.sort();
    wanted.dedup();
    if wanted.is_empty() {
        return Ok(Vec::new());
    }
    let creds = drawer_credentials(lib, accounts).await?;
    let client = client(accounts, &creds);
    let mut places: Vec<(String, String)> = wanted
        .iter()
        .map(|(_, _, o, n)| (o.clone(), n.clone()))
        .collect();
    places.sort();
    places.dedup();
    let mut out = Vec::new();
    for (owner, name) in places {
        let recent = match client.recent_comments(&owner, &name).await {
            Ok(r) => r,
            Err(aa_github::ApiError::Unauthorized) => return Err(AppError::LoginExpired),
            Err(_) => continue,
        };
        for (key, number, o, n) in &wanted {
            if (o, n) != (&owner, &name) {
                continue;
            }
            // 새것부터 오므로 처음 만난 남의 댓글이 마지막 것이다.
            if let Some((_, r)) = recent
                .iter()
                .find(|(num, r)| num == number && r.author != creds.login)
            {
                out.push(Activity {
                    key: key.clone(),
                    number: *number,
                    at: r.created_at,
                    author: r.author.clone(),
                });
            }
        }
    }
    Ok(out)
}

/// 제안에 오간 말(쓴 때의 순서).
pub async fn comments(
    lib: &Arc<Library>,
    accounts: &Arc<Accounts>,
    key: &str,
    number: u64,
) -> Result<Vec<Comment>, AppError> {
    let (owner, name) = place(lib, key, number).await?;
    let creds = drawer_credentials(lib, accounts).await?;
    let said = client(accounts, &creds)
        .comments(&owner, &name, number)
        .await
        .map_err(api_error)?;
    Ok(said
        .into_iter()
        .map(|r| Comment {
            mine: r.author == creds.login,
            author: r.author,
            body: r.body,
            at: r.created_at,
        })
        .collect())
}

/// 댓글을 남기고 다시 읽은 말을 돌려준다. 빈 글과 너무 긴 글은 보내지 않는다(`Internal`).
/// 남긴 뒤 다시 읽지 못하면 그 오류를 돌려준다(댓글은 남아 있다).
pub async fn add(
    lib: &Arc<Library>,
    accounts: &Arc<Accounts>,
    key: &str,
    number: u64,
    body: &str,
) -> Result<Vec<Comment>, AppError> {
    let body = body.trim();
    if body.is_empty() || body.chars().count() > COMMENT_MAX {
        return Err(crate::internal("댓글이 비었거나 너무 깁니다"));
    }
    let (owner, name) = place(lib, key, number).await?;
    let creds = drawer_credentials(lib, accounts).await?;
    client(accounts, &creds)
        .comment(&owner, &name, number, body)
        .await
        .map_err(api_error)?;
    comments(lib, accounts, key, number).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::outbox::tests::{Env, record};
    use serde_json::json;

    #[tokio::test]
    async fn reads_the_talk_of_a_sent_proposal_and_marks_mine() {
        let env = Env::new().await;
        let key = env.foreign_with_copy("고침");
        env.lib.record_sent(record(&key, "고침", 12)).unwrap();
        env.comments(
            "other/aa",
            12,
            json!([
                {"user":{"login":"tuna"},"body":"올립니다","created_at":"2026-12-10T00:00:00Z"},
                {"user":{"login":"other"},"body":"제목을 고쳐 주세요","created_at":"2026-12-10T00:02:00Z"}
            ]),
        )
        .await;
        env.mount(
            "GET",
            "/repos/other/aa/pulls/12/reviews",
            200,
            json!([{"user":{"login":"other"},"body":"먼저 봤습니다","submitted_at":"2026-12-10T00:01:00Z"}]),
        )
        .await;
        let said = comments(&env.lib, &env.accounts, &key, 12).await.unwrap();
        let got: Vec<(&str, &str, bool)> = said
            .iter()
            .map(|c| (c.author.as_str(), c.body.as_str(), c.mine))
            .collect();
        assert_eq!(
            got,
            [
                ("tuna", "올립니다", true),
                ("other", "먼저 봤습니다", false),
                ("other", "제목을 고쳐 주세요", false)
            ]
        );
    }

    #[tokio::test]
    async fn activity_is_the_last_comment_by_someone_else_per_proposal() {
        let env = Env::new().await;
        // 제안이 없으면 GitHub에 묻지 않는다.
        let before = env.requests().await.len();
        assert_eq!(activity(&env.lib, &env.accounts).await.unwrap(), []);
        assert_eq!(env.requests().await.len(), before);
        let key = env.foreign_with_copy("고침");
        env.lib.record_sent(record(&key, "고침", 12)).unwrap();
        env.lib.create_branch(&key, "둘째", false).unwrap();
        env.lib.record_sent(record(&key, "둘째", 13)).unwrap();
        let c = |who: &str, at: &str, n: u64| json!({"user":{"login":who},"body":"글","created_at":at,"issue_url":format!("https://api.github.com/repos/other/aa/issues/{n}")});
        env.mount(
            "GET",
            "/repos/other/aa/issues/comments",
            200,
            json!([
                c("tuna", "2026-12-10T00:05:00Z", 12),
                c("other", "2026-12-10T00:04:00Z", 12),
                c("other", "2026-12-10T00:03:00Z", 12),
                c("tuna", "2026-12-10T00:02:00Z", 13),
                c("other", "2026-12-10T00:01:00Z", 99)
            ]),
        )
        .await;
        let got = activity(&env.lib, &env.accounts).await.unwrap();
        assert_eq!(got.len(), 1);
        assert_eq!((got[0].key.as_str(), got[0].number), (key.as_str(), 12));
        assert_eq!(got[0].author, "other");
        assert_eq!(got[0].at, 1796861040);
        // 저장소마다 한 번만 묻는다.
        assert_eq!(env.count("GET /repos/other/aa/issues/comments").await, 1);
    }

    #[tokio::test]
    async fn adds_a_comment_then_reads_again() {
        let env = Env::new().await;
        let key = env.foreign_with_copy("고침");
        env.lib.record_sent(record(&key, "고침", 12)).unwrap();
        env.mount("POST", "/repos/other/aa/issues/12/comments", 201, json!({}))
            .await;
        env.comments(
            "other/aa",
            12,
            json!([{"user":{"login":"tuna"},"body":"고쳤습니다","created_at":"2026-12-10T00:03:00Z"}]),
        )
        .await;
        env.mount("GET", "/repos/other/aa/pulls/12/reviews", 200, json!([]))
            .await;
        let said = add(&env.lib, &env.accounts, &key, 12, "  고쳤습니다\n")
            .await
            .unwrap();
        assert_eq!(said.len(), 1);
        assert!(said[0].mine);
        assert_eq!(
            env.bodies("POST", "/repos/other/aa/issues/12/comments")
                .await,
            [json!({"body": "고쳤습니다"})]
        );
        env.assert_only_allowed_writes().await;
    }

    #[tokio::test]
    async fn a_proposal_that_is_neither_sent_nor_received_is_not_asked_or_written() {
        let env = Env::new().await;
        let key = env.foreign_with_copy("고침");
        env.lib.record_sent(record(&key, "고침", 12)).unwrap();
        let before = env.requests().await.len();
        for number in [0, 13] {
            assert!(matches!(
                comments(&env.lib, &env.accounts, &key, number).await,
                Err(AppError::ProposalClosed)
            ));
            assert!(matches!(
                add(&env.lib, &env.accounts, &key, number, "안녕하세요").await,
                Err(AppError::ProposalClosed)
            ));
        }
        // 빈 글과 너무 긴 글은 내 제안에도 보내지 않는다.
        for body in ["", "  \n ", &"가".repeat(COMMENT_MAX + 1)] {
            assert!(matches!(
                add(&env.lib, &env.accounts, &key, 12, body).await,
                Err(AppError::Internal { .. })
            ));
        }
        assert_eq!(env.requests().await.len(), before);
    }
}
