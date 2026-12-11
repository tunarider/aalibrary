//! 등록된 모든 저장소에서 폴더 이름, 묶음과 AA의 제목과 태그를 찾는다.

use rusqlite::types::Value;

use crate::{Index, IndexError};

/// 이 글자 수 이상인 낱말은 FTS(trigram)로, 미만이면 LIKE로 찾는다.
const FTS_MIN_CHARS: usize = 3;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HitKind {
    Folder,
    Bundle,
    Aa,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Hit {
    pub repo_key: String,
    pub kind: HitKind,
    pub id: String,
    /// AA일 때만 있다(그 AA가 든 묶음).
    pub bundle_id: Option<String>,
    pub title: String,
    pub tags: Vec<String>,
}

/// LIKE 패턴의 `%`, `_`, `\`를 이스케이프한다(`ESCAPE '\'`와 함께 쓴다).
fn like_pattern(term: &str) -> String {
    let mut out = String::from("%");
    for c in term.chars() {
        if matches!(c, '%' | '_' | '\\') {
            out.push('\\');
        }
        out.push(c);
    }
    out.push('%');
    out
}

impl Index {
    /// 등록된 모든 저장소에서 찾는다. 공백으로 나눈 낱말이 모두 제목이나 태그에 들어 있어야 한다.
    /// 3글자 이상인 낱말은 FTS(trigram)로, 3글자 미만인 낱말은 LIKE로 찾는다. LIKE는 ASCII
    /// 글자만 대소문자를 무시하므로 짧은 낱말에서 ASCII 밖의 글자는 대소문자를 구분한다.
    /// 순서는 폴더, 묶음, AA이고 같은 종류 안에서는 제목, 저장소 key, ID순이다.
    pub fn search(&self, query: &str, limit: usize) -> Result<Vec<Hit>, IndexError> {
        let mut phrases = Vec::new();
        let mut like_terms = Vec::new();
        for term in query.split_whitespace() {
            if term.chars().count() >= FTS_MIN_CHARS {
                phrases.push(format!("\"{}\"", term.replace('"', "\"\"")));
            } else {
                like_terms.push(like_pattern(term));
            }
        }
        if phrases.is_empty() && like_terms.is_empty() {
            return Ok(Vec::new());
        }

        // 값은 모두 바인딩한다. 쿼리 문자열에는 고정 조각만 붙인다.
        let mut params: Vec<Value> = Vec::new();
        let mut conds: Vec<&str> = Vec::new();
        if !phrases.is_empty() {
            conds.push("search MATCH ?");
            params.push(Value::Text(phrases.join(" ")));
        }
        for pattern in like_terms {
            conds.push("(s.title LIKE ? ESCAPE '\\' OR s.tags LIKE ? ESCAPE '\\')");
            params.push(Value::Text(pattern.clone()));
            params.push(Value::Text(pattern));
        }
        params.push(Value::Integer(i64::try_from(limit).unwrap_or(i64::MAX)));

        let sql = format!(
            "SELECT r.key, sr.kind, sr.target_id, sr.bundle_id, s.title, s.tags
             FROM search s
             JOIN search_rows sr ON sr.rowid = s.rowid
             JOIN repos r ON r.id = sr.repo_id
             WHERE {}
             ORDER BY CASE sr.kind WHEN 'folder' THEN 0 WHEN 'bundle' THEN 1 ELSE 2 END,
                      s.title, r.key, sr.target_id
             LIMIT ?",
            conds.join(" AND ")
        );
        let mut stmt = self.conn.prepare(&sql)?;
        let rows = stmt.query_map(rusqlite::params_from_iter(params), |r| {
            let kind: String = r.get(1)?;
            let tags: String = r.get(5)?;
            Ok(Hit {
                repo_key: r.get(0)?,
                kind: match kind.as_str() {
                    "folder" => HitKind::Folder,
                    "bundle" => HitKind::Bundle,
                    _ => HitKind::Aa,
                },
                id: r.get(2)?,
                bundle_id: r.get(3)?,
                title: r.get(4)?,
                tags: if tags.is_empty() {
                    Vec::new()
                } else {
                    tags.split('\n').map(str::to_string).collect()
                },
            })
        })?;
        let mut hits = rows.collect::<Result<Vec<_>, _>>()?;
        // 묶음 행의 bundle_id는 자기 ID라 AA가 아니면 비운다.
        for h in &mut hits {
            if h.kind != HitKind::Aa {
                h.bundle_id = None;
            }
        }
        Ok(hits)
    }
}
