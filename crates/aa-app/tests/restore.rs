use aa_app::{
    AppError, ChangeView, EditOp, EditOutcome, EntryView, Library, RestoreOp, SavedTarget,
};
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

fn working(store: &Store) -> Oid {
    store
        .tip(DRAFT)
        .unwrap()
        .or_else(|| store.tip(MAIN).unwrap())
        .unwrap()
}

fn main_tip(data: &TempDir, key: &str) -> String {
    store_of(data, key).tip(MAIN).unwrap().unwrap().to_string()
}

fn draft_tip(data: &TempDir, key: &str) -> Option<Oid> {
    store_of(data, key).tip(DRAFT).unwrap()
}

/// 지금 모습(초안 포함)에 일관성 문제가 없다.
fn assert_sound(data: &TempDir, key: &str) {
    let store = store_of(data, key);
    let snap = store.read_snapshot(working(&store)).unwrap();
    assert_eq!(check(&snap), vec![]);
}

fn edit(lib: &Library, key: &str, op: EditOp) -> EditOutcome {
    let o = lib.edit(key, op).unwrap();
    assert!(o.changed);
    o
}

fn created(o: EditOutcome) -> String {
    assert!(o.changed);
    o.created.unwrap()
}

fn folder(lib: &Library, key: &str, name: &str, parent: Option<&str>) -> String {
    created(edit(
        lib,
        key,
        EditOp::CreateFolder {
            parent: parent.map(Into::into),
            name: name.into(),
        },
    ))
}

fn new_bundle(lib: &Library, key: &str, title: &str, parent: Option<&str>) -> String {
    created(edit(
        lib,
        key,
        EditOp::CreateBundle {
            parent: parent.map(Into::into),
            title: title.into(),
        },
    ))
}

/// 맨 끝에 AA를 더한다.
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

fn mv(lib: &Library, key: &str, from: &str, id: &str, to: &str, before: Option<&str>) {
    edit(
        lib,
        key,
        EditOp::MoveEntries {
            from: from.into(),
            ids: vec![id.into()],
            to: to.into(),
            before: before.map(Into::into),
        },
    );
}

fn save(lib: &Library, key: &str, message: &str) {
    assert!(lib.save_point(key, message).unwrap());
}

fn ids(lib: &Library, key: &str, bundle: &str) -> Vec<String> {
    lib.bundle(key, bundle)
        .unwrap()
        .entries
        .into_iter()
        .map(|e| match e {
            EntryView::Aa { id, .. } | EntryView::Section { id, .. } => id,
        })
        .collect()
}

fn entry(lib: &Library, key: &str, bundle: &str, id: &str) -> EntryView {
    lib.bundle(key, bundle)
        .unwrap()
        .entries
        .into_iter()
        .find(|e| match e {
            EntryView::Aa { id: i, .. } | EntryView::Section { id: i, .. } => i == id,
        })
        .unwrap()
}

fn body_title(lib: &Library, key: &str, bundle: &str, id: &str) -> (String, Option<String>) {
    match entry(lib, key, bundle, id) {
        EntryView::Aa { body, title, .. } => (body, title),
        other => panic!("AA가 아님: {other:?}"),
    }
}

fn dirty(lib: &Library, key: &str) -> bool {
    lib.repos()
        .unwrap()
        .into_iter()
        .find(|r| r.key == key)
        .unwrap()
        .dirty
}

fn item(point: &str, id: &str) -> RestoreOp {
    RestoreOp::Item {
        point: point.into(),
        id: id.into(),
        only_missing: false,
    }
}

/// 지금 없을 때만 되살리는 항목 되돌리기.
fn revive(point: &str, id: &str) -> RestoreOp {
    RestoreOp::Item {
        point: point.into(),
        id: id.into(),
        only_missing: true,
    }
}

fn bundle_op(point: &str, id: &str) -> RestoreOp {
    RestoreOp::Bundle {
        point: point.into(),
        id: id.into(),
    }
}

fn folder_op(point: &str, id: &str) -> RestoreOp {
    RestoreOp::Folder {
        point: point.into(),
        id: id.into(),
    }
}

fn saved(target: SavedTarget) -> RestoreOp {
    RestoreOp::Saved { target }
}

fn restore(lib: &Library, key: &str, op: RestoreOp) -> EditOutcome {
    let o = lib.restore(key, op).unwrap();
    assert!(o.changed);
    o
}

/// 저장된 모습과 같아졌다.
fn assert_clean(lib: &Library, key: &str) {
    assert_eq!(lib.pending(key).unwrap().changes, vec![]);
    assert!(!dirty(lib, key));
}

/// 오류가 났고 초안은 그대로다.
fn assert_refused(data: &TempDir, lib: &Library, key: &str, op: RestoreOp, want: AppError) {
    let before = draft_tip(data, key);
    assert_eq!(lib.restore(key, op).unwrap_err(), want);
    assert_eq!(draft_tip(data, key), before);
}

fn unknown_bundle(key: &str, bundle: &str) -> AppError {
    AppError::UnknownBundle {
        key: key.into(),
        bundle: bundle.into(),
    }
}

fn bundle_ids(lib: &Library, key: &str, parent: Option<&str>) -> Vec<String> {
    lib.children(key, parent)
        .unwrap()
        .bundles
        .into_iter()
        .map(|b| b.id)
        .collect()
}

fn folder_ids(lib: &Library, key: &str, parent: Option<&str>) -> Vec<String> {
    lib.children(key, parent)
        .unwrap()
        .folders
        .into_iter()
        .map(|f| f.id)
        .collect()
}

/// 폴더 안의 폴더들의 (ID, 이름).
fn folders_named(lib: &Library, key: &str, parent: Option<&str>) -> Vec<(String, String)> {
    lib.children(key, parent)
        .unwrap()
        .folders
        .into_iter()
        .map(|f| (f.id, f.name))
        .collect()
}

/// 묶음 하나에 본문 이름을 단 AA들을 넣고 저장한다. (묶음 ID, AA ID들, 저장 지점)
fn saved_bundle(
    data: &TempDir,
    lib: &Library,
    key: &str,
    bodies: &[&str],
) -> (String, Vec<String>, String) {
    let b = new_bundle(lib, key, "묶음", None);
    let ids = bodies
        .iter()
        .map(|body| add_aa(lib, key, &b, None, body))
        .collect();
    save(lib, key, "저장");
    (b, ids, main_tip(data, key))
}

type Step = Box<dyn FnOnce(&mut Snapshot)>;

/// main에 스냅샷 커밋들을 차례로 얹은 뒤 서고를 다시 연다. 각 커밋 ID를 돌려준다.
fn with_points(steps: Vec<Step>) -> (TempDir, Library, String, Vec<String>) {
    let (data, lib, key) = lib_with_local();
    drop(lib);
    let store = store_of(&data, &key);
    let mut points = Vec::new();
    for step in steps {
        let main = store.tip(MAIN).unwrap().unwrap();
        let mut snap = store.read_snapshot(main).unwrap();
        step(&mut snap);
        let c = store
            .commit_snapshot(MAIN, &[main], &snap, &aa_app::local_signature(), "시험")
            .unwrap();
        points.push(c.to_string());
    }
    let lib = open(data.path());
    (data, lib, key, points)
}

const RICH: &str = concat!(
    r#"{"format":1,"id":"b000000001","title":"묶음","parent":null,"tags":["묶음태그"],"source":"출처","meta_b":1}"#,
    "\n",
    r#"{"id":"a000000001","title":"제목","tags":["고양이","점"],"meta_x":"보존","body":"본문"}"#,
    "\n",
    r#"{"type":"section","id":"s000000001","title":"구획","meta_s":2}"#,
    "\n",
    r#"{"id":"a000000002","body":"둘째"}"#,
    "\n"
);

fn read_bundle(data: &TempDir, key: &str, id: &str) -> Bundle {
    let store = store_of(data, key);
    let blob = store
        .bundle_blobs(working(&store))
        .unwrap()
        .into_iter()
        .find(|(b, _)| b == id)
        .unwrap()
        .1;
    store.read_bundle_blob(blob).unwrap()
}

// ---------- Item ----------

#[test]
fn item_to_earlier_version_keeps_place() {
    let (data, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "묶음", None);
    let x = add_aa(&lib, &key, &b, Some("옛 제목"), "v1");
    let y = add_aa(&lib, &key, &b, None, "y");
    save(&lib, &key, "첫째");
    let first = main_tip(&data, &key);
    set_body(&lib, &key, &b, &x, "v2");
    set_title(&lib, &key, &b, &x, "새 제목");
    save(&lib, &key, "둘째");
    set_body(&lib, &key, &b, &x, "v3");
    mv(&lib, &key, &b, &x, &b, None);
    assert_eq!(ids(&lib, &key, &b), [y.clone(), x.clone()]);

    let o = restore(&lib, &key, item(&first, &x));
    assert_eq!(o.created, None);
    assert!(o.dirty && o.can_undo);
    assert_eq!(
        body_title(&lib, &key, &b, &x),
        ("v1".to_string(), Some("옛 제목".to_string()))
    );
    assert_eq!(ids(&lib, &key, &b), [y, x]);
    assert_sound(&data, &key);
}

#[test]
fn item_restore_brings_back_tags_and_extra() {
    let rich = parse_bundle(RICH).unwrap();
    let mut plain = rich.clone();
    match &mut plain.entries[0] {
        Entry::Aa(a) => {
            a.tags.clear();
            a.extra.clear();
            a.title = None;
            a.body = "다른 본문".into();
        }
        _ => unreachable!(),
    }
    let (r, p) = (rich.clone(), plain.clone());
    let (data, lib, key, points) = with_points(vec![
        Box::new(move |s| s.bundles.push(r)),
        Box::new(move |s| s.bundles = vec![p]),
    ]);
    restore(&lib, &key, item(&points[0], "a000000001"));
    assert_eq!(read_bundle(&data, &key, "b000000001"), rich);
    match entry(&lib, &key, "b000000001", "a000000001") {
        EntryView::Aa { tags, .. } => assert_eq!(tags, ["고양이", "점"]),
        other => panic!("{other:?}"),
    }
    assert_sound(&data, &key);
}

#[test]
fn item_restore_same_content_is_no_change() {
    let (data, lib, key) = lib_with_local();
    let (b, xs, point) = saved_bundle(&data, &lib, &key, &["x", "y"]);
    set_body(&lib, &key, &b, &xs[1], "y2");
    let before = draft_tip(&data, &key);
    let o = lib.restore(&key, item(&point, &xs[0])).unwrap();
    assert!(!o.changed);
    assert!(o.dirty && o.can_undo && !o.can_redo);
    assert_eq!(draft_tip(&data, &key), before);
    // 실행 취소 한 번이면 y를 고치기 전으로 간다(되돌리기가 단계를 더하지 않았다)
    assert!(!lib.undo(&key).unwrap().can_undo);
}

#[test]
fn item_restore_deleted_goes_after_nearest_survivor() {
    let (data, lib, key) = lib_with_local();
    let (b, xs, point) = saved_bundle(&data, &lib, &key, &["a", "b", "c", "d"]);
    delete(&lib, &key, &b, &xs[2]);
    delete(&lib, &key, &b, &xs[1]);
    let o = restore(&lib, &key, item(&point, &xs[2]));
    assert_eq!(o.created.as_deref(), Some(xs[2].as_str()));
    assert_eq!(
        ids(&lib, &key, &b),
        [xs[0].clone(), xs[2].clone(), xs[3].clone()]
    );
    assert_eq!(body_title(&lib, &key, &b, &xs[2]).0, "c");
    assert_sound(&data, &key);
}

#[test]
fn item_restore_deleted_first_goes_to_front() {
    let (data, lib, key) = lib_with_local();
    let (b, xs, point) = saved_bundle(&data, &lib, &key, &["a", "b", "c"]);
    delete(&lib, &key, &b, &xs[0]);
    mv(&lib, &key, &b, &xs[2], &b, Some(&xs[1]));
    restore(&lib, &key, item(&point, &xs[0]));
    assert_eq!(
        ids(&lib, &key, &b),
        [xs[0].clone(), xs[2].clone(), xs[1].clone()]
    );
    assert_sound(&data, &key);
}

#[test]
fn item_restore_deleted_when_bundle_gone_is_unknown_bundle() {
    let (data, lib, key) = lib_with_local();
    let (b, xs, point) = saved_bundle(&data, &lib, &key, &["a"]);
    edit(&lib, &key, EditOp::DeleteBundle { id: b.clone() });
    assert_refused(
        &data,
        &lib,
        &key,
        item(&point, &xs[0]),
        unknown_bundle(&key, &b),
    );
}

#[test]
fn item_restore_only_missing_revives_deleted() {
    let (data, lib, key) = lib_with_local();
    let (b, xs, point) = saved_bundle(&data, &lib, &key, &["a", "b"]);
    delete(&lib, &key, &b, &xs[0]);
    let o = restore(&lib, &key, revive(&point, &xs[0]));
    assert_eq!(o.created.as_deref(), Some(xs[0].as_str()));
    assert_eq!(ids(&lib, &key, &b), xs);
    assert_sound(&data, &key);
}

#[test]
fn item_restore_only_missing_refuses_living() {
    let (data, lib, key) = lib_with_local();
    let (b, xs, point) = saved_bundle(&data, &lib, &key, &["a", "b"]);
    delete(&lib, &key, &b, &xs[0]);
    save(&lib, &key, "지움");
    // 지우기 전 저장 지점에서 되살리고 본문을 고친다
    restore(&lib, &key, revive(&point, &xs[0]));
    set_body(&lib, &key, &b, &xs[0], "고친 본문");
    assert_refused(
        &data,
        &lib,
        &key,
        revive(&point, &xs[0]),
        AppError::AlreadyExists,
    );
    assert_eq!(body_title(&lib, &key, &b, &xs[0]).0, "고친 본문");
    // 실행 취소 단계도 늘지 않았다: 한 번 취소하면 본문 고치기 전으로 간다
    lib.undo(&key).unwrap();
    assert_eq!(body_title(&lib, &key, &b, &xs[0]).0, "a");
}

#[test]
fn item_restore_moved_item_stays_where_it_is_now() {
    let (data, lib, key) = lib_with_local();
    let (a, xs, point) = saved_bundle(&data, &lib, &key, &["v1", "w"]);
    let other = new_bundle(&lib, &key, "다른", None);
    let z = add_aa(&lib, &key, &other, None, "z");
    set_body(&lib, &key, &a, &xs[0], "v2");
    mv(&lib, &key, &a, &xs[0], &other, None);
    restore(&lib, &key, item(&point, &xs[0]));
    assert_eq!(ids(&lib, &key, &other), [z, xs[0].clone()]);
    assert_eq!(ids(&lib, &key, &a), [xs[1].clone()]);
    assert_eq!(body_title(&lib, &key, &other, &xs[0]).0, "v1");
    assert_sound(&data, &key);
}

#[test]
fn item_restore_section() {
    let (data, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "묶음", None);
    let s = created(edit(
        &lib,
        &key,
        EditOp::AddSection {
            bundle: b.clone(),
            after: None,
            title: "구획1".into(),
        },
    ));
    save(&lib, &key, "저장");
    let point = main_tip(&data, &key);
    set_title(&lib, &key, &b, &s, "구획2");
    restore(&lib, &key, item(&point, &s));
    assert_eq!(
        entry(&lib, &key, &b, &s),
        EntryView::Section {
            id: s.clone(),
            title: "구획1".into()
        }
    );
    // 지운 구획도 되살린다
    delete(&lib, &key, &b, &s);
    let o = restore(&lib, &key, item(&point, &s));
    assert_eq!(o.created.as_deref(), Some(s.as_str()));
    assert_eq!(ids(&lib, &key, &b), [s]);
    assert_sound(&data, &key);
}

#[test]
fn item_unknown_in_point() {
    let (data, lib, key) = lib_with_local();
    let (b, _, point) = saved_bundle(&data, &lib, &key, &["a"]);
    let later = add_aa(&lib, &key, &b, None, "나중");
    assert_refused(
        &data,
        &lib,
        &key,
        item(&point, &later),
        AppError::UnknownEntry {
            key: key.clone(),
            bundle: String::new(),
            entry: later.clone(),
        },
    );
    assert_refused(
        &data,
        &lib,
        &key,
        item(&point, "zzzzzzzzzz"),
        AppError::UnknownEntry {
            key: key.clone(),
            bundle: String::new(),
            entry: "zzzzzzzzzz".into(),
        },
    );
}

#[test]
fn unknown_point() {
    let (data, lib, key) = lib_with_local();
    let (b, xs, _) = saved_bundle(&data, &lib, &key, &["a"]);
    set_body(&lib, &key, &b, &xs[0], "b");
    let draft = draft_tip(&data, &key).unwrap().to_string();
    for point in ["0".repeat(40), draft, "abc".into()] {
        assert_refused(
            &data,
            &lib,
            &key,
            item(&point, &xs[0]),
            AppError::UnknownPoint {
                key: key.clone(),
                point: point.clone(),
            },
        );
        assert_refused(
            &data,
            &lib,
            &key,
            bundle_op(&point, &b),
            AppError::UnknownPoint {
                key: key.clone(),
                point: point.clone(),
            },
        );
    }
}

/// 남의 저장소(로그인하지 않은 구독). (원격 폴더, 데이터 폴더, 서고, 키, 원격의 저장 지점)
fn subscription() -> (TempDir, TempDir, Library, String, String) {
    aa_git::isolate_from_user_config().unwrap();
    let remotes = tempfile::tempdir().unwrap();
    let remote = remotes.path().join("owner/name.git");
    std::fs::create_dir_all(&remote).unwrap();
    let rs = Store::init_bare(&remote).unwrap();
    rs.set_head(MAIN).unwrap();
    let snap = Snapshot {
        manifest: Manifest::new("원격"),
        folders: vec![],
        bundles: vec![parse_bundle(RICH).unwrap()],
    };
    let point = rs
        .commit_snapshot(MAIN, &[], &snap, &aa_app::local_signature(), "시험")
        .unwrap()
        .to_string();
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
    (remotes, data, lib, key, point)
}

#[test]
fn restore_in_subscription_is_read_only() {
    let (_remotes, data, lib, key, point) = subscription();
    let read_only = AppError::ReadOnly { key: key.clone() };
    for op in [
        item(&point, "a000000001"),
        bundle_op(&point, "b000000001"),
        saved(SavedTarget::Repo),
    ] {
        assert_eq!(lib.restore(&key, op).unwrap_err(), read_only);
    }
    let store = Store::open(&data.path().join("repos/owner/name.git")).unwrap();
    assert_eq!(store.tip(DRAFT).unwrap(), None);
}

// ---------- Bundle ----------

#[test]
fn bundle_restore_brings_back_everything() {
    let rich = parse_bundle(RICH).unwrap();
    let r = rich.clone();
    let (data, lib, key, points) = with_points(vec![Box::new(move |s| s.bundles.push(r))]);
    edit(
        &lib,
        &key,
        EditOp::DeleteBundle {
            id: "b000000001".into(),
        },
    );
    let o = restore(&lib, &key, bundle_op(&points[0], "b000000001"));
    assert_eq!(o.created.as_deref(), Some("b000000001"));
    assert_eq!(read_bundle(&data, &key, "b000000001"), rich);
    let info = lib.bundle(&key, "b000000001").unwrap().info;
    assert_eq!(info.title, "묶음");
    assert_eq!(info.tags, ["묶음태그"]);
    assert_eq!(info.source.as_deref(), Some("출처"));
    assert_eq!(
        ids(&lib, &key, "b000000001"),
        ["a000000001", "s000000001", "a000000002"]
    );
    assert_sound(&data, &key);
    // 다 되살렸으니 저장된 모습과 같다
    assert_clean(&lib, &key);
}

#[test]
fn bundle_restore_skips_items_alive_elsewhere() {
    let (data, lib, key) = lib_with_local();
    let a = new_bundle(&lib, &key, "A", None);
    let b = new_bundle(&lib, &key, "B", None);
    let x = add_aa(&lib, &key, &b, None, "x");
    let y = add_aa(&lib, &key, &b, None, "y");
    save(&lib, &key, "옮기기 전");
    let point = main_tip(&data, &key);
    mv(&lib, &key, &b, &x, &a, None);
    edit(&lib, &key, EditOp::DeleteBundle { id: b.clone() });
    restore(&lib, &key, bundle_op(&point, &b));
    assert_eq!(ids(&lib, &key, &b), [y]);
    assert_eq!(ids(&lib, &key, &a), [x]);
    assert_sound(&data, &key);
}

#[test]
fn bundle_restore_existing_is_already_exists() {
    let (data, lib, key) = lib_with_local();
    let (b, _, point) = saved_bundle(&data, &lib, &key, &["a"]);
    edit(
        &lib,
        &key,
        EditOp::RenameBundle {
            id: b.clone(),
            title: "새".into(),
        },
    );
    assert_refused(
        &data,
        &lib,
        &key,
        bundle_op(&point, &b),
        AppError::AlreadyExists,
    );
}

#[test]
fn bundle_unknown_in_point() {
    let (data, lib, key) = lib_with_local();
    let (_, _, point) = saved_bundle(&data, &lib, &key, &["a"]);
    let later = new_bundle(&lib, &key, "나중", None);
    edit(&lib, &key, EditOp::DeleteBundle { id: later.clone() });
    assert_refused(
        &data,
        &lib,
        &key,
        bundle_op(&point, &later),
        unknown_bundle(&key, &later),
    );
}

#[test]
fn restore_bundle_revives_missing_parent_chain() {
    let (data, lib, key) = lib_with_local();
    let a = folder(&lib, &key, "가", None);
    let b = folder(&lib, &key, "나", Some(&a));
    let x = new_bundle(&lib, &key, "묶음", Some(&b));
    let aa = add_aa(&lib, &key, &x, None, "x");
    save(&lib, &key, "저장");
    let point = main_tip(&data, &key);
    edit(&lib, &key, EditOp::DeleteBundle { id: x.clone() });
    edit(&lib, &key, EditOp::DeleteFolder { id: a.clone() });
    let o = restore(&lib, &key, bundle_op(&point, &x));
    assert_eq!(o.created.as_deref(), Some(x.as_str()));
    assert_eq!(
        folders_named(&lib, &key, None),
        vec![(a.clone(), "가".to_string())]
    );
    assert_eq!(
        folders_named(&lib, &key, Some(&a)),
        vec![(b.clone(), "나".to_string())]
    );
    assert_eq!(bundle_ids(&lib, &key, Some(&a)), Vec::<String>::new());
    assert_eq!(bundle_ids(&lib, &key, Some(&b)), vec![x.clone()]);
    assert_eq!(ids(&lib, &key, &x), [aa]);
    assert_sound(&data, &key);
    // 모두 되살렸으니 저장된 모습과 같다
    assert_clean(&lib, &key);
}

#[test]
fn restore_bundle_uses_the_living_parent() {
    let (data, lib, key) = lib_with_local();
    let a = folder(&lib, &key, "가", None);
    let b = folder(&lib, &key, "나", Some(&a));
    let c = folder(&lib, &key, "다", None);
    let x = new_bundle(&lib, &key, "묶음", Some(&b));
    add_aa(&lib, &key, &x, None, "x");
    save(&lib, &key, "저장");
    let point = main_tip(&data, &key);
    edit(&lib, &key, EditOp::DeleteBundle { id: x.clone() });
    edit(
        &lib,
        &key,
        EditOp::RenameFolder {
            id: b.clone(),
            name: "새 나".into(),
        },
    );
    edit(
        &lib,
        &key,
        EditOp::MoveFolder {
            id: b.clone(),
            parent: Some(c.clone()),
        },
    );
    // 위 폴더의 일부(가)만 없어졌다
    edit(&lib, &key, EditOp::DeleteFolder { id: a.clone() });
    restore(&lib, &key, bundle_op(&point, &x));
    assert_eq!(bundle_ids(&lib, &key, Some(&b)), vec![x.clone()]);
    assert_eq!(
        folders_named(&lib, &key, None),
        vec![(c.clone(), "다".to_string())]
    );
    assert_eq!(
        folders_named(&lib, &key, Some(&c)),
        vec![(b.clone(), "새 나".to_string())]
    );
    assert!(lib.folder(&key, &a).unwrap().is_empty());
    assert_sound(&data, &key);
}

#[test]
fn restore_bundle_does_not_revive_siblings() {
    let (data, lib, key) = lib_with_local();
    let a = folder(&lib, &key, "가", None);
    let b = folder(&lib, &key, "나", Some(&a));
    let inner = folder(&lib, &key, "안", Some(&b));
    let x = new_bundle(&lib, &key, "묶음", Some(&b));
    let y = new_bundle(&lib, &key, "옆 묶음", Some(&b));
    let z = new_bundle(&lib, &key, "위 묶음", Some(&a));
    add_aa(&lib, &key, &y, None, "y");
    save(&lib, &key, "저장");
    let point = main_tip(&data, &key);
    edit(&lib, &key, EditOp::DeleteFolder { id: a.clone() });
    restore(&lib, &key, bundle_op(&point, &x));
    assert_eq!(bundle_ids(&lib, &key, Some(&b)), vec![x.clone()]);
    assert_eq!(bundle_ids(&lib, &key, Some(&a)), Vec::<String>::new());
    assert_eq!(folder_ids(&lib, &key, Some(&b)), Vec::<String>::new());
    assert!(lib.bundle(&key, &y).is_err());
    assert!(lib.bundle(&key, &z).is_err());
    assert!(lib.folder(&key, &inner).unwrap().is_empty());
    assert_sound(&data, &key);
}

// ---------- Folder ----------

#[test]
fn restore_folder_revives_contents() {
    let (data, lib, key) = lib_with_local();
    let before = folder(&lib, &key, "앞", None);
    let a = folder(&lib, &key, "가", None);
    let s1 = folder(&lib, &key, "하나", Some(&a));
    let s2 = folder(&lib, &key, "둘", Some(&s1));
    let after = folder(&lib, &key, "뒤", None);
    let x = new_bundle(&lib, &key, "엑스", Some(&a));
    let y = new_bundle(&lib, &key, "와이", Some(&s1));
    let z = new_bundle(&lib, &key, "제트", Some(&s2));
    let xs = vec![
        add_aa(&lib, &key, &x, Some("첫"), "x1"),
        add_aa(&lib, &key, &x, None, "x2"),
    ];
    let ys = vec![add_aa(&lib, &key, &y, None, "y1")];
    let zs = vec![
        add_aa(&lib, &key, &z, None, "z1"),
        add_aa(&lib, &key, &z, None, "z2"),
        add_aa(&lib, &key, &z, None, "z3"),
    ];
    save(&lib, &key, "저장");
    let point = main_tip(&data, &key);
    edit(&lib, &key, EditOp::DeleteFolder { id: a.clone() });
    let o = restore(&lib, &key, folder_op(&point, &a));
    assert_eq!(o.created.as_deref(), Some(a.as_str()));
    let mut top = folder_ids(&lib, &key, None);
    top.sort();
    let mut want = vec![before, a.clone(), after];
    want.sort();
    assert_eq!(top, want);
    assert_eq!(
        folders_named(&lib, &key, Some(&a)),
        vec![(s1.clone(), "하나".to_string())]
    );
    assert_eq!(
        folders_named(&lib, &key, Some(&s1)),
        vec![(s2.clone(), "둘".to_string())]
    );
    assert_eq!(bundle_ids(&lib, &key, Some(&a)), vec![x.clone()]);
    assert_eq!(bundle_ids(&lib, &key, Some(&s1)), vec![y.clone()]);
    assert_eq!(bundle_ids(&lib, &key, Some(&s2)), vec![z.clone()]);
    assert_eq!(ids(&lib, &key, &x), xs);
    assert_eq!(ids(&lib, &key, &y), ys);
    assert_eq!(ids(&lib, &key, &z), zs);
    assert_eq!(
        body_title(&lib, &key, &x, &xs[0]),
        ("x1".to_string(), Some("첫".to_string()))
    );
    assert_sound(&data, &key);
    // 다 되살렸으니 저장된 모습과 같다(폴더 파일의 순서까지)
    assert_clean(&lib, &key);
}

#[test]
fn restore_folder_skips_living_descendants() {
    let (data, lib, key) = lib_with_local();
    let a = folder(&lib, &key, "가", None);
    let s1 = folder(&lib, &key, "하나", Some(&a));
    let s2 = folder(&lib, &key, "둘", Some(&a));
    let x = new_bundle(&lib, &key, "엑스", Some(&a));
    let y = new_bundle(&lib, &key, "와이", Some(&s1));
    let z = new_bundle(&lib, &key, "제트", Some(&s2));
    let w = new_bundle(&lib, &key, "더블유", Some(&s2));
    add_aa(&lib, &key, &x, None, "x");
    add_aa(&lib, &key, &y, None, "y");
    let z1 = add_aa(&lib, &key, &z, None, "z1");
    let z2 = add_aa(&lib, &key, &z, None, "z2");
    add_aa(&lib, &key, &w, None, "w");
    save(&lib, &key, "저장");
    let point = main_tip(&data, &key);
    // 하위 폴더 하나와 묶음 하나를 밖으로 옮기고, AA 하나를 살아남을 묶음으로 옮긴 뒤 가를 지운다
    edit(
        &lib,
        &key,
        EditOp::MoveFolder {
            id: s1.clone(),
            parent: None,
        },
    );
    edit(
        &lib,
        &key,
        EditOp::MoveBundle {
            id: x.clone(),
            parent: None,
        },
    );
    mv(&lib, &key, &z, &z1, &x, None);
    edit(&lib, &key, EditOp::DeleteFolder { id: a.clone() });
    restore(&lib, &key, folder_op(&point, &a));
    let mut top = folder_ids(&lib, &key, None);
    top.sort();
    let mut want = vec![a.clone(), s1.clone()];
    want.sort();
    assert_eq!(top, want);
    assert_eq!(folder_ids(&lib, &key, Some(&a)), vec![s2.clone()]);
    assert_eq!(bundle_ids(&lib, &key, None), vec![x.clone()]);
    assert_eq!(bundle_ids(&lib, &key, Some(&a)), Vec::<String>::new());
    assert_eq!(bundle_ids(&lib, &key, Some(&s1)), vec![y.clone()]);
    let mut in_s2 = bundle_ids(&lib, &key, Some(&s2));
    in_s2.sort();
    let mut want = vec![z.clone(), w.clone()];
    want.sort();
    assert_eq!(in_s2, want);
    // 살아 있는 AA는 되살린 묶음에 다시 생기지 않는다
    assert_eq!(ids(&lib, &key, &z), [z2]);
    assert!(ids(&lib, &key, &x).contains(&z1));
    assert_sound(&data, &key);
}

#[test]
fn restore_folder_existing_is_refused() {
    let (data, lib, key) = lib_with_local();
    let a = folder(&lib, &key, "가", None);
    save(&lib, &key, "저장");
    let point = main_tip(&data, &key);
    edit(
        &lib,
        &key,
        EditOp::RenameFolder {
            id: a.clone(),
            name: "새".into(),
        },
    );
    assert_refused(
        &data,
        &lib,
        &key,
        folder_op(&point, &a),
        AppError::AlreadyExists,
    );
}

#[test]
fn restore_folder_unknown_is_refused() {
    let (data, lib, key) = lib_with_local();
    folder(&lib, &key, "가", None);
    save(&lib, &key, "저장");
    let point = main_tip(&data, &key);
    let later = folder(&lib, &key, "나중", None);
    edit(&lib, &key, EditOp::DeleteFolder { id: later.clone() });
    assert_refused(
        &data,
        &lib,
        &key,
        folder_op(&point, &later),
        AppError::UnknownFolder {
            key: key.clone(),
            folder: later.clone(),
        },
    );
}

#[test]
fn restore_folder_keeps_same_named_sibling() {
    let (data, lib, key) = lib_with_local();
    let a = folder(&lib, &key, "가", None);
    let x = new_bundle(&lib, &key, "묶음", Some(&a));
    save(&lib, &key, "저장");
    let point = main_tip(&data, &key);
    edit(&lib, &key, EditOp::DeleteFolder { id: a.clone() });
    let twin = folder(&lib, &key, "가", None);
    let other = new_bundle(&lib, &key, "다른 묶음", Some(&twin));
    restore(&lib, &key, folder_op(&point, &a));
    let mut top = folders_named(&lib, &key, None);
    top.sort();
    let mut want = vec![
        (a.clone(), "가".to_string()),
        (twin.clone(), "가".to_string()),
    ];
    want.sort();
    assert_eq!(top, want);
    assert_eq!(bundle_ids(&lib, &key, Some(&a)), vec![x]);
    assert_eq!(bundle_ids(&lib, &key, Some(&twin)), vec![other]);
    assert_sound(&data, &key);
}

#[test]
fn restore_folder_is_one_undo_step() {
    let (data, lib, key) = lib_with_local();
    let a = folder(&lib, &key, "가", None);
    let s = folder(&lib, &key, "안", Some(&a));
    let x = new_bundle(&lib, &key, "묶음", Some(&s));
    add_aa(&lib, &key, &x, None, "x");
    let keep = folder(&lib, &key, "남는 폴더", None);
    save(&lib, &key, "저장");
    let point = main_tip(&data, &key);
    edit(&lib, &key, EditOp::DeleteFolder { id: a.clone() });
    let before = draft_tip(&data, &key);
    restore(&lib, &key, folder_op(&point, &a));
    assert_eq!(bundle_ids(&lib, &key, Some(&s)), vec![x.clone()]);
    let o = lib.undo(&key).unwrap();
    assert!(o.changed && o.can_undo && o.can_redo);
    assert_eq!(draft_tip(&data, &key), before);
    assert_eq!(folder_ids(&lib, &key, None), vec![keep.clone()]);
    assert!(lib.folder(&key, &a).unwrap().is_empty());
    assert!(lib.bundle(&key, &x).is_err());
    lib.redo(&key).unwrap();
    assert_eq!(folder_ids(&lib, &key, None), vec![a.clone(), keep]);
    assert_eq!(bundle_ids(&lib, &key, Some(&s)), vec![x]);
    assert_sound(&data, &key);
}

#[test]
fn restore_is_one_undo_step() {
    let (data, lib, key) = lib_with_local();
    let (b, xs, point) = saved_bundle(&data, &lib, &key, &["a", "b"]);
    delete(&lib, &key, &b, &xs[1]);
    restore(&lib, &key, item(&point, &xs[1]));
    assert_eq!(ids(&lib, &key, &b), xs);
    let o = lib.undo(&key).unwrap();
    assert!(o.changed && o.can_undo && o.can_redo);
    assert_eq!(ids(&lib, &key, &b), [xs[0].clone()]);
    lib.redo(&key).unwrap();
    assert_eq!(ids(&lib, &key, &b), xs);
}

#[test]
fn restored_item_is_searchable() {
    let (data, lib, key) = lib_with_local();
    let b = new_bundle(&lib, &key, "묶음", None);
    let x = add_aa(&lib, &key, &b, Some("춤추는고양이"), "x");
    save(&lib, &key, "저장");
    let point = main_tip(&data, &key);
    delete(&lib, &key, &b, &x);
    assert!(lib.search("춤추는", 10).unwrap().is_empty());
    restore(&lib, &key, item(&point, &x));
    let hits = lib.search("춤추는", 10).unwrap();
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].id, x);
    assert_eq!(hits[0].bundle_id.as_deref(), Some(b.as_str()));
}

// ---------- Saved ----------

fn saved_item(id: &str) -> RestoreOp {
    saved(SavedTarget::Item { id: id.into() })
}

fn saved_bundle_op(id: &str) -> RestoreOp {
    saved(SavedTarget::Bundle { id: id.into() })
}

fn saved_folder(id: &str) -> RestoreOp {
    saved(SavedTarget::Folder { id: id.into() })
}

#[test]
fn saved_item_modified() {
    let (data, lib, key) = lib_with_local();
    let (b, xs, _) = saved_bundle(&data, &lib, &key, &["a", "b"]);
    set_body(&lib, &key, &b, &xs[0], "a2");
    set_title(&lib, &key, &b, &xs[0], "제목");
    let o = restore(&lib, &key, saved_item(&xs[0]));
    assert!(!o.dirty);
    assert_eq!(body_title(&lib, &key, &b, &xs[0]), ("a".to_string(), None));
    assert_clean(&lib, &key);
    assert_sound(&data, &key);
}

#[test]
fn saved_item_added_is_deleted() {
    let (data, lib, key) = lib_with_local();
    let (b, xs, _) = saved_bundle(&data, &lib, &key, &["a"]);
    let n = add_aa(&lib, &key, &b, None, "새것");
    let o = restore(&lib, &key, saved_item(&n));
    assert_eq!(o.created, None);
    assert_eq!(ids(&lib, &key, &b), xs);
    assert_clean(&lib, &key);
}

#[test]
fn saved_item_removed_comes_back() {
    let (data, lib, key) = lib_with_local();
    let (b, xs, _) = saved_bundle(&data, &lib, &key, &["a", "b", "c"]);
    delete(&lib, &key, &b, &xs[1]);
    let o = restore(&lib, &key, saved_item(&xs[1]));
    assert_eq!(o.created.as_deref(), Some(xs[1].as_str()));
    assert_eq!(ids(&lib, &key, &b), xs);
    assert_clean(&lib, &key);
}

#[test]
fn saved_item_moved_goes_back_with_content() {
    let (data, lib, key) = lib_with_local();
    let a = new_bundle(&lib, &key, "A", None);
    let other = new_bundle(&lib, &key, "B", None);
    let x = add_aa(&lib, &key, &a, None, "x");
    let w = add_aa(&lib, &key, &a, None, "w");
    let z = add_aa(&lib, &key, &other, None, "z");
    save(&lib, &key, "저장");
    set_body(&lib, &key, &a, &x, "x2");
    mv(&lib, &key, &a, &x, &other, None);
    restore(&lib, &key, saved_item(&x));
    assert_eq!(ids(&lib, &key, &a), [x.clone(), w]);
    assert_eq!(ids(&lib, &key, &other), [z]);
    assert_eq!(body_title(&lib, &key, &a, &x).0, "x");
    assert_clean(&lib, &key);
    assert_sound(&data, &key);
}

#[test]
fn saved_item_moved_back_when_bundle_deleted_is_unknown_bundle() {
    let (data, lib, key) = lib_with_local();
    let a = new_bundle(&lib, &key, "A", None);
    let other = new_bundle(&lib, &key, "B", None);
    let x = add_aa(&lib, &key, &a, None, "x");
    save(&lib, &key, "저장");
    mv(&lib, &key, &a, &x, &other, None);
    edit(&lib, &key, EditOp::DeleteBundle { id: a.clone() });
    assert_refused(&data, &lib, &key, saved_item(&x), unknown_bundle(&key, &a));
    // 지운 AA도 묶음이 없으면 같다
    let (b2, ys, _) = saved_bundle(&data, &lib, &key, &["y"]);
    edit(&lib, &key, EditOp::DeleteBundle { id: b2.clone() });
    assert_refused(
        &data,
        &lib,
        &key,
        saved_item(&ys[0]),
        unknown_bundle(&key, &b2),
    );
}

#[test]
fn saved_bundle_meta() {
    let (data, lib, key) = lib_with_local();
    let f = folder(&lib, &key, "폴더", None);
    let (b, xs, _) = saved_bundle(&data, &lib, &key, &["a"]);
    edit(
        &lib,
        &key,
        EditOp::RenameBundle {
            id: b.clone(),
            title: "새 제목".into(),
        },
    );
    edit(
        &lib,
        &key,
        EditOp::MoveBundle {
            id: b.clone(),
            parent: Some(f.clone()),
        },
    );
    let n = add_aa(&lib, &key, &b, None, "새것");
    restore(&lib, &key, saved_bundle_op(&b));
    let info = lib.bundle(&key, &b).unwrap().info;
    assert_eq!(info.title, "묶음");
    assert_eq!(info.parent_id, None);
    // 항목은 건드리지 않는다
    assert_eq!(ids(&lib, &key, &b), [xs[0].clone(), n.clone()]);
    let changes = lib.pending(&key).unwrap().changes;
    assert!(
        matches!(changes.as_slice(), [ChangeView::ItemAdded { id, .. }] if *id == n),
        "{changes:?}"
    );
    assert_sound(&data, &key);
}

#[test]
fn saved_bundle_meta_restores_tags_source_and_extra() {
    let rich = parse_bundle(RICH).unwrap();
    let mut plain = rich.clone();
    plain.meta.tags.clear();
    plain.meta.source = None;
    plain.meta.extra.clear();
    plain.meta.title = "다른".into();
    let (data, lib, key, _) = with_points(vec![Box::new(move |s| s.bundles.push(rich))]);
    // 초안에 메타만 바꾼 묶음을 직접 넣는다
    {
        let store = store_of(&data, &key);
        let main = store.tip(MAIN).unwrap().unwrap();
        let mut snap = store.read_snapshot(main).unwrap();
        snap.bundles = vec![plain];
        store
            .commit_snapshot(DRAFT, &[main], &snap, &aa_app::local_signature(), "draft")
            .unwrap();
    }
    restore(&lib, &key, saved_bundle_op("b000000001"));
    assert_clean(&lib, &key);
}

#[test]
fn saved_bundle_added_is_deleted() {
    let (data, lib, key) = lib_with_local();
    let (b, _, _) = saved_bundle(&data, &lib, &key, &["a"]);
    let n = new_bundle(&lib, &key, "새 묶음", None);
    add_aa(&lib, &key, &n, None, "안의 것");
    let o = restore(&lib, &key, saved_bundle_op(&n));
    assert_eq!(o.created, None);
    assert_eq!(bundle_ids(&lib, &key, None), [b]);
    assert_clean(&lib, &key);
}

#[test]
fn saved_bundle_removed_comes_back() {
    let (data, lib, key) = lib_with_local();
    let (b, xs, _) = saved_bundle(&data, &lib, &key, &["a", "b"]);
    edit(&lib, &key, EditOp::DeleteBundle { id: b.clone() });
    let o = restore(&lib, &key, saved_bundle_op(&b));
    assert_eq!(o.created.as_deref(), Some(b.as_str()));
    assert_eq!(ids(&lib, &key, &b), xs);
    assert_clean(&lib, &key);
}

#[test]
fn saved_bundle_moved_folder_gone_keeps_folder() {
    let (data, lib, key) = lib_with_local();
    let f1 = folder(&lib, &key, "하나", None);
    let b = new_bundle(&lib, &key, "묶음", Some(&f1));
    save(&lib, &key, "저장");
    let f2 = folder(&lib, &key, "둘", None);
    edit(
        &lib,
        &key,
        EditOp::MoveBundle {
            id: b.clone(),
            parent: Some(f2.clone()),
        },
    );
    edit(&lib, &key, EditOp::DeleteFolder { id: f1.clone() });
    edit(
        &lib,
        &key,
        EditOp::RenameBundle {
            id: b.clone(),
            title: "새 제목".into(),
        },
    );
    restore(&lib, &key, saved_bundle_op(&b));
    let info = lib.bundle(&key, &b).unwrap().info;
    assert_eq!(info.title, "묶음");
    assert_eq!(info.parent_id.as_deref(), Some(f2.as_str()));
    assert_sound(&data, &key);
}

#[test]
fn saved_bundle_order() {
    let (data, lib, key) = lib_with_local();
    let (b, xs, _) = saved_bundle(&data, &lib, &key, &["a", "b", "c"]);
    let (a, bb, c) = (&xs[0], &xs[1], &xs[2]);
    mv(&lib, &key, &b, c, &b, Some(a));
    let n = created(edit(
        &lib,
        &key,
        EditOp::AddAa {
            bundle: b.clone(),
            after: Some(c.clone()),
            title: None,
            body: "n".into(),
        },
    ));
    assert_eq!(
        ids(&lib, &key, &b),
        [c.clone(), n.clone(), a.clone(), bb.clone()]
    );
    restore(
        &lib,
        &key,
        saved(SavedTarget::BundleOrder { id: b.clone() }),
    );
    assert_eq!(
        ids(&lib, &key, &b),
        [a.clone(), n.clone(), bb.clone(), c.clone()]
    );
    let changes = lib.pending(&key).unwrap().changes;
    assert!(
        matches!(changes.as_slice(), [ChangeView::ItemAdded { id, .. }] if *id == n),
        "{changes:?}"
    );
    // 이미 저장된 순서면 바뀌는 것이 없다
    let o = lib
        .restore(&key, saved(SavedTarget::BundleOrder { id: b.clone() }))
        .unwrap();
    assert!(!o.changed);
    assert_refused(
        &data,
        &lib,
        &key,
        saved(SavedTarget::BundleOrder {
            id: "zzzzzzzzzz".into(),
        }),
        unknown_bundle(&key, "zzzzzzzzzz"),
    );
    assert_sound(&data, &key);
}

#[test]
fn saved_folder_renamed_and_moved() {
    let (data, lib, key) = lib_with_local();
    let f1 = folder(&lib, &key, "하나", None);
    let f2 = folder(&lib, &key, "둘", None);
    save(&lib, &key, "저장");
    edit(
        &lib,
        &key,
        EditOp::RenameFolder {
            id: f2.clone(),
            name: "새 이름".into(),
        },
    );
    edit(
        &lib,
        &key,
        EditOp::MoveFolder {
            id: f2.clone(),
            parent: Some(f1.clone()),
        },
    );
    restore(&lib, &key, saved_folder(&f2));
    let path = lib.folder(&key, &f2).unwrap();
    assert_eq!(path.len(), 1);
    assert_eq!(path[0].name, "둘");
    assert_clean(&lib, &key);
    assert_sound(&data, &key);
}

#[test]
fn saved_folder_parent_gone_is_bad_destination() {
    let (data, lib, key) = lib_with_local();
    let f1 = folder(&lib, &key, "하나", None);
    let f2 = folder(&lib, &key, "둘", Some(&f1));
    save(&lib, &key, "저장");
    // 저장된 위 폴더가 자기 아래로 들어갔다
    edit(
        &lib,
        &key,
        EditOp::MoveFolder {
            id: f2.clone(),
            parent: None,
        },
    );
    edit(
        &lib,
        &key,
        EditOp::MoveFolder {
            id: f1.clone(),
            parent: Some(f2.clone()),
        },
    );
    assert_refused(
        &data,
        &lib,
        &key,
        saved_folder(&f2),
        AppError::BadDestination,
    );
    // 저장된 위 폴더가 없다
    edit(
        &lib,
        &key,
        EditOp::MoveFolder {
            id: f1.clone(),
            parent: None,
        },
    );
    edit(&lib, &key, EditOp::DeleteFolder { id: f1.clone() });
    assert_refused(
        &data,
        &lib,
        &key,
        saved_folder(&f2),
        AppError::BadDestination,
    );
}

#[test]
fn saved_folder_added_empty_is_deleted() {
    let (data, lib, key) = lib_with_local();
    let (b, _, _) = saved_bundle(&data, &lib, &key, &["a"]);
    let f = folder(&lib, &key, "새 폴더", None);
    let o = restore(&lib, &key, saved_folder(&f));
    assert_eq!(o.created, None);
    assert_eq!(folder_ids(&lib, &key, None), Vec::<String>::new());
    assert_eq!(bundle_ids(&lib, &key, None), [b]);
    assert_clean(&lib, &key);
}

#[test]
fn saved_folder_added_with_bundle_is_not_empty() {
    let (data, lib, key) = lib_with_local();
    save_empty(&lib, &key);
    let f = folder(&lib, &key, "새 폴더", None);
    new_bundle(&lib, &key, "안의 묶음", Some(&f));
    assert_refused(&data, &lib, &key, saved_folder(&f), AppError::NotEmpty);
    let g = folder(&lib, &key, "또 새 폴더", None);
    folder(&lib, &key, "안의 폴더", Some(&g));
    assert_refused(&data, &lib, &key, saved_folder(&g), AppError::NotEmpty);
}

/// 빈 저장소에서 서고 제목만 바꿔 저장 지점을 하나 만든다.
fn save_empty(lib: &Library, key: &str) {
    edit(
        lib,
        key,
        EditOp::SetRepoTitle {
            title: "저장된 제목".into(),
        },
    );
    save(lib, key, "저장");
}

#[test]
fn saved_folder_removed_comes_back_alone() {
    let (data, lib, key) = lib_with_local();
    let f = folder(&lib, &key, "폴더", None);
    let inner = folder(&lib, &key, "안", Some(&f));
    let b = new_bundle(&lib, &key, "묶음", Some(&f));
    save(&lib, &key, "저장");
    edit(&lib, &key, EditOp::DeleteFolder { id: f.clone() });
    let o = restore(&lib, &key, saved_folder(&f));
    assert_eq!(o.created.as_deref(), Some(f.as_str()));
    assert_eq!(folder_ids(&lib, &key, None), vec![f.clone()]);
    assert_eq!(folder_ids(&lib, &key, Some(&f)), Vec::<String>::new());
    assert_eq!(bundle_ids(&lib, &key, Some(&f)), Vec::<String>::new());
    assert!(lib.bundle(&key, &b).is_err());
    assert_sound(&data, &key);
    // 위 폴더가 지금 없으면 최상위에 되살린다
    edit(&lib, &key, EditOp::DeleteFolder { id: f.clone() });
    restore(&lib, &key, saved_folder(&inner));
    assert_eq!(folder_ids(&lib, &key, None), vec![inner.clone()]);
    assert_eq!(lib.folder(&key, &inner).unwrap()[0].parent_id, None);
    assert_sound(&data, &key);
}

#[test]
fn saved_unknown_ids() {
    let (data, lib, key) = lib_with_local();
    save_empty(&lib, &key);
    let z = "zzzzzzzzzz";
    assert_refused(
        &data,
        &lib,
        &key,
        saved_folder(z),
        AppError::UnknownFolder {
            key: key.clone(),
            folder: z.into(),
        },
    );
    assert_refused(
        &data,
        &lib,
        &key,
        saved_bundle_op(z),
        unknown_bundle(&key, z),
    );
    assert_refused(
        &data,
        &lib,
        &key,
        saved_item(z),
        AppError::UnknownEntry {
            key: key.clone(),
            bundle: String::new(),
            entry: z.into(),
        },
    );
}

#[test]
fn saved_repo_title() {
    let (_data, lib, key) = lib_with_local();
    save_empty(&lib, &key);
    edit(
        &lib,
        &key,
        EditOp::SetRepoTitle {
            title: "바꾼 제목".into(),
        },
    );
    restore(&lib, &key, saved(SavedTarget::Repo));
    let title = lib
        .repos()
        .unwrap()
        .into_iter()
        .find(|r| r.key == key)
        .unwrap()
        .title;
    assert_eq!(title, "저장된 제목");
    assert_clean(&lib, &key);
    assert!(!lib.restore(&key, saved(SavedTarget::Repo)).unwrap().changed);
}

fn target_of(row: &ChangeView) -> SavedTarget {
    match row {
        ChangeView::RepoModified => SavedTarget::Repo,
        ChangeView::FolderAdded { id, .. }
        | ChangeView::FolderRemoved { id, .. }
        | ChangeView::FolderModified { id, .. } => SavedTarget::Folder { id: id.clone() },
        ChangeView::BundleAdded { id, .. }
        | ChangeView::BundleRemoved { id, .. }
        | ChangeView::BundleModified { id, .. } => SavedTarget::Bundle { id: id.clone() },
        ChangeView::BundleReordered { id, .. } => SavedTarget::BundleOrder { id: id.clone() },
        ChangeView::ItemAdded { id, .. }
        | ChangeView::ItemRemoved { id, .. }
        | ChangeView::ItemModified { id, .. }
        | ChangeView::ItemMoved { id, .. } => SavedTarget::Item { id: id.clone() },
    }
}

/// 화면처럼 한 번에 한 줄씩 되돌린다. 매번 목록을 다시 읽고, 위에서부터 처음으로 무언가를 바꾸는 줄을
/// 되돌린다. 아직 차례가 아닌 줄(`NotEmpty`, `BadDestination`, `UnknownBundle`)과 앞의 되돌리기로 이미
/// 풀린 줄(`changed: false`, 또는 그 묶음과 함께 사라져 어느 쪽에도 없는 항목의 `UnknownEntry`)은 건너뛴다.
#[test]
fn saved_each_change_row_clears_it() {
    let (data, lib, key) = lib_with_local();
    let f = folder(&lib, &key, "폴더", None);
    let gone_folder = folder(&lib, &key, "지울 폴더", None);
    let b = new_bundle(&lib, &key, "묶음", None);
    let c = new_bundle(&lib, &key, "다른 묶음", None);
    let gone_bundle = new_bundle(&lib, &key, "지울 묶음", None);
    let xs: Vec<String> = ["a", "b", "c", "d"]
        .iter()
        .map(|body| add_aa(&lib, &key, &b, None, body))
        .collect();
    add_aa(&lib, &key, &gone_bundle, None, "지워질 것");
    save_named_title(&lib, &key);
    let point = main_tip(&data, &key);

    edit(
        &lib,
        &key,
        EditOp::SetRepoTitle {
            title: "바꾼 제목".into(),
        },
    );
    let new_folder = folder(&lib, &key, "새 폴더", None);
    let in_new = new_bundle(&lib, &key, "새 묶음", Some(&new_folder));
    add_aa(&lib, &key, &in_new, None, "새 묶음의 것");
    edit(
        &lib,
        &key,
        EditOp::RenameFolder {
            id: f.clone(),
            name: "새 이름".into(),
        },
    );
    edit(&lib, &key, EditOp::DeleteFolder { id: gone_folder });
    edit(&lib, &key, EditOp::DeleteBundle { id: gone_bundle });
    edit(
        &lib,
        &key,
        EditOp::RenameBundle {
            id: b.clone(),
            title: "새 제목".into(),
        },
    );
    mv(&lib, &key, &b, &xs[3], &b, Some(&xs[0]));
    set_body(&lib, &key, &b, &xs[0], "a2");
    set_body(&lib, &key, &b, &xs[1], "b2");
    mv(&lib, &key, &b, &xs[1], &c, None);
    delete(&lib, &key, &b, &xs[2]);
    add_aa(&lib, &key, &b, None, "새것");
    let kinds: std::collections::BTreeSet<String> = lib
        .pending(&key)
        .unwrap()
        .changes
        .iter()
        .map(|r| serde_json::to_value(r).unwrap()["kind"].to_string())
        .collect();
    // 열두 종류가 다 나온다
    assert_eq!(kinds.len(), 12, "{kinds:?}");

    let mut steps = 0;
    loop {
        let rows = lib.pending(&key).unwrap().changes;
        if rows.is_empty() {
            break;
        }
        let mut progressed = false;
        for row in &rows {
            match lib.restore(&key, saved(target_of(row))) {
                Ok(o) if o.changed => {
                    progressed = true;
                    break;
                }
                Ok(_)
                | Err(AppError::NotEmpty)
                | Err(AppError::BadDestination)
                | Err(AppError::UnknownBundle { .. })
                | Err(AppError::UnknownEntry { .. }) => {}
                Err(e) => panic!("{row:?}: {e:?}"),
            }
        }
        assert!(progressed, "더 되돌릴 수 없는 줄: {rows:?}");
        assert_sound(&data, &key);
        steps += 1;
        assert!(steps < 50);
    }
    assert!(!dirty(&lib, &key));
    assert_eq!(draft_tip(&data, &key), None);
    assert_eq!(main_tip(&data, &key), point);
    assert_eq!(ids(&lib, &key, &b), xs);
}

fn save_named_title(lib: &Library, key: &str) {
    edit(
        lib,
        key,
        EditOp::SetRepoTitle {
            title: "저장된 제목".into(),
        },
    );
    save(lib, key, "저장");
}

// ---------- Point ----------

const BROUGHT: &str = "refs/aalib/brought/고침";

fn go_back(point: Option<&str>) -> RestoreOp {
    RestoreOp::Point {
        point: point.map(Into::into),
    }
}

/// 지금 모습(초안 포함)의 트리.
fn work_tree(data: &TempDir, key: &str) -> Oid {
    let store = store_of(data, key);
    store.tree_of(working(&store)).unwrap()
}

fn tree_of(data: &TempDir, key: &str, point: &str) -> Oid {
    let store = store_of(data, key);
    store.tree_of(Oid::from_str(point).unwrap()).unwrap()
}

fn point_ids(lib: &Library, key: &str) -> Vec<String> {
    lib.history(key, None)
        .unwrap()
        .points
        .into_iter()
        .map(|p| p.id)
        .collect()
}

fn pending_len(lib: &Library, key: &str) -> usize {
    lib.pending(key).unwrap().changes.len()
}

/// 묶음 하나에 AA를 하나씩 더하며 저장 지점 A, B, C를 만든다. (묶음 ID, [A, B, C])
fn three_points(data: &TempDir, lib: &Library, key: &str) -> (String, Vec<String>) {
    let b = new_bundle(lib, key, "묶음", None);
    let mut points = Vec::new();
    for body in ["a", "b", "c"] {
        add_aa(lib, key, &b, None, body);
        save(lib, key, body);
        points.push(main_tip(data, key));
    }
    (b, points)
}

#[test]
fn revert_to_point_makes_the_tree_equal() {
    let (data, lib, key) = lib_with_local();
    let (b, ps) = three_points(&data, &lib, &key);
    add_aa(&lib, &key, &b, None, "담지 않은 것");
    let history = point_ids(&lib, &key);
    let o = restore(&lib, &key, go_back(Some(&ps[0])));
    assert!(o.dirty && o.can_undo && !o.can_redo, "{o:?}");
    assert_eq!(work_tree(&data, &key), tree_of(&data, &key, &ps[0]));
    assert_eq!(point_ids(&lib, &key), history);
    assert_eq!(main_tip(&data, &key), ps[2]);
    assert_eq!(ids(&lib, &key, &b).len(), 1);
    assert_sound(&data, &key);
}

#[test]
fn revert_to_base_drops_all_pending() {
    let (data, lib, key) = lib_with_local();
    let (b, ps) = three_points(&data, &lib, &key);
    add_aa(&lib, &key, &b, None, "d");
    set_body(&lib, &key, &b, &ids(&lib, &key, &b)[0], "바뀜");
    assert!(pending_len(&lib, &key) > 0);
    let o = restore(&lib, &key, go_back(None));
    assert!(!o.dirty && o.can_undo, "{o:?}");
    assert_eq!(pending_len(&lib, &key), 0);
    assert!(!dirty(&lib, &key));
    assert_eq!(draft_tip(&data, &key), None);
    assert_eq!(work_tree(&data, &key), tree_of(&data, &key, &ps[2]));
}

#[test]
fn revert_then_undo_brings_back_pending() {
    let (data, lib, key) = lib_with_local();
    let (b, ps) = three_points(&data, &lib, &key);
    add_aa(&lib, &key, &b, None, "d");
    set_body(&lib, &key, &b, &ids(&lib, &key, &b)[0], "바뀜");
    let tree = work_tree(&data, &key);
    let pending = pending_len(&lib, &key);
    let draft = draft_tip(&data, &key);
    restore(&lib, &key, go_back(Some(&ps[1])));
    let o = lib.undo(&key).unwrap();
    assert!(o.changed && o.dirty && o.can_redo, "{o:?}");
    assert_eq!(work_tree(&data, &key), tree);
    assert_eq!(pending_len(&lib, &key), pending);
    assert_eq!(draft_tip(&data, &key), draft);
    lib.redo(&key).unwrap();
    assert_eq!(work_tree(&data, &key), tree_of(&data, &key, &ps[1]));
}

#[test]
fn revert_drops_brought_and_undo_restores_it() {
    let (data, lib, key) = lib_with_local();
    new_bundle(&lib, &key, "처음", None);
    save(&lib, &key, "처음");
    lib.create_branch(&key, "고침", false).unwrap();
    new_bundle(&lib, &key, "내 것", None);
    lib.switch_branch(&key, "main").unwrap();
    new_bundle(&lib, &key, "기본", None);
    save(&lib, &key, "기본");
    lib.switch_branch(&key, "고침").unwrap();
    assert!(lib.bring_default(&key).unwrap().changed);
    let store = store_of(&data, &key);
    let brought = store.tip(BROUGHT).unwrap();
    assert!(brought.is_some());
    let tree = work_tree_of(&store, "고침");
    let o = restore(&lib, &key, go_back(None));
    assert!(!o.dirty && o.can_undo, "{o:?}");
    assert_eq!(store.tip(BROUGHT).unwrap(), None);
    assert_eq!(store.tip("refs/aalib/draft/고침").unwrap(), None);
    let o = lib.undo(&key).unwrap();
    assert!(o.changed && o.dirty, "{o:?}");
    assert_eq!(store.tip(BROUGHT).unwrap(), brought);
    assert_eq!(work_tree_of(&store, "고침"), tree);
}

/// 그 브랜치의 지금 모습(초안 포함)의 트리.
fn work_tree_of(store: &Store, branch: &str) -> Oid {
    let tip = store
        .tip(&format!("refs/aalib/draft/{branch}"))
        .unwrap()
        .or_else(|| store.tip(&format!("refs/heads/{branch}")).unwrap())
        .unwrap();
    store.tree_of(tip).unwrap()
}

#[test]
fn revert_same_as_now_changes_nothing() {
    let (data, lib, key) = lib_with_local();
    let (b, ps) = three_points(&data, &lib, &key);
    // 다시 실행 목록에 한 단계가 있다. 실행 취소 목록에 무엇이 들어가면 그것이 비워진다.
    add_aa(&lib, &key, &b, None, "d");
    lib.undo(&key).unwrap();
    for point in [Some(ps[2].as_str()), None] {
        let o = lib.restore(&key, go_back(point)).unwrap();
        assert!(!o.changed && !o.dirty && !o.can_undo && o.can_redo, "{o:?}");
        assert_eq!(draft_tip(&data, &key), None);
    }
}

/// 주인이 나인 연동된 저장소 `me/lib`. (원격 폴더, 데이터 폴더, 서고, 원격)
fn owned() -> (TempDir, TempDir, Library, Store) {
    aa_git::isolate_from_user_config().unwrap();
    let remotes = tempfile::tempdir().unwrap();
    let path = remotes.path().join("me/lib.git");
    std::fs::create_dir_all(&path).unwrap();
    let rs = Store::init_bare(&path).unwrap();
    rs.set_head(MAIN).unwrap();
    let snap = Snapshot {
        manifest: Manifest::new("서고"),
        folders: vec![],
        bundles: vec![parse_bundle(RICH).unwrap()],
    };
    rs.commit_snapshot(MAIN, &[], &snap, &aa_app::local_signature(), "처음")
        .unwrap();
    let data = tempfile::tempdir().unwrap();
    let root = remotes.path().to_path_buf();
    let lib = Library::open_with(
        data.path(),
        Some(aa_app::Me {
            login: "me".into(),
            id: 7,
        }),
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
    lib.subscribe("me/lib").unwrap();
    (remotes, data, lib, rs)
}

#[test]
fn revert_on_linked_repo_before_base() {
    let (_remotes, data, lib, rs) = owned();
    let key = "me/lib";
    let creds = aa_app::Credentials::new("me", 7, "unused-token");
    let mut published = Vec::new();
    for body in ["하나", "둘", "셋"] {
        add_aa(&lib, key, "b000000001", None, body);
        assert!(lib.publish(key, &creds, body).unwrap().published);
        published.push(rs.tip(MAIN).unwrap().unwrap());
    }
    let local = Store::open(&data.path().join("repos/me/lib.git")).unwrap();
    let remote_tip = rs.tip(MAIN).unwrap().unwrap();
    let head = local.tip(MAIN).unwrap();
    let history = point_ids(&lib, key);
    assert!(history.contains(&published[0].to_string()));
    restore(&lib, key, go_back(Some(&published[0].to_string())));
    assert_eq!(rs.tip(MAIN).unwrap(), Some(remote_tip));
    assert_eq!(local.tip(MAIN).unwrap(), head);
    assert_eq!(point_ids(&lib, key), history);
    assert!(pending_len(&lib, key) > 0);
    let tip = local.tip(DRAFT).unwrap().unwrap();
    assert_eq!(
        local.tree_of(tip).unwrap(),
        local.tree_of(published[0]).unwrap()
    );
    assert!(lib.publish(key, &creds, "되돌림").unwrap().published);
    let new_tip = rs.tip(MAIN).unwrap().unwrap();
    assert_eq!(rs.parents(new_tip).unwrap(), [remote_tip]);
    assert_eq!(
        rs.tree_of(new_tip).unwrap(),
        rs.tree_of(published[0]).unwrap()
    );
}

#[test]
fn revert_refused_on_read_only_branch() {
    let (_remotes, data, lib, key, point) = subscription();
    let read_only = AppError::ReadOnly { key: key.clone() };
    for op in [go_back(Some(&point)), go_back(None)] {
        assert_eq!(lib.restore(&key, op).unwrap_err(), read_only);
    }
    let store = Store::open(&data.path().join("repos/owner/name.git")).unwrap();
    assert_eq!(store.tip(DRAFT).unwrap(), None);
}

#[test]
fn revert_unknown_point_is_refused() {
    let (data, lib, key) = lib_with_local();
    let (b, _) = three_points(&data, &lib, &key);
    add_aa(&lib, &key, &b, None, "d");
    let draft = draft_tip(&data, &key).unwrap().to_string();
    for point in ["0".repeat(40), draft, "abc".into()] {
        assert_refused(
            &data,
            &lib,
            &key,
            go_back(Some(&point)),
            AppError::UnknownPoint {
                key: key.clone(),
                point: point.clone(),
            },
        );
    }
}

#[test]
fn revert_then_save_point_appends() {
    let (data, lib, key) = lib_with_local();
    let (_, ps) = three_points(&data, &lib, &key);
    restore(&lib, &key, go_back(Some(&ps[0])));
    save(&lib, &key, "D");
    let d = main_tip(&data, &key);
    let history = point_ids(&lib, &key);
    assert_eq!(
        history[..4],
        [d.clone(), ps[2].clone(), ps[1].clone(), ps[0].clone()]
    );
    assert_eq!(tree_of(&data, &key, &d), tree_of(&data, &key, &ps[0]));
    assert_clean(&lib, &key);
}

// ---------- JSON ----------

#[test]
fn restore_op_json_shape() {
    let parse = |v: serde_json::Value| serde_json::from_value::<RestoreOp>(v).unwrap();
    assert_eq!(
        parse(serde_json::json!({"kind":"item","point":"p","id":"x"})),
        item("p", "x")
    );
    assert_eq!(
        parse(serde_json::json!({"kind":"item","point":"p","id":"x","onlyMissing":true})),
        revive("p", "x")
    );
    assert_eq!(
        parse(serde_json::json!({"kind":"item","point":"p","id":"x","onlyMissing":false})),
        item("p", "x")
    );
    assert_eq!(
        parse(serde_json::json!({"kind":"bundle","point":"p","id":"b"})),
        bundle_op("p", "b")
    );
    assert_eq!(
        parse(serde_json::json!({"kind":"folder","point":"p","id":"f"})),
        folder_op("p", "f")
    );
    assert_eq!(
        parse(serde_json::json!({"kind":"saved","target":{"kind":"bundle_order","id":"b"}})),
        saved(SavedTarget::BundleOrder { id: "b".into() })
    );
    assert_eq!(
        parse(serde_json::json!({"kind":"saved","target":{"kind":"repo"}})),
        saved(SavedTarget::Repo)
    );
    assert_eq!(
        parse(serde_json::json!({"kind":"point","point":"p"})),
        go_back(Some("p"))
    );
    assert_eq!(
        parse(serde_json::json!({"kind":"point","point":null})),
        go_back(None)
    );
    for (kind, target) in [
        ("folder", SavedTarget::Folder { id: "i".into() }),
        ("bundle", SavedTarget::Bundle { id: "i".into() }),
        ("item", SavedTarget::Item { id: "i".into() }),
    ] {
        assert_eq!(
            parse(serde_json::json!({"kind":"saved","target":{"kind":kind,"id":"i"}})),
            saved(target)
        );
    }
}
