//! 로그인한 계정. 토큰은 키체인에만 두고, `account.json`에는 로그인 이름과 id만 둔다.
//! 토큰은 `Debug`, 오류 값, 로그, 주소, 파일 어디에도 남기지 않는다.

use aa_app::{AppError, Credentials};
use aa_github::{
    ApiError, AuthError, Client, DeviceCode, Endpoints, poll_for_token, request_device_code,
};
use serde::{Deserialize, Serialize};
use std::future::Future;
use std::path::PathBuf;
use std::sync::{Mutex, PoisonError};
use std::time::Duration;
use tokio::sync::watch;

const SERVICE: &str = "aa-library";
const FILE: &str = "account.json";
/// 저장소를 올리고 PR을 만들 수 있는 최소 범위.
const SCOPE: &str = "public_repo";

/// 토큰을 두는 곳.
pub trait Secrets: Send + Sync {
    fn get(&self) -> Result<Option<String>, AppError>;
    fn set(&self, token: &str) -> Result<(), AppError>;
    fn clear(&self) -> Result<(), AppError>;
}

/// OS 키체인. 키체인이 준 글은 토큰이 섞일 수 있어 싣지 않는다.
pub struct Keychain {
    account: String,
}

fn keychain_error() -> AppError {
    AppError::Internal {
        detail: "keychain".into(),
    }
}

impl Keychain {
    pub fn new(account: String) -> Self {
        Self { account }
    }

    fn entry(&self) -> Result<keyring::Entry, AppError> {
        keyring::Entry::new(SERVICE, &self.account).map_err(|_| keychain_error())
    }
}

impl Secrets for Keychain {
    fn get(&self) -> Result<Option<String>, AppError> {
        match self.entry()?.get_password() {
            Ok(t) => Ok(Some(t)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => Err(keychain_error()),
        }
    }

    fn set(&self, token: &str) -> Result<(), AppError> {
        self.entry()?
            .set_password(token)
            .map_err(|_| keychain_error())
    }

    fn clear(&self) -> Result<(), AppError> {
        match self.entry()?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err(keychain_error()),
        }
    }
}

/// 시험용. 메모리에만 둔다.
#[derive(Default)]
pub struct MemorySecrets(Mutex<Option<String>>);

impl Secrets for MemorySecrets {
    fn get(&self) -> Result<Option<String>, AppError> {
        Ok(self
            .0
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone())
    }

    fn set(&self, token: &str) -> Result<(), AppError> {
        *self.0.lock().unwrap_or_else(PoisonError::into_inner) = Some(token.to_string());
        Ok(())
    }

    fn clear(&self) -> Result<(), AppError> {
        *self.0.lock().unwrap_or_else(PoisonError::into_inner) = None;
        Ok(())
    }
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct Account {
    pub login: String,
    pub id: u64,
}

/// 화면에 보여 줄 코드와 주소. 기기 코드(`device_code`)는 Rust에만 둔다.
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LoginPrompt {
    pub user_code: String,
    pub verification_uri: String,
    pub expires_in: u64,
}

struct Pending {
    generation: u64,
    code: DeviceCode,
}

pub struct Accounts {
    /// 데이터 폴더를 알 수 없으면 그 오류. 계정 작업은 이 오류를 돌려주고 아무것도 쓰지 않는다.
    data_dir: Result<PathBuf, AppError>,
    secrets: Box<dyn Secrets>,
    endpoints: Endpoints,
    client_id: Option<String>,
    /// 키체인과 파일을 읽고 고치는 일(현재 계정 읽기와 바로잡기, 저장, 로그아웃)을 한 번에 하나씩 하게 한다.
    /// 키체인 입출력 동안 잡고 있을 수 있으므로 취소는 이 잠금을 쓰지 않는다.
    store: Mutex<()>,
    /// 진행 중인 로그인. 짧게만 잡고, 입출력 동안에는 잡지 않는다.
    pending: Mutex<Option<Pending>>,
    /// 지금 세대. 기다리는 쪽은 이것이 바뀌면 바로 그만둔다.
    generation: watch::Sender<u64>,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

fn internal(detail: &str) -> AppError {
    AppError::Internal {
        detail: detail.into(),
    }
}

impl Accounts {
    pub fn new(
        data_dir: PathBuf,
        secrets: Box<dyn Secrets>,
        endpoints: Endpoints,
        client_id: Option<String>,
    ) -> Accounts {
        Accounts::with_data_dir(Ok(data_dir), secrets, endpoints, client_id)
    }

    /// 데이터 폴더를 알아내지 못했을 수도 있는 시작 경로용. 그 경우 계정 작업은 `data_dir`의 오류를 돌려준다.
    pub fn with_data_dir(
        data_dir: Result<PathBuf, AppError>,
        secrets: Box<dyn Secrets>,
        endpoints: Endpoints,
        client_id: Option<String>,
    ) -> Accounts {
        Accounts {
            data_dir,
            secrets,
            endpoints,
            client_id,
            store: Mutex::new(()),
            pending: Mutex::new(None),
            generation: watch::channel(0).0,
        }
    }

    pub fn endpoints(&self) -> &Endpoints {
        &self.endpoints
    }

    fn dir(&self) -> Result<&PathBuf, AppError> {
        self.data_dir.as_ref().map_err(Clone::clone)
    }

    fn file(&self) -> Result<PathBuf, AppError> {
        Ok(self.dir()?.join(FILE))
    }

    /// 파일이 없거나 내용이 깨졌으면 `None`. 그 밖의 읽기 오류(권한 등)는 오류로 돌려준다.
    fn read_file(&self) -> Result<Option<Account>, AppError> {
        match std::fs::read_to_string(self.file()?) {
            Ok(text) => Ok(serde_json::from_str(&text).ok()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(_) => Err(internal("account file")),
        }
    }

    fn remove_file(&self) -> Result<(), AppError> {
        match std::fs::remove_file(self.file()?) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(_) => Err(internal("account file")),
        }
    }

    /// 임시 파일에 쓰고 바꿔치기해서 반쯤 쓴 파일이 남지 않게 한다.
    fn write_file(&self, account: &Account) -> Result<(), AppError> {
        let err = |_| internal("account file");
        let dir = self.dir()?;
        std::fs::create_dir_all(dir).map_err(err)?;
        let text = serde_json::to_string(account).map_err(|_| internal("account file"))?;
        let tmp = dir.join(format!("{FILE}.tmp"));
        std::fs::write(&tmp, text).map_err(err)?;
        std::fs::rename(&tmp, self.file()?).map_err(|e| {
            let _ = std::fs::remove_file(&tmp);
            err(e)
        })
    }

    /// 토큰과 파일이 둘 다 있을 때만 로그인한 것으로 본다. 하나만 있으면 남은 쪽을 지운다.
    pub fn current(&self) -> Result<Option<Account>, AppError> {
        Ok(self.load()?.map(|(account, _)| account))
    }

    /// 읽기와 바로잡기를 저장과 같은 잠금 안에서 한다. 저장 도중의 반쯤 된 상태를 고장으로 오해해 지우지 않게 한다.
    fn load(&self) -> Result<Option<(Account, String)>, AppError> {
        let _store = lock(&self.store);
        let file = self.read_file()?;
        let token = self.secrets.get()?;
        match (file, token) {
            (Some(account), Some(token)) => Ok(Some((account, token))),
            (file, token) => {
                // 못 지워도 로그아웃 상태로 본다(파일이 없으면 로그아웃이다). 다음에 다시 시도한다.
                if token.is_some() {
                    let _ = self.secrets.clear();
                }
                if file.is_some() || self.file().is_ok_and(|f| f.exists()) {
                    let _ = self.remove_file();
                }
                Ok(None)
            }
        }
    }

    /// 시험용: 로그인한 상태를 바로 만든다(키체인과 파일에 쓴다).
    #[cfg(test)]
    pub(crate) fn sign_in_for_test(&self, login: &str, id: u64, token: &str) {
        let _store = lock(&self.store);
        self.secrets.set(token).unwrap();
        self.write_file(&Account {
            login: login.into(),
            id,
        })
        .unwrap();
    }

    pub fn credentials(&self) -> Result<Credentials, AppError> {
        match self.load()? {
            Some((a, token)) => Ok(Credentials::new(a.login, a.id, token)),
            None => Err(AppError::LoginRequired),
        }
    }

    /// 기기 코드를 받아 둔다. 이전에 진행 중이던 로그인은 취소된다.
    pub async fn login_start(&self) -> Result<LoginPrompt, AppError> {
        let client_id = self
            .client_id
            .as_deref()
            .ok_or(AppError::LoginUnavailable)?;
        self.dir()?;
        // 새 로그인이 시작되는 순간 이전 것은 끝난다(요청이 실패해도 마찬가지).
        let ticket = self.supersede();
        let code = request_device_code(&self.endpoints, client_id, SCOPE)
            .await
            .map_err(auth_error)?;
        let prompt = LoginPrompt {
            user_code: code.user_code.clone(),
            verification_uri: code.verification_uri.clone(),
            expires_in: code.expires_in,
        };
        // 기다리는 사이 더 새로운 시작이나 취소가 있었다면 이 코드는 버린다.
        let mut pending = lock(&self.pending);
        if *self.generation.borrow() != ticket {
            return Err(AppError::LoginDenied);
        }
        *pending = Some(Pending {
            generation: ticket,
            code,
        });
        Ok(prompt)
    }

    /// 세대를 올려 기다리던 쪽을 깨우고 진행 중이던 로그인을 비운다. 입출력이 없다.
    fn supersede(&self) -> u64 {
        let mut pending = lock(&self.pending);
        *pending = None;
        self.bump()
    }

    fn bump(&self) -> u64 {
        self.generation.send_modify(|g| *g += 1);
        *self.generation.borrow()
    }

    /// 승인을 기다린다. 그사이 `login_cancel`이나 새 `login_start`가 있었으면
    /// 토큰을 저장하지 않고 `LoginDenied`. 기기 코드의 유효 시간이 지나면 `LoginTimeout`.
    pub async fn login_wait<F>(&self, sleep: impl Fn(Duration) -> F) -> Result<Account, AppError>
    where
        F: Future<Output = ()>,
    {
        let client_id = self
            .client_id
            .as_deref()
            .ok_or(AppError::LoginUnavailable)?;
        let (generation, code, mut changes) = {
            let pending = lock(&self.pending);
            match pending.as_ref() {
                Some(p) => (p.generation, p.code.clone(), self.generation.subscribe()),
                None => return Err(AppError::LoginDenied),
            }
        };
        let flow = async {
            let token = poll_for_token(&self.endpoints, client_id, &code, sleep)
                .await
                .map_err(auth_error)?;
            let user = Client::new(self.endpoints.clone(), Some(token.clone()))
                .user()
                .await
                .map_err(api_error)?;
            Ok::<_, AppError>((token, user))
        };
        let bounded = tokio::time::timeout(Duration::from_secs(code.expires_in), flow);
        let (token, user) = tokio::select! {
            r = bounded => r.map_err(|_| AppError::LoginTimeout)??,
            _ = changes.wait_for(|g| *g != generation) => return Err(AppError::LoginDenied),
        };
        let account = Account {
            login: user.login,
            id: user.id,
        };
        // 저장은 현재 계정 읽기와 같은 잠금 안에서 한다. 저장 직전에 취소나 새 시작이 먼저였다면 토큰을 버린다.
        {
            let _store = lock(&self.store);
            if *self.generation.borrow() != generation {
                return Err(AppError::LoginDenied);
            }
            self.secrets.set(&token)?;
            if let Err(e) = self.write_file(&account) {
                let _ = self.secrets.clear();
                return Err(e);
            }
        }
        let mut pending = lock(&self.pending);
        if pending.as_ref().is_some_and(|p| p.generation == generation) {
            *pending = None;
        }
        Ok(account)
    }

    /// 진행 중인 로그인을 끝낸다. 없으면 아무 일도 없다. 키체인이나 파일을 건드리지 않아 바로 돌아온다.
    pub fn login_cancel(&self) {
        let _ = self.supersede();
    }

    /// 파일을 먼저 지우고(파일이 없으면 로그아웃) 키체인을 지운다. 둘 다 시도하고 처음 난 오류를 돌려준다.
    pub fn logout(&self) -> Result<(), AppError> {
        let _ = self.supersede();
        let _store = lock(&self.store);
        let file = self.remove_file();
        let token = self.secrets.clear();
        file.and(token)
    }
}

/// `ApiError` → `AppError`. 토큰과 주소는 담지 않는다.
pub fn api_error(e: ApiError) -> AppError {
    match e {
        ApiError::Unauthorized => AppError::LoginExpired,
        ApiError::Forbidden { .. } => AppError::NoPermission,
        ApiError::RateLimited { reset_epoch } => AppError::RateLimited {
            retry_at: reset_epoch,
        },
        ApiError::NameExists => AppError::NameTaken,
        // 제안 보내기는 이것을 먼저 받아 열려 있는 제안을 찾는다. 여기까지 오면 예상하지 못한 것이다.
        ApiError::PullExists => internal("HTTP 422: pull exists"),
        ApiError::Http(_) => AppError::Network,
        ApiError::Status(code) => AppError::Internal {
            detail: format!("HTTP {code}"),
        },
        ApiError::NotFound => internal("HTTP 404"),
        ApiError::Conflict { message } => AppError::Internal {
            detail: format!("HTTP 409: {message}"),
        },
        ApiError::Validation { message } => AppError::Internal {
            detail: format!("HTTP 422: {message}"),
        },
    }
}

/// 브랜치 지우기의 `ApiError` → `AppError`. 없다는 답은 `delete_branch`가 이미 성공으로 바꿨으므로
/// 여기까지 온 422는 GitHub가 지우기를 거절한 것이다(보호된 브랜치, 규칙).
pub fn delete_branch_error(e: ApiError) -> AppError {
    match e {
        ApiError::Validation { .. } => AppError::BranchDeleteRefused,
        e => api_error(e),
    }
}

/// `AuthError` → `AppError`.
pub fn auth_error(e: AuthError) -> AppError {
    match e {
        AuthError::Expired => AppError::LoginTimeout,
        AuthError::Denied => AppError::LoginDenied,
        AuthError::DeviceFlowDisabled => AppError::LoginUnavailable,
        AuthError::Http(_) => AppError::Network,
        AuthError::Unexpected(m) => AppError::Internal { detail: m },
    }
}

const ALLOWED_PREFIX: &str = "https://github.com/";

/// 브라우저로 열어도 되는 주소인지 본다. `https://github.com/`으로 시작하는 것만 된다.
pub fn check_external(url: &str) -> Result<(), AppError> {
    if url.starts_with(ALLOWED_PREFIX) && !url.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        Ok(())
    } else {
        Err(AppError::BadAddress)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::Arc;
    use wiremock::matchers::{method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    const TOKEN: &str = "gho_secret_token_value";

    async fn server(token_reply: serde_json::Value) -> MockServer {
        let server = MockServer::start().await;
        Mock::given(method("POST"))
            .and(path("/login/device/code"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "device_code":"dev","user_code":"WDJB-MJHT",
                "verification_uri":"https://github.com/login/device",
                "expires_in":900,"interval":5
            })))
            .mount(&server)
            .await;
        Mock::given(method("POST"))
            .and(path("/login/oauth/access_token"))
            .respond_with(ResponseTemplate::new(200).set_body_json(token_reply))
            .mount(&server)
            .await;
        Mock::given(method("GET"))
            .and(path("/user"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({"login":"Me","id":42})))
            .mount(&server)
            .await;
        server
    }

    fn token_reply() -> serde_json::Value {
        json!({"access_token":TOKEN,"token_type":"bearer","scope":"public_repo"})
    }

    struct Fixture {
        dir: tempfile::TempDir,
        accounts: Arc<Accounts>,
        secrets: Arc<MemorySecrets>,
    }

    /// 시험용 키체인: `clear`를 실패시키거나 `set` 도중에 시험이 끼어들게 한다.
    struct Hooked {
        inner: Arc<MemorySecrets>,
        fail_clear: bool,
        in_set: Option<(std::sync::mpsc::Sender<()>, Duration)>,
    }
    impl Secrets for Hooked {
        fn get(&self) -> Result<Option<String>, AppError> {
            self.inner.get()
        }
        fn set(&self, t: &str) -> Result<(), AppError> {
            self.inner.set(t)?;
            if let Some((entered, delay)) = &self.in_set {
                // 토큰은 들어갔고 파일은 아직인 틈
                entered.send(()).unwrap();
                std::thread::sleep(*delay);
            }
            Ok(())
        }
        fn clear(&self) -> Result<(), AppError> {
            if self.fail_clear {
                Err(AppError::Internal {
                    detail: "keychain".into(),
                })
            } else {
                self.inner.clear()
            }
        }
    }

    struct Shared(Arc<MemorySecrets>);
    impl Secrets for Shared {
        fn get(&self) -> Result<Option<String>, AppError> {
            self.0.get()
        }
        fn set(&self, t: &str) -> Result<(), AppError> {
            self.0.set(t)
        }
        fn clear(&self) -> Result<(), AppError> {
            self.0.clear()
        }
    }

    fn fixture(server: &MockServer, client_id: Option<&str>) -> Fixture {
        let secrets = Arc::new(MemorySecrets::default());
        fixture_with(
            server,
            client_id,
            secrets.clone(),
            Box::new(Shared(secrets)),
        )
    }

    fn fixture_with(
        server: &MockServer,
        client_id: Option<&str>,
        secrets: Arc<MemorySecrets>,
        store: Box<dyn Secrets>,
    ) -> Fixture {
        let dir = tempfile::tempdir().unwrap();
        let accounts = Accounts::new(
            dir.path().to_path_buf(),
            store,
            Endpoints {
                web: server.uri(),
                api: server.uri(),
            },
            client_id.map(String::from),
        );
        Fixture {
            dir,
            accounts: Arc::new(accounts),
            secrets,
        }
    }

    async fn now(_: Duration) {}

    #[tokio::test]
    async fn login_stores_token_in_secrets_and_account_in_file() {
        let s = server(token_reply()).await;
        let f = fixture(&s, Some("cid"));
        let prompt = f.accounts.login_start().await.unwrap();
        assert_eq!(prompt.user_code, "WDJB-MJHT");
        let account = f.accounts.login_wait(now).await.unwrap();
        assert_eq!(
            account,
            Account {
                login: "Me".into(),
                id: 42
            }
        );
        assert_eq!(f.secrets.get().unwrap().as_deref(), Some(TOKEN));
        let text = std::fs::read_to_string(f.dir.path().join("account.json")).unwrap();
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&text).unwrap(),
            json!({"login":"Me","id":42})
        );
        assert!(!text.contains(TOKEN));
        assert_eq!(f.accounts.current().unwrap(), Some(account));
        let creds = f.accounts.credentials().unwrap();
        assert_eq!(creds.token(), TOKEN);
        assert!(!format!("{creds:?}").contains(TOKEN));
    }

    #[tokio::test]
    async fn login_without_client_id_is_unavailable() {
        let s = server(token_reply()).await;
        let f = fixture(&s, None);
        assert_eq!(
            f.accounts.login_start().await.unwrap_err(),
            AppError::LoginUnavailable
        );
    }

    #[tokio::test]
    async fn denied_login_stores_nothing() {
        let s = server(json!({"error":"access_denied"})).await;
        let f = fixture(&s, Some("cid"));
        f.accounts.login_start().await.unwrap();
        assert_eq!(
            f.accounts.login_wait(now).await.unwrap_err(),
            AppError::LoginDenied
        );
        assert_eq!(f.secrets.get().unwrap(), None);
        assert!(!f.dir.path().join("account.json").exists());
    }

    #[tokio::test]
    async fn expired_code_is_login_timeout() {
        let s = server(json!({"error":"expired_token"})).await;
        let f = fixture(&s, Some("cid"));
        f.accounts.login_start().await.unwrap();
        assert_eq!(
            f.accounts.login_wait(now).await.unwrap_err(),
            AppError::LoginTimeout
        );
    }

    #[tokio::test]
    async fn cancelled_login_does_not_sign_in() {
        let s = server(token_reply()).await;
        let f = fixture(&s, Some("cid"));
        f.accounts.login_start().await.unwrap();
        f.accounts.login_cancel();
        assert_eq!(
            f.accounts.login_wait(now).await.unwrap_err(),
            AppError::LoginDenied
        );
        assert_eq!(f.secrets.get().unwrap(), None);
        assert!(!f.dir.path().join("account.json").exists());
    }

    #[tokio::test]
    async fn cancel_during_wait_ends_the_wait_with_login_denied() {
        let s = server(token_reply()).await;
        let f = fixture(&s, Some("cid"));
        f.accounts.login_start().await.unwrap();
        let wait = f.accounts.login_wait(|_| std::future::pending::<()>());
        let cancel = async {
            tokio::task::yield_now().await;
            f.accounts.login_cancel();
        };
        let (r, ()) = tokio::join!(wait, cancel);
        assert_eq!(r.unwrap_err(), AppError::LoginDenied);
        assert_eq!(f.secrets.get().unwrap(), None);
        // 아무것도 진행 중이지 않을 때의 취소는 아무 일도 아니다.
        f.accounts.login_cancel();
    }

    #[tokio::test]
    async fn second_login_start_cancels_the_first_wait() {
        let s = server(token_reply()).await;
        let f = fixture(&s, Some("cid"));
        f.accounts.login_start().await.unwrap();
        let first = f.accounts.login_wait(|_| std::future::pending::<()>());
        let second = async {
            tokio::task::yield_now().await;
            f.accounts.login_start().await.unwrap();
        };
        let (r, ()) = tokio::join!(first, second);
        assert_eq!(r.unwrap_err(), AppError::LoginDenied);
        assert_eq!(f.secrets.get().unwrap(), None);
        // 두 번째 흐름은 그대로 끝까지 간다.
        assert_eq!(f.accounts.login_wait(now).await.unwrap().login, "Me");
    }

    #[tokio::test]
    async fn logout_clears_both() {
        let s = server(token_reply()).await;
        let f = fixture(&s, Some("cid"));
        f.accounts.login_start().await.unwrap();
        f.accounts.login_wait(now).await.unwrap();
        f.accounts.logout().unwrap();
        assert_eq!(f.secrets.get().unwrap(), None);
        assert!(!f.dir.path().join("account.json").exists());
        assert_eq!(f.accounts.current().unwrap(), None);
    }

    #[tokio::test]
    async fn current_requires_both_token_and_file() {
        let s = server(token_reply()).await;
        let f = fixture(&s, Some("cid"));
        std::fs::write(
            f.dir.path().join("account.json"),
            r#"{"login":"Me","id":42}"#,
        )
        .unwrap();
        assert_eq!(f.accounts.current().unwrap(), None);
        assert!(!f.dir.path().join("account.json").exists());
        f.secrets.set(TOKEN).unwrap();
        assert_eq!(f.accounts.current().unwrap(), None);
        assert_eq!(f.secrets.get().unwrap(), None);
    }

    #[tokio::test]
    async fn credentials_without_login_is_login_required() {
        let s = server(token_reply()).await;
        let f = fixture(&s, Some("cid"));
        assert_eq!(
            f.accounts.credentials().unwrap_err(),
            AppError::LoginRequired
        );
    }

    #[test]
    fn api_error_never_carries_the_token() {
        // 토큰처럼 보이는 글이 오류 안에 있어도 화면으로 나가는 값에는 실리지 않는다.
        for e in [
            api_error(ApiError::Forbidden {
                message: TOKEN.into(),
            }),
            api_error(ApiError::Http(format!("https://x/?t={TOKEN}"))),
            auth_error(AuthError::Http(TOKEN.into())),
        ] {
            assert!(!serde_json::to_string(&e).unwrap().contains(TOKEN));
            assert!(!format!("{e:?}").contains(TOKEN));
        }
        assert_eq!(api_error(ApiError::Unauthorized), AppError::LoginExpired);
        assert_eq!(api_error(ApiError::NameExists), AppError::NameTaken);
        assert_eq!(
            api_error(ApiError::RateLimited { reset_epoch: 9 }),
            AppError::RateLimited { retry_at: 9 }
        );
        assert_eq!(
            api_error(ApiError::Status(500)),
            AppError::Internal {
                detail: "HTTP 500".into()
            }
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn current_during_save_does_not_log_the_user_out() {
        let s = server(token_reply()).await;
        let mem = Arc::new(MemorySecrets::default());
        let (tx, rx) = std::sync::mpsc::channel();
        let hooked = Hooked {
            inner: mem.clone(),
            fail_clear: false,
            in_set: Some((tx, Duration::from_millis(300))),
        };
        let f = fixture_with(&s, Some("cid"), mem, Box::new(hooked));
        f.accounts.login_start().await.unwrap();
        let accounts = f.accounts.clone();
        let wait = tokio::spawn(async move { accounts.login_wait(now).await });
        // 토큰이 들어갔고 파일은 아직 없는 틈에 현재 계정을 읽는다.
        let accounts = f.accounts.clone();
        let seen = tokio::task::spawn_blocking(move || {
            rx.recv().unwrap();
            accounts.current()
        })
        .await
        .unwrap();
        assert_eq!(seen.unwrap().unwrap().login, "Me");
        wait.await.unwrap().unwrap();
        assert_eq!(f.accounts.current().unwrap().unwrap().id, 42);
        assert_eq!(f.secrets.get().unwrap().as_deref(), Some(TOKEN));
    }

    #[tokio::test]
    async fn logout_with_failing_keychain_still_logs_out() {
        let s = server(token_reply()).await;
        let mem = Arc::new(MemorySecrets::default());
        let hooked = Hooked {
            inner: mem.clone(),
            fail_clear: true,
            in_set: None,
        };
        let f = fixture_with(&s, Some("cid"), mem, Box::new(hooked));
        f.accounts.login_start().await.unwrap();
        f.accounts.login_wait(now).await.unwrap();
        assert!(f.accounts.logout().is_err());
        assert!(!f.dir.path().join("account.json").exists());
        // 남은 토큰을 못 지워도 로그아웃 상태로 읽힌다.
        assert_eq!(f.accounts.current().unwrap(), None);
    }

    #[tokio::test]
    async fn login_wait_is_bounded_by_the_code_lifetime() {
        let s = server(json!({"error":"authorization_pending"})).await;
        // 유효 시간이 0초인 코드
        Mock::given(method("POST"))
            .and(path("/login/device/code"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "device_code":"dev","user_code":"AAAA-BBBB",
                "verification_uri":"https://github.com/login/device",
                "expires_in":0,"interval":5
            })))
            .with_priority(1)
            .mount(&s)
            .await;
        let f = fixture(&s, Some("cid"));
        f.accounts.login_start().await.unwrap();
        let r = f
            .accounts
            .login_wait(|_| std::future::pending::<()>())
            .await;
        assert_eq!(r.unwrap_err(), AppError::LoginTimeout);
    }

    #[tokio::test]
    async fn unknown_data_dir_is_an_error_and_writes_nothing() {
        let s = server(token_reply()).await;
        let accounts = Accounts::with_data_dir(
            Err(AppError::Internal {
                detail: "data dir".into(),
            }),
            Box::new(MemorySecrets::default()),
            Endpoints {
                web: s.uri(),
                api: s.uri(),
            },
            Some("cid".into()),
        );
        assert!(accounts.current().is_err());
        assert!(accounts.login_start().await.is_err());
    }

    #[cfg(unix)]
    #[test]
    fn unreadable_account_file_is_an_error_and_keeps_the_token() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let secrets = Arc::new(MemorySecrets::default());
        secrets.set(TOKEN).unwrap();
        let file = dir.path().join("account.json");
        std::fs::write(&file, r#"{"login":"Me","id":42}"#).unwrap();
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o000)).unwrap();
        if std::fs::read_to_string(&file).is_ok() {
            return; // 권한을 무시하는 환경(root)
        }
        let accounts = Accounts::new(
            dir.path().to_path_buf(),
            Box::new(Shared(secrets.clone())),
            Endpoints::default(),
            None,
        );
        assert!(accounts.current().is_err());
        assert_eq!(secrets.get().unwrap().as_deref(), Some(TOKEN));
        assert!(file.exists());
    }

    #[test]
    fn open_external_refuses_other_hosts() {
        for bad in [
            "https://example.com",
            "file:///etc/passwd",
            "https://github.com.evil.io",
            "http://github.com/x",
            "https://github.com@evil.example/",
            "https://github.com.evil.example/",
            "HTTPS://GITHUB.COM/login",
            "Https://github.com/x",
            " https://github.com/login",
            "https://github.com/x y",
            "https://github.com/x\n",
        ] {
            assert_eq!(check_external(bad), Err(AppError::BadAddress), "{bad}");
        }
        assert!(check_external("https://github.com/login/device").is_ok());
    }
}
