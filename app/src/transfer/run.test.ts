import { describe, expect, it, vi } from "vitest";
import { createMock } from "../api";
import { t } from "../i18n";
import { createEditsStore } from "../state/edits";
import { createLibraryStore } from "../state/library";
import { createTabsStore } from "../state/tabs";
import { createUiStore } from "../state/ui";
import { isPlan, planTransfer, type Plan } from "./plan";
import { createTransferRunner } from "./run";
import { accountWorld } from "../test/worlds";

const LOCAL = "@local/sample00001";
const SUB = "someone/샘플";

async function setup() {
  const mock = createMock(accountWorld());
  const library = createLibraryStore(mock);
  const tabs = createTabsStore();
  const ui = createUiStore();
  const edits = createEditsStore(mock, { library, tabs, ui });
  const reveal = vi.fn();
  const runTransfer = createTransferRunner({ api: mock, edits, tabs, ui, tree: { getState: () => ({ reveal }) } });
  await library.getState().load();
  const top = await mock.children(LOCAL, null);
  const folder = top.folders[0].id;
  const bundle = (await mock.children(LOCAL, folder)).bundles[0];
  /** 다른 로컬 저장소 */
  const other = await edits.getState().createLocal("다른 저장소");
  return { mock, library, tabs, ui, edits, reveal, runTransfer, folder, bundle, other };
}

const planOf = (p: ReturnType<typeof planTransfer>): Plan => {
  if (!isPlan(p)) throw new Error(`계획이 아니다: ${p}`);
  return p;
};
const repos = (library: { getState(): { repos: import("../api").RepoInfo[] } }) => library.getState().repos;

describe("runTransfer", () => {
  it("같은 폴더에 묶음을 복사하면 '사본'이 붙고 새 묶음이 골라진다", async () => {
    const { mock, library, ui, runTransfer, folder, bundle, reveal } = await setup();
    const plan = planOf(planTransfer(
      { repoKey: LOCAL, kind: "bundle", id: bundle.id },
      { repoKey: LOCAL, kind: "folder", id: folder, path: [folder] }, "copy", repos(library),
    ));
    await runTransfer(plan);
    const kids = (await mock.children(LOCAL, folder)).bundles;
    const made = kids.find((b) => b.id !== bundle.id && b.title === `${bundle.title} ${t("transfer.copySuffix")}`);
    expect(made).toBeTruthy();
    expect(ui.getState().selection).toEqual({ repoKey: LOCAL, kind: "bundle", id: made!.id });
    expect(ui.getState().flash).toBe("복사했습니다");
    expect(reveal).toHaveBeenCalled();
  });

  it("복사는 원본과 놓을 저장소의 편집이 끝난 뒤에야 읽고 복사한다", async () => {
    const { library, edits, runTransfer, bundle, other } = await setup();
    const order: string[] = [];
    const state = edits.getState();
    vi.spyOn(state, "idle").mockImplementation(async (key) => { order.push(`idle:${key}`); });
    const real = state.copy;
    vi.spyOn(state, "copy").mockImplementation((...a) => { order.push("copy"); return real(...a); });
    await runTransfer(planOf(planTransfer(
      { repoKey: LOCAL, kind: "bundle", id: bundle.id }, { repoKey: other.key, kind: "repo" }, "copy", repos(library),
    )));
    expect(order.slice(0, 3).sort()).toEqual([`idle:${LOCAL}`, `idle:${other.key}`, "copy"].sort());
    expect(order.indexOf("copy")).toBe(2);
  });

  it("겹치지 않는 이름이면 그대로 복사한다", async () => {
    const { mock, library, runTransfer, bundle, other } = await setup();
    await runTransfer(planOf(planTransfer(
      { repoKey: LOCAL, kind: "bundle", id: bundle.id }, { repoKey: other.key, kind: "repo" }, "copy", repos(library),
    )));
    expect((await mock.children(other.key, null)).bundles.map((b) => b.title)).toEqual([bundle.title]);
  });

  it("다른 저장소로 잘라내기: 원본은 사라지고 열린 탭이 새 묶음을 따라간다", async () => {
    const { mock, library, tabs, ui, runTransfer, bundle, other } = await setup();
    tabs.getState().pin({ kind: "bundle", repoKey: LOCAL, id: bundle.id });
    const before = tabs.getState().tabs.length;
    await runTransfer(planOf(planTransfer(
      { repoKey: LOCAL, kind: "bundle", id: bundle.id }, { repoKey: other.key, kind: "repo" }, "cut", repos(library),
    )));
    const now = (await mock.children(other.key, null)).bundles;
    expect(now).toHaveLength(1);
    const all = await Promise.all((await mock.children(LOCAL, null)).folders.map((f) => mock.children(LOCAL, f.id)));
    expect(all.flatMap((c) => c.bundles).some((b) => b.id === bundle.id)).toBe(false);
    expect(tabs.getState().tabs).toHaveLength(before);
    expect(tabs.getState().tabs[0].target).toEqual({ kind: "bundle", repoKey: other.key, id: now[0].id });
    expect(ui.getState().flash).toBe("옮겼습니다");
  });

  it("지우기가 실패하면 복사본은 남고 알리되 던지지 않는다", async () => {
    const { mock, library, ui, runTransfer, bundle, other } = await setup();
    vi.spyOn(mock, "edit").mockRejectedValueOnce({ code: "read_only", key: LOCAL });
    await expect(runTransfer(planOf(planTransfer(
      { repoKey: LOCAL, kind: "bundle", id: bundle.id }, { repoKey: other.key, kind: "repo" }, "cut", repos(library),
    )))).resolves.toBeUndefined();
    expect((await mock.children(other.key, null)).bundles).toHaveLength(1);
    expect(ui.getState().flash).toBe("복사했지만 원본을 지우지 못했습니다");
  });

  it("같은 저장소에서 옮기면 ID가 그대로이고 탭이 닫히지 않는다", async () => {
    const { mock, library, tabs, ui, runTransfer, bundle } = await setup();
    tabs.getState().pin({ kind: "bundle", repoKey: LOCAL, id: bundle.id });
    await runTransfer(planOf(planTransfer(
      { repoKey: LOCAL, kind: "bundle", id: bundle.id }, { repoKey: LOCAL, kind: "repo" }, "drag", repos(library),
    )));
    expect((await mock.children(LOCAL, null)).bundles.map((b) => b.id)).toContain(bundle.id);
    expect(tabs.getState().tabs).toHaveLength(1);
    expect(ui.getState().flash).toBe("옮겼습니다");
    expect(ui.getState().selection).toEqual({ repoKey: LOCAL, kind: "bundle", id: bundle.id });
  });

  it("바뀐 것이 없으면 알리지도 고르지도 않는다", async () => {
    const { library, ui, runTransfer, bundle, folder } = await setup();
    // 이미 그 폴더에 있는 묶음을 그 폴더로 옮긴다
    await runTransfer(planOf(planTransfer(
      { repoKey: LOCAL, kind: "bundle", id: bundle.id }, { repoKey: LOCAL, kind: "folder", id: folder, path: [folder] }, "drag", repos(library),
    )));
    expect(ui.getState().flash).toBeNull();
    expect(ui.getState().selection).toBeNull();
  });

  it("복사가 실패하면 알리고 던지며 받는 쪽 pending은 그대로다", async () => {
    const { library, ui, edits, runTransfer, other } = await setup();
    const before = edits.getState().pending[other.key];
    const plan = planOf(planTransfer(
      { repoKey: LOCAL, kind: "bundle", id: "없는-묶음" }, { repoKey: other.key, kind: "repo" }, "copy", repos(library),
    ));
    await expect(runTransfer(plan)).rejects.toBeTruthy();
    expect(ui.getState().flash).toBe(t("error.unknown_bundle"));
    expect(edits.getState().pending[other.key]).toEqual(before);
  });

  it("항목을 복사하면 그 항목이 골라진다", async () => {
    const { mock, library, ui, runTransfer, bundle } = await setup();
    const entries = (await mock.bundle(LOCAL, bundle.id)).entries;
    const aa = entries.find((e) => e.kind === "aa")!;
    await runTransfer(planOf(planTransfer(
      { repoKey: LOCAL, kind: "entries", bundleId: bundle.id, ids: [aa.id] },
      { repoKey: LOCAL, kind: "bundle", id: bundle.id, parentId: bundle.parentId, path: [] }, "copy", repos(library),
    )));
    const after = (await mock.bundle(LOCAL, bundle.id)).entries;
    expect(after).toHaveLength(entries.length + 1);
    const sel = ui.getState().selection!;
    expect(sel).toMatchObject({ repoKey: LOCAL, kind: "aa", bundleId: bundle.id });
    expect(sel.id).not.toBe(aa.id);
    expect(after.some((e) => e.id === sel.id)).toBe(true);
  });

  it("구독에서 복사하면 받는 저장소에 생긴다", async () => {
    const { mock, library, runTransfer, other } = await setup();
    const kihon = (await mock.search("基本", 5)).find((h) => h.kind === "bundle" && h.repoKey === SUB)!;
    await runTransfer(planOf(planTransfer(
      { repoKey: SUB, kind: "bundle", id: kihon.id }, { repoKey: other.key, kind: "repo" }, "copy", repos(library),
    )));
    expect((await mock.children(other.key, null)).bundles).toHaveLength(1);
  });
});
