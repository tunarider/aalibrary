//! 색인의 읽기 쿼리. 정렬은 SQLite의 기본(바이트순) 비교를 쓴다.

use std::collections::{HashMap, HashSet};

use rusqlite::{OptionalExtension, Row};

use crate::{Index, IndexError};

/// `bundles_under`의 재귀 쿼리의 최대 깊이. 폴더 순환이 있어도 여기서 멈춘다.
const MAX_DEPTH: i64 = 64;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RepoRow {
    /// 저장소를 가리키는 이름("owner/name" 또는 "local/<id>").
    pub key: String,
    /// 매니페스트의 서고 제목.
    pub title: String,
    /// 마지막으로 맞춘 커밋(16진 문자열). 아직 끝난 동기화가 없으면 `None`.
    pub indexed_commit: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FolderRow {
    pub id: String,
    pub name: String,
    pub parent_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BundleRow {
    /// 묶음 ID.
    pub id: String,
    /// 묶음 제목.
    pub title: String,
    /// 든 폴더의 ID. 최상위면 `None`. 없는 폴더를 가리킬 수도 있다.
    pub parent_id: Option<String>,
    /// 출처.
    pub source: Option<String>,
    /// 묶음의 태그. 파일에 적힌 순서다.
    pub tags: Vec<String>,
    /// 색인할 때 읽은 묶음 파일의 git blob ID(16진 문자열).
    pub blob_oid: String,
    /// 묶음에 든 AA 수(구획 제외, 같은 ID가 겹치면 처음 것만 센다).
    pub aa_count: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ItemKind {
    Aa,
    Section,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ItemRow {
    pub id: String,
    pub position: usize,
    pub kind: ItemKind,
    pub title: Option<String>,
    pub preview: String,
    pub tags: Vec<String>,
}

fn folder_row(r: &Row) -> rusqlite::Result<FolderRow> {
    Ok(FolderRow {
        id: r.get(0)?,
        name: r.get(1)?,
        parent_id: r.get(2)?,
    })
}

impl Index {
    fn repo_id(&self, key: &str) -> Result<Option<i64>, IndexError> {
        Ok(self
            .conn
            .query_row("SELECT id FROM repos WHERE key = ?1", [key], |r| r.get(0))
            .optional()?)
    }

    /// key순.
    pub fn repos(&self) -> Result<Vec<RepoRow>, IndexError> {
        let mut stmt = self
            .conn
            .prepare("SELECT key, title, indexed_commit FROM repos ORDER BY key")?;
        let rows = stmt
            .query_map([], |r| {
                Ok(RepoRow {
                    key: r.get(0)?,
                    title: r.get(1)?,
                    indexed_commit: r.get(2)?,
                })
            })?
            .collect::<Result<_, _>>()?;
        Ok(rows)
    }

    /// `parent`가 None이면 최상위다. 최상위에는 `parent`가 없는 것과, 저장소에 없는 폴더를
    /// `parent`로 가리키는 것이 함께 나온다. 순환에 든 폴더(와 그 안의 묶음)는 최상위에서
    /// 닿지 않으므로 트리에 나오지 않는다. 폴더와 묶음 각각 이름(제목)순, 같으면 ID순.
    pub fn children(
        &self,
        key: &str,
        parent: Option<&str>,
    ) -> Result<(Vec<FolderRow>, Vec<BundleRow>), IndexError> {
        let Some(repo_id) = self.repo_id(key)? else {
            return Ok((Vec::new(), Vec::new()));
        };
        // folders와 bundles 표 모두 parent_id 열을 쓰고, ?1=repo_id, ?2=parent다.
        let cond = match parent {
            Some(_) => "parent_id IS ?2",
            None => {
                "parent_id IS ?2
                 OR parent_id NOT IN (SELECT id FROM folders WHERE repo_id = ?1)"
            }
        };
        let mut stmt = self.conn.prepare(&format!(
            "SELECT id, name, parent_id FROM folders
             WHERE repo_id = ?1 AND ({cond}) ORDER BY name, id"
        ))?;
        let folders = stmt
            .query_map((repo_id, parent), folder_row)?
            .collect::<Result<_, _>>()?;
        let bundles = self.load_bundles(repo_id, cond, parent)?;
        Ok((folders, bundles))
    }

    pub fn bundle(&self, key: &str, bundle_id: &str) -> Result<Option<BundleRow>, IndexError> {
        let Some(repo_id) = self.repo_id(key)? else {
            return Ok(None);
        };
        Ok(self
            .load_bundles(repo_id, "id = ?2", Some(bundle_id))?
            .pop())
    }

    /// position순.
    pub fn items(&self, key: &str, bundle_id: &str) -> Result<Vec<ItemRow>, IndexError> {
        let Some(repo_id) = self.repo_id(key)? else {
            return Ok(Vec::new());
        };
        // AA의 태그는 묶음 하나분을 한 번에 읽어 AA별로 묶는다.
        let mut tags: HashMap<String, Vec<String>> = HashMap::new();
        let mut stmt = self.conn.prepare(
            "SELECT target_id, tag FROM tags
             WHERE repo_id = ?1 AND bundle_id = ?2 AND target_kind = 'aa' ORDER BY rowid",
        )?;
        for row in stmt.query_map((repo_id, bundle_id), |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })? {
            let (target, tag) = row?;
            tags.entry(target).or_default().push(tag);
        }
        let mut stmt = self.conn.prepare(
            "SELECT id, position, kind, title, preview FROM items
             WHERE repo_id = ?1 AND bundle_id = ?2 ORDER BY position",
        )?;
        let rows = stmt.query_map((repo_id, bundle_id), |r| {
            let id: String = r.get(0)?;
            let kind: String = r.get(2)?;
            Ok(ItemRow {
                position: r.get::<_, i64>(1)? as usize,
                kind: if kind == "section" {
                    ItemKind::Section
                } else {
                    ItemKind::Aa
                },
                title: r.get(3)?,
                preview: r.get(4)?,
                tags: Vec::new(),
                id,
            })
        })?;
        let mut items = Vec::new();
        for row in rows {
            let mut item = row?;
            if item.kind == ItemKind::Aa {
                item.tags = tags.remove(&item.id).unwrap_or_default();
            }
            items.push(item);
        }
        Ok(items)
    }

    /// 최상위부터 그 폴더까지. 없는 폴더면 빈 목록.
    /// 그 폴더에서 위로 올라가며 모으고, 없는 폴더나 이미 본 폴더(순환)가 나오면 멈춘다.
    /// 그래서 마지막은 늘 요청한 폴더이고 같은 폴더가 두 번 나오지 않는다.
    pub fn folder_path(&self, key: &str, folder_id: &str) -> Result<Vec<FolderRow>, IndexError> {
        let Some(repo_id) = self.repo_id(key)? else {
            return Ok(Vec::new());
        };
        let mut stmt = self
            .conn
            .prepare("SELECT id, name, parent_id FROM folders WHERE repo_id = ?1 AND id = ?2")?;
        let mut path: Vec<FolderRow> = Vec::new();
        let mut seen: HashSet<String> = HashSet::new();
        let mut next = Some(folder_id.to_string());
        while let Some(id) = next.take() {
            if !seen.insert(id.clone()) {
                break;
            }
            let Some(row) = stmt.query_row((repo_id, &id), folder_row).optional()? else {
                break;
            };
            next = row.parent_id.clone();
            path.push(row);
        }
        path.reverse();
        Ok(path)
    }

    /// 그 폴더와 모든 하위 폴더에 든 묶음. 제목순, 같으면 ID순.
    pub fn bundles_under(&self, key: &str, folder_id: &str) -> Result<Vec<BundleRow>, IndexError> {
        let Some(repo_id) = self.repo_id(key)? else {
            return Ok(Vec::new());
        };
        // 폴더 집합에 대한 `IN`이라 묶음이 두 번 나오지 않는다. 순환은 깊이로 끊는다.
        let cond = format!(
            "parent_id IN (WITH RECURSIVE sub(id, depth) AS (
               SELECT id, 0 FROM folders WHERE repo_id = ?1 AND id = ?2
               UNION
               SELECT f.id, sub.depth + 1 FROM folders f JOIN sub ON f.parent_id = sub.id
               WHERE f.repo_id = ?1 AND sub.depth < {MAX_DEPTH}
             ) SELECT id FROM sub)"
        );
        self.load_bundles(repo_id, &cond, Some(folder_id))
    }

    /// `cond`(bundles 표의 열과 `?1`=repo_id, `?2`=`param`을 쓴다)에 맞는 묶음을
    /// 제목순으로 읽는다. 태그는 같은 조건으로 한 번에 읽어 묶음별로 나눈다.
    fn load_bundles(
        &self,
        repo_id: i64,
        cond: &str,
        param: Option<&str>,
    ) -> Result<Vec<BundleRow>, IndexError> {
        let mut tags: HashMap<String, Vec<String>> = HashMap::new();
        let mut stmt = self.conn.prepare(&format!(
            "SELECT bundle_id, tag FROM tags
             WHERE repo_id = ?1 AND target_kind = 'bundle'
               AND bundle_id IN (SELECT id FROM bundles WHERE repo_id = ?1 AND ({cond}))
             ORDER BY rowid"
        ))?;
        for row in stmt.query_map((repo_id, param), |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })? {
            let (id, tag) = row?;
            tags.entry(id).or_default().push(tag);
        }
        let mut stmt = self.conn.prepare(&format!(
            "SELECT id, title, parent_id, source, blob_oid, aa_count FROM bundles
             WHERE repo_id = ?1 AND ({cond}) ORDER BY title, id"
        ))?;
        let rows = stmt.query_map((repo_id, param), |r| {
            Ok(BundleRow {
                id: r.get(0)?,
                title: r.get(1)?,
                parent_id: r.get(2)?,
                source: r.get(3)?,
                tags: Vec::new(),
                blob_oid: r.get(4)?,
                aa_count: r.get::<_, i64>(5)? as usize,
            })
        })?;
        let mut out = Vec::new();
        for row in rows {
            let mut b = row?;
            b.tags = tags.remove(&b.id).unwrap_or_default();
            out.push(b);
        }
        Ok(out)
    }
}
