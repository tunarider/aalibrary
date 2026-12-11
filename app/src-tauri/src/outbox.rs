//! 제안 보내기와 거두기, 보낸 제안의 결과 확인.
//! REST를 부르는 동안 `Library`의 잠금을 잡지 않는다. 토큰은 오류 값, 로그, 주소 어디에도 싣지 않는다.

use crate::account::{Accounts, api_error};
use crate::copy::{CopyWait, InFlight};
use crate::publish::{drawer_credentials, on_lib, publish_held};
use aa_app::{
    AppError, Credentials, Library, Place, ProposalPreview, RepoEntry, SentProposal, SentState,
    parse_address,
};
use aa_github::{ApiError, Client, Pull};
use std::sync::Arc;

pub(crate) fn client(accounts: &Accounts, creds: &Credentials) -> Client {
    Client::new(
        accounts.endpoints().clone(),
        Some(creds.token().to_string()),
    )
}

pub(crate) fn entry_of(lib: &Library, key: &str) -> Result<RepoEntry, AppError> {
    lib.entries()
        .into_iter()
        .find(|e| e.key == key)
        .ok_or_else(|| AppError::UnknownRepo { key: key.into() })
}

fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// 제안의 결과. 아직 열려 있으면 `None`. 목록 응답은 `merged`를 싣지 않으므로 하나씩 읽은 것에만 쓴다.
fn result_of(pull: &Pull) -> Option<SentState> {
    if pull.merged {
        Some(SentState::Accepted)
    } else if pull.state != "open" {
        Some(SentState::Declined)
    } else {
        None
    }
}

/// 받은 쪽이 남긴 마지막 답변(내가 쓴 것은 빼고). 읽지 못하면 `None`.
async fn reply_of(client: &Client, p: &SentProposal, login: &str) -> Option<String> {
    match client
        .last_reply(&p.target_owner, &p.target_name, p.number, login)
        .await
    {
        Ok(reply) => reply.map(|r| r.body),
        Err(_) => None,
    }
}

/// 보낸 제안의 기록을 `state`와 답변으로 맞추고 맞춘 기록을 돌려준다. 바뀐 것이 있으면 `true`도.
async fn settle(
    lib: &Arc<Library>,
    p: SentProposal,
    state: SentState,
    reply: Option<String>,
) -> Result<(SentProposal, bool), AppError> {
    let (k, b, r) = (p.key.clone(), p.branch.clone(), reply.clone());
    let changed = on_lib(lib, move |l| l.settle_sent(&k, &b, state, r)).await?;
    Ok((SentProposal { state, reply, ..p }, changed))
}

pub async fn preview(lib: &Arc<Library>, key: &str) -> Result<ProposalPreview, AppError> {
    let key = key.to_string();
    on_lib(lib, move |l| l.proposal_preview(&key)).await
}

/// 지금 브랜치를 제안으로 보낸다: 게시(올릴 것이 없으면 그대로 지나간다. 사본이 필요하면 `allow_copy`) →
/// 열린 제안이 있으면 그것, 없으면 새로 연다 → 기록한다. 같은 키의 게시나 보내기가 돌고 있으면 `Busy`.
/// 게시부터 기록까지 그 키의 올리는 중 표시를 잡는다. `branch`는 화면이 보여 준 브랜치다: 지금 브랜치가
/// 그것이 아니면(그사이 바뀌면) 아무것도 올리지 않고 `BranchChanged`.
#[allow(clippy::too_many_arguments)]
pub async fn send(
    lib: &Arc<Library>,
    accounts: &Arc<Accounts>,
    in_flight: &InFlight,
    key: &str,
    branch: &str,
    message: &str,
    allow_copy: bool,
    wait: CopyWait,
) -> Result<SentProposal, AppError> {
    let _sending = in_flight.begin(key)?;
    // 보낼 수 없는 브랜치(기본 브랜치, 연동되지 않은 저장소)는 게시하기 전에 거절한다. 주인이 나인
    // 저장소의 기본 브랜치는 게시할 수 있으므로, 거절하지 않으면 보내기가 기본 브랜치를 게시해 버린다.
    let k = key.to_string();
    let info = on_lib(lib, move |l| l.repo_info_of(&k)).await?;
    if !info.linked || info.branch == info.default_branch {
        return Err(AppError::ReadOnly { key: key.into() });
    }
    // 화면이 보여 준 브랜치만 게시하고 보낸다. 지금 브랜치가 그것이 아니면(그사이 바뀌면) `BranchChanged`로 멈춘다.
    if info.branch != branch {
        return Err(AppError::BranchChanged);
    }
    let branch = branch.to_string();
    publish_held(lib, accounts, key, Some(&branch), message, allow_copy, wait).await?;
    let creds = drawer_credentials(lib, accounts).await?;
    let (k, m) = (key.to_string(), message.to_string());
    let (head, entry) = on_lib(lib, move |l| {
        Ok((l.proposal_head_for(&k, &branch, &m)?, entry_of(l, &k)?))
    })
    .await?;
    let client = client(accounts, &creds);
    let spec = format!("{}:{}", head.head_owner, head.branch);
    let found = client
        .open_pull_by_head(&entry.owner, &entry.name, &spec)
        .await
        .map_err(api_error)?;
    let pull = match found {
        Some(p) => p,
        None => match client
            .create_pull(
                &entry.owner,
                &entry.name,
                &spec,
                &head.base,
                &head.title,
                &head.body,
            )
            .await
        {
            Ok(p) => p,
            // 그사이 다른 곳에서 열었다.
            Err(ApiError::PullExists) => client
                .open_pull_by_head(&entry.owner, &entry.name, &spec)
                .await
                .map_err(api_error)?
                .ok_or_else(|| crate::internal("열려 있다는 제안을 찾지 못했습니다"))?,
            Err(e) => return Err(api_error(e)),
        },
    };
    let record = SentProposal {
        key: key.to_string(),
        branch: head.branch,
        number: pull.number,
        title: if pull.title.is_empty() {
            head.title
        } else {
            pull.title
        },
        sent_at: now(),
        target_owner: entry.owner,
        target_name: entry.name,
        state: SentState::Open,
        url: pull.html_url,
        reply: None,
    };
    let r = record.clone();
    on_lib(lib, move |l| l.record_sent(r)).await?;
    Ok(record)
}

/// 기다리는 제안을 거둔다(닫는다). 기록이 없거나 이미 결과가 적혀 있으면 `ProposalClosed`.
/// GitHub에서 이미 닫혀 있으면 닫지 않고 기록을 실제 상태로 맞춰 돌려준다. 같은 키의 게시, 보내기, 수락,
/// 거절이 돌고 있으면 `Busy`.
pub async fn withdraw(
    lib: &Arc<Library>,
    accounts: &Arc<Accounts>,
    in_flight: &InFlight,
    key: &str,
    branch: &str,
) -> Result<SentProposal, AppError> {
    let _busy = in_flight.begin(key)?;
    let creds = drawer_credentials(lib, accounts).await?;
    let (k, b) = (key.to_string(), branch.to_string());
    let record = on_lib(lib, move |l| {
        Ok(l.sent().into_iter().find(|p| p.key == k && p.branch == b))
    })
    .await?;
    let record = match record {
        Some(p) if p.state == SentState::Open => p,
        _ => return Err(AppError::ProposalClosed),
    };
    let client = client(accounts, &creds);
    let pull = client
        .pull(&record.target_owner, &record.target_name, record.number)
        .await
        .map_err(api_error)?;
    if let Some(state) = result_of(&pull) {
        let reply = reply_of(&client, &record, &creds.login).await;
        return Ok(settle(lib, record, state, reply).await?.0);
    }
    client
        .close_pull(&record.target_owner, &record.target_name, record.number)
        .await
        .map_err(api_error)?;
    Ok(settle(lib, record, SentState::Withdrawn, None).await?.0)
}

/// 기다리는 제안의 결과를 확인한다. 이번에 결과가 새로 나온 것만 돌려준다. key가 None이면 전부.
pub async fn check(
    lib: &Arc<Library>,
    accounts: &Arc<Accounts>,
    key: Option<&str>,
) -> Result<Vec<SentProposal>, AppError> {
    check_sent(lib, accounts, key, false).await
}

/// `check`의 몸통. `discover`면(사람이 누른 새로고침) 그 저장소에서 기록이 없는 내 브랜치의 제안도 찾아
/// 기록한다(다른 컴퓨터에서 보낸 제안). 제안 하나를 묻다 난 오류는 건너뛰고, 토큰이 거절되면 멈춘다.
pub(crate) async fn check_sent(
    lib: &Arc<Library>,
    accounts: &Arc<Accounts>,
    key: Option<&str>,
    discover: bool,
) -> Result<Vec<SentProposal>, AppError> {
    let creds = drawer_credentials(lib, accounts).await?;
    let client = client(accounts, &creds);
    let only = key.map(String::from);
    let open: Vec<SentProposal> = on_lib(lib, move |l| {
        Ok(l.sent()
            .into_iter()
            .filter(|p| p.state == SentState::Open && only.as_ref().is_none_or(|k| *k == p.key))
            .collect())
    })
    .await?;
    let mut settled = Vec::new();
    for p in open {
        let pull = match client.pull(&p.target_owner, &p.target_name, p.number).await {
            Ok(pull) => pull,
            Err(ApiError::Unauthorized) => return Err(AppError::LoginExpired),
            Err(_) => continue,
        };
        let Some(state) = result_of(&pull) else {
            continue;
        };
        let reply = reply_of(&client, &p, &creds.login).await;
        // 그사이 다른 확인이 먼저 적었으면 두 번 알리지 않는다.
        if let (record, true) = settle(lib, p, state, reply).await? {
            settled.push(record);
        }
    }
    if discover && let Some(key) = key {
        discover_sent(lib, &client, &creds, key).await?;
    }
    Ok(settled)
}

/// 기록이 없는 내 브랜치(원격에 있는 것)마다 그 브랜치로 연 가장 최근 제안을 찾아 기록한다.
async fn discover_sent(
    lib: &Arc<Library>,
    client: &Client,
    creds: &Credentials,
    key: &str,
) -> Result<(), AppError> {
    let k = key.to_string();
    let (entry, branches) = on_lib(lib, move |l| Ok((entry_of(l, &k)?, l.branches(&k)?))).await?;
    if !entry.linked() {
        return Ok(());
    }
    for b in branches {
        if !b.mine || !b.published || b.is_default || b.proposal.is_some() {
            continue;
        }
        let head_owner = match b.place {
            Place::Origin => entry.owner.clone(),
            Place::Fork => match entry.fork.as_deref().map(parse_address) {
                Some(Ok(a)) => a.owner,
                _ => continue,
            },
            Place::Local => continue,
        };
        let first = match client
            .pulls_by_head(&entry.owner, &entry.name, &head_owner, &b.name)
            .await
        {
            Ok(pulls) => pulls.into_iter().next(),
            Err(ApiError::Unauthorized) => return Err(AppError::LoginExpired),
            Err(_) => continue,
        };
        let Some(first) = first else {
            continue;
        };
        // 목록 응답에는 합쳐졌는지가 없어 닫힌 것은 하나만 다시 읽는다.
        let pull = if first.state == "open" {
            first
        } else {
            match client.pull(&entry.owner, &entry.name, first.number).await {
                Ok(p) => p,
                Err(ApiError::Unauthorized) => return Err(AppError::LoginExpired),
                Err(_) => continue,
            }
        };
        let mut record = SentProposal {
            key: key.to_string(),
            branch: b.name,
            number: pull.number,
            title: pull.title.clone(),
            sent_at: pull.created_at,
            target_owner: entry.owner.clone(),
            target_name: entry.name.clone(),
            state: result_of(&pull).unwrap_or(SentState::Open),
            url: pull.html_url.clone(),
            reply: None,
        };
        if record.state != SentState::Open {
            record.reply = reply_of(client, &record, &creds.login).await;
        }
        on_lib(lib, move |l| l.record_sent(record)).await?;
    }
    Ok(())
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::access::Checked;
    use crate::account::MemorySecrets;
    use aa_app::{Credentials, EditOp, Me, Place, SentState, head_ref, parse_address, remote_ref};
    use aa_git::{Oid, Store};
    use aa_github::Endpoints;
    use serde_json::{Value, json};
    use std::path::{Path, PathBuf};
    use std::time::Duration;
    use wiremock::matchers::{method, path, query_param};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    pub(crate) const TOKEN: &str = "gho_secret_token_value";
    /// 시험에서 사본을 기다리는 시간.
    pub(crate) const QUICK: CopyWait = CopyWait {
        every: Duration::from_millis(10),
        limit: Duration::from_millis(200),
    };

    /// 로그인한 `tuna`(번호 7)의 서고와 가짜 GitHub. 원격은 `<remotes>/<owner>/<name>.git`.
    pub(crate) struct Env {
        pub remotes: tempfile::TempDir,
        pub data: tempfile::TempDir,
        pub lib: Arc<Library>,
        pub accounts: Arc<Accounts>,
        _acct_dir: tempfile::TempDir,
        pub server: MockServer,
        pub checked: Checked,
        pub in_flight: InFlight,
    }

    pub(crate) fn open_lib(remotes: &Path, data: &Path, login: &str, id: u64) -> Library {
        let root = remotes.to_path_buf();
        Library::open_with(
            data,
            Some(Me {
                login: login.into(),
                id,
            }),
            Box::new(move |a| {
                format!(
                    "file://{}",
                    root.join(a.owner.to_lowercase())
                        .join(format!("{}.git", a.name.to_lowercase()))
                        .display()
                )
            }),
        )
        .unwrap()
    }

    pub(crate) fn pull_json(
        number: u64,
        state: &str,
        merged: bool,
        sha: &str,
        base: &str,
    ) -> Value {
        json!({
            "number": number, "title": "제안 제목", "state": state, "merged": merged,
            "html_url": format!("https://github.com/x/y/pull/{number}"),
            "body": "본문", "user": {"login": "kim"}, "created_at": "2026-12-10T01:02:03Z",
            "head": {"sha": sha, "ref": "고침", "repo": {"owner": {"login": "kim"}}},
            "base": {"sha": "", "ref": base}
        })
    }

    pub(crate) fn repo_json(owner: &str, name: &str, push: bool) -> Value {
        json!({
            "name": name, "owner": {"login": owner},
            "clone_url": format!("https://github.com/{owner}/{name}.git"),
            "default_branch": "main", "private": false, "fork": false,
            "permissions": {"admin": false, "push": push, "pull": true}
        })
    }

    impl Env {
        pub(crate) async fn new() -> Env {
            aa_git::isolate_from_user_config().unwrap();
            let remotes = tempfile::tempdir().unwrap();
            let data = tempfile::tempdir().unwrap();
            let acct_dir = tempfile::tempdir().unwrap();
            let server = MockServer::start().await;
            let accounts = Accounts::new(
                acct_dir.path().to_path_buf(),
                Box::new(MemorySecrets::default()),
                Endpoints {
                    web: server.uri(),
                    api: server.uri(),
                },
                None,
            );
            accounts.sign_in_for_test("tuna", 7, TOKEN);
            Env {
                lib: Arc::new(open_lib(remotes.path(), data.path(), "tuna", 7)),
                remotes,
                data,
                accounts: Arc::new(accounts),
                _acct_dir: acct_dir,
                server,
                checked: Checked::new(),
                in_flight: InFlight::default(),
            }
        }

        pub(crate) fn remote_path(&self, owner: &str, name: &str) -> PathBuf {
            self.remotes
                .path()
                .join(owner.to_lowercase())
                .join(format!("{}.git", name.to_lowercase()))
        }

        pub(crate) fn remote(&self, owner: &str, name: &str) -> Store {
            Store::open(&self.remote_path(owner, name)).unwrap()
        }

        pub(crate) fn remote_tip(&self, owner: &str, name: &str, branch: &str) -> Option<Oid> {
            self.remote(owner, name).tip(&head_ref(branch)).unwrap()
        }

        /// `owner`의 다른 서고가 처음 게시해 둔 AA 저장소 원격.
        pub(crate) fn upstream(&self, owner: &str, name: &str) {
            let path = self.remote_path(owner, name);
            std::fs::create_dir_all(&path).unwrap();
            Store::init_bare(&path)
                .unwrap()
                .set_head(&head_ref("main"))
                .unwrap();
            let other_data = tempfile::tempdir().unwrap();
            let other = open_lib(self.remotes.path(), other_data.path(), owner, 1);
            let k = other.create_local("AA 모음").unwrap().key;
            other
                .first_publish(&k, &Credentials::new(owner, 1, "t"), name, "")
                .unwrap();
        }

        /// `owner`의 다른 서고가 `owner/name`의 브랜치 `branch`에 묶음 하나를 더해 게시하고, 그 끝을
        /// 원격의 제안 `number`(`refs/pull/<n>/head`)로 놓는다. 끝을 돌려준다.
        pub(crate) fn propose(&self, owner: &str, name: &str, number: u64, branch: &str) -> String {
            let other_data = tempfile::tempdir().unwrap();
            let other = open_lib(self.remotes.path(), other_data.path(), owner, 1);
            let key = other.subscribe(&format!("{owner}/{name}")).unwrap().key;
            other.create_branch(&key, branch, false).unwrap();
            add_bundle(&other, &key);
            other
                .publish(&key, &Credentials::new(owner, 1, "t"), "제안")
                .unwrap();
            let tip = self.remote_tip(owner, name, branch).unwrap();
            self.remote(owner, name)
                .force_ref(&format!("refs/pull/{number}/head"), tip)
                .unwrap();
            tip.to_string()
        }

        pub(crate) fn register(&self, address: &str) -> String {
            crate::do_subscribe(&self.lib, address).unwrap().key
        }

        pub(crate) fn bundle(&self, key: &str) {
            add_bundle(&self.lib, key);
        }

        /// GitHub이 사본을 만든 것처럼 원격 폴더를 그대로 복사한다.
        pub(crate) fn make_copy(&self, from: (&str, &str), to: (&str, &str)) {
            copy_dir(
                &self.remote_path(from.0, from.1),
                &self.remote_path(to.0, to.1),
            );
        }

        /// 남의 저장소 `other/aa`를 등록하고 내 사본 `tuna/aa`를 확인된 것으로 적은 뒤, 내 브랜치 `branch`를
        /// 만들어 고친다.
        pub(crate) fn foreign_with_copy(&self, branch: &str) -> String {
            self.upstream("other", "aa");
            self.make_copy(("other", "aa"), ("tuna", "aa"));
            let key = self.register("other/aa");
            self.lib
                .set_fork(&key, Some(&parse_address("tuna/aa").unwrap()))
                .unwrap();
            self.lib.create_branch(&key, branch, false).unwrap();
            self.bundle(&key);
            key
        }

        /// 내 저장소 `tuna/aa`를 등록하고 내 브랜치 `branch`를 만들어 고친다.
        pub(crate) fn mine_with_branch(&self, branch: &str) -> String {
            self.upstream("tuna", "aa");
            let key = self.register("tuna/aa");
            self.lib.create_branch(&key, branch, false).unwrap();
            self.bundle(&key);
            key
        }

        pub(crate) async fn mount(&self, m: &str, p: &str, status: u16, body: Value) {
            Mock::given(method(m))
                .and(path(p))
                .respond_with(ResponseTemplate::new(status).set_body_json(body))
                .mount(&self.server)
                .await;
        }

        /// `GET /repos/{o}/{n}/pulls?state=open&head=...`(열린 제안 찾기)에 `pulls`로 답한다.
        pub(crate) async fn open_by_head(&self, target: &str, head: &str, pulls: Value) {
            Mock::given(method("GET"))
                .and(path(format!("/repos/{target}/pulls")))
                .and(query_param("state", "open"))
                .and(query_param("head", head))
                .respond_with(ResponseTemplate::new(200).set_body_json(pulls))
                .mount(&self.server)
                .await;
        }

        /// `GET /repos/{o}/{n}/pulls?state=open&per_page=100`(열린 제안 전부)에 `pulls`로 답한다.
        pub(crate) async fn open_pulls(&self, target: &str, pulls: Value) {
            Mock::given(method("GET"))
                .and(path(format!("/repos/{target}/pulls")))
                .and(query_param("per_page", "100"))
                .respond_with(ResponseTemplate::new(200).set_body_json(pulls))
                .mount(&self.server)
                .await;
        }

        /// 제안 `number`의 상태. `times`가 있으면 그 횟수만 답하고 다음 것에 넘긴다.
        pub(crate) async fn pull(
            &self,
            target: &str,
            number: u64,
            body: Value,
            times: Option<u64>,
        ) {
            let mock = Mock::given(method("GET"))
                .and(path(format!("/repos/{target}/pulls/{number}")))
                .respond_with(ResponseTemplate::new(200).set_body_json(body));
            match times {
                Some(n) => mock.up_to_n_times(n).mount(&self.server).await,
                None => mock.mount(&self.server).await,
            }
        }

        pub(crate) async fn comments(&self, target: &str, number: u64, body: Value) {
            self.mount(
                "GET",
                &format!("/repos/{target}/issues/{number}/comments"),
                200,
                body,
            )
            .await;
        }

        /// 받은 요청을 "방법 경로"로.
        pub(crate) async fn requests(&self) -> Vec<String> {
            self.server
                .received_requests()
                .await
                .unwrap()
                .iter()
                .map(|r| format!("{} {}", r.method, r.url.path()))
                .collect()
        }

        pub(crate) async fn count(&self, request: &str) -> usize {
            self.requests()
                .await
                .iter()
                .filter(|r| r.as_str() == request)
                .count()
        }

        /// 그 방법과 경로로 받은 요청의 본문들.
        pub(crate) async fn bodies(&self, m: &str, p: &str) -> Vec<Value> {
            self.server
                .received_requests()
                .await
                .unwrap()
                .iter()
                .filter(|r| r.method.as_str() == m && r.url.path() == p)
                .map(|r| serde_json::from_slice(&r.body).unwrap())
                .collect()
        }

        /// 가짜 서버가 받은 쓰기 요청이 모두 앱이 GitHub에 쓰는 일의 목록 안에 있다.
        pub(crate) async fn assert_only_allowed_writes(&self) {
            for r in self.server.received_requests().await.unwrap() {
                let m = r.method.as_str().to_string();
                if m == "GET" {
                    continue;
                }
                let p = r.url.path().to_string();
                assert!(allowed_write(&m, &p), "허용되지 않은 쓰기: {m} {p}");
            }
        }

        pub(crate) async fn send(
            &self,
            key: &str,
            allow_copy: bool,
        ) -> Result<SentProposal, AppError> {
            let branch = self.lib.repo_info_of(key)?.branch;
            send(
                &self.lib,
                &self.accounts,
                &self.in_flight,
                key,
                &branch,
                "고쳤습니다\n자세히",
                allow_copy,
                QUICK,
            )
            .await
        }
    }

    /// 앱이 GitHub에 보내도 되는 쓰기: 저장소 만들기, 주제 붙이기, 사본 만들기, 제안 열기, 제안 닫기,
    /// 제안에 답변 남기기, 브랜치 지우기.
    pub(crate) fn allowed_write(m: &str, p: &str) -> bool {
        let s: Vec<&str> = p.trim_start_matches('/').split('/').collect();
        match (m, s.as_slice()) {
            ("POST", ["user", "repos"]) => true,
            ("PUT", ["repos", _, _, "topics"]) => true,
            ("POST", ["repos", _, _, "forks"]) => true,
            ("POST", ["repos", _, _, "pulls"]) => true,
            ("PATCH", ["repos", _, _, "pulls", n]) => n.parse::<u64>().is_ok(),
            ("POST", ["repos", _, _, "issues", n, "comments"]) => n.parse::<u64>().is_ok(),
            ("DELETE", ["repos", _, _, "git", "refs", "heads", branch @ ..]) => {
                !branch.is_empty() && branch.iter().all(|b| !b.is_empty())
            }
            _ => false,
        }
    }

    pub(crate) fn add_bundle(lib: &Library, key: &str) {
        lib.edit(
            key,
            EditOp::CreateBundle {
                parent: None,
                title: "묶음".into(),
            },
        )
        .unwrap();
    }

    pub(crate) fn copy_dir(from: &Path, to: &Path) {
        std::fs::create_dir_all(to).unwrap();
        for entry in std::fs::read_dir(from).unwrap() {
            let entry = entry.unwrap();
            let target = to.join(entry.file_name());
            if entry.file_type().unwrap().is_dir() {
                copy_dir(&entry.path(), &target);
            } else {
                std::fs::copy(entry.path(), &target).unwrap();
            }
        }
    }

    pub(crate) fn record(key: &str, branch: &str, number: u64) -> SentProposal {
        SentProposal {
            key: key.into(),
            branch: branch.into(),
            number,
            title: "제목".into(),
            sent_at: 10,
            target_owner: "other".into(),
            target_name: "aa".into(),
            state: SentState::Open,
            url: format!("https://github.com/other/aa/pull/{number}"),
            reply: None,
        }
    }

    #[test]
    fn allowed_writes_are_exactly_the_listed_ones() {
        for (m, p) in [
            ("POST", "/user/repos"),
            ("PUT", "/repos/a/b/topics"),
            ("POST", "/repos/a/b/forks"),
            ("POST", "/repos/a/b/pulls"),
            ("PATCH", "/repos/a/b/pulls/3"),
            ("POST", "/repos/a/b/issues/3/comments"),
            ("DELETE", "/repos/a/b/git/refs/heads/x"),
            ("DELETE", "/repos/a/b/git/refs/heads/feature/%ED%95%9C"),
        ] {
            assert!(allowed_write(m, p), "{m} {p}");
        }
        for (m, p) in [
            ("DELETE", "/repos/a/b"),
            ("DELETE", "/repos/a/b/git/refs/tags/x"),
            ("DELETE", "/repos/a/b/git/refs/heads"),
            ("DELETE", "/repos/a/b/git/refs/heads/"),
            ("DELETE", "/repos/a/b/git/refs/heads/a//b"),
            ("DELETE", "/repos/a/b/pulls/3"),
            ("PATCH", "/repos/a/b"),
            ("PUT", "/repos/a/b/pulls/3/merge"),
            ("POST", "/repos/a/b/git/refs"),
            ("PATCH", "/repos/a/b/git/refs/heads/main"),
            ("POST", "/repos/a/b/issues/3/labels"),
            ("PATCH", "/repos/a/b/issues/comments/9"),
            ("PUT", "/repos/a/b/collaborators/x"),
        ] {
            assert!(!allowed_write(m, p), "{m} {p}");
        }
    }

    #[tokio::test]
    async fn send_publishes_then_opens_one_proposal() {
        let env = Env::new().await;
        let key = env.foreign_with_copy("고침");
        env.open_by_head("other/aa", "tuna:고침", json!([])).await;
        env.mount(
            "POST",
            "/repos/other/aa/pulls",
            201,
            pull_json(12, "open", false, "abc", "main"),
        )
        .await;
        let sent = env.send(&key, false).await.unwrap();
        // 사본에 브랜치가 올라갔고, 원본에는 없다.
        assert!(env.remote_tip("tuna", "aa", "고침").is_some());
        assert_eq!(env.remote_tip("other", "aa", "고침"), None);
        let bodies = env.bodies("POST", "/repos/other/aa/pulls").await;
        assert_eq!(bodies.len(), 1);
        assert_eq!(bodies[0]["head"], "tuna:고침");
        assert_eq!(bodies[0]["base"], "main");
        assert_eq!(bodies[0]["title"], "고쳤습니다");
        assert_eq!(bodies[0]["body"], "고쳤습니다\n자세히");
        let records = env.lib.sent();
        assert_eq!(records.len(), 1);
        assert_eq!(records[0], sent);
        assert_eq!(
            (
                records[0].branch.as_str(),
                records[0].number,
                records[0].state
            ),
            ("고침", 12, SentState::Open)
        );
        assert_eq!(
            (
                records[0].target_owner.as_str(),
                records[0].target_name.as_str()
            ),
            ("other", "aa")
        );
        assert_eq!(records[0].url, "https://github.com/x/y/pull/12");
        // 브랜치 목록에도 보낸 제안이 보인다.
        let b = env.lib.branches(&key).unwrap();
        let b = b.iter().find(|b| b.name == "고침").unwrap();
        assert_eq!(b.proposal.as_ref().unwrap().state, SentState::Open);
        assert_eq!(b.place, Place::Fork);
        env.assert_only_allowed_writes().await;
    }

    #[tokio::test]
    async fn send_reuses_an_open_proposal() {
        let env = Env::new().await;
        let key = env.foreign_with_copy("고침");
        env.open_by_head(
            "other/aa",
            "tuna:고침",
            json!([pull_json(4, "open", false, "abc", "main")]),
        )
        .await;
        let sent = env.send(&key, false).await.unwrap();
        assert_eq!(env.count("POST /repos/other/aa/pulls").await, 0);
        assert_eq!(sent.number, 4);
        assert_eq!(env.lib.sent()[0].number, 4);
        env.assert_only_allowed_writes().await;
    }

    #[tokio::test]
    async fn send_finds_the_proposal_when_github_says_it_exists() {
        let env = Env::new().await;
        let key = env.foreign_with_copy("고침");
        // 처음 찾을 때는 없고, 열려고 하면 이미 있다고 한다(그사이 다른 곳에서 열었다).
        Mock::given(method("GET"))
            .and(path("/repos/other/aa/pulls"))
            .and(query_param("head", "tuna:고침"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!([])))
            .up_to_n_times(1)
            .mount(&env.server)
            .await;
        env.open_by_head(
            "other/aa",
            "tuna:고침",
            json!([pull_json(6, "open", false, "abc", "main")]),
        )
        .await;
        env.mount(
            "POST",
            "/repos/other/aa/pulls",
            422,
            json!({"message":"Validation Failed",
                   "errors":[{"message":"A pull request already exists for tuna:고침."}]}),
        )
        .await;
        assert_eq!(env.send(&key, false).await.unwrap().number, 6);
        assert_eq!(env.lib.sent()[0].number, 6);
    }

    #[tokio::test]
    async fn republish_does_not_open_a_second_proposal() {
        let env = Env::new().await;
        let key = env.foreign_with_copy("고침");
        env.open_by_head("other/aa", "tuna:고침", json!([])).await;
        env.mount(
            "POST",
            "/repos/other/aa/pulls",
            201,
            pull_json(12, "open", false, "abc", "main"),
        )
        .await;
        env.send(&key, false).await.unwrap();
        let before = env.remote_tip("tuna", "aa", "고침");
        env.bundle(&key);
        let out = crate::publish::do_publish(
            &env.lib,
            &env.accounts,
            &env.in_flight,
            &key,
            &env.lib.repo_info_of(&key).unwrap().branch,
            "더 고침",
            false,
            QUICK,
        )
        .await
        .unwrap();
        assert!(out.published);
        assert_ne!(env.remote_tip("tuna", "aa", "고침"), before);
        assert_eq!(env.count("POST /repos/other/aa/pulls").await, 1);
        assert_eq!(env.lib.sent().len(), 1);
        env.assert_only_allowed_writes().await;
    }

    #[tokio::test]
    async fn send_from_the_default_branch_publishes_nothing() {
        // 내 저장소의 기본 브랜치는 게시할 수 있지만 제안으로 보낼 수는 없다: 게시하기 전에 거절한다.
        let env = Env::new().await;
        let key = env.mine_with_branch("주제");
        env.lib.switch_branch(&key, "main").unwrap();
        env.bundle(&key);
        let before = env.remote_tip("tuna", "aa", "main");
        assert_eq!(
            env.send(&key, false).await,
            Err(AppError::ReadOnly { key: key.clone() })
        );
        assert_eq!(env.remote_tip("tuna", "aa", "main"), before);
        assert!(env.requests().await.is_empty());
        assert!(env.lib.pending(&key).unwrap().summary.bundles_added > 0);
    }

    #[tokio::test]
    async fn publishing_for_a_branch_that_is_no_longer_current_changes_nothing() {
        // 보내기는 처음 본 브랜치만 게시한다: 그사이 지금 브랜치가 바뀌었으면 아무것도 올리지 않는다.
        let env = Env::new().await;
        let key = env.mine_with_branch("주제");
        env.lib.create_branch(&key, "다른", false).unwrap();
        env.bundle(&key);
        let held = crate::publish::publish_held(
            &env.lib,
            &env.accounts,
            &key,
            Some("주제"),
            "게시",
            false,
            QUICK,
        )
        .await;
        assert_eq!(held, Err(AppError::BranchChanged));
        assert_eq!(env.remote_tip("tuna", "aa", "주제"), None);
        assert_eq!(env.remote_tip("tuna", "aa", "다른"), None);
        assert!(env.requests().await.is_empty());
    }

    #[tokio::test]
    async fn publish_and_send_refuse_a_branch_other_than_the_one_shown() {
        // 화면이 보여 준 브랜치('주제')와 지금 브랜치('다른')가 다르면 게시도 보내기도 아무것도 올리지 않는다.
        let env = Env::new().await;
        let key = env.mine_with_branch("주제");
        env.lib.create_branch(&key, "다른", false).unwrap();
        env.bundle(&key);
        let published = crate::publish::do_publish(
            &env.lib,
            &env.accounts,
            &env.in_flight,
            &key,
            "주제",
            "게시",
            false,
            QUICK,
        )
        .await;
        assert_eq!(published, Err(AppError::BranchChanged));
        let sent = send(
            &env.lib,
            &env.accounts,
            &env.in_flight,
            &key,
            "주제",
            "보냄",
            false,
            QUICK,
        )
        .await;
        assert_eq!(sent, Err(AppError::BranchChanged));
        assert_eq!(env.remote_tip("tuna", "aa", "주제"), None);
        assert_eq!(env.remote_tip("tuna", "aa", "다른"), None);
        assert!(env.requests().await.is_empty());
        assert!(env.lib.sent().is_empty());
    }

    #[tokio::test]
    async fn send_from_my_own_repo_uses_the_repo_branch() {
        let env = Env::new().await;
        let key = env.mine_with_branch("주제");
        env.open_by_head("tuna/aa", "tuna:주제", json!([])).await;
        env.mount(
            "POST",
            "/repos/tuna/aa/pulls",
            201,
            pull_json(3, "open", false, "abc", "main"),
        )
        .await;
        let sent = env.send(&key, false).await.unwrap();
        assert_eq!(sent.number, 3);
        assert!(env.remote_tip("tuna", "aa", "주제").is_some());
        let bodies = env.bodies("POST", "/repos/tuna/aa/pulls").await;
        assert_eq!(bodies[0]["head"], "tuna:주제");
        assert_eq!(bodies[0]["base"], "main");
        assert!(env.requests().await.iter().all(|r| !r.ends_with("/forks")));
        env.assert_only_allowed_writes().await;
    }

    #[tokio::test]
    async fn concurrent_send_is_refused() {
        let env = Env::new().await;
        let key = env.foreign_with_copy("고침");
        env.open_by_head("other/aa", "tuna:고침", json!([])).await;
        env.mount(
            "POST",
            "/repos/other/aa/pulls",
            201,
            pull_json(12, "open", false, "abc", "main"),
        )
        .await;
        let (a, b) = tokio::join!(env.send(&key, false), env.send(&key, false));
        let busy = AppError::Busy { key: key.clone() };
        assert!(
            (a.is_ok() && b == Err(busy.clone())) || (b.is_ok() && a == Err(busy)),
            "{a:?} {b:?}"
        );
        assert_eq!(env.count("POST /repos/other/aa/pulls").await, 1);
        // 끝나면 표시가 풀린다.
        assert!(!env.in_flight.contains(&key));
    }

    #[tokio::test]
    async fn withdraw_closes_and_marks_withdrawn() {
        let env = Env::new().await;
        let key = env.foreign_with_copy("고침");
        env.open_by_head("other/aa", "tuna:고침", json!([])).await;
        Mock::given(method("POST"))
            .and(path("/repos/other/aa/pulls"))
            .respond_with(
                ResponseTemplate::new(201).set_body_json(pull_json(12, "open", false, "a", "main")),
            )
            .up_to_n_times(1)
            .mount(&env.server)
            .await;
        env.mount(
            "POST",
            "/repos/other/aa/pulls",
            201,
            pull_json(13, "open", false, "a", "main"),
        )
        .await;
        env.pull(
            "other/aa",
            12,
            pull_json(12, "open", false, "a", "main"),
            None,
        )
        .await;
        env.mount(
            "PATCH",
            "/repos/other/aa/pulls/12",
            200,
            pull_json(12, "closed", false, "a", "main"),
        )
        .await;
        env.send(&key, false).await.unwrap();
        let out = withdraw(&env.lib, &env.accounts, &env.in_flight, &key, "고침")
            .await
            .unwrap();
        assert_eq!(out.state, SentState::Withdrawn);
        assert_eq!(out.number, 12);
        assert_eq!(
            env.bodies("PATCH", "/repos/other/aa/pulls/12").await,
            [json!({"state":"closed"})]
        );
        assert_eq!(env.lib.sent()[0].state, SentState::Withdrawn);
        // 이미 거둔 것은 다시 거둘 수 없다.
        assert_eq!(
            withdraw(&env.lib, &env.accounts, &env.in_flight, &key, "고침").await,
            Err(AppError::ProposalClosed)
        );
        // 다시 보내면 새 제안이 열린다.
        let again = env.send(&key, false).await.unwrap();
        assert_eq!((again.number, again.state), (13, SentState::Open));
        assert_eq!(env.lib.sent().len(), 1);
        assert_eq!(env.lib.sent()[0].number, 13);
        env.assert_only_allowed_writes().await;
    }

    #[tokio::test]
    async fn withdraw_is_busy_while_the_repo_is_being_sent() {
        let env = Env::new().await;
        let key = env.foreign_with_copy("고침");
        env.lib.record_sent(record(&key, "고침", 12)).unwrap();
        let held = env.in_flight.begin(&key).unwrap();
        assert_eq!(
            withdraw(&env.lib, &env.accounts, &env.in_flight, &key, "고침").await,
            Err(AppError::Busy { key: key.clone() })
        );
        assert!(env.requests().await.is_empty());
        drop(held);
        env.pull(
            "other/aa",
            12,
            pull_json(12, "open", false, "a", "main"),
            None,
        )
        .await;
        env.mount(
            "PATCH",
            "/repos/other/aa/pulls/12",
            200,
            pull_json(12, "closed", false, "a", "main"),
        )
        .await;
        let out = withdraw(&env.lib, &env.accounts, &env.in_flight, &key, "고침")
            .await
            .unwrap();
        assert_eq!(out.state, SentState::Withdrawn);
        assert!(!env.in_flight.contains(&key));
    }

    #[tokio::test]
    async fn withdraw_of_an_already_closed_proposal_records_the_real_state() {
        let env = Env::new().await;
        let key = env.foreign_with_copy("고침");
        env.lib.record_sent(record(&key, "고침", 12)).unwrap();
        env.pull(
            "other/aa",
            12,
            pull_json(12, "closed", true, "a", "main"),
            None,
        )
        .await;
        env.comments("other/aa", 12, json!([])).await;
        let out = withdraw(&env.lib, &env.accounts, &env.in_flight, &key, "고침")
            .await
            .unwrap();
        assert_eq!(out.state, SentState::Accepted);
        assert_eq!(env.lib.sent()[0].state, SentState::Accepted);
        assert_eq!(env.count("PATCH /repos/other/aa/pulls/12").await, 0);
    }

    #[tokio::test]
    async fn check_reports_each_result_once_with_reply() {
        let env = Env::new().await;
        let key = env.foreign_with_copy("고침");
        env.lib.record_sent(record(&key, "고침", 12)).unwrap();
        env.lib.create_branch(&key, "둘째", false).unwrap();
        env.lib.record_sent(record(&key, "둘째", 13)).unwrap();
        env.pull(
            "other/aa",
            12,
            pull_json(12, "closed", false, "a", "main"),
            None,
        )
        .await;
        env.pull(
            "other/aa",
            13,
            pull_json(13, "open", false, "b", "main"),
            None,
        )
        .await;
        env.comments(
            "other/aa",
            12,
            json!([
                {"user":{"login":"other"},"body":"다음에","created_at":"2026-12-10T00:00:00Z"},
                {"user":{"login":"tuna"},"body":"알겠습니다","created_at":"2026-12-10T00:01:00Z"}
            ]),
        )
        .await;
        let out = check(&env.lib, &env.accounts, None).await.unwrap();
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].number, 12);
        assert_eq!(out[0].state, SentState::Declined);
        assert_eq!(out[0].reply.as_deref(), Some("다음에"));
        let stored = env.lib.sent();
        let first = stored.iter().find(|p| p.number == 12).unwrap();
        assert_eq!(first.state, SentState::Declined);
        assert_eq!(first.reply.as_deref(), Some("다음에"));
        assert_eq!(
            stored.iter().find(|p| p.number == 13).unwrap().state,
            SentState::Open
        );
        // 다시 확인하면 새로 나온 결과가 없다(기다리는 것만 다시 묻는다).
        assert_eq!(check(&env.lib, &env.accounts, None).await.unwrap(), []);
        assert_eq!(env.count("GET /repos/other/aa/pulls/12").await, 1);
        assert_eq!(env.count("GET /repos/other/aa/pulls/13").await, 2);
        // 다른 저장소만 보라고 하면 이 저장소의 것은 묻지 않는다.
        check(&env.lib, &env.accounts, Some("no/such"))
            .await
            .unwrap();
        assert_eq!(env.count("GET /repos/other/aa/pulls/13").await, 2);
        env.assert_only_allowed_writes().await;
    }

    #[tokio::test]
    async fn check_without_login_is_login_required() {
        let env = Env::new().await;
        env.accounts.logout().unwrap();
        assert_eq!(
            check(&env.lib, &env.accounts, None).await,
            Err(AppError::LoginRequired)
        );
        assert!(env.requests().await.is_empty());
    }

    #[tokio::test]
    async fn manual_refresh_discovers_proposal_sent_elsewhere() {
        let env = Env::new().await;
        let key = env.foreign_with_copy("고침");
        // 다른 컴퓨터에서 보낸 것처럼 게시만 하고 기록은 없다.
        crate::publish::do_publish(
            &env.lib,
            &env.accounts,
            &env.in_flight,
            &key,
            &env.lib.repo_info_of(&key).unwrap().branch,
            "고침",
            false,
            QUICK,
        )
        .await
        .unwrap();
        assert!(env.lib.sent().is_empty());
        env.mount(
            "GET",
            "/repos/other/aa",
            200,
            repo_json("other", "aa", false),
        )
        .await;
        let mut copy = repo_json("tuna", "aa", true);
        copy["fork"] = json!(true);
        copy["parent"] = json!({"name": "aa", "owner": {"login": "other"}});
        env.mount("GET", "/repos/tuna/aa", 200, copy).await;
        // 목록 응답에는 merged가 없어 닫힌 것으로만 보인다.
        let mut listed = pull_json(12, "closed", false, "a", "main");
        listed.as_object_mut().unwrap().remove("merged");
        Mock::given(method("GET"))
            .and(path("/repos/other/aa/pulls"))
            .and(query_param("state", "all"))
            .and(query_param("head", "tuna:고침"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!([listed])))
            .mount(&env.server)
            .await;
        env.pull(
            "other/aa",
            12,
            pull_json(12, "closed", true, "a", "main"),
            None,
        )
        .await;
        env.comments(
            "other/aa",
            12,
            json!([{"user":{"login":"other"},"body":"좋네요","created_at":"2026-12-10T00:00:00Z"}]),
        )
        .await;
        // 자동 새로고침(앱을 켠 뒤 처음이라 확인은 한다)은 기록 없는 브랜치를 찾지 않는다.
        crate::access::refresh(&env.lib, &env.accounts, &env.checked, &key, false)
            .await
            .unwrap();
        assert!(env.lib.sent().is_empty());
        assert!(
            env.requests()
                .await
                .iter()
                .all(|r| r != "GET /repos/other/aa/pulls")
        );
        crate::access::refresh(&env.lib, &env.accounts, &env.checked, &key, true)
            .await
            .unwrap();
        let records = env.lib.sent();
        assert_eq!(records.len(), 1);
        assert_eq!(
            (
                records[0].branch.as_str(),
                records[0].number,
                records[0].state
            ),
            ("고침", 12, SentState::Accepted)
        );
        assert_eq!(records[0].reply.as_deref(), Some("좋네요"));
        assert_eq!(records[0].title, "제안 제목");
        env.assert_only_allowed_writes().await;
    }

    #[tokio::test]
    async fn preview_passes_through() {
        let env = Env::new().await;
        let key = env.foreign_with_copy("고침");
        let p = preview(&env.lib, &key).await.unwrap();
        assert_eq!(p.place, Place::Fork);
        assert_eq!(p.diff.bundles_added, 1);
        assert!(p.open.is_none());
        env.lib.switch_branch(&key, "main").unwrap();
        assert_eq!(
            preview(&env.lib, &key).await,
            Err(AppError::ReadOnly { key: key.clone() })
        );
        assert!(env.requests().await.is_empty());
    }

    #[tokio::test]
    async fn only_allowed_writes_are_sent() {
        // 보내기(사본 만들기 포함), 거두기, 결과 확인, 받은 제안 확인, 수락, 거절을 한 서버에서 모두 돌린다.
        let env = Env::new().await;
        env.upstream("other", "aa");
        let key = env.register("other/aa");
        env.lib.create_branch(&key, "고침", false).unwrap();
        env.bundle(&key);
        Mock::given(method("GET"))
            .and(path("/repos/tuna/aa"))
            .respond_with(ResponseTemplate::new(404).set_body_json(json!({})))
            .up_to_n_times(1)
            .mount(&env.server)
            .await;
        let mut copy = repo_json("tuna", "aa", true);
        copy["fork"] = json!(true);
        copy["parent"] = json!({"name": "aa", "owner": {"login": "other"}});
        env.mount("GET", "/repos/tuna/aa", 200, copy.clone()).await;
        env.mount("POST", "/repos/other/aa/forks", 202, copy).await;
        env.make_copy(("other", "aa"), ("tuna", "aa"));
        env.open_by_head("other/aa", "tuna:고침", json!([])).await;
        env.mount(
            "POST",
            "/repos/other/aa/pulls",
            201,
            pull_json(12, "open", false, "a", "main"),
        )
        .await;
        env.pull(
            "other/aa",
            12,
            pull_json(12, "open", false, "a", "main"),
            None,
        )
        .await;
        env.mount(
            "PATCH",
            "/repos/other/aa/pulls/12",
            200,
            pull_json(12, "closed", false, "a", "main"),
        )
        .await;
        env.send(&key, true).await.unwrap();
        assert_eq!(env.count("POST /repos/other/aa/forks").await, 1);
        withdraw(&env.lib, &env.accounts, &env.in_flight, &key, "고침")
            .await
            .unwrap();
        check(&env.lib, &env.accounts, None).await.unwrap();

        // 내 저장소에 온 제안 둘: 하나는 답변과 함께 수락, 하나는 답변과 함께 거절.
        env.upstream("tuna", "bb");
        let mine = env.register("tuna/bb");
        let h7 = env.propose("tuna", "bb", 7, "제안");
        let h8 = env.propose("tuna", "bb", 8, "다른");
        env.open_pulls(
            "tuna/bb",
            json!([
                pull_json(7, "open", false, &h7, "main"),
                pull_json(8, "open", false, &h8, "main")
            ]),
        )
        .await;
        for (n, h) in [(7, &h7), (8, &h8)] {
            env.pull("tuna/bb", n, pull_json(n, "open", false, h, "main"), None)
                .await;
        }
        for n in [7, 8] {
            env.mount(
                "POST",
                &format!("/repos/tuna/bb/issues/{n}/comments"),
                201,
                json!({}),
            )
            .await;
        }
        env.mount(
            "PATCH",
            "/repos/tuna/bb/pulls/8",
            200,
            pull_json(8, "closed", false, &h8, "main"),
        )
        .await;
        assert_eq!(
            crate::inbox::check(&env.lib, &env.accounts, &mine)
                .await
                .unwrap(),
            2
        );
        crate::inbox::open(&env.lib, &env.accounts, &mine, 7)
            .await
            .unwrap();
        crate::inbox::accept(
            &env.lib,
            &env.accounts,
            &env.checked,
            &env.in_flight,
            &mine,
            7,
            &h7,
            Vec::new(),
            Vec::new(),
            "고맙습니다",
        )
        .await
        .unwrap();
        crate::inbox::decline(
            &env.lib,
            &env.accounts,
            &env.in_flight,
            &mine,
            8,
            "아쉽네요",
        )
        .await
        .unwrap();

        let writes: Vec<String> = env
            .requests()
            .await
            .into_iter()
            .filter(|r| !r.starts_with("GET "))
            .collect();
        assert_eq!(
            writes,
            [
                "POST /repos/other/aa/forks",
                "POST /repos/other/aa/pulls",
                "PATCH /repos/other/aa/pulls/12",
                "POST /repos/tuna/bb/issues/7/comments",
                "PATCH /repos/tuna/bb/pulls/8",
                "POST /repos/tuna/bb/issues/8/comments",
            ]
        );
        env.assert_only_allowed_writes().await;
        // 원본의 브랜치는 그대로이고 지운 브랜치가 없다.
        let local = Store::open(&env.data.path().join("repos/other/aa.git")).unwrap();
        assert!(local.tip(&remote_ref("fork", "고침")).unwrap().is_some());
        assert!(env.remote_tip("tuna", "aa", "고침").is_some());
        assert!(env.remote_tip("tuna", "bb", "제안").is_some());
    }
}
