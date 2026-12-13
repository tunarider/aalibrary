//! AA 서고 저장소를 git 커밋으로 읽고 쓴다.

pub mod remote;
pub mod snapshot;

pub use remote::{RemoteHeads, isolate_from_user_config, remote_is_empty};
pub use snapshot::*;

#[cfg(test)]
pub(crate) mod testutil;

/// 로컬 폴더를 가리키는 `file://` 주소. Windows 경로(`C:\a\b`)는 `file:///C:/a/b`로 적는다.
pub fn file_url(path: impl AsRef<std::path::Path>) -> String {
    file_url_of(&path.as_ref().display().to_string())
}

fn file_url_of(path: &str) -> String {
    let path = path.replace('\\', "/");
    if path.starts_with('/') {
        format!("file://{path}")
    } else {
        format!("file:///{path}")
    }
}

#[cfg(test)]
mod file_url_tests {
    use super::file_url_of;

    #[test]
    fn unix_and_windows_paths() {
        assert_eq!(file_url_of("/tmp/a/lib.git"), "file:///tmp/a/lib.git");
        assert_eq!(
            file_url_of(r"C:\Users\RUNNER~1\Temp\.tmp1\remote/me/lib.git"),
            "file:///C:/Users/RUNNER~1/Temp/.tmp1/remote/me/lib.git"
        );
    }
}
