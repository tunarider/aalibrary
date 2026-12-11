// 백엔드(crates/aa-app)의 JSON 모양을 그대로 옮긴 것이다.
export type DamageReason = "json" | "missing" | "empty" | "bad_id" | "not_utf8" | "id_mismatch";

export type AppError =
  | { code: "bad_address" }
  | { code: "already_added"; key: string }
  | { code: "unknown_repo"; key: string }
  | { code: "unknown_bundle"; key: string; bundle: string }
  | { code: "not_found_or_private" }
  | { code: "network" }
  | { code: "not_aa_repo" }
  | { code: "needs_app_update" }
  | { code: "damaged"; file: string; line: number | null; reason: DamageReason }
  | { code: "busy"; key: string }
  | { code: "read_only"; key: string }
  | { code: "invalid_name" }
  | { code: "unknown_folder"; key: string; folder: string }
  | { code: "unknown_entry"; key: string; bundle: string; entry: string }
  | { code: "folder_cycle" }
  | { code: "bad_destination" }
  | { code: "unknown_point"; key: string; point: string }
  | { code: "not_empty" }
  | { code: "already_exists" }
  | { code: "io"; path: string }
  | { code: "login_required" }
  | { code: "login_expired" }
  | { code: "login_unavailable" }
  | { code: "login_denied" }
  | { code: "login_timeout" }
  | { code: "wrong_account"; owner: string }
  | { code: "name_taken" }
  | { code: "remote_replaced" }
  | { code: "busy_remote" }
  | { code: "no_permission" }
  | { code: "push_declined"; reason: string }
  /** 기록이 없지만 쓰기 권한이 있어 여기서 시작할 수 있는 저장소 */
  | { code: "can_start"; address: string }
  | { code: "nothing_to_send" }
  | { code: "copy_not_ready" }
  | { code: "duplicate_ids" }
  | { code: "unknown_branch"; key: string; branch: string }
  | { code: "invalid_branch_name" }
  | { code: "branch_exists" }
  /** 지금 보는 브랜치나 기본 브랜치를 지우려 했다 */
  | { code: "branch_in_use" }
  /** GitHub에 올라간 브랜치를 지우려 했다 */
  | { code: "branch_published" }
  | { code: "branch_delete_refused" }
  /** 사본이 없는데 만들어도 된다는 동의(`allowCopy`)가 없다 */
  | { code: "copy_needed" }
  /** 사본이 놓일 이름에 이 저장소의 사본이 아닌 내 저장소가 있다 */
  | { code: "copy_name_taken" }
  /** 검토한 뒤 제안의 내용이 바뀌었다 */
  | { code: "proposal_changed" }
  /** 검토한 뒤 새로 겹친 것이 생겼다 */
  | { code: "review_changed" }
  /** 이미 처리된 제안이다 */
  | { code: "proposal_closed" }
  /** 쓰는 중인 서랍이라 지우지 못했다 */
  | { code: "drawer_busy" }
  /** 보내는 사이 지금 브랜치가 바뀌어 멈췄다(다른 브랜치를 게시하거나 보내지 않았다) */
  | { code: "branch_changed" }
  /** `retryAt`은 다시 시도할 수 있는 시각(유닉스 초) */
  | { code: "rate_limited"; retryAt: number }
  | { code: "internal"; detail: string };

export interface RepoInfo {
  key: string;
  owner: string;
  name: string;
  /** 매니페스트의 제목. 빈 저장소는 `name` */
  title: string;
  empty: boolean;
  needsAppUpdate: boolean;
  /** GitHub의 저장소와 이어져 있다 */
  linked: boolean;
  /** 연동돼 있고 주인이 로그인한 계정이다 */
  owned: boolean;
  /** 주인이 나이거나 마지막으로 확인한 쓸 권한이 있다 */
  canPush: boolean;
  defaultBranch: string;
  /** 지금 보는 브랜치 */
  branch: string;
  /** 지금 브랜치를 고칠 수 있다 */
  editable: boolean;
  /** 지금 브랜치에 게시하지 않은 변경이 있다 */
  dirty: boolean;
  /** 지금 브랜치의 게시하지 않은 변경의 건수. `dirty`가 아니면 0 */
  pending: number;
  /** 받은 제안의 수(마지막 목록) */
  inbox: number;
  refreshedAt: number | null;
  lastError: AppError | null;
}
/** 브랜치를 게시하면 올라가는 곳. `local`은 연동되지 않은 저장소, `origin`은 주인이 나인 그 저장소, `fork`는 내 사본 */
export type Place = "local" | "origin" | "fork";
export type SentState = "open" | "accepted" | "declined" | "withdrawn";
/** 브랜치에서 보낸 제안 */
export interface BranchProposal { number: number; state: SentState; url: string; reply: string | null }
/** 브랜치 목록의 한 줄 */
export interface BranchInfo {
  name: string;
  isDefault: boolean;
  /** 기본 브랜치가 아니고 이 서랍이 고칠 수 있는 브랜치다 */
  mine: boolean;
  editable: boolean;
  place: Place;
  /** 지금 원격에 있다 */
  published: boolean;
  /** 원격에 있었는데 지워졌다 */
  gone: boolean;
  /** 원격의 같은 브랜치가 통째로 바뀌었다 */
  replaced: boolean;
  /** 게시하지 않은 변경의 건수 */
  pending: number;
  /** 기본 브랜치보다 뒤처진 게시의 수 */
  behind: number;
  proposal: BranchProposal | null;
}
export interface FolderInfo { id: string; name: string; parentId: string | null }
export interface BundleInfo {
  id: string;
  title: string;
  parentId: string | null;
  tags: string[];
  source: string | null;
  aaCount: number;
}
export interface Children { folders: FolderInfo[]; bundles: BundleInfo[] }
export interface ItemInfo {
  id: string;
  position: number;
  kind: "aa" | "section";
  title: string | null;
  preview: string;
  tags: string[];
}
export type EntryView =
  | { kind: "aa"; id: string; title: string | null; tags: string[]; body: string }
  | { kind: "section"; id: string; title: string };
export interface BundleView { info: BundleInfo; folders: FolderInfo[]; entries: EntryView[] }
export interface SearchHit {
  repoKey: string;
  repoTitle: string;
  kind: "folder" | "bundle" | "aa";
  id: string;
  bundleId: string | null;
  bundleTitle: string | null;
  title: string;
  tags: string[];
  folders: FolderInfo[];
}

export type EditOp =
  | { op: "set_repo_title"; title: string }
  | { op: "create_folder"; parent: string | null; name: string }
  | { op: "rename_folder"; id: string; name: string }
  | { op: "move_folder"; id: string; parent: string | null }
  | { op: "delete_folder"; id: string }
  | { op: "create_bundle"; parent: string | null; title: string }
  | { op: "rename_bundle"; id: string; title: string }
  | { op: "move_bundle"; id: string; parent: string | null }
  | { op: "delete_bundle"; id: string }
  | { op: "add_aa"; bundle: string; after: string | null; title: string | null; body: string }
  | { op: "add_section"; bundle: string; after: string | null; title: string }
  | { op: "set_entry_title"; bundle: string; id: string; title: string | null }
  | { op: "set_body"; bundle: string; id: string; body: string }
  | { op: "delete_entries"; bundle: string; ids: string[] }
  | { op: "move_entries"; from: string; ids: string[]; to: string; before: string | null };
export interface EditOutcome {
  created: string | null;
  changed: boolean;
  dirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
}
export type CopySource =
  | { kind: "folder"; id: string }
  | { kind: "bundle"; id: string }
  | { kind: "entries"; bundle: string; ids: string[] };
export type CopyDest =
  | { kind: "folder"; parent: string | null; name: string | null }
  | { kind: "bundle"; bundle: string; before: string | null };
export interface CopyOutcome {
  /** 복사본의 맨 위 ID. 폴더나 묶음이면 하나, 항목이면 놓인 순서대로 */
  created: string[];
  /** 복사된 묶음의 원래 ID와 새 ID. 항목만 복사했으면 빈다 */
  bundles: { from: string; to: string }[];
  changed: boolean;
  dirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
}
export interface Summary {
  manifestModified: boolean;
  aaAdded: number;
  aaModified: number;
  aaRemoved: number;
  aaMoved: number;
  sectionsChanged: number;
  bundlesAdded: number;
  bundlesModified: number;
  bundlesRemoved: number;
  foldersAdded: number;
  foldersModified: number;
  foldersRemoved: number;
}
export type ChangeView =
  | { kind: "repo_modified" }
  | { kind: "folder_added" | "folder_removed" | "folder_modified"; id: string; name: string }
  | { kind: "bundle_added" | "bundle_removed" | "bundle_modified" | "bundle_reordered"; id: string; title: string }
  | {
      kind: "item_added" | "item_removed" | "item_modified" | "item_moved";
      bundleId: string;
      id: string;
      label: string;
      section: boolean;
    };
export interface PendingView {
  summary: Summary;
  changes: ChangeView[];
  /** 내용이나 메타가 바뀐 묶음(새로 만든 것 포함, 지운 것 제외), 오름차순 */
  bundles: string[];
  canUndo: boolean;
  canRedo: boolean;
}

export interface PointInfo {
  /** 저장 지점의 ID(영소문자 16진 40자) */
  id: string;
  /** 만든 시각(유닉스 초) */
  time: number;
  message: string;
  /** 저장소를 만든 지점이다 */
  first: boolean;
  /** 앞 저장 지점과 견준 요약. `unreadable`이면 모두 0이다 */
  summary: Summary;
  /** 앞 저장 지점과 견주는 데 필요한 것을 읽을 수 없었다 */
  unreadable: boolean;
}
export interface HistoryPage {
  /** 최근 것이 먼저다 */
  points: PointInfo[];
  /** 이어 읽을 저장 지점의 ID. 더 없으면 null */
  next: string | null;
}
export interface PointDetail { point: PointInfo; parent: string | null; changes: ChangeView[] }
/** 어느 저장 지점에서 항목이 있던 묶음과 그 모습 */
export interface Located { bundleId: string; bundleTitle: string; entry: EntryView }
export interface ItemAt { before: Located | null; after: Located | null }
/** `at`이 null이면 그 저장 지점에서 지워졌다 */
export interface AaVersion { point: PointInfo; at: Located | null }
export interface Versions {
  /** 최근 것이 먼저다 */
  versions: AaVersion[];
  /** 훑은 범위 너머에 이력이 더 있다 */
  truncated: boolean;
  /** 훑다가 읽을 수 없어 건너뛴 저장 지점 수 */
  unreadable: number;
  /** 지금(초안 포함) 그 AA가 있는 묶음과 그 모습. 지금 없으면 null */
  current: Located | null;
}
export type SavedTarget =
  | { kind: "repo" }
  | { kind: "folder"; id: string }
  | { kind: "bundle"; id: string }
  | { kind: "bundle_order"; id: string }
  | { kind: "item"; id: string };
export type RestoreOp =
  /** `onlyMissing`이면 지금 있을 때 고치지 않고 `already_exists`로 거절한다(되살리기 전용) */
  | { kind: "item"; point: string; id: string; onlyMissing?: boolean }
  | { kind: "bundle"; point: string; id: string }
  /** 지워진 폴더와 그 안의 폴더, 묶음, AA를 그때의 모습으로. 지금 있으면 `already_exists` */
  | { kind: "folder"; point: string; id: string }
  /** 지금 브랜치 전체를 그 저장 지점의 모습으로. `null`은 바탕(마지막 저장 지점, 게시한 저장소는 게시된 모습).
   *  담지 않은 변경과 가져온 기본 브랜치가 함께 물러난다 */
  | { kind: "point"; point: string | null }
  | { kind: "saved"; target: SavedTarget };

export type MltEncoding = "utf8" | "shift_jis" | "cp949";
export interface Progress { done: number; total: number }
export type SkipReason = "read" | "too_large" | "empty";
export interface ScannedFile {
  path: string;
  /** 만들 폴더 이름들(위에서 아래로). 파일을 직접 골랐으면 빈다 */
  folders: string[];
  title: string;
  encoding: MltEncoding;
  /** 인코딩을 확신하는가 */
  sure: boolean;
  aaCount: number;
  /** 첫 AA의 앞 20줄 */
  preview: string;
}
export interface Skipped { path: string; reason: SkipReason }
export interface ScanResult { files: ScannedFile[]; skipped: Skipped[] }
export interface ImportFile { path: string; folders: string[]; title: string; encoding: MltEncoding }
export interface ImportOutcome {
  folders: number;
  bundles: number;
  aas: number;
  skipped: Skipped[];
  /** 처음 만든 묶음의 ID */
  first: string | null;
  changed: boolean;
  dirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
}
export type ExportSource = { kind: "bundle"; id: string } | { kind: "folder"; id: string } | { kind: "repo" };
export interface ExportCheck {
  bundles: number;
  aas: number;
  /** 고른 인코딩으로 쓸 수 없는 글자가 있는 묶음 */
  unmappable: { bundleId: string; title: string; count: number }[];
}
export interface ExportOutcome {
  files: number;
  /** 만든 파일 또는 폴더의 경로 */
  root: string;
}

/** 게시 미리보기가 쓰는 변경 요약 */
export type SummaryView = Summary;
export interface Account { login: string; id: number }
/** 지금 세션(app/src-tauri의 SessionView) */
export interface SessionView {
  /** 토큰이 있는 로그인 */
  account: Account | null;
  /** `"anon"` 또는 `"u<계정 번호>"` */
  profile: string;
  /** 서랍 주인의 로그인 이름(만료돼도 남는다) */
  login: string | null;
  /** 계정의 서랍인데 로그인이 없다 */
  expired: boolean;
  /** 로그인 안 함 서랍의 저장소 수(계정의 서랍을 보고 있을 때만 센다) */
  anonRepos: number;
  /** 서랍이 바뀔 때마다 1 는다 */
  epoch: number;
}
/** 서랍을 지우면 잃는 것의 수 */
export interface DrawerSummary {
  repos: number;
  /** 게시하지 않은 변경이 있는 브랜치 */
  dirtyBranches: number;
  /** 연동된 저장소에서 원격에 없는 내 브랜치 */
  unpublishedBranches: number;
  /** 연동되지 않은 저장소 */
  unlinkedRepos: number;
}
export interface RenamedBranch { from: string; to: string }
/** 이 서랍에 이미 있던 저장소에 브랜치를 합쳐 넣은 것. `branches`는 이름을 바꾼 브랜치만 */
export interface MergedRepo { key: string; branches: RenamedBranch[] }
export interface MoveReport {
  /** 저장소째 옮긴 것 */
  moved: string[];
  merged: MergedRepo[];
}
export interface LoginPrompt { userCode: string; verificationUri: string; expiresIn: number }
export type Resolution = "published" | "other" | "keep_both" | "delete" | "keep";
export interface ConflictView {
  target: "item" | "bundle" | "folder" | "manifest";
  id: string | null;
  label: string | null;
  field: string;
  resolution: Resolution;
}
export interface PublishPreview {
  outgoing: SummaryView;
  incoming: SummaryView | null;
  conflicts: ConflictView[];
  cleanups: number;
  /** 게시하면 새로 올라가는 것이 있다(처음 게시, 가져온 기본 브랜치만 올리는 경우 포함) */
  publishes: boolean;
}
export interface PublishOutcome {
  published: boolean;
  merged: boolean;
  conflicts: number;
  /** 게시한 브랜치 */
  branch: string;
  /** 올라간 곳 */
  place: Place;
}
/** 새로고침이 브랜치에 한 일 */
export type RefreshNote =
  /** 보고 있던 남의 브랜치가 지워져 기본 브랜치로 돌아갔다 */
  | { kind: "branch_gone"; branch: string }
  /** 원격의 같은 브랜치가 통째로 바뀌었다 */
  | { kind: "branch_replaced"; branch: string }
  /** 다른 컴퓨터에서 만든 내 브랜치를 알아봤다 */
  | { kind: "adopted"; branch: string };
export interface RefreshOutcome {
  changed: boolean;
  mergedConflicts: number;
  notes: RefreshNote[];
  repo: RepoInfo;
  /** 이번 새로고침이 확인해 결과가 새로 나온 보낸 제안(기록은 이미 바뀌었다). 하나씩 알린다 */
  settled: SentProposal[];
}
/** 기본 브랜치의 변경 가져오기의 결과 */
export interface BringOutcome { changed: boolean; conflicts: ConflictView[] }
/** 보낸 제안의 기록(crates/aa-app의 SentProposal). 저장소와 브랜치마다 가장 최근 것 하나 */
export interface SentProposal {
  key: string;
  branch: string;
  number: number;
  title: string;
  sentAt: number;
  /** 제안을 받은 저장소 */
  targetOwner: string;
  targetName: string;
  state: SentState;
  url: string;
  /** 받은 쪽이 남긴 답변 */
  reply: string | null;
}
/** 지금 브랜치를 제안으로 보내기 전에 보여 줄 것 */
export interface ProposalPreview {
  place: Place;
  /** 보내기 전에 먼저 게시될 변경. 올릴 것이 없으면 null */
  publish: PublishPreview | null;
  /** 기본 브랜치와의 차이(게시하지 않은 변경을 넣은 지금 모습 기준) */
  diff: SummaryView;
  /** 기본 브랜치보다 뒤처진 게시의 수 */
  behind: number;
  /** 이 브랜치에서 보내 기다리는 제안 */
  open: BranchProposal | null;
}
/** 받은 제안 하나 */
export interface Incoming {
  number: number;
  title: string;
  /** 보낸 사람의 로그인 이름 */
  author: string;
  createdAt: number;
  body: string;
  /** 제안의 끝(16진 40자) */
  headSha: string;
  url: string;
  /** 내가 보낸 제안 */
  mine: boolean;
  /** 앱에서 검토할 수 없다 */
  unreadable: boolean;
}
/** 제안에 달린 말 하나(댓글, 또는 글이 있는 검토 의견) */
export interface ProposalComment {
  /** 쓴 사람의 로그인 이름 */
  author: string;
  body: string;
  /** 쓴 때(유닉스 초) */
  at: number;
  /** 지금 로그인한 계정이 썼다 */
  mine: boolean;
}
/** 제안 하나에 남이 마지막으로 남긴 댓글 */
export interface ProposalActivity {
  key: string;
  number: number;
  /** 쓴 때(유닉스 초) */
  at: number;
  author: string;
}
/** 겹친 것 하나를 가리키는 키 */
export interface ChoiceKey {
  target: "manifest" | "folder" | "bundle" | "item";
  /** 매니페스트는 null */
  id: string | null;
  field: string;
  /** `field`가 "extra"일 때 그 키의 이름 */
  extra: string | null;
}
/** 겹친 것에 고른 해결 */
export interface Choice extends ChoiceKey { resolution: Resolution }
/** 검토에서 겹친 것 하나. "published"는 기본 브랜치, "other"는 제안이다 */
export interface ReviewConflict extends ChoiceKey {
  label: string | null;
  /** 지금 적용한 해결 */
  resolution: Resolution;
  /** 고를 수 있는 해결. 첫째가 기본값이다 */
  options: Resolution[];
}
/** 검토의 변경을 묶음마다 모은 무리 */
export interface ReviewGroup {
  /** 묶음 ID. 저장소와 폴더의 변경은 "" */
  id: string;
  title: string;
  /** 최상위부터 그 묶음이 든 폴더까지의 이름 */
  path: string[];
  count: number;
}
/** 받은 제안의 검토: 기본 브랜치(전)와 제안을 합친 결과(후)의 차이 */
export interface ReviewView {
  number: number;
  /** 검토한 제안의 끝 */
  head: string;
  /** 기본 브랜치의 끝 */
  base: string;
  summary: SummaryView;
  total: number;
  groups: ReviewGroup[];
  conflicts: ReviewConflict[];
}
export interface AcceptResult {
  conflicts: number;
  /** 수락은 됐지만 답변을 남기지 못했다 */
  replyFailed: boolean;
}
export interface DeclineResult {
  /** 거절은 됐지만 답변을 남기지 못했다 */
  replyFailed: boolean;
}
export interface FirstPublishCheck { suggestedName: string; savePoints: number; hasPending: boolean; title: string }

export interface Api {
  repos(): Promise<RepoInfo[]>;
  subscribe(address: string): Promise<RepoInfo>;
  unsubscribe(key: string): Promise<void>;
  /** manual: 사람이 누른 새로고침. 권한을 간격과 상관없이 다시 확인한다 */
  refresh(key: string, manual?: boolean): Promise<RefreshOutcome>;
  children(key: string, parent: string | null): Promise<Children>;
  items(key: string, bundle: string): Promise<ItemInfo[]>;
  bundle(key: string, bundle: string): Promise<BundleView>;
  folder(key: string, folder: string): Promise<FolderInfo[]>;
  search(query: string, limit: number): Promise<SearchHit[]>;
  getSettings(): Promise<Record<string, unknown>>;
  setSettings(value: Record<string, unknown>): Promise<void>;
  /** 이 컴퓨터에 새 저장소를 만든다 */
  createLocal(title: string): Promise<RepoInfo>;
  deleteLocal(key: string): Promise<void>;
  edit(key: string, op: EditOp): Promise<EditOutcome>;
  undo(key: string): Promise<EditOutcome>;
  redo(key: string): Promise<EditOutcome>;
  /** `fromKey`의 지금 상태에서 읽어 `toKey`에 복사한다. 받는 쪽의 실행 취소 한 단계다 */
  copy(fromKey: string, source: CopySource, toKey: string, dest: CopyDest): Promise<CopyOutcome>;
  /** 저장 지점 이후 바뀐 것 */
  pending(key: string): Promise<PendingView>;
  /** 바뀐 것이 없으면 false */
  savePoint(key: string, message: string): Promise<boolean>;
  /** 저장 지점의 목록. `from`부터(없으면 가장 최근부터) 한 쪽, 최근 것이 먼저다 */
  history(key: string, from: string | null): Promise<HistoryPage>;
  /** 저장 지점 하나와 그 앞 저장 지점의 차이 */
  historyPoint(key: string, point: string): Promise<PointDetail>;
  /** 그 저장 지점에서 항목의 전과 후 */
  historyItem(key: string, point: string, id: string): Promise<ItemAt>;
  /** 그 AA가 생기거나 바뀌거나 지워진 저장 지점들 */
  aaVersions(key: string, id: string): Promise<Versions>;
  /** 이전 모습으로 되돌리거나 지운 것을 되살린다. 실행 취소 한 단계다 */
  restore(key: string, op: RestoreOp): Promise<EditOutcome>;
  /** 운영체제 클립보드에 쓴다 */
  copyText(text: string): Promise<void>;
  /** MLT 파일을 여럿 고른다. 취소하면 null */
  pickMltFiles(): Promise<string[] | null>;
  pickFolder(): Promise<string | null>;
  /** 저장할 파일의 경로를 고른다 */
  pickSaveFile(defaultName: string): Promise<string | null>;
  /** 파일들이나 폴더 하나를 훑는다. 저장소는 건드리지 않는다 */
  scanMlt(paths: string[], onProgress?: (p: Progress) => void): Promise<ScanResult>;
  /** 한 파일을 다른 인코딩으로 다시 읽는다 */
  rescanMlt(path: string, encoding: MltEncoding): Promise<ScannedFile>;
  /** 훑은 파일들을 `parent` 아래에 가져온다. 실행 취소 한 단계다 */
  importMlt(key: string, parent: string | null, files: ImportFile[], onProgress?: (p: Progress) => void): Promise<ImportOutcome>;
  /** 아무것도 쓰지 않고 내보낼 묶음 수와 쓸 수 없는 글자를 센다 */
  checkExport(key: string, source: ExportSource, encoding: MltEncoding): Promise<ExportCheck>;
  /** 묶음이면 `dest`는 만들 파일의 경로, 폴더와 저장소면 있는 폴더다 */
  exportMlt(key: string, source: ExportSource, dest: string, encoding: MltEncoding, onProgress?: (p: Progress) => void): Promise<ExportOutcome>;
  /** 지금 세션. 로그인한 계정과 서랍이 어긋나 있으면 계정의 서랍으로 맞춘다 */
  account(): Promise<SessionView>;
  /** 기기 코드를 받는다. 사용자가 `verificationUri`에서 `userCode`를 넣으면 `loginWait`가 끝난다 */
  loginStart(): Promise<LoginPrompt>;
  /** 승인을 기다린다. 로그인이 끝나면 계정의 서랍으로 바뀐다 */
  loginWait(): Promise<SessionView>;
  loginCancel(): Promise<void>;
  /** 로그인 안 함 서랍으로 바꾼다. `deleteDrawer`면 계정의 서랍을 지운다(쓰는 중이면 `drawer_busy`) */
  logout(deleteDrawer: boolean): Promise<SessionView>;
  /** 지금 서랍을 지우면 잃는 것의 수 */
  drawerSummary(): Promise<DrawerSummary>;
  /** 로그인 안 함 서랍의 저장소를 지금(계정의) 서랍으로 옮긴다. null이면 전부 */
  moveAnonRepos(keys: string[] | null): Promise<MoveReport>;
  /** 목록에서 `key`를 `before`의 앞으로 옮긴다. null이면 맨 뒤 */
  moveRepo(key: string, before: string | null): Promise<void>;
  /** 지금 서랍의 화면 상태 */
  getView(): Promise<Record<string, unknown>>;
  setView(value: Record<string, unknown>): Promise<void>;
  /** 브라우저로 `https://github.com/`의 주소를 연다 */
  openExternal(url: string): Promise<void>;
  /** 기본 브랜치가 맨 앞, 그 뒤로 고칠 수 있는 것, 읽기만 되는 것 순 */
  branches(key: string): Promise<BranchInfo[]>;
  /** 지금 모습에서 갈라진 브랜치를 만들고 그 브랜치로 바꾼다. `moveChanges`면 게시하지 않은 변경을 가져간다 */
  createBranch(key: string, name: string, moveChanges: boolean): Promise<RepoInfo>;
  switchBranch(key: string, name: string): Promise<RepoInfo>;
  /** 이 컴퓨터에만 있는 내 브랜치만 지운다 */
  deleteBranch(key: string, name: string): Promise<void>;
  /** 게시된 모습으로 되돌리기: 지금 브랜치의 게시하지 않은 변경을 모두 버린다 */
  discardChanges(key: string): Promise<void>;
  /** 기본 브랜치의 변경을 지금 브랜치에 가져온다 */
  bringDefault(key: string): Promise<BringOutcome>;
  /** 지금 브랜치를 게시하면 올라갈 것과 받아 올 것 */
  publishPreview(key: string): Promise<PublishPreview>;
  /** 올라갈 곳이 내 사본인데 사본이 없으면 `allowCopy`일 때만 만든다(아니면 `copy_needed`) */
  /** branch는 화면이 보여 준 브랜치다: 지금 브랜치가 그것이 아니면 아무것도 하지 않고 `branch_changed` */
  publish(key: string, branch: string, message: string, allowCopy: boolean): Promise<PublishOutcome>;
  /** 이 컴퓨터의 저장소를 처음 게시하기 전에 보여 줄 것 */
  firstPublishCheck(key: string): Promise<FirstPublishCheck>;
  /** 이 컴퓨터의 저장소를 로그인한 계정의 새 저장소로 게시한다. 키가 `<계정>/<이름>`으로 바뀐다 */
  firstPublish(key: string, name: string, pendingMessage: string): Promise<RepoInfo>;
  /** 지금 브랜치를 제안으로 보내기 전에 보여 줄 것 */
  proposalPreview(key: string): Promise<ProposalPreview>;
  /** 지금 브랜치를 게시한 뒤 제안으로 보낸다. 사본이 없으면 `allowCopy`일 때만 만든다 */
  /** branch는 화면이 보여 준 브랜치다: 지금 브랜치가 그것이 아니면 아무것도 하지 않고 `branch_changed` */
  sendProposal(key: string, branch: string, message: string, allowCopy: boolean): Promise<SentProposal>;
  /** 그 브랜치에서 보내 기다리는 제안을 거둔다 */
  withdrawProposal(key: string, branch: string): Promise<SentProposal>;
  /** 보낸 제안, 보낸 시각 내림차순 */
  sentProposals(): Promise<SentProposal[]>;
  /** 그 브랜치의 기다리는 제안이 기본 브랜치의 지금 모습과 겹치는 것 */
  sentOverlap(key: string, branch: string): Promise<ConflictView[]>;
  /** 기다리는 제안의 결과를 확인한다. 이번에 결과가 새로 나온 것만 돌려준다 */
  checkSent(key?: string): Promise<SentProposal[]>;
  /** 받은 제안의 마지막 목록 */
  inbox(key: string): Promise<Incoming[]>;
  /** 받은 제안의 내용을 받아 검토를 연다 */
  reviewOpen(key: string, number: number): Promise<ReviewView>;
  review(key: string, number: number, choices: Choice[]): Promise<ReviewView>;
  /** 한 무리(`ReviewGroup.id`)의 변경만 */
  reviewChanges(key: string, number: number, choices: Choice[], group: string): Promise<ChangeView[]>;
  /** 항목 하나의 전(기본 브랜치)과 후(합친 결과) */
  reviewItem(key: string, number: number, choices: Choice[], bundle: string, id: string): Promise<ItemAt>;
  /** 검토한 제안(끝 `head`, 본 겹침 `seen`)을 고른 해결로 수락한다. `reply`가 비지 않았으면 답변을 남긴다 */
  acceptProposal(key: string, number: number, head: string, seen: ChoiceKey[], choices: Choice[], reply: string): Promise<AcceptResult>;
  declineProposal(key: string, number: number, reply: string): Promise<DeclineResult>;
  /** 제안(내가 보냈거나 이 저장소가 받은 것)에 오간 말. 쓴 때의 순서 */
  proposalComments(key: string, number: number): Promise<ProposalComment[]>;
  /** 내가 보낸 제안과 받은 제안마다 남이 마지막으로 남긴 댓글(없으면 싣지 않는다). 새 댓글 표시에 쓴다 */
  proposalActivity(): Promise<ProposalActivity[]>;
  /** 제안에 댓글을 남기고 다시 읽은 말을 돌려준다 */
  addProposalComment(key: string, number: number, body: string): Promise<ProposalComment[]>;
  /** `can_start` 뒤에 그 저장소를 AA 저장소로 시작해 등록한다 */
  startHere(address: string): Promise<RepoInfo>;
  /** 기록이 없는 내 저장소나 쓸 수 있는 저장소에 첫 기록을 만든다 */
  startEmpty(key: string): Promise<RepoInfo>;
}
