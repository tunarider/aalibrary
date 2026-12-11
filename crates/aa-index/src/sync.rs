//! 커밋의 상태로 색인을 맞춘다. 바뀐 묶음 파일(blob)만 다시 읽는다.

use std::collections::{HashMap, HashSet};

use aa_format::{Bundle, Entry, Folder, bundle_path};
use rusqlite::{Connection, OptionalExtension, Transaction};

use crate::{IndexError, SyncStats};

/// 미리보기의 최대 글자 수.
const PREVIEW_CHARS: usize = 80;

pub(crate) fn sync(
    conn: &mut Connection,
    key: &str,
    store: &aa_git::Store,
    commit: aa_git::Oid,
) -> Result<SyncStats, IndexError> {
    // 오류로 돌아가면 트랜잭션이 되돌려져 새로 넣은 repos 행도 사라진다.
    let tx = conn.transaction()?;
    let commit_hex = commit.to_string();

    let existing: Option<(i64, Option<String>, Option<String>)> = tx
        .query_row(
            "SELECT id, indexed_commit, folders_blob FROM repos WHERE key = ?1",
            [key],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let (repo_id, stored_folders) = match existing {
        Some((_, Some(indexed), _)) if indexed == commit_hex => {
            return Ok(SyncStats {
                skipped: true,
                ..SyncStats::default()
            });
        }
        Some((id, _, folders)) => (id, folders),
        None => {
            tx.execute("INSERT INTO repos (key, title) VALUES (?1, '')", [key])?;
            (tx.last_insert_rowid(), None)
        }
    };
    let mut stats = SyncStats::default();

    let manifest = store.read_manifest(commit)?;

    let folders_blob = store.folders_blob(commit)?.map(|o| o.to_string());
    if folders_blob != stored_folders {
        replace_folders(&tx, repo_id, &store.read_folders(commit)?)?;
        stats.folders_replaced = true;
    }

    let git_blobs = store.bundle_blobs(commit)?;
    let mut indexed: HashMap<String, String> = {
        let mut stmt = tx.prepare("SELECT id, blob_oid FROM bundles WHERE repo_id = ?1")?;
        stmt.query_map([repo_id], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<Result<_, _>>()?
    };
    for (name, blob) in &git_blobs {
        let blob_hex = blob.to_string();
        if indexed.remove(name).as_deref() == Some(blob_hex.as_str()) {
            continue;
        }
        // 이름이 같은 묶음이 색인에 있었으면(blob이 달랐다) 지우고 다시 넣는다.
        delete_bundle(&tx, repo_id, name)?;
        let path = bundle_path(name);
        let bundle = store.read_bundle_at(*blob, &path)?;
        if bundle.meta.id != *name {
            return Err(IndexError::BundleIdMismatch {
                file: path,
                id: bundle.meta.id,
            });
        }
        insert_bundle(&tx, repo_id, &bundle, &blob_hex)?;
        stats.bundles_read += 1;
    }
    // 남은 것은 색인에만 있는 묶음이다.
    for id in indexed.keys() {
        delete_bundle(&tx, repo_id, id)?;
        stats.bundles_removed += 1;
    }

    tx.execute(
        "UPDATE repos SET title = ?2, indexed_commit = ?3, folders_blob = ?4 WHERE id = ?1",
        (repo_id, &manifest.title, &commit_hex, &folders_blob),
    )?;
    tx.commit()?;
    Ok(stats)
}

pub(crate) fn remove_repo(conn: &mut Connection, key: &str) -> Result<(), IndexError> {
    let tx = conn.transaction()?;
    let repo_id: Option<i64> = tx
        .query_row("SELECT id FROM repos WHERE key = ?1", [key], |r| r.get(0))
        .optional()?;
    let Some(repo_id) = repo_id else {
        return Ok(());
    };
    tx.execute(
        "DELETE FROM search WHERE rowid IN (SELECT rowid FROM search_rows WHERE repo_id = ?1)",
        [repo_id],
    )?;
    for table in ["search_rows", "tags", "items", "bundles", "folders"] {
        tx.execute(
            &format!("DELETE FROM {table} WHERE repo_id = ?1"),
            [repo_id],
        )?;
    }
    tx.execute("DELETE FROM repos WHERE id = ?1", [repo_id])?;
    tx.commit()?;
    Ok(())
}

/// 검색 행 하나와 그 FTS 행을 넣는다. FTS의 rowid는 `search_rows.rowid`와 같다.
fn add_search_row(
    tx: &Transaction,
    repo_id: i64,
    kind: &str,
    target_id: &str,
    bundle_id: Option<&str>,
    title: &str,
    tags: &[String],
) -> rusqlite::Result<()> {
    tx.prepare_cached(
        "INSERT INTO search_rows (repo_id, kind, target_id, bundle_id) VALUES (?1, ?2, ?3, ?4)",
    )?
    .execute((repo_id, kind, target_id, bundle_id))?;
    let rowid = tx.last_insert_rowid();
    tx.prepare_cached("INSERT INTO search (rowid, title, tags) VALUES (?1, ?2, ?3)")?
        .execute((rowid, title, tags.join("\n")))?;
    Ok(())
}

fn add_tags(
    tx: &Transaction,
    repo_id: i64,
    bundle_id: &str,
    target_kind: &str,
    target_id: &str,
    tags: &[String],
) -> rusqlite::Result<()> {
    let mut stmt = tx.prepare_cached(
        "INSERT INTO tags (repo_id, bundle_id, target_kind, target_id, tag)
         VALUES (?1, ?2, ?3, ?4, ?5)",
    )?;
    for tag in tags {
        stmt.execute((repo_id, bundle_id, target_kind, target_id, tag))?;
    }
    Ok(())
}

/// 같은 폴더 ID가 두 번 이상 나오면 처음 것만 넣는다.
fn replace_folders(tx: &Transaction, repo_id: i64, folders: &[Folder]) -> rusqlite::Result<()> {
    tx.execute(
        "DELETE FROM search WHERE rowid IN
           (SELECT rowid FROM search_rows WHERE repo_id = ?1 AND kind = 'folder')",
        [repo_id],
    )?;
    tx.execute(
        "DELETE FROM search_rows WHERE repo_id = ?1 AND kind = 'folder'",
        [repo_id],
    )?;
    tx.execute("DELETE FROM folders WHERE repo_id = ?1", [repo_id])?;
    let mut seen: HashSet<&str> = HashSet::new();
    for f in folders {
        if !seen.insert(&f.id) {
            continue;
        }
        tx.prepare_cached(
            "INSERT INTO folders (repo_id, id, name, parent_id) VALUES (?1, ?2, ?3, ?4)",
        )?
        .execute((repo_id, &f.id, &f.name, &f.parent))?;
        add_search_row(tx, repo_id, "folder", &f.id, None, &f.name, &[])?;
    }
    Ok(())
}

/// 묶음 행, 항목, 태그, 검색 행을 지운다. 없는 묶음이면 아무것도 지우지 않는다.
fn delete_bundle(tx: &Transaction, repo_id: i64, bundle_id: &str) -> rusqlite::Result<()> {
    tx.prepare_cached(
        "DELETE FROM search WHERE rowid IN
           (SELECT rowid FROM search_rows WHERE repo_id = ?1 AND bundle_id = ?2)",
    )?
    .execute((repo_id, bundle_id))?;
    tx.prepare_cached("DELETE FROM search_rows WHERE repo_id = ?1 AND bundle_id = ?2")?
        .execute((repo_id, bundle_id))?;
    tx.prepare_cached("DELETE FROM tags WHERE repo_id = ?1 AND bundle_id = ?2")?
        .execute((repo_id, bundle_id))?;
    tx.prepare_cached("DELETE FROM items WHERE repo_id = ?1 AND bundle_id = ?2")?
        .execute((repo_id, bundle_id))?;
    tx.prepare_cached("DELETE FROM bundles WHERE repo_id = ?1 AND id = ?2")?
        .execute((repo_id, bundle_id))?;
    Ok(())
}

/// 본문에서 공백만 있는 줄을 건너뛴 첫 줄을 80자에서 자른 것.
fn preview(body: &str) -> String {
    body.lines()
        .find(|l| !l.trim().is_empty())
        .map(|l| l.chars().take(PREVIEW_CHARS).collect())
        .unwrap_or_default()
}

/// 묶음 안에서 같은 항목 ID가 두 번 이상 나오면 처음 것만 넣는다(항목 행, 태그, 검색 행,
/// `aa_count` 모두). `position`은 파일의 항목 순서이고 건너뛴 항목도 자리를 차지한다.
fn insert_bundle(
    tx: &Transaction,
    repo_id: i64,
    bundle: &Bundle,
    blob_hex: &str,
) -> rusqlite::Result<()> {
    let meta = &bundle.meta;
    let mut seen: HashSet<&str> = HashSet::new();
    let firsts: Vec<(usize, &Entry)> = bundle
        .entries
        .iter()
        .enumerate()
        .filter(|(_, e)| seen.insert(e.id()))
        .collect();
    let aa_count = firsts
        .iter()
        .filter(|(_, e)| matches!(e, Entry::Aa(_)))
        .count() as i64;
    tx.prepare_cached(
        "INSERT INTO bundles (repo_id, id, title, parent_id, source, blob_oid, aa_count)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
    )?
    .execute((
        repo_id,
        &meta.id,
        &meta.title,
        &meta.parent,
        &meta.source,
        blob_hex,
        aa_count,
    ))?;
    add_tags(tx, repo_id, &meta.id, "bundle", &meta.id, &meta.tags)?;
    add_search_row(
        tx,
        repo_id,
        "bundle",
        &meta.id,
        Some(&meta.id),
        &meta.title,
        &meta.tags,
    )?;

    let mut item = tx.prepare_cached(
        "INSERT INTO items (repo_id, bundle_id, id, position, kind, title, preview)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
    )?;
    for (position, entry) in firsts {
        let position = position as i64;
        match entry {
            Entry::Aa(a) => {
                item.execute((
                    repo_id,
                    &meta.id,
                    &a.id,
                    position,
                    "aa",
                    &a.title,
                    preview(&a.body),
                ))?;
                add_tags(tx, repo_id, &meta.id, "aa", &a.id, &a.tags)?;
                if a.title.is_some() || !a.tags.is_empty() {
                    add_search_row(
                        tx,
                        repo_id,
                        "aa",
                        &a.id,
                        Some(&meta.id),
                        a.title.as_deref().unwrap_or(""),
                        &a.tags,
                    )?;
                }
            }
            Entry::Section(s) => {
                item.execute((
                    repo_id,
                    &meta.id,
                    &s.id,
                    position,
                    "section",
                    Some(&s.title),
                    "",
                ))?;
            }
        }
    }
    Ok(())
}
