import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMock, setApiForTests, type BundleInfo, type FolderInfo, type MockApi } from "../api";
import { useClipboard } from "../state/clipboard";
import { useDrag } from "../state/drag";
import { useEdits } from "../state/edits";
import { useLibrary } from "../state/library";
import { useTabs } from "../state/tabs";
import { useUi } from "../state/ui";
import { accountWorld } from "../test/worlds";
import { DragGhost } from "../transfer/DragGhost";
import { Tree } from "./Tree";
import { useTreeData } from "./useTreeData";

const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const tree0 = useTreeData.getState();
const edits0 = useEdits.getState();
const tabs0 = useTabs.getState();
const drag0 = useDrag.getState();
const clip0 = useClipboard.getState();
const LOCAL = "@local/sample00001";
const SUB = "someone/샘플";

let mock: MockApi;
/** 내 AA: 연습(안, 메모, 둘째 묶음), 보관 */
let practice: FolderInfo;
let inner: FolderInfo;
let keep: FolderInfo;
let memo: BundleInfo;
let second: BundleInfo;

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
/** 이름이 그 글자로 시작하는 줄. 묶음 줄의 이름 뒤에는 AA 수가 붙는다 */
const row = (name: string) => screen.getByRole("treeitem", { name: new RegExp(`^${name}`) });

async function mount() {
  const onOpen = vi.fn();
  render(<><Tree onOpen={onOpen} /><DragGhost /></>);
  await settle();
  return { onOpen };
}

async function show(repoKey: string, folders: FolderInfo[], bundleId?: string) {
  await act(async () => useTreeData.getState().reveal(repoKey, folders, bundleId));
  await settle();
}

/** from을 누르고 문턱을 넘겨 움직인 뒤 to 위에 올린다 */
function dragOver(from: HTMLElement, to: HTMLElement) {
  fireEvent.pointerDown(from, { button: 0, clientX: 50, clientY: 50 });
  fireEvent.pointerMove(window, { clientX: 50, clientY: 60, buttons: 1 });
  fireEvent.pointerEnter(to);
  fireEvent.pointerMove(to, { clientX: 50, clientY: 70, buttons: 1 });
}
async function release() {
  fireEvent.pointerUp(window, { clientX: 50, clientY: 70 });
  await settle();
  await act(async () => { await useEdits.getState().idle(LOCAL); });
  await settle();
}

const aaIds = async (bundleId: string) => (await mock.bundle(LOCAL, bundleId)).entries.map((e) => e.id);
const aaId = async (bundleId: string, title: string) =>
  (await mock.bundle(LOCAL, bundleId)).entries.find((e) => e.kind === "aa" && e.title === title)!.id;

beforeEach(async () => {
  mock = createMock(accountWorld());
  setApiForTests(mock);
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  useTreeData.setState(tree0, true);
  useEdits.setState(edits0, true);
  useTabs.setState(tabs0, true);
  useDrag.setState(drag0, true);
  useClipboard.setState(clip0, true);
  practice = (await mock.children(LOCAL, null)).folders[0];
  await mock.edit(LOCAL, { op: "create_folder", parent: null, name: "보관" });
  await mock.edit(LOCAL, { op: "create_folder", parent: practice.id, name: "안" });
  await mock.edit(LOCAL, { op: "create_bundle", parent: practice.id, title: "둘째 묶음" });
  keep = (await mock.children(LOCAL, null)).folders.find((f) => f.name === "보관")!;
  const kids = await mock.children(LOCAL, practice.id);
  inner = kids.folders.find((f) => f.name === "안")!;
  memo = kids.bundles.find((b) => b.title === "메모")!;
  second = kids.bundles.find((b) => b.title === "둘째 묶음")!;
  await mock.edit(LOCAL, { op: "add_aa", bundle: second.id, after: null, title: "끝 AA", body: "x" });
  await useLibrary.getState().load();
});
afterEach(() => {
  useDrag.getState().cancel();
  vi.useRealTimers();
});

describe("탐색 패널의 끌어 놓기", () => {
  it("로컬의 묶음을 같은 저장소의 폴더 줄에 놓으면 그 폴더 아래로 가고 ID가 같다", async () => {
    await mount();
    await show(LOCAL, [practice]);
    dragOver(row("메모"), row("보관"));
    expect(row("보관")).toHaveAttribute("data-drop", "into");
    expect(screen.getByTestId("drag-ghost")).toHaveTextContent("메모");
    expect(screen.getByTestId("drag-ghost")).toHaveTextContent("옮기기");
    await release();
    expect((await mock.children(LOCAL, keep.id)).bundles.map((b) => b.id)).toEqual([memo.id]);
    expect((await mock.children(LOCAL, practice.id)).bundles.map((b) => b.id)).not.toContain(memo.id);
    expect(screen.queryByTestId("drag-ghost")).toBeNull();
    expect(screen.getAllByRole("treeitem").filter((r) => r.hasAttribute("data-drop"))).toHaveLength(0);
  });

  it("로컬의 폴더를 저장소 줄에 놓으면 최상위로 간다", async () => {
    await mount();
    await show(LOCAL, [practice]);
    dragOver(row("안"), row("내 AA"));
    expect(row("내 AA")).toHaveAttribute("data-drop", "into");
    await release();
    expect((await mock.children(LOCAL, null)).folders.map((f) => f.id)).toContain(inner.id);
    expect((await mock.children(LOCAL, practice.id)).folders).toHaveLength(0);
  });

  it("구독의 묶음을 로컬 저장소 줄에 놓으면 로컬에 복사본이 생기고 구독은 그대로다", async () => {
    await mount();
    await show(SUB, []);
    const original = (await mock.children(SUB, null)).bundles.find((b) => b.title === "未分類")!;
    dragOver(row("未分類"), row("내 AA"));
    expect(row("내 AA")).toHaveAttribute("data-drop", "into");
    expect(screen.getByTestId("drag-ghost")).toHaveTextContent("未分類");
    expect(screen.getByTestId("drag-ghost")).toHaveTextContent("복사");
    await release();
    const made = (await mock.children(LOCAL, null)).bundles.find((b) => b.title === "未分類");
    expect(made).toBeTruthy();
    expect(made!.id).not.toBe(original.id);
    expect(made!.source).toBeTruthy();
    expect((await mock.children(SUB, null)).bundles.map((b) => b.id)).toContain(original.id);
  });

  it("AA를 같은 묶음의 다른 AA 줄에 놓으면 그 AA 바로 앞으로 간다", async () => {
    await mount();
    await show(LOCAL, [practice], memo.id);
    const first = await aaId(memo.id, "첫 AA");
    const moving = await aaId(memo.id, "둘째 AA");
    dragOver(row("둘째 AA"), row("첫 AA"));
    expect(row("첫 AA")).toHaveAttribute("data-drop", "before");
    await release();
    const ids = await aaIds(memo.id);
    expect(ids.indexOf(moving)).toBe(ids.indexOf(first) - 1);
    expect(ids[0]).toBe(moving);
  });

  it("AA를 다른 묶음 줄에 놓으면 그 묶음의 맨 끝으로 가고 ID가 같다", async () => {
    await mount();
    await show(LOCAL, [practice], memo.id);
    const moving = await aaId(memo.id, "첫 AA");
    dragOver(row("첫 AA"), row("둘째 묶음"));
    expect(row("둘째 묶음")).toHaveAttribute("data-drop", "into");
    await release();
    const ids = await aaIds(second.id);
    expect(ids[ids.length - 1]).toBe(moving);
    expect(await aaIds(memo.id)).not.toContain(moving);
  });

  it("거부되는 놓기: 표시는 refused이고 놓아도 바뀌지 않는다", async () => {
    await mount();
    await show(LOCAL, [practice], memo.id);
    await show(SUB, [(await mock.children(SUB, null)).folders.find((f) => f.name === "やる夫系")!]);
    const edit = vi.spyOn(mock, "edit");
    const copy = vi.spyOn(mock, "copy");
    const cases: [string, string][] = [
      ["첫 AA", "보관"], // AA를 폴더 줄 위로
      ["둘째 묶음", "첫 AA"], // 묶음을 AA 줄 위로
      ["둘째 묶음", "메모"], // 묶음을 묶음 줄 위로
      ["연습", "안"], // 폴더를 자기 아래 폴더로
      ["大量", "やる夫$"], // 구독 저장소 안에서 묶음을 폴더로
    ];
    for (const [from, to] of cases) {
      const target = to === "やる夫$"
        ? screen.getAllByRole("treeitem", { name: /^やる夫$/ }).find((r) => r.getAttribute("aria-level") === "3")!
        : row(to);
      dragOver(row(from), target);
      expect(target, `${from} → ${to}`).toHaveAttribute("data-drop", "refused");
      expect(screen.getByTestId("drag-ghost")).toHaveAttribute("data-refused", "true");
      await release();
    }
    expect(edit).not.toHaveBeenCalled();
    expect(copy).not.toHaveBeenCalled();
  });

  it("끌다가 Esc를 누르면 바뀐 것이 없고 편집도 복사도 부르지 않는다", async () => {
    await mount();
    await show(LOCAL, [practice]);
    const edit = vi.spyOn(mock, "edit");
    const copy = vi.spyOn(mock, "copy");
    dragOver(row("메모"), row("보관"));
    fireEvent.keyDown(row("보관"), { key: "Escape" });
    expect(screen.queryByTestId("drag-ghost")).toBeNull();
    expect(row("보관")).not.toHaveAttribute("data-drop");
    await release();
    expect(edit).not.toHaveBeenCalled();
    expect(copy).not.toHaveBeenCalled();
    expect((await mock.children(LOCAL, practice.id)).bundles.map((b) => b.id)).toContain(memo.id);
  });

  it("접힌 폴더 위에 700ms 머물면 펼쳐진다", async () => {
    await mount();
    await show(LOCAL, [practice]);
    expect(row("보관")).toHaveAttribute("aria-expanded", "false");
    vi.useFakeTimers();
    dragOver(row("메모"), row("보관"));
    act(() => { vi.advanceTimersByTime(600); });
    expect(row("보관")).toHaveAttribute("aria-expanded", "false");
    act(() => { vi.advanceTimersByTime(100); });
    expect(row("보관")).toHaveAttribute("aria-expanded", "true");
    act(() => useDrag.getState().cancel());
    vi.useRealTimers();
  });

  it("묶음 위에 머물러도 든 것이 AA가 아니면 펼치지 않는다", async () => {
    await mount();
    await show(LOCAL, [practice]);
    vi.useFakeTimers();
    dragOver(row("안"), row("메모"));
    act(() => { vi.advanceTimersByTime(1000); });
    expect(row("메모")).toHaveAttribute("aria-expanded", "false");
    act(() => useDrag.getState().cancel());
    vi.useRealTimers();
  });

  it("끝에서 굴러가는 동안에는 놓을 자리를 비우고, 그때 떼면 아무것도 바뀌지 않는다", async () => {
    await mount();
    await show(LOCAL, [practice]);
    const edit = vi.spyOn(mock, "edit");
    const copy = vi.spyOn(mock, "copy");
    // jsdom은 크기와 스크롤을 재지 못하니 트리의 자리와 scrollTop을 정해 준다
    const tree = screen.getByRole("tree");
    let top = 0;
    Object.defineProperty(tree, "scrollTop", { configurable: true, get: () => top, set: (v: number) => { top = Math.max(0, v); } });
    tree.getBoundingClientRect = () => ({ top: 0, bottom: 200, left: 0, right: 240, width: 240, height: 200, x: 0, y: 0, toJSON: () => ({}) });
    vi.useFakeTimers();
    dragOver(row("메모"), row("보관"));
    // 위 끝: 이미 맨 위라 굴러가지 않으니 놓을 자리는 그대로다
    fireEvent.pointerMove(row("보관"), { clientX: 50, clientY: 5, buttons: 1 });
    act(() => { vi.advanceTimersByTime(50); });
    expect(top).toBe(0);
    expect(useDrag.getState().over).not.toBeNull();
    // 아래 끝: 굴러가면 놓을 자리가 비고 표시도 사라진다
    fireEvent.pointerMove(row("보관"), { clientX: 50, clientY: 195, buttons: 1 });
    expect(useDrag.getState().over).not.toBeNull();
    act(() => { vi.advanceTimersByTime(16); });
    expect(top).toBeGreaterThan(0);
    expect(useDrag.getState().over).toBeNull();
    expect(screen.getAllByRole("treeitem").filter((r) => r.hasAttribute("data-drop"))).toHaveLength(0);
    expect(screen.getByTestId("drag-ghost")).toHaveAttribute("data-refused", "true");
    // 떼기 뒤에 click을 삼키는 잠깐의 리스너가 진짜 타이머로 거둬지게 먼저 되돌린다
    vi.useRealTimers();
    fireEvent.pointerUp(window, { clientX: 50, clientY: 195 });
    await settle();
    expect(edit).not.toHaveBeenCalled();
    expect(copy).not.toHaveBeenCalled();
    expect((await mock.children(LOCAL, practice.id)).bundles.map((b) => b.id)).toContain(memo.id);
  });

  it("저장소 줄을 아래의 저장소 줄에 놓으면 그 뒤로 간다(moveRepo)", async () => {
    await mount();
    const move = vi.spyOn(mock, "moveRepo");
    dragOver(row("내 AA"), row("공용 1관"));
    expect(row("공용 1관")).toHaveAttribute("data-drop", "into");
    expect(screen.getByTestId("drag-ghost")).toHaveTextContent("순서 바꾸기");
    await release();
    await vi.waitFor(() => expect(move).toHaveBeenCalledWith(LOCAL, SUB));
    await vi.waitFor(() =>
      expect(useLibrary.getState().repos.map((r) => r.key)).toEqual(["tuna/특수효과", "club/공용-1관", LOCAL, SUB]),
    );
    expect(screen.getAllByRole("treeitem").filter((r) => r.getAttribute("aria-level") === "1")[2]).toHaveAccessibleName(/^내 AA/);
  });

  it("저장소 줄을 위의 저장소 줄에 놓으면 그 앞으로 가고, 맨 끝 줄 뒤로도 갈 수 있다", async () => {
    await mount();
    const move = vi.spyOn(mock, "moveRepo");
    dragOver(row("샘플 서고"), row("특수효과"));
    await release();
    await vi.waitFor(() => expect(move).toHaveBeenLastCalledWith(SUB, "tuna/특수효과"));
    await vi.waitFor(() => expect(useLibrary.getState().repos.map((r) => r.key)).toEqual([LOCAL, SUB, "tuna/특수효과", "club/공용-1관"]));
    dragOver(row("내 AA"), row("공용 1관"));
    await release();
    await vi.waitFor(() => expect(move).toHaveBeenLastCalledWith(LOCAL, null));
    await vi.waitFor(() => expect(useLibrary.getState().repos.map((r) => r.key).slice(-1)[0]).toBe(LOCAL));
  });

  it("저장소 줄은 자기 자리나 폴더, 묶음 위에 놓을 수 없다", async () => {
    await mount();
    await show(LOCAL, [practice]);
    const move = vi.spyOn(mock, "moveRepo");
    dragOver(row("특수효과"), row("보관"));
    expect(row("보관")).toHaveAttribute("data-drop", "refused");
    fireEvent.pointerEnter(row("특수효과"));
    fireEvent.pointerMove(row("특수효과"), { clientX: 50, clientY: 75, buttons: 1 });
    expect(row("특수효과")).toHaveAttribute("data-drop", "refused");
    await release();
    expect(move).not.toHaveBeenCalled();
  });

  it("누르고 움직이지 않은 채 떼면 전처럼 미리보기 탭이 열리고 두 번 누르면 고정된다", async () => {
    const { onOpen } = await mount();
    await show(LOCAL, [practice]);
    const r = row("메모");
    fireEvent.pointerDown(r, { button: 0, clientX: 50, clientY: 50 });
    fireEvent.pointerMove(window, { clientX: 52, clientY: 51, buttons: 1 });
    fireEvent.pointerUp(r);
    fireEvent.click(r);
    expect(onOpen).toHaveBeenLastCalledWith({ kind: "bundle", repoKey: LOCAL, id: memo.id }, "preview");
    fireEvent.doubleClick(r);
    expect(onOpen).toHaveBeenLastCalledWith({ kind: "bundle", repoKey: LOCAL, id: memo.id }, "pin");
  });

  it("끈 뒤 놓인 줄의 click은 그 줄을 열지 않는다", async () => {
    const { onOpen } = await mount();
    await show(LOCAL, [practice]);
    dragOver(row("메모"), row("보관"));
    fireEvent.pointerUp(row("보관"));
    fireEvent.click(row("보관"));
    await release();
    expect(onOpen).not.toHaveBeenCalled();
  });
});
