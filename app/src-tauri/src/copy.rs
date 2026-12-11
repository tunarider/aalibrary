//! 내 사본을 만들고 준비될 때까지 기다리기, 올리는 중인 저장소의 표시.
//! REST를 부르는 동안 `Library`의 잠금을 잡지 않는다.

use crate::access::is_copy_of;
use crate::account::api_error;
use crate::publish::on_lib;
use aa_app::{AppError, Credentials, Library, RepoAddr, parse_address};
use aa_github::{ApiError, Client, Repo};
use std::collections::HashSet;
use std::sync::Arc;
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

/// 사본이 준비될 때까지 기다리는 간격과 한도.
#[derive(Debug, Clone, Copy)]
pub struct CopyWait {
    pub every: Duration,
    pub limit: Duration,
}

/// 2초 간격으로 60초까지(정한 것 14).
pub const COPY_WAIT: CopyWait = CopyWait {
    every: Duration::from_secs(2),
    limit: Duration::from_secs(60),
};

/// 올리는 중인 저장소(메모리에만 둔다). 같은 저장소를 두 번 올리지 않고, 올리는 동안 새로고침이
/// 바탕과 초안을 옮기지 않게 한다.
#[derive(Default)]
pub struct InFlight(Mutex<HashSet<String>>);

/// 범위를 벗어나면 올리는 중 표시를 뗀다.
pub struct InFlightGuard<'a> {
    set: &'a InFlight,
    key: String,
}

impl Drop for InFlightGuard<'_> {
    fn drop(&mut self) {
        self.set.keys().remove(&self.key);
    }
}

impl InFlight {
    fn keys(&self) -> std::sync::MutexGuard<'_, HashSet<String>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// 이미 올리는 중이면 `Busy`.
    pub fn begin(&self, key: &str) -> Result<InFlightGuard<'_>, AppError> {
        if !self.keys().insert(key.to_string()) {
            return Err(AppError::Busy { key: key.into() });
        }
        Ok(InFlightGuard {
            set: self,
            key: key.to_string(),
        })
    }

    pub fn contains(&self, key: &str) -> bool {
        self.keys().contains(key)
    }
}

/// 원본 `owner/name`의 사본을 만들어 달라고 하고(이미 있으면 그것이 온다), 받은 저장소를 다시 조회해
/// 사본이고 그 원본이 `owner/name`인지 본다. 아니면 `Internal`.
pub async fn copy_of(client: &Client, owner: &str, name: &str) -> Result<Repo, AppError> {
    let made = client.fork(owner, name).await.map_err(api_error)?;
    let copy = client
        .repo(&made.owner, &made.name)
        .await
        .map_err(api_error)?;
    if !is_copy_of(&copy, owner, name) {
        return Err(crate::internal("사본의 원본이 이 저장소가 아닙니다"));
    }
    Ok(copy)
}

/// 내 사본을 찾거나 만들고(만들 때만 allow가 필요하다) 내용이 보일 때까지 기다린 뒤 set_fork한다.
///
/// 목록에 확인된 사본(`entry.fork`)이 있으면 그것을 그대로 돌려준다. 없으면 `GET /repos/{login}/{name}`으로
/// 찾는다: 이 저장소의 사본이면 그것을 쓰고, 같은 이름의 저장소가 사본이 아니거나 다른 저장소의 사본이면
/// `CopyNameTaken`(그 저장소에 올리지 않는다). 없으면(404) `allow`가 거짓일 때 `CopyNeeded`, 참일 때 `copy_of`로 만든다.
/// REST를 부르고 기다리는 동안 `Library`의 잠금을 잡지 않는다.
pub async fn ensure_copy(
    lib: &Arc<Library>,
    client: &Client,
    creds: &Credentials,
    key: &str,
    allow: bool,
    wait: CopyWait,
) -> Result<RepoAddr, AppError> {
    let k = key.to_string();
    let entry = on_lib(lib, move |l| {
        l.entries()
            .into_iter()
            .find(|e| e.key == k)
            .ok_or(AppError::UnknownRepo { key: k })
    })
    .await?;
    if let Some(fork) = &entry.fork {
        return parse_address(fork)
            .map_err(|_| crate::internal("목록의 사본 주소가 올바르지 않습니다"));
    }
    let copy = match client.repo(&creds.login, &entry.name).await {
        Ok(found) if is_copy_of(&found, &entry.owner, &entry.name) => found,
        Ok(_) => return Err(AppError::CopyNameTaken),
        Err(ApiError::NotFound) if !allow => return Err(AppError::CopyNeeded),
        Err(ApiError::NotFound) => copy_of(client, &entry.owner, &entry.name).await?,
        Err(e) => return Err(api_error(e)),
    };
    let addr = parse_address(&format!("{}/{}", copy.owner, copy.name))?;
    let a = addr.clone();
    let url = on_lib(lib, move |l| Ok(l.remote_url_of(&a))).await?;
    wait_for_copy(url, creds.token().to_string(), wait).await?;
    let (k, a) = (key.to_string(), addr.clone());
    on_lib(lib, move |l| l.set_fork(&k, Some(&a))).await?;
    Ok(addr)
}

/// 사본에 내용이 보일 때까지 기다린다. 한도를 넘으면 `CopyNotReady`.
/// 확인하다 난 오류는 아직 준비되지 않은 것으로 본다.
pub async fn wait_for_copy(url: String, token: String, wait: CopyWait) -> Result<(), AppError> {
    let started = Instant::now();
    loop {
        let (u, t) = (url.clone(), token.clone());
        let empty =
            tauri::async_runtime::spawn_blocking(move || aa_git::remote_is_empty(&u, Some(&t)))
                .await
                .map_err(crate::internal)?;
        if let Ok(false) = empty {
            return Ok(());
        }
        if started.elapsed() >= wait.limit {
            return Err(AppError::CopyNotReady);
        }
        tokio::time::sleep(wait.every).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use aa_git::{Store, noreply_signature};
    use aa_github::Endpoints;
    use serde_json::json;
    use wiremock::matchers::{method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    const TOKEN: &str = "gho_secret_token_value";
    /// 시험에서 사본을 기다리는 시간.
    const QUICK: CopyWait = CopyWait {
        every: Duration::from_millis(10),
        limit: Duration::from_millis(50),
    };

    fn repo_json(owner: &str, name: &str, parent: Option<(&str, &str)>) -> serde_json::Value {
        let mut v = json!({
            "name": name, "owner": {"login": owner},
            "clone_url": format!("https://github.com/{owner}/{name}.git"),
            "default_branch": "main", "private": false, "fork": parent.is_some(),
            "permissions": {"admin": false, "push": true, "pull": true}
        });
        if let Some((o, n)) = parent {
            v["parent"] = json!({"name": n, "owner": {"login": o}});
        }
        v
    }

    /// `POST /repos/them/lib/forks`와 `GET /repos/me/lib`. `parent`가 사본의 원본.
    async fn copy_server(parent: Option<(&str, &str)>) -> MockServer {
        let server = MockServer::start().await;
        Mock::given(method("POST"))
            .and(path("/repos/them/lib/forks"))
            .respond_with(ResponseTemplate::new(202).set_body_json(repo_json("me", "lib", parent)))
            .mount(&server)
            .await;
        Mock::given(method("GET"))
            .and(path("/repos/me/lib"))
            .respond_with(ResponseTemplate::new(200).set_body_json(repo_json("me", "lib", parent)))
            .mount(&server)
            .await;
        server
    }

    fn client(server: &MockServer) -> Client {
        Client::new(
            Endpoints {
                web: server.uri(),
                api: server.uri(),
            },
            Some(TOKEN.into()),
        )
    }

    #[test]
    fn copy_wait_is_two_seconds_up_to_a_minute() {
        assert_eq!(COPY_WAIT.every, Duration::from_secs(2));
        assert_eq!(COPY_WAIT.limit, Duration::from_secs(60));
    }

    #[test]
    fn in_flight_marks_a_key_until_the_guard_drops() {
        let in_flight = InFlight::default();
        let guard = in_flight.begin("them/lib").unwrap();
        assert!(in_flight.contains("them/lib"));
        assert!(!in_flight.contains("other/x"));
        assert!(matches!(
            in_flight.begin("them/lib"),
            Err(AppError::Busy { key }) if key == "them/lib"
        ));
        drop(guard);
        assert!(!in_flight.contains("them/lib"));
        assert!(in_flight.begin("them/lib").is_ok());
    }

    #[tokio::test]
    async fn copy_of_returns_the_copy_of_this_repo() {
        let server = copy_server(Some(("Them", "Lib"))).await;
        let copy = copy_of(&client(&server), "them", "lib").await.unwrap();
        assert_eq!((copy.owner.as_str(), copy.name.as_str()), ("me", "lib"));
    }

    #[tokio::test]
    async fn copy_of_refuses_a_copy_of_another_repo() {
        for parent in [Some(("other", "lib")), None] {
            let server = copy_server(parent).await;
            let e = copy_of(&client(&server), "them", "lib").await.unwrap_err();
            assert!(matches!(e, AppError::Internal { .. }), "{e:?}");
            assert!(!format!("{e:?}").contains(TOKEN));
        }
    }

    #[tokio::test]
    async fn wait_for_copy_gives_up_on_an_empty_copy_and_returns_once_it_has_content() {
        aa_git::isolate_from_user_config().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let store = Store::init_bare(dir.path()).unwrap();
        store.set_head("refs/heads/main").unwrap();
        let url = format!("file://{}", dir.path().display());
        assert_eq!(
            wait_for_copy(url.clone(), TOKEN.into(), QUICK).await,
            Err(AppError::CopyNotReady)
        );
        store
            .commit_raw_files(
                "refs/heads/main",
                &[],
                &[("README.md", b"hello".as_slice())],
                &noreply_signature("someone", 1),
                "처음",
            )
            .unwrap();
        assert_eq!(wait_for_copy(url, TOKEN.into(), QUICK).await, Ok(()));
    }
}
