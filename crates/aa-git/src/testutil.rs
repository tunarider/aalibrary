//! 여러 시험 모듈이 함께 쓰는 도우미.

use aa_format::*;

use crate::{Oid, Signature, Store, noreply_signature};

/// 사용자 git 설정을 읽지 않게 한다. 시험마다 처음에 부른다.
pub(crate) fn init() {
    crate::remote::isolate_from_user_config().unwrap();
}

pub(crate) fn sig() -> Signature {
    noreply_signature("chamchi", 4242)
}

pub(crate) fn sample() -> Snapshot {
    let bundle = Bundle {
        meta: BundleMeta {
            format: 1,
            id: "bbbbbbbbbb".into(),
            title: "고양이".into(),
            parent: Some("ffffffffff".into()),
            tags: vec!["동물".into()],
            source: None,
            extra: Extra::new(),
        },
        entries: vec![
            Entry::Section(Section {
                id: "ssssssssss".into(),
                title: "구획".into(),
                extra: Extra::new(),
            }),
            Entry::Aa(Aa {
                id: "aaaaaaaaa1".into(),
                title: Some("첫째".into()),
                tags: vec![],
                body: "/\\_/\\\n( o.o )".into(),
                extra: Extra::new(),
            }),
            Entry::Aa(Aa {
                id: "aaaaaaaaa2".into(),
                title: None,
                tags: vec!["x".into()],
                body: "둘째".into(),
                extra: Extra::new(),
            }),
        ],
    };
    Snapshot {
        manifest: Manifest::new("시험 서고"),
        folders: vec![Folder {
            id: "ffffffffff".into(),
            name: "동물".into(),
            parent: None,
            extra: Extra::new(),
        }],
        bundles: vec![bundle],
    }
}

/// 임시 폴더의 bare 저장소를 원격으로 쓰고, `refs/heads/main`에 커밋 하나를 만든다.
pub(crate) fn remote_with_one_commit() -> (tempfile::TempDir, Store, Oid) {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::init_bare(dir.path()).unwrap();
    let c = store
        .commit_snapshot("refs/heads/main", &[], &sample(), &sig(), "1")
        .unwrap();
    (dir, store, c)
}

/// 비어 있는 로컬 bare 저장소.
pub(crate) fn local_store() -> (tempfile::TempDir, Store) {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::init_bare(dir.path()).unwrap();
    (dir, store)
}

/// 저장소 폴더의 `file://` 주소.
pub(crate) fn url(dir: &tempfile::TempDir) -> String {
    format!("file://{}", dir.path().display())
}
