use aa_format::FormatError;
use aa_git::GitError;
use aa_index::IndexError;
use serde::{Deserialize, Serialize};

/// 화면으로 그대로 나가는 오류. 문구가 아니라 코드와 값만 담는다.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "code", rename_all = "snake_case")]
pub enum AppError {
    BadAddress,
    AlreadyAdded {
        key: String,
    },
    UnknownRepo {
        key: String,
    },
    UnknownBundle {
        key: String,
        bundle: String,
    },
    NotFoundOrPrivate,
    Network,
    NotAaRepo,
    /// 저장소 형식이 이 앱이 아는 것보다 높다.
    NeedsAppUpdate,
    Damaged {
        file: String,
        line: Option<usize>,
        reason: DamageReason,
    },
    Busy {
        key: String,
    },
    /// 고칠 수 없는 저장소나 브랜치다.
    ReadOnly {
        key: String,
    },
    UnknownFolder {
        key: String,
        folder: String,
    },
    UnknownEntry {
        key: String,
        bundle: String,
        entry: String,
    },
    /// 그 저장소의 이력 위에 없는 저장 지점이거나 저장 지점 ID의 모양이 아니다.
    UnknownPoint {
        key: String,
        point: String,
    },
    /// 폴더를 자기 자신이나 자기 하위로 옮기려 했다.
    FolderCycle,
    /// 이름이나 제목이 비었거나 줄바꿈, 제어 문자가 들었다.
    InvalidName,
    /// 복사의 원본과 놓을 곳의 종류가 맞지 않는다. 되돌리면 폴더가 없는 위 폴더나 자기 아래로 가게 된다.
    BadDestination,
    /// 안에 폴더나 묶음이 있는 폴더라 지울 수 없다.
    NotEmpty,
    /// 되살리려는 것이 지금도 있다.
    AlreadyExists,
    /// 고른 경로 자체를 읽을 수 없다.
    Io {
        path: String,
    },
    /// 로그인이 필요하다.
    LoginRequired,
    /// 저장된 로그인이 더는 통하지 않는다.
    LoginExpired,
    /// 로그인 서비스에 닿지 못했거나 쓸 수 없다.
    LoginUnavailable,
    /// 사용자가 로그인을 거절했다.
    LoginDenied,
    /// 로그인 허락을 기다리다 시간이 지났다.
    LoginTimeout,
    /// 이 저장소의 주인이 로그인한 계정이 아니다.
    WrongAccount {
        owner: String,
    },
    /// 같은 이름의 저장소가 이미 있다.
    NameTaken,
    /// 올리는 사이 원격이 다른 이력으로 바뀌었다.
    RemoteReplaced,
    /// 원격이 앞서 있어 올리지 못했다.
    BusyRemote,
    /// 이 저장소에 올릴 권한이 없다.
    NoPermission,
    /// 서버가 올리기를 거절했다.
    PushDeclined {
        reason: String,
    },
    /// 호출 한도에 걸렸다. `retry_at`은 다시 해도 되는 유닉스 초.
    RateLimited {
        #[serde(rename = "retryAt")]
        retry_at: u64,
    },
    /// 저장소에 같은 ID가 둘 이상 있어 합칠 수 없다.
    DuplicateIds,
    /// 제안으로 보낼 변경이 없다.
    NothingToSend,
    /// 사본이 아직 준비되지 않았다(정한 것 14).
    CopyNotReady,
    /// AA 저장소가 아니지만 쓸 수 있어 여기서 시작할 수 있다(정한 것 19).
    CanStart {
        address: String,
    },
    /// 그 저장소에 없는 브랜치다.
    UnknownBranch {
        key: String,
        branch: String,
    },
    /// 브랜치 이름으로 쓸 수 없다.
    InvalidBranchName,
    /// 같은 이름의 브랜치가 이미 있다.
    BranchExists,
    /// 지금 보는 브랜치나 기본 브랜치는 지울 수 없다.
    BranchInUse,
    /// GitHub에 올라간 브랜치는 지울 수 없다.
    BranchPublished,
    /// GitHub가 브랜치 지우기를 거절했다(보호된 브랜치, 규칙). 이 컴퓨터의 것도 그대로다.
    BranchDeleteRefused,
    /// 사본이 없는데 만들어도 된다는 동의가 없다.
    CopyNeeded,
    /// 사본이 놓일 이름(내 계정 아래의 같은 이름)에 이 저장소의 사본이 아닌 내 저장소가 있다.
    CopyNameTaken,
    /// 검토한 뒤 제안의 내용이 바뀌었다.
    ProposalChanged,
    /// 검토한 뒤 새로 겹친 것이 생겼다.
    ReviewChanged,
    /// 이미 처리된 제안이다.
    ProposalClosed,
    /// 쓰는 중인 서랍이다.
    DrawerBusy,
    /// 보내거나 게시하는 사이 지금 브랜치가 바뀌었다(누를 때의 브랜치와 다르다).
    BranchChanged,
    Internal {
        detail: String,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DamageReason {
    Json,
    Missing,
    Empty,
    BadId,
    NotUtf8,
    IdMismatch,
}

impl std::fmt::Display for AppError {
    /// 로그용 글. 화면에는 코드가 나간다.
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{self:?}")
    }
}

impl std::error::Error for AppError {}

impl From<FormatError> for AppError {
    fn from(e: FormatError) -> Self {
        let damaged =
            |file: String, line: Option<usize>, reason| AppError::Damaged { file, line, reason };
        match e {
            FormatError::Json { file, line, .. } => damaged(file, Some(line), DamageReason::Json),
            FormatError::Missing { file, line, .. } => {
                damaged(file, Some(line), DamageReason::Missing)
            }
            FormatError::Empty { file } => damaged(file, None, DamageReason::Empty),
            FormatError::BadId { file, line, .. } => damaged(file, Some(line), DamageReason::BadId),
            FormatError::NotUtf8 { file } => damaged(file, None, DamageReason::NotUtf8),
            FormatError::TooNew { .. } => AppError::NeedsAppUpdate,
        }
    }
}

impl From<GitError> for AppError {
    fn from(e: GitError) -> Self {
        match e {
            // 구독은 로그인 없이 받으므로 인증 실패는 없거나 비공개인 저장소다.
            GitError::Auth => AppError::NotFoundOrPrivate,
            GitError::Network => AppError::Network,
            GitError::NotAaRepo => AppError::NotAaRepo,
            GitError::Format(e) => e.into(),
            GitError::BundleIdMismatch { file, .. } => AppError::Damaged {
                file,
                line: None,
                reason: DamageReason::IdMismatch,
            },
            // 읽기에는 권한이 필요 없다. 쓰기 계획에서 따로 코드를 준다.
            e => AppError::Internal {
                detail: e.to_string(),
            },
        }
    }
}

/// 올리기 쪽의 대응. 받기와 달리 인증 실패는 로그인이 풀린 것이고 403은 권한이 없는 것이다.
pub(crate) fn push_error(e: GitError) -> AppError {
    match e {
        GitError::Auth => AppError::LoginExpired,
        GitError::Forbidden => AppError::NoPermission,
        GitError::PushDeclined { reason } => AppError::PushDeclined { reason },
        GitError::NotFastForward => AppError::BusyRemote,
        e => e.into(),
    }
}

impl From<IndexError> for AppError {
    fn from(e: IndexError) -> Self {
        match e {
            IndexError::Git(e) => e.into(),
            IndexError::BundleIdMismatch { file, .. } => AppError::Damaged {
                file,
                line: None,
                reason: DamageReason::IdMismatch,
            },
            e @ IndexError::Sqlite(_) => AppError::Internal {
                detail: e.to_string(),
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use aa_format::FormatError;
    use aa_git::GitError;
    use aa_index::IndexError;
    use serde_json::json;

    #[test]
    fn json_shape() {
        let e = AppError::Damaged {
            file: "bundles/x.jsonl".into(),
            line: Some(3),
            reason: DamageReason::Json,
        };
        assert_eq!(
            serde_json::to_value(&e).unwrap(),
            json!({"code":"damaged","file":"bundles/x.jsonl","line":3,"reason":"json"})
        );
        assert_eq!(
            serde_json::to_value(AppError::BadAddress).unwrap(),
            json!({"code":"bad_address"})
        );
        assert_eq!(
            serde_json::to_value(AppError::Io { path: "/x".into() }).unwrap(),
            json!({"code":"io","path":"/x"})
        );
        assert_eq!(
            serde_json::to_value(AppError::UnknownPoint {
                key: "a/b".into(),
                point: "c".into()
            })
            .unwrap(),
            json!({"code":"unknown_point","key":"a/b","point":"c"})
        );
        assert_eq!(
            serde_json::to_value(AppError::NotEmpty).unwrap(),
            json!({"code":"not_empty"})
        );
        assert_eq!(
            serde_json::to_value(AppError::AlreadyExists).unwrap(),
            json!({"code":"already_exists"})
        );
        assert_eq!(
            serde_json::to_value(AppError::UnknownBranch {
                key: "a/b".into(),
                branch: "고침".into()
            })
            .unwrap(),
            json!({"code":"unknown_branch","key":"a/b","branch":"고침"})
        );
        for (e, code) in [
            (AppError::InvalidBranchName, "invalid_branch_name"),
            (AppError::BranchExists, "branch_exists"),
            (AppError::BranchInUse, "branch_in_use"),
            (AppError::BranchPublished, "branch_published"),
            (AppError::BranchDeleteRefused, "branch_delete_refused"),
            (AppError::CopyNeeded, "copy_needed"),
            (AppError::CopyNameTaken, "copy_name_taken"),
            (AppError::ProposalChanged, "proposal_changed"),
            (AppError::ReviewChanged, "review_changed"),
            (AppError::ProposalClosed, "proposal_closed"),
            (AppError::DrawerBusy, "drawer_busy"),
            (AppError::BranchChanged, "branch_changed"),
        ] {
            assert_eq!(serde_json::to_value(e).unwrap(), json!({ "code": code }));
        }
        assert_eq!(
            serde_json::to_value(AppError::DuplicateIds).unwrap(),
            json!({"code":"duplicate_ids"})
        );
        assert_eq!(
            serde_json::to_value(AppError::NothingToSend).unwrap(),
            json!({"code":"nothing_to_send"})
        );
        let back: AppError =
            serde_json::from_value(json!({"code":"already_added","key":"a/b"})).unwrap();
        assert_eq!(back, AppError::AlreadyAdded { key: "a/b".into() });
    }

    #[test]
    fn too_new_is_needs_app_update() {
        let e = AppError::from(GitError::Format(FormatError::TooNew { found: 9 }));
        assert_eq!(e, AppError::NeedsAppUpdate);
        assert_eq!(
            serde_json::to_value(&e).unwrap(),
            json!({"code":"needs_app_update"})
        );
    }

    #[test]
    fn from_git_error() {
        assert_eq!(AppError::from(GitError::Auth), AppError::NotFoundOrPrivate);
        assert_eq!(AppError::from(GitError::Network), AppError::Network);
        assert_eq!(AppError::from(GitError::NotAaRepo), AppError::NotAaRepo);
        assert_eq!(
            AppError::from(GitError::Format(FormatError::BadId {
                file: "folders.jsonl".into(),
                line: 2,
                id: "X".into()
            })),
            AppError::Damaged {
                file: "folders.jsonl".into(),
                line: Some(2),
                reason: DamageReason::BadId
            }
        );
        assert_eq!(
            AppError::from(GitError::BundleIdMismatch {
                file: "bundles/a.jsonl".into(),
                id: "b".into()
            }),
            AppError::Damaged {
                file: "bundles/a.jsonl".into(),
                line: None,
                reason: DamageReason::IdMismatch
            }
        );
    }

    #[test]
    fn from_format_variants() {
        let d = |e: FormatError| match AppError::from(GitError::Format(e)) {
            AppError::Damaged { file, line, reason } => (file, line, reason),
            other => panic!("{other:?}"),
        };
        assert_eq!(
            d(FormatError::Json {
                file: "f".into(),
                line: 4,
                message: "m".into()
            }),
            ("f".into(), Some(4), DamageReason::Json)
        );
        assert_eq!(
            d(FormatError::Missing {
                file: "f".into(),
                line: 5,
                key: "k"
            }),
            ("f".into(), Some(5), DamageReason::Missing)
        );
        assert_eq!(
            d(FormatError::Empty { file: "f".into() }),
            ("f".into(), None, DamageReason::Empty)
        );
        assert_eq!(
            d(FormatError::NotUtf8 { file: "f".into() }),
            ("f".into(), None, DamageReason::NotUtf8)
        );
    }

    #[test]
    fn from_index_error() {
        assert_eq!(
            AppError::from(IndexError::Git(GitError::Network)),
            AppError::Network
        );
        assert_eq!(
            AppError::from(IndexError::BundleIdMismatch {
                file: "bundles/a.jsonl".into(),
                id: "b".into()
            }),
            AppError::Damaged {
                file: "bundles/a.jsonl".into(),
                line: None,
                reason: DamageReason::IdMismatch
            }
        );
    }

    #[test]
    fn others_become_internal() {
        let e = AppError::from(GitError::Forbidden);
        assert_eq!(
            e,
            AppError::Internal {
                detail: GitError::Forbidden.to_string()
            }
        );
        let e = AppError::from(IndexError::Sqlite(rusqlite_err()));
        assert!(matches!(e, AppError::Internal { .. }));
    }

    #[test]
    fn push_error_maps_auth_to_login_expired() {
        assert_eq!(push_error(GitError::Auth), AppError::LoginExpired);
        assert_eq!(push_error(GitError::Forbidden), AppError::NoPermission);
        assert_eq!(push_error(GitError::NotFastForward), AppError::BusyRemote);
        assert_eq!(
            push_error(GitError::PushDeclined { reason: "r".into() }),
            AppError::PushDeclined { reason: "r".into() }
        );
        // 받기 쪽 대응은 그대로다.
        assert_eq!(AppError::from(GitError::Auth), AppError::NotFoundOrPrivate);
        assert!(matches!(push_error(GitError::Network), AppError::Network));
        assert!(matches!(
            AppError::from(GitError::NotLinear),
            AppError::Internal { .. }
        ));
    }

    #[test]
    fn login_and_publish_error_codes_serialize() {
        let code = |e: AppError| serde_json::to_value(e).unwrap();
        assert_eq!(
            code(AppError::LoginRequired),
            json!({"code":"login_required"})
        );
        assert_eq!(
            code(AppError::LoginExpired),
            json!({"code":"login_expired"})
        );
        assert_eq!(
            code(AppError::LoginUnavailable),
            json!({"code":"login_unavailable"})
        );
        assert_eq!(code(AppError::LoginDenied), json!({"code":"login_denied"}));
        assert_eq!(
            code(AppError::LoginTimeout),
            json!({"code":"login_timeout"})
        );
        assert_eq!(
            code(AppError::WrongAccount { owner: "o".into() }),
            json!({"code":"wrong_account","owner":"o"})
        );
        assert_eq!(code(AppError::NameTaken), json!({"code":"name_taken"}));
        assert_eq!(
            code(AppError::RemoteReplaced),
            json!({"code":"remote_replaced"})
        );
        assert_eq!(code(AppError::BusyRemote), json!({"code":"busy_remote"}));
        assert_eq!(
            code(AppError::NoPermission),
            json!({"code":"no_permission"})
        );
        assert_eq!(
            code(AppError::PushDeclined { reason: "x".into() }),
            json!({"code":"push_declined","reason":"x"})
        );
        assert_eq!(
            code(AppError::RateLimited { retry_at: 5 }),
            json!({"code":"rate_limited","retryAt":5})
        );
        let back: AppError =
            serde_json::from_value(json!({"code":"rate_limited","retryAt":7})).unwrap();
        assert_eq!(back, AppError::RateLimited { retry_at: 7 });
    }

    fn rusqlite_err() -> rusqlite::Error {
        rusqlite::Error::QueryReturnedNoRows
    }
}
