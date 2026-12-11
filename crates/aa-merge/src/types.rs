//! 겹친 항목과 사용자의 선택을 나타내는 타입.

use std::collections::BTreeMap;

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub enum Target {
    Manifest,
    Folder(String),
    Bundle(String),
    Item(String),
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub enum Field {
    Body,
    Title,
    Tags,
    Name,
    Parent,
    Source,
    Description,
    Language,
    Extra(String),
    Existence,
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub struct ConflictKey {
    pub target: Target,
    pub field: Field,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Resolution {
    Published,
    Other,
    KeepBoth,
    Delete,
    Keep,
}

pub type Choices = BTreeMap<ConflictKey, Resolution>;

impl Field {
    /// 이 필드에서 고를 수 있는 해결. 첫째가 기본값이다.
    pub fn allowed(&self) -> &'static [Resolution] {
        match self {
            Field::Body => &[
                Resolution::KeepBoth,
                Resolution::Published,
                Resolution::Other,
            ],
            Field::Existence => &[Resolution::Keep, Resolution::Delete],
            _ => &[Resolution::Published, Resolution::Other],
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Conflict {
    pub key: ConflictKey,
    /// 게시된 쪽의 값. 그쪽에서 지워졌으면 `Null`.
    pub published: serde_json::Value,
    /// 다른 쪽의 값. 그쪽에서 지워졌으면 `Null`.
    pub other: serde_json::Value,
    /// 실제로 적용한 해결.
    pub resolution: Resolution,
    /// `KeepBoth`로 생긴 사본의 ID.
    pub clone_id: Option<String>,
}

/// 병합 뒤 구조를 바로잡으며 한 일.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Cleanup {
    /// 없는 폴더를 가리키던 `parent`를 비우고 맨 위로 옮겼다.
    MovedToTop {
        target: Target,
        missing_parent: String,
    },
    /// 순환을 끊으려 폴더의 이동을 되돌렸다. `kept_parent`는 되돌려 놓은 값, `dropped_parent`는 없앤 값.
    MoveCancelled {
        folder: String,
        kept_parent: Option<String>,
        dropped_parent: Option<String>,
    },
    /// 삭제됐던 묶음을 되살렸다.
    BundleRevived { bundle: String },
}

/// 병합에 들어온 세 스냅샷 가운데 하나.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Side {
    Base,
    Published,
    Other,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MergeError {
    /// 그 쪽 스냅샷에 같은 ID가 둘 이상 있다. `problems`는 `DuplicateId`만 담는다.
    Invalid {
        side: Side,
        problems: Vec<aa_format::Problem>,
    },
}

impl std::fmt::Display for MergeError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            MergeError::Invalid { side, problems } => {
                write!(f, "invalid snapshot ({side:?}): {problems:?}")
            }
        }
    }
}

impl std::error::Error for MergeError {}

#[derive(Debug, Clone, PartialEq)]
pub struct Merged {
    pub snapshot: aa_format::Snapshot,
    /// `key` 오름차순.
    pub conflicts: Vec<Conflict>,
    /// 낸 순서.
    pub cleanups: Vec<Cleanup>,
}
