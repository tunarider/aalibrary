//! 규모 시험. `cargo test -p aa-app --release --test scale -- --ignored --nocapture`로 돌린다.
//! 묶음 1,001개(1,000개 x AA 100개와 AA 1,000개짜리 하나), AA 합계 101,000개인 로컬 저장소를 쓴다.

use aa_app::{CopyDest, CopySource, Credentials, EditOp, Library, Me};
use aa_format::*;
use aa_git::Store;
use std::time::{Duration, Instant};

const MAIN: &str = "refs/heads/main";
const BUNDLES: usize = 1_000;
const PER_BUNDLE: usize = 100;
const BIG_BUNDLE: usize = 1_000;

const FIRST: [&str; 7] = [
    "웃는",
    "우는",
    "고양이",
    "やる夫",
    "기본표정",
    "화난",
    "자는",
];
const SECOND: [&str; 5] = ["얼굴", "全身", "고양이", "표정", "뒷모습"];

fn make_aa(label: &str, n: usize, i: usize) -> Entry {
    let titled = i.is_multiple_of(2);
    Entry::Aa(Aa {
        id: derived_id(&["scale", label, &n.to_string(), &i.to_string()]),
        title: titled.then(|| format!("{} {} {}", FIRST[i % 7], SECOND[(i / 7) % 5], i)),
        tags: if i.is_multiple_of(10) {
            vec![format!("태그{}", i % 13)]
        } else {
            Vec::new()
        },
        body: format!("본문 {n} {i}\n둘째 줄"),
        extra: Extra::new(),
    })
}

fn make_bundle(label: &str, n: usize, count: usize, parent: &str) -> Bundle {
    Bundle {
        meta: BundleMeta {
            format: 1,
            id: derived_id(&["scale", label, &n.to_string()]),
            title: format!("묶음 {n}"),
            parent: Some(parent.to_string()),
            tags: vec![format!("묶음태그{}", n % 17)],
            source: None,
            extra: Extra::new(),
        },
        entries: (0..count).map(|i| make_aa(label, n, i)).collect(),
    }
}

fn open(data: &std::path::Path) -> Library {
    Library::open_with(data, None, Box::new(|_| panic!("네트워크를 쓰지 않는다"))).unwrap()
}

#[test]
#[ignore]
fn edit_in_large_repo() {
    aa_git::isolate_from_user_config().unwrap();
    let data = tempfile::tempdir().unwrap();
    let lib = open(data.path());
    let key = lib.create_local("규모").unwrap().key;
    drop(lib);

    // 큰 저장소를 main에 직접 써 넣고 다시 연다.
    let id = key.strip_prefix("@local/").unwrap();
    let store = Store::open(&data.path().join(format!("repos/@local/{id}.git"))).unwrap();
    let main = store.tip(MAIN).unwrap().unwrap();
    let folders: Vec<Folder> = (0..100)
        .map(|n| Folder {
            id: derived_id(&["scale", "folder", &n.to_string()]),
            name: format!("폴더 {n}"),
            parent: None,
            extra: Extra::new(),
        })
        .collect();
    let mut bundles: Vec<Bundle> = (0..BUNDLES)
        .map(|n| make_bundle("b", n, PER_BUNDLE, &folders[n % folders.len()].id))
        .collect();
    bundles.push(make_bundle("big", 0, BIG_BUNDLE, &folders[0].id));
    let target_bundle = bundles[500].meta.id.clone();
    let target_aa = bundles[500].entries[0].id().to_string();
    let snap = Snapshot {
        manifest: Manifest::new("규모"),
        folders,
        bundles,
    };
    store
        .commit_snapshot(MAIN, &[main], &snap, &aa_app::local_signature(), "규모")
        .unwrap();
    let t = Instant::now();
    let lib = open(data.path());
    println!(
        "scale: open_and_first_sync = {} ms",
        t.elapsed().as_millis()
    );

    let t = Instant::now();
    let o = lib
        .edit(
            &key,
            EditOp::SetEntryTitle {
                bundle: target_bundle.clone(),
                id: target_aa,
                title: Some("바뀐 제목".into()),
            },
        )
        .unwrap();
    let edit = t.elapsed();
    assert!(o.changed && o.dirty);
    println!("scale: edit_set_entry_title = {} ms", edit.as_millis());

    let t = Instant::now();
    let p = lib.pending(&key).unwrap();
    let pending = t.elapsed();
    assert_eq!(p.changes.len(), 1);
    assert_eq!(p.bundles, [target_bundle]);
    println!("scale: pending = {} ms", pending.as_millis());

    let t = Instant::now();
    let o = lib.undo(&key).unwrap();
    let undo = t.elapsed();
    assert!(o.changed && !o.dirty);
    println!("scale: undo = {} ms", undo.as_millis());

    lib.redo(&key).unwrap();
    let t = Instant::now();
    assert!(lib.save_point(&key, "제목 하나 고침").unwrap());
    let save = t.elapsed();
    println!("scale: save_point = {} ms", save.as_millis());

    let one = Duration::from_secs(1);
    assert!(edit < one, "edit");
    assert!(pending < one, "pending");
    assert!(undo < one, "undo");
    assert!(save < one, "save_point");
}

#[test]
#[ignore]
fn copy_large_folder() {
    aa_git::isolate_from_user_config().unwrap();
    // 묶음 1,000개(AA 100개씩)가 든 폴더 하나를 가진 원격
    let remote = tempfile::tempdir().unwrap();
    let path = remote.path().join("tester").join("big.git");
    std::fs::create_dir_all(&path).unwrap();
    let rstore = Store::init_bare(&path).unwrap();
    rstore.set_head(MAIN).unwrap();
    let top = Folder {
        id: derived_id(&["scale", "copy", "folder"]),
        name: "큰 폴더".into(),
        parent: None,
        extra: Extra::new(),
    };
    let bundles: Vec<Bundle> = (0..BUNDLES)
        .map(|n| make_bundle("c", n, PER_BUNDLE, &top.id))
        .collect();
    let snap = Snapshot {
        manifest: Manifest::new("큰 원격"),
        folders: vec![top.clone()],
        bundles,
    };
    rstore
        .commit_snapshot(MAIN, &[], &snap, &aa_app::local_signature(), "규모")
        .unwrap();
    let root = remote.path().to_path_buf();
    let data = tempfile::tempdir().unwrap();
    let lib = Library::open_with(
        data.path(),
        None,
        Box::new(move |a| {
            format!(
                "file://{}",
                root.join(&a.owner)
                    .join(format!("{}.git", a.name))
                    .display()
            )
        }),
    )
    .unwrap();
    let from = lib.subscribe("tester/big").unwrap().key;
    let to = lib.create_local("받는 곳").unwrap().key;

    let t = Instant::now();
    let o = lib
        .copy(
            &from,
            CopySource::Folder { id: top.id },
            &to,
            CopyDest::Folder {
                parent: None,
                name: None,
            },
        )
        .unwrap();
    let copy = t.elapsed();
    assert!(o.changed && o.bundles.len() == BUNDLES);
    println!("scale: copy_large_folder = {} ms", copy.as_millis());

    let t = Instant::now();
    let u = lib.undo(&to).unwrap();
    let undo = t.elapsed();
    assert!(u.changed && !u.dirty);
    println!("scale: copy_undo = {} ms", undo.as_millis());
    let c = lib.children(&to, None).unwrap();
    assert!(c.folders.is_empty() && c.bundles.is_empty());

    assert!(copy < Duration::from_secs(10), "copy");
    assert!(undo < Duration::from_secs(1), "undo");
}

#[test]
#[ignore]
fn import_large_folder() {
    aa_git::isolate_from_user_config().unwrap();
    // MLT 파일 1,000개(AA 100개씩)가 든 폴더
    let src = tempfile::tempdir().unwrap();
    let root = src.path().join("큰 폴더");
    for n in 0..BUNDLES {
        let dir = root.join(format!("d{}", n % 20));
        std::fs::create_dir_all(&dir).unwrap();
        let blocks: Vec<String> = (0..PER_BUNDLE)
            .map(|i| format!("본문 {n} {i}\n둘째 줄"))
            .collect();
        let refs: Vec<&str> = blocks.iter().map(String::as_str).collect();
        std::fs::write(dir.join(format!("f{n}.mlt")), aa_mlt::join(&refs)).unwrap();
    }
    let data = tempfile::tempdir().unwrap();
    let lib = open(data.path());
    let key = lib.create_local("규모").unwrap().key;

    let t = Instant::now();
    let scan = lib.scan_mlt(std::slice::from_ref(&root), &|_| {}).unwrap();
    let scan_time = t.elapsed();
    assert_eq!(scan.files.len(), BUNDLES);
    println!("scale: import_scan = {} ms", scan_time.as_millis());

    let files: Vec<aa_app::ImportFile> = scan
        .files
        .iter()
        .map(|f| aa_app::ImportFile {
            path: f.path.clone(),
            folders: f.folders.clone(),
            title: f.title.clone(),
            encoding: f.encoding,
        })
        .collect();
    let t = Instant::now();
    let o = lib.import_mlt(&key, None, &files, &|_| {}).unwrap();
    let import = t.elapsed();
    assert!(o.changed && o.bundles == BUNDLES && o.aas == BUNDLES * PER_BUNDLE);
    assert_eq!(o.folders, 21);
    println!("scale: import_mlt = {} ms", import.as_millis());

    let t = Instant::now();
    let u = lib.undo(&key).unwrap();
    let undo = t.elapsed();
    assert!(u.changed && !u.dirty);
    println!("scale: import_undo = {} ms", undo.as_millis());
    let c = lib.children(&key, None).unwrap();
    assert!(c.folders.is_empty() && c.bundles.is_empty());

    assert!(scan_time < Duration::from_secs(10), "scan");
    assert!(import < Duration::from_secs(10), "import");
    assert!(undo < Duration::from_secs(1), "undo");
}

#[test]
#[ignore]
fn history_of_long_repo() {
    aa_git::isolate_from_user_config().unwrap();
    let data = tempfile::tempdir().unwrap();
    let lib = open(data.path());
    let key = lib.create_local("이력").unwrap().key;
    drop(lib);

    // 묶음 1,000개(AA 100개씩)를 한 저장 지점에 넣고, 그 뒤로 저장 지점 300개에서 묶음 하나씩 고친다.
    let id = key.strip_prefix("@local/").unwrap();
    let store = Store::open(&data.path().join(format!("repos/@local/{id}.git"))).unwrap();
    let init = store.tip(MAIN).unwrap().unwrap();
    let folders: Vec<Folder> = (0..100)
        .map(|n| Folder {
            id: derived_id(&["scale", "hfolder", &n.to_string()]),
            name: format!("폴더 {n}"),
            parent: None,
            extra: Extra::new(),
        })
        .collect();
    let mut bundles: Vec<Bundle> = (0..BUNDLES)
        .map(|n| make_bundle("h", n, PER_BUNDLE, &folders[n % folders.len()].id))
        .collect();
    let snap = Snapshot {
        manifest: Manifest::new("이력"),
        folders,
        bundles: bundles.clone(),
    };
    let sig = aa_app::local_signature();
    let big = store
        .commit_snapshot(MAIN, &[init], &snap, &sig, "큰 저장 지점")
        .unwrap();
    // 묶음 0의 첫 AA는 열 번에 한 번 고친다.
    let target = bundles[0].entries[0].id().to_string();
    let mut tip = big;
    for i in 0..300 {
        let n = i % 10;
        if let Entry::Aa(a) = &mut bundles[n].entries[0] {
            a.body = format!("고친 본문 {i}");
        }
        let text = serialize_bundle(&bundles[n]).unwrap();
        tip = store
            .commit_changes(
                tip,
                &[tip],
                &[aa_git::FileChange::Put {
                    path: bundle_path(&bundles[n].meta.id),
                    text,
                }],
                &sig,
                &format!("고침 {i}"),
            )
            .unwrap();
    }
    store.force_ref(MAIN, tip).unwrap();
    drop(store);
    let lib = open(data.path());

    let t = Instant::now();
    let page = lib.history(&key, None).unwrap();
    let history = t.elapsed();
    assert_eq!(page.points.len(), aa_app::HISTORY_PAGE);
    assert!(page.next.is_some());
    assert_eq!(page.points[0].summary.aa_modified, 1);
    println!("scale: history_first_page = {} ms", history.as_millis());

    let t = Instant::now();
    let v = lib.aa_versions(&key, &target).unwrap();
    let versions = t.elapsed();
    assert!(v.truncated);
    assert_eq!(v.versions.len(), aa_app::VERSION_SCAN / 10);
    println!("scale: aa_versions = {} ms", versions.as_millis());

    let t = Instant::now();
    let d = lib.history_point(&key, &big.to_string()).unwrap();
    let point = t.elapsed();
    assert!(
        d.changes.len() >= BUNDLES * PER_BUNDLE,
        "{}",
        d.changes.len()
    );
    assert_eq!(d.point.summary.aa_added, BUNDLES * PER_BUNDLE);
    println!(
        "scale: history_point_100k = {} ms ({} changes)",
        point.as_millis(),
        d.changes.len()
    );

    assert!(history < Duration::from_secs(1), "history");
    assert!(versions < Duration::from_secs(2), "aa_versions");
    assert!(point < Duration::from_secs(2), "history_point");
}

#[test]
#[ignore]
fn publish_scale() {
    aa_git::isolate_from_user_config().unwrap();
    // 원격(file:// bare)에 큰 저장소를 만들고 내 저장소로 받는다.
    let root = tempfile::tempdir().unwrap();
    let remote_path = root.path().join("me/big.git");
    std::fs::create_dir_all(&remote_path).unwrap();
    let remote = Store::init_bare(&remote_path).unwrap();
    remote.set_head(MAIN).unwrap();
    let folders: Vec<Folder> = (0..100)
        .map(|n| Folder {
            id: derived_id(&["scale", "folder", &n.to_string()]),
            name: format!("폴더 {n}"),
            parent: None,
            extra: Extra::new(),
        })
        .collect();
    let bundles: Vec<Bundle> = (0..BUNDLES)
        .map(|n| make_bundle("b", n, PER_BUNDLE, &folders[n % folders.len()].id))
        .collect();
    let target_bundle = bundles[500].meta.id.clone();
    let target_aa = bundles[500].entries[0].id().to_string();
    let other_aa = bundles[501].entries[0].id().to_string();
    let remote_bundles: Vec<Bundle> = bundles[..10].to_vec();
    let snap = Snapshot {
        manifest: Manifest::new("규모"),
        folders,
        bundles,
    };
    remote
        .commit_snapshot(MAIN, &[], &snap, &aa_app::local_signature(), "규모")
        .unwrap();
    let data = tempfile::tempdir().unwrap();
    let url = format!("file://{}", remote_path.display());
    let me = Some(Me {
        login: "me".into(),
        id: 7,
    });
    let lib = Library::open_with(data.path(), me, Box::new(move |_| url.clone())).unwrap();
    let key = lib.subscribe("me/big").unwrap().key;
    let creds = Credentials::new("me", 7, "t");

    let set_title = |id: &str, bundle: &str, title: &str| {
        lib.edit(
            &key,
            EditOp::SetEntryTitle {
                bundle: bundle.into(),
                id: id.into(),
                title: Some(title.into()),
            },
        )
        .unwrap()
    };
    assert!(set_title(&target_aa, &target_bundle, "바뀐 제목").changed);

    let t = Instant::now();
    let p = lib.publish_preview(&key).unwrap();
    let preview = t.elapsed();
    assert!(p.incoming.is_none());
    assert_eq!(p.outgoing.aa_modified, 1);
    println!("scale: publish_preview = {} ms", preview.as_millis());

    let t = Instant::now();
    let o = lib.publish(&key, &creds, "제목 하나 고침").unwrap();
    let publish = t.elapsed();
    assert!(o.published && !o.merged);
    println!("scale: publish = {} ms", publish.as_millis());

    // 다른 기기가 묶음 10개를 고쳐 올린 상태. 이 기기에는 초안이 있다.
    let tip = remote.tip(MAIN).unwrap().unwrap();
    let changes: Vec<aa_git::FileChange> = remote_bundles
        .into_iter()
        .map(|mut b| {
            b.meta.title = format!("{} (고침)", b.meta.title);
            aa_git::FileChange::Put {
                path: bundle_path(&b.meta.id),
                text: serialize_bundle(&b).unwrap(),
            }
        })
        .collect();
    let next = remote
        .commit_changes(
            tip,
            &[tip],
            &changes,
            &aa_app::local_signature(),
            "묶음 10개",
        )
        .unwrap();
    remote.force_ref(MAIN, next).unwrap();
    let other_bundle = derived_id(&["scale", "b", "501"]);
    assert!(set_title(&other_aa, &other_bundle, "또 바뀐 제목").changed);

    let t = Instant::now();
    let r = lib.refresh(&key).unwrap();
    let refresh = t.elapsed();
    assert!(r.changed);
    assert_eq!(r.merged_conflicts, 0);
    assert_eq!(lib.pending(&key).unwrap().summary.aa_modified, 1);
    println!("scale: refresh_with_draft = {} ms", refresh.as_millis());

    let two = Duration::from_secs(2);
    assert!(preview < two, "publish_preview");
    assert!(publish < two, "publish");
    assert!(refresh < two, "refresh");
}

/// 묶음 `range`의 묶음 제목을 바꾸는 파일 변경.
fn retitle(
    bundles: &[Bundle],
    range: std::ops::Range<usize>,
    mark: &str,
) -> Vec<aa_git::FileChange> {
    bundles[range]
        .iter()
        .map(|b| {
            let mut b = b.clone();
            b.meta.title = format!("{} ({mark})", b.meta.title);
            aa_git::FileChange::Put {
                path: bundle_path(&b.meta.id),
                text: serialize_bundle(&b).unwrap(),
            }
        })
        .collect()
}

#[test]
#[ignore]
fn switch_branch_at_100k_stays_under_two_seconds() {
    aa_git::isolate_from_user_config().unwrap();
    let data = tempfile::tempdir().unwrap();
    let lib = open(data.path());
    let key = lib.create_local("규모").unwrap().key;
    drop(lib);

    // AA 10만 개(묶음 1,000개)를 main에 쓰고, 브랜치 "주제"는 묶음 50개가 다르다.
    let id = key.strip_prefix("@local/").unwrap();
    let store = Store::open(&data.path().join(format!("repos/@local/{id}.git"))).unwrap();
    let init = store.tip(MAIN).unwrap().unwrap();
    let folders: Vec<Folder> = (0..100)
        .map(|n| Folder {
            id: derived_id(&["scale", "folder", &n.to_string()]),
            name: format!("폴더 {n}"),
            parent: None,
            extra: Extra::new(),
        })
        .collect();
    let bundles: Vec<Bundle> = (0..BUNDLES)
        .map(|n| make_bundle("b", n, PER_BUNDLE, &folders[n % folders.len()].id))
        .collect();
    let snap = Snapshot {
        manifest: Manifest::new("규모"),
        folders,
        bundles: bundles.clone(),
    };
    let sig = aa_app::local_signature();
    let main = store
        .commit_snapshot(MAIN, &[init], &snap, &sig, "규모")
        .unwrap();
    let topic = store
        .commit_changes(
            main,
            &[main],
            &retitle(&bundles, 0..50, "주제"),
            &sig,
            "주제",
        )
        .unwrap();
    store.force_ref("refs/heads/주제", topic).unwrap();
    drop(store);
    let lib = open(data.path());
    let changed = bundles[0].meta.id.clone();
    let title_of = |lib: &Library| {
        lib.children(&key, Some(&derived_id(&["scale", "folder", "0"])))
            .unwrap()
            .bundles
            .into_iter()
            .find(|b| b.id == changed)
            .unwrap()
            .title
    };
    assert_eq!(title_of(&lib), "묶음 0");

    let t = Instant::now();
    let r = lib.switch_branch(&key, "주제").unwrap();
    let to_topic = t.elapsed();
    assert_eq!(r.branch, "주제");
    assert_eq!(title_of(&lib), "묶음 0 (주제)");
    println!(
        "scale: switch_branch_main_to_topic = {} ms",
        to_topic.as_millis()
    );

    let t = Instant::now();
    let r = lib.switch_branch(&key, "main").unwrap();
    let to_main = t.elapsed();
    assert_eq!(r.branch, "main");
    assert_eq!(title_of(&lib), "묶음 0");
    println!(
        "scale: switch_branch_topic_to_main = {} ms",
        to_main.as_millis()
    );

    let two = Duration::from_secs(2);
    assert!(to_topic < two, "main → 주제");
    assert!(to_main < two, "주제 → main");
}

#[test]
#[ignore]
fn review_of_large_proposal_at_100k() {
    aa_git::isolate_from_user_config().unwrap();
    // 주인이 나인 원격(file:// bare)에 AA 10만 개, 제안 1번은 묶음 300개를 고쳤다.
    let root = tempfile::tempdir().unwrap();
    let remote_path = root.path().join("me/big.git");
    std::fs::create_dir_all(&remote_path).unwrap();
    let remote = Store::init_bare(&remote_path).unwrap();
    remote.set_head(MAIN).unwrap();
    let folders: Vec<Folder> = (0..100)
        .map(|n| Folder {
            id: derived_id(&["scale", "folder", &n.to_string()]),
            name: format!("폴더 {n}"),
            parent: None,
            extra: Extra::new(),
        })
        .collect();
    let bundles: Vec<Bundle> = (0..BUNDLES)
        .map(|n| make_bundle("b", n, PER_BUNDLE, &folders[n % folders.len()].id))
        .collect();
    let snap = Snapshot {
        manifest: Manifest::new("규모"),
        folders,
        bundles: bundles.clone(),
    };
    let sig = aa_app::local_signature();
    let main = remote
        .commit_snapshot(MAIN, &[], &snap, &sig, "규모")
        .unwrap();
    let head = remote
        .commit_changes(
            main,
            &[main],
            &retitle(&bundles, 100..400, "제안"),
            &sig,
            "제안",
        )
        .unwrap();
    remote.force_ref("refs/pull/1/head", head).unwrap();

    let data = tempfile::tempdir().unwrap();
    let url = format!("file://{}", remote_path.display());
    let me = Some(Me {
        login: "me".into(),
        id: 7,
    });
    let lib = Library::open_with(data.path(), me, Box::new(move |_| url.clone())).unwrap();
    let key = lib.subscribe("me/big").unwrap().key;
    let creds = Credentials::new("me", 7, "t");
    let head = head.to_string();

    let t = Instant::now();
    lib.fetch_incoming(&key, 1, &head, None).unwrap();
    let fetch = t.elapsed();
    println!("scale: fetch_incoming_300 = {} ms", fetch.as_millis());

    let t = Instant::now();
    let r = lib.review(&key, 1, &[]).unwrap();
    let review = t.elapsed();
    assert_eq!(r.summary.bundles_modified, 300, "{:?}", r.summary);
    assert!(r.conflicts.is_empty());
    println!("scale: review_300 = {} ms", review.as_millis());

    let t = Instant::now();
    let o = lib
        .accept(&key, 1, &head, &[], &[], &creds, "묶음 300개")
        .unwrap();
    let accept = t.elapsed();
    assert_eq!(o.conflicts, 0);
    assert_eq!(remote.tip(MAIN).unwrap().unwrap().to_string(), o.commit);
    println!("scale: accept_300 = {} ms", accept.as_millis());
}
