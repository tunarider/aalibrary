//! 규모 시험. `cargo test -p aa-index --release -- --ignored --nocapture`로 돌린다.
//! 묶음 1,000개 x AA 100개에 AA 1,000개짜리 묶음 하나를 더한 저장소(합계 101,000개, 절반에 제목)를 쓴다.

use std::time::{Duration, Instant};

use aa_format::*;
use aa_git::{Store, noreply_signature};
use aa_index::Index;

const REF: &str = "refs/heads/main";
const BUNDLES: usize = 1_000;
const PER_BUNDLE: usize = 100;
const BIG_BUNDLE: usize = 1_000;

// 길이가 다른 낱말을 섞어 3글자 이상과 2글자 검색이 모두 일부만 맞게 한다.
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

fn ms(d: Duration) -> u128 {
    d.as_millis()
}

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

#[test]
#[ignore]
fn scale_100k() {
    aa_git::isolate_from_user_config().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let repo_dir = dir.path().join("repo.git");
    let store = Store::init_bare(&repo_dir).unwrap();
    let sig = noreply_signature("chamchi", 4242);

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
    let big = make_bundle("big", 0, BIG_BUNDLE, &folders[0].id);
    let big_id = big.meta.id.clone();
    bundles.push(big);
    let mut snapshot = Snapshot {
        manifest: Manifest::new("규모"),
        folders,
        bundles,
    };
    let c1 = store
        .commit_snapshot(REF, &[], &snapshot, &sig, "규모")
        .unwrap();

    let mut index = Index::open(&dir.path().join("index.sqlite")).unwrap();

    let t = Instant::now();
    let stats = index.sync("local/scale", &store, c1).unwrap();
    let first_sync = t.elapsed();
    assert_eq!(stats.bundles_read, BUNDLES + 1);
    println!("scale: first_sync = {} ms", ms(first_sync));
    let size = std::fs::metadata(dir.path().join("index.sqlite"))
        .unwrap()
        .len();
    println!("scale: index_file_bytes = {size}");

    // 묶음 하나의 AA 제목을 바꿔 다시 동기화한다.
    if let Entry::Aa(a) = &mut snapshot.bundles[500].entries[0] {
        a.title = Some("바뀐 제목".to_string());
    }
    let c2 = store
        .commit_snapshot(REF, &[c1], &snapshot, &sig, "수정")
        .unwrap();
    let t = Instant::now();
    let stats = index.sync("local/scale", &store, c2).unwrap();
    let resync = t.elapsed();
    assert_eq!(stats.bundles_read, 1);
    println!("scale: resync_one_bundle = {} ms", ms(resync));

    let t = Instant::now();
    let hits = index.search("고양이", 50).unwrap();
    let long_search = t.elapsed();
    assert_eq!(hits.len(), 50);
    println!("scale: search_3plus_chars = {} ms", ms(long_search));

    let t = Instant::now();
    let hits = index.search("얼굴", 50).unwrap();
    let short_search = t.elapsed();
    assert_eq!(hits.len(), 50);
    println!("scale: search_2_chars = {} ms", ms(short_search));

    // 참고: 아무것도 맞지 않는 2글자 검색(스캔의 최악)
    let t = Instant::now();
    let hits = index.search("쀍쀍", 50).unwrap();
    println!("scale: search_2_chars_no_match = {} ms", ms(t.elapsed()));
    assert!(hits.is_empty());

    let t = Instant::now();
    let items = index.items("local/scale", &big_id).unwrap();
    let items_time = t.elapsed();
    assert_eq!(items.len(), BIG_BUNDLE);
    println!("scale: items_1000 = {} ms", ms(items_time));

    assert!(first_sync < Duration::from_secs(30), "첫 sync");
    assert!(resync < Duration::from_secs(1), "묶음 하나 sync");
    assert!(long_search < Duration::from_millis(200), "3글자 이상 검색");
    assert!(short_search < Duration::from_secs(2), "2글자 검색");
    assert!(items_time < Duration::from_millis(200), "items");
}
