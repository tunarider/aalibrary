//! GitHub REST 호출: 사용자, 저장소, 포크, 풀 리퀘스트.

use reqwest::{Method, RequestBuilder, Response, StatusCode};
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::json;

use crate::device::Endpoints;

#[derive(Debug, thiserror::Error)]
pub enum ApiError {
    #[error("인증이 필요하거나 토큰이 만료되었습니다")]
    Unauthorized,
    #[error("권한이 없습니다: {message}")]
    Forbidden { message: String },
    #[error("찾을 수 없습니다")]
    NotFound,
    #[error("충돌이 발생했습니다: {message}")]
    Conflict { message: String },
    #[error("요청이 올바르지 않습니다: {message}")]
    Validation { message: String },
    #[error("이미 같은 이름의 저장소가 있습니다")]
    NameExists,
    #[error("이미 같은 제안이 열려 있습니다")]
    PullExists,
    #[error("요청 한도를 넘었습니다 (초기화 시각 {reset_epoch})")]
    RateLimited { reset_epoch: u64 },
    #[error("GitHub 요청에 실패했습니다: {0}")]
    Http(String),
    #[error("예상하지 못한 상태 코드입니다: {0}")]
    Status(u16),
}

#[derive(Debug, Clone, Deserialize)]
pub struct User {
    pub login: String,
    pub id: u64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Permissions {
    #[serde(default)]
    pub push: bool,
    #[serde(default)]
    pub admin: bool,
}

#[derive(Debug, Clone)]
pub struct Repo {
    pub owner: String,
    pub name: String,
    pub clone_url: String,
    pub default_branch: String,
    pub private: bool,
    pub fork: bool,
    pub parent: Option<(String, String)>,
    pub permissions: Option<Permissions>,
}

#[derive(Debug, Clone)]
pub struct Pull {
    pub number: u64,
    pub title: String,
    pub state: String,
    pub merged: bool,
    pub head_sha: String,
    pub head_ref: String,
    pub base_ref: String,
    pub html_url: String,
    /// 본문. `null`이면 빈 문자열.
    pub body: String,
    /// 제안한 사람(`user.login`).
    pub author: String,
    /// 만든 때(유닉스 초). 읽을 수 없으면 0.
    pub created_at: i64,
    /// 머리 저장소의 주인. 사본이 지워졌으면 `None`.
    pub head_owner: Option<String>,
}

/// 제안에 달린 댓글 하나.
#[derive(Debug, Clone)]
pub struct Reply {
    pub author: String,
    pub body: String,
    pub created_at: i64,
}

#[derive(Deserialize)]
struct Owner {
    login: String,
}

#[derive(Deserialize)]
struct ParentWire {
    name: String,
    owner: Owner,
}

#[derive(Deserialize)]
struct RepoWire {
    name: String,
    owner: Owner,
    clone_url: String,
    default_branch: String,
    private: bool,
    fork: bool,
    parent: Option<ParentWire>,
    permissions: Option<Permissions>,
}

impl From<RepoWire> for Repo {
    fn from(w: RepoWire) -> Self {
        Repo {
            owner: w.owner.login,
            name: w.name,
            clone_url: w.clone_url,
            default_branch: w.default_branch,
            private: w.private,
            fork: w.fork,
            parent: w.parent.map(|p| (p.owner.login, p.name)),
            permissions: w.permissions,
        }
    }
}

#[derive(Deserialize)]
struct RefWire {
    #[serde(default)]
    sha: String,
    #[serde(rename = "ref")]
    ref_name: String,
    repo: Option<HeadRepoWire>,
}

#[derive(Deserialize)]
struct HeadRepoWire {
    owner: Owner,
}

#[derive(Deserialize)]
struct UserWire {
    login: String,
}

#[derive(Deserialize)]
struct CommentWire {
    user: Option<UserWire>,
    body: Option<String>,
    #[serde(default)]
    created_at: String,
}

/// 저장소의 댓글 목록에 실린 댓글 하나. 어느 제안의 것인지는 `issue_url`의 끝 번호다.
#[derive(Deserialize)]
struct RepoCommentWire {
    user: Option<UserWire>,
    body: Option<String>,
    #[serde(default)]
    created_at: String,
    #[serde(default)]
    issue_url: String,
}

/// 검토 의견(승인, 수정 요청에 붙는 글). 글 없이 남긴 것은 `body`가 비어 있다.
#[derive(Deserialize)]
struct ReviewWire {
    user: Option<UserWire>,
    body: Option<String>,
    #[serde(default)]
    submitted_at: String,
}

#[derive(Deserialize)]
struct PullWire {
    number: u64,
    #[serde(default)]
    title: String,
    state: String,
    // 목록 응답에는 없다.
    #[serde(default)]
    merged: bool,
    html_url: String,
    body: Option<String>,
    user: Option<UserWire>,
    #[serde(default)]
    created_at: String,
    head: RefWire,
    base: RefWire,
}

impl From<PullWire> for Pull {
    fn from(w: PullWire) -> Self {
        Pull {
            number: w.number,
            title: w.title,
            state: w.state,
            merged: w.merged,
            head_sha: w.head.sha,
            head_ref: w.head.ref_name,
            base_ref: w.base.ref_name,
            html_url: w.html_url,
            body: w.body.unwrap_or_default(),
            author: w.user.map(|u| u.login).unwrap_or_default(),
            created_at: parse_rfc3339(&w.created_at),
            head_owner: w.head.repo.map(|r| r.owner.login),
        }
    }
}

/// `YYYY-MM-DDTHH:MM:SSZ`를 유닉스 초로 바꾼다. 다른 꼴이면 0.
fn parse_rfc3339(s: &str) -> i64 {
    let b = s.as_bytes();
    let shape_ok = b.len() == 20
        && b[4] == b'-'
        && b[7] == b'-'
        && b[10] == b'T'
        && b[13] == b':'
        && b[16] == b':'
        && b[19] == b'Z';
    if !shape_ok {
        return 0;
    }
    let num = |r: std::ops::Range<usize>| -> Option<i64> {
        let t = &s[r];
        if t.bytes().all(|c| c.is_ascii_digit()) {
            t.parse().ok()
        } else {
            None
        }
    };
    let (Some(y), Some(mo), Some(d), Some(h), Some(mi), Some(se)) = (
        num(0..4),
        num(5..7),
        num(8..10),
        num(11..13),
        num(14..16),
        num(17..19),
    ) else {
        return 0;
    };
    if !(1..=12).contains(&mo) || !(1..=31).contains(&d) || h > 23 || mi > 59 || se > 60 {
        return 0;
    }
    // 그레고리력 날짜를 1970-01-01부터 센 날수로 바꾼다.
    let y = if mo <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (mo + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    days * 86400 + h * 3600 + mi * 60 + se
}

/// 쿼리 값으로 쓸 수 있게 영숫자와 `-._~` 말고는 `%XX`로 바꾼다.
fn percent_encode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// 저장소 주인과 이름이 GitHub 이름 문자(`[A-Za-z0-9._-]`)로만 되어 있는지 본다(`.`과 `..`은 안 된다).
/// 주소 경로에 그대로 넣으므로, 아니면 요청하지 않고 `Validation`.
fn check_repo_names(owner: &str, name: &str) -> Result<(), ApiError> {
    let ok = |s: &str| {
        !s.is_empty()
            && s != "."
            && s != ".."
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
    };
    if ok(owner) && ok(name) {
        Ok(())
    } else {
        Err(ApiError::Validation {
            message: "저장소 주인이나 이름이 올바르지 않습니다".into(),
        })
    }
}

/// 저장소 이름과 제안 번호(1 이상)를 본다. 아니면 요청하지 않고 `Validation`.
fn check_pull_target(owner: &str, name: &str, number: u64) -> Result<(), ApiError> {
    check_repo_names(owner, name)?;
    if number == 0 {
        return Err(ApiError::Validation {
            message: "제안 번호가 올바르지 않습니다".into(),
        });
    }
    Ok(())
}

fn now_epoch() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub struct Client {
    http: reqwest::Client,
    ep: Endpoints,
    token: Option<String>,
}

impl Client {
    pub fn new(ep: Endpoints, token: Option<String>) -> Client {
        Client {
            http: crate::http_client(),
            ep,
            token,
        }
    }

    fn request(&self, method: Method, path: &str) -> RequestBuilder {
        let mut rb = self
            .http
            .request(method, format!("{}{}", self.ep.api, path))
            .header("Accept", "application/vnd.github+json")
            .header("X-GitHub-Api-Version", "2022-11-28")
            .header("User-Agent", "aa-library-poc");
        if let Some(t) = &self.token {
            rb = rb.header("Authorization", format!("Bearer {t}"));
        }
        rb
    }

    async fn send(&self, rb: RequestBuilder) -> Result<Response, ApiError> {
        let resp = rb
            .send()
            .await
            .map_err(|e| ApiError::Http(crate::http_kind(&e).into()))?;
        let status = resp.status();
        if status.is_success() {
            return Ok(resp);
        }
        let reset = resp
            .headers()
            .get("x-ratelimit-reset")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse::<u64>().ok());
        let exhausted = resp
            .headers()
            .get("x-ratelimit-remaining")
            .and_then(|v| v.to_str().ok())
            == Some("0");
        let retry_after = resp
            .headers()
            .get("retry-after")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse::<u64>().ok());
        // 본문은 message와 errors[].message만 읽는다.
        let body = resp.json::<serde_json::Value>().await.ok();
        let message = body
            .as_ref()
            .and_then(|v| v.get("message").and_then(|m| m.as_str()).map(String::from))
            .unwrap_or_default();
        let details: Vec<String> = body
            .as_ref()
            .and_then(|v| v.get("errors").and_then(|e| e.as_array()))
            .map(|errors| {
                errors
                    .iter()
                    .filter_map(|e| e.get("message").and_then(|m| m.as_str()).map(String::from))
                    .collect()
            })
            .unwrap_or_default();
        // 2차 한도: retry-after(초)가 오면 지금부터 그만큼 뒤가 초기화 시각이다.
        if matches!(
            status,
            StatusCode::FORBIDDEN | StatusCode::TOO_MANY_REQUESTS
        ) && let Some(secs) = retry_after
        {
            return Err(ApiError::RateLimited {
                reset_epoch: now_epoch() + secs,
            });
        }
        Err(match status {
            StatusCode::UNAUTHORIZED => ApiError::Unauthorized,
            StatusCode::NOT_FOUND => ApiError::NotFound,
            StatusCode::CONFLICT => ApiError::Conflict { message },
            StatusCode::UNPROCESSABLE_ENTITY
                if details.iter().any(|d| d.contains("name already exists")) =>
            {
                ApiError::NameExists
            }
            StatusCode::UNPROCESSABLE_ENTITY
                if details
                    .iter()
                    .any(|d| d.contains("A pull request already exists")) =>
            {
                ApiError::PullExists
            }
            StatusCode::UNPROCESSABLE_ENTITY => ApiError::Validation {
                message: if details.is_empty() {
                    message
                } else {
                    details.join("; ")
                },
            },
            StatusCode::FORBIDDEN if exhausted => ApiError::RateLimited {
                reset_epoch: reset.unwrap_or(0),
            },
            StatusCode::FORBIDDEN => ApiError::Forbidden { message },
            other => ApiError::Status(other.as_u16()),
        })
    }

    async fn call<T: DeserializeOwned>(&self, rb: RequestBuilder) -> Result<T, ApiError> {
        let resp = self.send(rb).await?;
        resp.json::<T>()
            .await
            .map_err(|e| ApiError::Http(crate::http_kind(&e).into()))
    }

    pub async fn user(&self) -> Result<User, ApiError> {
        self.call(self.request(Method::GET, "/user")).await
    }

    /// `GET /user` 응답의 `X-OAuth-Scopes` 헤더를 쉼표로 나눈 목록.
    pub async fn scopes(&self) -> Result<Vec<String>, ApiError> {
        let resp = self.send(self.request(Method::GET, "/user")).await?;
        Ok(resp
            .headers()
            .get("x-oauth-scopes")
            .and_then(|v| v.to_str().ok())
            .map(|s| {
                s.split(',')
                    .map(|p| p.trim().to_string())
                    .filter(|p| !p.is_empty())
                    .collect()
            })
            .unwrap_or_default())
    }

    pub async fn repo(&self, owner: &str, name: &str) -> Result<Repo, ApiError> {
        let w: RepoWire = self
            .call(self.request(Method::GET, &format!("/repos/{owner}/{name}")))
            .await?;
        Ok(w.into())
    }

    pub async fn create_repo(&self, name: &str, description: &str) -> Result<Repo, ApiError> {
        let body =
            json!({"name": name, "description": description, "auto_init": false, "private": false});
        let w: RepoWire = self
            .call(self.request(Method::POST, "/user/repos").json(&body))
            .await?;
        Ok(w.into())
    }

    /// 저장소의 주제(topics)를 주어진 목록으로 바꾼다.
    pub async fn set_topics(
        &self,
        owner: &str,
        name: &str,
        topics: &[&str],
    ) -> Result<(), ApiError> {
        let body = json!({ "names": topics });
        self.send(
            self.request(Method::PUT, &format!("/repos/{owner}/{name}/topics"))
                .json(&body),
        )
        .await?;
        Ok(())
    }

    /// 포크는 202로 응답하며 본문에 새 저장소가 들어 있다.
    pub async fn fork(&self, owner: &str, name: &str) -> Result<Repo, ApiError> {
        check_repo_names(owner, name)?;
        let w: RepoWire = self
            .call(
                self.request(Method::POST, &format!("/repos/{owner}/{name}/forks"))
                    .json(&json!({"default_branch_only": true})),
            )
            .await?;
        Ok(w.into())
    }

    pub async fn create_pull(
        &self,
        owner: &str,
        name: &str,
        head: &str,
        base: &str,
        title: &str,
        body: &str,
    ) -> Result<Pull, ApiError> {
        check_repo_names(owner, name)?;
        let payload = json!({"title": title, "head": head, "base": base, "body": body});
        let w: PullWire = self
            .call(
                self.request(Method::POST, &format!("/repos/{owner}/{name}/pulls"))
                    .json(&payload),
            )
            .await?;
        Ok(w.into())
    }

    pub async fn pull(&self, owner: &str, name: &str, number: u64) -> Result<Pull, ApiError> {
        check_repo_names(owner, name)?;
        let w: PullWire = self
            .call(self.request(
                Method::GET,
                &format!("/repos/{owner}/{name}/pulls/{number}"),
            ))
            .await?;
        Ok(w.into())
    }

    /// `head`(`주인:브랜치`)로 열린 제안을 찾는다. 없으면 `None`.
    pub async fn open_pull_by_head(
        &self,
        owner: &str,
        name: &str,
        head: &str,
    ) -> Result<Option<Pull>, ApiError> {
        check_repo_names(owner, name)?;
        let ws: Vec<PullWire> = self
            .call(self.request(
                Method::GET,
                &format!(
                    "/repos/{owner}/{name}/pulls?state=open&head={}",
                    percent_encode(head)
                ),
            ))
            .await?;
        Ok(ws.into_iter().next().map(Pull::from))
    }

    /// 머리 저장소 주인과 브랜치로 만든 제안을 닫힌 것까지 새것부터 5건 찾는다.
    pub async fn pulls_by_head(
        &self,
        owner: &str,
        name: &str,
        head_owner: &str,
        branch: &str,
    ) -> Result<Vec<Pull>, ApiError> {
        check_repo_names(owner, name)?;
        let ws: Vec<PullWire> = self
            .call(self.request(
                Method::GET,
                &format!(
                    "/repos/{owner}/{name}/pulls?head={}:{}&state=all&sort=created&direction=desc&per_page=5",
                    percent_encode(head_owner),
                    percent_encode(branch)
                ),
            ))
            .await?;
        Ok(ws.into_iter().map(Pull::from).collect())
    }

    /// 제안을 닫는다(내용은 지우지 않는다).
    pub async fn close_pull(&self, owner: &str, name: &str, number: u64) -> Result<Pull, ApiError> {
        check_pull_target(owner, name, number)?;
        let w: PullWire = self
            .call(
                self.request(
                    Method::PATCH,
                    &format!("/repos/{owner}/{name}/pulls/{number}"),
                )
                .json(&json!({"state": "closed"})),
            )
            .await?;
        Ok(w.into())
    }

    /// 제안에 댓글 하나를 남긴다.
    pub async fn comment(
        &self,
        owner: &str,
        name: &str,
        number: u64,
        body: &str,
    ) -> Result<(), ApiError> {
        check_pull_target(owner, name, number)?;
        self.send(
            self.request(
                Method::POST,
                &format!("/repos/{owner}/{name}/issues/{number}/comments"),
            )
            .json(&json!({"body": body})),
        )
        .await?;
        Ok(())
    }

    /// 제안의 댓글 가운데 `except`가 쓰지 않은 마지막 것. 없으면 `None`.
    pub async fn last_reply(
        &self,
        owner: &str,
        name: &str,
        number: u64,
        except: &str,
    ) -> Result<Option<Reply>, ApiError> {
        check_pull_target(owner, name, number)?;
        let ws: Vec<CommentWire> = self
            .call(self.request(
                Method::GET,
                &format!("/repos/{owner}/{name}/issues/{number}/comments?per_page=100"),
            ))
            .await?;
        Ok(ws
            .into_iter()
            .rev()
            .filter_map(|c| {
                let author = c.user?.login;
                (author != except).then(|| Reply {
                    author,
                    body: c.body.unwrap_or_default(),
                    created_at: parse_rfc3339(&c.created_at),
                })
            })
            .next())
    }

    /// 제안에 오간 말을 쓴 때의 순서로: 댓글과, 글이 있는 검토 의견. 파일의 줄에 단 댓글은 싣지 않는다.
    /// 각각 100개까지 읽는다.
    pub async fn comments(
        &self,
        owner: &str,
        name: &str,
        number: u64,
    ) -> Result<Vec<Reply>, ApiError> {
        check_pull_target(owner, name, number)?;
        let said: Vec<CommentWire> = self
            .call(self.request(
                Method::GET,
                &format!("/repos/{owner}/{name}/issues/{number}/comments?per_page=100"),
            ))
            .await?;
        let reviews: Vec<ReviewWire> = self
            .call(self.request(
                Method::GET,
                &format!("/repos/{owner}/{name}/pulls/{number}/reviews?per_page=100"),
            ))
            .await?;
        let mut out: Vec<Reply> = said
            .into_iter()
            .map(|c| (c.user, c.body, c.created_at))
            .chain(
                reviews
                    .into_iter()
                    .map(|r| (r.user, r.body, r.submitted_at)),
            )
            .filter_map(|(user, body, at)| {
                let body = body.unwrap_or_default();
                (!body.trim().is_empty()).then(|| Reply {
                    author: user.map(|u| u.login).unwrap_or_default(),
                    body,
                    created_at: parse_rfc3339(&at),
                })
            })
            .collect();
        out.sort_by_key(|r| r.created_at);
        Ok(out)
    }

    /// 저장소의 제안과 이슈에 달린 댓글 가운데 가장 최근 100개(새것부터)를 (번호, 댓글)로.
    /// 번호를 읽을 수 없는 것은 뺀다. 새 댓글이 있는지 알아볼 때 저장소마다 한 번 부른다.
    pub async fn recent_comments(
        &self,
        owner: &str,
        name: &str,
    ) -> Result<Vec<(u64, Reply)>, ApiError> {
        check_pull_target(owner, name, 1)?;
        let ws: Vec<RepoCommentWire> = self
            .call(self.request(
                Method::GET,
                &format!(
                    "/repos/{owner}/{name}/issues/comments?sort=created&direction=desc&per_page=100"
                ),
            ))
            .await?;
        Ok(ws
            .into_iter()
            .filter_map(|c| {
                let number = c.issue_url.rsplit('/').next()?.parse().ok()?;
                Some((
                    number,
                    Reply {
                        author: c.user.map(|u| u.login).unwrap_or_default(),
                        body: c.body.unwrap_or_default(),
                        created_at: parse_rfc3339(&c.created_at),
                    },
                ))
            })
            .collect())
    }

    /// 브랜치를 지운다. 이름은 `/`로 나눈 조각마다 인코딩해 경로에 넣는다. GitHub에 이미 없으면(404, 또는
    /// "Reference does not exist"라는 422) 지운 것으로 본다. 그 밖의 422(거절)는 오류다. 빈 이름, `..`가
    /// 든 이름, 빈 조각이나 `.`인 조각이 있는 이름은 요청하지 않고 `Validation`.
    pub async fn delete_branch(
        &self,
        owner: &str,
        name: &str,
        branch: &str,
    ) -> Result<(), ApiError> {
        check_repo_names(owner, name)?;
        if branch.is_empty()
            || branch.contains("..")
            || branch.split('/').any(|seg| seg.is_empty() || seg == ".")
        {
            return Err(ApiError::Validation {
                message: "브랜치 이름이 올바르지 않습니다".into(),
            });
        }
        let branch = branch
            .split('/')
            .map(percent_encode)
            .collect::<Vec<_>>()
            .join("/");
        match self
            .send(self.request(
                Method::DELETE,
                &format!("/repos/{owner}/{name}/git/refs/heads/{branch}"),
            ))
            .await
        {
            Ok(_) | Err(ApiError::NotFound) => Ok(()),
            // 422는 지우기를 거절할 때(보호된 브랜치, 규칙, 사본의 기본 브랜치)도 온다. 없다는 답만 받는다.
            Err(ApiError::Validation { message })
                if message.to_lowercase().contains("reference does not exist") =>
            {
                Ok(())
            }
            Err(e) => Err(e),
        }
    }

    pub async fn open_pulls(&self, owner: &str, name: &str) -> Result<Vec<Pull>, ApiError> {
        let ws: Vec<PullWire> = self
            .call(self.request(
                Method::GET,
                &format!("/repos/{owner}/{name}/pulls?state=open&per_page=100"),
            ))
            .await?;
        Ok(ws.into_iter().map(Pull::from).collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};
    use wiremock::matchers::{body_partial_json, header, method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    fn client(server: &MockServer, token: Option<&str>) -> Client {
        let ep = Endpoints {
            web: server.uri(),
            api: server.uri(),
        };
        Client::new(ep, token.map(String::from))
    }
    fn repo_json(owner: &str, name: &str) -> Value {
        json!({"name":name,"owner":{"login":owner},"clone_url":format!("https://github.com/{owner}/{name}.git"),"default_branch":"main","private":false,"fork":false})
    }
    fn pull_json(number: u64, state: &str, merged: bool) -> Value {
        json!({"number":number,"state":state,"merged":merged,"html_url":format!("https://github.com/a/aa-test/pull/{number}"),
            "title":"제안","head":{"sha":"abc123","ref":"aalib/p1"},"base":{"ref":"main"}})
    }

    #[tokio::test]
    async fn repo_reports_push_permission_and_parent() {
        let server = MockServer::start().await;
        Mock::given(method("GET")).and(path("/repos/b/aa-commons")).and(header("authorization", "Bearer t"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "name":"aa-commons","owner":{"login":"b"},"clone_url":"https://github.com/b/aa-commons.git","default_branch":"main",
                "private":false,"fork":true,"parent":{"name":"aa-commons","owner":{"login":"a"}},"permissions":{"push":true,"admin":false,"pull":true}})))
            .mount(&server).await;
        let r = client(&server, Some("t"))
            .repo("b", "aa-commons")
            .await
            .unwrap();
        assert_eq!(r.parent, Some(("a".into(), "aa-commons".into())));
        assert!(r.permissions.unwrap().push);
    }

    #[tokio::test]
    async fn status_codes_map_to_distinct_errors() {
        let server = MockServer::start().await;
        for (code, headers, want) in [
            (401, vec![], "Unauthorized"),
            (404, vec![], "NotFound"),
            (
                403,
                vec![
                    ("x-ratelimit-remaining", "0"),
                    ("x-ratelimit-reset", "1900000000"),
                ],
                "RateLimited { reset_epoch: 1900000000 }",
            ),
        ] {
            server.reset().await;
            let mut t = ResponseTemplate::new(code).set_body_json(json!({"message":"m"}));
            for (k, v) in headers {
                t = t.insert_header(k, v);
            }
            Mock::given(method("GET"))
                .and(path("/user"))
                .respond_with(t)
                .mount(&server)
                .await;
            assert_eq!(
                format!("{:?}", client(&server, Some("t")).user().await.unwrap_err()),
                want
            );
        }
    }

    #[tokio::test]
    async fn create_repo_does_not_auto_init() {
        let server = MockServer::start().await;
        Mock::given(method("POST"))
            .and(path("/user/repos"))
            .and(body_partial_json(
                json!({"name":"aa-test","auto_init":false,"private":false}),
            ))
            .respond_with(ResponseTemplate::new(201).set_body_json(repo_json("a", "aa-test")))
            .expect(1)
            .mount(&server)
            .await;
        assert_eq!(
            client(&server, Some("t"))
                .create_repo("aa-test", "")
                .await
                .unwrap()
                .name,
            "aa-test"
        );
    }

    #[tokio::test]
    async fn create_repo_name_exists_is_its_own_error() {
        let server = MockServer::start().await;
        Mock::given(method("POST"))
            .and(path("/user/repos"))
            .respond_with(ResponseTemplate::new(422).set_body_json(json!({"message":"Repository creation failed.","errors":[{"resource":"Repository","code":"custom","field":"name","message":"name already exists on this account"}]})))
            .mount(&server)
            .await;
        let e = client(&server, Some("t"))
            .create_repo("x", "")
            .await
            .unwrap_err();
        assert!(matches!(e, ApiError::NameExists), "{e:?}");
    }

    #[tokio::test]
    async fn validation_error_keeps_the_details() {
        let server = MockServer::start().await;
        Mock::given(method("POST"))
            .and(path("/user/repos"))
            .respond_with(ResponseTemplate::new(422).set_body_json(json!({"message":"Repository creation failed.","errors":[{"message":"name is too long"},{"message":"description is bad"}]})))
            .mount(&server)
            .await;
        let e = client(&server, Some("t"))
            .create_repo("x", "")
            .await
            .unwrap_err();
        assert_eq!(
            format!("{e:?}"),
            r#"Validation { message: "name is too long; description is bad" }"#
        );
    }

    #[tokio::test]
    async fn secondary_rate_limit_reads_retry_after() {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .and(path("/user"))
            .respond_with(
                ResponseTemplate::new(403)
                    .insert_header("retry-after", "60")
                    .set_body_json(json!({"message":"secondary rate limit"})),
            )
            .mount(&server)
            .await;
        let now = now_epoch();
        match client(&server, Some("t")).user().await.unwrap_err() {
            ApiError::RateLimited { reset_epoch } => {
                assert!(
                    (now + 55..=now + 65).contains(&reset_epoch),
                    "{reset_epoch}"
                )
            }
            e => panic!("{e:?}"),
        }
    }

    #[tokio::test]
    async fn set_topics_puts_names() {
        let server = MockServer::start().await;
        Mock::given(method("PUT"))
            .and(path("/repos/a/b/topics"))
            .and(header("accept", "application/vnd.github+json"))
            .and(header("authorization", "Bearer t"))
            .and(wiremock::matchers::body_json(json!({"names":["aa-repo"]})))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({"names":["aa-repo"]})))
            .expect(1)
            .mount(&server)
            .await;
        client(&server, Some("t"))
            .set_topics("a", "b", &["aa-repo"])
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn create_pull_and_read_merged_state() {
        let server = MockServer::start().await;
        Mock::given(method("POST"))
            .and(path("/repos/a/aa-test/pulls"))
            .and(body_partial_json(
                json!({"head":"b:aalib/p1","base":"main"}),
            ))
            .respond_with(ResponseTemplate::new(201).set_body_json(pull_json(7, "open", false)))
            .mount(&server)
            .await;
        Mock::given(method("GET"))
            .and(path("/repos/a/aa-test/pulls/7"))
            .respond_with(ResponseTemplate::new(200).set_body_json(pull_json(7, "closed", true)))
            .mount(&server)
            .await;
        let c = client(&server, Some("t"));
        assert_eq!(
            c.create_pull("a", "aa-test", "b:aalib/p1", "main", "제안", "")
                .await
                .unwrap()
                .number,
            7
        );
        let p = c.pull("a", "aa-test", 7).await.unwrap();
        assert!(p.merged && p.state == "closed");
    }

    #[tokio::test]
    async fn anonymous_repo_has_no_permissions() {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .and(path("/repos/a/aa-test"))
            .respond_with(ResponseTemplate::new(200).set_body_json(repo_json("a", "aa-test")))
            .mount(&server)
            .await;
        assert!(
            client(&server, None)
                .repo("a", "aa-test")
                .await
                .unwrap()
                .permissions
                .is_none()
        );
    }

    #[tokio::test]
    async fn scopes_fork_open_pulls_and_other_errors() {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .and(path("/user"))
            .respond_with(
                ResponseTemplate::new(200)
                    .insert_header("x-oauth-scopes", "public_repo, read:user")
                    .set_body_json(json!({"login":"a","id":5})),
            )
            .mount(&server)
            .await;
        Mock::given(method("POST"))
            .and(path("/repos/a/aa-test/forks"))
            .respond_with(ResponseTemplate::new(202).set_body_json(repo_json("b", "aa-test")))
            .mount(&server)
            .await;
        Mock::given(method("GET")).and(path("/repos/a/aa-test/pulls")).and(wiremock::matchers::query_param("state", "open"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!([{"number":3,"state":"open","html_url":"u","head":{"sha":"s","ref":"r"},"base":{"ref":"main"}}])))
            .mount(&server).await;
        Mock::given(method("POST"))
            .and(path("/user/repos"))
            .respond_with(
                ResponseTemplate::new(422)
                    .set_body_json(json!({"message":"name already exists","errors":[]})),
            )
            .mount(&server)
            .await;
        let c = client(&server, Some("t"));
        assert_eq!(c.scopes().await.unwrap(), vec!["public_repo", "read:user"]);
        assert_eq!(c.user().await.unwrap().login, "a");
        assert_eq!(c.fork("a", "aa-test").await.unwrap().owner, "b");
        let pulls = c.open_pulls("a", "aa-test").await.unwrap();
        assert_eq!((pulls[0].number, pulls[0].merged), (3, false));
        let e = c.create_repo("x", "").await.unwrap_err();
        assert_eq!(
            format!("{e:?}"),
            r#"Validation { message: "name already exists" }"#
        );
    }

    #[tokio::test]
    async fn pull_reads_its_title() {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .and(path("/repos/a/aa-test/pulls/7"))
            .respond_with(ResponseTemplate::new(200).set_body_json(pull_json(7, "open", false)))
            .mount(&server)
            .await;
        let p = client(&server, Some("t"))
            .pull("a", "aa-test", 7)
            .await
            .unwrap();
        assert_eq!(p.title, "제안");
    }

    #[tokio::test]
    async fn repo_reads_parent_of_a_copy() {
        let server = MockServer::start().await;
        let mut body = repo_json("b", "aa-test");
        body["fork"] = json!(true);
        body["parent"] = json!({"name":"aa-orig","owner":{"login":"a"}});
        Mock::given(method("GET"))
            .and(path("/repos/b/aa-test"))
            .respond_with(ResponseTemplate::new(200).set_body_json(body))
            .mount(&server)
            .await;
        let r = client(&server, None).repo("b", "aa-test").await.unwrap();
        assert!(r.fork);
        assert_eq!(r.parent, Some(("a".into(), "aa-orig".into())));
    }

    #[tokio::test]
    async fn create_pull_already_exists_is_pull_exists() {
        let server = MockServer::start().await;
        Mock::given(method("POST"))
            .and(path("/repos/a/aa-test/pulls"))
            .respond_with(ResponseTemplate::new(422).set_body_json(json!({"message":"Validation Failed","errors":[{"resource":"PullRequest","code":"custom","message":"A pull request already exists for b:aalib/proposal-abcdefghij."}]})))
            .mount(&server)
            .await;
        let e = client(&server, Some("t"))
            .create_pull("a", "aa-test", "b:x", "main", "t", "")
            .await
            .unwrap_err();
        assert!(matches!(e, ApiError::PullExists), "{e:?}");
    }

    #[tokio::test]
    async fn create_pull_without_changes_is_validation() {
        let server = MockServer::start().await;
        Mock::given(method("POST"))
            .and(path("/repos/a/aa-test/pulls"))
            .respond_with(ResponseTemplate::new(422).set_body_json(json!({"message":"Validation Failed","errors":[{"resource":"PullRequest","code":"custom","message":"No commits between main and b:x"}]})))
            .mount(&server)
            .await;
        let e = client(&server, Some("t"))
            .create_pull("a", "aa-test", "b:x", "main", "t", "")
            .await
            .unwrap_err();
        assert!(matches!(e, ApiError::Validation { .. }), "{e:?}");
    }

    #[tokio::test]
    async fn open_pull_by_head_sends_the_head_query() {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .and(path("/repos/a/aa-test/pulls"))
            .and(wiremock::matchers::query_param("state", "open"))
            .and(wiremock::matchers::query_param(
                "head",
                "me:aalib/proposal-abcdefghij",
            ))
            .respond_with(
                ResponseTemplate::new(200).set_body_json(json!([pull_json(9, "open", false)])),
            )
            .expect(1)
            .mount(&server)
            .await;
        let c = client(&server, Some("t"));
        let p = c
            .open_pull_by_head("a", "aa-test", "me:aalib/proposal-abcdefghij")
            .await
            .unwrap();
        assert_eq!(p.unwrap().number, 9);
    }

    #[tokio::test]
    async fn open_pull_by_head_none_when_empty() {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .and(path("/repos/a/aa-test/pulls"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!([])))
            .mount(&server)
            .await;
        assert!(
            client(&server, Some("t"))
                .open_pull_by_head("a", "aa-test", "me:x")
                .await
                .unwrap()
                .is_none()
        );
    }

    #[tokio::test]
    async fn writes_and_pull_reads_refuse_bad_owner_or_name() {
        let server = MockServer::start().await;
        Mock::given(wiremock::matchers::any())
            .respond_with(ResponseTemplate::new(204))
            .expect(0)
            .mount(&server)
            .await;
        let c = client(&server, Some("t"));
        for (owner, name) in [
            ("x/y/git/refs/heads/main?", "n"),
            ("o", "n/../../x"),
            ("..", "n"),
            ("o", "."),
            ("", "n"),
            ("o", "n?a=b"),
            ("o", "n#x"),
            ("o w", "n"),
        ] {
            let bad = |e: ApiError| matches!(e, ApiError::Validation { .. });
            let what = format!("{owner}/{name}");
            let e = c.close_pull(owner, name, 1).await.unwrap_err();
            assert!(bad(e), "close_pull {what}");
            let e = c.comment(owner, name, 1, "x").await.unwrap_err();
            assert!(bad(e), "comment {what}");
            let e = c.last_reply(owner, name, 1, "me").await.unwrap_err();
            assert!(bad(e), "last_reply {what}");
            let e = c.pulls_by_head(owner, name, "o", "b").await.unwrap_err();
            assert!(bad(e), "pulls_by_head {what}");
            assert!(
                bad(c.pull(owner, name, 1).await.unwrap_err()),
                "pull {what}"
            );
            let e = c.open_pull_by_head(owner, name, "o:b").await.unwrap_err();
            assert!(bad(e), "open_pull_by_head {what}");
            let e = c
                .create_pull(owner, name, "o:b", "main", "t", "b")
                .await
                .unwrap_err();
            assert!(bad(e), "create_pull {what}");
            assert!(bad(c.fork(owner, name).await.unwrap_err()), "fork {what}");
        }
    }

    #[tokio::test]
    async fn names_with_dots_dashes_and_underscores_are_allowed() {
        let server = MockServer::start().await;
        Mock::given(method("PATCH"))
            .and(path("/repos/A-b_c.d/x.y-z_/pulls/4"))
            .respond_with(ResponseTemplate::new(200).set_body_json(pull_json(4, "closed", false)))
            .expect(1)
            .mount(&server)
            .await;
        client(&server, Some("t"))
            .close_pull("A-b_c.d", "x.y-z_", 4)
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn fork_asks_for_default_branch_only() {
        let server = MockServer::start().await;
        Mock::given(method("POST"))
            .and(path("/repos/a/aa-test/forks"))
            .respond_with(ResponseTemplate::new(202).set_body_json(repo_json("b", "aa-test")))
            .expect(1)
            .mount(&server)
            .await;
        client(&server, Some("t"))
            .fork("a", "aa-test")
            .await
            .unwrap();
        let reqs = server.received_requests().await.unwrap();
        let body: Value = serde_json::from_slice(&reqs[0].body).unwrap();
        assert_eq!(body, json!({"default_branch_only": true}));
    }

    #[tokio::test]
    async fn pulls_by_head_encodes_branch_and_reads_fields() {
        let server = MockServer::start().await;
        let mut p = pull_json(5, "closed", false);
        p["body"] = Value::Null;
        p["user"] = json!({"login":"me"});
        p["created_at"] = json!("2025-12-10T00:00:00Z");
        p["head"]["repo"] = json!({"owner":{"login":"me"}});
        Mock::given(method("GET"))
            .and(path("/repos/o/n/pulls"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!([p])))
            .expect(1)
            .mount(&server)
            .await;
        let pulls = client(&server, Some("t"))
            .pulls_by_head("o", "n", "me", "주제/하나")
            .await
            .unwrap();
        let reqs = server.received_requests().await.unwrap();
        let query = reqs[0].url.query().unwrap().to_string();
        assert!(
            query.contains("head=me:%EC%A3%BC%EC%A0%9C%2F%ED%95%98%EB%82%98"),
            "{query}"
        );
        for part in ["state=all", "sort=created", "direction=desc", "per_page=5"] {
            assert!(query.split('&').any(|q| q == part), "{part} in {query}");
        }
        assert_eq!(pulls.len(), 1);
        let p = &pulls[0];
        assert_eq!(p.author, "me");
        assert_eq!(p.created_at, 1765324800);
        assert_eq!(p.head_owner.as_deref(), Some("me"));
        assert_eq!(p.body, "");
    }

    #[tokio::test]
    async fn pull_with_deleted_head_repo_has_no_head_owner() {
        let server = MockServer::start().await;
        let mut p = pull_json(6, "closed", false);
        p["head"]["repo"] = Value::Null;
        Mock::given(method("GET"))
            .and(path("/repos/a/aa-test/pulls/6"))
            .respond_with(ResponseTemplate::new(200).set_body_json(p))
            .mount(&server)
            .await;
        let p = client(&server, Some("t"))
            .pull("a", "aa-test", 6)
            .await
            .unwrap();
        assert_eq!(p.head_owner, None);
        assert_eq!(p.author, "");
        assert_eq!(p.created_at, 0);
    }

    #[test]
    fn rfc3339_parses_only_the_utc_second_form() {
        assert_eq!(parse_rfc3339("2025-12-10T00:00:00Z"), 1765324800);
        assert_eq!(parse_rfc3339("1970-01-01T00:00:01Z"), 1);
        assert_eq!(parse_rfc3339("2024-02-29T12:00:00Z"), 1709208000);
        assert_eq!(parse_rfc3339("2025-12-10T00:00:00+09:00"), 0);
        assert_eq!(parse_rfc3339("2025-13-10T00:00:00Z"), 0);
        assert_eq!(parse_rfc3339("garbage"), 0);
        assert_eq!(parse_rfc3339(""), 0);
    }

    #[tokio::test]
    async fn close_pull_patches_state_closed() {
        let server = MockServer::start().await;
        Mock::given(method("PATCH"))
            .and(path("/repos/o/n/pulls/7"))
            .respond_with(ResponseTemplate::new(200).set_body_json(pull_json(7, "closed", false)))
            .expect(1)
            .mount(&server)
            .await;
        let p = client(&server, Some("t"))
            .close_pull("o", "n", 7)
            .await
            .unwrap();
        assert_eq!(p.state, "closed");
        let reqs = server.received_requests().await.unwrap();
        let body: Value = serde_json::from_slice(&reqs[0].body).unwrap();
        assert_eq!(body, json!({"state": "closed"}));
    }

    #[tokio::test]
    async fn number_zero_is_refused_without_a_request() {
        let server = MockServer::start().await;
        Mock::given(wiremock::matchers::any())
            .respond_with(ResponseTemplate::new(204))
            .expect(0)
            .mount(&server)
            .await;
        let c = client(&server, Some("t"));
        let bad = |e: ApiError| matches!(e, ApiError::Validation { .. });
        assert!(bad(c.close_pull("o", "n", 0).await.unwrap_err()));
        assert!(bad(c.comment("o", "n", 0, "x").await.unwrap_err()));
        assert!(bad(c.last_reply("o", "n", 0, "me").await.unwrap_err()));
    }

    #[tokio::test]
    async fn comment_posts_body() {
        let server = MockServer::start().await;
        Mock::given(method("POST"))
            .and(path("/repos/o/n/issues/7/comments"))
            .respond_with(ResponseTemplate::new(201).set_body_json(json!({"id": 1})))
            .expect(1)
            .mount(&server)
            .await;
        client(&server, Some("t"))
            .comment("o", "n", 7, "고맙습니다")
            .await
            .unwrap();
        let reqs = server.received_requests().await.unwrap();
        let body: Value = serde_json::from_slice(&reqs[0].body).unwrap();
        assert_eq!(body, json!({"body": "고맙습니다"}));
    }

    #[tokio::test]
    async fn comments_merge_talk_and_reviews_in_time_order() {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .and(path("/repos/o/n/issues/7/comments"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!([
                {"user":{"login":"me"},"body":"올립니다","created_at":"2025-12-09T00:00:00Z"},
                {"user":{"login":"주인"},"body":"고마워요","created_at":"2025-12-11T00:00:00Z"},
                {"user":null,"body":"  ","created_at":"2025-12-12T00:00:00Z"},
            ])))
            .mount(&server)
            .await;
        Mock::given(method("GET"))
            .and(path("/repos/o/n/pulls/7/reviews"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!([
                {"user":{"login":"주인"},"body":"여기를 고쳐 주세요","submitted_at":"2025-12-10T00:00:00Z","state":"CHANGES_REQUESTED"},
                {"user":{"login":"주인"},"body":"","submitted_at":"2025-12-13T00:00:00Z","state":"APPROVED"},
            ])))
            .mount(&server)
            .await;
        let c = client(&server, Some("t"));
        let said = c.comments("o", "n", 7).await.unwrap();
        let got: Vec<(&str, &str)> = said
            .iter()
            .map(|r| (r.author.as_str(), r.body.as_str()))
            .collect();
        assert_eq!(
            got,
            [
                ("me", "올립니다"),
                ("주인", "여기를 고쳐 주세요"),
                ("주인", "고마워요")
            ]
        );
        assert!(c.comments("o", "n", 0).await.is_err());
    }

    #[tokio::test]
    async fn recent_comments_carry_the_proposal_number() {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .and(path("/repos/o/n/issues/comments"))
            .and(wiremock::matchers::query_param("direction", "desc"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!([
                {"user":{"login":"주인"},"body":"둘째","created_at":"2025-12-11T00:00:00Z","issue_url":"https://api.github.com/repos/o/n/issues/7"},
                {"user":{"login":"me"},"body":"첫째","created_at":"2025-12-10T00:00:00Z","issue_url":"https://api.github.com/repos/o/n/issues/12"},
                {"user":null,"body":"번호 없음","created_at":"2025-12-09T00:00:00Z","issue_url":""},
            ])))
            .mount(&server)
            .await;
        let got = client(&server, Some("t"))
            .recent_comments("o", "n")
            .await
            .unwrap();
        let brief: Vec<(u64, &str)> = got.iter().map(|(n, r)| (*n, r.author.as_str())).collect();
        assert_eq!(brief, [(7, "주인"), (12, "me")]);
    }

    #[tokio::test]
    async fn last_reply_skips_my_own_comments() {
        let comment = |who: &str, body: &str, at: &str| json!({"user":{"login":who},"body":body,"created_at":at});
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .and(path("/repos/o/n/issues/7/comments"))
            .and(wiremock::matchers::query_param("per_page", "100"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!([
                comment("me", "올립니다", "2025-12-09T00:00:00Z"),
                comment("주인", "고쳐 주세요", "2025-12-10T00:00:00Z"),
                comment("me", "고쳤어요", "2025-12-11T00:00:00Z"),
            ])))
            .mount(&server)
            .await;
        Mock::given(method("GET"))
            .and(path("/repos/o/n/issues/8/comments"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!([comment(
                "me",
                "올립니다",
                "2025-12-09T00:00:00Z"
            )])))
            .mount(&server)
            .await;
        let c = client(&server, Some("t"));
        let r = c.last_reply("o", "n", 7, "me").await.unwrap().unwrap();
        assert_eq!(r.author, "주인");
        assert_eq!(r.body, "고쳐 주세요");
        assert_eq!(r.created_at, 1765324800);
        assert!(c.last_reply("o", "n", 8, "me").await.unwrap().is_none());
    }

    #[tokio::test]
    async fn delete_branch_builds_the_path() {
        let server = MockServer::start().await;
        Mock::given(method("DELETE"))
            .respond_with(ResponseTemplate::new(204))
            .expect(1)
            .mount(&server)
            .await;
        client(&server, Some("t"))
            .delete_branch("o", "n", "feature/한글")
            .await
            .unwrap();
        let reqs = server.received_requests().await.unwrap();
        assert_eq!(
            reqs[0].url.path(),
            "/repos/o/n/git/refs/heads/feature/%ED%95%9C%EA%B8%80"
        );
        assert_eq!(reqs[0].url.query(), None);
    }

    #[tokio::test]
    async fn delete_branch_missing_is_ok() {
        let server = MockServer::start().await;
        for code in [404, 422] {
            server.reset().await;
            Mock::given(method("DELETE"))
                .and(path("/repos/o/n/git/refs/heads/x"))
                .respond_with(
                    ResponseTemplate::new(code)
                        .set_body_json(json!({"message":"Reference does not exist"})),
                )
                .expect(1)
                .mount(&server)
                .await;
            client(&server, Some("t"))
                .delete_branch("o", "n", "x")
                .await
                .unwrap_or_else(|e| panic!("{code}: {e:?}"));
        }
    }

    #[tokio::test]
    async fn delete_branch_refused_422_is_an_error() {
        let server = MockServer::start().await;
        Mock::given(method("DELETE"))
            .and(path("/repos/o/n/git/refs/heads/x"))
            .respond_with(
                ResponseTemplate::new(422)
                    .set_body_json(json!({"message":"Cannot delete this protected branch"})),
            )
            .expect(1)
            .mount(&server)
            .await;
        let e = client(&server, Some("t"))
            .delete_branch("o", "n", "x")
            .await
            .unwrap_err();
        assert!(matches!(e, ApiError::Validation { .. }), "{e:?}");
    }

    #[tokio::test]
    async fn delete_branch_refuses_a_bad_name() {
        let server = MockServer::start().await;
        Mock::given(wiremock::matchers::any())
            .respond_with(ResponseTemplate::new(204))
            .expect(0)
            .mount(&server)
            .await;
        let c = client(&server, Some("t"));
        for branch in [
            "", "a/../b", "a//b", "/a", "a/", "..", "a/..", ".", "a/./b", "./a", "a/.",
        ] {
            let e = c.delete_branch("o", "n", branch).await.unwrap_err();
            assert!(matches!(e, ApiError::Validation { .. }), "{branch:?}");
        }
        let e = c.delete_branch("o", "n/../x", "a").await.unwrap_err();
        assert!(matches!(e, ApiError::Validation { .. }));
    }

    #[tokio::test]
    async fn delete_branch_reports_forbidden() {
        let server = MockServer::start().await;
        Mock::given(method("DELETE"))
            .and(path("/repos/o/n/git/refs/heads/x"))
            .respond_with(ResponseTemplate::new(403).set_body_json(json!({"message":"no"})))
            .expect(1)
            .mount(&server)
            .await;
        let e = client(&server, Some("t"))
            .delete_branch("o", "n", "x")
            .await
            .unwrap_err();
        assert!(matches!(e, ApiError::Forbidden { .. }), "{e:?}");
    }

    /// 이 파일이 보내는 쓰기 요청은 앱이 GitHub에 쓰는 일의 목록과 정확히 같다(저장소 지우기, 설정 바꾸기,
    /// 합치기 같은 요청을 보내는 코드가 생기면 실패한다).
    #[test]
    fn writes_are_only_the_allowed_ones() {
        let source = include_str!("rest.rs");
        let code = &source[..source.find("#[cfg(test)]").unwrap()];
        let mut writes = Vec::new();
        for (i, _) in code.match_indices("Method::") {
            let rest = &code[i + "Method::".len()..];
            let verb: String = rest
                .chars()
                .take_while(|c| c.is_ascii_uppercase())
                .collect();
            if verb == "GET" {
                continue;
            }
            let start = rest.find('"').unwrap() + 1;
            let end = start + rest[start..].find('"').unwrap();
            writes.push(format!("{verb} {}", &rest[start..end]));
        }
        writes.sort();
        assert_eq!(
            writes,
            [
                "DELETE /repos/{owner}/{name}/git/refs/heads/{branch}",
                "PATCH /repos/{owner}/{name}/pulls/{number}",
                "POST /repos/{owner}/{name}/forks",
                "POST /repos/{owner}/{name}/issues/{number}/comments",
                "POST /repos/{owner}/{name}/pulls",
                "POST /user/repos",
                "PUT /repos/{owner}/{name}/topics",
            ]
        );
        // 요청은 모두 `request`를 거친다(메서드를 직접 고르는 다른 길이 없다).
        for direct in [".delete(", ".put(", ".patch(", ".post("] {
            assert!(!code.contains(direct), "{direct}");
        }
    }
}
