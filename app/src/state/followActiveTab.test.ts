import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMock, setApiForTests, type BundleInfo, type FolderInfo, type MockApi } from "../api";
import { createTreeData } from "../nav/useTreeData";
import { mixedWorld } from "../test/worlds";
import { drawerChanged } from "./drawer";
import { selectionFollowsActiveTab } from "./followActiveTab";
import { useLibrary } from "./library";
import { createTabsStore, tabIdOf } from "./tabs";
import { createUiStore } from "./ui";

const KEY = "someone/샘플";
const lib0 = useLibrary.getState();
let mock: MockApi;
let yaruo: FolderInfo;
let sub: FolderInfo;
let basic: BundleInfo;
let big: BundleInfo;

const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(async () => {
  mock = createMock(mixedWorld());
  setApiForTests(mock);
  useLibrary.setState(lib0, true);
  await useLibrary.getState().load();
  yaruo = (await mock.children(KEY, null)).folders.find((f) => f.name === "やる夫系")!;
  sub = (await mock.children(KEY, yaruo.id)).folders[0];
  basic = (await mock.children(KEY, sub.id)).bundles[0];
  big = (await mock.children(KEY, yaruo.id)).bundles[0];
});

function setup() {
  const tabs = createTabsStore();
  const ui = createUiStore();
  const tree = createTreeData();
  const stop = selectionFollowsActiveTab(tabs, ui, tree, useLibrary);
  return { tabs, ui, tree, stop };
}

describe("selectionFollowsActiveTab", () => {
  it("activating a bundle tab reveals its folders and selects the bundle", async () => {
    const { tabs, ui, tree } = setup();
    tabs.getState().pin({ kind: "bundle", repoKey: KEY, id: basic.id });
    expect(ui.getState().selection).toEqual({ repoKey: KEY, kind: "bundle", id: basic.id });
    await settle();
    const open = [...tree.getState().expanded];
    expect(open).toContain(`repo:${KEY}`);
    expect(open).toContain(`folder:${KEY}:${yaruo.id}`);
    expect(open).toContain(`folder:${KEY}:${sub.id}`);
    // 묶음 자신은 펼치지 않는다
    expect(open).not.toContain(`bundle:${KEY}:${basic.id}`);
  });

  it("activating a point, versions or review tab selects its repo row", () => {
    const { tabs, ui } = setup();
    const repoRow = { repoKey: KEY, kind: "repo", id: KEY };
    for (const kind of ["point", "versions", "review"] as const) {
      ui.getState().select({ repoKey: KEY, kind: "folder", id: yaruo.id });
      tabs.getState().pin({ kind, repoKey: KEY, id: "x" });
      expect(ui.getState().selection).toEqual(repoRow);
    }
  });

  it("closing the active tab moves the selection to the tab that becomes active", async () => {
    const { tabs, ui } = setup();
    tabs.getState().pin({ kind: "bundle", repoKey: KEY, id: basic.id });
    tabs.getState().pin({ kind: "bundle", repoKey: KEY, id: big.id });
    expect(ui.getState().selection).toEqual({ repoKey: KEY, kind: "bundle", id: big.id });
    tabs.getState().close(tabIdOf({ kind: "bundle", repoKey: KEY, id: big.id }));
    expect(ui.getState().selection).toEqual({ repoKey: KEY, kind: "bundle", id: basic.id });
    // 활성 탭이 아닌 탭을 닫으면 그대로다
    tabs.getState().pin({ kind: "point", repoKey: KEY, id: "p" });
    tabs.getState().activate(tabIdOf({ kind: "bundle", repoKey: KEY, id: basic.id }));
    tabs.getState().close(tabIdOf({ kind: "point", repoKey: KEY, id: "p" }));
    expect(ui.getState().selection).toEqual({ repoKey: KEY, kind: "bundle", id: basic.id });
    await settle();
  });

  it("opening a tab from the tree changes nothing when the selection is already that bundle or an AA in it", async () => {
    const { tabs, ui, tree } = setup();
    const aa = { repoKey: KEY, kind: "aa" as const, id: "a1", bundleId: basic.id };
    ui.getState().select(aa);
    tabs.getState().openPreview({ kind: "bundle", repoKey: KEY, id: basic.id });
    expect(ui.getState().selection).toBe(aa);
    const bundle = { repoKey: KEY, kind: "bundle" as const, id: big.id };
    ui.getState().select(bundle);
    tabs.getState().openPreview({ kind: "bundle", repoKey: KEY, id: big.id });
    expect(ui.getState().selection).toBe(bundle);
    await settle();
    expect(tree.getState().expanded.size).toBe(0);
  });

  it("stops following when the tab changes again before the folders are read", async () => {
    const { tabs, tree } = setup();
    tabs.getState().pin({ kind: "bundle", repoKey: KEY, id: basic.id });
    tabs.getState().pin({ kind: "review", repoKey: KEY, id: "1" });
    await settle();
    expect(tree.getState().expanded.size).toBe(0);
  });

  it("does not reveal folders read for a drawer that is no longer current", async () => {
    const { tabs, tree } = setup();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const read = mock.bundle.bind(mock);
    vi.spyOn(mock, "bundle").mockImplementation(async (k, id) => {
      await gate;
      return read(k, id);
    });
    tabs.getState().pin({ kind: "bundle", repoKey: KEY, id: basic.id });
    drawerChanged();
    release();
    await settle();
    await settle();
    expect(tree.getState().expanded.size).toBe(0);
  });
});
