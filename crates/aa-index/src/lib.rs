//! 저장소(bare git)를 SQLite로 색인한다. 색인은 언제든 지우고 다시 만들 수 있는 캐시다.

mod query;
mod schema;
mod search;
mod sync;

#[cfg(test)]
mod tests;

use std::path::Path;

use rusqlite::{Connection, OptionalExtension};

pub use query::{BundleRow, FolderRow, ItemKind, ItemRow, RepoRow};
pub use schema::SCHEMA_VERSION;
pub use search::{Hit, HitKind};

#[derive(Debug, thiserror::Error)]
pub enum IndexError {
    #[error("SQLite 오류: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("git 오류: {0}")]
    Git(#[from] aa_git::GitError),
    /// `file`은 묶음 파일의 경로(`bundles/<이름>.jsonl`), `id`는 파일 안의 묶음 ID.
    #[error("묶음 파일 이름과 안의 ID가 다릅니다: {file} (안의 ID: {id})")]
    BundleIdMismatch { file: String, id: String },
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct SyncStats {
    pub bundles_read: usize,
    pub bundles_removed: usize,
    pub folders_replaced: bool,
    pub skipped: bool,
}

pub struct Index {
    conn: Connection,
}

impl Index {
    pub fn open(path: &Path) -> Result<Index, IndexError> {
        Self::from_connection(Connection::open(path)?)
    }

    pub fn open_in_memory() -> Result<Index, IndexError> {
        Self::from_connection(Connection::open_in_memory()?)
    }

    fn from_connection(mut conn: Connection) -> Result<Index, IndexError> {
        schema::init(&mut conn)?;
        Ok(Index { conn })
    }

    /// `key`는 저장소를 가리키는 이름이다("owner/name" 또는 "local/<id>").
    /// `commit`의 상태로 색인을 맞춘다. 한 트랜잭션이며 실패하면 모두 되돌린다.
    pub fn sync(
        &mut self,
        key: &str,
        store: &aa_git::Store,
        commit: aa_git::Oid,
    ) -> Result<SyncStats, IndexError> {
        sync::sync(&mut self.conn, key, store, commit)
    }

    /// 저장소의 모든 행을 지운다. 모르는 `key`면 아무것도 하지 않는다.
    pub fn remove_repo(&mut self, key: &str) -> Result<(), IndexError> {
        sync::remove_repo(&mut self.conn, key)
    }

    /// 그 저장소를 마지막으로 맞춘 커밋(16진 문자열). 모르는 `key`면 `None`.
    pub fn indexed_commit(&self, key: &str) -> Result<Option<String>, IndexError> {
        let found: Option<Option<String>> = self
            .conn
            .query_row(
                "SELECT indexed_commit FROM repos WHERE key = ?1",
                [key],
                |r| r.get(0),
            )
            .optional()?;
        Ok(found.flatten())
    }
}
