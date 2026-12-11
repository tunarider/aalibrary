//! 시험용 항목 빌더. 통합 시험도 쓰므로 항상 컴파일한다.

use aa_format::{Aa, Entry, Extra, Section};

pub fn aa(id: &str, body: &str) -> Entry {
    Entry::Aa(Aa {
        id: id.to_string(),
        title: None,
        tags: Vec::new(),
        body: body.to_string(),
        extra: Extra::new(),
    })
}

pub fn aa_t(id: &str, title: &str, body: &str) -> Entry {
    match aa(id, body) {
        Entry::Aa(a) => Entry::Aa(Aa {
            title: Some(title.to_string()),
            ..a
        }),
        other => other,
    }
}

pub fn sec(id: &str, title: &str) -> Entry {
    Entry::Section(Section {
        id: id.to_string(),
        title: title.to_string(),
        extra: Extra::new(),
    })
}

pub fn folder(id: &str, name: &str, parent: Option<&str>) -> aa_format::Folder {
    aa_format::Folder {
        id: id.to_string(),
        name: name.to_string(),
        parent: parent.map(str::to_string),
        extra: Extra::new(),
    }
}

pub fn meta(id: &str, title: &str, parent: Option<&str>) -> aa_format::BundleMeta {
    aa_format::BundleMeta {
        format: aa_format::FORMAT,
        id: id.to_string(),
        title: title.to_string(),
        parent: parent.map(str::to_string),
        tags: Vec::new(),
        source: None,
        extra: Extra::new(),
    }
}

pub fn bundle(id: &str, parent: Option<&str>, entries: Vec<Entry>) -> aa_format::Bundle {
    aa_format::Bundle {
        meta: meta(id, id, parent),
        entries,
    }
}

pub fn snap(
    folders: Vec<aa_format::Folder>,
    bundles: Vec<aa_format::Bundle>,
) -> aa_format::Snapshot {
    aa_format::Snapshot {
        manifest: aa_format::Manifest::new("시험"),
        folders,
        bundles,
    }
}

/// 묶음의 항목 ID를 순서대로.
pub fn ids(bundle: &aa_format::Bundle) -> Vec<String> {
    bundle.entries.iter().map(|e| e.id().to_string()).collect()
}
