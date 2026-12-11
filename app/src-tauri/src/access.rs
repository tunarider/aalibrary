//! 쓰기 권한과 내 사본의 확인, 새로고침, 여기서 시작하기(정한 것 18, 19).
//! 권한은 REST로 확인하고, 확인하지 못하면 적어 둔 값을 바꾸지 않는다. REST를 부르는 동안 `Library`의
//! 잠금을 잡지 않는다.

use crate::account::{Accounts, api_error};
use crate::publish::{drawer_credentials, on_lib};
use aa_app::{
    AppError, Library, RefreshOutcome, RepoAddr, RepoEntry, RepoInfo, SentProposal, parse_address,
};
use aa_github::{ApiError, Client, Repo};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

/// 자동 새로고침이 같은 저장소의 권한과 사본을 다시 확인하는 최소 간격.
const GAP: Duration = Duration::from_secs(10 * 60);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Access {
    Owner,
    Write,
    Read,
}

/// 주인이 `login`(대소문자 무시)이면 `Owner`, 아니고 쓰기 권한이 있으면 `Write`.
pub fn classify(login: &str, repo: &Repo) -> Access {
    if repo.owner.eq_ignore_ascii_case(login) {
        Access::Owner
    } else if repo.permissions.as_ref().is_some_and(|p| p.push) {
        Access::Write
    } else {
        Access::Read
    }
}

/// `repo`가 `owner/name`의 사본인가(대소문자 무시).
pub fn is_copy_of(repo: &Repo, owner: &str, name: &str) -> bool {
    repo.fork
        && repo
            .parent
            .as_ref()
            .is_some_and(|(o, n)| o.eq_ignore_ascii_case(owner) && n.eq_ignore_ascii_case(name))
}

/// 서랍 하나에서 저장소마다 마지막으로 확인한 시각.
struct Marks {
    /// 이 시각들을 적은 서랍의 세대. 서랍이 바뀌면 모두 잊는다.
    epoch: Option<u64>,
    at: HashMap<String, Instant>,
}

/// 저장소마다 마지막으로 권한을 확인한 시각과, 앱을 켠 뒤의 전체 확인을 했는지(메모리에만 둔다).
/// 앱을 켠 뒤와 서랍을 바꾼 뒤의 첫 확인은 간격과 상관없이 한다.
/// 복제하면 같은 기록을 나눠 쓴다(뒤에서 도는 확인에 넘기려고).
#[derive(Clone)]
pub struct Checked {
    gap: Duration,
    marks: Arc<Mutex<Marks>>,
    started: Arc<AtomicBool>,
}

impl Default for Checked {
    fn default() -> Self {
        Checked::new()
    }
}

impl Checked {
    pub fn new() -> Checked {
        Checked::with_gap(GAP)
    }

    pub(crate) fn with_gap(gap: Duration) -> Checked {
        Checked {
            gap,
            marks: Arc::new(Mutex::new(Marks {
                epoch: None,
                at: HashMap::new(),
            })),
            started: Arc::new(AtomicBool::new(false)),
        }
    }

    fn marks(&self) -> std::sync::MutexGuard<'_, Marks> {
        self.marks.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// 명령이 쓰는 서랍의 세대를 알린다. 지난번과 다르면(서랍이 바뀌었으면) 확인한 시각을 모두 잊는다.
    pub fn enter(&self, epoch: u64) {
        let mut marks = self.marks();
        if marks.epoch != Some(epoch) {
            marks.at.clear();
            marks.epoch = Some(epoch);
        }
    }

    /// 확인한 적이 없거나 마지막 확인에서 간격이 지났다.
    fn due(&self, key: &str) -> bool {
        self.marks()
            .at
            .get(key)
            .is_none_or(|last| last.elapsed() >= self.gap)
    }

    fn mark(&self, key: &str) {
        self.marks().at.insert(key.to_string(), Instant::now());
    }

    /// 이 프로세스에서 처음 부를 때만 `true`(앱을 켠 뒤의 전체 확인을 한 번만 한다).
    pub fn first_start(&self) -> bool {
        !self.started.swap(true, Ordering::SeqCst)
    }
}

/// 새로고침 명령이 화면에 돌려주는 값: 코어의 결과, 새로고침한 뒤의 저장소 정보, 이번에 결과가 새로
/// 나온 보낸 제안(화면이 하나씩 알린다).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RefreshResult {
    #[serde(flatten)]
    pub outcome: RefreshOutcome,
    pub repo: RepoInfo,
    pub settled: Vec<SentProposal>,
}

/// 사본이라고 적어 둘 주소. `repo`가 `entry`의 사본이 아니면 `None`.
fn copy_addr(entry: &RepoEntry, repo: &Repo) -> Option<RepoAddr> {
    if !is_copy_of(repo, &entry.owner, &entry.name) {
        return None;
    }
    parse_address(&format!("{}/{}", repo.owner, repo.name)).ok()
}

/// 주인이 남인 연동된 저장소의 쓸 권한을 확인해 적는다. 값이 바뀐 키를 돌려준다.
/// force가 아니면 10분 간격이 지난 것만 본다. 404는 false, 그 밖의 오류는 값을 그대로 둔다. 401이면 멈춘다.
/// 같은 호출에서 내 사본도 찾는다: GET /repos/{내 로그인}/{name}이 사본이고 원본이 이 저장소면 set_fork.
/// 이미 적어 둔 사본이 있으면 그 주소를 본다(이름이 달라진 사본을 놓치지 않게). 찾은 것이 이 저장소의
/// 사본이 아니거나 404면 사본을 지우고, 그 밖의 오류면 그대로 둔다.
/// 로그아웃 상태이거나 로그인한 계정이 이 서랍의 주인이 아니면 아무것도 하지 않는다.
pub async fn recheck(
    lib: &Arc<Library>,
    accounts: &Arc<Accounts>,
    checked: &Checked,
    keys: Vec<String>,
    force: bool,
) -> Vec<String> {
    recheck_keys(lib, accounts, checked, keys, force)
        .await
        .changed
}

/// `recheck_keys`의 결과.
#[derive(Debug, Default)]
struct Rechecked {
    /// 값이 바뀐 키.
    changed: Vec<String>,
    /// 토큰이 거절돼(401) 멈췄다.
    rejected: bool,
    /// 물었지만 권한을 알아내지 못한 키(네트워크 오류 등). 확인한 것으로 치지 않는다.
    unanswered: Vec<String>,
}

/// `recheck`의 몸통.
async fn recheck_keys(
    lib: &Arc<Library>,
    accounts: &Arc<Accounts>,
    checked: &Checked,
    keys: Vec<String>,
    force: bool,
) -> Rechecked {
    let Ok(creds) = drawer_credentials(lib, accounts).await else {
        return Rechecked::default();
    };
    let Ok(entries) = on_lib(lib, |l| Ok(l.entries())).await else {
        return Rechecked::default();
    };
    let mut rejected = false;
    let mut unanswered = Vec::new();
    let client = Client::new(
        accounts.endpoints().clone(),
        Some(creds.token().to_string()),
    );
    let mut changed = Vec::new();
    for e in entries {
        if !keys.contains(&e.key)
            || !e.linked()
            || e.owner.eq_ignore_ascii_case(&creds.login)
            || !(force || checked.due(&e.key))
        {
            continue;
        }
        // 보이지 않게 된 저장소(404: 비공개 저장소의 협업자에서 빠졌거나 지워졌다)에는 쓸 수 없다.
        let can_push = match client.repo(&e.owner, &e.name).await {
            Ok(repo) => Some(classify(&creds.login, &repo) == Access::Write),
            Err(ApiError::NotFound) => Some(false),
            Err(ApiError::Unauthorized) => {
                rejected = true;
                break;
            }
            Err(_) => None,
        };
        // 권한을 알아낸 뒤에만(200이나 404) 확인한 것으로 친다. 401이거나, 네트워크 오류 같은 다른
        // 오류거나, 기다리다 그만두면(앱을 켠 뒤의 한도) 다음 자동 확인이 간격을 기다리지 않는다.
        if can_push.is_some() {
            checked.mark(&e.key);
        } else {
            unanswered.push(e.key.clone());
        }
        let (copy_owner, copy_name) = match e.fork.as_deref().map(parse_address) {
            Some(Ok(a)) => (a.owner, a.name),
            _ => (creds.login.clone(), e.name.clone()),
        };
        let fork = match client.repo(&copy_owner, &copy_name).await {
            Ok(repo) => Some(copy_addr(&e, &repo)),
            Err(ApiError::NotFound) => Some(None),
            Err(ApiError::Unauthorized) => {
                rejected = true;
                break;
            }
            Err(_) => None,
        };
        let key = e.key.clone();
        let before = e.fork.clone();
        let wrote = on_lib(lib, move |l| {
            let mut wrote = false;
            if let Some(can_push) = can_push {
                wrote |= l.set_can_push(&key, Some(can_push))?;
            }
            if let Some(fork) = fork {
                let after = fork.as_ref().map(|a| format!("{}/{}", a.owner, a.name));
                if after != before {
                    l.set_fork(&key, fork.as_ref())?;
                    wrote = true;
                }
            }
            Ok(wrote)
        })
        .await;
        if let Ok(true) = wrote {
            changed.push(e.key);
        }
    }
    Rechecked {
        changed,
        rejected,
        unanswered,
    }
}

/// 목록의 모든 저장소를 간격과 상관없이 다시 확인한다(앱을 켠 뒤 로그인한 채 처음).
pub async fn recheck_all(lib: &Arc<Library>, accounts: &Arc<Accounts>, checked: &Checked) {
    let keys = match on_lib(lib, |l| Ok(l.entries())).await {
        Ok(entries) => entries.into_iter().map(|e| e.key).collect(),
        Err(_) => return,
    };
    recheck(lib, accounts, checked, keys, true).await;
}

/// 주소를 등록한다. 로그인해 있으면 등록한 뒤 그 저장소의 권한과 사본을 확인한다. AA 저장소가 아니면
/// 로그인해 있고 쓸 수 있고 기본 브랜치가 `main`일 때 `CanStart`를 낸다.
pub async fn subscribe(
    lib: &Arc<Library>,
    accounts: &Arc<Accounts>,
    checked: &Checked,
    address: &str,
) -> Result<RepoInfo, AppError> {
    let input = address.to_string();
    match on_lib(lib, move |l| crate::do_subscribe(l, &input)).await {
        Ok(info) => {
            let key = info.key.clone();
            if recheck(lib, accounts, checked, vec![key.clone()], true)
                .await
                .is_empty()
            {
                return Ok(info);
            }
            return on_lib(lib, move |l| l.repo_info_of(&key)).await;
        }
        Err(AppError::NotAaRepo) => {}
        Err(e) => return Err(e),
    }
    let Ok(creds) = drawer_credentials(lib, accounts).await else {
        return Err(AppError::NotAaRepo);
    };
    // 매니페스트가 없다: 쓸 수 있고 기본 브랜치가 main이면 시작할지 묻는다. 확인하지 못하면 그대로다.
    let addr = parse_address(address)?;
    let client = Client::new(
        accounts.endpoints().clone(),
        Some(creds.token().to_string()),
    );
    match client.repo(&addr.owner, &addr.name).await {
        Ok(repo)
            if classify(&creds.login, &repo) != Access::Read && repo.default_branch == "main" =>
        {
            Err(AppError::CanStart {
                address: address.to_string(),
            })
        }
        _ => Err(AppError::NotAaRepo),
    }
}

/// `can_start` 뒤에 부른다. 권한을 다시 확인하고 매니페스트를 더해 등록한다.
pub async fn start_here(
    lib: &Arc<Library>,
    accounts: &Arc<Accounts>,
    address: &str,
) -> Result<RepoInfo, AppError> {
    let creds = drawer_credentials(lib, accounts).await?;
    let addr = parse_address(address)?;
    let client = Client::new(
        accounts.endpoints().clone(),
        Some(creds.token().to_string()),
    );
    let repo = client
        .repo(&addr.owner, &addr.name)
        .await
        .map_err(api_error)?;
    if classify(&creds.login, &repo) == Access::Read {
        return Err(AppError::NoPermission);
    }
    let input = address.to_string();
    on_lib(lib, move |l| {
        let entry = l.subscribe_starting(&input, &creds)?;
        l.repo_info_of(&entry.key)
    })
    .await
}

/// 기록이 없는 내 저장소나 관리하는 저장소에 첫 기록을 올린다.
pub async fn start_empty(
    lib: &Arc<Library>,
    accounts: &Arc<Accounts>,
    key: &str,
) -> Result<RepoInfo, AppError> {
    let creds = drawer_credentials(lib, accounts).await?;
    let key = key.to_string();
    on_lib(lib, move |l| {
        l.start_empty(&key, &creds)?;
        l.repo_info_of(&key)
    })
    .await
}

/// 권한과 사본을 확인한 뒤(사람이 누른 새로고침은 간격과 상관없이, 자동 새로고침은 간격이 지났을 때만)
/// 새로고침한다. 확인을 먼저 하는 것은 새로 찾은 사본의 브랜치를 이번 새로고침에서 받기 위해서다.
///
/// 권한을 확인할 차례였으면 끝에 그 저장소의 받은 제안과 보낸 제안도 확인한다(실패는 무시한다). 기록이
/// 없는 내 브랜치의 제안을 찾는 것은 사람이 누른 새로고침에서만 한다. 확인한 시각은 토큰이 거절되지 않았을
/// 때만 적는다(권한 확인, 받은 제안, 보낸 제안 어느 것도 401이 아니었을 때. 주인이 나인 저장소는 권한을
/// 묻지 않으므로 여기서 적는다). 권한 확인이 답을 받지 못했으면(네트워크 오류 등) 적지 않는다.
/// 보낸 제안의 확인으로 결과가 새로 나온 제안은 `settled`에 담아 돌려준다(기록은 이미 바뀌어, 화면이
/// 따로 확인하면 찾지 못한다).
pub async fn refresh(
    lib: &Arc<Library>,
    accounts: &Arc<Accounts>,
    checked: &Checked,
    key: &str,
    manual: bool,
) -> Result<RefreshResult, AppError> {
    let due = manual || checked.due(key);
    let mut rejected = false;
    let mut unanswered = false;
    if due {
        let r = recheck_keys(lib, accounts, checked, vec![key.to_string()], true).await;
        rejected = r.rejected;
        unanswered = r.unanswered.iter().any(|k| k == key);
    }
    let k = key.to_string();
    let outcome = on_lib(lib, move |l| l.refresh(&k)).await?;
    let mut settled = Vec::new();
    if due {
        let inbox = crate::inbox::check(lib, accounts, key).await;
        let sent = crate::outbox::check_sent(lib, accounts, Some(key), manual).await;
        rejected |=
            [inbox.as_ref().err(), sent.as_ref().err()].contains(&Some(&AppError::LoginExpired));
        // 결과가 새로 나온 제안은 기록이 이미 바뀌었으므로 여기서 돌려주지 않으면 알림을 잃는다.
        settled = sent.unwrap_or_default();
        if !rejected && !unanswered {
            checked.mark(key);
        }
    }
    let k = key.to_string();
    let repo = on_lib(lib, move |l| l.repo_info_of(&k)).await?;
    Ok(RefreshResult {
        outcome,
        repo,
        settled,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::account::MemorySecrets;
    use aa_app::{Credentials, Me, RefreshNote, head_ref};
    use aa_git::{Store, noreply_signature};
    use aa_github::{Endpoints, Permissions};
    use serde_json::json;
    use std::path::PathBuf;
    use wiremock::matchers::{method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    const TOKEN: &str = "gho_secret_token_value";

    struct Env {
        remotes: tempfile::TempDir,
        _data: tempfile::TempDir,
        lib: Arc<Library>,
        accounts: Arc<Accounts>,
        _acct_dir: tempfile::TempDir,
        server: MockServer,
        checked: Checked,
    }

    /// `owner/name`을 `<root>/<owner>/<name>.git`으로 푼다.
    fn resolver(root: PathBuf) -> aa_app::RemoteResolver {
        Box::new(move |a| {
            format!(
                "file://{}",
                root.join(a.owner.to_lowercase())
                    .join(format!("{}.git", a.name.to_lowercase()))
                    .display()
            )
        })
    }

    impl Env {
        async fn new(login: Option<&str>) -> Env {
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
            if let Some(l) = login {
                accounts.sign_in_for_test(l, 7, TOKEN);
            }
            let lib = Library::open_with(
                data.path(),
                login.map(|l| Me {
                    login: l.into(),
                    id: 7,
                }),
                resolver(remotes.path().to_path_buf()),
            )
            .unwrap();
            Env {
                lib: Arc::new(lib),
                remotes,
                _data: data,
                accounts: Arc::new(accounts),
                _acct_dir: acct_dir,
                server,
                checked: Checked::new(),
            }
        }

        fn remote_path(&self, owner: &str, name: &str) -> PathBuf {
            self.remotes.path().join(owner).join(format!("{name}.git"))
        }

        /// GitHub에 만든 직후처럼 빈 원격.
        fn empty_remote(&self, owner: &str, name: &str) -> PathBuf {
            let path = self.remote_path(owner, name);
            std::fs::create_dir_all(&path).unwrap();
            Store::init_bare(&path)
                .unwrap()
                .set_head(&head_ref("main"))
                .unwrap();
            path
        }

        /// 매니페스트 없이 다른 파일만 있는 원격.
        fn plain_remote(&self, owner: &str, name: &str, branch: &str) -> PathBuf {
            let path = self.remote_path(owner, name);
            std::fs::create_dir_all(&path).unwrap();
            let store = Store::init_bare(&path).unwrap();
            let refname = head_ref(branch);
            store.set_head(&refname).unwrap();
            store
                .commit_raw_files(
                    &refname,
                    &[],
                    &[("README.md", b"hello".as_slice())],
                    &noreply_signature("someone", 1),
                    "처음",
                )
                .unwrap();
            path
        }

        /// `GET /repos/{owner}/{name}`에 권한을 담아 답한다.
        async fn repo_reply(&self, owner: &str, name: &str, push: bool, branch: &str) {
            Mock::given(method("GET"))
                .and(path(format!("/repos/{owner}/{name}")))
                .respond_with(
                    ResponseTemplate::new(200).set_body_json(repo_json(owner, name, push, branch)),
                )
                .mount(&self.server)
                .await;
        }

        async fn status_reply(&self, owner: &str, name: &str, status: u16) {
            Mock::given(method("GET"))
                .and(path(format!("/repos/{owner}/{name}")))
                .respond_with(ResponseTemplate::new(status).set_body_json(json!({})))
                .mount(&self.server)
                .await;
        }

        async fn requests(&self) -> usize {
            self.server.received_requests().await.unwrap().len()
        }

        /// 받은 요청을 "방법 경로"로.
        async fn paths(&self) -> Vec<String> {
            self.server
                .received_requests()
                .await
                .unwrap()
                .iter()
                .map(|r| format!("{} {}", r.method, r.url.path()))
                .collect()
        }

        /// `GET /repos/{owner}/{name}`에 `parent`의 사본(없으면 사본이 아닌 저장소)으로 답한다.
        async fn copy_reply(&self, owner: &str, name: &str, parent: Option<(&str, &str)>) {
            let mut body = repo_json(owner, name, true, "main");
            if let Some((o, n)) = parent {
                body["fork"] = json!(true);
                body["parent"] = json!({"name": n, "owner": {"login": o}});
            }
            Mock::given(method("GET"))
                .and(path(format!("/repos/{owner}/{name}")))
                .respond_with(ResponseTemplate::new(200).set_body_json(body))
                .mount(&self.server)
                .await;
        }

        /// 다른 서고가 처음 게시해 둔 AA 저장소 원격.
        fn aa_remote(&self, owner: &str, name: &str) -> Store {
            let path = self.empty_remote(owner, name);
            let data = tempfile::tempdir().unwrap();
            let other = Library::open_with(
                data.path(),
                Some(Me {
                    login: owner.into(),
                    id: 1,
                }),
                resolver(self.remotes.path().to_path_buf()),
            )
            .unwrap();
            let k = other.create_local("원격").unwrap().key;
            other
                .first_publish(&k, &Credentials::new(owner, 1, "t"), name, "")
                .unwrap();
            Store::open(&path).unwrap()
        }

        fn entry(&self, key: &str) -> aa_app::RepoEntry {
            self.lib
                .entries()
                .into_iter()
                .find(|e| e.key == key)
                .unwrap()
        }

        /// 권한을 확인하지 않고 등록만 한다.
        fn register(&self, address: &str) -> String {
            crate::do_subscribe(&self.lib, address).unwrap().key
        }

        async fn recheck(&self, keys: &[&str], force: bool) -> Vec<String> {
            let keys = keys.iter().map(|k| k.to_string()).collect();
            recheck(&self.lib, &self.accounts, &self.checked, keys, force).await
        }

        fn info(&self, key: &str) -> Option<RepoInfo> {
            self.lib.repos().unwrap().into_iter().find(|r| r.key == key)
        }

        async fn subscribe(&self, address: &str) -> Result<RepoInfo, AppError> {
            subscribe(&self.lib, &self.accounts, &self.checked, address).await
        }
    }

    fn repo_json(owner: &str, name: &str, push: bool, branch: &str) -> serde_json::Value {
        json!({
            "name": name, "owner": {"login": owner},
            "clone_url": format!("https://github.com/{owner}/{name}.git"),
            "default_branch": branch, "private": false, "fork": false,
            "permissions": {"admin": false, "push": push, "pull": true}
        })
    }

    fn repo(owner: &str, permissions: Option<Permissions>) -> Repo {
        Repo {
            owner: owner.into(),
            name: "x".into(),
            clone_url: String::new(),
            default_branch: "main".into(),
            private: false,
            fork: false,
            parent: None,
            permissions,
        }
    }

    #[test]
    fn classify_owner_write_read() {
        let push = |push| Some(Permissions { push, admin: false });
        assert_eq!(classify("Me", &repo("me", None)), Access::Owner);
        assert_eq!(classify("me", &repo("someone", push(true))), Access::Write);
        assert_eq!(classify("me", &repo("someone", push(false))), Access::Read);
        assert_eq!(classify("me", &repo("someone", None)), Access::Read);
    }

    #[tokio::test]
    async fn subscribe_rechecks_only_a_foreign_repo() {
        let env = Env::new(Some("me")).await;
        env.empty_remote("someone", "b");
        env.empty_remote("me", "a");
        // 주인이 로그인한 계정이면 내 저장소이고 확인하지 않는다.
        let mine = env.subscribe("me/a").await.unwrap();
        assert!(mine.owned);
        assert_eq!(env.requests().await, 0);
        env.repo_reply("someone", "b", true, "main").await;
        let info = env.subscribe("someone/b").await.unwrap();
        assert!(info.linked && !info.owned);
        // 확인한 권한이 돌려준 정보에 들어 있다. 내 사본은 없다(404).
        assert!(info.can_push);
        assert_eq!(
            env.paths().await,
            ["GET /repos/someone/b", "GET /repos/me/b"]
        );
        assert_eq!(env.entry("someone/b").fork, None);
    }

    #[tokio::test]
    async fn recheck_records_push_permission_only_for_foreign_repos() {
        let env = Env::new(Some("tuna")).await;
        env.empty_remote("other", "aa");
        env.empty_remote("tuna", "bb");
        env.register("other/aa");
        env.register("tuna/bb");
        env.repo_reply("other", "aa", true, "main").await;
        let changed = env.recheck(&["other/aa", "tuna/bb"], false).await;
        assert_eq!(changed, ["other/aa"]);
        assert_eq!(env.entry("other/aa").can_push, Some(true));
        assert_eq!(env.entry("tuna/bb").can_push, None);
        // 내 저장소는 조회하지 않는다. 남의 저장소는 권한과 같은 이름의 내 사본을 본다.
        assert_eq!(
            env.paths().await,
            ["GET /repos/other/aa", "GET /repos/tuna/aa"]
        );
        // 로그아웃 상태면 아무것도 묻지 않는다.
        let out = Env::new(None).await;
        out.empty_remote("other", "aa");
        out.register("other/aa");
        assert!(out.recheck(&["other/aa"], true).await.is_empty());
        assert_eq!(out.requests().await, 0);
    }

    #[tokio::test]
    async fn recheck_treats_404_as_no_permission_and_keeps_value_on_error() {
        let env = Env::new(Some("tuna")).await;
        for name in ["aa", "bb"] {
            env.empty_remote("other", name);
            let key = env.register(&format!("other/{name}"));
            env.lib.set_can_push(&key, Some(true)).unwrap();
        }
        env.status_reply("other", "aa", 404).await;
        env.status_reply("other", "bb", 500).await;
        let changed = env.recheck(&["other/aa", "other/bb"], true).await;
        assert_eq!(changed, ["other/aa"]);
        assert_eq!(env.entry("other/aa").can_push, Some(false));
        assert_eq!(env.entry("other/bb").can_push, Some(true));
    }

    #[tokio::test]
    async fn recheck_stops_when_the_token_is_rejected() {
        let env = Env::new(Some("tuna")).await;
        for name in ["aa", "bb"] {
            env.empty_remote("other", name);
            env.register(&format!("other/{name}"));
        }
        env.status_reply("other", "aa", 401).await;
        env.repo_reply("other", "bb", true, "main").await;
        assert!(
            env.recheck(&["other/aa", "other/bb"], true)
                .await
                .is_empty()
        );
        assert_eq!(env.paths().await, ["GET /repos/other/aa"]);
        assert_eq!(env.entry("other/bb").can_push, None);
    }

    #[tokio::test]
    async fn rejected_token_leaves_the_repo_due() {
        let env = Env::new(Some("tuna")).await;
        env.empty_remote("other", "aa");
        env.register("other/aa");
        env.checked.enter(0);
        env.status_reply("other", "aa", 401).await;
        env.recheck(&["other/aa"], false).await;
        // 401이면 확인한 것으로 치지 않는다: 다음 자동 확인이 10분을 기다리지 않는다.
        assert!(env.checked.due("other/aa"));
        env.server.reset().await;
        env.repo_reply("other", "aa", true, "main").await;
        env.recheck(&["other/aa"], false).await;
        assert_eq!(env.entry("other/aa").can_push, Some(true));
        assert!(!env.checked.due("other/aa"));
    }

    #[tokio::test]
    async fn unanswered_recheck_leaves_the_repo_due() {
        let env = Env::new(Some("tuna")).await;
        env.empty_remote("other", "aa");
        env.register("other/aa");
        env.checked.enter(0);
        env.status_reply("other", "aa", 500).await;
        env.recheck(&["other/aa"], false).await;
        // 권한을 알아내지 못했으면 확인한 것으로 치지 않는다: 다음 자동 확인이 10분을 기다리지 않는다.
        assert!(env.checked.due("other/aa"));
    }

    #[tokio::test]
    async fn unanswered_recheck_in_refresh_leaves_the_repo_due() {
        let env = Env::new(Some("tuna")).await;
        env.aa_remote("other", "aa");
        let key = env.register("other/aa");
        env.status_reply("other", "aa", 500).await;
        refresh(&env.lib, &env.accounts, &env.checked, &key, false)
            .await
            .unwrap();
        assert!(env.checked.due(&key));
    }

    #[tokio::test]
    async fn cancelled_recheck_leaves_the_repo_due() {
        let env = Env::new(Some("tuna")).await;
        env.empty_remote("other", "aa");
        env.register("other/aa");
        env.checked.enter(0);
        Mock::given(method("GET"))
            .and(path("/repos/other/aa"))
            .respond_with(
                ResponseTemplate::new(200)
                    .set_body_json(repo_json("other", "aa", true, "main"))
                    .set_delay(Duration::from_secs(3)),
            )
            .mount(&env.server)
            .await;
        // 앱을 켠 뒤의 전체 확인이 한도(5초)에 걸려 그만둔 것과 같다.
        let cut = tokio::time::timeout(
            Duration::from_millis(200),
            env.recheck(&["other/aa"], false),
        )
        .await;
        assert!(cut.is_err());
        assert!(env.checked.due("other/aa"));
        assert_eq!(env.entry("other/aa").can_push, None);
    }

    #[tokio::test]
    async fn recheck_respects_gap_unless_forced() {
        let mut env = Env::new(Some("tuna")).await;
        env.checked = Checked::with_gap(Duration::from_secs(3600));
        env.empty_remote("other", "aa");
        env.register("other/aa");
        env.repo_reply("other", "aa", true, "main").await;
        env.checked.enter(0);
        // 앱을 켠 뒤 처음이면 간격과 상관없이 확인한다(권한과 사본, 요청 둘).
        env.recheck(&["other/aa"], false).await;
        assert_eq!(env.requests().await, 2);
        env.recheck(&["other/aa"], false).await;
        assert_eq!(env.requests().await, 2);
        env.recheck(&["other/aa"], true).await;
        assert_eq!(env.requests().await, 4);
        // 같은 서랍이면 그대로, 서랍이 바뀐 뒤의 첫 확인은 간격과 상관없이 한다.
        env.checked.enter(0);
        env.recheck(&["other/aa"], false).await;
        assert_eq!(env.requests().await, 4);
        env.checked.enter(1);
        env.recheck(&["other/aa"], false).await;
        assert_eq!(env.requests().await, 6);
        assert_eq!(GAP, Duration::from_secs(600));
    }

    #[tokio::test]
    async fn recheck_finds_my_existing_copy() {
        let env = Env::new(Some("tuna")).await;
        for name in ["aa", "bb", "cc"] {
            env.empty_remote("other", name);
            env.register(&format!("other/{name}"));
            env.repo_reply("other", name, false, "main").await;
        }
        // 대소문자가 달라도 이 저장소의 사본이다.
        env.copy_reply("tuna", "aa", Some(("Other", "AA"))).await;
        // 원본이 다른 저장소인 사본은 내 사본이 아니다.
        env.copy_reply("tuna", "bb", Some(("other", "zz"))).await;
        // 이미 적어 둔 사본은 그 주소로 확인한다(이름이 다른 사본).
        env.lib
            .set_fork("other/cc", Some(&parse_address("tuna/cc-copy").unwrap()))
            .unwrap();
        env.copy_reply("tuna", "cc-copy", Some(("other", "cc")))
            .await;
        env.recheck(&["other/aa", "other/bb", "other/cc"], true)
            .await;
        assert_eq!(env.entry("other/aa").fork.as_deref(), Some("tuna/aa"));
        assert_eq!(env.entry("other/bb").fork, None);
        assert_eq!(env.entry("other/cc").fork.as_deref(), Some("tuna/cc-copy"));
        assert!(
            !env.paths()
                .await
                .contains(&"GET /repos/tuna/cc".to_string())
        );
        // 사본이 사라졌으면(404) 지운다.
        env.server.reset().await;
        env.repo_reply("other", "aa", false, "main").await;
        assert_eq!(env.recheck(&["other/aa"], true).await, ["other/aa"]);
        assert_eq!(env.entry("other/aa").fork, None);
    }

    #[tokio::test]
    async fn subscribe_logged_out_calls_no_api() {
        let env = Env::new(None).await;
        env.empty_remote("someone", "b");
        env.plain_remote("someone", "c", "main");
        env.repo_reply("someone", "c", true, "main").await;
        let info = env.subscribe("someone/b").await.unwrap();
        assert!(info.linked && !info.owned);
        // AA 저장소가 아니어도 로그아웃 상태면 묻지 않고 not_aa_repo다.
        assert_eq!(env.subscribe("someone/c").await, Err(AppError::NotAaRepo));
        assert_eq!(env.requests().await, 0);
    }

    #[tokio::test]
    async fn not_aa_repo_with_write_access_is_can_start() {
        let env = Env::new(Some("me")).await;
        env.plain_remote("someone", "c", "main");
        env.repo_reply("someone", "c", true, "main").await;
        assert_eq!(
            env.subscribe("someone/c").await,
            Err(AppError::CanStart {
                address: "someone/c".into()
            })
        );
        assert!(env.info("someone/c").is_none());
        assert_eq!(
            serde_json::to_value(AppError::CanStart {
                address: "someone/c".into()
            })
            .unwrap(),
            json!({"code":"can_start","address":"someone/c"})
        );
        // 주인이면 권한 정보와 상관없이 시작할 수 있다.
        env.plain_remote("me", "own", "main");
        env.repo_reply("me", "own", false, "main").await;
        assert!(matches!(
            env.subscribe("me/own").await,
            Err(AppError::CanStart { .. })
        ));
    }

    #[tokio::test]
    async fn not_aa_repo_without_access_stays_not_aa_repo() {
        let env = Env::new(Some("me")).await;
        env.plain_remote("someone", "c", "main");
        env.repo_reply("someone", "c", false, "main").await;
        assert_eq!(env.subscribe("someone/c").await, Err(AppError::NotAaRepo));
        // 쓸 수 있어도 기본 브랜치가 main이 아니면 그대로다.
        env.plain_remote("someone", "d", "master");
        env.repo_reply("someone", "d", true, "master").await;
        assert_eq!(env.subscribe("someone/d").await, Err(AppError::NotAaRepo));
        // 확인하지 못해도 그대로다.
        env.plain_remote("someone", "e", "main");
        env.status_reply("someone", "e", 500).await;
        assert_eq!(env.subscribe("someone/e").await, Err(AppError::NotAaRepo));
    }

    #[tokio::test]
    async fn start_here_rechecks_permission() {
        let env = Env::new(Some("me")).await;
        env.plain_remote("someone", "c", "main");
        env.repo_reply("someone", "c", false, "main").await;
        assert_eq!(
            start_here(&env.lib, &env.accounts, "someone/c").await,
            Err(AppError::NoPermission)
        );
        assert!(env.info("someone/c").is_none());
        let remote = Store::open(&env.remote_path("someone", "c")).unwrap();
        assert!(remote.tip(&head_ref("main")).unwrap().is_some());
    }

    #[tokio::test]
    async fn start_here_with_write_access_registers_it_as_writable() {
        let env = Env::new(Some("me")).await;
        let path = env.plain_remote("someone", "c", "main");
        let before = Store::open(&path).unwrap().tip(&head_ref("main")).unwrap();
        env.repo_reply("someone", "c", true, "main").await;
        let info = start_here(&env.lib, &env.accounts, "someone/c")
            .await
            .unwrap();
        assert!(info.can_push && !info.owned);
        assert!(!info.empty);
        let after = Store::open(&path).unwrap().tip(&head_ref("main")).unwrap();
        assert_ne!(before, after);
    }

    #[tokio::test]
    async fn start_here_without_login_is_login_required() {
        let env = Env::new(None).await;
        assert_eq!(
            start_here(&env.lib, &env.accounts, "someone/c").await,
            Err(AppError::LoginRequired)
        );
        assert_eq!(env.requests().await, 0);
    }

    #[tokio::test]
    async fn start_empty_on_a_writable_repo_returns_its_info() {
        let env = Env::new(Some("me")).await;
        env.empty_remote("someone", "b");
        let key = env.subscribe("someone/b").await.unwrap().key;
        env.lib.set_can_push(&key, Some(true)).unwrap();
        let info = start_empty(&env.lib, &env.accounts, &key).await.unwrap();
        assert!(info.can_push);
        assert!(!info.empty);
    }

    #[tokio::test]
    async fn refresh_returns_repo_and_notes() {
        let env = Env::new(None).await;
        let remote = env.aa_remote("other", "aa");
        let main = remote.tip(&head_ref("main")).unwrap().unwrap();
        remote.force_ref(&head_ref("feature"), main).unwrap();
        let key = env.register("other/aa");
        env.lib.switch_branch(&key, "feature").unwrap();
        // 보던 남의 브랜치가 지워졌다.
        remote.delete_ref(&head_ref("feature")).unwrap();
        let out = refresh(&env.lib, &env.accounts, &env.checked, &key, true)
            .await
            .unwrap();
        assert_eq!(
            out.outcome.notes,
            [RefreshNote::BranchGone {
                branch: "feature".into()
            }]
        );
        assert_eq!(out.repo.branch, "main");
        assert_eq!(out.repo.key, key);
        let v = serde_json::to_value(&out).unwrap();
        assert_eq!(
            v["notes"],
            json!([{"kind":"branch_gone","branch":"feature"}])
        );
        assert_eq!(v["changed"], json!(out.outcome.changed));
        assert_eq!(v["mergedConflicts"], 0);
        assert_eq!(v["repo"]["branch"], "main");
        assert!(
            refresh(&env.lib, &env.accounts, &env.checked, "nope/x", true)
                .await
                .is_err()
        );
    }

    #[tokio::test]
    async fn refresh_rechecks_after_the_gap_or_when_asked() {
        let env = Env::new(Some("tuna")).await;
        env.empty_remote("other", "aa");
        let key = env.register("other/aa");
        env.repo_reply("other", "aa", true, "main").await;
        // 앱을 켠 뒤 처음 새로고침은 간격과 상관없이 확인한다: 권한, 같은 이름의 내 사본, 받은 제안.
        let out = refresh(&env.lib, &env.accounts, &env.checked, &key, false)
            .await
            .unwrap();
        assert!(out.repo.can_push);
        assert_eq!(
            env.paths().await,
            [
                "GET /repos/other/aa",
                "GET /repos/tuna/aa",
                "GET /repos/other/aa/pulls"
            ]
        );
        refresh(&env.lib, &env.accounts, &env.checked, &key, false)
            .await
            .unwrap();
        assert_eq!(env.requests().await, 3);
        // 사람이 누른 새로고침은 간격과 상관없이 확인한다.
        refresh(&env.lib, &env.accounts, &env.checked, &key, true)
            .await
            .unwrap();
        assert_eq!(env.requests().await, 6);
    }

    #[tokio::test]
    async fn rejected_token_in_refresh_leaves_a_foreign_repo_due() {
        let env = Env::new(Some("tuna")).await;
        env.aa_remote("other", "aa");
        let key = env.register("other/aa");
        env.status_reply("other", "aa", 401).await;
        refresh(&env.lib, &env.accounts, &env.checked, &key, false)
            .await
            .unwrap();
        // 받은 제안(권한 없음)과 보낸 제안(기록 없음)은 묻지 않지만, 권한 확인이 401이었으므로 확인한 것으로 치지 않는다.
        assert_eq!(env.paths().await, ["GET /repos/other/aa"]);
        assert!(env.checked.due(&key));
    }

    #[tokio::test]
    async fn refresh_checks_proposals_on_the_permission_schedule() {
        let env = Env::new(Some("tuna")).await;
        env.aa_remote("tuna", "bb");
        let key = env.register("tuna/bb");
        Mock::given(method("GET"))
            .and(path("/repos/tuna/bb/pulls"))
            .respond_with(ResponseTemplate::new(401).set_body_json(json!({})))
            .up_to_n_times(1)
            .mount(&env.server)
            .await;
        Mock::given(method("GET"))
            .and(path("/repos/tuna/bb/pulls"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!([])))
            .mount(&env.server)
            .await;
        let pulls = || async {
            env.paths()
                .await
                .iter()
                .filter(|p| *p == "GET /repos/tuna/bb/pulls")
                .count()
        };
        // 앱을 켠 뒤 처음: 내 저장소는 권한을 묻지 않고 받은 제안만 본다. 토큰이 거절돼 확인한 것으로 치지 않는다.
        refresh(&env.lib, &env.accounts, &env.checked, &key, false)
            .await
            .unwrap();
        assert_eq!(pulls().await, 1);
        refresh(&env.lib, &env.accounts, &env.checked, &key, false)
            .await
            .unwrap();
        assert_eq!(pulls().await, 2);
        // 확인한 뒤의 자동 새로고침은 간격이 지나기 전에는 다시 묻지 않는다.
        refresh(&env.lib, &env.accounts, &env.checked, &key, false)
            .await
            .unwrap();
        assert_eq!(pulls().await, 2);
        refresh(&env.lib, &env.accounts, &env.checked, &key, true)
            .await
            .unwrap();
        assert_eq!(pulls().await, 3);
        assert!(env.paths().await.iter().all(|p| p.ends_with("/pulls")));
    }

    #[tokio::test]
    async fn refresh_returns_the_sent_proposals_it_settled() {
        let env = Env::new(Some("tuna")).await;
        env.aa_remote("tuna", "bb");
        let key = env.register("tuna/bb");
        env.lib
            .record_sent(SentProposal {
                key: key.clone(),
                branch: "주제".into(),
                number: 5,
                title: "고침".into(),
                sent_at: 1,
                target_owner: "tuna".into(),
                target_name: "bb".into(),
                state: aa_app::SentState::Open,
                url: "https://github.com/tuna/bb/pull/5".into(),
                reply: None,
            })
            .unwrap();
        Mock::given(method("GET"))
            .and(path("/repos/tuna/bb/pulls"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!([])))
            .mount(&env.server)
            .await;
        Mock::given(method("GET"))
            .and(path("/repos/tuna/bb/pulls/5"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "number": 5, "title": "고침", "state": "closed", "merged": true,
                "html_url": "https://github.com/tuna/bb/pull/5", "body": "",
                "user": {"login": "tuna"}, "created_at": "2026-12-10T01:02:03Z",
                "head": {"sha": "x", "ref": "주제", "repo": {"owner": {"login": "tuna"}}},
                "base": {"sha": "", "ref": "main"}
            })))
            .mount(&env.server)
            .await;
        Mock::given(method("GET"))
            .and(path("/repos/tuna/bb/issues/5/comments"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!([])))
            .mount(&env.server)
            .await;
        let out = refresh(&env.lib, &env.accounts, &env.checked, &key, false)
            .await
            .unwrap();
        assert_eq!(out.settled.len(), 1);
        assert_eq!(out.settled[0].number, 5);
        assert_eq!(out.settled[0].state, aa_app::SentState::Accepted);
        let v = serde_json::to_value(&out).unwrap();
        assert_eq!(v["settled"][0]["state"], "accepted");
        // 다음 새로고침에서는 다시 알리지 않는다.
        let again = refresh(&env.lib, &env.accounts, &env.checked, &key, true)
            .await
            .unwrap();
        assert!(again.settled.is_empty());
    }

    #[tokio::test]
    async fn refresh_fetches_a_copy_found_in_the_same_call() {
        let env = Env::new(Some("tuna")).await;
        let remote = env.aa_remote("other", "aa");
        let key = env.register("other/aa");
        // 다른 컴퓨터에서 만든 사본에 올린 내 브랜치.
        let tip = remote.tip(&head_ref("main")).unwrap().unwrap();
        let copy_path = env.remote_path("tuna", "aa");
        copy_dir(&env.remote_path("other", "aa"), &copy_path);
        Store::open(&copy_path)
            .unwrap()
            .force_ref(&head_ref("mine"), tip)
            .unwrap();
        env.repo_reply("other", "aa", false, "main").await;
        env.copy_reply("tuna", "aa", Some(("other", "aa"))).await;
        let out = refresh(&env.lib, &env.accounts, &env.checked, &key, true)
            .await
            .unwrap();
        assert_eq!(
            out.outcome.notes,
            [RefreshNote::Adopted {
                branch: "mine".into()
            }]
        );
        assert_eq!(env.entry(&key).fork.as_deref(), Some("tuna/aa"));
    }

    /// bare 저장소 폴더를 그대로 복사한다(GitHub이 사본을 만든 것처럼).
    fn copy_dir(from: &std::path::Path, to: &std::path::Path) {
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
}
