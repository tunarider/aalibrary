//! 저장소 파일의 정규 파서와 직렬화.
//!
//! 읽을 때는 줄마다 `serde_json::Map`으로 읽어 예약 키를 꺼내고 나머지를 `extra`에 넣는다.
//! 쓸 때는 고정된 키 순서로 `Map`을 채워 한 줄로 직렬화한다.

use serde_json::{Map, Value};
use thiserror::Error;

use crate::id::is_valid_id;
use crate::model::*;

pub const MANIFEST_PATH: &str = "aa-repo.json";
pub const FOLDERS_PATH: &str = "folders.jsonl";

const MANIFEST_FILE: &str = MANIFEST_PATH;
const FOLDERS_FILE: &str = FOLDERS_PATH;
const BUNDLE_FILE: &str = "bundle";

#[derive(Debug, Error)]
pub enum FormatError {
    #[error("{file} {line}번째 줄을 읽을 수 없습니다: {message}")]
    Json {
        file: String,
        line: usize,
        message: String,
    },
    #[error("{file} {line}번째 줄에 필수 키 `{key}`가 없습니다")]
    Missing {
        file: String,
        line: usize,
        key: &'static str,
    },
    #[error("{file}이(가) 비어 있습니다")]
    Empty { file: String },
    #[error("{file} {line}번째 줄의 ID `{id}`는 영소문자와 숫자 10자가 아닙니다")]
    BadId {
        file: String,
        line: usize,
        id: String,
    },
    #[error("저장소 형식 {found}은(는) 이 앱보다 새로워 쓸 수 없습니다")]
    TooNew { found: u32 },
    /// 파일이 UTF-8이 아니다. 파서는 문자열만 받으므로 파일을 읽는 쪽(`aa-git`)이 낸다.
    #[error("{file}은(는) UTF-8이 아닙니다")]
    NotUtf8 { file: String },
}

/// 묶음 파일의 경로.
pub fn bundle_path(id: &str) -> String {
    format!("bundles/{id}.jsonl")
}

// ---------- 읽기 도구 ----------

/// 비어 있지 않은 줄을 (1부터 세는 물리 줄 번호, 내용)으로 돌려준다.
fn content_lines(text: &str) -> Vec<(usize, &str)> {
    text.split('\n')
        .enumerate()
        .map(|(i, l)| (i + 1, l.strip_suffix('\r').unwrap_or(l)))
        .filter(|(_, l)| !l.trim().is_empty())
        .collect()
}

fn json_err(file: &str, line: usize, message: impl Into<String>) -> FormatError {
    FormatError::Json {
        file: file.to_string(),
        line,
        message: message.into(),
    }
}

fn parse_object(file: &str, line: usize, s: &str) -> Result<Map<String, Value>, FormatError> {
    match serde_json::from_str::<Value>(s) {
        Ok(Value::Object(m)) => Ok(m),
        Ok(_) => Err(json_err(file, line, "JSON 객체가 아닙니다")),
        Err(e) => Err(json_err(file, line, e.to_string())),
    }
}

/// 한 줄의 맵과 오류에 쓸 위치를 묶는다.
struct Row<'a> {
    file: &'a str,
    line: usize,
    map: Map<String, Value>,
}

impl<'a> Row<'a> {
    fn parse(file: &'a str, line: usize, s: &str) -> Result<Self, FormatError> {
        Ok(Row {
            file,
            line,
            map: parse_object(file, line, s)?,
        })
    }

    fn missing(&self, key: &'static str) -> FormatError {
        FormatError::Missing {
            file: self.file.to_string(),
            line: self.line,
            key,
        }
    }

    fn wrong_type(&self, key: &str, want: &str) -> FormatError {
        json_err(
            self.file,
            self.line,
            format!("`{key}`은(는) {want}여야 합니다"),
        )
    }

    fn str(&mut self, key: &'static str) -> Result<String, FormatError> {
        match self.map.remove(key) {
            None => Err(self.missing(key)),
            Some(Value::String(s)) => Ok(s),
            Some(_) => Err(self.wrong_type(key, "문자열")),
        }
    }

    /// 없거나 null이면 `None`.
    fn opt_str(&mut self, key: &'static str) -> Result<Option<String>, FormatError> {
        match self.map.remove(key) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::String(s)) => Ok(Some(s)),
            Some(_) => Err(self.wrong_type(key, "문자열 또는 null")),
        }
    }

    /// 문자열 `id`를 꺼내 형식을 검사한다.
    fn id(&mut self) -> Result<String, FormatError> {
        let id = self.str("id")?;
        check_id(self.file, self.line, &id)?;
        Ok(id)
    }

    fn tags(&mut self) -> Result<Vec<String>, FormatError> {
        match self.map.remove("tags") {
            None | Some(Value::Null) => Ok(Vec::new()),
            Some(Value::Array(a)) => a
                .into_iter()
                .map(|v| match v {
                    Value::String(s) => Ok(s),
                    _ => Err(self.wrong_type("tags", "문자열 배열")),
                })
                .collect(),
            Some(_) => Err(self.wrong_type("tags", "문자열 배열")),
        }
    }

    fn format(&mut self) -> Result<u32, FormatError> {
        match self.map.remove("format") {
            None => Err(self.missing("format")),
            Some(v) => v
                .as_u64()
                .and_then(|n| u32::try_from(n).ok())
                .ok_or_else(|| self.wrong_type("format", "양의 정수")),
        }
    }

    /// 예약 키를 모두 꺼낸 뒤 남은 키가 `extra`다.
    fn extra(self) -> Extra {
        self.map.into_iter().collect()
    }
}

fn normalize_newlines(s: &str) -> String {
    s.replace("\r\n", "\n").replace('\r', "\n")
}

// ---------- 쓰기 도구 ----------

fn put_extra(map: &mut Map<String, Value>, extra: &Extra) {
    // `meta_*`를 먼저, 나머지를 그다음에. 둘 다 이름순(BTreeMap 순서).
    for (k, v) in extra.iter().filter(|(k, _)| k.starts_with("meta_")) {
        map.insert(k.clone(), v.clone());
    }
    for (k, v) in extra.iter().filter(|(k, _)| !k.starts_with("meta_")) {
        map.insert(k.clone(), v.clone());
    }
}

fn line_of(map: Map<String, Value>) -> String {
    // 객체 직렬화는 실패하지 않는다. 비ASCII 문자는 이스케이프하지 않는다.
    let mut s = serde_json::to_string(&Value::Object(map)).expect("JSON 객체 직렬화");
    s.push('\n');
    s
}

fn check_not_too_new(format: u32) -> Result<(), FormatError> {
    if format > FORMAT {
        Err(FormatError::TooNew { found: format })
    } else {
        Ok(())
    }
}

fn check_id(file: &str, line: usize, id: &str) -> Result<(), FormatError> {
    if is_valid_id(id) {
        Ok(())
    } else {
        Err(FormatError::BadId {
            file: file.to_string(),
            line,
            id: id.to_string(),
        })
    }
}

fn s(v: &str) -> Value {
    Value::String(v.to_string())
}

fn opt_s(v: &Option<String>) -> Value {
    v.as_deref().map_or(Value::Null, s)
}

// ---------- 매니페스트 ----------

pub fn parse_manifest(text: &str) -> Result<Manifest, FormatError> {
    let lines = content_lines(text);
    let Some(&(line, first)) = lines.first() else {
        return Err(FormatError::Empty {
            file: MANIFEST_FILE.to_string(),
        });
    };
    if let Some(&(extra_line, _)) = lines.get(1) {
        return Err(json_err(
            MANIFEST_FILE,
            extra_line,
            "JSON 객체가 하나여야 합니다",
        ));
    }
    let mut row = Row::parse(MANIFEST_FILE, line, first)?;
    let format = row.format()?;
    let title = row.str("title")?;
    // 손으로 고친 파일을 위해 두 값은 없어도 기본값으로 읽는다.
    let description = row.opt_str("description")?.unwrap_or_default();
    let language = row.opt_str("language")?.unwrap_or_else(|| "ko".to_string());
    Ok(Manifest {
        format,
        title,
        description,
        language,
        extra: row.extra(),
    })
}

pub fn serialize_manifest(m: &Manifest) -> Result<String, FormatError> {
    check_not_too_new(m.format)?;
    let mut map = Map::new();
    map.insert("format".into(), m.format.into());
    map.insert("title".into(), s(&m.title));
    map.insert("description".into(), s(&m.description));
    map.insert("language".into(), s(&m.language));
    put_extra(&mut map, &m.extra);
    Ok(line_of(map))
}

// ---------- 폴더 ----------

pub fn parse_folders(text: &str) -> Result<Vec<Folder>, FormatError> {
    content_lines(text)
        .into_iter()
        .map(|(line, l)| {
            let mut row = Row::parse(FOLDERS_FILE, line, l)?;
            let id = row.id()?;
            let name = row.str("name")?;
            let parent = row.opt_str("parent")?;
            Ok(Folder {
                id,
                name,
                parent,
                extra: row.extra(),
            })
        })
        .collect()
}

/// id 오름차순으로 쓴다.
pub fn serialize_folders(folders: &[Folder]) -> Result<String, FormatError> {
    for f in folders {
        check_id(FOLDERS_FILE, 0, &f.id)?;
    }
    let mut sorted: Vec<&Folder> = folders.iter().collect();
    sorted.sort_by(|a, b| a.id.cmp(&b.id));
    Ok(sorted
        .into_iter()
        .map(|f| {
            let mut map = Map::new();
            map.insert("id".into(), s(&f.id));
            map.insert("name".into(), s(&f.name));
            map.insert("parent".into(), opt_s(&f.parent));
            put_extra(&mut map, &f.extra);
            line_of(map)
        })
        .collect())
}

// ---------- 묶음 ----------

pub fn parse_bundle(text: &str) -> Result<Bundle, FormatError> {
    let lines = content_lines(text);
    let mut it = lines.into_iter();
    let Some((line, first)) = it.next() else {
        return Err(FormatError::Empty {
            file: BUNDLE_FILE.to_string(),
        });
    };

    let mut row = Row::parse(BUNDLE_FILE, line, first)?;
    let format = row.format()?;
    let id = row.id()?;
    let title = row.str("title")?;
    let parent = row.opt_str("parent")?;
    let tags = row.tags()?;
    let source = row.opt_str("source")?;
    let meta = BundleMeta {
        format,
        id,
        title,
        parent,
        tags,
        source,
        extra: row.extra(),
    };

    let mut entries = Vec::new();
    for (line, l) in it {
        entries.push(parse_entry(line, l)?);
    }
    Ok(Bundle { meta, entries })
}

fn parse_entry(line: usize, l: &str) -> Result<Entry, FormatError> {
    let mut row = Row::parse(BUNDLE_FILE, line, l)?;
    match row.map.remove("type") {
        None => {
            let id = row.id()?;
            let title = row.opt_str("title")?;
            let tags = row.tags()?;
            let body = normalize_newlines(&row.str("body")?);
            Ok(Entry::Aa(Aa {
                id,
                title,
                tags,
                body,
                extra: row.extra(),
            }))
        }
        Some(Value::String(t)) if t == "section" => {
            let id = row.id()?;
            let title = row.str("title")?;
            Ok(Entry::Section(Section {
                id,
                title,
                extra: row.extra(),
            }))
        }
        Some(Value::String(t)) => Err(json_err(
            BUNDLE_FILE,
            line,
            format!("알 수 없는 type `{t}`"),
        )),
        Some(_) => Err(row.wrong_type("type", "문자열")),
    }
}

pub fn serialize_bundle(b: &Bundle) -> Result<String, FormatError> {
    check_not_too_new(b.meta.format)?;
    let m = &b.meta;
    check_id(BUNDLE_FILE, 0, &m.id)?;
    for e in &b.entries {
        check_id(BUNDLE_FILE, 0, e.id())?;
    }
    let mut map = Map::new();
    map.insert("format".into(), m.format.into());
    map.insert("id".into(), s(&m.id));
    map.insert("title".into(), s(&m.title));
    map.insert("parent".into(), opt_s(&m.parent));
    map.insert(
        "tags".into(),
        m.tags.iter().map(|t| s(t)).collect::<Vec<_>>().into(),
    );
    if let Some(src) = &m.source {
        map.insert("source".into(), s(src));
    }
    put_extra(&mut map, &m.extra);
    let mut out = line_of(map);

    for e in &b.entries {
        let mut map = Map::new();
        match e {
            Entry::Section(sec) => {
                map.insert("type".into(), s("section"));
                map.insert("id".into(), s(&sec.id));
                map.insert("title".into(), s(&sec.title));
                put_extra(&mut map, &sec.extra);
            }
            Entry::Aa(a) => {
                map.insert("id".into(), s(&a.id));
                if let Some(t) = &a.title {
                    map.insert("title".into(), s(t));
                }
                if !a.tags.is_empty() {
                    map.insert(
                        "tags".into(),
                        a.tags.iter().map(|t| s(t)).collect::<Vec<_>>().into(),
                    );
                }
                put_extra(&mut map, &a.extra);
                map.insert("body".into(), s(&a.body));
            }
        }
        out.push_str(&line_of(map));
    }
    Ok(out)
}

impl Snapshot {
    /// 매니페스트와 모든 묶음의 형식이 이 앱이 아는 버전 이하이면 참.
    pub fn is_writable(&self) -> bool {
        self.manifest.format <= FORMAT && self.bundles.iter().all(|b| b.meta.format <= FORMAT)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const BUNDLE: &str = concat!(
        r#"{"format":1,"id":"b7kq2x0001","title":"基本","parent":"f020000001","tags":["やる夫"],"source":"https://example.com/a"}"#,
        "\n",
        r#"{"type":"section","id":"s91xa00001","title":"表情"}"#,
        "\n",
        r#"{"id":"k3f9x20001","title":"기본 정면","tags":["웃음"],"meta_width":40,"zzz":true,"body":"　　　 ＿＿＿_\n　　 ／⌒　 ⌒＼"}"#,
        "\n",
        r#"{"id":"p0q8w10001","body":"ｷﾀ━(ﾟ∀ﾟ)━!"}"#,
        "\n",
    );

    #[test]
    fn bundle_round_trips_byte_for_byte() {
        let b = parse_bundle(BUNDLE).unwrap();
        assert_eq!(b.meta.title, "基本");
        assert_eq!(b.entries.len(), 3);
        assert_eq!(serialize_bundle(&b).unwrap(), BUNDLE);
    }

    #[test]
    fn unknown_and_meta_keys_survive_in_fixed_order() {
        // 입력의 키 순서가 뒤섞여 있어도 출력은 고정 순서다
        let shuffled = r#"{"format":1,"id":"b000000001","title":"t","parent":null,"tags":[]}"#
            .to_string()
            + "\n"
            + r#"{"body":"x","zzz":true,"meta_b":2,"tags":["a"],"meta_a":1,"id":"i000000001"}"#
            + "\n";
        let out = serialize_bundle(&parse_bundle(&shuffled).unwrap()).unwrap();
        assert_eq!(
            out.lines().nth(1).unwrap(),
            r#"{"id":"i000000001","tags":["a"],"meta_a":1,"meta_b":2,"zzz":true,"body":"x"}"#
        );
    }

    #[test]
    fn crlf_is_normalized_to_lf() {
        let crlf = BUNDLE.replace('\n', "\r\n").replace(r"\n", r"\r\n");
        assert_eq!(
            serialize_bundle(&parse_bundle(&crlf).unwrap()).unwrap(),
            BUNDLE
        );
    }

    #[test]
    fn newer_format_reads_but_refuses_to_write() {
        let newer = BUNDLE.replacen(r#""format":1"#, r#""format":2"#, 1);
        let b = parse_bundle(&newer).unwrap();
        assert_eq!(b.meta.format, 2);
        assert!(matches!(
            serialize_bundle(&b),
            Err(FormatError::TooNew { found: 2 })
        ));
    }

    #[test]
    fn item_without_id_reports_line() {
        let bad = BUNDLE.replace(r#""id":"p0q8w10001","#, "");
        assert!(matches!(
            parse_bundle(&bad),
            Err(FormatError::Missing {
                line: 4,
                key: "id",
                ..
            })
        ));
    }

    #[test]
    fn folders_are_written_sorted_by_id() {
        let text = "{\"id\":\"f020000001\",\"name\":\"やる夫\",\"parent\":\"f010000001\"}\n{\"id\":\"f010000001\",\"name\":\"やる夫系\",\"parent\":null}\n";
        let out = serialize_folders(&parse_folders(text).unwrap()).unwrap();
        assert!(out.starts_with("{\"id\":\"f010000001\",\"name\":\"やる夫系\",\"parent\":null}\n"));
        assert!(out.ends_with("\n") && !out.ends_with("\n\n"));
    }

    #[test]
    fn manifest_round_trips() {
        let text =
            "{\"format\":1,\"title\":\"내 AA 모음\",\"description\":\"\",\"language\":\"ko\"}\n";
        assert_eq!(
            serialize_manifest(&parse_manifest(text).unwrap()).unwrap(),
            text
        );
    }

    #[test]
    fn empty_folders_file_is_empty_list() {
        assert!(parse_folders("").unwrap().is_empty());
        assert_eq!(serialize_folders(&[]).unwrap(), "");
    }

    #[test]
    fn lone_cr_in_body_becomes_lf_and_blank_lines_are_skipped() {
        let text = BUNDLE.replacen(r"\n", r"\r", 1).replace("}\n{", "}\n\n{");
        let b = parse_bundle(&text).unwrap();
        assert_eq!(serialize_bundle(&b).unwrap(), BUNDLE);
    }

    #[test]
    fn unknown_entry_type_is_json_error_naming_it() {
        let bad = BUNDLE.replace(r#""type":"section""#, r#""type":"folder""#);
        match parse_bundle(&bad) {
            Err(FormatError::Json {
                line: 2, message, ..
            }) => assert!(message.contains("folder")),
            other => panic!("예상과 다른 결과: {other:?}"),
        }
    }

    #[test]
    fn empty_inputs_and_too_new_manifest() {
        assert!(matches!(parse_bundle("\n"), Err(FormatError::Empty { .. })));
        assert!(matches!(parse_manifest(""), Err(FormatError::Empty { .. })));
        let mut m = Manifest::new("t");
        m.format = 9;
        assert!(matches!(
            serialize_manifest(&m),
            Err(FormatError::TooNew { found: 9 })
        ));
    }

    fn bad_id_line(r: Result<impl std::fmt::Debug, FormatError>) -> usize {
        match r {
            Err(FormatError::BadId { line, id, .. }) => {
                assert_eq!(id, "../x");
                line
            }
            other => panic!("예상과 다른 결과: {other:?}"),
        }
    }

    #[test]
    fn bad_ids_are_rejected_with_line_numbers() {
        let folders = "{\"id\":\"f010000001\",\"name\":\"a\",\"parent\":null}\n{\"id\":\"../x\",\"name\":\"b\",\"parent\":null}\n";
        assert_eq!(bad_id_line(parse_folders(folders)), 2);
        assert_eq!(
            bad_id_line(parse_bundle(&BUNDLE.replacen("b7kq2x0001", "../x", 1))),
            1
        );
        assert_eq!(
            bad_id_line(parse_bundle(&BUNDLE.replacen("k3f9x20001", "../x", 1))),
            3
        );
        assert_eq!(
            bad_id_line(parse_bundle(&BUNDLE.replacen("s91xa00001", "../x", 1))),
            2
        );
    }

    #[test]
    fn serialize_rejects_bad_ids() {
        let mut b = parse_bundle(BUNDLE).unwrap();
        b.meta.id = "../x".into();
        assert!(matches!(
            serialize_bundle(&b),
            Err(FormatError::BadId { line: 0, .. })
        ));
        let mut b = parse_bundle(BUNDLE).unwrap();
        if let Entry::Aa(a) = &mut b.entries[1] {
            a.id = "../x".into();
        }
        assert!(matches!(
            serialize_bundle(&b),
            Err(FormatError::BadId { line: 0, .. })
        ));
        let mut f = parse_folders("{\"id\":\"f010000001\",\"name\":\"a\"}\n").unwrap();
        f[0].id = "../x".into();
        assert!(matches!(
            serialize_folders(&f),
            Err(FormatError::BadId { line: 0, .. })
        ));
    }

    #[test]
    fn newer_format_snapshot_is_not_writable() {
        let snap = |manifest_format: u32, bundle_format: u32| {
            let mut manifest = Manifest::new("t");
            manifest.format = manifest_format;
            let mut bundle = parse_bundle(BUNDLE).unwrap();
            bundle.meta.format = bundle_format;
            Snapshot {
                manifest,
                folders: vec![],
                bundles: vec![bundle],
            }
        };
        assert!(snap(1, 1).is_writable());
        assert!(!snap(2, 1).is_writable());
        assert!(!snap(1, 2).is_writable());
        let newer = r#"{"format":2,"title":"t","description":"","language":"ko"}"#;
        let m = parse_manifest(newer).unwrap();
        assert!(matches!(
            serialize_manifest(&m),
            Err(FormatError::TooNew { found: 2 })
        ));
    }

    #[test]
    fn bundle_path_format() {
        assert_eq!(bundle_path("b7kq2x0001"), "bundles/b7kq2x0001.jsonl");
    }
}
