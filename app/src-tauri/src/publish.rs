//! 게시 명령의 몸통. 화면이 부르는 명령(`lib.rs`)은 이것을 부르기만 한다.
//! 키체인과 git 일은 블로킹 스레드에서 하고, REST 호출은 어떤 잠금도 잡지 않은 채로 한다.
//! 토큰은 오류 값, 로그, 주소 어디에도 싣지 않는다.

use crate::account::{Accounts, api_error};
use crate::copy::{CopyWait, InFlight, ensure_copy};
use aa_app::{
    AppError, Credentials, FirstPublishCheck, Library, Place, PublishOutcome, PublishPreview,
    RepoInfo, clean_repo_name, parse_address,
};
use aa_github::{ApiError, Client, Repo};
use std::sync::Arc;

/// 저장소를 다른 사람이 찾을 수 있게 붙이는 주제.
const TOPIC: &str = "aa-repo";
/// GitHub 저장소 설명의 길이 한도.
const DESCRIPTION_MAX: usize = 350;

/// `Library`를 쓰는 동기 일을 블로킹 스레드에서 돌린다.
pub(crate) async fn on_lib<T, F>(lib: &Arc<Library>, f: F) -> Result<T, AppError>
where
    T: Send + 'static,
    F: FnOnce(&Library) -> Result<T, AppError> + Send + 'static,
{
    let lib = lib.clone();
    tauri::async_runtime::spawn_blocking(move || f(&lib))
        .await
        .map_err(crate::internal)?
}

/// 키체인과 파일을 읽는 일을 블로킹 스레드에서 돌린다. 로그아웃 상태면 `LoginRequired`.
pub(crate) async fn credentials(accounts: &Arc<Accounts>) -> Result<Credentials, AppError> {
    let accounts = accounts.clone();
    tauri::async_runtime::spawn_blocking(move || accounts.credentials())
        .await
        .map_err(crate::internal)?
}

/// 이 서랍(`lib`)의 주인으로 로그인한 자격 증명. 명령은 시작할 때 받은 서고와 이것을 함께 쓴다.
/// 로그아웃 상태거나 로그인 안 함 서랍이면 `LoginRequired`, 그사이 다른 계정으로 로그인했으면
/// `WrongAccount`(서랍 주인의 이름). 다른 계정의 토큰으로 이 서랍의 저장소에 쓰지 않게 한다.
pub(crate) async fn drawer_credentials(
    lib: &Arc<Library>,
    accounts: &Arc<Accounts>,
) -> Result<Credentials, AppError> {
    let creds = credentials(accounts).await?;
    match lib.me() {
        Some(me) if me.id == creds.id => Ok(creds),
        Some(me) => Err(AppError::WrongAccount { owner: me.login }),
        None => Err(AppError::LoginRequired),
    }
}

pub async fn do_publish_preview(lib: &Arc<Library>, key: &str) -> Result<PublishPreview, AppError> {
    let key = key.to_string();
    on_lib(lib, move |l| l.publish_preview(&key)).await
}

pub async fn do_first_publish_check(
    lib: &Arc<Library>,
    key: &str,
) -> Result<FirstPublishCheck, AppError> {
    let key = key.to_string();
    on_lib(lib, move |l| l.first_publish_check(&key)).await
}

/// 로그인한 계정으로 지금 브랜치를 게시한다. 로그아웃 상태면 네트워크를 쓰기 전에 `LoginRequired`,
/// 로그인한 계정이 이 서랍의 주인이 아니면 `WrongAccount`. 같은 키의 게시나 제안 보내기가 돌고 있으면 `Busy`.
///
/// 올라갈 곳이 내 사본이면 먼저 `ensure_copy`로 사본을 찾거나 만든다(만들 때만 `allow_copy`가 필요하고,
/// 없으면 `CopyNeeded`). 게시할 수 없는 브랜치(읽기만 되는 브랜치)면 사본을 건드리지 않고 코어가 그 오류를 낸다.
/// `branch`는 화면이 보여 준 브랜치다: 지금 브랜치가 그것이 아니면 아무것도 하지 않고 `BranchChanged`.
#[allow(clippy::too_many_arguments)]
pub async fn do_publish(
    lib: &Arc<Library>,
    accounts: &Arc<Accounts>,
    in_flight: &InFlight,
    key: &str,
    branch: &str,
    message: &str,
    allow_copy: bool,
    wait: CopyWait,
) -> Result<PublishOutcome, AppError> {
    let _sending = in_flight.begin(key)?;
    publish_held(lib, accounts, key, Some(branch), message, allow_copy, wait).await
}

/// `do_publish`의 몸통. 부르는 쪽이 그 키의 올리는 중 표시(`InFlight`)를 잡고 있어야 한다(제안 보내기는
/// 게시부터 제안을 적을 때까지 한 번 잡는다). `branch`가 있으면 지금 브랜치가 그것일 때만 게시한다
/// (아니면 `BranchChanged`).
pub(crate) async fn publish_held(
    lib: &Arc<Library>,
    accounts: &Arc<Accounts>,
    key: &str,
    branch: Option<&str>,
    message: &str,
    allow_copy: bool,
    wait: CopyWait,
) -> Result<PublishOutcome, AppError> {
    let creds = drawer_credentials(lib, accounts).await?;
    let k = key.to_string();
    let (place, info) = on_lib(lib, move |l| {
        Ok((l.publish_place(&k)?, l.repo_info_of(&k)?))
    })
    .await?;
    if branch.is_some_and(|b| b != info.branch) {
        return Err(AppError::BranchChanged);
    }
    let editable = info.editable;
    if place == Place::Fork && editable {
        // 설명이 없으면 사본을 만들기 전에 묻는다(코어는 사본이 없다는 것을 먼저 알린다).
        if message.trim().is_empty() {
            return Err(AppError::InvalidName);
        }
        let client = Client::new(
            accounts.endpoints().clone(),
            Some(creds.token().to_string()),
        );
        ensure_copy(lib, &client, &creds, key, allow_copy, wait).await?;
    }
    let (key, message) = (key.to_string(), message.to_string());
    let branch = branch.map(String::from);
    on_lib(lib, move |l| match &branch {
        Some(b) => l.publish_branch(&key, b, &creds, &message),
        None => l.publish(&key, &creds, &message),
    })
    .await
}

/// 저장소 설명으로 쓸 글. GitHub의 길이 한도를 넘지 않게 자른다.
fn description_for(title: &str) -> String {
    title.trim().chars().take(DESCRIPTION_MAX).collect()
}

/// 네트워크를 쓰기 전에 알 수 있는 것을 화면(가짜 백엔드)과 같은 차례로 본다:
/// `read_only`(이 컴퓨터의 저장소가 아님), `bad_address`(이름), `already_added`(로그인해 있을 때만 알 수 있다),
/// `login_required`, `invalid_name`(바뀐 것이 있는데 설명이 없음). 통과하면 (제목, 다듬은 이름).
/// 여기서 막는 것은 GitHub에 빈 저장소만 만들어 두고 실패하는 일을 줄이기 위해서이기도 하다.
fn precheck_first_publish(
    lib: &Library,
    key: &str,
    name: &str,
    creds: &Result<Credentials, AppError>,
    pending_message: &str,
) -> Result<(String, String), AppError> {
    let check = lib.first_publish_check(key)?;
    let name = clean_repo_name(name)?;
    if let Ok(c) = creds {
        let new_key = parse_address(&format!("{}/{}", c.login, name))?.key();
        if lib.entries().iter().any(|e| e.key == new_key) {
            return Err(AppError::AlreadyAdded { key: new_key });
        }
    }
    creds.as_ref().map_err(Clone::clone)?;
    if check.has_pending && pending_message.trim().is_empty() {
        return Err(AppError::InvalidName);
    }
    Ok((check.title, name))
}

/// 이름이 이미 있다고 한 뒤의 `Client::repo` 결과를 본다. 주인이 로그인한 계정(대소문자 무시)이고
/// 공개이며 포크가 아닌 저장소만 계속한다(비어 있는지는 `Library::first_publish`가 본다).
/// 비공개 저장소는 아무도 구독할 수 없고, 다른 주인은 계정 이름이 바뀌어 주소가 넘겨진 경우다.
/// 저장소 이름이 바뀌어 주소가 넘겨진 경우(이름이 다름)도 마찬가지다.
/// 그런 것과 그새 사라진 것은 이름을 쓸 수 없는 것으로 본다.
fn reuse_check(login: &str, name: &str, found: Result<Repo, ApiError>) -> Result<(), AppError> {
    match found {
        Ok(r)
            if r.owner.eq_ignore_ascii_case(login)
                && r.name.eq_ignore_ascii_case(name)
                && !r.private
                && !r.fork =>
        {
            Ok(())
        }
        Ok(_) => Err(AppError::NameTaken),
        Err(ApiError::NotFound) => Err(AppError::NameTaken),
        Err(e) => Err(api_error(e)),
    }
}

/// 이 컴퓨터의 저장소를 로그인한 계정의 새 GitHub 저장소로 게시한다.
///
/// 순서: 로컬에서 알 수 있는 검사 → `create_repo` → `Library::first_publish`(올리기와 키 바꾸기) → 주제 붙이기.
///
/// 다시 시도하는 길: 저장소를 만든 뒤 올리기나 로컬 단계가 실패하면 GitHub에 빈 저장소가 남는다. 같은 이름으로
/// 다시 하면 만들기가 `NameExists`를 내므로, 그 저장소가 내 계정 아래에 있는지(`Client::repo(login, name)`)만 보고
/// 계속한다. 비어 있는지는 `Library::first_publish`가 원격을 보고 가린다: 비어 있으면 그 저장소에 올리고,
/// 지난 시도가 올린 그대로면(올린 뒤 로컬 단계가 실패했다) 올리지 않고 로컬 단계만 다시 하고,
/// 그 밖의 내용이 있으면 `NameTaken`이다(다른 곳에서 만든 저장소를 덮어쓰지 않는다). 찾지 못하면(404) `NameTaken`.
///
/// 주제는 코어가 성공한 뒤에 붙인다. 키는 이미 바뀌었으므로 주제 호출이 실패해도 게시는 성공이고 화면은
/// 새 저장소 정보를 받는다(주제는 탐색용일 뿐이다).
pub async fn do_first_publish(
    lib: &Arc<Library>,
    accounts: &Arc<Accounts>,
    key: &str,
    name: &str,
    pending_message: &str,
) -> Result<RepoInfo, AppError> {
    let creds = drawer_credentials(lib, accounts).await;
    let (k, n, m, c) = (
        key.to_string(),
        name.to_string(),
        pending_message.to_string(),
        creds.clone(),
    );
    let (title, name) = on_lib(lib, move |l| precheck_first_publish(l, &k, &n, &c, &m)).await?;
    let creds = creds?;

    // 아래 REST 호출 동안 잡고 있는 잠금은 없다.
    let client = Client::new(
        accounts.endpoints().clone(),
        Some(creds.token().to_string()),
    );
    match client.create_repo(&name, &description_for(&title)).await {
        Ok(_) => {}
        Err(ApiError::NameExists) => {
            reuse_check(&creds.login, &name, client.repo(&creds.login, &name).await)?
        }
        Err(e) => return Err(api_error(e)),
    }

    let (k, n, m, c) = (
        key.to_string(),
        name.clone(),
        pending_message.to_string(),
        creds.clone(),
    );
    let info = on_lib(lib, move |l| l.first_publish(&k, &c, &n, &m)).await?;
    // 실패해도 이미 게시됐다.
    let _ = client.set_topics(&creds.login, &name, &[TOPIC]).await;
    Ok(info)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::account::MemorySecrets;
    use crate::copy::{CopyWait, InFlight};
    use crate::{do_repos, do_subscribe};
    use aa_app::{EditOp, Me, Place, draft_ref, head_ref};
    use aa_git::{Store, noreply_signature};
    use aa_github::Endpoints;
    use serde_json::json;
    use std::path::{Path, PathBuf};
    use std::time::Duration;
    use wiremock::matchers::{body_json, method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    const TOKEN: &str = "gho_secret_token_value";
    /// 시험에서 사본을 기다리는 시간.
    const QUICK: CopyWait = CopyWait {
        every: Duration::from_millis(10),
        limit: Duration::from_millis(200),
    };

    struct Env {
        remotes: tempfile::TempDir,
        _data: tempfile::TempDir,
        lib: Arc<Library>,
        accounts: Arc<Accounts>,
        _acct_dir: tempfile::TempDir,
        server: MockServer,
    }

    fn me(login: &str, id: u64) -> Option<Me> {
        Some(Me {
            login: login.into(),
            id,
        })
    }

    fn open_lib(remotes: &Path, data: &Path, me: Option<Me>) -> Library {
        let root = remotes.to_path_buf();
        Library::open_with(
            data,
            me,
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

    impl Env {
        async fn new(login: Option<(&str, u64)>) -> Env {
            Env::with(login, login.and_then(|(l, id)| me(l, id))).await
        }

        /// 서고의 주인(`lib_me`)과 로그인한 계정(`login`)이 다를 수 있다.
        async fn with(login: Option<(&str, u64)>, lib_me: Option<Me>) -> Env {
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
            if let Some((l, id)) = login {
                accounts.sign_in_for_test(l, id, TOKEN);
            }
            Env {
                lib: Arc::new(open_lib(remotes.path(), data.path(), lib_me)),
                remotes,
                _data: data,
                accounts: Arc::new(accounts),
                _acct_dir: acct_dir,
                server,
            }
        }

        fn remote_path(&self, owner: &str, name: &str) -> PathBuf {
            self.remotes
                .path()
                .join(owner.to_lowercase())
                .join(format!("{}.git", name.to_lowercase()))
        }

        /// GitHub에 만든 직후처럼 빈 원격.
        fn create_remote(&self, owner: &str, name: &str) -> Store {
            let path = self.remote_path(owner, name);
            std::fs::create_dir_all(&path).unwrap();
            let store = Store::init_bare(&path).unwrap();
            store.set_head(&head_ref("main")).unwrap();
            store
        }

        fn local(&self, title: &str, pending: bool) -> String {
            let key = self.lib.create_local(title).unwrap().key;
            if pending {
                self.bundle(&key);
            }
            key
        }

        fn bundle(&self, key: &str) {
            self.lib
                .edit(
                    key,
                    EditOp::CreateBundle {
                        parent: None,
                        title: "묶음".into(),
                    },
                )
                .unwrap();
        }

        async fn mount(&self, m: &str, p: &str, status: u16, body: serde_json::Value) {
            Mock::given(method(m))
                .and(path(p))
                .respond_with(ResponseTemplate::new(status).set_body_json(body))
                .mount(&self.server)
                .await;
        }

        async fn requests(&self) -> Vec<String> {
            self.server
                .received_requests()
                .await
                .unwrap()
                .iter()
                .map(|r| format!("{} {}", r.method, r.url.path()))
                .collect()
        }

        async fn first_publish(&self, key: &str) -> Result<RepoInfo, AppError> {
            do_first_publish(&self.lib, &self.accounts, key, "my-aa", "처음 올림").await
        }

        async fn publish(
            &self,
            in_flight: &InFlight,
            key: &str,
            allow_copy: bool,
        ) -> Result<PublishOutcome, AppError> {
            let branch = self.lib.repo_info_of(key)?.branch;
            do_publish(
                &self.lib,
                &self.accounts,
                in_flight,
                key,
                &branch,
                "메모",
                allow_copy,
                QUICK,
            )
            .await
        }

        /// 다른 서고가 처음 게시해 둔 `owner/name`을 이 서고에 등록하고, 내 브랜치 `mine`을 만들어 고친다.
        fn foreign_with_my_branch(&self, owner: &str, name: &str) -> String {
            self.create_remote(owner, name);
            let other_data = tempfile::tempdir().unwrap();
            let other = open_lib(self.remotes.path(), other_data.path(), me(owner, 1));
            let k = other.create_local("남의 AA").unwrap().key;
            other
                .first_publish(&k, &Credentials::new(owner, 1, "t"), name, "")
                .unwrap();
            let key = do_subscribe(&self.lib, &format!("{owner}/{name}"))
                .unwrap()
                .key;
            self.lib.create_branch(&key, "mine", false).unwrap();
            self.bundle(&key);
            key
        }

        /// GitHub이 사본을 만든 것처럼 원격 폴더를 그대로 복사한다.
        fn make_copy(&self, from: (&str, &str), to: (&str, &str)) {
            copy_dir(
                &self.remote_path(from.0, from.1),
                &self.remote_path(to.0, to.1),
            );
        }

        async fn count(&self, request: &str) -> usize {
            self.requests()
                .await
                .iter()
                .filter(|r| r.as_str() == request)
                .count()
        }

        fn entry(&self, key: &str) -> aa_app::RepoEntry {
            self.lib
                .entries()
                .into_iter()
                .find(|e| e.key == key)
                .unwrap()
        }
    }

    fn copy_dir(from: &Path, to: &Path) {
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

    /// `parent`의 사본(없으면 사본이 아닌 저장소)인 `owner/name`.
    fn fork_json(owner: &str, name: &str, parent: Option<(&str, &str)>) -> serde_json::Value {
        let mut v = repo_json(owner, name);
        if let Some((o, n)) = parent {
            v["fork"] = json!(true);
            v["parent"] = json!({"name": n, "owner": {"login": o}});
        }
        v
    }

    fn repo_json(owner: &str, name: &str) -> serde_json::Value {
        json!({
            "name": name, "owner": {"login": owner},
            "clone_url": format!("https://github.com/{owner}/{name}.git"),
            "default_branch": "main", "private": false, "fork": false
        })
    }

    fn create_body(title: &str) -> serde_json::Value {
        json!({"name":"my-aa","description":title,"auto_init":false,"private":false})
    }

    #[tokio::test]
    async fn first_publish_creates_the_repo_tags_it_and_uploads() {
        let env = Env::new(Some(("me", 7))).await;
        env.create_remote("me", "my-aa");
        Mock::given(method("POST"))
            .and(path("/user/repos"))
            .and(body_json(create_body("My AA 모음")))
            .respond_with(ResponseTemplate::new(201).set_body_json(repo_json("me", "my-aa")))
            .expect(1)
            .mount(&env.server)
            .await;
        Mock::given(method("PUT"))
            .and(path("/repos/me/my-aa/topics"))
            .and(body_json(json!({"names":["aa-repo"]})))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({"names":["aa-repo"]})))
            .expect(1)
            .mount(&env.server)
            .await;
        let key = env.local("My AA 모음", true);
        let info = env.first_publish(&key).await.unwrap();
        assert_eq!(info.key, "me/my-aa");
        assert!(info.owned);
        let remote = Store::open(&env.remote_path("me", "my-aa")).unwrap();
        let tip = remote
            .tip(&head_ref("main"))
            .unwrap()
            .expect("원격에 이력이 있다");
        assert_eq!(remote.author(tip).unwrap(), noreply_signature("me", 7));
        // 요청 본문의 토큰은 어디에도 없고, 호출은 만들기 한 번과 주제 한 번뿐이다.
        assert_eq!(
            env.requests().await,
            ["POST /user/repos", "PUT /repos/me/my-aa/topics"]
        );
    }

    #[tokio::test]
    async fn first_publish_reuses_an_empty_repo_with_that_name() {
        let env = Env::new(Some(("me", 7))).await;
        env.create_remote("me", "my-aa");
        env.mount(
            "POST",
            "/user/repos",
            422,
            json!({"message":"Repository creation failed.",
                   "errors":[{"message":"name already exists on this account"}]}),
        )
        .await;
        env.mount("GET", "/repos/me/my-aa", 200, repo_json("me", "my-aa"))
            .await;
        env.mount("PUT", "/repos/me/my-aa/topics", 200, json!({"names":[]}))
            .await;
        let key = env.local("My AA 모음", false);
        assert_eq!(env.first_publish(&key).await.unwrap().key, "me/my-aa");
        let remote = Store::open(&env.remote_path("me", "my-aa")).unwrap();
        assert!(remote.tip(&head_ref("main")).unwrap().is_some());
    }

    #[tokio::test]
    async fn first_publish_name_taken_when_that_repo_has_content() {
        let env = Env::new(Some(("me", 7))).await;
        // 다른 서고가 같은 원격에 이미 올려 둔다.
        let other_data = tempfile::tempdir().unwrap();
        let other = open_lib(env.remotes.path(), other_data.path(), me("me", 7));
        env.create_remote("me", "my-aa");
        let k = other.create_local("남의 것").unwrap().key;
        other
            .first_publish(&k, &Credentials::new("me", 7, "t"), "my-aa", "")
            .unwrap();
        env.mount(
            "POST",
            "/user/repos",
            422,
            json!({"errors":[{"message":"name already exists on this account"}]}),
        )
        .await;
        env.mount("GET", "/repos/me/my-aa", 200, repo_json("me", "my-aa"))
            .await;
        let key = env.local("My AA 모음", false);
        assert_eq!(env.first_publish(&key).await, Err(AppError::NameTaken));
        let repos = do_repos(&env.lib).unwrap();
        assert!(repos.iter().any(|r| r.key == key && !r.linked));
        assert!(repos.iter().all(|r| r.key != "me/my-aa"));
    }

    #[tokio::test]
    async fn first_publish_retries_into_the_repo_left_by_a_failed_push() {
        // 만들기는 됐지만 올리기가 실패해 빈 저장소가 남은 뒤의 다시 시도: 처음에는 원격 폴더가 없어 올리기 실패.
        let env = Env::new(Some(("me", 7))).await;
        Mock::given(method("POST"))
            .and(path("/user/repos"))
            .respond_with(ResponseTemplate::new(201).set_body_json(repo_json("me", "my-aa")))
            .up_to_n_times(1)
            .mount(&env.server)
            .await;
        env.mount(
            "POST",
            "/user/repos",
            422,
            json!({"errors":[{"message":"name already exists on this account"}]}),
        )
        .await;
        env.mount("GET", "/repos/me/my-aa", 200, repo_json("me", "my-aa"))
            .await;
        env.mount("PUT", "/repos/me/my-aa/topics", 200, json!({"names":[]}))
            .await;
        let key = env.local("My AA 모음", false);
        assert!(env.first_publish(&key).await.is_err());
        assert!(
            do_repos(&env.lib)
                .unwrap()
                .iter()
                .any(|r| r.key == key && !r.linked)
        );
        env.create_remote("me", "my-aa");
        assert_eq!(env.first_publish(&key).await.unwrap().key, "me/my-aa");
    }

    #[tokio::test]
    async fn first_publish_survives_a_topic_failure() {
        let env = Env::new(Some(("me", 7))).await;
        env.create_remote("me", "my-aa");
        env.mount("POST", "/user/repos", 201, repo_json("me", "my-aa"))
            .await;
        env.mount("PUT", "/repos/me/my-aa/topics", 500, json!({}))
            .await;
        let key = env.local("My AA 모음", false);
        let info = env.first_publish(&key).await.unwrap();
        assert_eq!(info.key, "me/my-aa");
        assert!(
            env.requests()
                .await
                .contains(&"PUT /repos/me/my-aa/topics".into())
        );
    }

    #[tokio::test]
    async fn first_publish_without_login_is_login_required() {
        let env = Env::new(None).await;
        let key = env.local("My AA 모음", false);
        assert_eq!(env.first_publish(&key).await, Err(AppError::LoginRequired));
        assert!(env.requests().await.is_empty());
    }

    #[tokio::test]
    async fn first_publish_with_a_rejected_token_is_login_expired() {
        let env = Env::new(Some(("me", 7))).await;
        env.mount(
            "POST",
            "/user/repos",
            401,
            json!({"message":"Bad credentials"}),
        )
        .await;
        let key = env.local("My AA 모음", false);
        assert_eq!(env.first_publish(&key).await, Err(AppError::LoginExpired));
        assert!(
            do_repos(&env.lib)
                .unwrap()
                .iter()
                .any(|r| r.key == key && !r.linked)
        );
    }

    #[tokio::test]
    async fn first_publish_checks_in_the_screens_order_before_any_request() {
        let env = Env::new(Some(("me", 7))).await;
        let key = env.local("My AA 모음", true);
        // 이름이 틀리면 bad_address, 바뀐 것이 있는데 설명이 없으면 invalid_name. 둘 다 REST 호출 전이다.
        let bad = do_first_publish(&env.lib, &env.accounts, &key, "나쁜 이름", "x").await;
        assert_eq!(bad, Err(AppError::BadAddress));
        let none = do_first_publish(&env.lib, &env.accounts, &key, "my-aa", "  ").await;
        assert_eq!(none, Err(AppError::InvalidName));
        // 이 컴퓨터의 저장소가 아니면(구독) 로그아웃 상태보다 먼저 read_only.
        let out = Env::new(None).await;
        out.create_remote("someone", "b");
        let sub = do_subscribe(&out.lib, "someone/b").unwrap().key;
        assert_eq!(
            do_first_publish(&out.lib, &out.accounts, &sub, "n", "").await,
            Err(AppError::ReadOnly { key: sub })
        );
        assert!(out.requests().await.is_empty());
        assert!(env.requests().await.is_empty());
    }

    #[tokio::test]
    async fn first_publish_already_added_before_any_request() {
        let env = Env::new(Some(("me", 7))).await;
        env.create_remote("me", "my-aa");
        do_subscribe(&env.lib, "me/my-aa").unwrap();
        let key = env.local("My AA 모음", false);
        assert_eq!(
            env.first_publish(&key).await,
            Err(AppError::AlreadyAdded {
                key: "me/my-aa".into()
            })
        );
        assert!(env.requests().await.is_empty());
    }

    #[tokio::test]
    async fn publish_without_login_is_login_required() {
        let env = Env::new(None).await;
        let key = env.local("x", false);
        assert_eq!(
            env.publish(&InFlight::default(), &key, false).await,
            Err(AppError::LoginRequired)
        );
        assert!(env.requests().await.is_empty());
    }

    /// 로컬을 `me/my-aa`로 게시해 둔 내 저장소를 만든다.
    fn mine(env: &Env) -> String {
        env.create_remote("me", "my-aa");
        let key = env.local("My AA 모음", false);
        env.lib
            .first_publish(&key, &Credentials::new("me", 7, "t"), "my-aa", "")
            .unwrap()
            .key
    }

    #[tokio::test]
    async fn publish_command_uses_the_stored_account() {
        let env = Env::new(Some(("me", 7))).await;
        let key = mine(&env);
        env.bundle(&key);
        let out = env
            .publish(&InFlight::default(), &key, false)
            .await
            .unwrap();
        assert!(out.published);
        assert_eq!(out.place, Place::Origin);
        // 내 저장소에 게시할 때는 GitHub에 묻지 않는다.
        assert!(env.requests().await.is_empty());
        let remote = Store::open(&env.remote_path("me", "my-aa")).unwrap();
        let tip = remote.tip(&head_ref("main")).unwrap().unwrap();
        assert_eq!(remote.author(tip).unwrap(), noreply_signature("me", 7));
    }

    #[tokio::test]
    async fn publish_as_another_account_is_wrong_account_and_changes_nothing() {
        // A의 서랍에 있는 A의 저장소를 B로 로그인한 채 게시하려 한다.
        let env = Env::with(Some(("other", 9)), me("me", 7)).await;
        let key = mine(&env);
        env.bundle(&key);
        let remote = Store::open(&env.remote_path("me", "my-aa")).unwrap();
        let before = remote.tip(&head_ref("main")).unwrap();
        assert_eq!(
            env.publish(&InFlight::default(), &key, true).await,
            Err(AppError::WrongAccount { owner: "me".into() })
        );
        assert_eq!(remote.tip(&head_ref("main")).unwrap(), before);
        // 초안은 그대로 남아 있다.
        let local = Store::open(&env._data.path().join("repos/me/my-aa.git")).unwrap();
        assert!(local.tip(&draft_ref("main")).unwrap().is_some());
    }

    #[tokio::test]
    async fn publish_to_copy_needs_consent_once() {
        let env = Env::new(Some(("tuna", 7))).await;
        let key = env.foreign_with_my_branch("other", "aa");
        // 같은 이름의 내 저장소는 아직 없다(두 번까지 404). 만든 뒤에는 이 저장소의 사본이다.
        Mock::given(method("GET"))
            .and(path("/repos/tuna/aa"))
            .respond_with(ResponseTemplate::new(404).set_body_json(json!({})))
            .up_to_n_times(2)
            .mount(&env.server)
            .await;
        let copy = fork_json("tuna", "aa", Some(("other", "aa")));
        env.mount("GET", "/repos/tuna/aa", 200, copy.clone()).await;
        env.mount("POST", "/repos/other/aa/forks", 202, copy).await;
        let in_flight = InFlight::default();
        // 사본이 없다: 동의 없이는 만들지 않는다.
        assert_eq!(
            env.publish(&in_flight, &key, false).await,
            Err(AppError::CopyNeeded)
        );
        assert_eq!(env.count("POST /repos/other/aa/forks").await, 0);
        assert_eq!(env.entry(&key).fork, None);
        // 동의하면 만들고(GitHub이 만든 것처럼 원격을 복사해 둔다) 그 사본에 올린다.
        env.make_copy(("other", "aa"), ("tuna", "aa"));
        let out = env.publish(&in_flight, &key, true).await.unwrap();
        assert!(out.published);
        assert_eq!(out.place, Place::Fork);
        assert_eq!(out.branch, "mine");
        assert_eq!(env.count("POST /repos/other/aa/forks").await, 1);
        assert_eq!(env.entry(&key).fork.as_deref(), Some("tuna/aa"));
        let copy = Store::open(&env.remote_path("tuna", "aa")).unwrap();
        let tip = copy
            .tip(&head_ref("mine"))
            .unwrap()
            .expect("사본에 브랜치가 있다");
        assert_eq!(copy.author(tip).unwrap(), noreply_signature("tuna", 7));
        let upstream = Store::open(&env.remote_path("other", "aa")).unwrap();
        assert_eq!(upstream.tip(&head_ref("mine")).unwrap(), None);
        // 다음 게시는 동의 없이도 된다(사본을 다시 찾거나 만들지 않는다).
        env.bundle(&key);
        let before = env.requests().await.len();
        let out = env.publish(&in_flight, &key, false).await.unwrap();
        assert!(out.published);
        assert_eq!(env.requests().await.len(), before);
        assert_ne!(copy.tip(&head_ref("mine")).unwrap(), Some(tip));
    }

    #[tokio::test]
    async fn publish_to_copy_without_message_asks_for_it_before_the_copy() {
        let env = Env::new(Some(("tuna", 7))).await;
        let key = env.foreign_with_my_branch("other", "aa");
        let branch = env.lib.repo_info_of(&key).unwrap().branch;
        let e = do_publish(
            &env.lib,
            &env.accounts,
            &InFlight::default(),
            &key,
            &branch,
            "  ",
            true,
            QUICK,
        )
        .await;
        assert_eq!(e, Err(AppError::InvalidName));
        assert!(env.requests().await.is_empty());
    }

    #[tokio::test]
    async fn copy_that_is_not_a_fork_of_this_repo_is_refused() {
        // 같은 이름의 내 저장소가 사본이 아니거나, 다른 저장소의 사본이다.
        for parent in [None, Some(("other", "zz"))] {
            let env = Env::new(Some(("tuna", 7))).await;
            let key = env.foreign_with_my_branch("other", "aa");
            env.mount(
                "GET",
                "/repos/tuna/aa",
                200,
                fork_json("tuna", "aa", parent),
            )
            .await;
            let e = env.publish(&InFlight::default(), &key, true).await;
            assert_eq!(e, Err(AppError::CopyNameTaken));
            assert_eq!(
                serde_json::to_value(AppError::CopyNameTaken).unwrap(),
                json!({"code":"copy_name_taken"})
            );
            assert_eq!(env.count("POST /repos/other/aa/forks").await, 0);
            assert_eq!(env.entry(&key).fork, None);
            // 아무것도 올라가지 않았고 초안은 그대로다.
            let upstream = Store::open(&env.remote_path("other", "aa")).unwrap();
            assert_eq!(upstream.tip(&head_ref("mine")).unwrap(), None);
            assert!(!env.remote_path("tuna", "aa").exists());
            let local = Store::open(&env._data.path().join("repos/other/aa.git")).unwrap();
            assert!(local.tip(&draft_ref("mine")).unwrap().is_some());
        }
    }

    #[tokio::test]
    async fn publish_is_busy_while_the_same_key_is_being_sent() {
        let env = Env::new(Some(("me", 7))).await;
        let key = mine(&env);
        env.bundle(&key);
        let in_flight = InFlight::default();
        let held = in_flight.begin(&key).unwrap();
        assert_eq!(
            env.publish(&in_flight, &key, false).await,
            Err(AppError::Busy { key: key.clone() })
        );
        drop(held);
        assert!(
            env.publish(&in_flight, &key, false)
                .await
                .unwrap()
                .published
        );
    }

    #[tokio::test]
    async fn publish_of_a_read_only_branch_makes_no_copy() {
        // 남의 저장소의 기본 브랜치는 게시할 수 없다: 사본을 찾거나 만들지 않고 read_only.
        let env = Env::new(Some(("tuna", 7))).await;
        let key = env.foreign_with_my_branch("other", "aa");
        env.lib.switch_branch(&key, "main").unwrap();
        assert_eq!(
            env.publish(&InFlight::default(), &key, true).await,
            Err(AppError::ReadOnly { key: key.clone() })
        );
        assert!(env.requests().await.is_empty());
    }

    #[tokio::test]
    async fn preview_and_check_pass_through() {
        let env = Env::new(Some(("me", 7))).await;
        let key = mine(&env);
        env.bundle(&key);
        let p = do_publish_preview(&env.lib, &key).await.unwrap();
        assert_eq!(p.outgoing.bundles_added, 1);
        let local = env.local("다른 것", true);
        let c = do_first_publish_check(&env.lib, &local).await.unwrap();
        assert!(c.has_pending);
        assert_eq!(
            do_first_publish_check(&env.lib, &key).await,
            Err(AppError::ReadOnly { key })
        );
    }

    #[test]
    fn subscribe_my_own_repo_is_owned() {
        let remotes = tempfile::tempdir().unwrap();
        let data = tempfile::tempdir().unwrap();
        aa_git::isolate_from_user_config().unwrap();
        let lib = open_lib(remotes.path(), data.path(), me("Me", 7));
        for (owner, name) in [("me", "a"), ("someone", "b")] {
            let p = remotes.path().join(owner).join(format!("{name}.git"));
            std::fs::create_dir_all(&p).unwrap();
            Store::init_bare(&p).unwrap();
        }
        // 대소문자가 달라도 같은 계정이다.
        assert!(do_subscribe(&lib, "me/a").unwrap().owned);
        assert!(!do_subscribe(&lib, "someone/b").unwrap().owned);
    }

    #[test]
    fn reuse_check_decisions() {
        let repo = |owner: &str, private: bool, fork: bool| Repo {
            owner: owner.into(),
            name: "x".into(),
            clone_url: String::new(),
            default_branch: "main".into(),
            private,
            fork,
            parent: None,
            permissions: None,
        };
        assert_eq!(reuse_check("me", "x", Ok(repo("me", false, false))), Ok(()));
        assert_eq!(reuse_check("Me", "X", Ok(repo("me", false, false))), Ok(()));
        let mut renamed = repo("me", false, false);
        renamed.name = "new-name".into(); // 저장소 이름이 바뀌어 넘겨진 주소
        assert_eq!(
            reuse_check("me", "x", Ok(renamed)),
            Err(AppError::NameTaken)
        );
        for taken in [
            repo("me", true, false),       // 비공개
            repo("renamed", false, false), // 이름이 바뀌어 넘겨진 주소
            repo("me", false, true),       // 포크
        ] {
            assert_eq!(reuse_check("me", "x", Ok(taken)), Err(AppError::NameTaken));
        }
        assert_eq!(
            reuse_check("me", "x", Err(ApiError::NotFound)),
            Err(AppError::NameTaken)
        );
        assert_eq!(
            reuse_check("me", "x", Err(ApiError::Unauthorized)),
            Err(AppError::LoginExpired)
        );
        assert_eq!(
            reuse_check("me", "x", Err(ApiError::RateLimited { reset_epoch: 5 })),
            Err(AppError::RateLimited { retry_at: 5 })
        );
    }

    #[test]
    fn description_is_trimmed_and_bounded() {
        assert_eq!(description_for("  My AA 모음 "), "My AA 모음");
        assert_eq!(description_for(&"가".repeat(500)).chars().count(), 350);
    }

    #[test]
    fn command_json_shapes() {
        let preview = PublishPreview {
            outgoing: aa_app::SummaryView {
                manifest_modified: false,
                aa_added: 1,
                aa_modified: 0,
                aa_removed: 0,
                aa_moved: 0,
                sections_changed: 0,
                bundles_added: 0,
                bundles_modified: 0,
                bundles_removed: 0,
                folders_added: 0,
                folders_modified: 0,
                folders_removed: 0,
            },
            incoming: None,
            conflicts: vec![],
            cleanups: 2,
            publishes: true,
        };
        let v = serde_json::to_value(&preview).unwrap();
        assert_eq!(v["outgoing"]["aaAdded"], 1);
        assert_eq!(v["incoming"], json!(null));
        assert_eq!(v["conflicts"], json!([]));
        assert_eq!(v["cleanups"], 2);
        assert_eq!(v["publishes"], true);
        let check = FirstPublishCheck {
            suggested_name: "My-AA".into(),
            save_points: 3,
            has_pending: true,
            title: "My AA".into(),
        };
        assert_eq!(
            serde_json::to_value(&check).unwrap(),
            json!({"suggestedName":"My-AA","savePoints":3,"hasPending":true,"title":"My AA"})
        );
        let out = PublishOutcome {
            published: true,
            merged: false,
            conflicts: 1,
            branch: "main".into(),
            place: aa_app::Place::Origin,
        };
        assert_eq!(
            serde_json::to_value(&out).unwrap(),
            json!({"published":true,"merged":false,"conflicts":1,"branch":"main","place":"origin"})
        );
        // 오류 값은 코드와 값만 싣는다.
        assert_eq!(
            serde_json::to_value(AppError::WrongAccount { owner: "me".into() }).unwrap(),
            json!({"code":"wrong_account","owner":"me"})
        );
    }
}
