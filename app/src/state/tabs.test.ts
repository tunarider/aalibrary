import { describe, expect, it } from "vitest";
import {
  activate, selectRepoOfClosedBundles, close, closeTabsOfRemovedRepos, evictClosedBundles, evictStaleBundles, createTabsStore,
  dropRepo, openPreview, pin, tabIdOf, type TabsState,
} from "./tabs";
import { createUiStore } from "./ui";
import { createMock, type RepoInfo } from "../api";
import type { OpenTarget } from "../nav/Tree";
import { createLibraryStore } from "./library";
import { mixedWorld } from "../test/worlds";


const a: OpenTarget = { kind: "bundle", repoKey: "o/n", id: "a" };
const b: OpenTarget = { ...a, id: "b" };
const c: OpenTarget = { ...a, id: "c" };
const empty: TabsState = { tabs: [], activeId: null };

describe("탭 순수 함수", () => {
  it("openPreview: 미리보기 탭은 하나뿐이고 내용만 바뀐다", () => {
    let s = openPreview(empty, a);
    expect(s.tabs).toHaveLength(1);
    expect(s.tabs[0].pinned).toBe(false);
    expect(s.activeId).toBe(tabIdOf(a));
    s = openPreview(s, b);
    expect(s.tabs).toHaveLength(1);
    expect(s.tabs[0].target).toEqual(b);
    expect(s.activeId).toBe(tabIdOf(b));
  });

  it("미리보기 탭이 바뀌면 자리를 지키고 제목은 비운다", () => {
    const d: OpenTarget = { ...a, id: "d" };
    let s = pin(empty, a);
    s = openPreview(s, b);
    s = pin(s, c);
    s = { ...s, tabs: s.tabs.map((t) => (t.id === tabIdOf(b) ? { ...t, title: "B" } : t)) };
    s = openPreview(s, d);
    expect(s.tabs.map((t) => t.target.id)).toEqual(["a", "d", "c"]);
    expect(s.tabs[1].title).toBeNull();
    expect(s.tabs[1].pinned).toBe(false);
  });

  it("고정된 탭을 openPreview하면 활성화만 하고 미리보기 탭은 그대로", () => {
    let s = openPreview(empty, a);
    s = pin(s, b);
    s = openPreview(s, a);
    expect(s.tabs.map((t) => [t.target.id, t.pinned])).toEqual([["a", false], ["b", true]]);
    s = openPreview(s, b);
    expect(s.activeId).toBe(tabIdOf(b));
    expect(s.tabs.map((t) => [t.target.id, t.pinned])).toEqual([["a", false], ["b", true]]);
  });

  it("규칙 시나리오: b 고정, c 미리보기, b 다시 열기, a 고정", () => {
    let s = openPreview(empty, a);
    s = openPreview(s, b);
    s = pin(s, b);
    s = openPreview(s, c);
    expect(s.tabs.map((t) => [t.target.id, t.pinned])).toEqual([["b", true], ["c", false]]);
    expect(s.activeId).toBe(tabIdOf(c));
    s = openPreview(s, b);
    expect(s.tabs).toHaveLength(2);
    expect(s.activeId).toBe(tabIdOf(b));
    expect(s.tabs[1].target).toEqual(c);
    expect(s.tabs[1].pinned).toBe(false);
    s = pin(s, a);
    expect(s.tabs.map((t) => t.target.id)).toEqual(["b", "c", "a"]);
    expect(s.tabs[2].pinned).toBe(true);
    expect(s.activeId).toBe(tabIdOf(a));
  });

  it("pin: 미리보기 탭이면 그 자리에서 고정으로 바뀐다", () => {
    let s = openPreview(empty, a);
    s = pin(s, a);
    expect(s.tabs).toHaveLength(1);
    expect(s.tabs[0].pinned).toBe(true);
    expect(s.activeId).toBe(tabIdOf(a));
  });

  it("close: 활성 탭을 닫으면 오른쪽, 없으면 왼쪽, 마지막이면 null", () => {
    let s = pin(pin(pin(empty, a), b), c);
    s = activate(s, tabIdOf(b));
    s = close(s, tabIdOf(b));
    expect(s.activeId).toBe(tabIdOf(c));
    s = close(s, tabIdOf(c));
    expect(s.activeId).toBe(tabIdOf(a));
    s = close(s, tabIdOf(a));
    expect(s).toEqual(empty);
  });

  it("close: 활성이 아닌 탭을 닫아도 활성은 그대로", () => {
    let s = pin(pin(empty, a), b);
    s = close(s, tabIdOf(a));
    expect(s.activeId).toBe(tabIdOf(b));
  });

  it("dropRepo: 그 저장소의 탭을 모두 닫고 활성이 사라지면 이웃이 활성", () => {
    const other: OpenTarget = { kind: "bundle", repoKey: "x/y", id: "b" };
    let s = pin(pin(pin(empty, a), other), b);
    s = activate(s, tabIdOf(a));
    s = dropRepo(s, "o/n");
    expect(s.tabs.map((t) => t.target.repoKey)).toEqual(["x/y"]);
    expect(s.activeId).toBe(tabIdOf(other));
    expect(dropRepo(s, "x/y")).toEqual(empty);
  });
});

describe("useTabs 저장소", () => {
  it("restore: 고정 탭을 순서대로 만들고 activeId가 있으면 활성, 없으면 마지막", () => {
    const s = createTabsStore();
    s.getState().restore([a, b, c], tabIdOf(b));
    expect(s.getState().tabs.map((t) => t.pinned)).toEqual([true, true, true]);
    expect(s.getState().activeId).toBe(tabIdOf(b));
    s.getState().restore([a, b], "nope");
    expect(s.getState().activeId).toBe(tabIdOf(b));
    s.getState().restore([], null);
    expect(s.getState().activeId).toBeNull();
  });

  it("setScroll은 그 탭의 scrollTop만 바꾼다. 새 탭은 0이다", () => {
    const s = createTabsStore();
    s.getState().pin(a);
    s.getState().pin(b);
    expect(s.getState().tabs.map((t) => t.scrollTop)).toEqual([0, 0]);
    const before = s.getState().tabs;
    s.getState().setScroll(tabIdOf(b), 420);
    expect(s.getState().tabs.map((t) => t.scrollTop)).toEqual([0, 420]);
    expect(s.getState().tabs[0]).toBe(before[0]);
    // 없는 탭이나 같은 값이면 아무 일도 없다
    const now = s.getState().tabs;
    s.getState().setScroll("nope", 5);
    s.getState().setScroll(tabIdOf(b), 420);
    expect(s.getState().tabs).toBe(now);
  });

  it("restore가 scrollTop을 되살리고, 없거나 틀린 값이면 0이다", () => {
    const s = createTabsStore();
    s.getState().restore([{ ...a, scrollTop: 300 }, b], null);
    expect(s.getState().tabs.map((t) => t.scrollTop)).toEqual([300, 0]);
    expect(s.getState().tabs[0].target).toEqual(a);
  });

  it("setTitle은 그 탭에 제목을 넣는다", () => {
    const s = createTabsStore();
    s.getState().openPreview(a);
    s.getState().setTitle(tabIdOf(a), "基本");
    expect(s.getState().tabs[0].title).toBe("基本");
  });

  it("액션이 순수 함수와 같게 동작한다", () => {
    const s = createTabsStore();
    s.getState().openPreview(a);
    s.getState().pin(b);
    s.getState().activate(tabIdOf(a));
    expect(s.getState().activeId).toBe(tabIdOf(a));
    s.getState().close(tabIdOf(a));
    s.getState().dropRepo("o/n");
    expect(s.getState().tabs).toEqual([]);
  });
});

describe("구독 해제와 탭", () => {
  it("저장소가 목록에서 사라지면 그 저장소의 탭이 닫힌다", async () => {
    const lib = createLibraryStore(createMock(mixedWorld()));
    await lib.getState().load();
    const tabs = createTabsStore();
    const stop = closeTabsOfRemovedRepos(tabs, lib);
    tabs.getState().pin({ kind: "bundle", repoKey: "someone/샘플", id: "x" });
    tabs.getState().pin({ kind: "bundle", repoKey: "someone/empty-lib", id: "b" });
    await lib.getState().unsubscribe("someone/샘플");
    expect(tabs.getState().tabs.map((t) => t.target.repoKey)).toEqual(["someone/empty-lib"]);
    stop();
    await lib.getState().unsubscribe("someone/empty-lib");
    expect(tabs.getState().tabs).toHaveLength(1);
  });
});

describe("evictClosedBundles", () => {
  const view = (id: string) => ({
    info: { id, title: id, parentId: null, tags: [], source: null, aaCount: 0 },
    folders: [],
    entries: [],
  });
  const KEY = "someone/샘플";
  async function setup() {
    const lib = createLibraryStore(createMock(mixedWorld()));
    await lib.getState().load();
    const tabs = createTabsStore();
    const stop = evictClosedBundles(tabs, lib);
    return { lib, tabs, stop };
  }
  const bundle = (id: string): OpenTarget => ({ kind: "bundle", repoKey: KEY, id });

  it("탭을 닫으면 그 묶음의 캐시를 버리고 열린 탭의 것은 둔다", async () => {
    const { lib, tabs } = await setup();
    tabs.getState().pin(bundle("a"));
    tabs.getState().pin(bundle("b"));
    lib.getState().setBundle(KEY, view("a"));
    lib.getState().setBundle(KEY, view("b"));
    tabs.getState().close(tabIdOf(bundle("a")));
    expect(Object.keys(lib.getState().bundles)).toEqual([`${KEY}:b`]);
  });

  it("미리보기 탭이 다른 것으로 바뀌면 이전 묶음의 캐시를 버린다", async () => {
    const { lib, tabs } = await setup();
    tabs.getState().openPreview(bundle("a"));
    lib.getState().setBundle(KEY, view("a"));
    tabs.getState().openPreview(bundle("b"));
    expect(lib.getState().bundles).toEqual({});
  });

  it("저장소의 탭이 한꺼번에 닫혀도 버린다", async () => {
    const { lib, tabs } = await setup();
    tabs.getState().pin(bundle("a"));
    lib.getState().setBundle(KEY, view("a"));
    tabs.getState().dropRepo(KEY);
    expect(lib.getState().bundles).toEqual({});
  });

  it("해제하면 더는 버리지 않는다", async () => {
    const { lib, tabs, stop } = await setup();
    tabs.getState().pin(bundle("a"));
    lib.getState().setBundle(KEY, view("a"));
    stop();
    tabs.getState().close(tabIdOf(bundle("a")));
    expect(Object.keys(lib.getState().bundles)).toHaveLength(1);
  });
});

describe("selectRepoOfClosedBundles", () => {
  const repoRow = { repoKey: "o/n", kind: "repo", id: "o/n" };
  function setup() {
    const tabs = createTabsStore();
    const ui = createUiStore();
    const lib = createLibraryStore(createMock(mixedWorld()));
    lib.setState({ repos: [{ key: "o/n" } as RepoInfo] });
    const stop = selectRepoOfClosedBundles(tabs, ui, lib);
    return { tabs, ui, lib, stop };
  }

  it("고른 AA가 든 묶음의 탭을 닫으면 선택을 그 저장소 줄로 옮기고, 다른 탭을 닫을 때는 그대로 둔다", () => {
    const { tabs, ui } = setup();
    tabs.getState().pin(a);
    tabs.getState().pin(b);
    const aa = { repoKey: "o/n", kind: "aa" as const, id: "x", bundleId: "a" };
    ui.getState().select(aa);
    tabs.getState().close(tabIdOf(b));
    expect(ui.getState().selection).toEqual(aa);
    tabs.getState().close(tabIdOf(a));
    expect(ui.getState().selection).toEqual(repoRow);
  });

  it("고른 묶음의 탭을 닫거나 저장소의 탭이 한꺼번에 닫혀도 저장소 줄로 옮기고, 목록에 없는 저장소면 비운다", () => {
    const { tabs, ui, lib } = setup();
    tabs.getState().pin(a);
    ui.getState().select({ repoKey: "o/n", kind: "bundle", id: "a" });
    tabs.getState().close(tabIdOf(a));
    expect(ui.getState().selection).toEqual(repoRow);
    tabs.getState().pin(b);
    ui.getState().select({ repoKey: "o/n", kind: "aa", id: "x", bundleId: "b" });
    tabs.getState().dropRepo("o/n");
    expect(ui.getState().selection).toEqual(repoRow);
    lib.setState({ repos: [] });
    tabs.getState().pin(b);
    ui.getState().select({ repoKey: "o/n", kind: "aa", id: "x", bundleId: "b" });
    tabs.getState().dropRepo("o/n");
    expect(ui.getState().selection).toBeNull();
  });

  it("탭이 없던 묶음을 고른 것은 건드리지 않는다", () => {
    const { tabs, ui } = setup();
    tabs.getState().pin(a);
    ui.getState().select({ repoKey: "o/n", kind: "bundle", id: "c" });
    tabs.getState().close(tabIdOf(a));
    expect(ui.getState().selection).toEqual({ repoKey: "o/n", kind: "bundle", id: "c" });
  });
});

describe("evictStaleBundles", () => {
  const KEY = "someone/샘플";
  const OTHER = "someone/empty-lib";
  const view = (id: string) => ({
    info: { id, title: id, parentId: null, tags: [], source: null, aaCount: 0 },
    folders: [],
    entries: [],
  });

  it("저장소의 version이 오르면 그 저장소의 활성이 아닌 탭의 묶음 캐시를 버린다", async () => {
    const lib = createLibraryStore(createMock(mixedWorld()));
    await lib.getState().load();
    const tabs = createTabsStore();
    const stop = evictStaleBundles(tabs, lib);
    tabs.getState().pin({ kind: "bundle", repoKey: OTHER, id: "c" });
    tabs.getState().pin({ kind: "bundle", repoKey: KEY, id: "a" });
    tabs.getState().pin({ kind: "bundle", repoKey: KEY, id: "b" });
    lib.getState().setBundle(KEY, view("a"));
    lib.getState().setBundle(KEY, view("b"));
    lib.getState().setBundle(OTHER, view("c"));
    lib.setState((s) => ({ version: { ...s.version, [KEY]: 1 } }));
    expect(Object.keys(lib.getState().bundles).sort()).toEqual([`${OTHER}:c`, `${KEY}:b`]);
    stop();
    lib.getState().setBundle(KEY, view("a"));
    lib.setState((s) => ({ version: { ...s.version, [KEY]: 2 } }));
    expect(Object.keys(lib.getState().bundles)).toContain(`${KEY}:a`);
  });
});

describe("retarget", () => {
  it("고정된 활성 탭의 대상이 바뀌고 자리와 고정, 활성이 따라간다", () => {
    const store = createTabsStore();
    store.getState().pin(a);
    store.getState().pin(b);
    store.getState().pin(c);
    store.getState().activate(tabIdOf(b));
    store.getState().setTitle(tabIdOf(b), "옛 이름");
    const to: OpenTarget = { kind: "bundle", repoKey: "o/other", id: "z" };
    store.getState().retarget(b, to);
    const s = store.getState();
    expect(s.tabs.map((x) => x.id)).toEqual([tabIdOf(a), tabIdOf(to), tabIdOf(c)]);
    expect(s.tabs[1]).toMatchObject({ target: to, pinned: true });
    expect(s.activeId).toBe(tabIdOf(to));
  });

  it("미리보기 탭도 미리보기인 채로 따라간다", () => {
    const store = createTabsStore();
    store.getState().openPreview(a);
    store.getState().retarget(a, b);
    expect(store.getState().tabs).toHaveLength(1);
    expect(store.getState().tabs[0]).toMatchObject({ target: b, pinned: false });
  });

  it("to의 탭이 이미 있으면 from의 탭만 닫힌다", () => {
    const store = createTabsStore();
    store.getState().pin(a);
    store.getState().pin(b);
    store.getState().retarget(a, b);
    expect(store.getState().tabs.map((x) => x.id)).toEqual([tabIdOf(b)]);
  });

  it("from의 탭이 없으면 아무 일도 없다", () => {
    const store = createTabsStore();
    store.getState().pin(a);
    store.getState().retarget(b, c);
    expect(store.getState().tabs.map((x) => x.id)).toEqual([tabIdOf(a)]);
  });
});
