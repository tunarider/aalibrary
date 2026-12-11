import {
  MAX_UNDO, applyCopy, applyEdit, cmpCodePoint, copyContent, describePending, sameContent,
  type Content, type MockBundle,
} from "./mockEdit";
import {
  EXPORT_DIR, checkExport, defaultMltFiles, exportMlt, importInto, rescanMlt, scanMlt, type MltWorld, type MockMltFile,
} from "./mockMlt";
import {
  aaVersions, applyRestore, historyItem, historyPage, historyPoint, pointIdFor, seedHistory, type HistoryState,
} from "./mockHistory";
import { GITHUB_PREFIX, LOGIN_PROMPT, applyRemoteOps, isValidRepoName, sameLogin, suggestName } from "./mockPublish";
import {
  ANON, DEFAULT_ACCOUNT, aa, bundle, defaultSeed, nextId, profileOf, type MockRepo, type MockSeed,
} from "./mockDrawers";
import {
  checkNewName, cleanBranchName, foldName, forkBranch, freeName, setTip, sortBranches, tipOf, type MockBranch,
} from "./mockBranches";
import {
  changeGroup, conflictViews, locate, mergeContents, proposalTitle, reviewGroups, sameKey, type MockIncoming,
} from "./mockProposals";
import type {
  Account, Api, AppError, BranchInfo, BundleView, Children, Choice, ConflictView, CopyOutcome, EditOp, EditOutcome, FolderInfo,
  ImportOutcome, Incoming, ItemInfo, PendingView, Place, PublishOutcome, PublishPreview, RefreshOutcome, RepoInfo, ReviewView,
  SearchHit, SentProposal, SessionView,
  ProposalComment,
} from "./types";

export { defaultSeed } from "./mockDrawers";
export type { MockRepo, MockSeed } from "./mockDrawers";

export interface MockOptions {
  /** 저장 지점을 만드는 시각(유닉스 초). 시험이 정할 수 있다 */
  now?: () => number;
}

export interface MockApi extends Api {
  /** 마지막으로 복사한 글 */
  lastCopied: string | null;
  /** 바로 로그인된 상태로 만든다(그 계정의 서랍으로 바뀐다) */
  signIn(account: Account): void;
  /** 다음 `loginWait`의 결과. 기본은 `approve`와 `{login:"tuna", id:1}` */
  setLogin(result: "approve" | "deny" | "timeout", account?: Account): void;
  /** 다른 사람이 GitHub에서 그 제안에 댓글을 단 것처럼 한다 */
  remoteComment(key: string, number: number, author: string, body: string): void;
  /** `openExternal`로 연 주소 */
  opened: string[];
  /** 다른 기기가 기본 브랜치를 게시한 것처럼 원격에 편집을 쌓는다. 다음 게시나 새로고침이 받아 간다 */
  remoteEdit(key: string, op: EditOp): void;
  /** 다음 게시와 새로고침이 낼 겹침(미리보기는 게시나 새로고침이 쓸 때까지 같은 것을 보인다) */
  setConflicts(key: string, conflicts: ConflictView[]): void;
  /** 지금 브랜치의 지금 모습에서 묶음을 뺀다 */
  removeBundle(key: string, bundleId: string): void;
  /** 지금 브랜치의 그 저장 지점을 읽을 수 없는 것으로 표시한다(이력은 요약 없이 표시, 자세히 열면 `damaged`) */
  markUnreadable(key: string, point: string): void;
  /** 로그인한 계정이 그 남의 저장소에 쓸 수 있는지. 기본은 `club/공용-1관`만 "write" */
  setAccess(key: string, access: "write" | "read"): void;
  /** 보낸 제안이 GitHub에서 받아들여졌거나 거절된 것처럼 한다. 다음 `checkSent`나 거두기가 알아본다 */
  settleSent(key: string, branch: string, state: "accepted" | "declined", reply?: string): void;
  /** 다음 한 번의 호출을 이 오류로 실패시킨다 */
  failNext(method: keyof Api, error: AppError): void;
  /** 다음 한 번의 호출을 실제로 끝낸 뒤에 이 오류로 실패시킨다(백엔드가 일을 마치고 뒷단계에서 실패한 경우) */
  failAfterNext(method: keyof Api, error: AppError): void;
  /** 다음 게시를 "같은 변경이 이미 원격에 있었다"로 만든다: 이 컴퓨터의 변경은 원격의 것으로 바뀌고 게시한 것은 없다 */
  publishAlreadyThere(key: string): void;
  /** 다음 refresh의 changed 값을 정한다(한 번 쓰면 false로 돌아간다) */
  setRefreshResult(key: string, changed: boolean): void;
  /** 다음 refresh가 빈 저장소에 폴더 하나와 묶음 하나를 채우고 changed를 돌려주게 한다 */
  fillEmpty(key: string): void;
  /** 고르기 창이 돌려줄 값을 정한다. null이면 취소한 것이다(바꾸기 전까지 계속) */
  setPicked(kind: "files", value: string[] | null): void;
  setPicked(kind: "folder" | "save", value: string | null): void;
  /** 읽을 수 있는 가짜 MLT 파일(경로 → 파일). 시험이 고치거나 지울 수 있다 */
  mltFiles: Record<string, MockMltFile>;
  /** 내보낸 파일(경로 → 글) */
  exported: Record<string, string>;
  /** 내보내며 만든 폴더 */
  exportedDirs: Set<string>;
}

/** 저장소 하나. 브랜치마다 저장된 모습과 게시하지 않은 변경, 실행 취소 목록, 이력을 따로 둔다 */
interface Repo {
  key: string;
  owner: string;
  name: string;
  linked: boolean;
  defaultBranch: string;
  current: string;
  branches: MockBranch[];
  empty: boolean;
  needsAppUpdate: boolean;
  refreshedAt: number | null;
  lastError: AppError | null;
  /** 기본 브랜치가 바뀐(게시된) 횟수. 뒤처진 수를 센다 */
  defaultSeq: number;
  inbox: MockIncoming[];
  /** 원격의 기본 브랜치에 쌓인 편집과 다음에 낼 겹침, 시험이 정한 다음 새로고침과 게시의 결과 */
  remote: EditOp[];
  conflicts: ConflictView[];
  refreshChanged: boolean;
  fill: boolean;
  alreadyThere: boolean;
}
/** 서랍 하나: 로그인 안 함(`anon`)이나 계정마다(`u<번호>`) */
interface Drawer {
  profile: string;
  /** 서랍의 주인. 로그인 안 함 서랍은 null */
  me: Account | null;
  repos: Repo[];
  sent: SentProposal[];
  view: Record<string, unknown>;
  /** GitHub에서 정해진 보낸 제안의 결과(키\n브랜치 → 결과) */
  verdicts: Map<string, { state: "accepted" | "declined"; reply: string | null }>;
}

const err = (e: AppError): AppError => e;
/** 남길 답변: 앞뒤 공백을 떼고, 비면 남기지 않는다 */
const replyOf = (reply: string): string | null => reply.trim() || null;

/** 메모리 안의 가짜 서고. 모든 호출은 비동기로 끝난다. */
export function createMock(seed: MockSeed = defaultSeed(), options: MockOptions = {}): MockApi {
  const now = options.now ?? (() => Math.floor(Date.now() / 1000));
  let pointCounter = 0;
  const nextPointId = (): string => pointIdFor(++pointCounter);
  // 두 가짜가 같은 seed를 쓰더라도 서로 영향을 주지 않도록 깊은 복사한다. 서랍은 열 때마다 다시 복사한다
  const world = structuredClone(seed);
  const writable = new Set(world.writable ?? []);
  const forks = new Set(world.forks ?? []);
  let settings: Record<string, unknown> = {};
  const failures = new Map<keyof Api, AppError>();
  const failuresAfter = new Map<keyof Api, AppError>();
  const mlt: MltWorld = { files: defaultMltFiles(), exported: {}, exportedDirs: new Set() };
  // 고르기 창의 값. 없으면 기본값, null이면 취소
  const picked: { files?: string[] | null; folder?: string | null; save?: string | null } = {};
  let pullCounter = 20;
  let headCounter = 0;
  const nextHead = (): string => pointIdFor(100_000 + ++headCounter);

  // 계정과 서랍
  let account: Account | null = null;
  let loginResult: { result: "approve" | "deny" | "timeout"; account: Account } = { result: "approve", account: DEFAULT_ACCOUNT };
  let loginCancelled = false;
  let epoch = 0;
  const opened: string[] = [];
  const drawers = new Map<string, Drawer>();

  const emptyContent = (title: string): Content => ({ title, folders: [], bundles: [] });
  const newBranch = (name: string, saved: Content, history: HistoryState, mine: boolean, published: boolean): MockBranch => ({
    name, saved, draft: null, mine, published, undo: [], redo: [], history, forkBase: copyContent(saved), forkSeq: 0, brought: false,
  });
  const newRepo = (key: string, title: string, points: { time: number; message: string; content: Content }[]): Repo => {
    const [owner, ...rest] = key.split("/");
    const content = points[points.length - 1]?.content ?? emptyContent(title);
    return {
      key, owner, name: rest.join("/"), linked: owner !== "@local", defaultBranch: "main", current: "main",
      branches: [newBranch("main", copyContent(content), seedHistory(points, nextPointId), false, owner !== "@local")],
      empty: false, needsAppUpdate: false, refreshedAt: null, lastError: null, defaultSeq: 0, inbox: [],
      remote: [], conflicts: [], refreshChanged: false, fill: false, alreadyThere: false,
    };
  };
  /** 시드의 저장소를 서랍에 넣을 모양으로 */
  const load = (s: MockRepo, sent: SentProposal[]): Repo => {
    const content: Content = { title: s.info.title, folders: s.folders, bundles: s.bundles };
    const linked = !s.info.key.startsWith("@local/");
    const points = s.points ?? (linked ? [] : [{ time: now(), message: "init", content: copyContent(content) }]);
    const r = newRepo(s.info.key, s.info.title, points);
    const def = r.branches[0];
    def.saved = copyContent(content);
    def.forkBase = copyContent(content);
    r.defaultBranch = s.info.defaultBranch ?? "main";
    def.name = r.defaultBranch;
    for (const b of s.branches ?? []) {
      const saved = copyContent(b.content ?? content);
      const history = { points: def.history.points.map((p) => ({ ...p })), unreadable: new Set<string>() };
      if (!sameContent(saved, content)) history.points.push({ id: nextPointId(), time: now(), message: b.name, content: copyContent(saved) });
      const made = newBranch(b.name, saved, history, !!b.mine, !!b.published);
      made.forkBase = copyContent(content);
      r.branches.push(made);
    }
    r.current = s.current ?? r.defaultBranch;
    r.empty = !!s.info.empty;
    r.needsAppUpdate = !!s.info.needsAppUpdate;
    r.refreshedAt = s.info.refreshedAt === undefined ? null : s.info.refreshedAt;
    r.lastError = s.info.lastError ?? null;
    r.inbox = (s.inbox ?? []).map((i) => ({
      ...i, headSha: i.headSha ?? nextHead(), url: `${GITHUB_PREFIX}${r.owner}/${r.name}/pull/${i.number}`, unreadable: false,
    }));
    sent.push(...(s.sent ?? []));
    return r;
  };
  /** 서랍을 연다. 처음 열거나 지운 뒤면 시드에서 새로 만든다 */
  const openDrawer = (profile: string, me: Account | null): Drawer => {
    const found = drawers.get(profile);
    if (found) {
      found.me = me ?? found.me;
      return found;
    }
    const seeds = structuredClone(profile === ANON ? world.repos : (world.drawers?.[profile] ?? []));
    const sent: SentProposal[] = [];
    const d: Drawer = { profile, me, repos: seeds.map((s) => load(s, sent)), sent, view: {}, verdicts: new Map() };
    drawers.set(profile, d);
    return d;
  };
  let d = openDrawer(ANON, null);

  /** `ownsAfter`면 올린 뒤 실패(`failAfterNext`)는 호출이 직접 다룬다 */
  const later = async <T>(method: keyof Api, run: () => T, ownsAfter = false): Promise<T> => {
    await Promise.resolve();
    const e = failures.get(method);
    if (e) {
      failures.delete(method);
      throw e;
    }
    const after = ownsAfter ? undefined : failuresAfter.get(method);
    if (after) {
      failuresAfter.delete(method);
      run();
      throw after;
    }
    return run();
  };

  // 저장소와 브랜치
  const repo = (key: string): Repo => {
    const r = d.repos.find((x) => x.key === key);
    if (!r) throw err({ code: "unknown_repo", key });
    return r;
  };
  const branchOf = (r: Repo, name: string): MockBranch | undefined => r.branches.find((b) => b.name === name);
  const cur = (r: Repo): MockBranch => branchOf(r, r.current)!;
  const defaultOf = (r: Repo): MockBranch => branchOf(r, r.defaultBranch)!;
  const owned = (r: Repo): boolean => r.linked && !!d.me && sameLogin(d.me.login, r.owner);
  /** 받은 제안의 목록이 남아 있는 저장소. 로그인해 있는데 쓸 권한이 없으면 비운다(로그인 전에는 마지막 목록을 둔다) */
  const receives = (r: Repo): boolean => !d.me || (r.linked && canPush(r));
  const canPush = (r: Repo): boolean => owned(r) || (r.linked && !!d.me && writable.has(r.key));
  const placeOf = (r: Repo): Place => (!r.linked ? "local" : owned(r) ? "origin" : "fork");
  /** 이 서랍이 고칠 수 있는 브랜치(`refs/heads/<b>`가 있다). 연동된 저장소의 기본 브랜치는 주인일 때만 */
  const isMine = (r: Repo, b: MockBranch): boolean => (b.name === r.defaultBranch ? !r.linked || owned(r) : b.mine);
  const isEditable = (r: Repo, b: MockBranch): boolean => isMine(r, b) && !r.empty && !r.needsAppUpdate;
  /** 지금 원격에 있다. 남이 주인인 저장소의 내 브랜치는 내 사본에 있어야 한다 */
  const isPublished = (r: Repo, b: MockBranch): boolean => {
    if (!r.linked) return false;
    if (b.name === r.defaultBranch) return true;
    if (placeOf(r) === "origin") return b.published || !b.mine;
    return b.mine && b.published && forks.has(r.key);
  };
  const pendingCount = (b: MockBranch): number => (b.draft ? describePending(b.saved, b.draft).changes.length : 0);
  const contentOf = (r: Repo): Content => tipOf(cur(r));
  const setContent = (r: Repo, c: Content) => setTip(cur(r), c);
  const history = (key: string): HistoryState => cur(repo(key)).history;
  const info = (r: Repo): RepoInfo => {
    const b = cur(r);
    return {
      key: r.key, owner: r.owner, name: r.name, title: contentOf(r).title, empty: r.empty, needsAppUpdate: r.needsAppUpdate,
      linked: r.linked, owned: owned(r), canPush: canPush(r), defaultBranch: r.defaultBranch, branch: r.current,
      editable: isEditable(r, b), dirty: b.draft !== null, pending: pendingCount(b), inbox: receives(r) ? r.inbox.length : 0,
      refreshedAt: r.refreshedAt, lastError: r.lastError,
    };
  };
  const branchInfo = (r: Repo, b: MockBranch): BranchInfo => {
    const isDefault = b.name === r.defaultBranch;
    const sent = d.sent.find((p) => p.key === r.key && p.branch === b.name);
    return {
      name: b.name, isDefault, mine: !isDefault && b.mine, editable: isEditable(r, b), place: placeOf(r),
      published: isPublished(r, b), gone: false, replaced: false, pending: pendingCount(b),
      behind: isDefault ? 0 : Math.max(0, r.defaultSeq - b.forkSeq),
      proposal: sent ? { number: sent.number, state: sent.state, url: sent.url, reply: sent.reply } : null,
    };
  };
  /** 고칠 수 있는 지금 브랜치 */
  const editableRepo = (key: string): { r: Repo; st: MockBranch } => {
    const r = repo(key);
    const st = cur(r);
    if (!isEditable(r, st)) throw err({ code: "read_only", key });
    return { r, st };
  };
  /** 연동되지 않은 저장소(삭제, 처음 게시) */
  const thisComputerRepo = (key: string): { r: Repo; st: MockBranch } => {
    if (repo(key).linked) throw err({ code: "read_only", key });
    return editableRepo(key);
  };
  const outcome = (st: MockBranch, created: string | null, changed: boolean): EditOutcome => ({
    created, changed, dirty: st.draft !== null, canUndo: st.undo.length > 0, canRedo: st.redo.length > 0,
  });
  /** 한 단계로 지금 모습을 바꾼다(실행 취소 목록에 앞 모습을 넣는다) */
  const commit = (r: Repo, st: MockBranch, before: Content, work: Content) => {
    st.undo.push(copyContent(before));
    if (st.undo.length > MAX_UNDO) st.undo.shift();
    st.redo = [];
    setContent(r, work);
  };
  /** 저장 지점으로 되돌아가기를 건너는 실행 취소 단계가 지키는 "가져온 것 표시". 그 단계가 아닌 것은 표시가 없다 */
  const broughtAt = new WeakMap<Content, boolean>();
  const step = (key: string, redo: boolean): EditOutcome => {
    const { r, st } = editableRepo(key);
    const from = redo ? st.redo : st.undo;
    const to = redo ? st.undo : st.redo;
    const target = from.pop();
    if (!target) return outcome(st, null, false);
    const mark = broughtAt.get(target);
    const here = copyContent(contentOf(r));
    if (mark !== undefined) {
      broughtAt.set(here, st.brought);
      st.brought = mark;
    }
    to.push(here);
    if (to.length > MAX_UNDO) to.shift();
    setContent(r, target);
    return outcome(st, null, true);
  };
  const findBundle = (key: string, id: string): MockBundle => {
    const b = contentOf(repo(key)).bundles.find((x) => x.info.id === id);
    if (!b) throw err({ code: "unknown_bundle", key, bundle: id });
    return b;
  };
  const chain = (c: Content, id: string | null): FolderInfo[] => {
    const out: FolderInfo[] = [];
    for (let at = id; at; ) {
      const f = c.folders.find((x) => x.id === at);
      if (!f) break;
      out.unshift(f);
      at = f.parentId;
    }
    return out;
  };
  const pushPoint = (b: MockBranch, message: string, content: Content) =>
    b.history.points.push({ id: nextPointId(), time: now(), message, content: copyContent(content) });

  // 로그인과 서랍 바꾸기
  const view = (): SessionView => ({
    account: account && { ...account },
    profile: d.profile,
    login: d.me?.login ?? null,
    expired: d.profile !== ANON && account === null,
    anonRepos: d.profile === ANON ? 0 : openDrawer(ANON, null).repos.length,
    epoch,
  });
  const login = (next: Account) => {
    account = { ...next };
    const prev = d;
    d = openDrawer(profileOf(next), { ...next });
    // 셸처럼 같은 서랍(만료 뒤 같은 계정으로 다시 로그인)이면 세대는 그대로다
    if (d !== prev) epoch++;
  };
  /** 이 서랍의 주인으로 로그인했는가. 아니면 `login_required`(다른 계정이면 `wrong_account`) */
  const credentials = (): Account => {
    if (!account || !d.me) throw err({ code: "login_required" });
    if (d.me.id !== account.id) throw err({ code: "wrong_account", owner: d.me.login });
    return account;
  };

  // 게시
  /** 게시할 수 있는 지금 브랜치: 연동돼 있고 내 브랜치(주인이면 기본 브랜치도)이고 고칠 수 있다 */
  const publishable = (r: Repo): MockBranch => {
    const b = cur(r);
    if (!r.linked || !isMine(r, b) || !isEditable(r, b)) {
      if (r.linked && isMine(r, b) && r.needsAppUpdate) throw err({ code: "needs_app_update" });
      throw err({ code: "read_only", key: r.key });
    }
    return b;
  };
  /** 게시하면 새로 올라가는 것이 있는가 */
  const publishes = (r: Repo, b: MockBranch): boolean => b.draft !== null || b.brought || !isPublished(r, b);
  const preview = (r: Repo, b: MockBranch): PublishPreview => {
    const isDefault = b.name === r.defaultBranch;
    const remote = isDefault ? r.remote : [];
    const there = isPublished(r, b) ? b.saved : b.forkBase;
    return {
      outgoing: describePending(there, tipOf(b)).summary,
      incoming: remote.length === 0 ? null : describePending(b.saved, applyRemoteOps(r.key, [b.saved], remote, nextId)[0].content).summary,
      conflicts: isDefault ? [...r.conflicts] : [],
      cleanups: 0,
      publishes: publishes(r, b),
    };
  };
  /** 셸의 게시 순서: 로그인 → 보여 준 브랜치인지 → 사본(없으면 `allowCopy`일 때만 만든다) → 게시 */
  const publishHeld = (key: string, branch: string, message: string, allowCopy: boolean): PublishOutcome => {
    credentials();
    const r = repo(key);
    if (r.current !== branch) throw err({ code: "branch_changed" });
    const place = placeOf(r);
    if (place === "fork" && isEditable(r, cur(r))) {
      if (message.trim() === "") throw err({ code: "invalid_name" });
      if (!forks.has(key)) {
        if (!allowCopy) throw err({ code: "copy_needed" });
        forks.add(key);
      }
    }
    const b = publishable(r);
    const clean = message.trim();
    if (clean === "") throw err({ code: "invalid_name" });
    const isDefault = b.name === r.defaultBranch;
    const result = (published: boolean, merged: boolean, conflicts: number): PublishOutcome => ({
      published, merged, conflicts, branch: b.name, place,
    });
    if (r.alreadyThere) {
      r.alreadyThere = false;
      r.remote = [];
      b.draft = null;
      b.undo = [];
      b.redo = [];
      return result(false, true, 0);
    }
    if (b.draft === null && !b.brought && isPublished(r, b)) return result(false, false, 0);
    const remote = isDefault ? r.remote : [];
    const conflicts = isDefault ? r.conflicts.length : 0;
    r.remote = isDefault ? [] : r.remote;
    if (isDefault) r.conflicts = [];
    const [merged] = applyRemoteOps(key, [tipOf(b)], remote, nextId);
    b.saved = copyContent(merged.content);
    b.draft = null;
    b.brought = false;
    b.undo = [];
    b.redo = [];
    b.published = true;
    pushPoint(b, clean, b.saved);
    if (isDefault) r.defaultSeq++;
    return result(true, remote.length > 0, conflicts);
  };

  // 받은 제안
  /** 받은 제안을 볼 수 있는 저장소(연동돼 있고 주인이 나이거나 쓸 수 있다). 아니면 `no_permission` */
  const reviewable = (key: string): Repo => {
    const r = repo(key);
    if (!(r.linked && canPush(r))) throw err({ code: "no_permission" });
    return r;
  };
  const incomingOf = (r: Repo, number: number): MockIncoming => {
    const inc = r.inbox.find((i) => i.number === number);
    if (!inc) throw err({ code: "proposal_closed" });
    return inc;
  };
  /**
   * 비교해 볼 제안: 받은 제안을 볼 수 있는 저장소면 받은 목록의 것, 아니면 이 서랍에서 보낸 제안(끝난 뒤에도 본다).
   * 보낸 제안의 내용은 그 브랜치의 저장된 모습이고, 브랜치가 없으면 차이가 없는 것으로 본다. 둘 다 아니면 `no_permission`
   */
  const proposalOf = (key: string, number: number): { r: Repo; inc: MockIncoming } => {
    const r = repo(key);
    const rec = d.sent.find((p) => p.key === key && p.number === number);
    const received = r.linked && canPush(r) ? r.inbox.find((i) => i.number === number) : undefined;
    if (received) return { r, inc: received };
    if (!rec) {
      reviewable(key);
      return { r, inc: incomingOf(r, number) };
    }
    const b = branchOf(r, rec.branch);
    const def = defaultOf(r).saved;
    return {
      r,
      inc: {
        number, title: rec.title, author: credentials().login, createdAt: rec.sentAt, body: "", headSha: `sent-${number}`,
        url: rec.url, mine: true, unreadable: false, base: b ? b.forkBase : def, content: b ? b.saved : def,
      },
    };
  };
  /** 제안에 오간 말(가짜 GitHub에 있는 것이라 서랍과 상관없다). 키는 `저장소#번호` */
  const talk = new Map<string, { author: string; body: string; at: number }[]>();
  const say = (key: string, number: number, author: string, body: string): void => {
    const id = `${key}#${number}`;
    talk.set(id, [...(talk.get(id) ?? []), { author, body, at: now() }]);
  };
  /** 내가 보냈거나 이 저장소가 받은 제안의 말. 아니면 `proposal_closed` */
  const talkOf = (key: string, number: number): ProposalComment[] => {
    const me = credentials();
    const mine = d.sent.some((p) => p.key === key && p.number === number);
    if (!mine && !repo(key).inbox.some((i) => i.number === number)) throw err({ code: "proposal_closed" });
    return (talk.get(`${key}#${number}`) ?? []).map((c) => ({ ...c, mine: c.author === me.login }));
  };
  const merged = (r: Repo, inc: MockIncoming, choices: Choice[]) => mergeContents(inc.base, defaultOf(r).saved, inc.content, choices);
  const reviewOf = (r: Repo, inc: MockIncoming, choices: Choice[]): ReviewView => {
    const before = defaultOf(r).saved;
    const m = merged(r, inc, choices);
    const diff = describePending(before, m.content);
    return {
      number: inc.number,
      head: inc.headSha,
      base: defaultOf(r).history.points[defaultOf(r).history.points.length - 1]?.id ?? pointIdFor(0),
      summary: diff.summary,
      total: diff.changes.length,
      groups: reviewGroups(diff.changes, before, m.content),
      conflicts: m.conflicts,
    };
  };
  const toIncoming = ({ base: _base, content: _content, ...rest }: MockIncoming): Incoming => ({ ...rest });
  const sentKey = (key: string, branch: string) => `${key}\n${branch}`;
  /** 정해 둔 결과(`settleSent`)를 기다리는 기록에 적고, 이번에 결과가 나온 기록을 돌려준다. key를 주면 그 저장소만 */
  const settleVerdicts = (key?: string): SentProposal[] => {
    const changed: SentProposal[] = [];
    d.sent.forEach((rec, i) => {
      const verdict = d.verdicts.get(sentKey(rec.key, rec.branch));
      if (rec.state !== "open" || !verdict || (key !== undefined && rec.key !== key)) return;
      d.verdicts.delete(sentKey(rec.key, rec.branch));
      d.sent[i] = { ...rec, ...verdict };
      changed.push({ ...d.sent[i] });
    });
    return changed;
  };
  const putSent = (p: SentProposal) => {
    const i = d.sent.findIndex((x) => x.key === p.key && x.branch === p.branch);
    if (i >= 0) d.sent[i] = p;
    else d.sent.push(p);
  };

  const mock: MockApi = {
    lastCopied: null,
    repos: () => later("repos", () => d.repos.map(info)),
    subscribe: (address) =>
      later("subscribe", () => {
        const a = address.trim();
        if (!/^[\w.-]+\/[\w.-]+$/.test(a)) throw err({ code: "bad_address" });
        if (a === "x/y") throw err({ code: "not_found_or_private" });
        if (a === "x/files") {
          // 매니페스트 없이 다른 파일만 있는 저장소: 쓸 수 있는 사람에게만 시작을 권한다
          const [owner] = a.split("/");
          throw err(d.me && (sameLogin(d.me.login, owner) || writable.has(a)) ? { code: "can_start", address: a } : { code: "not_aa_repo" });
        }
        if (a === "x/z") throw err({ code: "not_aa_repo" });
        if (a === "x/new") throw err({ code: "needs_app_update" });
        if (d.repos.some((r) => r.key === a)) throw err({ code: "already_added", key: a });
        const r = newRepo(a, a.split("/")[1], []);
        r.refreshedAt = now();
        d.repos.push(r);
        return info(r);
      }),
    unsubscribe: (key) =>
      later("unsubscribe", () => {
        const r = repo(key);
        if (!r.linked) throw err({ code: "read_only", key });
        d.repos.splice(d.repos.indexOf(r), 1);
        d.sent = d.sent.filter((p) => p.key !== key);
      }),
    refresh: (key) =>
      later("refresh", (): RefreshOutcome => {
        const r = repo(key);
        const done = (changed: boolean, mergedConflicts: number): RefreshOutcome => ({ changed, mergedConflicts, notes: [], repo: info(r), settled: [] });
        if (!r.linked) return done(false, 0);
        const def = defaultOf(r);
        const mine = isMine(r, def);
        const remote = r.remote;
        r.remote = [];
        const mergedConflicts = mine ? r.conflicts.length : 0;
        if (mine) r.conflicts = [];
        let changed = r.refreshChanged;
        r.refreshChanged = false;
        const [saved, draft] = applyRemoteOps(key, def.draft ? [def.saved, def.draft] : [def.saved], remote, nextId);
        if (saved.applied > 0) {
          def.saved = saved.content;
          setTip(def, draft ? draft.content : def.saved);
          def.undo = [];
          def.redo = [];
          pushPoint(def, "새로 받음", def.saved);
          r.defaultSeq++;
          changed = true;
        }
        if (r.fill) {
          r.fill = false;
          const folder: FolderInfo = { id: nextId(), name: "새 폴더", parentId: null };
          def.saved.folders.push(folder);
          def.saved.bundles.push(bundle(folder.id, "새 묶음", [], [aa("새 AA", [], 7)]));
          r.empty = false;
          // 받아 온 내용이 새 저장 지점이 된다
          pushPoint(def, "새로 받음", def.saved);
          changed = true;
        }
        r.refreshedAt = now();
        // 실제 새로고침처럼 그 저장소로 보낸 제안의 결과도 확인해 돌려준다(로그인하지 않았으면 묻지 않는다)
        let settled: SentProposal[] = [];
        try {
          credentials();
          settled = settleVerdicts(key);
        } catch {
          // 확인의 실패는 새로고침의 실패가 아니다
        }
        return { ...done(changed, mergedConflicts), settled };
      }),
    children: (key, parent): Promise<Children> =>
      later("children", () => {
        const c = contentOf(repo(key));
        return {
          // 실제 색인처럼 이름(제목)순, 같으면 ID순
          folders: c.folders.filter((f) => f.parentId === parent).sort((a, b) => cmpCodePoint(a.name, b.name) || cmpCodePoint(a.id, b.id)),
          bundles: c.bundles.filter((b) => b.info.parentId === parent).map((b) => b.info)
            .sort((a, b) => cmpCodePoint(a.title, b.title) || cmpCodePoint(a.id, b.id)),
        };
      }),
    items: (key, id): Promise<ItemInfo[]> =>
      later("items", () =>
        findBundle(key, id).entries.map((e, position) => ({
          id: e.id, position, kind: e.kind, title: e.title,
          preview: e.kind === "aa" ? e.body.split("\n").slice(0, 2).join("\n") : "",
          tags: e.kind === "aa" ? e.tags : [],
        })),
      ),
    bundle: (key, id): Promise<BundleView> =>
      later("bundle", () => {
        const b = findBundle(key, id);
        return { info: b.info, folders: chain(contentOf(repo(key)), b.info.parentId), entries: b.entries };
      }),
    // 모르는 폴더는 실제 백엔드처럼 빈 목록
    folder: (key, id) => later("folder", () => chain(contentOf(repo(key)), id)),
    search: (query, limit): Promise<SearchHit[]> =>
      later("search", () => {
        const q = query.trim().toLowerCase();
        if (!q) return [];
        const has = (s: string | null, tags: string[] = []) =>
          (s ?? "").toLowerCase().includes(q) || tags.some((t) => t.toLowerCase().includes(q));
        const hits: SearchHit[] = [];
        for (const r of d.repos) {
          const c = contentOf(r);
          const base = { repoKey: r.key, repoTitle: c.title };
          for (const f of c.folders)
            if (has(f.name))
              // 실제 백엔드처럼 폴더 자신은 넣지 않고 상위만 담는다
              hits.push({ ...base, kind: "folder", id: f.id, bundleId: null, bundleTitle: null, title: f.name, tags: [], folders: chain(c, f.parentId) });
          for (const b of c.bundles) {
            if (has(b.info.title, b.info.tags))
              hits.push({ ...base, kind: "bundle", id: b.info.id, bundleId: null, bundleTitle: null, title: b.info.title, tags: b.info.tags, folders: chain(c, b.info.parentId) });
            for (const e of b.entries)
              if (e.kind === "aa" && has(e.title, e.tags))
                hits.push({ ...base, kind: "aa", id: e.id, bundleId: b.info.id, bundleTitle: b.info.title, title: e.title ?? "", tags: e.tags, folders: chain(c, b.info.parentId) });
          }
        }
        // 실제 검색처럼 폴더, 묶음, AA 순에 제목, 저장소 키, ID순
        const rank = { folder: 0, bundle: 1, aa: 2 };
        hits.sort((a, b) =>
          rank[a.kind] - rank[b.kind] || cmpCodePoint(a.title, b.title) || cmpCodePoint(a.repoKey, b.repoKey) || cmpCodePoint(a.id, b.id));
        return hits.slice(0, limit);
      }),
    createLocal: (title) =>
      later("createLocal", () => {
        const clean = title.trim();
        if (clean === "" || /[\u0000-\u001f\u007f-\u009f]/.test(clean)) throw err({ code: "invalid_name" });
        const r = newRepo(`@local/${nextId()}`, clean, [{ time: now(), message: "init", content: emptyContent(clean) }]);
        d.repos.push(r);
        return info(r);
      }),
    deleteLocal: (key) =>
      later("deleteLocal", () => {
        const r = repo(key);
        if (r.linked) throw err({ code: "read_only", key });
        d.repos.splice(d.repos.indexOf(r), 1);
      }),
    edit: (key, op) =>
      later("edit", () => {
        const { r, st } = editableRepo(key);
        const before = contentOf(r);
        const work = copyContent(before);
        const created = applyEdit(key, work, op, nextId);
        if (sameContent(before, work)) return outcome(st, null, false);
        commit(r, st, before, work);
        return outcome(st, created, true);
      }),
    copy: (fromKey, source, toKey, dest): Promise<CopyOutcome> =>
      later("copy", () => {
        const { r, st } = editableRepo(toKey);
        const from = repo(fromKey);
        const before = contentOf(r);
        const work = copyContent(before);
        // 같은 저장소면 복사 전의 상태에서 읽는다
        const src = from === r ? copyContent(before) : contentOf(from);
        const credit = from !== r && from.linked ? `https://github.com/${from.owner}/${from.name}` : null;
        const { created, bundles } = applyCopy(fromKey, src, toKey, work, source, dest, credit, nextId);
        const o = (c: string[], b: CopyOutcome["bundles"], changed: boolean): CopyOutcome => ({ ...outcome(st, null, changed), created: c, bundles: b });
        if (sameContent(before, work)) return o([], [], false);
        commit(r, st, before, work);
        return o(created, bundles, true);
      }),
    undo: (key) => later("undo", () => step(key, false)),
    redo: (key) => later("redo", () => step(key, true)),
    pending: (key): Promise<PendingView> =>
      later("pending", () => {
        const st = cur(repo(key));
        return { ...describePending(st.saved, tipOf(st)), canUndo: st.undo.length > 0, canRedo: st.redo.length > 0 };
      }),
    savePoint: (key, message) =>
      later("savePoint", () => {
        if (repo(key).linked) throw err({ code: "read_only", key });
        const clean = message.trim();
        if (clean === "") throw err({ code: "invalid_name" });
        const { r, st } = editableRepo(key);
        if (st.draft === null && !st.brought) return false;
        st.saved = copyContent(tipOf(st));
        st.draft = null;
        st.brought = false;
        pushPoint(st, clean, st.saved);
        st.undo = [];
        st.redo = [];
        if (st.name === r.defaultBranch) r.defaultSeq++;
        return true;
      }),
    history: (key, from) => later("history", () => historyPage(key, history(key), from)),
    historyPoint: (key, point) => later("historyPoint", () => historyPoint(key, history(key), point)),
    historyItem: (key, point, id) => later("historyItem", () => historyItem(key, history(key), point, id)),
    aaVersions: (key, id) => later("aaVersions", () => aaVersions(history(key), id, contentOf(repo(key)))),
    restore: (key, op) =>
      later("restore", () => {
        const { r, st } = editableRepo(key);
        const before = contentOf(r);
        const work = copyContent(before);
        const created = applyRestore(key, st.history, st.saved, work, op);
        const wasBrought = st.brought;
        if (op.kind === "point") {
          // 가져온 것이 있으면 같은 모습이어도 표시를 지우는 변화다
          if (sameContent(before, work) && !wasBrought) return outcome(st, null, false);
          commit(r, st, before, work);
          broughtAt.set(st.undo[st.undo.length - 1], wasBrought);
          st.brought = false;
          return outcome(st, null, true);
        }
        if (sameContent(before, work)) return outcome(st, null, false);
        // 되돌리기는 편집과 같은 실행 취소 한 단계다
        commit(r, st, before, work);
        return outcome(st, created, true);
      }),
    pickMltFiles: () =>
      later("pickMltFiles", () => {
        const files = picked.files === undefined ? ["/가짜/MLT/やる夫/基本.mlt", "/가짜/MLT/기타/불확실.mlt"] : picked.files;
        return files && [...files];
      }),
    pickFolder: () => later("pickFolder", () => (picked.folder === undefined ? "/가짜/MLT" : picked.folder)),
    pickSaveFile: (defaultName) =>
      later("pickSaveFile", () => (picked.save === undefined ? `${EXPORT_DIR}/${defaultName}` : picked.save)),
    scanMlt: (paths, onProgress) => later("scanMlt", () => scanMlt(mlt, paths, onProgress ?? (() => {}))),
    rescanMlt: (path, encoding) => later("rescanMlt", () => rescanMlt(mlt, path, encoding)),
    importMlt: (key, parent, files, onProgress): Promise<ImportOutcome> =>
      later("importMlt", () => {
        const { r, st } = editableRepo(key);
        const before = contentOf(r);
        const work = copyContent(before);
        const res = importInto(key, work, parent, files, mlt, nextId, onProgress ?? (() => {}));
        // 받아들인 파일이 없으면 아무것도 바뀌지 않는다
        if (res.bundles === 0) {
          const o = outcome(st, null, false);
          return { ...res, folders: 0, first: null, changed: false, dirty: o.dirty, canUndo: o.canUndo, canRedo: o.canRedo };
        }
        // 한 번의 가져오기는 실행 취소 한 단계다
        commit(r, st, before, work);
        const o = outcome(st, null, true);
        return { ...res, changed: true, dirty: o.dirty, canUndo: o.canUndo, canRedo: o.canRedo };
      }),
    checkExport: (key, source, encoding) =>
      later("checkExport", () => checkExport(key, contentOf(repo(key)), source, encoding)),
    exportMlt: (key, source, dest, encoding, onProgress) =>
      later("exportMlt", () => exportMlt(key, contentOf(repo(key)), source, dest, encoding, mlt, onProgress ?? (() => {}))),
    mltFiles: mlt.files,
    exported: mlt.exported,
    exportedDirs: mlt.exportedDirs,
    setPicked(kind: "files" | "folder" | "save", value: string[] | string | null) {
      (picked as Record<string, string[] | string | null>)[kind] = value;
    },

    account: () => later("account", view),
    loginStart: () =>
      later("loginStart", () => {
        loginCancelled = false;
        return { ...LOGIN_PROMPT };
      }),
    loginWait: () =>
      later("loginWait", () => {
        if (loginCancelled) throw err({ code: "login_denied" });
        if (loginResult.result === "deny") throw err({ code: "login_denied" });
        if (loginResult.result === "timeout") throw err({ code: "login_timeout" });
        login(loginResult.account);
        return view();
      }),
    // 취소는 기다리는 호출이 결과를 내기 전에 바로 알려야 하므로 표시를 동기로 한다
    loginCancel: () => {
      loginCancelled = true;
      return later("loginCancel", () => undefined);
    },
    logout: (deleteDrawer) =>
      later("logout", () => {
        account = null;
        if (d.profile === ANON) return view();
        const old = d.profile;
        d = openDrawer(ANON, null);
        epoch++;
        if (deleteDrawer) drawers.delete(old);
        return view();
      }),
    drawerSummary: () =>
      later("drawerSummary", () => ({
        repos: d.repos.length,
        dirtyBranches: d.repos.reduce((n, r) => n + r.branches.filter((b) => b.draft !== null || b.brought).length, 0),
        unpublishedBranches: d.repos.reduce(
          (n, r) => n + (r.linked ? r.branches.filter((b) => b.name !== r.defaultBranch && b.mine && !isPublished(r, b)).length : 0), 0),
        unlinkedRepos: d.repos.filter((r) => !r.linked).length,
      })),
    moveAnonRepos: (keys) =>
      later("moveAnonRepos", () => {
        if (d.profile === ANON) throw err({ code: "login_required" });
        const anon = openDrawer(ANON, null);
        const report = { moved: [] as string[], merged: [] as { key: string; branches: { from: string; to: string }[] }[] };
        for (const src of [...anon.repos]) {
          if (keys && !keys.includes(src.key)) continue;
          anon.repos.splice(anon.repos.indexOf(src), 1);
          const dst = d.repos.find((r) => r.key === src.key);
          if (!dst) {
            d.repos.push(src);
            report.moved.push(src.key);
            continue;
          }
          // 로그인 안 함 서랍의 내 브랜치(`refs/heads/*`)를 이름이 겹치지 않게 합쳐 넣는다
          const renamed: { from: string; to: string }[] = [];
          for (const b of src.branches) {
            if (!(b.name === src.defaultBranch ? !src.linked : b.mine)) continue;
            const same = branchOf(dst, b.name);
            if (b.draft === null && same && same.mine && sameContent(same.saved, b.saved)) continue;
            const to = freeName(dst.branches.map((x) => x.name), b.name);
            dst.branches.push({ ...b, name: to, mine: true, published: false, undo: [], redo: [] });
            if (to !== b.name) renamed.push({ from: b.name, to });
          }
          report.merged.push({ key: src.key, branches: renamed });
        }
        return report;
      }),
    moveRepo: (key, before) =>
      later("moveRepo", () => {
        const r = repo(key);
        if (before !== null) repo(before);
        d.repos.splice(d.repos.indexOf(r), 1);
        const at = before === null ? d.repos.length : d.repos.findIndex((x) => x.key === before);
        d.repos.splice(at, 0, r);
      }),
    getView: () => later("getView", () => ({ ...d.view })),
    setView: (value) =>
      later("setView", () => {
        d.view = { ...value };
      }),
    openExternal: (url) =>
      later("openExternal", () => {
        if (!url.startsWith(GITHUB_PREFIX)) throw err({ code: "bad_address" });
        opened.push(url);
      }),

    branches: (key) =>
      later("branches", () => {
        const r = repo(key);
        return sortBranches(r.branches.map((b) => branchInfo(r, b)));
      }),
    createBranch: (key, name, moveChanges) =>
      later("createBranch", () => {
        const clean = cleanBranchName(name);
        const r = repo(key);
        const from = cur(r);
        if (r.empty) throw err({ code: "read_only", key });
        if (r.needsAppUpdate) throw err({ code: "needs_app_update" });
        checkNewName(r.branches.map((b) => b.name), clean);
        const fromDefault = from.name === r.defaultBranch;
        const made = fromDefault ? forkBranch(from, clean, from.saved, r.defaultSeq) : forkBranch(from, clean, from.forkBase, from.forkSeq);
        if (moveChanges && (from.draft !== null || from.brought)) {
          from.draft = null;
          from.brought = false;
          // 옮겨 간 변경으로 되돌아가는 단계가 원래 브랜치에 남지 않게 한다
          from.undo = [];
          from.redo = [];
        }
        r.branches.push(made);
        r.current = clean;
        // 지운 브랜치와 같은 이름이면 그 브랜치로 보낸 끝난 제안이 새 브랜치에 보이지 않게 한다
        d.sent = d.sent.filter((p) => !(p.key === key && p.branch === clean && p.state !== "open"));
        return info(r);
      }),
    switchBranch: (key, name) =>
      later("switchBranch", () => {
        const r = repo(key);
        // 대소문자나 조합형만 다른 이름은 받지 않는다(목록에 적힌 그대로만)
        if (!branchOf(r, name)) throw err({ code: "unknown_branch", key, branch: name });
        r.current = name;
        return info(r);
      }),
    deleteBranch: (key, name) =>
      later("deleteBranch", () => {
        const n = name.normalize("NFC");
        const r = repo(key);
        if (foldName(n) === foldName(r.defaultBranch) || foldName(n) === foldName(r.current)) throw err({ code: "branch_in_use" });
        const b = branchOf(r, n);
        if (!b) throw err({ code: "unknown_branch", key, branch: n });
        if (!b.mine) throw err({ code: "branch_published" });
        if (isPublished(r, b)) {
          // GitHub에서 먼저 지운다: 로그인해야 하고, 열려 있던 제안은 닫힌 것이 아니라 거둔 것으로 적는다
          credentials();
          const open = d.sent.find((p) => p.key === key && p.branch === n && p.state === "open");
          if (open) {
            putSent({ ...open, state: "withdrawn", reply: null });
            d.verdicts.delete(sentKey(key, n));
            r.inbox = r.inbox.filter((i) => i.number !== open.number);
          }
          r.branches.splice(r.branches.indexOf(b), 1);
          return;
        }
        r.branches.splice(r.branches.indexOf(b), 1);
        d.sent = d.sent.filter((p) => !(p.key === key && p.branch === n));
      }),
    discardChanges: (key) =>
      later("discardChanges", () => {
        const b = cur(repo(key));
        if (b.draft === null && !b.brought) return;
        b.draft = null;
        b.brought = false;
        b.undo = [];
        b.redo = [];
      }),
    bringDefault: (key) =>
      later("bringDefault", () => {
        const r = repo(key);
        const b = cur(r);
        if (b.name === r.defaultBranch || !isEditable(r, b)) throw err({ code: "read_only", key });
        if (r.defaultSeq === b.forkSeq) return { changed: false, conflicts: [] };
        const def = defaultOf(r);
        const m = mergeContents(b.forkBase, def.saved, tipOf(b));
        b.undo.push(copyContent(tipOf(b)));
        if (b.undo.length > MAX_UNDO) b.undo.shift();
        b.redo = [];
        b.forkBase = copyContent(def.saved);
        b.forkSeq = r.defaultSeq;
        b.brought = true;
        setTip(b, m.content);
        return { changed: true, conflicts: conflictViews(m.conflicts) };
      }),
    publishPreview: (key) =>
      later("publishPreview", () => {
        const r = repo(key);
        return preview(r, publishable(r));
      }),
    publish: (key, branch, message, allowCopy) => later("publish", () => publishHeld(key, branch, message, allowCopy)),
    firstPublishCheck: (key) =>
      later("firstPublishCheck", () => {
        const { r, st } = thisComputerRepo(key);
        return {
          suggestedName: suggestName(contentOf(r).title),
          // 저장소를 만든 첫 지점("init")은 세지 않는다
          savePoints: Math.max(st.history.points.length - 1, 0),
          hasPending: st.draft !== null,
          title: contentOf(r).title,
        };
      }),
    firstPublish: (key, name, pendingMessage) =>
      later("firstPublish", () => {
        const { r, st } = thisComputerRepo(key);
        if (!isValidRepoName(name)) throw err({ code: "bad_address" });
        const owner = account?.login;
        const newKey = `${(owner ?? "").toLowerCase()}/${name.toLowerCase()}`;
        if (owner !== undefined && d.repos.some((x) => x.key === newKey)) throw err({ code: "already_added", key: newKey });
        if (!owner) throw err({ code: "login_required" });
        const message = pendingMessage.trim();
        if (st.draft !== null && message === "") throw err({ code: "invalid_name" });
        if (st.draft !== null) {
          st.saved = copyContent(st.draft);
          st.history.points.push({ id: "", time: now(), message, content: copyContent(st.saved) });
          st.draft = null;
          st.undo = [];
          st.redo = [];
        }
        // 저장 지점의 ID는 모두 새로 매긴다(브랜치끼리 나눠 가진 지점은 같은 새 ID)
        const ids = new Map<string, string>();
        for (const b of r.branches)
          for (const p of b.history.points) {
            if (!ids.has(p.id)) ids.set(p.id, nextPointId());
            p.id = ids.get(p.id)!;
          }
        Object.assign(r, { key: newKey, owner, name, linked: true });
        return info(r);
      }),
    proposalPreview: (key) =>
      later("proposalPreview", () => {
        const r = repo(key);
        const b = publishable(r);
        if (b.name === r.defaultBranch) throw err({ code: "read_only", key });
        const p = preview(r, b);
        const open = d.sent.find((x) => x.key === key && x.branch === b.name && x.state === "open");
        return {
          place: placeOf(r),
          publish: p.publishes ? p : null,
          diff: describePending(b.forkBase, tipOf(b)).summary,
          behind: Math.max(0, r.defaultSeq - b.forkSeq),
          open: open ? { number: open.number, state: open.state, url: open.url, reply: open.reply } : null,
        };
      }),
    sendProposal: (key, branch, message, allowCopy) =>
      later("sendProposal", () => {
        const r = repo(key);
        // 보낼 수 없는 브랜치는 게시하기 전에 거절한다(기본 브랜치를 게시해 버리지 않게)
        if (!r.linked || r.current === r.defaultBranch) throw err({ code: "read_only", key });
        // 셸처럼 보여 준 브랜치가 지금 브랜치가 아니면 아무것도 올리지 않는다
        if (r.current !== branch) throw err({ code: "branch_changed" });
        const me = credentials();
        publishHeld(key, branch, message, allowCopy);
        const b = cur(r);
        if (sameContent(defaultOf(r).saved, b.saved)) throw err({ code: "nothing_to_send" });
        const open = d.sent.find((p) => p.key === key && p.branch === b.name && p.state === "open");
        const number = open?.number ?? ++pullCounter;
        const record: SentProposal = {
          key, branch: b.name, number, title: open?.title ?? proposalTitle(message), sentAt: now(),
          targetOwner: r.owner, targetName: r.name, state: "open", url: `${GITHUB_PREFIX}${r.owner}/${r.name}/pull/${number}`, reply: null,
        };
        putSent(record);
        // 쓸 수 있는 저장소면 받은 제안에도 보인다
        if (canPush(r)) {
          r.inbox = r.inbox.filter((i) => i.number !== number);
          r.inbox.push({
            number, title: record.title, author: me.login, createdAt: record.sentAt, body: message.trim(), headSha: nextHead(),
            url: record.url, mine: true, unreadable: false, base: copyContent(b.forkBase), content: copyContent(b.saved),
          });
        }
        return { ...record };
      }),
    withdrawProposal: (key, branch) =>
      later("withdrawProposal", () => {
        credentials();
        const rec = d.sent.find((p) => p.key === key && p.branch === branch);
        if (!rec || rec.state !== "open") throw err({ code: "proposal_closed" });
        // GitHub에서 이미 결과가 났으면 닫지 않고 기록을 그 결과로 맞춘다
        const verdict = d.verdicts.get(sentKey(key, branch));
        d.verdicts.delete(sentKey(key, branch));
        const settled: SentProposal = verdict ? { ...rec, ...verdict } : { ...rec, state: "withdrawn", reply: null };
        putSent(settled);
        const r = d.repos.find((x) => x.key === key);
        if (r) r.inbox = r.inbox.filter((i) => i.number !== rec.number);
        return { ...settled };
      }),
    sentProposals: () =>
      later("sentProposals", () =>
        d.sent.map((x, i) => ({ x, i })).sort((a, b) => b.x.sentAt - a.x.sentAt || b.i - a.i).map(({ x }) => ({ ...x }))),
    sentOverlap: (key, branch) =>
      later("sentOverlap", (): ConflictView[] => {
        const r = repo(key);
        const b = branchOf(r, branch);
        if (!b) throw err({ code: "unknown_branch", key, branch });
        const def = defaultOf(r);
        if (sameContent(b.forkBase, def.saved) || sameContent(b.forkBase, b.saved)) return [];
        return conflictViews(mergeContents(b.forkBase, def.saved, b.saved).conflicts);
      }),
    checkSent: (key) =>
      later("checkSent", () => {
        credentials();
        return settleVerdicts(key);
      }),
    // 받은 제안을 볼 수 없는 저장소(쓸 권한이 없음)의 목록은 비어 있다
    inbox: (key) =>
      later("inbox", () => {
        const r = d.repos.find((x) => x.key === key);
        return r && receives(r) ? r.inbox.map(toIncoming) : [];
      }),
    reviewOpen: (key, number) =>
      later("reviewOpen", () => {
        credentials();
        const { r, inc } = proposalOf(key, number);
        return reviewOf(r, inc, []);
      }),
    review: (key, number, choices) =>
      later("review", () => {
        const { r, inc } = proposalOf(key, number);
        return reviewOf(r, inc, choices);
      }),
    reviewChanges: (key, number, choices, group) =>
      later("reviewChanges", () => {
        const { r, inc } = proposalOf(key, number);
        const m = merged(r, inc, choices);
        return describePending(defaultOf(r).saved, m.content).changes.filter((c) => changeGroup(c) === group);
      }),
    reviewItem: (key, number, choices, bundleId, id) =>
      later("reviewItem", () => {
        const { r, inc } = proposalOf(key, number);
        const m = merged(r, inc, choices);
        const before = locate(defaultOf(r).saved, bundleId, id);
        const after = locate(m.content, bundleId, id);
        if (!before && !after) throw err({ code: "unknown_entry", key, bundle: bundleId, entry: id });
        return { before, after };
      }),
    acceptProposal: (key, number, head, seen, choices, reply) =>
      later("acceptProposal", () => {
        const r = reviewable(key);
        credentials();
        const inc = incomingOf(r, number);
        if (head.trim().toLowerCase() !== inc.headSha.toLowerCase()) throw err({ code: "proposal_changed" });
        const m = merged(r, inc, choices);
        if (m.conflicts.some((c) => !seen.some((s) => sameKey(s, c)))) throw err({ code: "review_changed" });
        const def = defaultOf(r);
        const old = def.saved;
        def.saved = copyContent(m.content);
        // 주인이면 게시하지 않은 변경을 새 모습 위에 다시 얹는다
        if (def.draft) setTip(def, mergeContents(old, def.saved, def.draft).content);
        pushPoint(def, `제안 #${number} 수락: ${inc.title.trim()}`, def.saved);
        r.defaultSeq++;
        // 같은 커밋을 보낸 다른 제안은 이미 기본 브랜치에 들어갔으므로 함께 뺀다(코어의 수락 직후 걸러 내기)
        if (replyOf(reply)) say(key, number, credentials().login, reply.trim());
        const head0 = inc.headSha.toLowerCase();
        r.inbox = r.inbox.filter((i) => i.number !== number && i.headSha.toLowerCase() !== head0);
        if (inc.mine) {
          const rec = d.sent.find((p) => p.key === key && p.number === number);
          if (rec) putSent({ ...rec, state: "accepted", reply: replyOf(reply) });
        }
        return { conflicts: m.conflicts.length, replyFailed: false };
      }),
    declineProposal: (key, number, reply) =>
      later("declineProposal", () => {
        const r = reviewable(key);
        credentials();
        const inc = incomingOf(r, number);
        if (replyOf(reply)) say(key, number, credentials().login, reply.trim());
        r.inbox = r.inbox.filter((i) => i.number !== number);
        if (inc.mine) {
          const rec = d.sent.find((p) => p.key === key && p.number === number);
          if (rec) putSent({ ...rec, state: "declined", reply: replyOf(reply) });
        }
        return { replyFailed: false };
      }),
    proposalComments: (key, number) => later("proposalComments", () => talkOf(key, number)),
    proposalActivity: () =>
      later("proposalActivity", () => {
        const me = credentials();
        const ids = new Map<string, { key: string; number: number }>();
        for (const p of d.sent) ids.set(`${p.key}#${p.number}`, { key: p.key, number: p.number });
        for (const r of d.repos) for (const i of r.inbox) ids.set(`${r.key}#${i.number}`, { key: r.key, number: i.number });
        return [...ids].flatMap(([id, at]) => {
          const last = (talk.get(id) ?? []).filter((c) => c.author !== me.login).slice(-1)[0];
          return last ? [{ ...at, at: last.at, author: last.author }] : [];
        });
      }),
    addProposalComment: (key, number, body) =>
      later("addProposalComment", () => {
        const text = body.trim();
        if (text === "" || text.length > 10000) throw err({ code: "internal", detail: "댓글이 비었거나 너무 깁니다" });
        talkOf(key, number);
        say(key, number, credentials().login, text);
        return talkOf(key, number);
      }),
    startHere: (address) =>
      later("startHere", () => {
        const a = address.trim();
        if (!/^[\w.-]+\/[\w.-]+$/.test(a)) throw err({ code: "bad_address" });
        const me = credentials();
        const [owner] = a.split("/");
        if (!sameLogin(me.login, owner) && !writable.has(a)) throw err({ code: "no_permission" });
        if (d.repos.some((x) => x.key === a)) throw err({ code: "already_added", key: a });
        const r = newRepo(a, a.split("/")[1], [{ time: now(), message: "init", content: emptyContent(a.split("/")[1]) }]);
        d.repos.push(r);
        return info(r);
      }),
    startEmpty: (key) =>
      later("startEmpty", () => {
        const r = repo(key);
        if (!(r.linked && canPush(r)) || !r.empty) throw err({ code: "read_only", key });
        credentials();
        r.empty = false;
        const def = defaultOf(r);
        def.history = seedHistory([{ time: now(), message: "init", content: copyContent(def.saved) }], nextPointId);
        return info(r);
      }),
    getSettings: () => later("getSettings", () => ({ ...settings })),
    setSettings: (value) =>
      later("setSettings", () => {
        settings = { ...value };
      }),
    copyText: (text) =>
      later("copyText", () => {
        mock.lastCopied = text;
      }),

    signIn: (next) => login(next),
    setLogin(result, next = DEFAULT_ACCOUNT) {
      loginResult = { result, account: next };
    },
    opened,
    remoteEdit: (key, op) => void repo(key).remote.push(op),
    setConflicts(key, conflicts) {
      repo(key).conflicts = [...conflicts];
    },
    setAccess: (key, access) => void (access === "write" ? writable.add(key) : writable.delete(key)),
    settleSent: (key, branch, state, reply) => void d.verdicts.set(sentKey(key, branch), { state, reply: reply ?? null }),
    removeBundle(key, id) {
      const c = contentOf(repo(key));
      c.bundles.splice(c.bundles.indexOf(findBundle(key, id)), 1);
    },
    markUnreadable(key, point) {
      const h = history(key);
      if (!h.points.some((p) => p.id === point)) throw err({ code: "unknown_point", key, point });
      h.unreadable.add(point);
    },
    remoteComment: (key, number, author, body) => say(key, number, author, body),
    failNext: (method, error) => void failures.set(method, error),
    failAfterNext: (method, error) => void failuresAfter.set(method, error),
    publishAlreadyThere: (key) => void (repo(key).alreadyThere = true),
    setRefreshResult: (key, changed) => void (repo(key).refreshChanged = changed),
    fillEmpty: (key) => void (repo(key).fill = true),
  };
  return mock;
}
