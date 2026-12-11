//! 로그인한 계정. 토큰은 키체인 밖에 남기지 않으므로 `Debug`에도 찍지 않는다.

use aa_git::Signature;

/// 서고가 아는 로그인한 계정. 토큰은 담지 않는다.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Me {
    pub login: String,
    pub id: u64,
}

/// 로그인한 GitHub 계정과 그 토큰.
#[derive(Clone)]
pub struct Credentials {
    pub login: String,
    pub id: u64,
    token: String,
}

impl Credentials {
    pub fn new(login: impl Into<String>, id: u64, token: impl Into<String>) -> Credentials {
        Credentials {
            login: login.into(),
            id,
            token: token.into(),
        }
    }

    pub fn token(&self) -> &str {
        &self.token
    }

    /// 게시 커밋의 작성자. 이메일은 GitHub noreply 주소다.
    pub fn signature(&self) -> Signature {
        aa_git::noreply_signature(&self.login, self.id)
    }
}

impl std::fmt::Debug for Credentials {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Credentials")
            .field("login", &self.login)
            .field("id", &self.id)
            .field("token", &"***")
            .finish()
    }
}
