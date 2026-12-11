import { act } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMock, setApiForTests, type HistoryPage, type MockApi } from "../api";
import { setOpenBody } from "../bench/openBody";
import { useTreeData } from "../nav/useTreeData";
import { useBranches } from "../state/branches";
import { useEdits } from "../state/edits";
import { useHistory } from "../state/history";
import { useLibrary } from "../state/library";
import { tabIdOf, useTabs } from "../state/tabs";
import { useUi } from "../state/ui";
import { accountWorld } from "../test/worlds";
import { answerKeepBody, createBranch, switchBranch } from "./switchBranch";

const LOCAL = "@local/sample00001";
const OTHER = "tuna/특수효과";
const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const edits0 = useEdits.getState();
const tabs0 = useTabs.getState();
const tree0 = useTreeData.getState();
let mock: MockApi;
let practice: string;
let memo: string;

const repo = (key = LOCAL) => useLibrary.getState().repos.find((r) => r.key === key)!;
const tabIds = () => useTabs.getState().tabs.map((t) => t.id);

beforeEach(async () => {
  mock = createMock(accountWorld());
  setApiForTests(mock);
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  useEdits.setState(edits0, true);
  useTabs.setState(tabs0, true);
  useTreeData.setState(tree0, true);
  useBranches.setState({ byRepo: {} });
  useHistory.getState().reset();
  setOpenBody(null);
  practice = (await mock.children(LOCAL, null)).folders[0].id;
  memo = (await mock.children(LOCAL, practice)).bundles[0].id;
  // 이 컴퓨터의 저장소에 브랜치 "갈래"를 만들어 두고 main으로 돌아온다
  await mock.createBranch(LOCAL, "갈래", false);
  await mock.switchBranch(LOCAL, "main");
  await useLibrary.getState().load();
  await useEdits.getState().load();
});

/** 고치던 본문이 있는 것처럼 한다 */
function editingBody(changed: boolean) {
  const order: string[] = [];
  const body = {
    changed: () => changed,
    save: vi.fn(async () => {
      order.push("save");
      useUi.getState().stopBodyEdit();
      return true;
    }),
    discard: vi.fn(() => order.push("discard")),
  };
  setOpenBody(body);
  useUi.getState().startBodyEdit({ repoKey: LOCAL, bundleId: memo, id: "x" });
  return { body, order };
}

describe("switchBranch", () => {
  it("본문을 고치던 중이면 먼저 묻고, 취소하면 바꾸지 않는다", async () => {
    const { body } = editingBody(true);
    const api = vi.spyOn(mock, "switchBranch");
    const p = switchBranch(LOCAL, "갈래");
    await vi.waitFor(() => expect(useUi.getState().dialog).toEqual({ kind: "keepBody" }));
    act(() => answerKeepBody("cancel"));
    await expect(p).resolves.toBe(false);
    expect(api).not.toHaveBeenCalled();
    expect(body.save).not.toHaveBeenCalled();
    expect(body.discard).not.toHaveBeenCalled();
    expect(useUi.getState().editingBody).not.toBeNull();
    expect(repo().branch).toBe("main");
  });

  it("저장을 고르면 지금 브랜치에 저장한 뒤에 바꾼다", async () => {
    const { body, order } = editingBody(true);
    vi.spyOn(mock, "switchBranch").mockImplementation(async (key, name) => {
      order.push("switch");
      return { ...repo(key), branch: name };
    });
    const p = switchBranch(LOCAL, "갈래");
    await vi.waitFor(() => expect(useUi.getState().dialog?.kind).toBe("keepBody"));
    act(() => answerKeepBody("save"));
    await expect(p).resolves.toBe(true);
    expect(body.save).toHaveBeenCalledTimes(1);
    expect(order).toEqual(["save", "switch"]);
    expect(useUi.getState().dialog).toBeNull();
  });

  it("버리기를 고르면 저장하지 않고 편집기를 닫은 뒤 바꾼다", async () => {
    const { body } = editingBody(true);
    const p = switchBranch(LOCAL, "갈래");
    await vi.waitFor(() => expect(useUi.getState().dialog?.kind).toBe("keepBody"));
    act(() => answerKeepBody("discard"));
    await expect(p).resolves.toBe(true);
    expect(body.discard).toHaveBeenCalledTimes(1);
    expect(body.save).not.toHaveBeenCalled();
    expect(useUi.getState().editingBody).toBeNull();
    expect(repo().branch).toBe("갈래");
  });

  it("고친 것이 없는 편집기는 묻지 않고 닫는다", async () => {
    editingBody(false);
    await expect(switchBranch(LOCAL, "갈래")).resolves.toBe(true);
    expect(useUi.getState().dialog).toBeNull();
    expect(useUi.getState().editingBody).toBeNull();
  });

  it("그 브랜치에 없는 묶음의 탭을 닫고 있는 탭은 다시 읽는다", async () => {
    // main에 묶음 하나를 더 두고, 그 모습에서 "갈래2"를 만들어 거기서는 메모를 빼고 그 묶음의 이름을 바꾼다
    const both = (await mock.edit(LOCAL, { op: "create_bundle", parent: practice, title: "둘 다" })).created!;
    await mock.createBranch(LOCAL, "갈래2", false);
    mock.removeBundle(LOCAL, memo);
    await mock.edit(LOCAL, { op: "rename_bundle", id: both, title: "이름 바뀜" });
    await mock.switchBranch(LOCAL, "main");
    await useLibrary.getState().load();

    const tabs = useTabs.getState();
    tabs.pin({ kind: "bundle", repoKey: LOCAL, id: memo });
    tabs.pin({ kind: "bundle", repoKey: LOCAL, id: both });
    tabs.pin({ kind: "point", repoKey: LOCAL, id: "p".repeat(40) });
    tabs.pin({ kind: "versions", repoKey: LOCAL, id: "aaaaaaaaaa" });
    tabs.setTitle(tabIdOf({ kind: "bundle", repoKey: LOCAL, id: both }), "둘 다");
    const version = useLibrary.getState().version[LOCAL] ?? 0;

    await expect(switchBranch(LOCAL, "갈래2")).resolves.toBe(true);
    expect(tabIds()).toEqual([tabIdOf({ kind: "bundle", repoKey: LOCAL, id: both })]);
    // 남은 탭은 새 브랜치의 내용으로 다시 읽는다(이름, version)
    expect(useTabs.getState().tabs.find((t) => t.target.id === both)!.title).toBe("이름 바뀜");
    expect(useLibrary.getState().version[LOCAL]).toBeGreaterThan(version);
    expect(repo().branch).toBe("갈래2");
  });

  it("검토 탭은 브랜치를 바꿔도 닫지 않는다(기본 브랜치와 제안을 견준다)", async () => {
    const review = { kind: "review", repoKey: LOCAL, id: "11" } as const;
    useTabs.getState().pin(review);
    useTabs.getState().setTitle(tabIdOf(review), "제안 제목");
    const read = vi.spyOn(mock, "reviewOpen");
    await expect(switchBranch(LOCAL, "갈래")).resolves.toBe(true);
    expect(useTabs.getState().tabs).toEqual([expect.objectContaining({ target: review, title: "제안 제목" })]);
    expect(read).not.toHaveBeenCalled();
  });

  it("다른 저장소의 탭과 고른 것은 건드리지 않는다", async () => {
    const top = await mock.children(OTHER, null);
    const otherBundle = (await mock.children(OTHER, top.folders[0].id)).bundles[0].id;
    const tabs = useTabs.getState();
    tabs.pin({ kind: "bundle", repoKey: OTHER, id: otherBundle });
    tabs.pin({ kind: "point", repoKey: OTHER, id: "p".repeat(40) });
    tabs.pin({ kind: "bundle", repoKey: LOCAL, id: memo });
    tabs.activate(tabIdOf({ kind: "bundle", repoKey: OTHER, id: otherBundle }));
    useUi.getState().select({ repoKey: OTHER, kind: "bundle", id: otherBundle });
    const otherVersion = useLibrary.getState().version[OTHER] ?? 0;

    await expect(switchBranch(LOCAL, "갈래")).resolves.toBe(true);
    expect(tabIds()).toEqual([
      tabIdOf({ kind: "bundle", repoKey: OTHER, id: otherBundle }),
      tabIdOf({ kind: "point", repoKey: OTHER, id: "p".repeat(40) }),
      tabIdOf({ kind: "bundle", repoKey: LOCAL, id: memo }),
    ]);
    expect(useTabs.getState().activeId).toBe(tabIdOf({ kind: "bundle", repoKey: OTHER, id: otherBundle }));
    expect(useUi.getState().selection).toEqual({ repoKey: OTHER, kind: "bundle", id: otherBundle });
    expect(useLibrary.getState().version[OTHER] ?? 0).toBe(otherVersion);
  });

  it("탭을 다시 읽지 못하면 그 탭을 닫고 알린다(옛 브랜치의 이름이 남지 않게)", async () => {
    useTabs.getState().pin({ kind: "bundle", repoKey: LOCAL, id: memo });
    const real = mock.bundle.bind(mock);
    vi.spyOn(mock, "bundle").mockImplementation(async (k, id) => {
      if (k === LOCAL && id === memo) throw { code: "network" };
      return real(k, id);
    });
    await expect(switchBranch(LOCAL, "갈래")).resolves.toBe(true);
    expect(tabIds()).toEqual([]);
    expect(useUi.getState().flash).toBe("인터넷에 연결할 수 없습니다");
  });

  it("바꾼 저장소에서 고른 것은 그 저장소 줄로 옮긴다(지금 다루는 저장소는 그대로)", async () => {
    useUi.getState().select({ repoKey: LOCAL, kind: "bundle", id: memo });
    await switchBranch(LOCAL, "갈래");
    expect(useUi.getState().selection).toEqual({ repoKey: LOCAL, kind: "repo", id: LOCAL });
  });

  it("바꾼 뒤 실행 취소 표시가 새 브랜치의 것이다", async () => {
    await useEdits.getState().apply(LOCAL, { op: "rename_folder", id: practice, name: "연습 2" });
    expect(useEdits.getState().pending[LOCAL]).toMatchObject({ canUndo: true });
    expect(useEdits.getState().pending[LOCAL].changes).toHaveLength(1);

    await switchBranch(LOCAL, "갈래");
    expect(useEdits.getState().pending[LOCAL]).toMatchObject({ canUndo: false, canRedo: false, changes: [] });
    expect(repo().pending).toBe(0);

    // 돌아오면 그 브랜치의 변경과 실행 취소가 그대로 있다
    await switchBranch(LOCAL, "main");
    expect(useEdits.getState().pending[LOCAL]).toMatchObject({ canUndo: true });
    expect(useEdits.getState().pending[LOCAL].changes).toHaveLength(1);
  });

  it("바꾸기 전에 시작한 옛 브랜치의 읽기(이력, 트리)는 늦게 끝나도 버린다", async () => {
    let releaseHistory!: (v: HistoryPage) => void;
    vi.spyOn(mock, "history").mockReturnValueOnce(new Promise((r) => (releaseHistory = r)));
    const oldHistory = useHistory.getState().load(LOCAL);
    let releaseChildren!: (v: Awaited<ReturnType<typeof mock.children>>) => void;
    const children = vi.spyOn(mock, "children");
    children.mockReturnValueOnce(new Promise((r) => (releaseChildren = r)));
    useTreeData.getState().toggle(`repo:${LOCAL}`);

    await switchBranch(LOCAL, "갈래");
    releaseHistory({ points: [{ id: "f".repeat(40), time: 0, message: "옛 브랜치", first: true, summary: {} as never, unreadable: false }], next: null });
    releaseChildren({ folders: [{ id: "old", name: "옛 폴더", parentId: null }], bundles: [] });
    await oldHistory;
    await vi.waitFor(() => expect(useTreeData.getState().children.get(`repo:${LOCAL}`)).toBeDefined());
    expect(useTreeData.getState().children.get(`repo:${LOCAL}`)!.folders.map((f) => f.name)).toEqual(["연습"]);
    expect(useHistory.getState().pages[LOCAL]?.points.some((p) => p.message === "옛 브랜치") ?? false).toBe(false);
  });

  it("브랜치 목록을 버리고 새로 읽는다", async () => {
    await useBranches.getState().load(LOCAL);
    const before = useBranches.getState().byRepo[LOCAL];
    await switchBranch(LOCAL, "갈래");
    await vi.waitFor(() => expect(useBranches.getState().byRepo[LOCAL]).toBeDefined());
    expect(useBranches.getState().byRepo[LOCAL]).not.toBe(before);
  });

  it("바꾸지 못하면 알리고 false. 화면은 그대로다", async () => {
    useTabs.getState().pin({ kind: "point", repoKey: LOCAL, id: "p".repeat(40) });
    mock.failNext("switchBranch", { code: "unknown_branch", key: LOCAL, branch: "갈래" });
    await expect(switchBranch(LOCAL, "갈래")).resolves.toBe(false);
    expect(useUi.getState().flash).toBe("그 브랜치가 없습니다. 지워졌을 수 있습니다");
    expect(tabIds()).toHaveLength(1);
    expect(repo().branch).toBe("main");
  });
});

describe("createBranch", () => {
  it("새 브랜치를 만들고 그 브랜치로 화면을 맞춘다", async () => {
    useTabs.getState().pin({ kind: "point", repoKey: LOCAL, id: "p".repeat(40) });
    await expect(createBranch(LOCAL, "새것", false)).resolves.toBe(true);
    expect(repo().branch).toBe("새것");
    expect(tabIds()).toEqual([]);
  });

  it("옮기기를 켜면 원래 브랜치의 변경이 새 브랜치로 간다", async () => {
    await useEdits.getState().apply(LOCAL, { op: "rename_folder", id: practice, name: "연습 2" });
    await createBranch(LOCAL, "옮김", true);
    expect(repo()).toMatchObject({ branch: "옮김", pending: 1 });
    await switchBranch(LOCAL, "main");
    expect(repo().pending).toBe(0);
  });

  it("백엔드가 거절하면 그 오류를 던지고 아무것도 바꾸지 않는다", async () => {
    await expect(createBranch(LOCAL, "갈래", false)).rejects.toEqual({ code: "branch_exists" });
    expect(repo().branch).toBe("main");
  });
});
