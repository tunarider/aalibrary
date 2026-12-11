import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMock, setApiForTests, type MockApi } from "../api";
import type { OpenTarget } from "../nav/Tree";
import { useTreeData } from "../nav/useTreeData";
import { drawerChanged } from "./drawer";
import { applySaved, restoreView, startPersisting, toSaved, toView } from "./persist";
import { useLibrary } from "./library";
import { startUp } from "./startup";
import { tabIdOf, useTabs } from "./tabs";
import { useUi } from "./ui";

const ui0 = useUi.getState();
const tabs0 = useTabs.getState();
const tree0 = useTreeData.getState();
const repo: OpenTarget = { kind: "bundle", repoKey: "o/n", id: "b0" };
const bundle: OpenTarget = { kind: "bundle", repoKey: "o/n", id: "b1" };
const lost: OpenTarget = { kind: "bundle", repoKey: "gone/repo", id: "b2" };
let mock: MockApi;

beforeEach(() => {
  mock = createMock();
  setApiForTests(mock);
  useUi.setState(ui0, true);
  useTabs.setState(tabs0, true);
  useTreeData.setState(tree0, true);
});
afterEach(() => vi.useRealTimers());

/** 그 저장소의 묶음 둘(트리를 내려가며 처음 만나는 것들) */
async function twoBundles(key: string): Promise<{ id: string }[]> {
  const found: { id: string }[] = [];
  const walk = async (parent: string | null): Promise<void> => {
    const c = await mock.children(key, parent);
    found.push(...c.bundles);
    for (const f of c.folders) if (found.length < 2) await walk(f.id);
  };
  await walk(null);
  return found.slice(0, 2);
}

describe("applySaved", () => {
  it("MLT 내보내기 인코딩을 읽고 쓴다. 모르는 값은 UTF-8", () => {
    applySaved({ mltExportEncoding: "shift_jis" });
    expect(useUi.getState().mltExportEncoding).toBe("shift_jis");
    expect(toSaved().mltExportEncoding).toBe("shift_jis");
    applySaved({ mltExportEncoding: "cp949" });
    expect(useUi.getState().mltExportEncoding).toBe("utf8");
  });
  it("모르는 값과 범위를 벗어난 값은 기본값으로 둔다", () => {
    useUi.setState({ zoom: 200, navWidth: 400 });
    applySaved({ zoom: 175, navWidth: -5, fontSetId: "없는것" });
    const ui = useUi.getState();
    expect(ui.zoom).toBe(100);
    expect(ui.navWidth).toBe(240);
    expect(ui.fontSetId).toBe("chamchi");
    restoreView({ pinned: "x" }, ["o/n"]);
    expect(useTabs.getState().tabs).toHaveLength(0);
  });

  it("어떤 JSON 값에도 던지지 않는다", () => {
    for (const raw of [null, undefined, [], [1, { a: 1 }], 7, "x", true, { pinned: [null, 3, { kind: {} }], activeId: {} }, { navWidth: { a: [] } }]) {
      expect(() => applySaved(raw)).not.toThrow();
      expect(() => restoreView(raw, ["o/n"])).not.toThrow();
    }
  });

  it("올바른 값은 그대로 받는다", () => {
    applySaved({ navWidth: 300, sideWidth: 333, navOpen: false, sideOpen: false, fontSetId: "chamchi", zoom: 150 });
    expect(useUi.getState()).toMatchObject({ navWidth: 300, sideWidth: 333, navOpen: false, sideOpen: false, zoom: 150 });
  });

  it("숫자가 아닌 너비와 불리언이 아닌 값은 기본값", () => {
    useUi.setState({ navWidth: 300, navOpen: false });
    applySaved({ navWidth: "300", sideWidth: NaN, navOpen: "no", sideOpen: 1 });
    expect(useUi.getState()).toMatchObject({ navWidth: 240, sideWidth: 260, navOpen: true, sideOpen: true });
  });

  it("applySaved(toSaved())는 상태를 바꾸지 않는다", () => {
    useUi.setState({ navWidth: 300, zoom: 200, sideOpen: false });
    useTabs.getState().pin(repo);
    useTabs.getState().pin(bundle);
    const before = { ui: toSaved(), tabs: useTabs.getState().tabs };
    applySaved(toSaved());
    expect(toSaved()).toEqual(before.ui);
    expect(useTabs.getState().tabs).toBe(before.tabs);
  });

  it("설정 파일에는 탭을 담지 않는다", () => {
    useTabs.getState().pin(repo);
    expect(toSaved()).not.toHaveProperty("pinned");
    expect(toSaved()).not.toHaveProperty("activeId");
  });
});

describe("고정 탭 복원", () => {
  it("고정한 탭만 저장하고, 등록된 저장소의 것만 복원한다", () => {
    useTabs.getState().pin(repo);
    useTabs.getState().pin(bundle);
    useTabs.getState().pin(lost);
    useTabs.getState().openPreview({ ...bundle, id: "preview" });
    const saved = toView();
    expect(saved.pinned).toEqual([repo, bundle, lost]);
    useTabs.setState(tabs0, true);
    restoreView({ ...saved, activeId: "bundle:o/n:b1" }, ["o/n"]);
    expect(useTabs.getState().tabs.map((t) => t.target)).toEqual([repo, bundle]);
    expect(useTabs.getState().tabs.every((t) => t.pinned)).toBe(true);
    expect(useTabs.getState().activeId).toBe("bundle:o/n:b1");
  });

  it("저장 지점 탭은 고정해도 저장하지 않고, 저장된 것이 있어도 되살리지 않는다", () => {
    const point = { kind: "point", repoKey: "o/n", id: "a".repeat(40) } as const;
    useTabs.getState().pin(repo);
    useTabs.getState().pin(point);
    useTabs.getState().openPreview({ ...point, id: "b".repeat(40) });
    expect(toView().pinned).toEqual([repo]);
    useTabs.setState(tabs0, true);
    restoreView({ pinned: [repo, point] }, ["o/n"]);
    expect(useTabs.getState().tabs.map((t) => t.target)).toEqual([repo]);
  });

  it("검토 탭은 저장하지 않는다", () => {
    const review = { kind: "review", repoKey: "o/n", id: "11" } as const;
    useTabs.getState().pin(repo);
    useTabs.getState().pin(review);
    expect(useTabs.getState().tabs.find((t) => t.target.kind === "review")?.pinned).toBe(true);
    expect(toView().pinned).toEqual([repo]);
    useTabs.setState(tabs0, true);
    restoreView({ pinned: [repo, review], activeId: "review:o/n:11" }, ["o/n"]);
    expect(useTabs.getState().tabs.map((t) => t.target)).toEqual([repo]);
  });

  it("고정 탭의 스크롤 위치를 저장하고 되살린다. 0이면 담지 않고 틀린 값은 버린다", () => {
    useTabs.getState().pin(repo);
    useTabs.getState().pin(bundle);
    useTabs.getState().setScroll("bundle:o/n:b1", 1200);
    const saved = toView();
    expect(saved.pinned).toEqual([repo, { ...bundle, scrollTop: 1200 }]);
    useTabs.setState(tabs0, true);
    restoreView({ ...saved, pinned: [...saved.pinned, { ...lost, repoKey: "o/n", scrollTop: "x" }] }, ["o/n"]);
    expect(useTabs.getState().tabs.map((t) => t.scrollTop)).toEqual([0, 1200, 0]);
    expect(useTabs.getState().tabs[1].target).toEqual(bundle);
  });

  it("saved repo and folder tabs are dropped on restore", () => {
    const oldRepo = { kind: "repo", repoKey: "o/n", id: "o/n" };
    const oldFolder = { kind: "folder", repoKey: "o/n", id: "f1" };
    restoreView({ pinned: [oldRepo, bundle, oldFolder], activeId: "repo:o/n:o/n" }, ["o/n"]);
    expect(useTabs.getState().tabs.map((t) => t.target)).toEqual([bundle]);
    expect(useTabs.getState().activeId).toBe("bundle:o/n:b1");
  });

  it("모양이 틀린 것과 겹치는 것은 버린다", () => {
    restoreView({ pinned: [repo, repo, { kind: "x", repoKey: "o/n", id: "a" }, { kind: "bundle", repoKey: "", id: "a" }, { kind: "bundle", repoKey: "o/n" }, "s"], activeId: 5 }, ["o/n"]);
    expect(useTabs.getState().tabs.map((t) => t.target)).toEqual([repo]);
    expect(useTabs.getState().activeId).toBe("bundle:o/n:b0");
  });

  it("saves each tab's title and restores inactive tabs with their titles", () => {
    useTabs.getState().pin(repo);
    useTabs.getState().pin(bundle);
    useTabs.getState().pin(lost);
    useTabs.getState().setTitle("bundle:o/n:b0", "첫 묶음");
    useTabs.getState().setTitle("bundle:o/n:b1", "둘째 묶음");
    const saved = toView();
    expect(saved.pinned).toEqual([{ ...repo, title: "첫 묶음" }, { ...bundle, title: "둘째 묶음" }, lost]);
    useTabs.setState(tabs0, true);
    restoreView({ ...saved, pinned: [...saved.pinned, { ...bundle, id: "b3", title: 7 }], activeId: "bundle:o/n:b1" }, ["o/n"]);
    expect(useTabs.getState().tabs.map((t) => t.title)).toEqual(["첫 묶음", "둘째 묶음", null]);
  });

  it("restores a legacy entry without a title by reading the bundle", async () => {
    const [{ key }] = await mock.repos();
    const top = await mock.children(key, null);
    const folder = top.folders[0];
    const b = top.bundles[0] ?? (await mock.children(key, folder.id)).bundles[0];
    const legacy = { kind: "bundle", repoKey: key, id: b.id } as const;
    const missing = { kind: "bundle", repoKey: key, id: "없는묶음" } as const;
    restoreView({ pinned: [legacy, missing], activeId: tabIdOf(missing) }, [key]);
    await vi.waitFor(() => expect(useTabs.getState().tabs[0].title).toBe(b.title));
    // 읽지 못한 묶음은 지금처럼 이름 없이 둔다
    expect(useTabs.getState().tabs[1].title).toBeNull();
  });

  it("reads the bundles of restored tabs that share a name so the tab can show where each one is", async () => {
    const [{ key }] = await mock.repos();
    await useLibrary.getState().load();
    const [b1, b2] = await twoBundles(key);
    const other = { kind: "bundle", repoKey: key, id: "외톨이", title: "다른 이름" } as const;
    const pinned = [
      { kind: "bundle", repoKey: key, id: b1.id, title: "같은 이름" },
      { kind: "bundle", repoKey: key, id: b2.id, title: "같은 이름" },
      other,
    ];
    const read = vi.spyOn(mock, "bundle");
    restoreView({ pinned, activeId: tabIdOf(other) }, [key]);
    await vi.waitFor(() => {
      const cached = useLibrary.getState().bundles;
      expect(cached[`${key}:${b1.id}`]?.folders).toBeDefined();
      expect(cached[`${key}:${b2.id}`]?.folders).toBeDefined();
    });
    // 이름을 아는 외톨이 탭은 읽지 않는다
    expect(read.mock.calls.map(([, id]) => id).sort()).toEqual([b1.id, b2.id].sort());
    // 이름은 기억해 둔 것 그대로다
    expect(useTabs.getState().tabs.map((t) => t.title)).toEqual(["같은 이름", "같은 이름", "다른 이름"]);
  });

  it("drops the bundles read for twin tabs when the drawer changes meanwhile", async () => {
    const [{ key }] = await mock.repos();
    await useLibrary.getState().load();
    const [b1, b2] = await twoBundles(key);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const real = mock.bundle.bind(mock);
    vi.spyOn(mock, "bundle").mockImplementation(async (k, id) => {
      await gate;
      return real(k, id);
    });
    restoreView({ pinned: [
      { kind: "bundle", repoKey: key, id: b1.id, title: "같은 이름" },
      { kind: "bundle", repoKey: key, id: b2.id, title: "같은 이름" },
    ] }, [key]);
    drawerChanged();
    await useLibrary.getState().load();
    release();
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    expect(useLibrary.getState().bundles[`${key}:${b1.id}`]).toBeUndefined();
  });

  it("saves expanded node ids and expands them on restore", () => {
    useTreeData.getState().expand(["repo:o/n", "folder:o/n:f1"]);
    expect(toView().expanded).toEqual(["repo:o/n", "folder:o/n:f1"]);
    useTreeData.setState(tree0, true);
    restoreView({ expanded: ["repo:o/n", "folder:o/n:f1", "bundle:o/n:b1"] }, ["o/n"]);
    expect([...useTreeData.getState().expanded]).toEqual(["repo:o/n", "folder:o/n:f1", "bundle:o/n:b1"]);
  });

  it("ignores expanded nodes of unknown repos", () => {
    restoreView({ expanded: ["repo:o/n", "repo:gone/repo", "folder:gone/repo:f1", 5, "엉뚱한 값", null] }, ["o/n"]);
    expect([...useTreeData.getState().expanded]).toEqual(["repo:o/n"]);
    for (const raw of [{ expanded: "x" }, { expanded: { a: 1 } }]) {
      useTreeData.setState(tree0, true);
      expect(() => restoreView(raw, ["o/n"])).not.toThrow();
      expect(useTreeData.getState().expanded.size).toBe(0);
    }
  });


});

describe("startPersisting", () => {
  const settle = () => vi.advanceTimersByTimeAsync(0);

  it("상태를 세 번 연달아 바꾸면 500ms 뒤 한 번만 저장한다", async () => {
    vi.useFakeTimers();
    const set = vi.spyOn(mock, "setSettings");
    const stop = startPersisting();
    await settle();
    useUi.getState().setNavWidth(300);
    useUi.getState().setNavWidth(310);
    useUi.getState().setZoom(150);
    await vi.advanceTimersByTimeAsync(499);
    expect(set).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(set).toHaveBeenCalledTimes(1);
    expect(set.mock.calls[0][0]).toMatchObject({ navWidth: 310, zoom: 150 });
    stop();
  });

  it("다른 설정 키는 지키고 합쳐 쓴다", async () => {
    vi.useFakeTimers();
    await mock.setSettings({ other: { a: 1 }, zoom: 100 });
    const stop = startPersisting();
    await settle();
    useUi.getState().setZoom(200);
    await vi.advanceTimersByTimeAsync(500);
    expect(await mock.getSettings()).toMatchObject({ other: { a: 1 }, zoom: 200 });
    stop();
  });

  it("선택, 알림, 탐색 모드의 변화는 저장하지 않는다", async () => {
    vi.useFakeTimers();
    const set = vi.spyOn(mock, "setSettings");
    const stop = startPersisting();
    await settle();
    useUi.getState().select({ repoKey: "o/n", kind: "repo", id: "o/n" });
    useUi.getState().setFlash("x");
    useUi.getState().setNavMode("search");
    await vi.advanceTimersByTimeAsync(2000);
    expect(set).not.toHaveBeenCalled();
    stop();
  });

  it("같은 값으로 되돌려 놓으면 쓰지 않는다", async () => {
    vi.useFakeTimers();
    const set = vi.spyOn(mock, "setSettings");
    const stop = startPersisting();
    await settle();
    useUi.getState().setZoom(200);
    useUi.getState().setZoom(100);
    await vi.advanceTimersByTimeAsync(600);
    expect(set).not.toHaveBeenCalled();
    stop();
  });

  it("탭을 고정하면 설정 파일이 아니라 지금 서랍의 화면 상태에 저장한다", async () => {
    vi.useFakeTimers();
    const settings = vi.spyOn(mock, "setSettings");
    const view = vi.spyOn(mock, "setView");
    await mock.setView({ other: 1 });
    view.mockClear();
    restoreView(await mock.getView(), ["o/n"]);
    const stop = startPersisting();
    await settle();
    useTabs.getState().pin(repo);
    await vi.advanceTimersByTimeAsync(500);
    expect(view).toHaveBeenCalledTimes(1);
    expect(await mock.getView()).toEqual({ other: 1, pinned: [repo], activeId: "bundle:o/n:b0", expanded: [] });
    expect(settings).not.toHaveBeenCalled();
    stop();
  });

  it("writes the view when only the expansion changes", async () => {
    vi.useFakeTimers();
    await mock.setView({ other: 1, expanded: ["repo:o/n"] });
    restoreView(await mock.getView(), ["o/n"]);
    const view = vi.spyOn(mock, "setView");
    const stop = startPersisting();
    await settle();
    useTreeData.getState().expand(["folder:o/n:f1"]);
    useTreeData.getState().toggle("repo:o/n");
    await vi.advanceTimersByTimeAsync(499);
    expect(view).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(view).toHaveBeenCalledTimes(1);
    expect(await mock.getView()).toMatchObject({ other: 1, expanded: ["folder:o/n:f1"] });
    stop();
  });

  it("되살리기 전에는 화면 상태를 쓰지 않는다(빈 탭으로 덮지 않는다)", async () => {
    vi.useFakeTimers();
    const view = vi.spyOn(mock, "setView");
    drawerChanged();
    const stop = startPersisting();
    await settle();
    useTabs.getState().pin(repo);
    await vi.advanceTimersByTimeAsync(1000);
    expect(view).not.toHaveBeenCalled();
    stop();
  });

  it("서랍이 바뀌면 기다리던 화면 상태의 저장은 버린다", async () => {
    vi.useFakeTimers();
    const view = vi.spyOn(mock, "setView");
    restoreView({}, ["o/n"]);
    const stop = startPersisting();
    await settle();
    useTabs.getState().pin(repo);
    await vi.advanceTimersByTimeAsync(200);
    drawerChanged();
    useTabs.getState().pin(bundle);
    await vi.advanceTimersByTimeAsync(1000);
    expect(view).not.toHaveBeenCalled();
    // 새 서랍을 되살린 뒤의 변화는 쓴다
    restoreView({}, ["o/n"]);
    useTabs.getState().pin(repo);
    await vi.advanceTimersByTimeAsync(500);
    expect(view).toHaveBeenCalledTimes(1);
    stop();
  });

  it("화면 상태를 읽지 못했으면 쓸 때 다시 읽고, 읽을 때까지 쓰지 않는다", async () => {
    vi.useFakeTimers();
    await mock.setView({ other: "keep" });
    const view = vi.spyOn(mock, "setView");
    restoreView(null, ["o/n"]);
    const stop = startPersisting();
    await settle();
    mock.failNext("getView", { code: "internal", detail: "x" });
    useTabs.getState().pin(repo);
    await vi.advanceTimersByTimeAsync(500);
    expect(view).not.toHaveBeenCalled();
    useTabs.getState().pin(bundle);
    await vi.advanceTimersByTimeAsync(500);
    expect(await mock.getView()).toMatchObject({ other: "keep", pinned: [repo, bundle] });
    stop();
  });

  it("저장이 실패해도 던지지 않고 다음 변화에 다시 쓴다", async () => {
    vi.useFakeTimers();
    const set = vi.spyOn(mock, "setSettings");
    const stop = startPersisting();
    await settle();
    mock.failNext("setSettings", { code: "internal", detail: "x" });
    useUi.getState().setZoom(150);
    await vi.advanceTimersByTimeAsync(500);
    expect(set).toHaveBeenCalledTimes(1);
    expect(await mock.getSettings()).toEqual({});
    useUi.getState().setNavWidth(300);
    await vi.advanceTimersByTimeAsync(500);
    expect(set).toHaveBeenCalledTimes(2);
    expect(await mock.getSettings()).toMatchObject({ zoom: 150, navWidth: 300 });
    stop();
  });

  it("pagehide에서 기다리지 않고 바로 쓴다", async () => {
    vi.useFakeTimers();
    const set = vi.spyOn(mock, "setSettings");
    const stop = startPersisting();
    await settle();
    useUi.getState().setZoom(200);
    window.dispatchEvent(new Event("pagehide"));
    expect(set).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(set).toHaveBeenCalledTimes(1);
    useUi.getState().setZoom(150);
    window.dispatchEvent(new Event("beforeunload"));
    expect(set).toHaveBeenCalledTimes(2);
    stop();
  });

  it("멈춘 뒤에는 쓰지 않는다", async () => {
    vi.useFakeTimers();
    const set = vi.spyOn(mock, "setSettings");
    const stop = startPersisting();
    await settle();
    useUi.getState().setZoom(200);
    stop();
    await vi.advanceTimersByTimeAsync(1000);
    window.dispatchEvent(new Event("pagehide"));
    expect(set).not.toHaveBeenCalled();
  });
});

describe("시작할 때 설정을 읽지 못했을 때", () => {
  const settle = () => vi.advanceTimersByTimeAsync(0);
  const lib0 = useLibrary.getState();
  beforeEach(() => useLibrary.setState(lib0, true));

  it("잠깐의 실패였다면 첫 변화가 저장된 값을 기본값으로 덮지 않는다", async () => {
    vi.useFakeTimers();
    await mock.setSettings({ navWidth: 300, zoom: 150, other: "keep" });
    mock.failNext("getSettings", { code: "internal", detail: "잠깐" });
    await startUp();
    // 기본값으로 시작했다
    expect(useUi.getState().navWidth).toBe(240);
    const stop = startPersisting();
    await settle();
    useUi.getState().setSideWidth(333);
    await vi.advanceTimersByTimeAsync(500);
    expect(await mock.getSettings()).toEqual({ navWidth: 300, zoom: 150, other: "keep", sideWidth: 333 });
    // 그다음 변화도 바꾼 것만 쓴다
    useUi.getState().setZoom(200);
    await vi.advanceTimersByTimeAsync(500);
    expect(await mock.getSettings()).toEqual({ navWidth: 300, zoom: 200, other: "keep", sideWidth: 333 });
    stop();
  });

  it("읽기가 계속 실패하는 동안에는 쓰지 않는다", async () => {
    vi.useFakeTimers();
    await mock.setSettings({ navWidth: 300 });
    const set = vi.spyOn(mock, "setSettings");
    mock.getSettings = () => Promise.reject({ code: "internal", detail: "계속" });
    await startUp();
    const stop = startPersisting();
    await settle();
    useUi.getState().setSideWidth(333);
    await vi.advanceTimersByTimeAsync(500);
    useUi.getState().setZoom(150);
    await vi.advanceTimersByTimeAsync(500);
    expect(set).not.toHaveBeenCalled();
    stop();
  });
});
