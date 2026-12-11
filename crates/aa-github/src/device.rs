//! GitHub OAuth Device Flow: 코드 요청과 토큰 폴링.

use std::future::Future;
use std::time::Duration;

use serde::Deserialize;

const GRANT_TYPE: &str = "urn:ietf:params:oauth:grant-type:device_code";

#[derive(Debug, Clone)]
pub struct Endpoints {
    pub web: String,
    pub api: String,
}

impl Default for Endpoints {
    fn default() -> Self {
        Self {
            web: "https://github.com".into(),
            api: "https://api.github.com".into(),
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct DeviceCode {
    pub device_code: String,
    pub user_code: String,
    pub verification_uri: String,
    pub expires_in: u64,
    pub interval: u64,
}

#[derive(Debug, thiserror::Error)]
pub enum AuthError {
    #[error("기기 코드가 만료되었습니다. 처음부터 다시 시도하세요")]
    Expired,
    #[error("사용자가 인증을 거부했습니다")]
    Denied,
    #[error("이 OAuth 앱에서 Device Flow가 꺼져 있습니다")]
    DeviceFlowDisabled,
    #[error("GitHub 요청에 실패했습니다: {0}")]
    Http(String),
    #[error("예상하지 못한 응답입니다: {0}")]
    Unexpected(String),
}

fn http_err(e: reqwest::Error) -> AuthError {
    AuthError::Http(crate::http_kind(&e).into())
}

/// 기기 코드를 요청한다.
pub async fn request_device_code(
    ep: &Endpoints,
    client_id: &str,
    scope: &str,
) -> Result<DeviceCode, AuthError> {
    let resp = crate::http_client()
        .post(format!("{}/login/device/code", ep.web))
        .header("Accept", "application/json")
        .form(&[("client_id", client_id), ("scope", scope)])
        .send()
        .await
        .map_err(http_err)?;
    if !resp.status().is_success() {
        return Err(AuthError::Http(format!("HTTP {}", resp.status().as_u16())));
    }
    resp.json::<DeviceCode>().await.map_err(http_err)
}

#[derive(Deserialize)]
struct TokenReply {
    access_token: Option<String>,
    error: Option<String>,
    interval: Option<u64>,
}

/// 사용자가 승인할 때까지 토큰을 확인한다. 확인 전마다 `sleep(현재 간격)`을 부른다.
pub async fn poll_for_token<S, F>(
    ep: &Endpoints,
    client_id: &str,
    code: &DeviceCode,
    sleep: S,
) -> Result<String, AuthError>
where
    S: Fn(Duration) -> F,
    F: Future<Output = ()>,
{
    let client = crate::http_client();
    let mut interval = code.interval;
    loop {
        sleep(Duration::from_secs(interval)).await;
        let resp = client
            .post(format!("{}/login/oauth/access_token", ep.web))
            .header("Accept", "application/json")
            .form(&[
                ("client_id", client_id),
                ("device_code", code.device_code.as_str()),
                ("grant_type", GRANT_TYPE),
            ])
            .send()
            .await
            .map_err(http_err)?;
        if !resp.status().is_success() {
            return Err(AuthError::Http(format!("HTTP {}", resp.status().as_u16())));
        }
        let reply: TokenReply = resp.json().await.map_err(http_err)?;
        if let Some(token) = reply.access_token {
            return Ok(token);
        }
        // error_description은 일부러 읽지 않는다.
        match reply.error.as_deref() {
            Some("authorization_pending") => {}
            Some("slow_down") => interval = reply.interval.unwrap_or(interval + 5),
            Some("expired_token") => return Err(AuthError::Expired),
            Some("access_denied") => return Err(AuthError::Denied),
            Some("device_flow_disabled") => return Err(AuthError::DeviceFlowDisabled),
            Some(other) => return Err(AuthError::Unexpected(other.into())),
            None => return Err(AuthError::Unexpected("빈 응답".into())),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};
    use wiremock::matchers::{body_string_contains, header, method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    fn code(interval: u64) -> DeviceCode {
        DeviceCode {
            device_code: "dev123".into(),
            user_code: "WDJB-MJHT".into(),
            verification_uri: "https://github.com/login/device".into(),
            expires_in: 900,
            interval,
        }
    }

    // 호출 순서대로 응답을 하나씩 돌려준다.
    async fn mount_sequence(server: &MockServer, seq: &[Value]) {
        for body in seq {
            Mock::given(method("POST"))
                .and(path("/login/oauth/access_token"))
                .respond_with(ResponseTemplate::new(200).set_body_json(body.clone()))
                .up_to_n_times(1)
                .mount(server)
                .await;
        }
    }

    #[tokio::test]
    async fn pending_then_slow_down_then_token() {
        let server = MockServer::start().await;
        mount_sequence(
            &server,
            &[
                json!({"error":"authorization_pending"}),
                json!({"error":"slow_down","interval":10}),
                json!({"access_token":"gho_test","token_type":"bearer","scope":"public_repo"}),
            ],
        )
        .await;
        let ep = Endpoints {
            web: server.uri(),
            api: server.uri(),
        };
        let slept = std::sync::Mutex::new(vec![]);
        let token = poll_for_token(&ep, "cid", &code(5), |d| {
            slept.lock().unwrap().push(d.as_secs());
            async {}
        })
        .await
        .unwrap();
        assert_eq!(token, "gho_test");
        assert_eq!(*slept.lock().unwrap(), vec![5, 5, 10]);
    }

    #[tokio::test]
    async fn expired_and_denied_are_distinct() {
        for (err, want) in [
            ("expired_token", "Expired"),
            ("access_denied", "Denied"),
            ("device_flow_disabled", "DeviceFlowDisabled"),
        ] {
            let server = MockServer::start().await;
            mount_sequence(&server, &[json!({"error": err})]).await;
            let ep = Endpoints {
                web: server.uri(),
                api: server.uri(),
            };
            let e = poll_for_token(&ep, "cid", &code(5), |_| async {})
                .await
                .unwrap_err();
            assert_eq!(format!("{e:?}"), want);
        }
    }

    #[tokio::test]
    async fn device_code_request_sends_scope() {
        let server = MockServer::start().await;
        Mock::given(method("POST")).and(path("/login/device/code")).and(body_string_contains("scope=public_repo")).and(header("accept", "application/json"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({"device_code":"d","user_code":"WDJB-MJHT","verification_uri":"https://github.com/login/device","expires_in":900,"interval":5})))
            .expect(1).mount(&server).await;
        let ep = Endpoints {
            web: server.uri(),
            api: server.uri(),
        };
        let c = request_device_code(&ep, "cid", "public_repo")
            .await
            .unwrap();
        assert_eq!(c.user_code, "WDJB-MJHT");
        assert_eq!(c.interval, 5);
    }

    #[tokio::test]
    async fn token_never_appears_in_error_text() {
        let server = MockServer::start().await;
        mount_sequence(
            &server,
            &[json!({"error":"something_else","error_description":"gho_secret leaked?"})],
        )
        .await;
        let ep = Endpoints {
            web: server.uri(),
            api: server.uri(),
        };
        let e = poll_for_token(&ep, "cid", &code(5), |_| async {})
            .await
            .unwrap_err();
        assert!(matches!(e, AuthError::Unexpected(ref s) if s == "something_else"));
    }
}
