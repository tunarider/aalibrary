//! 화면이 부르는 Tauri 명령. 몸통은 `Library`를 받는 보통 함수이고, 명령은 그것을 블로킹 스레드에서 돌린다.

pub mod access;
pub mod account;
pub mod copy;
pub mod dev_profile;
pub mod inbox;
pub mod outbox;
pub mod publish;
pub mod session;
pub mod talk;

use aa_app::{
    AppError, BranchInfo, BringOutcome, BundleView, ChangeView, Children, Choice, ChoiceKey,
    ConflictView, CopyDest, CopyOutcome, CopySource, DrawerSummary, EditOp, EditOutcome,
    ExportCheck, ExportOutcome, ExportSource, FolderInfo, HistoryPage, ImportFile, ImportOutcome,
    Incoming, ItemAt, ItemInfo, Library, MoveReport, PendingView, PointDetail, Progress,
    ProposalPreview, PublishOutcome, PublishPreview, RepoInfo, RestoreOp, ReviewView, ScanResult,
    ScannedFile, SearchHit, SentProposal, Versions,
};
use aa_mlt::Encoding;
use account::{Accounts, Keychain, LoginPrompt};
use session::{Session, SessionView};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::Manager;

/// 지금 서랍의 서고는 세션이 쥔다. 서고 열기에 실패했으면 명령이 먼저 다시 열어 보고, 그래도 실패하면
/// 그 오류를 돌려준다. 그래서 시작 오류 화면의 "다시 시도"가 실제로 회복할 수 있다.
pub struct AppState(Arc<Session>);

impl AppState {
    fn new(session: Session) -> AppState {
        AppState(Arc::new(session))
    }

    fn accounts(&self) -> &Arc<Accounts> {
        self.0.accounts()
    }
}

fn internal(e: impl std::fmt::Display) -> AppError {
    AppError::Internal {
        detail: e.to_string(),
    }
}

/// 몸통을 블로킹 스레드에서 돌려 받는 동안에도 창이 멈추지 않게 한다. 몸통은 시작할 때의 서랍에만 쓴다.
async fn blocking<T, F>(state: &AppState, f: F) -> Result<T, AppError>
where
    T: Send + 'static,
    F: FnOnce(&Library) -> Result<T, AppError> + Send + 'static,
{
    let session = state.0.clone();
    // 다시 열기도 디스크를 읽으므로 블로킹 스레드에서 한다.
    tauri::async_runtime::spawn_blocking(move || {
        let lib: Arc<Library> = session.library()?;
        f(&lib)
    })
    .await
    .map_err(internal)?
}

/// 지금 서랍의 서고를 돌려준다(열기에 실패했으면 다시 열어 본다). 디스크를 읽으므로 블로킹 스레드에서 한다.
async fn library(state: &AppState) -> Result<Arc<Library>, AppError> {
    let session = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || session.library())
        .await
        .map_err(internal)?
}

/// 지금 서랍의 서고와 그 세대. 권한 확인의 간격(`Checked`)을 서랍마다 따로 세려고 세대를 알린다.
async fn drawer(state: &AppState, checked: &access::Checked) -> Result<Arc<Library>, AppError> {
    let session = state.0.clone();
    let (lib, epoch) = tauri::async_runtime::spawn_blocking(move || session.drawer())
        .await
        .map_err(internal)??;
    checked.enter(epoch);
    Ok(lib)
}

/// 세션 일(키체인, 파일, 서고 열기)도 블로킹 스레드에서 돌려 창이 멈추지 않게 한다.
async fn session_blocking<T, F>(state: &AppState, f: F) -> Result<T, AppError>
where
    T: Send + 'static,
    F: FnOnce(&Session) -> Result<T, AppError> + Send + 'static,
{
    let session = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || f(&session))
        .await
        .map_err(internal)?
}

fn do_repos(lib: &Library) -> Result<Vec<RepoInfo>, AppError> {
    lib.repos()
}

/// 등록한 저장소를 `RepoInfo`로 돌려준다.
fn do_subscribe(lib: &Library, address: &str) -> Result<RepoInfo, AppError> {
    let entry = lib.subscribe(address)?;
    lib.repo_info_of(&entry.key)
}

fn do_unsubscribe(lib: &Library, key: &str) -> Result<(), AppError> {
    lib.unsubscribe(key)
}

fn do_branches(lib: &Library, key: &str) -> Result<Vec<BranchInfo>, AppError> {
    lib.branches(key)
}

fn do_create_branch(
    lib: &Library,
    key: &str,
    name: &str,
    move_changes: bool,
) -> Result<RepoInfo, AppError> {
    lib.create_branch(key, name, move_changes)
}

fn do_switch_branch(lib: &Library, key: &str, name: &str) -> Result<RepoInfo, AppError> {
    lib.switch_branch(key, name)
}

fn do_delete_branch(lib: &Library, key: &str, name: &str) -> Result<(), AppError> {
    lib.delete_branch(key, name)
}

/// 브랜치를 지운다. 이 컴퓨터에만 있으면 여기서만 지운다. GitHub에 올라간 내 브랜치는 서고의 잠금을 잡지
/// 않은 채 GitHub(내 저장소나 내 사본)에서 먼저 지우고, 성공한 뒤에만(이미 없던 것 포함) 이 컴퓨터에서
/// 지운다. GitHub에서 실패하면 이 컴퓨터의 것은 그대로 두고 그 오류를 돌려준다. 같은 키의 게시나 보내기가
/// 돌고 있으면 `Busy`.
async fn delete_branch_anywhere(
    lib: &Arc<Library>,
    accounts: &Arc<Accounts>,
    in_flight: &copy::InFlight,
    key: &str,
    name: &str,
) -> Result<(), AppError> {
    let _busy = in_flight.begin(key)?;
    let (k, n) = (key.to_string(), name.to_string());
    let remote = publish::on_lib(lib, move |l| l.branch_remote(&k, &n)).await?;
    let (k, n) = (key.to_string(), name.to_string());
    let Some(r) = remote else {
        return publish::on_lib(lib, move |l| do_delete_branch(l, &k, &n)).await;
    };
    let creds = publish::drawer_credentials(lib, accounts).await?;
    outbox::client(accounts, &creds)
        .delete_branch(&r.owner, &r.name, &r.branch)
        .await
        .map_err(account::delete_branch_error)?;
    publish::on_lib(lib, move |l| l.delete_published_branch(&k, &n)).await
}

/// 게시된 모습으로 되돌리기: 지금 브랜치의 게시하지 않은 변경을 모두 버린다.
fn do_discard_changes(lib: &Library, key: &str) -> Result<(), AppError> {
    lib.discard_changes(key)
}

fn do_move_repo(lib: &Library, key: &str, before: Option<&str>) -> Result<(), AppError> {
    lib.move_repo(key, before)
}

fn do_bring_default(lib: &Library, key: &str) -> Result<BringOutcome, AppError> {
    lib.bring_default(key)
}

fn do_children(lib: &Library, key: &str, parent: Option<&str>) -> Result<Children, AppError> {
    lib.children(key, parent)
}

fn do_items(lib: &Library, key: &str, bundle: &str) -> Result<Vec<ItemInfo>, AppError> {
    lib.items(key, bundle)
}

fn do_bundle(lib: &Library, key: &str, bundle: &str) -> Result<BundleView, AppError> {
    lib.bundle(key, bundle)
}

fn do_folder(lib: &Library, key: &str, folder: &str) -> Result<Vec<FolderInfo>, AppError> {
    lib.folder(key, folder)
}

fn do_search(lib: &Library, query: &str, limit: usize) -> Result<Vec<SearchHit>, AppError> {
    lib.search(query, limit)
}

fn do_create_local(lib: &Library, title: &str) -> Result<RepoInfo, AppError> {
    lib.create_local(title)
}

fn do_delete_local(lib: &Library, key: &str) -> Result<(), AppError> {
    lib.delete_local(key)
}

fn do_edit(lib: &Library, key: &str, op: EditOp) -> Result<EditOutcome, AppError> {
    lib.edit(key, op)
}

fn do_undo(lib: &Library, key: &str) -> Result<EditOutcome, AppError> {
    lib.undo(key)
}

fn do_redo(lib: &Library, key: &str) -> Result<EditOutcome, AppError> {
    lib.redo(key)
}

fn do_pending(lib: &Library, key: &str) -> Result<PendingView, AppError> {
    lib.pending(key)
}

fn do_save_point(lib: &Library, key: &str, message: &str) -> Result<bool, AppError> {
    lib.save_point(key, message)
}

fn do_history(lib: &Library, key: &str, from: Option<&str>) -> Result<HistoryPage, AppError> {
    lib.history(key, from)
}

fn do_history_point(lib: &Library, key: &str, point: &str) -> Result<PointDetail, AppError> {
    lib.history_point(key, point)
}

fn do_history_item(lib: &Library, key: &str, point: &str, id: &str) -> Result<ItemAt, AppError> {
    lib.history_item(key, point, id)
}

fn do_aa_versions(lib: &Library, key: &str, id: &str) -> Result<Versions, AppError> {
    lib.aa_versions(key, id)
}

fn do_restore(lib: &Library, key: &str, op: RestoreOp) -> Result<EditOutcome, AppError> {
    lib.restore(key, op)
}

fn do_copy(
    lib: &Library,
    from_key: &str,
    source: CopySource,
    to_key: &str,
    dest: CopyDest,
) -> Result<CopyOutcome, AppError> {
    lib.copy(from_key, source, to_key, dest)
}

fn do_scan_mlt(
    lib: &Library,
    paths: &[PathBuf],
    progress: &dyn Fn(Progress),
) -> Result<ScanResult, AppError> {
    lib.scan_mlt(paths, progress)
}

fn do_rescan_mlt(lib: &Library, path: &Path, encoding: Encoding) -> Result<ScannedFile, AppError> {
    lib.rescan_mlt(path, encoding)
}

fn do_import_mlt(
    lib: &Library,
    key: &str,
    parent: Option<&str>,
    files: &[ImportFile],
    progress: &dyn Fn(Progress),
) -> Result<ImportOutcome, AppError> {
    lib.import_mlt(key, parent, files, progress)
}

fn do_check_export(
    lib: &Library,
    key: &str,
    source: &ExportSource,
    encoding: Encoding,
) -> Result<ExportCheck, AppError> {
    lib.check_export(key, source, encoding)
}

fn do_export_mlt(
    lib: &Library,
    key: &str,
    source: &ExportSource,
    dest: &Path,
    encoding: Encoding,
    progress: &dyn Fn(Progress),
) -> Result<ExportOutcome, AppError> {
    lib.export_mlt(key, source, dest, encoding, progress)
}

/// 앱을 켠 뒤 로그인한 채 처음 불렸을 때의 전체 권한 확인이 도는 한도. 넘으면 그만둔다(남은 저장소는
/// 처음 새로고침이 간격과 상관없이 확인한다).
const ACCOUNT_RECHECK_LIMIT: std::time::Duration = std::time::Duration::from_secs(5);

/// 지금 세션. 로그인한 채 처음 불렸으면 모든 저장소의 권한과 사본을 뒤에서 확인한다(`limit`까지만 돈다).
/// 확인을 기다리지 않고 세션을 돌려주므로 앱을 켜는 화면이 막히지 않는다.
/// 화면이 이 명령을 자주 부르므로 확인은 한 번만 한다.
async fn do_account(
    state: &AppState,
    checked: &access::Checked,
    limit: std::time::Duration,
) -> Result<SessionView, AppError> {
    let view = session_blocking(state, |s| s.view()).await?;
    if view.account.is_some() && checked.first_start() {
        let lib = drawer(state, checked).await?;
        let (accounts, checked) = (state.accounts().clone(), checked.clone());
        tauri::async_runtime::spawn(async move {
            let _ =
                tokio::time::timeout(limit, access::recheck_all(&lib, &accounts, &checked)).await;
        });
    }
    Ok(view)
}

/// 지금 세션. 로그인한 계정과 서랍이 어긋나 있으면 계정의 서랍으로 맞춘다.
#[tauri::command]
async fn account(
    state: tauri::State<'_, AppState>,
    checked: tauri::State<'_, access::Checked>,
) -> Result<SessionView, AppError> {
    do_account(&state, &checked, ACCOUNT_RECHECK_LIMIT).await
}

#[tauri::command]
async fn login_start(state: tauri::State<'_, AppState>) -> Result<LoginPrompt, AppError> {
    state.accounts().login_start().await
}

/// 승인을 기다린다. 로그인이 끝나면 계정의 서랍으로 바꾼다.
#[tauri::command]
async fn login_wait(state: tauri::State<'_, AppState>) -> Result<SessionView, AppError> {
    let account = state.accounts().login_wait(tokio::time::sleep).await?;
    session_blocking(&state, move |s| s.on_login(&account)).await
}

/// 잠금이나 키체인을 쓰지 않고 세대만 올리므로 바로 돌아온다.
#[tauri::command]
async fn login_cancel(state: tauri::State<'_, AppState>) -> Result<(), AppError> {
    state.accounts().login_cancel();
    Ok(())
}

/// 로그아웃하고 로그인 안 함 서랍으로 바꾼다. `delete_drawer`면 계정의 서랍을 지운다(쓰는 중이면 `drawer_busy`).
#[tauri::command]
async fn logout(
    state: tauri::State<'_, AppState>,
    delete_drawer: bool,
) -> Result<SessionView, AppError> {
    session_blocking(&state, move |s| s.logout(delete_drawer)).await
}

/// 지금 서랍을 지우면 잃는 것의 수.
#[tauri::command]
async fn drawer_summary(state: tauri::State<'_, AppState>) -> Result<DrawerSummary, AppError> {
    blocking(&state, |lib| lib.drawer_summary()).await
}

/// 로그인 안 함 서랍의 저장소를 지금(계정의) 서랍으로 옮긴다. `keys`가 없으면 전부.
#[tauri::command]
async fn move_anon_repos(
    state: tauri::State<'_, AppState>,
    keys: Option<Vec<String>>,
) -> Result<MoveReport, AppError> {
    session_blocking(&state, move |s| s.move_from_anon(keys)).await
}

/// `https://github.com/`의 주소만 브라우저로 연다.
#[tauri::command]
async fn open_external(app: tauri::AppHandle, url: String) -> Result<(), AppError> {
    account::check_external(&url)?;
    tauri_plugin_opener::OpenerExt::opener(&app)
        .open_url(url, None::<&str>)
        .map_err(|_| internal("open"))
}

#[tauri::command]
async fn repos(state: tauri::State<'_, AppState>) -> Result<Vec<RepoInfo>, AppError> {
    blocking(&state, do_repos).await
}

/// 등록한 뒤 로그인해 있으면 그 저장소의 권한과 사본을 확인한다.
#[tauri::command]
async fn subscribe(
    state: tauri::State<'_, AppState>,
    checked: tauri::State<'_, access::Checked>,
    address: String,
) -> Result<RepoInfo, AppError> {
    let lib = drawer(&state, &checked).await?;
    access::subscribe(&lib, state.accounts(), &checked, &address).await
}

/// `can_start` 뒤에 화면이 부른다.
#[tauri::command]
async fn start_here(
    state: tauri::State<'_, AppState>,
    address: String,
) -> Result<RepoInfo, AppError> {
    access::start_here(&library(&state).await?, state.accounts(), &address).await
}

#[tauri::command]
async fn start_empty(state: tauri::State<'_, AppState>, key: String) -> Result<RepoInfo, AppError> {
    access::start_empty(&library(&state).await?, state.accounts(), &key).await
}

#[tauri::command]
async fn unsubscribe(state: tauri::State<'_, AppState>, key: String) -> Result<(), AppError> {
    blocking(&state, move |lib| do_unsubscribe(lib, &key)).await
}

/// `manual`은 사람이 누른 새로고침(권한 확인의 간격을 지키지 않는다). 없으면 자동 새로고침.
#[tauri::command]
async fn refresh(
    state: tauri::State<'_, AppState>,
    checked: tauri::State<'_, access::Checked>,
    key: String,
    manual: Option<bool>,
) -> Result<access::RefreshResult, AppError> {
    let lib = drawer(&state, &checked).await?;
    access::refresh(
        &lib,
        state.accounts(),
        &checked,
        &key,
        manual.unwrap_or(false),
    )
    .await
}

#[tauri::command]
async fn branches(
    state: tauri::State<'_, AppState>,
    key: String,
) -> Result<Vec<BranchInfo>, AppError> {
    blocking(&state, move |lib| do_branches(lib, &key)).await
}

#[tauri::command]
async fn create_branch(
    state: tauri::State<'_, AppState>,
    key: String,
    name: String,
    move_changes: bool,
) -> Result<RepoInfo, AppError> {
    blocking(&state, move |lib| {
        do_create_branch(lib, &key, &name, move_changes)
    })
    .await
}

#[tauri::command]
async fn switch_branch(
    state: tauri::State<'_, AppState>,
    key: String,
    name: String,
) -> Result<RepoInfo, AppError> {
    blocking(&state, move |lib| do_switch_branch(lib, &key, &name)).await
}

#[tauri::command]
async fn delete_branch(
    state: tauri::State<'_, AppState>,
    in_flight: tauri::State<'_, copy::InFlight>,
    key: String,
    name: String,
) -> Result<(), AppError> {
    delete_branch_anywhere(
        &library(&state).await?,
        state.accounts(),
        &in_flight,
        &key,
        &name,
    )
    .await
}

/// 게시된 모습으로 되돌리기.
#[tauri::command]
async fn discard_changes(state: tauri::State<'_, AppState>, key: String) -> Result<(), AppError> {
    blocking(&state, move |lib| do_discard_changes(lib, &key)).await
}

/// 목록에서 `key`를 `before`의 앞으로 옮긴다. `before`가 없으면 맨 뒤.
#[tauri::command]
async fn move_repo(
    state: tauri::State<'_, AppState>,
    key: String,
    before: Option<String>,
) -> Result<(), AppError> {
    blocking(&state, move |lib| {
        do_move_repo(lib, &key, before.as_deref())
    })
    .await
}

/// 기본 브랜치의 변경 가져오기.
#[tauri::command]
async fn bring_default(
    state: tauri::State<'_, AppState>,
    key: String,
) -> Result<BringOutcome, AppError> {
    blocking(&state, move |lib| do_bring_default(lib, &key)).await
}

#[tauri::command]
async fn children(
    state: tauri::State<'_, AppState>,
    key: String,
    parent: Option<String>,
) -> Result<Children, AppError> {
    blocking(&state, move |lib| do_children(lib, &key, parent.as_deref())).await
}

#[tauri::command]
async fn items(
    state: tauri::State<'_, AppState>,
    key: String,
    bundle: String,
) -> Result<Vec<ItemInfo>, AppError> {
    blocking(&state, move |lib| do_items(lib, &key, &bundle)).await
}

#[tauri::command]
async fn bundle(
    state: tauri::State<'_, AppState>,
    key: String,
    bundle: String,
) -> Result<BundleView, AppError> {
    blocking(&state, move |lib| do_bundle(lib, &key, &bundle)).await
}

#[tauri::command]
async fn folder(
    state: tauri::State<'_, AppState>,
    key: String,
    folder: String,
) -> Result<Vec<FolderInfo>, AppError> {
    blocking(&state, move |lib| do_folder(lib, &key, &folder)).await
}

#[tauri::command]
async fn search(
    state: tauri::State<'_, AppState>,
    query: String,
    limit: usize,
) -> Result<Vec<SearchHit>, AppError> {
    blocking(&state, move |lib| do_search(lib, &query, limit)).await
}

#[tauri::command]
async fn create_local(
    state: tauri::State<'_, AppState>,
    title: String,
) -> Result<RepoInfo, AppError> {
    blocking(&state, move |lib| do_create_local(lib, &title)).await
}

#[tauri::command]
async fn delete_local(state: tauri::State<'_, AppState>, key: String) -> Result<(), AppError> {
    blocking(&state, move |lib| do_delete_local(lib, &key)).await
}

#[tauri::command]
async fn edit(
    state: tauri::State<'_, AppState>,
    key: String,
    op: EditOp,
) -> Result<EditOutcome, AppError> {
    blocking(&state, move |lib| do_edit(lib, &key, op)).await
}

#[tauri::command]
async fn undo(state: tauri::State<'_, AppState>, key: String) -> Result<EditOutcome, AppError> {
    blocking(&state, move |lib| do_undo(lib, &key)).await
}

#[tauri::command]
async fn redo(state: tauri::State<'_, AppState>, key: String) -> Result<EditOutcome, AppError> {
    blocking(&state, move |lib| do_redo(lib, &key)).await
}

#[tauri::command]
async fn pending(state: tauri::State<'_, AppState>, key: String) -> Result<PendingView, AppError> {
    blocking(&state, move |lib| do_pending(lib, &key)).await
}

#[tauri::command]
async fn save_point(
    state: tauri::State<'_, AppState>,
    key: String,
    message: String,
) -> Result<bool, AppError> {
    blocking(&state, move |lib| do_save_point(lib, &key, &message)).await
}

#[tauri::command]
async fn history(
    state: tauri::State<'_, AppState>,
    key: String,
    from: Option<String>,
) -> Result<HistoryPage, AppError> {
    blocking(&state, move |lib| do_history(lib, &key, from.as_deref())).await
}

#[tauri::command]
async fn history_point(
    state: tauri::State<'_, AppState>,
    key: String,
    point: String,
) -> Result<PointDetail, AppError> {
    blocking(&state, move |lib| do_history_point(lib, &key, &point)).await
}

#[tauri::command]
async fn history_item(
    state: tauri::State<'_, AppState>,
    key: String,
    point: String,
    id: String,
) -> Result<ItemAt, AppError> {
    blocking(&state, move |lib| do_history_item(lib, &key, &point, &id)).await
}

#[tauri::command]
async fn aa_versions(
    state: tauri::State<'_, AppState>,
    key: String,
    id: String,
) -> Result<Versions, AppError> {
    blocking(&state, move |lib| do_aa_versions(lib, &key, &id)).await
}

#[tauri::command]
async fn restore(
    state: tauri::State<'_, AppState>,
    key: String,
    op: RestoreOp,
) -> Result<EditOutcome, AppError> {
    blocking(&state, move |lib| do_restore(lib, &key, op)).await
}

#[tauri::command]
async fn copy(
    state: tauri::State<'_, AppState>,
    from_key: String,
    source: CopySource,
    to_key: String,
    dest: CopyDest,
) -> Result<CopyOutcome, AppError> {
    blocking(&state, move |lib| {
        do_copy(lib, &from_key, source, &to_key, dest)
    })
    .await
}

/// 진행은 `on_progress` 채널로 흘려보낸다. 화면이 닫혀 보내지 못해도 작업은 계속한다.
#[tauri::command]
async fn scan_mlt(
    state: tauri::State<'_, AppState>,
    paths: Vec<PathBuf>,
    on_progress: tauri::ipc::Channel<Progress>,
) -> Result<ScanResult, AppError> {
    blocking(&state, move |lib| {
        do_scan_mlt(lib, &paths, &|p| {
            let _ = on_progress.send(p);
        })
    })
    .await
}

#[tauri::command]
async fn rescan_mlt(
    state: tauri::State<'_, AppState>,
    path: PathBuf,
    encoding: Encoding,
) -> Result<ScannedFile, AppError> {
    blocking(&state, move |lib| do_rescan_mlt(lib, &path, encoding)).await
}

#[tauri::command]
async fn import_mlt(
    state: tauri::State<'_, AppState>,
    key: String,
    parent: Option<String>,
    files: Vec<ImportFile>,
    on_progress: tauri::ipc::Channel<Progress>,
) -> Result<ImportOutcome, AppError> {
    blocking(&state, move |lib| {
        do_import_mlt(lib, &key, parent.as_deref(), &files, &|p| {
            let _ = on_progress.send(p);
        })
    })
    .await
}

#[tauri::command]
async fn check_export(
    state: tauri::State<'_, AppState>,
    key: String,
    source: ExportSource,
    encoding: Encoding,
) -> Result<ExportCheck, AppError> {
    blocking(&state, move |lib| {
        do_check_export(lib, &key, &source, encoding)
    })
    .await
}

#[tauri::command]
async fn export_mlt(
    state: tauri::State<'_, AppState>,
    key: String,
    source: ExportSource,
    dest: PathBuf,
    encoding: Encoding,
    on_progress: tauri::ipc::Channel<Progress>,
) -> Result<ExportOutcome, AppError> {
    blocking(&state, move |lib| {
        do_export_mlt(lib, &key, &source, &dest, encoding, &|p| {
            let _ = on_progress.send(p);
        })
    })
    .await
}

#[tauri::command]
async fn publish_preview(
    state: tauri::State<'_, AppState>,
    key: String,
) -> Result<PublishPreview, AppError> {
    publish::do_publish_preview(&library(&state).await?, &key).await
}

/// 올라갈 곳이 내 사본인데 사본이 없으면 `allow_copy`일 때만 만든다(아니면 `copy_needed`).
/// `branch`는 화면이 보여 준 브랜치다(다르면 `branch_changed`).
#[tauri::command]
async fn publish(
    state: tauri::State<'_, AppState>,
    in_flight: tauri::State<'_, copy::InFlight>,
    key: String,
    branch: String,
    message: String,
    allow_copy: bool,
) -> Result<PublishOutcome, AppError> {
    publish::do_publish(
        &library(&state).await?,
        state.accounts(),
        &in_flight,
        &key,
        &branch,
        &message,
        allow_copy,
        copy::COPY_WAIT,
    )
    .await
}

#[tauri::command]
async fn first_publish_check(
    state: tauri::State<'_, AppState>,
    key: String,
) -> Result<aa_app::FirstPublishCheck, AppError> {
    publish::do_first_publish_check(&library(&state).await?, &key).await
}

#[tauri::command]
async fn first_publish(
    state: tauri::State<'_, AppState>,
    key: String,
    name: String,
    pending_message: String,
) -> Result<RepoInfo, AppError> {
    publish::do_first_publish(
        &library(&state).await?,
        state.accounts(),
        &key,
        &name,
        &pending_message,
    )
    .await
}

#[tauri::command]
async fn proposal_preview(
    state: tauri::State<'_, AppState>,
    key: String,
) -> Result<ProposalPreview, AppError> {
    outbox::preview(&library(&state).await?, &key).await
}

/// 지금 브랜치를 게시한 뒤 제안으로 보낸다. 사본이 없으면 `allow_copy`일 때만 만든다(아니면 `copy_needed`).
#[tauri::command]
async fn send_proposal(
    state: tauri::State<'_, AppState>,
    in_flight: tauri::State<'_, copy::InFlight>,
    key: String,
    branch: String,
    message: String,
    allow_copy: bool,
) -> Result<SentProposal, AppError> {
    outbox::send(
        &library(&state).await?,
        state.accounts(),
        &in_flight,
        &key,
        &branch,
        &message,
        allow_copy,
        copy::COPY_WAIT,
    )
    .await
}

#[tauri::command]
async fn withdraw_proposal(
    state: tauri::State<'_, AppState>,
    in_flight: tauri::State<'_, copy::InFlight>,
    key: String,
    branch: String,
) -> Result<SentProposal, AppError> {
    outbox::withdraw(
        &library(&state).await?,
        state.accounts(),
        &in_flight,
        &key,
        &branch,
    )
    .await
}

/// 보낸 제안의 기록(보낸 때의 역순).
#[tauri::command]
async fn sent_proposals(state: tauri::State<'_, AppState>) -> Result<Vec<SentProposal>, AppError> {
    blocking(&state, |lib| Ok(lib.sent())).await
}

#[tauri::command]
async fn sent_overlap(
    state: tauri::State<'_, AppState>,
    key: String,
    branch: String,
) -> Result<Vec<ConflictView>, AppError> {
    blocking(&state, move |lib| lib.sent_overlap(&key, &branch)).await
}

/// 기다리는 제안의 결과를 확인한다. 이번에 결과가 새로 나온 것만 돌려준다. `key`가 없으면 전부.
#[tauri::command]
async fn check_sent(
    state: tauri::State<'_, AppState>,
    key: Option<String>,
) -> Result<Vec<SentProposal>, AppError> {
    outbox::check(&library(&state).await?, state.accounts(), key.as_deref()).await
}

/// 받은 제안의 마지막 목록.
#[tauri::command]
async fn inbox(state: tauri::State<'_, AppState>, key: String) -> Result<Vec<Incoming>, AppError> {
    blocking(&state, move |lib| Ok(lib.inbox(&key))).await
}

/// 받은 제안의 내용을 받아 검토를 연다.
#[tauri::command]
async fn review_open(
    state: tauri::State<'_, AppState>,
    key: String,
    number: u64,
) -> Result<ReviewView, AppError> {
    inbox::open(&library(&state).await?, state.accounts(), &key, number).await
}

#[tauri::command]
async fn review(
    state: tauri::State<'_, AppState>,
    key: String,
    number: u64,
    choices: Vec<Choice>,
) -> Result<ReviewView, AppError> {
    blocking(&state, move |lib| lib.review(&key, number, &choices)).await
}

#[tauri::command]
async fn review_changes(
    state: tauri::State<'_, AppState>,
    key: String,
    number: u64,
    choices: Vec<Choice>,
    group: String,
) -> Result<Vec<ChangeView>, AppError> {
    blocking(&state, move |lib| {
        lib.review_changes(&key, number, &choices, &group)
    })
    .await
}

#[tauri::command]
async fn review_item(
    state: tauri::State<'_, AppState>,
    key: String,
    number: u64,
    choices: Vec<Choice>,
    bundle: String,
    id: String,
) -> Result<ItemAt, AppError> {
    blocking(&state, move |lib| {
        lib.review_item(&key, number, &choices, &bundle, &id)
    })
    .await
}

/// 검토한 제안(끝 `head`, 본 겹침 `seen`)을 고른 해결로 수락한다. `reply`가 비지 않았으면 답변을 남긴다.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
async fn accept_proposal(
    state: tauri::State<'_, AppState>,
    checked: tauri::State<'_, access::Checked>,
    in_flight: tauri::State<'_, copy::InFlight>,
    key: String,
    number: u64,
    head: String,
    seen: Vec<ChoiceKey>,
    choices: Vec<Choice>,
    reply: String,
) -> Result<inbox::AcceptResult, AppError> {
    let lib = drawer(&state, &checked).await?;
    inbox::accept(
        &lib,
        state.accounts(),
        &checked,
        &in_flight,
        &key,
        number,
        &head,
        seen,
        choices,
        &reply,
    )
    .await
}

#[tauri::command]
async fn decline_proposal(
    state: tauri::State<'_, AppState>,
    in_flight: tauri::State<'_, copy::InFlight>,
    key: String,
    number: u64,
    reply: String,
) -> Result<inbox::DeclineResult, AppError> {
    inbox::decline(
        &library(&state).await?,
        state.accounts(),
        &in_flight,
        &key,
        number,
        &reply,
    )
    .await
}

/// 제안(내가 보냈거나 이 저장소가 받은 것)에 오간 말.
#[tauri::command]
async fn proposal_comments(
    state: tauri::State<'_, AppState>,
    key: String,
    number: u64,
) -> Result<Vec<talk::Comment>, AppError> {
    talk::comments(&library(&state).await?, state.accounts(), &key, number).await
}

/// 내가 보낸 제안과 받은 제안마다 남이 마지막으로 남긴 댓글.
#[tauri::command]
async fn proposal_activity(
    state: tauri::State<'_, AppState>,
) -> Result<Vec<talk::Activity>, AppError> {
    talk::activity(&library(&state).await?, state.accounts()).await
}

/// 제안에 댓글을 남기고 다시 읽은 말을 돌려준다.
#[tauri::command]
async fn add_proposal_comment(
    state: tauri::State<'_, AppState>,
    key: String,
    number: u64,
    body: String,
) -> Result<Vec<talk::Comment>, AppError> {
    talk::add(
        &library(&state).await?,
        state.accounts(),
        &key,
        number,
        &body,
    )
    .await
}

/// 데이터 폴더의 전역 설정(`settings.json`).
#[tauri::command]
async fn get_settings(state: tauri::State<'_, AppState>) -> Result<serde_json::Value, AppError> {
    session_blocking(&state, |s| s.settings()).await
}

#[tauri::command]
async fn set_settings(
    state: tauri::State<'_, AppState>,
    value: serde_json::Value,
) -> Result<(), AppError> {
    session_blocking(&state, move |s| s.set_settings(&value)).await
}

/// 지금 서랍의 화면 상태(`view.json`).
#[tauri::command]
async fn get_view(state: tauri::State<'_, AppState>) -> Result<serde_json::Value, AppError> {
    blocking(&state, |lib| lib.view_state()).await
}

#[tauri::command]
async fn set_view(
    state: tauri::State<'_, AppState>,
    value: serde_json::Value,
) -> Result<(), AppError> {
    blocking(&state, move |lib| lib.set_view_state(&value)).await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut ctx = tauri::generate_context!();
    // 개발 빌드에서만: AALIB_PROFILE이 있으면 식별자를 바꿔 자료 폴더와 한 번만 뜨기를 나눈다.
    let profile =
        match dev_profile::dev_profile(std::env::var("AALIB_PROFILE").ok(), cfg!(debug_assertions))
        {
            Ok(p) => p,
            Err(reason) => {
                eprintln!("{reason}");
                std::process::exit(2);
            }
        };
    if let Some(p) = profile.as_deref() {
        ctx.config_mut().identifier =
            dev_profile::identifier_for(&ctx.config().identifier, Some(p));
    }
    let keychain_account = dev_profile::keychain_account(profile.as_deref());
    tauri::Builder::default()
        // 문서가 요구하는 대로 가장 먼저 등록한다. 두 번째로 켜면 떠 있는 창을 앞으로 가져온다.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(move |app| {
            // 사용자의 git 설정을 읽지 않게 한다(열기에서도 부르지만 순서를 드러내 둔다).
            aa_git::isolate_from_user_config().map_err(internal)?;
            let dir = app.path().app_data_dir().map_err(internal);
            let accounts = Accounts::with_data_dir(
                dir.clone(),
                Box::new(Keychain::new(keychain_account)),
                aa_github::Endpoints::default(),
                option_env!("AALIB_CLIENT_ID").map(String::from),
            );
            app.manage(AppState::new(Session::open(dir, Arc::new(accounts), None)));
            app.manage(copy::InFlight::default());
            app.manage(access::Checked::new());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            repos,
            subscribe,
            start_here,
            start_empty,
            unsubscribe,
            refresh,
            branches,
            create_branch,
            switch_branch,
            delete_branch,
            discard_changes,
            move_repo,
            bring_default,
            children,
            items,
            bundle,
            folder,
            search,
            create_local,
            delete_local,
            edit,
            undo,
            redo,
            pending,
            save_point,
            history,
            history_point,
            history_item,
            aa_versions,
            restore,
            copy,
            scan_mlt,
            rescan_mlt,
            import_mlt,
            check_export,
            export_mlt,
            get_settings,
            set_settings,
            get_view,
            set_view,
            account,
            login_start,
            login_wait,
            login_cancel,
            logout,
            drawer_summary,
            move_anon_repos,
            open_external,
            publish_preview,
            publish,
            first_publish_check,
            first_publish,
            proposal_preview,
            send_proposal,
            withdraw_proposal,
            sent_proposals,
            sent_overlap,
            check_sent,
            inbox,
            review_open,
            review,
            review_changes,
            review_item,
            accept_proposal,
            decline_proposal,
            proposal_comments,
            proposal_activity,
            add_proposal_comment
        ])
        .run(ctx)
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::Mutex;

    fn open() -> (tempfile::TempDir, Library) {
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open(dir.path(), None).unwrap();
        (dir, lib)
    }

    #[test]
    fn repos_starts_empty() {
        let (_dir, lib) = open();
        assert!(do_repos(&lib).unwrap().is_empty());
    }

    #[test]
    fn bad_address_serializes_as_code() {
        let (_dir, lib) = open();
        let err = do_subscribe(&lib, "없는 주소 형식").unwrap_err();
        assert_eq!(
            serde_json::to_value(&err).unwrap(),
            json!({"code":"bad_address"})
        );
    }

    #[test]
    fn edit_takes_op_json_and_returns_outcome() {
        let (_dir, lib) = open();
        let key = do_create_local(&lib, "내 AA").unwrap().key;
        let op: EditOp =
            serde_json::from_value(json!({"op":"create_bundle","parent":null,"title":"묶음"}))
                .unwrap();
        let out = do_edit(&lib, &key, op).unwrap();
        let v = serde_json::to_value(&out).unwrap();
        assert_eq!(v["changed"], true);
        assert_eq!(v["dirty"], true);
        assert_eq!(v["canUndo"], true);
        let bundle = v["created"].as_str().unwrap().to_string();
        let op: EditOp = serde_json::from_value(
            json!({"op":"add_aa","bundle":bundle,"after":null,"title":null,"body":"x"}),
        )
        .unwrap();
        assert!(do_edit(&lib, &key, op).unwrap().changed);
        assert_eq!(do_pending(&lib, &key).unwrap().summary.aa_added, 1);
        assert!(do_save_point(&lib, &key, "AA 1개 추가").unwrap());
        assert!(!do_undo(&lib, &key).unwrap().changed);
        do_delete_local(&lib, &key).unwrap();
    }

    #[test]
    fn edit_on_subscription_serializes_read_only() {
        // 구독할 원격: 다른 데이터 폴더에 만든 로컬 저장소의 폴더를 그대로 쓴다(네트워크 없음)
        let origin_dir = tempfile::tempdir().unwrap();
        let origin = Library::open(origin_dir.path(), None).unwrap();
        let id = origin
            .create_local("원격")
            .unwrap()
            .key
            .strip_prefix("@local/")
            .unwrap()
            .to_string();
        let remote = origin_dir.path().join(format!("repos/@local/{id}.git"));
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open_with(
            dir.path(),
            None,
            Box::new(move |_| format!("file://{}", remote.display())),
        )
        .unwrap();
        let key = do_subscribe(&lib, "tester/sample").unwrap().key;

        let err = do_edit(&lib, &key, EditOp::SetRepoTitle { title: "x".into() }).unwrap_err();
        assert_eq!(err, AppError::ReadOnly { key: key.clone() });
        assert_eq!(
            serde_json::to_value(&err).unwrap(),
            json!({"code":"read_only","key":key})
        );
        // 목록에 없는 키는 unknown_repo다.
        let err = do_edit(&lib, "a/b", EditOp::SetRepoTitle { title: "x".into() }).unwrap_err();
        assert_eq!(err, AppError::UnknownRepo { key: "a/b".into() });
    }

    #[test]
    fn copy_takes_json_shape_and_returns_outcome() {
        let (_dir, lib) = open();
        let key = do_create_local(&lib, "내 AA").unwrap().key;
        let op: EditOp =
            serde_json::from_value(json!({"op":"create_bundle","parent":null,"title":"묶음"}))
                .unwrap();
        let bundle = do_edit(&lib, &key, op).unwrap().created.unwrap();
        let source: CopySource =
            serde_json::from_value(json!({"kind":"bundle","id":bundle})).unwrap();
        let dest: CopyDest =
            serde_json::from_value(json!({"kind":"folder","parent":null,"name":"사본"})).unwrap();
        let out = do_copy(&lib, &key, source, &key, dest).unwrap();
        let v = serde_json::to_value(&out).unwrap();
        assert_eq!(v["changed"], true);
        assert_eq!(v["canUndo"], true);
        assert_eq!(v["bundles"][0]["from"], json!(bundle));
        assert_eq!(v["bundles"][0]["to"], v["created"][0]);
        // 받는 곳과 놓는 방식이 맞지 않으면 bad_destination
        let source: CopySource =
            serde_json::from_value(json!({"kind":"bundle","id":bundle})).unwrap();
        let dest: CopyDest =
            serde_json::from_value(json!({"kind":"bundle","bundle":bundle,"before":null})).unwrap();
        let err = do_copy(&lib, &key, source, &key, dest).unwrap_err();
        assert_eq!(
            serde_json::to_value(&err).unwrap(),
            json!({"code":"bad_destination"})
        );
    }

    #[test]
    fn copy_into_subscription_serializes_read_only() {
        let origin_dir = tempfile::tempdir().unwrap();
        let origin = Library::open(origin_dir.path(), None).unwrap();
        let id = origin
            .create_local("원격")
            .unwrap()
            .key
            .strip_prefix("@local/")
            .unwrap()
            .to_string();
        let remote = origin_dir.path().join(format!("repos/@local/{id}.git"));
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open_with(
            dir.path(),
            None,
            Box::new(move |_| format!("file://{}", remote.display())),
        )
        .unwrap();
        let key = do_subscribe(&lib, "tester/sample").unwrap().key;
        let local = do_create_local(&lib, "내 AA").unwrap().key;
        let source: CopySource =
            serde_json::from_value(json!({"kind":"bundle","id":"zzzzzzzzzz"})).unwrap();
        let dest: CopyDest =
            serde_json::from_value(json!({"kind":"folder","parent":null,"name":null})).unwrap();
        let err = do_copy(&lib, &local, source, &key, dest).unwrap_err();
        assert_eq!(
            serde_json::to_value(&err).unwrap(),
            json!({"code":"read_only","key":key})
        );
    }

    /// 구독한 저장소가 있는 서고(네트워크 없음: 다른 데이터 폴더의 로컬 저장소를 원격으로 쓴다).
    fn lib_with_subscription() -> (tempfile::TempDir, tempfile::TempDir, Library, String) {
        let origin_dir = tempfile::tempdir().unwrap();
        let origin = Library::open(origin_dir.path(), None).unwrap();
        let id = origin
            .create_local("원격")
            .unwrap()
            .key
            .strip_prefix("@local/")
            .unwrap()
            .to_string();
        let remote = origin_dir.path().join(format!("repos/@local/{id}.git"));
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open_with(
            dir.path(),
            None,
            Box::new(move |_| format!("file://{}", remote.display())),
        )
        .unwrap();
        let key = do_subscribe(&lib, "tester/sample").unwrap().key;
        (origin_dir, dir, lib, key)
    }

    #[test]
    fn import_mlt_takes_json_shape_and_returns_outcome() {
        let (_dir, lib) = open();
        let key = do_create_local(&lib, "내 AA").unwrap().key;
        let files_dir = tempfile::tempdir().unwrap();
        let path = files_dir.path().join("a.mlt");
        // Shift_JIS로 쓴 "あ"
        std::fs::write(&path, [0x82, 0xA0]).unwrap();
        let files: Vec<ImportFile> = serde_json::from_value(json!([{
            "path": path.to_str().unwrap(),
            "folders": ["위"],
            "title": "제목",
            "encoding": "shift_jis"
        }]))
        .unwrap();
        let seen = Mutex::new(Vec::new());
        let out =
            do_import_mlt(&lib, &key, None, &files, &|p| seen.lock().unwrap().push(p)).unwrap();
        let v = serde_json::to_value(&out).unwrap();
        assert_eq!(v["folders"], 1);
        assert_eq!(v["bundles"], 1);
        assert_eq!(v["aas"], 1);
        assert_eq!(v["changed"], true);
        assert_eq!(v["canUndo"], true);
        assert_eq!(v["skipped"], json!([]));
        let bundle = v["first"].as_str().unwrap();
        match lib.bundle(&key, bundle).unwrap().entries.remove(0) {
            aa_app::EntryView::Aa { body, .. } => assert_eq!(body, "あ"),
            _ => panic!("AA여야 한다"),
        }
        assert_eq!(
            seen.lock().unwrap().last().copied().map(|p| p.done),
            Some(1)
        );
    }

    #[test]
    fn scan_mlt_serializes_camel_case() {
        let (_dir, lib) = open();
        let files_dir = tempfile::tempdir().unwrap();
        let path = files_dir.path().join("a.mlt");
        std::fs::write(&path, "하나\n[SPLIT]\n둘").unwrap();
        let out = do_scan_mlt(&lib, std::slice::from_ref(&path), &|_| {}).unwrap();
        let v = serde_json::to_value(&out).unwrap();
        assert_eq!(v["files"][0]["aaCount"], 2);
        assert_eq!(v["files"][0]["encoding"], "utf8");
        assert_eq!(v["skipped"], json!([]));
        let again = do_rescan_mlt(&lib, &path, aa_mlt::Encoding::Utf8).unwrap();
        assert_eq!(serde_json::to_value(&again).unwrap()["aaCount"], 2);
    }

    #[test]
    fn export_mlt_takes_repo_source_json() {
        let (_dir, lib) = open();
        let key = do_create_local(&lib, "내 AA").unwrap().key;
        let bundle = do_edit(
            &lib,
            &key,
            serde_json::from_value(json!({"op":"create_bundle","parent":null,"title":"묶음"}))
                .unwrap(),
        )
        .unwrap()
        .created
        .unwrap();
        do_edit(
            &lib,
            &key,
            serde_json::from_value(
                json!({"op":"add_aa","bundle":bundle,"after":null,"title":null,"body":"x"}),
            )
            .unwrap(),
        )
        .unwrap();
        let source: ExportSource = serde_json::from_value(json!({"kind":"repo"})).unwrap();
        let out_dir = tempfile::tempdir().unwrap();
        let check = do_check_export(&lib, &key, &source, aa_mlt::Encoding::ShiftJis).unwrap();
        assert_eq!(
            serde_json::to_value(&check).unwrap(),
            json!({"bundles":1,"aas":1,"unmappable":[]})
        );
        let out = do_export_mlt(
            &lib,
            &key,
            &source,
            out_dir.path(),
            aa_mlt::Encoding::Utf8,
            &|_| {},
        )
        .unwrap();
        let v = serde_json::to_value(&out).unwrap();
        assert_eq!(v["files"], 1);
        let root = out_dir.path().join("내 AA");
        assert_eq!(v["root"], root.to_str().unwrap());
        assert_eq!(
            std::fs::read_to_string(root.join("묶음.mlt")).unwrap(),
            "x\r\n"
        );
    }

    #[test]
    fn import_mlt_into_subscription_serializes_read_only() {
        let (_o, _d, lib, key) = lib_with_subscription();
        let err = do_import_mlt(&lib, &key, None, &[], &|_| {}).unwrap_err();
        assert_eq!(
            serde_json::to_value(&err).unwrap(),
            json!({"code":"read_only","key":key})
        );
    }

    #[test]
    fn history_serializes_camel_case_and_pages_by_point() {
        let (_dir, lib) = open();
        let key = do_create_local(&lib, "내 AA").unwrap().key;
        let op: EditOp =
            serde_json::from_value(json!({"op":"create_bundle","parent":null,"title":"묶음"}))
                .unwrap();
        let bundle = do_edit(&lib, &key, op).unwrap().created.unwrap();
        let op: EditOp = serde_json::from_value(
            json!({"op":"add_aa","bundle":bundle,"after":null,"title":"가","body":"x"}),
        )
        .unwrap();
        let aa = do_edit(&lib, &key, op).unwrap().created.unwrap();
        assert!(do_save_point(&lib, &key, "첫째").unwrap());

        let page = serde_json::to_value(do_history(&lib, &key, None).unwrap()).unwrap();
        assert_eq!(page["points"][0]["message"], "첫째");
        assert_eq!(page["points"][0]["first"], false);
        assert_eq!(page["points"][0]["unreadable"], false);
        assert_eq!(page["points"][0]["summary"]["aaAdded"], 1);
        assert!(page["next"].is_null());
        let point = page["points"][0]["id"].as_str().unwrap().to_string();

        let again = do_history(&lib, &key, Some(&point)).unwrap();
        assert_eq!(again.points.len(), 2);
        let detail = serde_json::to_value(do_history_point(&lib, &key, &point).unwrap()).unwrap();
        assert_eq!(detail["point"]["id"], json!(point));
        assert!(detail["parent"].is_string());
        assert!(detail["changes"].is_array());
        let at = serde_json::to_value(do_history_item(&lib, &key, &point, &aa).unwrap()).unwrap();
        assert!(at["before"].is_null());
        assert_eq!(at["after"]["bundleId"], json!(bundle));
        assert_eq!(at["after"]["bundleTitle"], "묶음");
        let versions = serde_json::to_value(do_aa_versions(&lib, &key, &aa).unwrap()).unwrap();
        assert_eq!(versions["versions"][0]["point"]["id"], json!(point));
        assert_eq!(versions["truncated"], false);
        assert_eq!(versions["unreadable"], 0);
        assert_eq!(versions["current"]["bundleId"], json!(bundle));

        let err = do_history(&lib, &key, Some("xyz")).unwrap_err();
        assert_eq!(
            serde_json::to_value(&err).unwrap(),
            json!({"code":"unknown_point","key":key,"point":"xyz"})
        );
    }

    #[test]
    fn restore_takes_json_shape_and_returns_outcome() {
        let (_dir, lib) = open();
        let key = do_create_local(&lib, "내 AA").unwrap().key;
        let op: EditOp =
            serde_json::from_value(json!({"op":"create_bundle","parent":null,"title":"묶음"}))
                .unwrap();
        let bundle = do_edit(&lib, &key, op).unwrap().created.unwrap();
        let ids: Vec<String> = ["a", "b", "c"]
            .iter()
            .map(|body| {
                let op: EditOp = serde_json::from_value(
                    json!({"op":"add_aa","bundle":bundle,"after":null,"title":null,"body":body}),
                )
                .unwrap();
                do_edit(&lib, &key, op).unwrap().created.unwrap()
            })
            .collect();
        assert!(do_save_point(&lib, &key, "저장").unwrap());
        let point = do_history(&lib, &key, None).unwrap().points[0].id.clone();

        // 저장된 모습의 순서로: 맨 뒤의 것을 앞으로 옮긴 뒤 묶음 순서를 되돌린다.
        let mv: EditOp = serde_json::from_value(json!({
            "op":"move_entries","from":bundle,"ids":[ids[2]],"to":bundle,"before":ids[0]
        }))
        .unwrap();
        do_edit(&lib, &key, mv).unwrap();
        let op: RestoreOp = serde_json::from_value(
            json!({"kind":"saved","target":{"kind":"bundle_order","id":bundle}}),
        )
        .unwrap();
        let out = serde_json::to_value(do_restore(&lib, &key, op).unwrap()).unwrap();
        assert_eq!(out["changed"], true);
        assert_eq!(out["dirty"], false);
        assert_eq!(out["canUndo"], true);

        // 지운 것을 그 저장 지점에서 되살린다.
        let del: EditOp =
            serde_json::from_value(json!({"op":"delete_entries","bundle":bundle,"ids":[ids[1]]}))
                .unwrap();
        do_edit(&lib, &key, del).unwrap();
        let op: RestoreOp =
            serde_json::from_value(json!({"kind":"item","point":point,"id":ids[1]})).unwrap();
        let out = serde_json::to_value(do_restore(&lib, &key, op).unwrap()).unwrap();
        assert_eq!(out["created"], json!(ids[1]));
        assert_eq!(out["changed"], true);
        // 지금 있으면 되살리기 전용(onlyMissing)은 거절한다
        let op: RestoreOp = serde_json::from_value(
            json!({"kind":"item","point":point,"id":ids[1],"onlyMissing":true}),
        )
        .unwrap();
        let err = do_restore(&lib, &key, op).unwrap_err();
        assert_eq!(
            serde_json::to_value(&err).unwrap(),
            json!({"code":"already_exists"})
        );

        // 없는 저장 지점
        let op: RestoreOp =
            serde_json::from_value(json!({"kind":"bundle","point":"abc","id":bundle})).unwrap();
        let err = do_restore(&lib, &key, op).unwrap_err();
        assert_eq!(
            serde_json::to_value(&err).unwrap(),
            json!({"code":"unknown_point","key":key,"point":"abc"})
        );
        // 묶음이 이미 있다
        let op: RestoreOp =
            serde_json::from_value(json!({"kind":"bundle","point":point,"id":bundle})).unwrap();
        let err = do_restore(&lib, &key, op).unwrap_err();
        assert_eq!(
            serde_json::to_value(&err).unwrap(),
            json!({"code":"already_exists"})
        );
    }

    #[test]
    fn restore_into_subscription_serializes_read_only() {
        let (_o, _d, lib, key) = lib_with_subscription();
        let op: RestoreOp =
            serde_json::from_value(json!({"kind":"saved","target":{"kind":"repo"}})).unwrap();
        let err = do_restore(&lib, &key, op).unwrap_err();
        assert_eq!(
            serde_json::to_value(&err).unwrap(),
            json!({"code":"read_only","key":key})
        );
    }

    #[test]
    fn not_empty_serializes_as_bare_code() {
        assert_eq!(
            serde_json::to_value(AppError::NotEmpty).unwrap(),
            json!({"code":"not_empty"})
        );
    }

    #[test]
    fn io_error_serializes_with_path() {
        let (_dir, lib) = open();
        let missing = std::path::PathBuf::from("/없는/경로.mlt");
        let err = do_rescan_mlt(&lib, &missing, aa_mlt::Encoding::Utf8).unwrap_err();
        assert_eq!(
            serde_json::to_value(&err).unwrap(),
            json!({"code":"io","path":"/없는/경로.mlt"})
        );
    }

    #[test]
    fn unknown_repo_is_reported() {
        let (_dir, lib) = open();
        let err = do_children(&lib, "a/b", None).unwrap_err();
        assert_eq!(err, AppError::UnknownRepo { key: "a/b".into() });
    }

    fn test_accounts(dir: &Path) -> Arc<Accounts> {
        Arc::new(Accounts::new(
            dir.to_path_buf(),
            Box::new(account::MemorySecrets::default()),
            aa_github::Endpoints::default(),
            None,
        ))
    }

    #[test]
    fn commands_follow_the_current_drawer() {
        let dir = tempfile::tempdir().unwrap();
        let accounts = test_accounts(dir.path());
        let state = AppState::new(Session::open(
            Ok(dir.path().to_path_buf()),
            accounts.clone(),
            None,
        ));
        let key =
            tauri::async_runtime::block_on(blocking(&state, |lib| do_create_local(lib, "내 AA")))
                .unwrap()
                .key;
        let k = key.clone();
        let names: Vec<String> =
            tauri::async_runtime::block_on(blocking(&state, move |lib| do_branches(lib, &k)))
                .unwrap()
                .into_iter()
                .map(|b| b.name)
                .collect();
        assert_eq!(names, ["main"]);
        // 로그인해 계정의 서랍으로 바뀐 뒤에는 로그인 안 함 서랍의 저장소가 보이지 않는다.
        accounts.sign_in_for_test("tuna", 7, "gho_test");
        let view = tauri::async_runtime::block_on(session_blocking(&state, |s| s.view())).unwrap();
        assert_eq!(view.profile, "u7");
        let k = key.clone();
        assert_eq!(
            tauri::async_runtime::block_on(blocking(&state, move |lib| do_branches(lib, &k))),
            Err(AppError::UnknownRepo { key })
        );
    }

    #[test]
    fn branch_commands_take_json_shapes() {
        let (_dir, lib) = open();
        let key = do_create_local(&lib, "내 AA").unwrap().key;
        let info = do_create_branch(&lib, &key, "갈래", false).unwrap();
        assert_eq!(serde_json::to_value(&info).unwrap()["branch"], "갈래");
        let branches = serde_json::to_value(do_branches(&lib, &key).unwrap()).unwrap();
        assert_eq!(branches[0]["name"], "main");
        assert_eq!(branches[0]["isDefault"], true);
        assert_eq!(branches[1]["name"], "갈래");
        assert_eq!(branches[1]["place"], "local");
        // 고친 것을 버리면 지금 브랜치가 깨끗해진다.
        let op: EditOp =
            serde_json::from_value(json!({"op":"create_bundle","parent":null,"title":"묶음"}))
                .unwrap();
        assert!(do_edit(&lib, &key, op).unwrap().dirty);
        do_discard_changes(&lib, &key).unwrap();
        assert_eq!(do_pending(&lib, &key).unwrap().summary.bundles_added, 0);
        // 기본 브랜치가 그대로면 가져올 것이 없다. 기본 브랜치에서는 read_only.
        assert_eq!(
            serde_json::to_value(do_bring_default(&lib, &key).unwrap()).unwrap(),
            json!({"changed":false,"conflicts":[]})
        );
        assert_eq!(do_switch_branch(&lib, &key, "main").unwrap().branch, "main");
        assert_eq!(
            do_bring_default(&lib, &key).unwrap_err(),
            AppError::ReadOnly { key: key.clone() }
        );
        do_delete_branch(&lib, &key, "갈래").unwrap();
        assert_eq!(do_branches(&lib, &key).unwrap().len(), 1);
        assert_eq!(
            serde_json::to_value(do_switch_branch(&lib, &key, "없음").unwrap_err()).unwrap(),
            json!({"code":"unknown_branch","key":key,"branch":"없음"})
        );
        // 순서 바꾸기와 기본 브랜치 가져오기
        let other = do_create_local(&lib, "둘째").unwrap().key;
        do_move_repo(&lib, &other, Some(&key)).unwrap();
        assert_eq!(do_repos(&lib).unwrap()[0].key, other);
    }

    #[tokio::test]
    async fn account_rechecks_every_repo_only_on_the_first_call() {
        let (server, state, key, _dirs) = account_env(None).await;
        let checked = access::Checked::new();
        let view = do_account(&state, &checked, ACCOUNT_RECHECK_LIMIT)
            .await
            .unwrap();
        assert_eq!(view.account.unwrap().login, "me");
        let count = || async { server.received_requests().await.unwrap().len() };
        // 확인은 뒤에서 돈다. 권한과 같은 이름의 내 사본을 물은 뒤 권한이 적힌다.
        let lib = library(&state).await.unwrap();
        let written = || {
            lib.repos()
                .unwrap()
                .iter()
                .any(|r| r.key == key && r.can_push)
        };
        for _ in 0..100 {
            if written() {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
        assert!(written());
        assert_eq!(count().await, 2);
        // 두 번째 호출은 확인하지 않는다.
        do_account(&state, &checked, ACCOUNT_RECHECK_LIMIT)
            .await
            .unwrap();
        assert_eq!(count().await, 2);
        assert_eq!(ACCOUNT_RECHECK_LIMIT, std::time::Duration::from_secs(5));
    }

    #[tokio::test]
    async fn account_does_not_wait_for_the_first_recheck() {
        use std::time::{Duration, Instant};
        let (_server, state, _key, _dirs) = account_env(Some(Duration::from_secs(3))).await;
        let checked = access::Checked::new();
        let started = Instant::now();
        let view = do_account(&state, &checked, ACCOUNT_RECHECK_LIMIT)
            .await
            .unwrap();
        assert_eq!(view.account.unwrap().login, "me");
        // 앱을 켜자마자 화면을 보이도록, 권한 확인이 답을 받기를 기다리지 않는다.
        assert!(
            started.elapsed() < Duration::from_secs(1),
            "{:?}",
            started.elapsed()
        );
    }

    #[tokio::test]
    async fn account_stops_waiting_for_the_recheck_at_the_limit() {
        use std::time::{Duration, Instant};
        let (_server, state, key, _dirs) = account_env(Some(Duration::from_secs(3))).await;
        let checked = access::Checked::new();
        let started = Instant::now();
        let view = do_account(&state, &checked, Duration::from_millis(200))
            .await
            .unwrap();
        assert_eq!(view.account.unwrap().login, "me");
        assert!(
            started.elapsed() < Duration::from_secs(2),
            "{:?}",
            started.elapsed()
        );
        let lib = library(&state).await.unwrap();
        let entry = lib.entries().into_iter().find(|e| e.key == key).unwrap();
        assert_eq!(entry.can_push, None);
    }

    /// 로그인한 계정 `me`의 서랍에 남의 저장소 `tester/sample`이 있는 상태. `delay`만큼 늦게 답하는 가짜 서버.
    async fn account_env(
        delay: Option<std::time::Duration>,
    ) -> (
        wiremock::MockServer,
        AppState,
        String,
        (tempfile::TempDir, tempfile::TempDir),
    ) {
        use wiremock::matchers::{method, path};
        use wiremock::{Mock, MockServer, ResponseTemplate};
        aa_git::isolate_from_user_config().unwrap();
        let server = MockServer::start().await;
        let mut reply = ResponseTemplate::new(200).set_body_json(json!({
            "name":"sample","owner":{"login":"tester"},
            "clone_url":"https://github.com/tester/sample.git",
            "default_branch":"main","private":false,"fork":false,
            "permissions":{"push":true,"admin":false}
        }));
        if let Some(d) = delay {
            reply = reply.set_delay(d);
        }
        Mock::given(method("GET"))
            .and(path("/repos/tester/sample"))
            .respond_with(reply)
            .mount(&server)
            .await;
        let origin_dir = tempfile::tempdir().unwrap();
        let origin = Library::open(origin_dir.path(), None).unwrap();
        let id = origin
            .create_local("원격")
            .unwrap()
            .key
            .strip_prefix("@local/")
            .unwrap()
            .to_string();
        let remote = origin_dir.path().join(format!("repos/@local/{id}.git"));
        let dir = tempfile::tempdir().unwrap();
        let accounts = Arc::new(Accounts::new(
            dir.path().to_path_buf(),
            Box::new(account::MemorySecrets::default()),
            aa_github::Endpoints {
                web: server.uri(),
                api: server.uri(),
            },
            None,
        ));
        accounts.sign_in_for_test("me", 7, "gho_test");
        let factory: session::RemoteFactory = Arc::new(move || {
            let remote = remote.clone();
            Box::new(move |_| format!("file://{}", remote.display()))
        });
        let state = AppState::new(Session::open(
            Ok(dir.path().to_path_buf()),
            accounts,
            Some(factory),
        ));
        let key = blocking(&state, |lib| do_subscribe(lib, "tester/sample"))
            .await
            .unwrap()
            .key;
        (server, state, key, (origin_dir, dir))
    }

    #[test]
    fn open_failure_is_returned_by_every_command() {
        let dir = tempfile::tempdir().unwrap();
        let state = AppState::new(Session::open(
            Err(AppError::Network),
            test_accounts(dir.path()),
            None,
        ));
        let r = tauri::async_runtime::block_on(blocking(&state, do_repos));
        assert_eq!(r.unwrap_err(), AppError::Network);
        let r = tauri::async_runtime::block_on(session_blocking(&state, |s| s.view()));
        assert_eq!(r.unwrap_err(), AppError::Network);
    }

    #[test]
    fn run_executes_body_off_thread_in_the_current_drawer() {
        let dir = tempfile::tempdir().unwrap();
        let state = AppState::new(Session::open(
            Ok(dir.path().to_path_buf()),
            test_accounts(dir.path()),
            None,
        ));
        let r = tauri::async_runtime::block_on(blocking(&state, |lib| {
            lib.set_view_state(&json!({"tabs": [1]}))?;
            lib.view_state()
        }));
        assert_eq!(r.unwrap(), json!({"tabs": [1]}));
        assert!(dir.path().join("profiles/anon/view.json").exists());
    }

    mod delete_branch {
        use super::*;
        use crate::outbox::tests::Env;
        use aa_app::Credentials;
        use aa_git::Store;
        use wiremock::matchers::{method, path};
        use wiremock::{Mock, ResponseTemplate};

        const DELETE_TOPIC: &str = "/repos/tuna/aa/git/refs/heads/topic";

        /// 내 저장소 `tuna/aa`에 내 브랜치 `topic`을 게시하고, 게시하지 않은 변경을 하나 더 둔 뒤 기본
        /// 브랜치로 돌아온다.
        fn published_topic(env: &Env) -> String {
            let key = env.mine_with_branch("topic");
            env.lib
                .publish(&key, &Credentials::new("tuna", 7, "t"), "게시")
                .unwrap();
            assert!(env.remote_tip("tuna", "aa", "topic").is_some());
            env.bundle(&key);
            env.lib.switch_branch(&key, "main").unwrap();
            key
        }

        fn store(env: &Env, key: &str) -> Store {
            let rest = key.to_lowercase();
            let (owner, name) = rest.split_once('/').unwrap();
            Store::open(&env.data.path().join(format!("repos/{owner}/{name}.git"))).unwrap()
        }

        fn topic_refs(env: &Env, key: &str) -> [Option<aa_git::Oid>; 3] {
            let s = store(env, key);
            [
                "refs/heads/topic",
                "refs/aalib/draft/topic",
                "refs/remotes/origin/topic",
            ]
            .map(|r| s.tip(r).unwrap())
        }

        async fn run(env: &Env, key: &str) -> Result<(), AppError> {
            delete_branch_anywhere(&env.lib, &env.accounts, &env.in_flight, key, "topic").await
        }

        #[tokio::test]
        async fn delete_branch_deletes_on_github_first() {
            let env = Env::new().await;
            let key = published_topic(&env);
            Mock::given(method("DELETE"))
                .and(path(DELETE_TOPIC))
                .respond_with(ResponseTemplate::new(204))
                .expect(1)
                .mount(&env.server)
                .await;
            run(&env, &key).await.unwrap();
            assert_eq!(env.requests().await, [format!("DELETE {DELETE_TOPIC}")]);
            assert_eq!(topic_refs(&env, &key), [None, None, None]);
            assert_eq!(
                do_branches(&env.lib, &key)
                    .unwrap()
                    .into_iter()
                    .map(|b| b.name)
                    .collect::<Vec<_>>(),
                ["main"]
            );
            assert!(!env.in_flight.contains(&key));
            env.assert_only_allowed_writes().await;
        }

        #[tokio::test]
        async fn delete_branch_keeps_local_when_github_fails() {
            let env = Env::new().await;
            let key = published_topic(&env);
            env.mount("DELETE", DELETE_TOPIC, 403, json!({"message": "no"}))
                .await;
            let before = topic_refs(&env, &key);
            assert!(before.iter().all(Option::is_some), "{before:?}");
            assert_eq!(run(&env, &key).await, Err(AppError::NoPermission));
            assert_eq!(topic_refs(&env, &key), before);
        }

        #[tokio::test]
        async fn delete_branch_keeps_local_when_github_refuses_with_422() {
            let env = Env::new().await;
            let key = published_topic(&env);
            env.mount(
                "DELETE",
                DELETE_TOPIC,
                422,
                json!({"message": "Cannot delete this protected branch"}),
            )
            .await;
            let before = topic_refs(&env, &key);
            assert_eq!(run(&env, &key).await, Err(AppError::BranchDeleteRefused));
            assert_eq!(topic_refs(&env, &key), before);
        }

        #[tokio::test]
        async fn delete_branch_already_missing_on_github_deletes_local() {
            let env = Env::new().await;
            let key = published_topic(&env);
            env.mount("DELETE", DELETE_TOPIC, 404, json!({"message": "Not Found"}))
                .await;
            assert_eq!(run(&env, &key).await, Ok(()));
            assert_eq!(env.requests().await, [format!("DELETE {DELETE_TOPIC}")]);
            assert_eq!(topic_refs(&env, &key), [None, None, None]);
            assert!(!env.in_flight.contains(&key));
        }

        #[tokio::test]
        async fn delete_branch_signed_out_drawer_needs_login() {
            let env = Env::new().await;
            let key = published_topic(&env);
            env.accounts.logout().unwrap();
            env.lib.set_me(None);
            let before = topic_refs(&env, &key);
            assert_eq!(run(&env, &key).await, Err(AppError::LoginRequired));
            assert!(env.requests().await.is_empty());
            assert_eq!(topic_refs(&env, &key), before);
        }

        #[tokio::test]
        async fn delete_branch_needs_login_for_a_published_branch() {
            let env = Env::new().await;
            let key = published_topic(&env);
            env.accounts.logout().unwrap();
            let before = topic_refs(&env, &key);
            assert_eq!(run(&env, &key).await, Err(AppError::LoginRequired));
            assert!(env.requests().await.is_empty());
            assert_eq!(topic_refs(&env, &key), before);
        }

        #[tokio::test]
        async fn delete_branch_local_only_sends_nothing() {
            let env = Env::new().await;
            let key = env.mine_with_branch("topic");
            env.lib.switch_branch(&key, "main").unwrap();
            run(&env, &key).await.unwrap();
            assert!(env.requests().await.is_empty());
            assert_eq!(topic_refs(&env, &key), [None, None, None]);
        }
    }
}
