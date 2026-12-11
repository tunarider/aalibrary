import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMock, setApiForTests, type RepoInfo } from "../api";
import { useTreeData } from "../nav/useTreeData";
import { useClipboard } from "../state/clipboard";
import { useEdits } from "../state/edits";
import { useHistory } from "../state/history";
import { useLibrary } from "../state/library";
import { toView } from "../state/persist";
import { selectRepoOfClosedBundles, evictClosedBundles, useTabs } from "../state/tabs";
import { useUi } from "../state/ui";
import { rekey } from "./rekey";

const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const tabs0 = useTabs.getState();
const edits0 = useEdits.getState();
const tree0 = useTreeData.getState();
const clip0 = useClipboard.getState();
const hist0 = useHistory.getState();
const FROM = "@local/sample00001";
const TO = "me/aa";
const SUB = "tunarider/aa-sample";
let mock: ReturnType<typeof createMock>;
let info: RepoInfo;

beforeEach(async () => {
  mock = createMock();
  setApiForTests(mock);
  for (const [store, s] of [[useUi, ui0], [useLibrary, lib0], [useTabs, tabs0], [useEdits, edits0], [useTreeData, tree0], [useClipboard, clip0], [useHistory, hist0]] as const) {
    (store as { setState(s: unknown, replace: boolean): void }).setState(s, true);
  }
  await useLibrary.getState().load();
  await useEdits.getState().load();
  mock.signIn({ login: "me", id: 1 });
  info = await mock.firstPublish(FROM, "aa", "처음");
});

describe("rekey", () => {
  it("탭, 고른 것, 펼친 줄, 기억한 탭이 새 키가 된다", async () => {
    const tabs = useTabs.getState();
    tabs.pin({ kind: "bundle", repoKey: FROM, id: "b0" });
    tabs.pin({ kind: "bundle", repoKey: FROM, id: "b2" });
    tabs.pin({ kind: "bundle", repoKey: FROM, id: "b1" });
    tabs.pin({ kind: "point", repoKey: FROM, id: "p1" });
    tabs.pin({ kind: "versions", repoKey: FROM, id: "a1" });
    tabs.activate(`bundle:${FROM}:b1`);
    useUi.getState().select({ repoKey: FROM, kind: "repo", id: FROM });
    useUi.setState({ lastPlace: { repoKey: FROM, kind: "repo" }, editingBody: { repoKey: FROM, bundleId: "b1", id: "a" } });
    useTreeData.setState({ expanded: new Set([`repo:${FROM}`, `folder:${FROM}:f1`, `bundle:${FROM}:b1`, `repo:${SUB}`]) });
    useClipboard.getState().copy({ repoKey: FROM, kind: "bundle", id: "b1" });

    rekey(FROM, info);

    expect(useTabs.getState().tabs.map((t) => t.id)).toEqual([`bundle:${TO}:b0`, `bundle:${TO}:b2`, `bundle:${TO}:b1`]);
    expect(useTabs.getState().tabs[0].target).toEqual({ kind: "bundle", repoKey: TO, id: "b0" });
    expect(useTabs.getState().activeId).toBe(`bundle:${TO}:b1`);
    expect(useUi.getState().selection).toEqual({ repoKey: TO, kind: "repo", id: TO });
    expect(useUi.getState().lastPlace).toEqual({ repoKey: TO, kind: "repo" });
    expect(useUi.getState().editingBody).toEqual({ repoKey: TO, bundleId: "b1", id: "a" });
    expect([...useTreeData.getState().expanded].sort()).toEqual([`bundle:${TO}:b1`, `folder:${TO}:f1`, `repo:${SUB}`, `repo:${TO}`].sort());
    expect(useClipboard.getState().clip?.carry.repoKey).toBe(TO);
    // 기억하는 탭도 새 키로 저장된다. 저장 지점 탭과 이전 모습 탭은 원래 담지 않는다
    expect(toView().pinned.map((p) => p.repoKey)).toEqual([TO, TO, TO]);
    expect(toView().activeId).toBe(`bundle:${TO}:b1`);
    await vi.waitFor(() => expect(useLibrary.getState().repos.map((r) => r.key)).not.toContain(FROM));
    // 목록을 다시 읽은 뒤에도 탭이 남는다(옛 키가 사라질 때의 정리가 새 탭을 닫지 않는다)
    expect(useTabs.getState().tabs).toHaveLength(3);
    expect(useClipboard.getState().clip).not.toBeNull();
  });

  it("편집 상태와 이력의 캐시도 새 키를 따른다", async () => {
    const bundle = (await mock.children(TO, (await mock.children(TO, null)).folders[0].id)).bundles[0].id;
    await mock.edit(TO, { op: "add_aa", bundle, after: null, title: null, body: "하나" });
    useEdits.setState({ pending: { [FROM]: (await mock.pending(TO)) } });
    useHistory.setState({ pages: { [FROM]: { points: [], next: null, loading: false, error: null } } });
    rekey(FROM, info);
    expect(useEdits.getState().pending[FROM]).toBeUndefined();
    expect(useEdits.getState().pending[TO].changes).toHaveLength(1);
    expect(useHistory.getState().pages[FROM]).toBeUndefined();
    await vi.waitFor(() => expect(useLibrary.getState().repos.find((r) => r.key === TO)?.owned).toBe(true));
  });

  it("다른 저장소의 것은 건드리지 않는다", async () => {
    const tabs = useTabs.getState();
    tabs.pin({ kind: "bundle", repoKey: SUB, id: "b9" });
    tabs.pin({ kind: "point", repoKey: SUB, id: "p9" });
    useUi.getState().select({ repoKey: SUB, kind: "repo", id: SUB });
    useClipboard.getState().copy({ repoKey: SUB, kind: "bundle", id: "b9" });
    const before = useTabs.getState().tabs;
    rekey(FROM, info);
    expect(useTabs.getState().tabs).toEqual(before);
    expect(useTabs.getState().activeId).toBe(`point:${SUB}:p9`);
    expect(useUi.getState().selection).toEqual({ repoKey: SUB, kind: "repo", id: SUB });
    expect(useClipboard.getState().clip?.carry.repoKey).toBe(SUB);
    await vi.waitFor(() => expect(useLibrary.getState().repos.map((r) => r.key)).toContain(TO));
    expect(useClipboard.getState().clip).not.toBeNull();
  });

  it("활성 탭이 닫히는 저장 지점 탭이면 남은 탭 가운데 하나가 활성이 된다", () => {
    const tabs = useTabs.getState();
    tabs.pin({ kind: "bundle", repoKey: FROM, id: "b1" });
    tabs.pin({ kind: "point", repoKey: FROM, id: "p1" });
    rekey(FROM, info);
    expect(useTabs.getState().activeId).toBe(`bundle:${TO}:b1`);
  });

  it("App의 탭 듣는 쪽이 있어도 고른 AA와 읽은 묶음이 새 키로 이어진다", async () => {
    const bundle = (await mock.children(TO, (await mock.children(TO, null)).folders[0].id)).bundles[0].id;
    const view = await mock.bundle(TO, bundle);
    const aa = view.entries.find((e) => e.kind === "aa")!.id;
    useLibrary.setState({ bundles: { [`${FROM}:${bundle}`]: view } });
    useTabs.getState().pin({ kind: "bundle", repoKey: FROM, id: bundle });
    useUi.getState().select({ repoKey: FROM, kind: "aa", id: aa, bundleId: bundle });
    const offs = [selectRepoOfClosedBundles(useTabs, useUi, useLibrary), evictClosedBundles(useTabs, useLibrary)];
    try {
      rekey(FROM, info);
      expect(useUi.getState().selection).toEqual({ repoKey: TO, kind: "aa", id: aa, bundleId: bundle });
      await vi.waitFor(() => expect(useLibrary.getState().repos.map((r) => r.key)).toContain(TO));
      expect(useUi.getState().selection?.repoKey).toBe(TO);
      // 새 키로 묶음을 읽을 수 있다
      useLibrary.getState().setBundle(TO, await mock.bundle(TO, bundle));
      expect(useLibrary.getState().bundles[`${TO}:${bundle}`]).toBeDefined();
    } finally {
      offs.forEach((off) => off());
    }
  });
});
