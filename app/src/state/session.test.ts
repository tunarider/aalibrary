import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMock, setApiForTests, type Children, type MockApi, type RefreshOutcome } from "../api";
import { useSearch } from "../nav/searchStore";
import type { OpenTarget } from "../nav/Tree";
import { useTreeData } from "../nav/useTreeData";
import { useHistory } from "./history";
import { useLibrary } from "./library";
import { startPersisting } from "./persist";
import { useSent } from "./sent";
import { account, inDrawer, onDrawerChange, useSession } from "./session";
import { startUp } from "./startup";
import { useTabs } from "./tabs";
import { useUi } from "./ui";

const SAMPLE = "someone/샘플";
const SPECIAL = "tuna/특수효과";
const ui0 = useUi.getState();
const tabs0 = useTabs.getState();
const lib0 = useLibrary.getState();
const session0 = useSession.getState();
const history0 = useHistory.getState();
const search0 = useSearch.getState();
const tree0 = useTreeData.getState();
const bundleTab = (key: string): OpenTarget => ({ kind: "bundle", repoKey: key, id: "b" });
const keys = (): string[] => useLibrary.getState().repos.map((r) => r.key);
let mock: MockApi;

beforeEach(async () => {
  mock = createMock();
  setApiForTests(mock);
  useUi.setState(ui0, true);
  useTabs.setState(tabs0, true);
  useLibrary.setState(lib0, true);
  useSession.setState(session0, true);
  useHistory.setState(history0, true);
  useSearch.setState(search0, true);
  useTreeData.setState(tree0, true);
  expect(await startUp()).toBe(true);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** 로그인해 계정의 서랍으로 바꾸고, 다시 읽기가 끝날 때까지 기다린다 */
async function signIn(): Promise<void> {
  await useSession.getState().apply(await mock.loginWait());
}

describe("세션", () => {
  it("시작하면 로그인 안 함 서랍의 세션을 읽는다", () => {
    expect(useSession.getState().session).toMatchObject({ profile: "anon", account: null, epoch: 0 });
    expect(account()).toBeNull();
    expect(keys()).toEqual([SAMPLE]);
  });

  it("epoch가 바뀌면 탭과 저장소 목록을 비우고 새 서랍의 것을 읽는다", async () => {
    useTabs.getState().pin(bundleTab(SAMPLE));
    useUi.getState().select({ repoKey: SAMPLE, kind: "repo", id: SAMPLE });
    useUi.getState().setFlash("알림");
    useSearch.setState({ query: "AA", status: "done" });
    await useHistory.getState().load(SAMPLE);
    expect(useHistory.getState().pages[SAMPLE]).toBeDefined();

    await signIn();

    expect(account()).toEqual({ login: "tuna", id: 1 });
    expect(useTabs.getState()).toMatchObject({ tabs: [], activeId: null });
    expect(useUi.getState().selection).toBeNull();
    expect(useUi.getState().flash).toBeNull();
    expect(useSearch.getState()).toMatchObject({ query: "", hits: [], status: "idle" });
    expect(useHistory.getState().pages).toEqual({});
    expect(keys()).toContain(SPECIAL);
    expect(useLibrary.getState().loaded).toBe(true);
  });

  it("epoch가 같으면 아무것도 비우지 않는다", async () => {
    const reset = vi.fn();
    const off = onDrawerChange(reset);
    useTabs.getState().pin(bundleTab(SAMPLE));
    const repos = useLibrary.getState().repos;
    const s = useSession.getState().session!;
    await useSession.getState().apply({ ...s, anonRepos: 3 });
    off();
    expect(reset).not.toHaveBeenCalled();
    expect(useSession.getState().session?.anonRepos).toBe(3);
    expect(useTabs.getState().tabs.map((t) => t.target)).toEqual([bundleTab(SAMPLE)]);
    expect(useLibrary.getState().repos).toBe(repos);
  });

  it("서랍이 바뀐 뒤에 끝난 요청의 결과는 버린다", async () => {
    let resolve: (v: string) => void = () => undefined;
    const slow = new Promise<string>((ok) => { resolve = ok; });
    const p = inDrawer(slow);
    const s = useSession.getState().session!;
    const applied = useSession.getState().apply({ ...s, epoch: s.epoch + 1 });
    resolve("옛 서랍의 답");
    expect(await p).toBeUndefined();
    await applied;
    // 실패도 버린다
    let reject: (e: unknown) => void = () => undefined;
    const failing = inDrawer(new Promise((_ok, no) => { reject = no; }));
    await useSession.getState().apply({ ...s, epoch: s.epoch + 2 });
    reject({ code: "network" });
    expect(await failing).toBeUndefined();
    // 서랍이 그대로면 결과를 돌려준다
    expect(await inDrawer(Promise.resolve(7))).toBe(7);
    await expect(inDrawer(Promise.reject({ code: "network" }))).rejects.toEqual({ code: "network" });
  });

  it("library.refresh가 서랍이 바뀐 뒤 끝나면 저장소 목록을 건드리지 않는다", async () => {
    let finish: (o: RefreshOutcome) => void = () => undefined;
    vi.spyOn(mock, "refresh").mockImplementation(() => new Promise((ok) => { finish = ok; }));
    const heard = vi.fn();
    const off = useLibrary.getState().onRefreshed(heard);
    const running = useLibrary.getState().refresh(SAMPLE, true);
    expect(useLibrary.getState().refreshing[SAMPLE]).toBe("running");

    await signIn();
    const repos = useLibrary.getState().repos;
    const version = useLibrary.getState().version;
    const old = (await mock.repos()).find((r) => r.key === SAMPLE)!;
    finish({ changed: true, mergedConflicts: 0, notes: [], repo: old, settled: [] });
    await running;
    off();

    expect(useLibrary.getState().repos).toBe(repos);
    expect(useLibrary.getState().version).toBe(version);
    expect(useLibrary.getState().refreshing).toEqual({});
    expect(heard).not.toHaveBeenCalled();
    // 새 서랍에서 같은 저장소를 다시 새로고침할 수 있다(옛 요청이 막지 않는다)
    vi.mocked(mock.refresh).mockRestore();
    await useLibrary.getState().refresh(SAMPLE, true);
    expect(useLibrary.getState().refreshing[SAMPLE]).toBe("idle");
  });

  it("library.refresh가 목록을 다시 읽는 사이 서랍이 바뀌면 새 서랍에 표시도 알림도 남기지 않는다", async () => {
    let release: () => void = () => undefined;
    const real = mock.repos.bind(mock);
    const repos = vi.spyOn(mock, "repos").mockImplementationOnce(() => new Promise((ok) => { release = () => ok(real()); }));
    mock.setRefreshResult(SAMPLE, true);
    const heard = vi.fn();
    const off = useLibrary.getState().onRefreshed(heard);
    const running = useLibrary.getState().refresh(SAMPLE, true);
    await vi.waitFor(() => expect(repos).toHaveBeenCalled());

    await signIn();
    const list = useLibrary.getState().repos;
    expect(list.map((r) => r.key)).toContain(SAMPLE);
    release();
    await running;
    off();

    expect(useLibrary.getState().repos).toBe(list);
    expect(useLibrary.getState().refreshing).toEqual({});
    expect(useLibrary.getState().version).toEqual({});
    expect(heard).not.toHaveBeenCalled();
  });

  it("보낸 제안의 목록을 읽는 사이 서랍이 바뀌면 옛 서랍의 목록을 버린다", async () => {
    let release: () => void = () => undefined;
    const real = mock.sentProposals.bind(mock);
    vi.spyOn(mock, "sentProposals").mockImplementationOnce(() => new Promise((ok) => { release = () => ok([{ key: SAMPLE, branch: "옛" } as never]); }));
    const loading = useSent.getState().load();
    await signIn();
    const fresh = await real();
    expect(useSent.getState().list).toEqual(fresh);
    release();
    await loading;
    expect(useSent.getState().list).toEqual(fresh);
  });

  it("결과 확인이 서랍이 바뀐 뒤 끝나면 목록도 알림도 건드리지 않는다", async () => {
    await signIn();
    let release: () => void = () => undefined;
    vi.spyOn(mock, "checkSent").mockImplementationOnce(() => new Promise((ok) => { release = () => ok([{ key: SAMPLE, branch: "옛", state: "accepted", title: "옛" } as never]); }));
    const load = vi.spyOn(mock, "sentProposals");
    const checking = useSent.getState().check();
    await useSession.getState().apply(await mock.logout(false));
    load.mockClear();
    release();
    await checking;
    expect(load).not.toHaveBeenCalled();
    expect(useUi.getState().flash).toBeNull();
  });

  it("시작할 때 세션을 읽지 못했어도, 나중에 로그인하면 서랍을 갈아 끼우고 옛 탭을 새 서랍에 저장하지 않는다", async () => {
    vi.useFakeTimers();
    useSession.setState(session0, true);
    useTabs.setState(tabs0, true);
    mock.failNext("account", { code: "internal", detail: "x" });
    await mock.setView({ pinned: [bundleTab(SAMPLE)], activeId: null });
    expect(await startUp()).toBe(true);
    expect(useSession.getState().session?.epoch).toBe(-1);
    expect(useTabs.getState().tabs.map((t) => t.target)).toEqual([bundleTab(SAMPLE)]);
    const stop = startPersisting();
    const setView = vi.spyOn(mock, "setView");
    useTabs.getState().openPreview({ kind: "bundle", repoKey: SAMPLE, id: "x" });
    useTabs.getState().pin({ kind: "bundle", repoKey: SAMPLE, id: "x" });

    await signIn();
    expect(useTabs.getState().tabs).toEqual([]);
    expect(keys()).toContain(SPECIAL);
    await vi.advanceTimersByTimeAsync(2000);
    stop();
    expect(setView).not.toHaveBeenCalled();
    expect(await mock.getView()).toEqual({});
  });

  it("로그인 직전에 바꾼 고정 탭의 저장은 새 서랍에 닿지 않는다", async () => {
    vi.useFakeTimers();
    const stop = startPersisting();
    const setView = vi.spyOn(mock, "setView");
    useTabs.getState().pin(bundleTab(SAMPLE));
    await vi.advanceTimersByTimeAsync(200);
    await signIn();
    await vi.advanceTimersByTimeAsync(2000);
    expect(setView).not.toHaveBeenCalled();
    expect(await mock.getView()).toEqual({});
    // 새 서랍에서 바꾼 것은 그 서랍에 저장한다
    useTabs.getState().pin(bundleTab(SPECIAL));
    await vi.advanceTimersByTimeAsync(500);
    stop();
    expect(await mock.getView()).toMatchObject({ pinned: [bundleTab(SPECIAL)] });
  });

  it("고정 탭은 서랍마다 따로 되살아난다", async () => {
    await mock.setView({ pinned: [bundleTab(SAMPLE)], activeId: `bundle:${SAMPLE}:b` });
    await signIn();
    expect(useTabs.getState().tabs).toEqual([]);
    await mock.setView({ pinned: [bundleTab(SPECIAL)], activeId: null });

    await useSession.getState().apply(await mock.logout(false));
    expect(useTabs.getState().tabs.map((t) => t.target)).toEqual([bundleTab(SAMPLE)]);
    expect(useTabs.getState().activeId).toBe(`bundle:${SAMPLE}:b`);

    await signIn();
    expect(useTabs.getState().tabs.map((t) => t.target)).toEqual([bundleTab(SPECIAL)]);
  });

  it("다른 서랍의 저장소를 가리키는 고정 탭은 되살리지 않는다", async () => {
    await signIn();
    await mock.setView({ pinned: [bundleTab(SPECIAL), bundleTab("gone/repo")], activeId: null });
    await useSession.getState().apply(await mock.logout(false));
    await signIn();
    expect(useTabs.getState().tabs.map((t) => t.target)).toEqual([bundleTab(SPECIAL)]);
  });

  it("a drawer change clears the expansion and restores the new drawer's; the old drawer's view is not overwritten with the new state", async () => {
    vi.useFakeTimers();
    const stop = startPersisting();
    const expanded = (): string[] => [...useTreeData.getState().expanded];
    useTreeData.getState().expand([`repo:${SAMPLE}`]);
    await vi.advanceTimersByTimeAsync(500);
    expect(await mock.getView()).toMatchObject({ expanded: [`repo:${SAMPLE}`] });

    await signIn();
    expect(expanded()).toEqual([]);
    expect(useTreeData.getState().children.size).toBe(0);
    useTreeData.getState().expand([`repo:${SPECIAL}`]);
    await vi.advanceTimersByTimeAsync(500);
    expect(await mock.getView()).toMatchObject({ expanded: [`repo:${SPECIAL}`] });

    const setView = vi.spyOn(mock, "setView");
    await useSession.getState().apply(await mock.logout(false));
    expect(expanded()).toEqual([`repo:${SAMPLE}`]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(await mock.getView()).toMatchObject({ expanded: [`repo:${SAMPLE}`] });

    await signIn();
    expect(expanded()).toEqual([`repo:${SPECIAL}`]);
    await vi.advanceTimersByTimeAsync(2000);
    stop();
    // 서랍을 오가는 동안 어느 서랍의 view.json도 다시 쓰지 않았다
    expect(setView).not.toHaveBeenCalled();
  });

  it("an old drawer's child answer arriving after the change is dropped", async () => {
    let release: (c: Children) => void = () => undefined;
    const real = mock.children.bind(mock);
    vi.spyOn(mock, "children").mockImplementationOnce(() => new Promise((ok) => { release = ok; }));
    useTreeData.getState().expand([`repo:${SAMPLE}`]);
    await signIn();
    expect(keys()).toContain(SAMPLE);
    // 새 서랍에서도 같은 저장소를 펼쳐 둔다(읽기는 진짜 답으로)
    useTreeData.getState().expand([`repo:${SAMPLE}`]);
    const fresh = await real(SAMPLE, null);
    await vi.waitFor(() => expect(useTreeData.getState().children.get(`repo:${SAMPLE}`)).toEqual(fresh));
    release({ folders: [{ id: "옛폴더", name: "옛 서랍의 폴더", parentId: null } as never], bundles: [] });
    await new Promise((r) => setTimeout(r, 0));
    expect(useTreeData.getState().children.get(`repo:${SAMPLE}`)).toEqual(fresh);
  });

  it("세션을 읽지 못하면 로그인 안 함으로 보고 던지지 않는다", async () => {
    useSession.setState(session0, true);
    mock.failNext("account", { code: "internal", detail: "x" });
    await useSession.getState().load();
    expect(useSession.getState().session).toMatchObject({ profile: "anon", account: null });
  });
});
