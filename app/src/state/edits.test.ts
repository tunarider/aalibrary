import { describe, expect, it, vi } from "vitest";
import { createMock } from "../api";
import type { BundleView, Summary } from "../api";
import { drawerChanged } from "./drawer";
import { createEditsStore, isEditable, summaryText } from "./edits";
import { createLibraryStore } from "./library";
import { createTabsStore, tabIdOf } from "./tabs";
import { createUiStore } from "./ui";
import { accountWorld } from "../test/worlds";


const LOCAL = "@local/sample00001";
const SUB = "someone/샘플";
const zero: Summary = {
  manifestModified: false, aaAdded: 0, aaModified: 0, aaRemoved: 0, aaMoved: 0, sectionsChanged: 0,
  bundlesAdded: 0, bundlesModified: 0, bundlesRemoved: 0, foldersAdded: 0, foldersModified: 0, foldersRemoved: 0,
};

async function setup() {
  const mock = createMock(accountWorld());
  const library = createLibraryStore(mock);
  const tabs = createTabsStore();
  const ui = createUiStore();
  const edits = createEditsStore(mock, { library, tabs, ui });
  await library.getState().load();
  const children = await mock.children(LOCAL, null);
  const folder = children.folders[0].id;
  const inFolder = await mock.children(LOCAL, folder);
  const bundleId = inFolder.bundles[0].id;
  const view: BundleView = await mock.bundle(LOCAL, bundleId);
  const aa = view.entries.find((e) => e.kind === "aa")!.id;
  return { mock, library, tabs, ui, edits, folder, bundleId, aa };
}

describe("isEditable", () => {
  it("로컬이고 앱이 읽을 수 있으면 참", async () => {
    const { library } = await setup();
    const repos = library.getState().repos;
    const local = repos.find((r) => r.key === LOCAL)!;
    expect(isEditable(local)).toBe(true);
    expect(isEditable(repos.find((r) => r.key === SUB))).toBe(false);
    expect(isEditable({ ...local, needsAppUpdate: true })).toBe(false);
    expect(isEditable(undefined)).toBe(false);
  });
});

describe("useEdits", () => {
  it("바뀐 편집 뒤 version, pending, dirty가 갱신된다", async () => {
    const { library, edits, bundleId, aa } = await setup();
    const before = library.getState().version[LOCAL] ?? 0;
    const out = await edits.getState().apply(LOCAL, { op: "set_body", bundle: bundleId, id: aa, body: "새 본문" });
    expect(out.changed).toBe(true);
    expect(library.getState().version[LOCAL]).toBe(before + 1);
    expect(edits.getState().pending[LOCAL].changes).toHaveLength(1);
    expect(library.getState().repos.find((r) => r.key === LOCAL)?.dirty).toBe(true);
  });

  it("서랍이 바뀌기 전에 시작한 편집은 끝난 뒤 새 서랍에서 그 저장소를 다시 읽지 않는다", async () => {
    const { mock, ui, edits, bundleId, aa } = await setup();
    let release = (): void => undefined;
    const real = mock.edit.bind(mock);
    const edit = vi.spyOn(mock, "edit").mockImplementationOnce((k, op) => new Promise((ok) => { release = () => ok(real(k, op)); }));
    // 새 서랍에는 그 저장소가 없다
    const pending = vi.spyOn(mock, "pending").mockRejectedValue({ code: "unknown_repo", key: LOCAL });
    const editing = edits.getState().apply(LOCAL, { op: "set_body", bundle: bundleId, id: aa, body: "새 본문" });
    await vi.waitFor(() => expect(edit).toHaveBeenCalled());
    drawerChanged();
    release();
    await editing;
    expect(pending).not.toHaveBeenCalled();
    expect(edits.getState().pending[LOCAL]).toBeUndefined();
    expect(ui.getState().flash).toBeNull();
  });

  it("changed가 false면 아무것도 다시 읽지 않는다", async () => {
    const { library, edits, bundleId, aa, mock } = await setup();
    const view = await mock.bundle(LOCAL, bundleId);
    const body = (view.entries.find((e) => e.id === aa) as { body: string }).body;
    const out = await edits.getState().apply(LOCAL, { op: "set_body", bundle: bundleId, id: aa, body });
    expect(out.changed).toBe(false);
    expect(library.getState().version[LOCAL]).toBeUndefined();
    expect(edits.getState().pending[LOCAL]).toBeUndefined();
  });

  it("실패하면 flash에 문구가 들어가고 reject된다. version은 그대로", async () => {
    const { library, ui, edits, bundleId } = await setup();
    await expect(edits.getState().apply(LOCAL, { op: "rename_bundle", id: bundleId, title: "  " })).rejects.toMatchObject({
      code: "invalid_name",
    });
    expect(ui.getState().flash).toBe("이름을 한 글자 이상 넣어 주세요. 줄바꿈은 쓸 수 없습니다");
    expect(library.getState().version[LOCAL]).toBeUndefined();
  });

  it("set_body는 미리보기 탭을 고정한다", async () => {
    const { tabs, edits, bundleId, aa } = await setup();
    tabs.getState().openPreview({ kind: "bundle", repoKey: LOCAL, id: bundleId });
    expect(tabs.getState().tabs[0].pinned).toBe(false);
    await edits.getState().apply(LOCAL, { op: "set_body", bundle: bundleId, id: aa, body: "x" });
    expect(tabs.getState().tabs[0].pinned).toBe(true);
  });

  it("delete_bundle은 탭을 닫고 그 안의 AA 선택을 저장소 줄로 옮긴다", async () => {
    const { tabs, ui, edits, bundleId, aa } = await setup();
    tabs.getState().pin({ kind: "bundle", repoKey: LOCAL, id: bundleId });
    ui.getState().select({ repoKey: LOCAL, kind: "aa", id: aa, bundleId });
    await edits.getState().apply(LOCAL, { op: "delete_bundle", id: bundleId });
    expect(tabs.getState().tabs).toHaveLength(0);
    expect(ui.getState().selection).toEqual({ repoKey: LOCAL, kind: "repo", id: LOCAL });
  });

  it("delete_folder는 안의 묶음 탭을 닫는다", async () => {
    const { tabs, ui, edits, folder, bundleId } = await setup();
    tabs.getState().pin({ kind: "bundle", repoKey: LOCAL, id: bundleId });
    ui.getState().select({ repoKey: LOCAL, kind: "bundle", id: bundleId });
    await edits.getState().apply(LOCAL, { op: "delete_folder", id: folder });
    expect(tabs.getState().tabs).toHaveLength(0);
    expect(ui.getState().selection).toEqual({ repoKey: LOCAL, kind: "repo", id: LOCAL });
  });

  it("delete_entries는 지운 AA의 선택만 그 묶음으로 옮긴다", async () => {
    const { library, ui, edits, bundleId, aa } = await setup();
    ui.getState().select({ repoKey: LOCAL, kind: "aa", id: aa, bundleId });
    await expect(edits.getState().apply(LOCAL, { op: "delete_entries", bundle: bundleId, ids: ["nope"] })).rejects.toMatchObject({
      code: "unknown_entry",
    });
    expect(library.getState().version[LOCAL]).toBeUndefined();
    expect(ui.getState().selection).not.toBeNull();
    await edits.getState().apply(LOCAL, { op: "delete_entries", bundle: bundleId, ids: [aa] });
    expect(ui.getState().selection).toEqual({ repoKey: LOCAL, kind: "bundle", id: bundleId });
  });

  it("undo 뒤 pending이 비고 canUndo는 false, canRedo는 true", async () => {
    const { edits, bundleId, aa } = await setup();
    await edits.getState().apply(LOCAL, { op: "set_body", bundle: bundleId, id: aa, body: "x" });
    await edits.getState().undo(LOCAL);
    const p = edits.getState().pending[LOCAL];
    expect(p.changes).toHaveLength(0);
    expect(p.canUndo).toBe(false);
    expect(p.canRedo).toBe(true);
    await edits.getState().redo(LOCAL);
    expect(edits.getState().pending[LOCAL].changes).toHaveLength(1);
  });

  it("추가를 실행 취소하면 그 AA의 선택을 그 묶음으로 옮긴다", async () => {
    const { ui, edits, bundleId } = await setup();
    const out = await edits.getState().apply(LOCAL, { op: "add_aa", bundle: bundleId, after: null, title: "새", body: "" });
    ui.getState().select({ repoKey: LOCAL, kind: "aa", id: out.created!, bundleId });
    await edits.getState().undo(LOCAL);
    expect(ui.getState().selection).toEqual({ repoKey: LOCAL, kind: "bundle", id: bundleId });
  });

  it("savePoint 뒤 pending이 비고 dirty가 false", async () => {
    const { library, edits, bundleId, aa } = await setup();
    await edits.getState().apply(LOCAL, { op: "set_body", bundle: bundleId, id: aa, body: "x" });
    await edits.getState().savePoint(LOCAL, "메모");
    expect(edits.getState().pending[LOCAL].changes).toHaveLength(0);
    expect(library.getState().repos.find((r) => r.key === LOCAL)?.dirty).toBe(false);
  });

  it("createLocal은 목록에 더하고 pending을 읽는다. deleteLocal은 탭과 선택을 정리한다", async () => {
    const { library, tabs, ui, edits } = await setup();
    const info = await edits.getState().createLocal("새 저장소");
    expect(library.getState().repos.map((r) => r.key)).toContain(info.key);
    expect(edits.getState().pending[info.key]).toBeDefined();
    tabs.getState().pin({ kind: "bundle", repoKey: info.key, id: "b" });
    ui.getState().select({ repoKey: info.key, kind: "repo", id: info.key });
    await edits.getState().deleteLocal(info.key);
    expect(library.getState().repos.map((r) => r.key)).not.toContain(info.key);
    expect(edits.getState().pending[info.key]).toBeUndefined();
    expect(tabs.getState().tabs).toHaveLength(0);
    expect(ui.getState().selection).toBeNull();
  });

  it("load는 로컬 저장소의 pending만 읽는다", async () => {
    const { edits } = await setup();
    await edits.getState().load();
    expect(Object.keys(edits.getState().pending)).toEqual([LOCAL]);
  });
});

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe("pending 읽기의 순서", () => {
  it("뒤늦게 끝난 앞의 읽기는 나중 값을 덮지 않는다", async () => {
    const { mock, library, tabs, ui, bundleId, aa } = await setup();
    const real = mock.pending.bind(mock);
    const gates = [deferred<void>(), deferred<void>()];
    let n = 0;
    mock.pending = async (k) => {
      const gate = gates[n++];
      const v = await real(k); // 읽는 시점의 값
      await gate?.promise;
      return v;
    };
    const edits = createEditsStore(mock, { library, tabs, ui });
    const first = edits.getState().apply(LOCAL, { op: "set_body", bundle: bundleId, id: aa, body: "하나" });
    await vi.waitFor(() => expect(n).toBe(1));
    const second = mock.edit(LOCAL, { op: "add_section", bundle: bundleId, after: null, title: "구획2" });
    await second;
    // 같은 저장소의 편집은 차례로 처리되므로 겹치는 읽기는 load가 만든다
    const next = edits.getState().load();
    await vi.waitFor(() => expect(n).toBeGreaterThanOrEqual(2));
    gates[1].resolve();
    await next;
    const latest = edits.getState().pending[LOCAL].changes.length;
    gates[0].resolve();
    await first;
    expect(edits.getState().pending[LOCAL].changes.length).toBe(latest);
    expect(latest).toBeGreaterThan(1);
  });

  it("apply가 끝나는 동안의 load는 더 새로운 값을 덮지 않는다", async () => {
    const { mock, library, tabs, ui, bundleId, aa } = await setup();
    const real = mock.pending.bind(mock);
    const gate = deferred<void>();
    let hold = true;
    mock.pending = async (k) => {
      const v = await real(k);
      if (hold) {
        hold = false;
        await gate.promise;
      }
      return v;
    };
    const edits = createEditsStore(mock, { library, tabs, ui });
    const loading = edits.getState().load(); // 편집 전 값(변경 0건)을 쥔 채 멈춘다
    await vi.waitFor(() => expect(hold).toBe(false));
    await edits.getState().apply(LOCAL, { op: "set_body", bundle: bundleId, id: aa, body: "x" });
    expect(edits.getState().pending[LOCAL].changes).toHaveLength(1);
    gate.resolve();
    await loading;
    expect(edits.getState().pending[LOCAL].changes).toHaveLength(1);
  });

  it("load에서 읽지 못한 저장소는 이전 값을 유지하고, 로컬이 아니게 된 것만 뺀다", async () => {
    const { mock, library, tabs, ui, bundleId, aa } = await setup();
    const edits = createEditsStore(mock, { library, tabs, ui });
    await edits.getState().apply(LOCAL, { op: "set_body", bundle: bundleId, id: aa, body: "x" });
    mock.failNext("pending", { code: "network" });
    await edits.getState().load();
    expect(edits.getState().pending[LOCAL].changes).toHaveLength(1);
    await edits.getState().deleteLocal(LOCAL);
    await edits.getState().load();
    expect(edits.getState().pending[LOCAL]).toBeUndefined();
  });
});

describe("실패 알림", () => {
  it("편집 뒤 pending을 읽지 못하면 flash만 띄우고 apply는 끝난다", async () => {
    const { mock, ui, library, tabs, bundleId, aa } = await setup();
    const edits = createEditsStore(mock, { library, tabs, ui });
    mock.failNext("pending", { code: "network" });
    await expect(edits.getState().apply(LOCAL, { op: "set_body", bundle: bundleId, id: aa, body: "x" })).resolves.toMatchObject({ changed: true });
    expect(ui.getState().flash).toBe("인터넷에 연결할 수 없습니다");
  });

  it("savePoint가 실패하면 flash를 띄우고 reject된다", async () => {
    const { mock, ui, library, tabs } = await setup();
    const edits = createEditsStore(mock, { library, tabs, ui });
    mock.failNext("savePoint", { code: "network" });
    await expect(edits.getState().savePoint(LOCAL, "m")).rejects.toMatchObject({ code: "network" });
    expect(ui.getState().flash).toBe("인터넷에 연결할 수 없습니다");
  });
});

describe("되살리기 실패", () => {
  it("reviving an AA whose bundle is gone offers a button that revives the bundle at the same point", async () => {
    const { mock, library, tabs, ui, bundleId, aa } = await setup();
    const edits = createEditsStore(mock, { library, tabs, ui });
    await mock.savePoint(LOCAL, "기준");
    const point = (await mock.history(LOCAL, null)).points[0].id;
    await mock.edit(LOCAL, { op: "delete_bundle", id: bundleId });
    await expect(edits.getState().restore(LOCAL, { kind: "item", point, id: aa, onlyMissing: true })).rejects.toMatchObject({ code: "unknown_bundle" });
    expect(ui.getState().flash).toBe("그 AA가 있던 묶음이 지금 없습니다. 묶음을 먼저 되살려 주세요");
    const action = ui.getState().flashAction!;
    expect(action.label).toBe("묶음 되살리기");
    action.run();
    await edits.getState().idle(LOCAL);
    const view = await mock.bundle(LOCAL, bundleId);
    expect(view.entries.some((e) => e.id === aa)).toBe(true);
  });
});

describe("저장소 새로고침", () => {
  it("refreshAll은 로컬 저장소에 api.refresh를 부르지 않는다", async () => {
    const mock = createMock(accountWorld());
    const called: string[] = [];
    const orig = mock.refresh.bind(mock);
    mock.refresh = async (k) => (called.push(k), orig(k));
    const library = createLibraryStore(mock);
    await library.getState().load();
    await library.getState().refreshAll();
    expect(called.length).toBeGreaterThan(0);
    expect(called).not.toContain(LOCAL);
    await library.getState().refresh(LOCAL);
    expect(called).not.toContain(LOCAL);
    expect(library.getState().refreshing[LOCAL]).toBeUndefined();
  });
});

describe("summaryText", () => {
  it("예시", () => {
    expect(summaryText({ ...zero, aaAdded: 3, aaModified: 1 })).toBe("AA 3개 추가, 1개 수정");
    expect(summaryText({ ...zero, bundlesAdded: 1, foldersRemoved: 2 })).toBe("묶음 1개 추가, 폴더 2개 삭제");
    expect(summaryText({ ...zero, sectionsChanged: 2 })).toBe("구획 2개 변경");
    expect(summaryText({ ...zero, manifestModified: true })).toBe("저장소 정보 변경");
    expect(summaryText({ ...zero, aaRemoved: 1, aaMoved: 2, manifestModified: true })).toBe("AA 1개 삭제, 2개 이동, 저장소 정보 변경");
    expect(summaryText(zero)).toBe("");
  });
});

describe("저장소별 차례", () => {
  it("편집 직후의 실행 취소는 편집이 끝난 뒤에 백엔드에 닿고, 앞의 실패가 뒤를 막지 않는다", async () => {
    const { mock, library, tabs, ui, bundleId, aa } = await setup();
    const order: string[] = [];
    let finishEdit!: () => void;
    const gate = new Promise<void>((r) => { finishEdit = r; });
    const api = Object.create(mock) as typeof mock;
    api.edit = async (k, op) => {
      order.push("edit");
      await gate;
      return mock.edit(k, op);
    };
    api.undo = async (k) => {
      order.push("undo");
      return mock.undo(k);
    };
    const edits = createEditsStore(api, { library, tabs, ui });
    const first = edits.getState().apply(LOCAL, { op: "set_body", bundle: bundleId, id: aa, body: "차례" });
    const second = edits.getState().undo(LOCAL);
    await new Promise((r) => setTimeout(r, 10));
    expect(order).toEqual(["edit"]);
    finishEdit();
    await Promise.all([first, second]);
    expect(order).toEqual(["edit", "undo"]);
    expect(edits.getState().pending[LOCAL].changes).toHaveLength(0);

    // 실패한 편집 뒤의 편집도 간다
    let n = 0;
    api.edit = async (k, op) => {
      if (n++ === 0) throw { code: "internal" };
      return mock.edit(k, op);
    };
    const bad = edits.getState().apply(LOCAL, { op: "set_body", bundle: bundleId, id: aa, body: "실패" });
    const good = edits.getState().apply(LOCAL, { op: "set_body", bundle: bundleId, id: aa, body: "성공" });
    await expect(bad).rejects.toBeTruthy();
    expect((await good).changed).toBe(true);
  });
});

describe("열린 탭의 이름", () => {
  it("묶음 이름을 바꾸면 다른 탭에 가 있어도 그 묶음 탭의 이름이 바뀐다", async () => {
    const { mock, tabs, edits, bundleId } = await setup();
    const old = (await mock.bundle(LOCAL, bundleId)).info.title;
    const id = `bundle:${LOCAL}:${bundleId}`;
    tabs.getState().pin({ kind: "bundle", repoKey: LOCAL, id: bundleId });
    tabs.getState().setTitle(id, old);
    tabs.getState().pin({ kind: "bundle", repoKey: LOCAL, id: "other" });
    await edits.getState().apply(LOCAL, { op: "rename_bundle", id: bundleId, title: "  새 묶음 " });
    expect(tabs.getState().tabs.find((x) => x.id === id)?.title).toBe("새 묶음");
  });
});

describe("복사", () => {
  it("받는 저장소의 version이 오르고 pending이 채워지며 주는 저장소는 그대로다", async () => {
    const { library, edits, bundleId } = await setup();
    const other = await edits.getState().createLocal("다른 저장소");
    const fromBefore = library.getState().version[LOCAL] ?? 0;
    const toBefore = library.getState().version[other.key] ?? 0;
    const out = await edits.getState().copy(LOCAL, { kind: "bundle", id: bundleId }, other.key, { kind: "folder", parent: null, name: null });
    expect(out.changed).toBe(true);
    expect(library.getState().version[other.key]).toBe(toBefore + 1);
    expect(library.getState().version[LOCAL] ?? 0).toBe(fromBefore);
    expect(edits.getState().pending[other.key].changes.length).toBeGreaterThan(0);
  });

  it("실패하면 flash로 알리고 던진다", async () => {
    const { ui, edits } = await setup();
    await expect(
      edits.getState().copy(LOCAL, { kind: "bundle", id: "없음" }, LOCAL, { kind: "folder", parent: null, name: null }),
    ).rejects.toBeTruthy();
    expect(ui.getState().flash).toBeTruthy();
  });
});

describe("실행 취소 뒤의 정리", () => {
  it("실행 취소로 만든 묶음이 사라지면 그 탭이 닫히고, 다시 실행해도 다시 열리지 않는다", async () => {
    const { edits, tabs, folder } = await setup();
    const out = await edits.getState().apply(LOCAL, { op: "create_bundle", parent: folder, title: "새 묶음" });
    const target = { kind: "bundle" as const, repoKey: LOCAL, id: out.created! };
    tabs.getState().pin(target);
    await edits.getState().undo(LOCAL);
    expect(tabs.getState().tabs.some((x) => x.id === tabIdOf(target))).toBe(false);
    await edits.getState().redo(LOCAL);
    expect(tabs.getState().tabs.some((x) => x.id === tabIdOf(target))).toBe(false);
  });

  it("실행 취소로 만든 폴더가 사라지면 고른 것은 그 저장소 줄로 옮긴다", async () => {
    const { edits, ui } = await setup();
    const out = await edits.getState().apply(LOCAL, { op: "create_folder", parent: null, name: "새 폴더" });
    ui.getState().select({ repoKey: LOCAL, kind: "folder", id: out.created! });
    await edits.getState().undo(LOCAL);
    expect(ui.getState().selection).toEqual({ repoKey: LOCAL, kind: "repo", id: LOCAL });
  });

  it("남아 있는 것의 탭은 닫지 않는다", async () => {
    const { edits, tabs, folder, bundleId } = await setup();
    tabs.getState().pin({ kind: "bundle", repoKey: LOCAL, id: bundleId });
    await edits.getState().apply(LOCAL, { op: "rename_folder", id: folder, name: "바뀜" });
    await edits.getState().undo(LOCAL);
    expect(tabs.getState().tabs).toHaveLength(1);
  });
});

describe("게시가 올린 뒤에 실패하면", () => {
  it("화면이 백엔드가 지금 가진 것으로 다시 맞춰지고 오류는 다시 던져진다", async () => {
    const { mock, library, edits } = await setup();
    mock.signIn({ login: "me", id: 1 });
    const info = await mock.firstPublish(LOCAL, "My-AA", "처음 게시");
    await mock.edit(info.key, { op: "set_repo_title", title: "바뀐 제목" });
    await library.getState().load();
    await edits.getState().load();
    expect(edits.getState().pending[info.key].changes.length).toBeGreaterThan(0);
    mock.failAfterNext("publish", { code: "internal", detail: "local step" });
    await expect(edits.getState().publish(info.key, info.branch, "메모")).rejects.toMatchObject({ code: "internal" });
    expect(edits.getState().pending[info.key].changes).toHaveLength(0);
    expect(library.getState().repos.find((r) => r.key === info.key)?.dirty).toBe(false);
  });
});

describe("읽기만 되는 브랜치에서 고치려 하면", () => {
  it("새 브랜치를 만들어 고칠 수 있다고 알리고, 알림의 단추가 새 브랜치 창을 연다", async () => {
    const { mock, ui, edits } = await setup();
    const folder = (await mock.children(SUB, null)).folders[0].id;
    await expect(edits.getState().apply(SUB, { op: "rename_folder", id: folder, name: "x" })).rejects.toMatchObject({ code: "read_only" });
    expect(ui.getState().flash).toBe("새 브랜치를 만들어 고칠 수 있습니다");
    expect(ui.getState().flashAction?.label).toBe("새 브랜치");
    ui.getState().flashAction!.run();
    expect(ui.getState().dialog).toEqual({ kind: "newBranch", repoKey: SUB, moveChanges: false });
  });
});
