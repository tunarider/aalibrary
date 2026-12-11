//! 색인의 스키마. 버전이 다르면 모든 표를 지우고 다시 만든다(색인은 캐시다).

use rusqlite::Connection;

pub const SCHEMA_VERSION: i64 = 1;

const CREATE: &str = "
CREATE TABLE repos   (id INTEGER PRIMARY KEY, key TEXT NOT NULL UNIQUE, title TEXT NOT NULL, indexed_commit TEXT, folders_blob TEXT);
CREATE TABLE folders (repo_id INTEGER NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, parent_id TEXT, PRIMARY KEY (repo_id, id)) WITHOUT ROWID;
CREATE TABLE bundles (repo_id INTEGER NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL, parent_id TEXT, source TEXT, blob_oid TEXT NOT NULL, aa_count INTEGER NOT NULL, PRIMARY KEY (repo_id, id)) WITHOUT ROWID;
CREATE TABLE items   (repo_id INTEGER NOT NULL, bundle_id TEXT NOT NULL, id TEXT NOT NULL, position INTEGER NOT NULL, kind TEXT NOT NULL, title TEXT, preview TEXT NOT NULL, PRIMARY KEY (repo_id, bundle_id, id)) WITHOUT ROWID;
CREATE INDEX items_by_position ON items (repo_id, bundle_id, position);
CREATE TABLE tags    (repo_id INTEGER NOT NULL, bundle_id TEXT NOT NULL, target_kind TEXT NOT NULL, target_id TEXT NOT NULL, tag TEXT NOT NULL);
CREATE INDEX tags_by_target ON tags (repo_id, bundle_id, target_kind, target_id);
CREATE TABLE search_rows (rowid INTEGER PRIMARY KEY, repo_id INTEGER NOT NULL, kind TEXT NOT NULL, target_id TEXT NOT NULL, bundle_id TEXT);
CREATE INDEX search_rows_by_bundle ON search_rows (repo_id, bundle_id);
CREATE INDEX search_rows_by_target ON search_rows (repo_id, kind, target_id);
CREATE VIRTUAL TABLE search USING fts5(title, tags, tokenize='trigram');
";

const DROP: &str = "
DROP TABLE IF EXISTS search;
DROP TABLE IF EXISTS search_rows;
DROP TABLE IF EXISTS tags;
DROP TABLE IF EXISTS items;
DROP TABLE IF EXISTS bundles;
DROP TABLE IF EXISTS folders;
DROP TABLE IF EXISTS repos;
";

/// 연결 설정을 걸고, 스키마 버전이 다르면 표를 새로 만든다.
pub(crate) fn init(conn: &mut Connection) -> rusqlite::Result<()> {
    // 메모리 DB는 WAL을 켤 수 없어 다른 값을 돌려준다. 결과는 쓰지 않는다.
    conn.query_row("PRAGMA journal_mode=WAL", [], |_| Ok(()))?;
    conn.pragma_update(None, "synchronous", "NORMAL")?;
    let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    if version != SCHEMA_VERSION {
        let tx = conn.transaction()?;
        tx.execute_batch(DROP)?;
        tx.execute_batch(CREATE)?;
        tx.pragma_update(None, "user_version", SCHEMA_VERSION)?;
        tx.commit()?;
    }
    Ok(())
}
