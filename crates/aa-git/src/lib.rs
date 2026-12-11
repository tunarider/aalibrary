//! AA 서고 저장소를 git 커밋으로 읽고 쓴다.

pub mod remote;
pub mod snapshot;

pub use remote::{RemoteHeads, isolate_from_user_config, remote_is_empty};
pub use snapshot::*;

#[cfg(test)]
pub(crate) mod testutil;
