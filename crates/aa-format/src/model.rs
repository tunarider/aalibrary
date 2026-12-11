//! 저장소 형식(설계 문서 5절)의 데이터 모델.

use std::collections::BTreeMap;

/// 현재 저장소 형식 버전.
pub const FORMAT: u32 = 1;

/// `meta_*`와 앱이 모르는 키를 보존하는 맵.
pub type Extra = BTreeMap<String, serde_json::Value>;

#[derive(Debug, Clone, PartialEq)]
pub struct Manifest {
    pub format: u32,
    pub title: String,
    pub description: String,
    pub language: String,
    pub extra: Extra,
}

impl Manifest {
    pub fn new(title: &str) -> Self {
        Manifest {
            format: FORMAT,
            title: title.to_string(),
            description: String::new(),
            language: "ko".to_string(),
            extra: Extra::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Folder {
    pub id: String,
    pub name: String,
    pub parent: Option<String>,
    pub extra: Extra,
}

#[derive(Debug, Clone, PartialEq)]
pub struct BundleMeta {
    pub format: u32,
    pub id: String,
    pub title: String,
    pub parent: Option<String>,
    pub tags: Vec<String>,
    pub source: Option<String>,
    pub extra: Extra,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Aa {
    pub id: String,
    pub title: Option<String>,
    pub tags: Vec<String>,
    pub body: String,
    pub extra: Extra,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Section {
    pub id: String,
    pub title: String,
    pub extra: Extra,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Entry {
    Aa(Aa),
    Section(Section),
}

impl Entry {
    pub fn id(&self) -> &str {
        match self {
            Entry::Aa(a) => &a.id,
            Entry::Section(s) => &s.id,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Bundle {
    pub meta: BundleMeta,
    pub entries: Vec<Entry>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Snapshot {
    pub manifest: Manifest,
    pub folders: Vec<Folder>,
    pub bundles: Vec<Bundle>,
}
