//! 실제 GitHub의 공개 저장소로 확인하는 시험. 네트워크를 쓰므로 평소에는 돌지 않는다.
//! 읽기만 하고 로그인하지 않는다.
//!
//! `cargo test -p aa-app --test live -- --ignored --nocapture`

use aa_app::{AppError, Library, RefreshOutcome};
use std::path::Path;

/// `repos/` 아래에 남은 것들(재귀).
fn leftovers(data: &Path) -> Vec<String> {
    fn walk(dir: &Path, out: &mut Vec<String>) {
        let Ok(rd) = std::fs::read_dir(dir) else {
            return;
        };
        for e in rd {
            let p = e.unwrap().path();
            out.push(p.display().to_string());
            if p.is_dir() {
                walk(&p, out);
            }
        }
    }
    let mut out = Vec::new();
    walk(&data.join("repos"), &mut out);
    out
}

#[test]
#[ignore = "GitHub에 접속한다"]
fn live_subscribe_browse_search_refresh_and_offline() {
    let data = tempfile::tempdir().unwrap();
    let key = "tunarider/aalib-poc-1";
    {
        let lib = Library::open(data.path(), None).unwrap();
        let entry = lib.subscribe(key).unwrap();
        println!("구독: {entry:?}");
        let repos = lib.repos().unwrap();
        println!("저장소: {repos:?}");
        assert_eq!(repos.len(), 1);
        assert_eq!(repos[0].key, key);
        assert!(!repos[0].empty);
        assert!(!repos[0].needs_app_update);

        let top = lib.children(key, None).unwrap();
        println!(
            "최상위: 폴더 {}개, 묶음 {}개",
            top.folders.len(),
            top.bundles.len()
        );
        assert!(!top.folders.is_empty() || !top.bundles.is_empty());

        // 첫 묶음을 폴더를 따라 내려가며 찾는다.
        let mut pending = vec![None::<String>];
        let mut first = None;
        while let Some(parent) = pending.pop() {
            let c = lib.children(key, parent.as_deref()).unwrap();
            if let Some(b) = c.bundles.into_iter().next() {
                first = Some(b);
                break;
            }
            pending.extend(c.folders.into_iter().map(|f| Some(f.id)));
        }
        let first = first.expect("묶음이 하나는 있어야 합니다");
        let view = lib.bundle(key, &first.id).unwrap();
        println!(
            "첫 묶음: {} (항목 {}개, AA {}개)",
            view.info.title,
            view.entries.len(),
            view.info.aa_count
        );
        assert!(!view.entries.is_empty());

        let hits = lib.search(&view.info.title, 50).unwrap();
        println!("'{}' 찾기: {}건", view.info.title, hits.len());
        assert!(hits.iter().any(|h| h.id == first.id), "{hits:?}");

        let outcome = lib.refresh(key).unwrap();
        println!("새로고침: {outcome:?}");
        assert_eq!(
            outcome,
            RefreshOutcome {
                changed: false,
                merged_conflicts: 0,
                notes: vec![],
            }
        );
    }

    // 닿지 않는 곳을 원격으로 삼아 다시 연다(네트워크가 끊긴 상태).
    let lib = Library::open_with(
        data.path(),
        None,
        Box::new(|a| format!("https://unreachable.invalid/{}/{}.git", a.owner, a.name)),
    )
    .unwrap();
    let top = lib.children(key, None).unwrap();
    assert!(!top.folders.is_empty() || !top.bundles.is_empty());
    let r = lib.refresh(key);
    println!("끊긴 상태의 새로고침: {r:?}");
    assert_eq!(r, Err(AppError::Network));
    // 지난 내용은 그대로 읽힌다.
    assert_eq!(lib.children(key, None).unwrap(), top);
}

#[test]
#[ignore = "GitHub에 접속한다"]
fn live_empty_repository() {
    let data = tempfile::tempdir().unwrap();
    let lib = Library::open(data.path(), None).unwrap();
    let entry = lib.subscribe("tunarider/aalib-poc-empty").unwrap();
    println!("구독: {entry:?}");
    let repos = lib.repos().unwrap();
    println!("저장소: {repos:?}");
    assert!(repos[0].empty);
}

#[test]
#[ignore = "GitHub에 접속한다"]
fn live_missing_repository() {
    let data = tempfile::tempdir().unwrap();
    let lib = Library::open(data.path(), None).unwrap();
    let r = lib.subscribe("tunarider/no-such-repo-aalib");
    println!("없는 저장소: {r:?}");
    assert_eq!(r, Err(AppError::NotFoundOrPrivate));
    assert!(lib.repos().unwrap().is_empty());
    assert_eq!(leftovers(data.path()), Vec::<String>::new());
}

#[test]
#[ignore = "GitHub에 접속한다"]
fn live_non_aa_repository() {
    let data = tempfile::tempdir().unwrap();
    let lib = Library::open(data.path(), None).unwrap();
    let started = std::time::Instant::now();
    let r = lib.subscribe("tunaground/OpenChamchiJS");
    println!("AA 저장소가 아닌 것: {r:?} ({:?})", started.elapsed());
    assert_eq!(r, Err(AppError::NotAaRepo));
    assert!(lib.repos().unwrap().is_empty());
    assert_eq!(leftovers(data.path()), Vec::<String>::new());
}
