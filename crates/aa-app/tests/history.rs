use aa_app::{AppError, ChangeView, EditOp, EditOutcome, EntryView, Library, Located};
use aa_format::*;
use aa_git::{Oid, Store};
use std::path::Path;
use tempfile::TempDir;

const MAIN: &str = "refs/heads/main";
const DRAFT: &str = "refs/aalib/draft/main";

fn open(data: &Path) -> Library {
    Library::open_with(
        data,
        None,
        Box::new(|_| panic!("로컬 저장소는 네트워크를 쓰지 않는다")),
    )
    .unwrap()
}

fn lib_with_local() -> (TempDir, Library, String) {
    let data = tempfile::tempdir().unwrap();
    let lib = open(data.path());
    let key = lib.create_local("내 AA").unwrap().key;
    (data, lib, key)
}

fn store_of(data: &TempDir, key: &str) -> Store {
    let id = key.strip_prefix("@local/").unwrap();
    Store::open(&data.path().join(format!("repos/@local/{id}.git"))).unwrap()
}

fn main_tip(data: &TempDir, key: &str) -> String {
    store_of(data, key).tip(MAIN).unwrap().unwrap().to_string()
}

fn created(o: EditOutcome) -> String {
    assert!(o.changed);
    o.created.unwrap()
}

fn edit(lib: &Library, key: &str, op: EditOp) -> EditOutcome {
    let o = lib.edit(key, op).unwrap();
    assert!(o.changed);
    o
}

fn new_bundle(lib: &Library, key: &str, title: &str) -> String {
    created(edit(
        lib,
        key,
        EditOp::CreateBundle {
            parent: None,
            title: title.into(),
        },
    ))
}

fn add_aa(lib: &Library, key: &str, bundle: &str, title: Option<&str>, body: &str) -> String {
    created(edit(
        lib,
        key,
        EditOp::AddAa {
            bundle: bundle.into(),
            after: None,
            title: title.map(Into::into),
            body: body.into(),
        },
    ))
}

fn set_body(lib: &Library, key: &str, bundle: &str, id: &str, body: &str) {
    edit(
        lib,
        key,
        EditOp::SetBody {
            bundle: bundle.into(),
            id: id.into(),
            body: body.into(),
        },
    );
}

fn set_title(lib: &Library, key: &str, bundle: &str, id: &str, title: &str) {
    edit(
        lib,
        key,
        EditOp::SetEntryTitle {
            bundle: bundle.into(),
            id: id.into(),
            title: Some(title.into()),
        },
    );
}

fn move_to(lib: &Library, key: &str, from: &str, id: &str, to: &str) {
    edit(
        lib,
        key,
        EditOp::MoveEntries {
            from: from.into(),
            ids: vec![id.into()],
            to: to.into(),
            before: None,
        },
    );
}

fn delete(lib: &Library, key: &str, bundle: &str, id: &str) {
    edit(
        lib,
        key,
        EditOp::DeleteEntries {
            bundle: bundle.into(),
            ids: vec![id.into()],
        },
    );
}

fn save(lib: &Library, key: &str, message: &str) {
    assert!(lib.save_point(key, message).unwrap());
}

fn body_of(l: &Located) -> &str {
    match &l.entry {
        EntryView::Aa { body, .. } => body,
        other => panic!("AA가 아님: {other:?}"),
    }
}

fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs() as i64
}

/// `owner/name.git` 원격을 만들고 그것을 구독하는 서고를 연다.
fn subscribed(build: impl FnOnce(&Store)) -> (TempDir, TempDir, Library, String) {
    aa_git::isolate_from_user_config().unwrap();
    let remotes = tempfile::tempdir().unwrap();
    let remote = remotes.path().join("owner/name.git");
    std::fs::create_dir_all(&remote).unwrap();
    let rs = Store::init_bare(&remote).unwrap();
    rs.set_head(MAIN).unwrap();
    build(&rs);
    let data = tempfile::tempdir().unwrap();
    let root = remotes.path().to_path_buf();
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
    let key = lib.subscribe("owner/name").unwrap().key;
    (remotes, data, lib, key)
}

fn aa_entry(id: &str, body: &str) -> Entry {
    Entry::Aa(Aa {
        id: id.into(),
        title: None,
        tags: vec![],
        body: body.into(),
        extra: Extra::new(),
    })
}

fn remote_snapshot(title: &str, entries: Vec<Entry>) -> Snapshot {
    Snapshot {
        manifest: Manifest::new(title),
        folders: vec![],
        bundles: vec![Bundle {
            meta: BundleMeta {
                format: 1,
                id: "bbbbbbbbbb".into(),
                title: "원격 묶음".into(),
                parent: None,
                tags: vec![],
                source: None,
                extra: Extra::new(),
            },
            entries,
        }],
    }
}

// ---------- history ----------

#[test]
fn history_lists_points_newest_first() {
    let (data, lib, key) = lib_with_local();
    let before = now();
    let init = main_tip(&data, &key);
    let b = new_bundle(&lib, &key, "묶음");
    save(&lib, &key, "첫째");
    let first = main_tip(&data, &key);
    add_aa(&lib, &key, &b, None, "x");
    save(&lib, &key, "둘째");
    let second = main_tip(&data, &key);

    let page = lib.history(&key, None).unwrap();
    let ids: Vec<&str> = page.points.iter().map(|p| p.id.as_str()).collect();
    assert_eq!(ids, [second.as_str(), first.as_str(), init.as_str()]);
    let messages: Vec<&str> = page.points.iter().map(|p| p.message.as_str()).collect();
    assert_eq!(messages, ["둘째", "첫째", "init"]);
    let firsts: Vec<bool> = page.points.iter().map(|p| p.first).collect();
    assert_eq!(firsts, [false, false, true]);
    for p in &page.points {
        assert!(p.time >= before - 1 && p.time <= now() + 1, "{}", p.time);
    }
    assert_eq!(page.next, None);
    // 만든 지점은 빈 저장소와 비교해 아무것도 바뀌지 않았다(제목이 바뀐 것으로 세지 않는다).
    let s = &page.points[2].summary;
    assert!(!s.manifest_modified);
    assert_eq!((s.aa_added, s.bundles_added, s.folders_added), (0, 0, 0));

    let json = serde_json::to_value(&page).unwrap();
    assert_eq!(json["points"][0]["message"], "둘째");
    assert_eq!(json["points"][2]["first"], true);
    assert_eq!(json["points"][0]["summary"]["aaAdded"], 1);
    assert!(json["next"].is_null());
}

#[test]
fn history_summary_per_point() {
    let (_d, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "묶음");
    let x = add_aa(&lib, &key, &b, None, "x");
    add_aa(&lib, &key, &b, None, "y");
    save(&lib, &key, "첫째");
    set_body(&lib, &key, &b, &x, "x2");
    save(&lib, &key, "둘째");

    let page = lib.history(&key, None).unwrap();
    let s2 = &page.points[0].summary;
    assert_eq!((s2.aa_added, s2.aa_modified, s2.bundles_added), (0, 1, 0));
    let s1 = &page.points[1].summary;
    assert_eq!((s1.aa_added, s1.aa_modified, s1.bundles_added), (2, 0, 1));
    assert!(!s1.manifest_modified && !s2.manifest_modified);
}

#[test]
fn history_ignores_draft() {
    let (data, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "묶음");
    save(&lib, &key, "첫째");
    add_aa(&lib, &key, &b, None, "저장하지 않은 것");
    assert!(store_of(&data, &key).tip(DRAFT).unwrap().is_some());

    let page = lib.history(&key, None).unwrap();
    let messages: Vec<&str> = page.points.iter().map(|p| p.message.as_str()).collect();
    assert_eq!(messages, ["첫째", "init"]);
    assert_eq!(page.points[0].id, main_tip(&data, &key));
}

#[test]
fn history_pages() {
    let (_d, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "묶음");
    for i in 0..35 {
        add_aa(&lib, &key, &b, None, &format!("본문 {i}"));
        save(&lib, &key, &format!("지점 {i}"));
    }
    // 저장 지점 35개와 만든 지점 하나
    let first = lib.history(&key, None).unwrap();
    assert_eq!(first.points.len(), aa_app::HISTORY_PAGE);
    assert_eq!(first.points[0].message, "지점 34");
    assert_eq!(first.points[29].message, "지점 5");
    let next = first.next.clone().unwrap();

    let rest = lib.history(&key, Some(&next)).unwrap();
    assert_eq!(rest.points[0].id, next);
    let messages: Vec<&str> = rest.points.iter().map(|p| p.message.as_str()).collect();
    assert_eq!(
        messages,
        ["지점 4", "지점 3", "지점 2", "지점 1", "지점 0", "init"]
    );
    assert_eq!(rest.next, None);
    assert!(rest.points.last().unwrap().first);
}

#[test]
fn history_unknown_from() {
    let (data, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "묶음");
    save(&lib, &key, "첫째");
    add_aa(&lib, &key, &b, None, "초안");
    let draft = store_of(&data, &key)
        .tip(DRAFT)
        .unwrap()
        .unwrap()
        .to_string();
    for bad in [
        "xyz".to_string(),
        "".to_string(),
        "0".repeat(40),
        // 초안은 이력 위에 없다
        draft,
    ] {
        assert_eq!(
            lib.history(&key, Some(&bad)).unwrap_err(),
            AppError::UnknownPoint {
                key: key.clone(),
                point: bad.clone()
            },
            "{bad}"
        );
    }
    let json = serde_json::to_value(lib.history(&key, Some("xyz")).unwrap_err()).unwrap();
    assert_eq!(
        json,
        serde_json::json!({"code":"unknown_point","key":key,"point":"xyz"})
    );
}

#[test]
fn history_of_subscription() {
    let mut tips = Vec::new();
    let (_r, _d, lib, key) = subscribed(|rs| {
        let sig = aa_app::local_signature();
        let c1 = rs
            .commit_snapshot(
                MAIN,
                &[],
                &remote_snapshot("원격", vec![aa_entry("aaaaaaaaa1", "a")]),
                &sig,
                "하나",
            )
            .unwrap();
        // 둘째 부모 쪽의 커밋은 이력에 나오지 않는다
        let side = rs
            .commit_snapshot(
                "refs/heads/side",
                &[c1],
                &remote_snapshot("원격", vec![aa_entry("aaaaaaaaa1", "옆")]),
                &sig,
                "옆",
            )
            .unwrap();
        let c2 = rs
            .commit_snapshot(
                MAIN,
                &[c1, side],
                &remote_snapshot(
                    "원격",
                    vec![aa_entry("aaaaaaaaa1", "a"), aa_entry("aaaaaaaaa2", "b")],
                ),
                &sig,
                "둘",
            )
            .unwrap();
        tips = vec![c2.to_string(), c1.to_string()];
    });
    let page = lib.history(&key, None).unwrap();
    let ids: Vec<String> = page.points.iter().map(|p| p.id.clone()).collect();
    assert_eq!(ids, tips);
    let messages: Vec<&str> = page.points.iter().map(|p| p.message.as_str()).collect();
    assert_eq!(messages, ["둘", "하나"]);
    assert_eq!(page.points[0].summary.aa_added, 1);
    assert!(page.points[1].first);
    assert_eq!(page.points[1].summary.aa_added, 1);
    assert_eq!(page.points[1].summary.bundles_added, 1);
}

#[test]
fn history_unknown_repo() {
    let (_d, lib, _key) = lib_with_local();
    let unknown = AppError::UnknownRepo {
        key: "nobody/none".into(),
    };
    assert_eq!(lib.history("nobody/none", None).unwrap_err(), unknown);
    assert_eq!(lib.history_point("nobody/none", "x").unwrap_err(), unknown);
    assert_eq!(
        lib.history_item("nobody/none", "x", "y").unwrap_err(),
        unknown
    );
    assert_eq!(lib.aa_versions("nobody/none", "y").unwrap_err(), unknown);
}

// ---------- history_point ----------

#[test]
fn point_changes_match_pending() {
    let (data, lib, key) = lib_with_local();
    let b1 = new_bundle(&lib, &key, "하나");
    let b2 = new_bundle(&lib, &key, "둘");
    let x = add_aa(&lib, &key, &b1, Some("엑스"), "x");
    let y = add_aa(&lib, &key, &b1, None, "y");
    let z = add_aa(&lib, &key, &b1, None, "z");
    let w = add_aa(&lib, &key, &b2, None, "w");
    save(&lib, &key, "기준");
    let base = main_tip(&data, &key);

    set_title(&lib, &key, &b1, &x, "새 제목");
    set_body(&lib, &key, &b2, &w, "w2");
    delete(&lib, &key, &b1, &y);
    move_to(&lib, &key, &b1, &z, &b2);
    add_aa(&lib, &key, &b2, None, "새것");
    edit(
        &lib,
        &key,
        EditOp::CreateFolder {
            parent: None,
            name: "새 폴더".into(),
        },
    );
    edit(
        &lib,
        &key,
        EditOp::SetRepoTitle {
            title: "바뀐 서고".into(),
        },
    );
    new_bundle(&lib, &key, "셋");
    let pending = lib.pending(&key).unwrap();
    assert!(pending.changes.len() >= 8, "{:?}", pending.changes);
    save(&lib, &key, "여러 가지");

    let tip = main_tip(&data, &key);
    let d = lib.history_point(&key, &tip).unwrap();
    assert_eq!(d.changes, pending.changes);
    assert_eq!(d.point.summary, pending.summary);
    assert_eq!(d.point.id, tip);
    assert_eq!(d.point.message, "여러 가지");
    assert!(!d.point.first);
    assert_eq!(d.parent, Some(base));
    assert!(d.changes.contains(&ChangeView::RepoModified));

    let json = serde_json::to_value(&d).unwrap();
    assert!(json["changes"].is_array());
    assert_eq!(json["point"]["id"], tip);
}

#[test]
fn point_of_first_commit_has_no_parent() {
    let (data, lib, key) = lib_with_local();
    let init = main_tip(&data, &key);
    let d = lib.history_point(&key, &init).unwrap();
    assert_eq!(d.parent, None);
    assert!(d.point.first);
    assert!(d.changes.is_empty(), "{:?}", d.changes);

    // 내용이 든 첫 커밋은 빈 저장소에 모두 더한 것이다. 서고 제목은 바뀐 것으로 치지 않는다.
    let mut first = None;
    let (_r, _d2, sub, skey) = subscribed(|rs| {
        first = Some(
            rs.commit_snapshot(
                MAIN,
                &[],
                &remote_snapshot("원격", vec![aa_entry("aaaaaaaaa1", "a")]),
                &aa_app::local_signature(),
                "처음",
            )
            .unwrap(),
        );
    });
    let d = sub
        .history_point(&skey, &first.unwrap().to_string())
        .unwrap();
    assert_eq!(d.parent, None);
    assert!(d.point.first);
    assert_eq!(
        d.changes,
        vec![
            ChangeView::BundleAdded {
                id: "bbbbbbbbbb".into(),
                title: "원격 묶음".into()
            },
            ChangeView::ItemAdded {
                bundle_id: "bbbbbbbbbb".into(),
                id: "aaaaaaaaa1".into(),
                label: "a".into(),
                section: false
            },
        ]
    );
    // 이력 위에 없는 지점
    assert_eq!(
        sub.history_point(&skey, "zz").unwrap_err(),
        AppError::UnknownPoint {
            key: skey.clone(),
            point: "zz".into()
        }
    );
}

// ---------- history_item ----------

#[test]
fn item_modified_before_after() {
    let (data, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "묶음");
    let x = add_aa(&lib, &key, &b, Some("엑스"), "a");
    save(&lib, &key, "만듦");
    set_body(&lib, &key, &b, &x, "b");
    save(&lib, &key, "고침");
    let tip = main_tip(&data, &key);

    let at = lib.history_item(&key, &tip, &x).unwrap();
    let (before, after) = (at.before.unwrap(), at.after.unwrap());
    assert_eq!(before.bundle_id, b);
    assert_eq!(before.bundle_title, "묶음");
    assert_eq!(body_of(&before), "a");
    assert_eq!(after.bundle_id, b);
    assert_eq!(
        after.entry,
        EntryView::Aa {
            id: x.clone(),
            title: Some("엑스".into()),
            tags: vec![],
            body: "b".into()
        }
    );
    let json = serde_json::to_value(lib.history_item(&key, &tip, &x).unwrap()).unwrap();
    assert_eq!(json["after"]["bundleId"], b);
    assert_eq!(json["after"]["bundleTitle"], "묶음");
    assert_eq!(json["after"]["entry"]["body"], "b");
}

#[test]
fn item_added_has_no_before() {
    let (data, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "묶음");
    save(&lib, &key, "묶음 만듦");
    let x = add_aa(&lib, &key, &b, None, "새것");
    let s = created(edit(
        &lib,
        &key,
        EditOp::AddSection {
            bundle: b.clone(),
            after: None,
            title: "구획".into(),
        },
    ));
    save(&lib, &key, "더함");
    let tip = main_tip(&data, &key);

    let at = lib.history_item(&key, &tip, &x).unwrap();
    assert!(at.before.is_none());
    assert_eq!(body_of(&at.after.unwrap()), "새것");
    // 구획도 같은 모양으로 낸다
    let at = lib.history_item(&key, &tip, &s).unwrap();
    assert!(at.before.is_none());
    assert_eq!(
        at.after.unwrap().entry,
        EntryView::Section {
            id: s,
            title: "구획".into()
        }
    );
}

#[test]
fn item_removed_has_no_after() {
    let (data, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "묶음");
    let x = add_aa(&lib, &key, &b, None, "지울 것");
    save(&lib, &key, "만듦");
    delete(&lib, &key, &b, &x);
    save(&lib, &key, "지움");
    let tip = main_tip(&data, &key);

    let at = lib.history_item(&key, &tip, &x).unwrap();
    assert!(at.after.is_none());
    assert_eq!(body_of(&at.before.unwrap()), "지울 것");
}

#[test]
fn item_moved_between_bundles() {
    let (data, lib, key) = lib_with_local();
    let b1 = new_bundle(&lib, &key, "하나");
    let b2 = new_bundle(&lib, &key, "둘");
    let x = add_aa(&lib, &key, &b1, None, "옮길 것");
    save(&lib, &key, "만듦");
    move_to(&lib, &key, &b1, &x, &b2);
    save(&lib, &key, "옮김");
    let tip = main_tip(&data, &key);

    let at = lib.history_item(&key, &tip, &x).unwrap();
    let (before, after) = (at.before.unwrap(), at.after.unwrap());
    assert_eq!(before.bundle_id, b1);
    assert_eq!(before.bundle_title, "하나");
    assert_eq!(after.bundle_id, b2);
    assert_eq!(after.bundle_title, "둘");
    assert_ne!(before.bundle_id, after.bundle_id);
    assert_eq!(before.entry, after.entry);
}

#[test]
fn item_unknown_in_point() {
    let (data, lib, key) = lib_with_local();
    let b1 = new_bundle(&lib, &key, "하나");
    let b2 = new_bundle(&lib, &key, "둘");
    let x = add_aa(&lib, &key, &b1, None, "x");
    let z = add_aa(&lib, &key, &b2, None, "그대로");
    save(&lib, &key, "만듦");
    set_body(&lib, &key, &b1, &x, "x2");
    save(&lib, &key, "고침");
    let tip = main_tip(&data, &key);

    // 바뀌지 않은 묶음의 항목과 없는 항목
    for id in [z.as_str(), "zzzzzzzzzz"] {
        assert!(
            matches!(
                lib.history_item(&key, &tip, id).unwrap_err(),
                AppError::UnknownEntry { key: k, entry, .. } if k == key && entry == id
            ),
            "{id}"
        );
    }
    assert_eq!(
        lib.history_item(&key, "nope", &x).unwrap_err(),
        AppError::UnknownPoint {
            key: key.clone(),
            point: "nope".into()
        }
    );
}

// ---------- aa_versions ----------

#[test]
fn versions_lists_only_content_changes() {
    let (_d, lib, key) = lib_with_local();
    let b1 = new_bundle(&lib, &key, "하나");
    let b2 = new_bundle(&lib, &key, "둘");
    let y = add_aa(&lib, &key, &b1, None, "y");
    save(&lib, &key, "기준");
    let x = add_aa(&lib, &key, &b1, None, "x");
    save(&lib, &key, "만듦");
    set_body(&lib, &key, &b1, &x, "x2");
    save(&lib, &key, "본문 고침");
    set_body(&lib, &key, &b1, &y, "y2");
    save(&lib, &key, "다른 AA 고침");
    move_to(&lib, &key, &b1, &x, &b2);
    save(&lib, &key, "묶음 옮김");
    set_title(&lib, &key, &b2, &x, "제목");
    save(&lib, &key, "제목 고침");

    let v = lib.aa_versions(&key, &x).unwrap();
    assert!(!v.truncated);
    let messages: Vec<&str> = v
        .versions
        .iter()
        .map(|v| v.point.message.as_str())
        .collect();
    assert_eq!(messages, ["제목 고침", "본문 고침", "만듦"]);
    let at: Vec<(String, String)> = v
        .versions
        .iter()
        .map(|v| {
            let l = v.at.as_ref().unwrap();
            (l.bundle_id.clone(), body_of(l).to_string())
        })
        .collect();
    assert_eq!(
        at,
        [
            (b2.clone(), "x2".to_string()),
            (b1.clone(), "x2".to_string()),
            (b1.clone(), "x".to_string())
        ]
    );
    // 점마다 요약이 붙는다
    assert_eq!(v.versions[2].point.summary.aa_added, 1);
}

#[test]
fn versions_shows_deletion() {
    let (_d, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "묶음");
    let x = add_aa(&lib, &key, &b, None, "x");
    save(&lib, &key, "만듦");
    delete(&lib, &key, &b, &x);
    save(&lib, &key, "지움");

    let v = lib.aa_versions(&key, &x).unwrap();
    let messages: Vec<&str> = v
        .versions
        .iter()
        .map(|v| v.point.message.as_str())
        .collect();
    assert_eq!(messages, ["지움", "만듦"]);
    assert!(v.versions[0].at.is_none());
    assert!(v.versions[1].at.is_some());
    let json = serde_json::to_value(&v).unwrap();
    assert!(json["versions"][0]["at"].is_null());
    assert_eq!(json["truncated"], false);
}

#[test]
fn versions_follow_across_bundles() {
    let (_d, lib, key) = lib_with_local();
    let b1 = new_bundle(&lib, &key, "하나");
    let b2 = new_bundle(&lib, &key, "둘");
    let x = add_aa(&lib, &key, &b1, None, "x");
    save(&lib, &key, "만듦");
    move_to(&lib, &key, &b1, &x, &b2);
    save(&lib, &key, "옮김");
    set_body(&lib, &key, &b2, &x, "x2");
    save(&lib, &key, "고침");

    let v = lib.aa_versions(&key, &x).unwrap();
    let got: Vec<(&str, &str)> = v
        .versions
        .iter()
        .map(|v| {
            (
                v.point.message.as_str(),
                v.at.as_ref().unwrap().bundle_id.as_str(),
            )
        })
        .collect();
    assert_eq!(got, [("고침", b2.as_str()), ("만듦", b1.as_str())]);
}

#[test]
fn versions_unknown_id_is_empty() {
    let (_d, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "묶음");
    add_aa(&lib, &key, &b, None, "x");
    save(&lib, &key, "만듦");
    let v = lib.aa_versions(&key, "zzzzzzzzzz").unwrap();
    assert!(v.versions.is_empty());
    assert!(!v.truncated);
}

#[test]
fn history_over_commit_without_manifest() {
    // 원격의 첫 커밋은 AA 저장소가 되기 전의 것(README만 있다)이다.
    let (_r, _d, lib, key) = subscribed(|rs| {
        let c0 = rs
            .commit_raw_files(
                MAIN,
                &[],
                &[("README.md", b"hi\n")],
                &aa_app::local_signature(),
                "readme\n",
            )
            .unwrap();
        rs.commit_snapshot(
            MAIN,
            &[c0],
            &remote_snapshot("원격", vec![aa_entry("aaaaaaaaa1", "a")]),
            &aa_app::local_signature(),
            "AA 시작",
        )
        .unwrap();
    });
    let page = lib.history(&key, None).unwrap();
    let messages: Vec<&str> = page.points.iter().map(|p| p.message.as_str()).collect();
    assert_eq!(messages, ["AA 시작", "readme"]);
    assert!(!page.points[0].summary.manifest_modified);
    assert_eq!(page.points[0].summary.aa_added, 1);
    assert!(page.points[1].first);
    let d = lib.history_point(&key, &page.points[1].id).unwrap();
    assert!(d.changes.is_empty());
}

// ---------- 읽을 수 없는 저장 지점 ----------

/// main 끝에 `bundle` 묶음 파일을 `text`로 바꾼 커밋을 얹는다. 서고를 거치지 않으므로 내용을 검사하지 않는다.
fn raw_point(store: &Store, bundle: &str, text: &str, message: &str) -> String {
    let tip = store.tip(MAIN).unwrap().unwrap();
    let c = store
        .commit_changes(
            tip,
            &[tip],
            &[aa_git::FileChange::Put {
                path: bundle_path(bundle),
                text: text.into(),
            }],
            &aa_app::local_signature(),
            message,
        )
        .unwrap();
    store.force_ref(MAIN, c).unwrap();
    c.to_string()
}

/// main 끝에서 읽은 묶음의 첫 항목(AA)의 본문을 바꾼 직렬화.
fn with_first_body(store: &Store, from: &str, bundle: &str, body: &str) -> String {
    let commit = Oid::from_str(from).unwrap();
    let blob = store
        .bundle_blobs(commit)
        .unwrap()
        .into_iter()
        .find(|(n, _)| n == bundle)
        .unwrap()
        .1;
    let mut b = store.read_bundle_blob(blob).unwrap();
    if let Entry::Aa(a) = &mut b.entries[0] {
        a.body = body.into();
    }
    serialize_bundle(&b).unwrap()
}

/// 만듦(b1에 x, b2에 y) → 깨짐(b1을 깨진 파일로) → 고침(b1을 고친 내용으로) → 다른 것(b2만 고침).
/// 돌려주는 것: (서고, 키, x, y, [다른 것, 고침, 깨짐, 만듦]의 ID).
fn lib_with_damaged_point() -> (TempDir, Library, String, String, String, Vec<String>) {
    let (data, lib, key) = lib_with_local();
    let b1 = new_bundle(&lib, &key, "하나");
    let b2 = new_bundle(&lib, &key, "둘");
    let x = add_aa(&lib, &key, &b1, None, "x");
    let y = add_aa(&lib, &key, &b2, None, "y");
    save(&lib, &key, "만듦");
    let made = main_tip(&data, &key);
    let store = store_of(&data, &key);
    let fixed_text = with_first_body(&store, &made, &b1, "x2");
    let other_text = with_first_body(&store, &made, &b2, "y2");
    let broken = raw_point(&store, &b1, "{깨진 줄\n", "깨짐");
    let fixed = raw_point(&store, &b1, &fixed_text, "고침");
    let other = raw_point(&store, &b2, &other_text, "다른 것");
    (data, lib, key, x, y, vec![other, fixed, broken, made])
}

#[test]
fn history_degrades_unreadable_point() {
    let (_d, lib, key, _x, _y, ids) = lib_with_damaged_point();
    let page = lib.history(&key, None).unwrap();
    let got: Vec<(&str, &str, bool)> = page
        .points
        .iter()
        .map(|p| (p.id.as_str(), p.message.as_str(), p.unreadable))
        .collect();
    assert_eq!(
        got,
        [
            // b2만 바꿨으므로 깨진 b1을 읽지 않는다
            (ids[0].as_str(), "다른 것", false),
            // 부모 쪽의 b1이 깨졌다
            (ids[1].as_str(), "고침", true),
            // 자신의 b1이 깨졌다
            (ids[2].as_str(), "깨짐", true),
            (ids[3].as_str(), "만듦", false),
            (got[4].0, "init", false),
        ]
    );
    assert_eq!(page.points[0].summary.aa_modified, 1);
    let s = &page.points[2].summary;
    assert!(!s.manifest_modified);
    assert_eq!((s.aa_added, s.aa_modified, s.bundles_modified), (0, 0, 0));
    assert!(!page.points[2].first);
    assert!(page.points[4].first);
    assert_eq!(page.next, None);
    let json = serde_json::to_value(&page).unwrap();
    assert_eq!(json["points"][1]["unreadable"], true);
    assert_eq!(json["points"][0]["unreadable"], false);

    // 깨진 지점에서 이어 읽어도 된다
    let rest = lib.history(&key, Some(&ids[2])).unwrap();
    assert_eq!(rest.points.len(), 3);
    assert!(rest.points[0].unreadable);
}

#[test]
fn versions_skip_unreadable_point() {
    let (_d, lib, key, x, y, _ids) = lib_with_damaged_point();
    let v = lib.aa_versions(&key, &x).unwrap();
    assert_eq!(v.unreadable, 2);
    let messages: Vec<&str> = v
        .versions
        .iter()
        .map(|v| v.point.message.as_str())
        .collect();
    assert_eq!(messages, ["만듦"]);
    let v = lib.aa_versions(&key, &y).unwrap();
    assert_eq!(v.unreadable, 2);
    let messages: Vec<&str> = v
        .versions
        .iter()
        .map(|v| v.point.message.as_str())
        .collect();
    assert_eq!(messages, ["다른 것", "만듦"]);
    assert!(v.versions.iter().all(|v| !v.point.unreadable));
    assert_eq!(serde_json::to_value(&v).unwrap()["unreadable"], 2);
}

#[test]
fn history_point_of_unreadable_is_error() {
    let (_d, lib, key, x, _y, ids) = lib_with_damaged_point();
    for id in [&ids[1], &ids[2]] {
        assert!(
            matches!(
                lib.history_point(&key, id).unwrap_err(),
                AppError::Damaged { .. }
            ),
            "{id}"
        );
        assert!(matches!(
            lib.history_item(&key, id, &x).unwrap_err(),
            AppError::Damaged { .. }
        ));
    }
    assert!(lib.history_point(&key, &ids[0]).is_ok());
}

// ---------- 경계 ----------

#[test]
fn history_exactly_one_page() {
    let (_d, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "묶음");
    // 만든 지점과 저장 지점 29개
    for i in 0..aa_app::HISTORY_PAGE - 1 {
        add_aa(&lib, &key, &b, None, &format!("본문 {i}"));
        save(&lib, &key, &format!("지점 {i}"));
    }
    let page = lib.history(&key, None).unwrap();
    assert_eq!(page.points.len(), aa_app::HISTORY_PAGE);
    assert_eq!(page.next, None);
    assert!(page.points.last().unwrap().first);
}

#[test]
fn history_from_oldest() {
    let (data, lib, key) = lib_with_local();
    let init = main_tip(&data, &key);
    new_bundle(&lib, &key, "묶음");
    save(&lib, &key, "첫째");
    let page = lib.history(&key, Some(&init)).unwrap();
    assert_eq!(page.points.len(), 1);
    assert_eq!(page.points[0].id, init);
    assert!(page.points[0].first);
    assert_eq!(page.next, None);
}

#[test]
fn history_from_second_parent_is_unknown() {
    let mut side_id = String::new();
    let (_r, _d, lib, key) = subscribed(|rs| {
        let sig = aa_app::local_signature();
        let c1 = rs
            .commit_snapshot(
                MAIN,
                &[],
                &remote_snapshot("원격", vec![aa_entry("aaaaaaaaa1", "a")]),
                &sig,
                "하나",
            )
            .unwrap();
        let side = rs
            .commit_snapshot(
                "refs/heads/side",
                &[c1],
                &remote_snapshot("원격", vec![aa_entry("aaaaaaaaa1", "옆")]),
                &sig,
                "옆",
            )
            .unwrap();
        rs.commit_snapshot(
            MAIN,
            &[c1, side],
            &remote_snapshot("원격", vec![aa_entry("aaaaaaaaa1", "a")]),
            &sig,
            "합침",
        )
        .unwrap();
        side_id = side.to_string();
    });
    assert_eq!(
        lib.history(&key, Some(&side_id)).unwrap_err(),
        AppError::UnknownPoint {
            key: key.clone(),
            point: side_id.clone()
        }
    );
    assert_eq!(
        lib.history_point(&key, &side_id).unwrap_err(),
        AppError::UnknownPoint {
            key: key.clone(),
            point: side_id
        }
    );
}

#[test]
fn history_from_draft_is_unknown() {
    let (data, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "묶음");
    save(&lib, &key, "첫째");
    add_aa(&lib, &key, &b, None, "초안");
    let draft = store_of(&data, &key)
        .tip(DRAFT)
        .unwrap()
        .unwrap()
        .to_string();
    let unknown = AppError::UnknownPoint {
        key: key.clone(),
        point: draft.clone(),
    };
    assert_eq!(lib.history(&key, Some(&draft)).unwrap_err(), unknown);
    assert_eq!(lib.history_point(&key, &draft).unwrap_err(), unknown);
    assert_eq!(
        lib.history_item(&key, &draft, "zzzzzzzzzz").unwrap_err(),
        unknown
    );
}

#[test]
fn versions_truncated_boundary() {
    let (data, lib, key) = lib_with_local();
    let store = store_of(&data, &key);
    // 만든 지점 하나에 내용이 같은 커밋을 얹어 지점 수를 맞춘다.
    let push = |n: usize| {
        for i in 0..n {
            let tip = store.tip(MAIN).unwrap().unwrap();
            let c = store
                .commit_changes(
                    tip,
                    &[tip],
                    &[],
                    &aa_app::local_signature(),
                    &format!("{i}"),
                )
                .unwrap();
            store.force_ref(MAIN, c).unwrap();
        }
    };
    push(aa_app::VERSION_SCAN - 1);
    let v = lib.aa_versions(&key, "zzzzzzzzzz").unwrap();
    assert!(!v.truncated);
    assert!(v.versions.is_empty());
    push(1);
    let v = lib.aa_versions(&key, "zzzzzzzzzz").unwrap();
    assert!(v.truncated);
    assert_eq!(v.unreadable, 0);
}

#[test]
fn versions_of_section_id_is_empty() {
    let (_d, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "묶음");
    let s = created(edit(
        &lib,
        &key,
        EditOp::AddSection {
            bundle: b.clone(),
            after: None,
            title: "구획".into(),
        },
    ));
    save(&lib, &key, "구획 더함");
    let v = lib.aa_versions(&key, &s).unwrap();
    assert!(v.versions.is_empty());
    assert!(!v.truncated);
}

#[test]
fn versions_current_follows_saved_move() {
    let (_d, lib, key) = lib_with_local();
    let b1 = new_bundle(&lib, &key, "하나");
    let b2 = new_bundle(&lib, &key, "둘");
    let x = add_aa(&lib, &key, &b1, None, "x");
    save(&lib, &key, "만듦");
    set_body(&lib, &key, &b1, &x, "x2");
    save(&lib, &key, "고침");
    let before = lib.aa_versions(&key, &x).unwrap();
    assert_eq!(before.current.as_ref().unwrap().bundle_id, b1);
    move_to(&lib, &key, &b1, &x, &b2);
    save(&lib, &key, "옮김");

    let v = lib.aa_versions(&key, &x).unwrap();
    // 내용이 같은 옮김은 목록에 들지 않지만 지금 자리는 새 묶음이다
    assert_eq!(v.versions.len(), before.versions.len());
    let current = v.current.unwrap();
    assert_eq!(current.bundle_id, b2);
    assert_eq!(current.bundle_title, "둘");
    assert_eq!(body_of(&current), "x2");
}

#[test]
fn versions_current_follows_draft_move_and_edit() {
    let (_d, lib, key) = lib_with_local();
    let b1 = new_bundle(&lib, &key, "하나");
    let b2 = new_bundle(&lib, &key, "둘");
    let x = add_aa(&lib, &key, &b1, None, "x");
    save(&lib, &key, "만듦");
    move_to(&lib, &key, &b1, &x, &b2);
    set_body(&lib, &key, &b2, &x, "초안");

    let v = lib.aa_versions(&key, &x).unwrap();
    assert_eq!(v.versions.len(), 1);
    let current = v.current.unwrap();
    assert_eq!(current.bundle_id, b2);
    assert_eq!(body_of(&current), "초안");
}

#[test]
fn versions_current_none_when_deleted() {
    let (_d, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "묶음");
    let x = add_aa(&lib, &key, &b, None, "x");
    let y = add_aa(&lib, &key, &b, None, "y");
    save(&lib, &key, "만듦");
    delete(&lib, &key, &b, &x);
    save(&lib, &key, "지움");
    // 저장된 지움
    let v = lib.aa_versions(&key, &x).unwrap();
    assert!(v.current.is_none());
    // 초안의 지움
    assert!(lib.aa_versions(&key, &y).unwrap().current.is_some());
    delete(&lib, &key, &b, &y);
    let v = lib.aa_versions(&key, &y).unwrap();
    assert_eq!(v.versions.len(), 1);
    assert!(v.current.is_none());
}

#[test]
fn versions_current_for_unknown_id_is_none() {
    let (_d, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "묶음");
    add_aa(&lib, &key, &b, None, "x");
    save(&lib, &key, "만듦");
    let v = lib.aa_versions(&key, "zzzzzzzzzz").unwrap();
    assert!(v.versions.is_empty());
    assert!(v.current.is_none());
}

#[test]
fn versions_current_beyond_scan() {
    let (data, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "묶음");
    let x = add_aa(&lib, &key, &b, None, "x");
    save(&lib, &key, "만듦");
    let store = store_of(&data, &key);
    for i in 0..=aa_app::VERSION_SCAN {
        let tip = store.tip(MAIN).unwrap().unwrap();
        let c = store
            .commit_changes(
                tip,
                &[tip],
                &[],
                &aa_app::local_signature(),
                &format!("{i}"),
            )
            .unwrap();
        store.force_ref(MAIN, c).unwrap();
    }
    let v = lib.aa_versions(&key, &x).unwrap();
    assert!(v.truncated);
    assert!(v.versions.is_empty());
    let current = v.current.unwrap();
    assert_eq!(current.bundle_id, b);
    assert_eq!(body_of(&current), "x");
}
