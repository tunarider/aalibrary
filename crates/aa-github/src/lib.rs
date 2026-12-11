pub mod device;
pub mod rest;

pub use device::{AuthError, DeviceCode, Endpoints, poll_for_token, request_device_code};
pub use rest::{ApiError, Client, Permissions, Pull, Reply, Repo, User};

use std::time::Duration;

const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);

/// 모든 HTTP 요청이 쓰는 클라이언트. 전체 30초, 연결 10초 안에 끝나지 않으면 실패한다.
pub(crate) fn http_client() -> reqwest::Client {
    reqwest::Client::builder()
        .timeout(REQUEST_TIMEOUT)
        .connect_timeout(CONNECT_TIMEOUT)
        .build()
        .expect("기본 설정의 HTTP 클라이언트는 만들 수 있다")
}

// 오류 문구에 URL이나 본문(토큰 포함)이 섞이지 않도록 종류만 남긴다.
pub(crate) fn http_kind(e: &reqwest::Error) -> &'static str {
    if e.is_timeout() {
        "시간 초과"
    } else if e.is_connect() {
        "연결 실패"
    } else if e.is_decode() {
        "응답 해석 실패"
    } else {
        "요청 실패"
    }
}
