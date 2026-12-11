import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMock, setApiForTests, type BundleInfo, type FolderInfo, type MockApi } from "../api";
import { accountWorld, mixedWorld } from "../test/worlds";
import { useShortcuts } from "../actions/useShortcuts";
import { DialogHost } from "../actions/DialogHost";
import { useContextMenu } from "../actions/contextMenuStore";
import { contextFor, runAction } from "../actions/registry";
import { useClipboard } from "../state/clipboard";
import { useEdits } from "../state/edits";
import { useTabs } from "../state/tabs";
import { useLibrary } from "../state/library";
import { useUi, type Selection } from "../state/ui";
import { ROW_HEIGHT, Tree } from "./Tree";
import { useTreeData } from "./useTreeData";

const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const tree0 = useTreeData.getState();
const KEY = "someone/샘플";
let mock: MockApi;
let yaruo: FolderInfo;
let sub: FolderInfo;
let basic: BundleInfo;
let big: BundleInfo;

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const item = (name: string | RegExp) => screen.getByRole("treeitem", { name });
/** 같은 이름의 폴더와 AA가 있을 수 있어 깊이로 가른다 */
const itemAt = (name: string, level: number) =>
  screen.getAllByRole("treeitem", { name }).find((r) => r.getAttribute("aria-level") === String(level))!;

async function mount(onOpen = vi.fn()) {
  const view = render(<Tree onOpen={onOpen} />);
  await settle();
  return { onOpen, ...view };
}

const edits0 = useEdits.getState();
const tabs0 = useTabs.getState();

beforeEach(async () => {
  // 이 시험들은 남의 저장소만 본다. 내 저장소가 앞에 오면 줄 번호가 달라진다
  const world = mixedWorld();
  mock = createMock({ ...world, repos: world.repos.filter((r) => r.info.key.startsWith("someone/")) });
  setApiForTests(mock);
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  useTreeData.setState(tree0, true);
  await useLibrary.getState().load();
  const top = await mock.children(KEY, null);
  yaruo = top.folders.find((f) => f.name === "やる夫系")!;
  sub = (await mock.children(KEY, yaruo.id)).folders[0];
  basic = (await mock.children(KEY, sub.id)).bundles[0];
  big = (await mock.children(KEY, yaruo.id)).bundles[0];
});

describe("Tree", () => {
  it("AA 1,000개짜리 묶음을 펼쳐도 그려진 줄이 100개를 넘지 않는다", async () => {
    await mount();
    await act(async () => useTreeData.getState().reveal(KEY, [yaruo], big.id));
    await settle();
    const rows = screen.getAllByRole("treeitem");
    expect(rows.length).toBeGreaterThan(5);
    expect(rows.length).toBeLessThanOrEqual(100);
  });

  it("ARIA: tree, treeitem, aria-level, aria-expanded, 탭 순서에는 한 줄만", async () => {
    await mount();
    await act(async () => useTreeData.getState().reveal(KEY, [yaruo]));
    await settle();
    expect(screen.getByRole("tree")).toBeInTheDocument();
    const repo = screen.getAllByRole("treeitem")[0];
    expect(repo).toHaveAttribute("aria-level", "1");
    expect(repo).toHaveAttribute("aria-expanded", "true");
    const folder = item(/やる夫系/);
    expect(folder).toHaveAttribute("aria-level", "2");
    expect(folder).toHaveAttribute("aria-expanded", "true");
    expect(item(/その他/)).toHaveAttribute("aria-expanded", "false");
    expect(screen.getAllByRole("treeitem").filter((r) => r.tabIndex === 0)).toHaveLength(1);
  });

  it("세모를 누르면 펼치고 접는다. 줄을 여는 동작은 일어나지 않는다", async () => {
    const { onOpen } = await mount();
    const repo = screen.getAllByRole("treeitem")[0];
    fireEvent.click(within(repo).getByTestId("twisty"));
    await settle();
    expect(item(/やる夫系/)).toBeInTheDocument();
    fireEvent.click(within(screen.getAllByRole("treeitem")[0]).getByTestId("twisty"));
    expect(screen.queryByRole("treeitem", { name: /やる夫系/ })).toBeNull();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("묶음 줄을 한 번 누르면 바로 preview, 두 번 누르면 pin", async () => {
    const { onOpen } = await mount();
    await act(async () => useTreeData.getState().reveal(KEY, [yaruo, sub]));
    await settle();
    const row = item(/基本/);
    fireEvent.click(row);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenLastCalledWith({ kind: "bundle", repoKey: KEY, id: basic.id }, "preview");
    fireEvent.click(row);
    fireEvent.doubleClick(row);
    expect(onOpen).toHaveBeenLastCalledWith({ kind: "bundle", repoKey: KEY, id: basic.id }, "pin");
    expect(useUi.getState().selection).toEqual({ repoKey: KEY, kind: "bundle", id: basic.id });
    expect(row).toHaveAttribute("aria-selected", "true");
  });

  it("clicking a repo or folder row selects and toggles it and opens no tab", async () => {
    const { onOpen } = await mount();
    const repo = () => screen.getAllByRole("treeitem")[0];
    fireEvent.click(repo());
    await settle();
    expect(useUi.getState().selection).toEqual({ repoKey: KEY, kind: "repo", id: KEY });
    expect(repo()).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(item(/やる夫系/));
    await settle();
    expect(useUi.getState().selection).toEqual({ repoKey: KEY, kind: "folder", id: yaruo.id });
    expect(item(/やる夫系/)).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(item(/やる夫系/));
    expect(item(/やる夫系/)).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(repo());
    expect(repo()).toHaveAttribute("aria-expanded", "false");
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("scrolls the newly selected row into view", async () => {
    // jsdom은 스크롤하지 않는다: 스크롤 요청만 본다
    const scrollTo0 = Element.prototype.scrollTo;
    const scrollTo = vi.fn();
    Element.prototype.scrollTo = scrollTo as never;
    // 스크롤할 수 있는 높이가 0이면 가상 목록이 0으로 깎는다
    const height = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(1_000_000);
    try {
      await mount();
      await act(async () => useTreeData.getState().reveal(KEY, [yaruo], big.id));
      await settle();
      const entries = (await mock.bundle(KEY, big.id)).entries;
      const far = entries[entries.length - 1];
      expect(document.querySelector(`[data-node-id="aa:${KEY}:${big.id}:${far.id}"]`)).toBeNull();
      // 이미 보이는 줄을 고르면 자리가 그대로다
      scrollTo.mockClear();
      await act(async () => useUi.getState().select({ repoKey: KEY, kind: "folder", id: yaruo.id }));
      await settle();
      expect(scrollTo.mock.calls.every(([o]) => (o.top ?? 0) === 0)).toBe(true);
      // 화면 밖의 줄(천 번째 AA)을 고르면 그 자리로 스크롤한다
      await act(async () => useUi.getState().select({ repoKey: KEY, kind: "aa", id: far.id, bundleId: big.id }));
      await settle();
      expect(scrollTo).toHaveBeenCalled();
      expect(scrollTo.mock.calls[scrollTo.mock.calls.length - 1][0].top).toBeGreaterThan(entries.length * ROW_HEIGHT - 1000);
    } finally {
      Element.prototype.scrollTo = scrollTo0;
      height.mockRestore();
    }
  });

  it("AA 줄을 누르면 그 묶음을 preview로 열고 그 AA를 고른다", async () => {
    const { onOpen } = await mount();
    await act(async () => useTreeData.getState().reveal(KEY, [yaruo, sub], basic.id));
    await settle();
    fireEvent.click(itemAt("やる夫", 5));
    expect(onOpen).toHaveBeenLastCalledWith({ kind: "bundle", repoKey: KEY, id: basic.id }, "preview");
    const sel = useUi.getState().selection;
    expect(sel).toMatchObject({ repoKey: KEY, kind: "aa", bundleId: basic.id });
    expect(itemAt("やる夫", 5)).toHaveAttribute("aria-selected", "true");
  });

  it("제목이 없는 AA는 preview의 첫 줄을 보여 준다", async () => {
    await mount();
    await act(async () => useTreeData.getState().reveal(KEY, [yaruo, sub], basic.id));
    await settle();
    expect(screen.getAllByRole("treeitem").some((r) => r.textContent?.includes("＿＿＿＿"))).toBe(true);
  });

  it("version이 바뀌면 펼쳐진 노드의 children을 다시 부른다", async () => {
    await mount();
    await act(async () => useTreeData.getState().reveal(KEY, [yaruo]));
    await settle();
    const spy = vi.spyOn(mock, "children");
    act(() => useLibrary.setState({ version: { [KEY]: 1 } }));
    await settle();
    expect(spy).toHaveBeenCalledWith(KEY, null);
    expect(spy).toHaveBeenCalledWith(KEY, yaruo.id);
    expect(item(/やる夫系/)).toBeInTheDocument();
  });

  it("저장소가 목록에서 사라지면 그 아래 상태가 지워진다", async () => {
    await mount();
    await act(async () => useTreeData.getState().reveal(KEY, [yaruo]));
    await settle();
    await act(async () => useLibrary.getState().unsubscribe(KEY));
    await settle();
    expect(useTreeData.getState().expanded.size).toBe(0);
    expect(useTreeData.getState().children.size).toBe(0);
  });

  it("비어 있는 저장소는 안내 줄을 보여 주고 children을 부르지 않는다", async () => {
    await mount();
    const spy = vi.spyOn(mock, "children");
    fireEvent.click(within(item(/빈 서고/)).getByTestId("twisty"));
    await settle();
    expect(screen.getByText("아직 내용이 없습니다")).toBeInTheDocument();
    expect(spy).not.toHaveBeenCalled();
  });

  it("읽기에 실패하면 오류 문구가 줄로 나온다", async () => {
    await mount();
    mock.failNext("children", { code: "network" });
    fireEvent.click(within(screen.getAllByRole("treeitem")[0]).getByTestId("twisty"));
    await settle();
    expect(screen.getByText("인터넷에 연결할 수 없습니다")).toBeInTheDocument();
  });

  it("저장소 줄 표시: 오류 점, 새로고침 중, 앱 업데이트 필요", async () => {
    await mount();
    // 순서: 샘플 서고, 오류가 남은 저장소(같은 제목), 빈 서고
    const bad = screen.getAllByRole("treeitem")[1];
    expect(within(bad).getByTitle("인터넷에 연결할 수 없습니다")).toBeInTheDocument();
    act(() => useLibrary.setState({ refreshing: { [KEY]: "running" } }));
    expect(within(screen.getAllByRole("treeitem")[0]).getByRole("status", { name: "새로고침 중" })).toBeInTheDocument();
    act(() =>
      useLibrary.setState((s) => ({ repos: s.repos.map((r) => (r.key === KEY ? { ...r, needsAppUpdate: true } : r)) })),
    );
    expect(
      within(screen.getAllByRole("treeitem")[0]).getByTitle("앱을 업데이트하면 이 저장소의 새 내용을 볼 수 있습니다"),
    ).toBeInTheDocument();
  });

  it("키보드: 아래위, 오른쪽 펼치기, 왼쪽 접기와 부모로, Enter", async () => {
    const { onOpen } = await mount();
    const tree = screen.getByRole("tree");
    const focused = () => document.activeElement as HTMLElement;
    act(() => screen.getAllByRole("treeitem")[0].focus());
    fireEvent.keyDown(tree, { key: "ArrowRight" });
    await settle();
    expect(screen.getAllByRole("treeitem")[0]).toHaveAttribute("aria-expanded", "true");
    fireEvent.keyDown(tree, { key: "ArrowDown" });
    expect(focused()).toHaveAccessibleName(/その他/);
    fireEvent.keyDown(tree, { key: "ArrowDown" });
    expect(focused()).toHaveAccessibleName(/やる夫系/);
    fireEvent.keyDown(tree, { key: "ArrowRight" });
    await settle();
    fireEvent.keyDown(tree, { key: "ArrowDown" });
    expect(focused()).toHaveAccessibleName(/やる夫$/);
    fireEvent.keyDown(tree, { key: "ArrowLeft" });
    expect(focused()).toHaveAccessibleName(/やる夫系/);
    fireEvent.keyDown(tree, { key: "ArrowLeft" });
    expect(focused()).toHaveAttribute("aria-expanded", "false");
    fireEvent.keyDown(tree, { key: "ArrowLeft" });
    expect(focused()).toHaveAccessibleName(/샘플 서고/);
    fireEvent.keyDown(tree, { key: "ArrowDown" });
    fireEvent.keyDown(tree, { key: "ArrowDown" });
    fireEvent.keyDown(tree, { key: "Enter" });
    await settle();
    // 폴더 줄의 Enter는 고르고 펼친다. 탭은 열지 않는다
    expect(useUi.getState().selection).toEqual({ repoKey: KEY, kind: "folder", id: yaruo.id });
    expect(focused()).toHaveAttribute("aria-expanded", "true");
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.keyDown(tree, { key: "ArrowUp" });
    fireEvent.keyDown(tree, { key: "ArrowUp" });
    expect(focused()).toHaveAccessibleName(/샘플 서고/);
  });

  it("version이 바뀌어 다시 읽는 동안에도 보이던 줄이 그대로 있다", async () => {
    await mount();
    await act(async () => useTreeData.getState().reveal(KEY, [yaruo]));
    await settle();
    expect(screen.getAllByRole("treeitem", { name: "やる夫" }).length).toBeGreaterThan(0);
    const real = mock.children.bind(mock);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    vi.spyOn(mock, "children").mockImplementation(async (k, p) => {
      await gate;
      return real(k, p);
    });
    act(() => useLibrary.setState((st) => ({ version: { ...st.version, [KEY]: 1 } })));
    expect(screen.getAllByRole("treeitem", { name: "やる夫" }).length).toBeGreaterThan(0);
    expect(screen.queryByText("불러오는 중…")).toBeNull();
    await act(async () => release());
    await settle();
    expect(screen.getAllByRole("treeitem", { name: "やる夫" }).length).toBeGreaterThan(0);
  });

  it("after move + undo with out-of-order answers, every [data-node-id] is unique and exactly one row is selected", async () => {
    const { container } = await mount();
    const other = (await mock.children(KEY, null)).folders.find((f) => f.id !== yaruo.id)!;
    await act(async () => useTreeData.getState().expand([`repo:${KEY}`, `folder:${KEY}:${yaruo.id}`, `folder:${KEY}:${other.id}`]));
    await settle();
    act(() => useUi.getState().select({ repoKey: KEY, kind: "folder", id: sub.id }));
    const real = mock.children.bind(mock);
    const gates = new Map<string | null, () => void>();
    /** moved이면 sub가 やる夫系에서 다른 폴더로 옮겨진 뒤의 답, 아니면 되돌린 뒤의 답 */
    let moved = true;
    vi.spyOn(mock, "children").mockImplementation(async (k, p) => {
      await new Promise<void>((r) => gates.set(p, r));
      const c = await real(k, p);
      if (!moved) return c;
      if (p === yaruo.id) return { ...c, folders: c.folders.filter((f) => f.id !== sub.id) };
      if (p === other.id) return { ...c, folders: [...c.folders, { ...sub, parentId: other.id }] };
      return c;
    });
    const check = (): void => {
      const ids = [...container.querySelectorAll("[data-node-id]")].map((e) => e.getAttribute("data-node-id"));
      expect(new Set(ids).size).toBe(ids.length);
      expect(container.querySelectorAll('[aria-selected="true"]').length).toBeLessThanOrEqual(1);
    };
    const bump = async (n: number, order: (string | null)[]): Promise<void> => {
      act(() => useLibrary.setState((st) => ({ version: { ...st.version, [KEY]: n } })));
      await settle();
      for (const p of order) {
        await act(async () => gates.get(p)!());
        await settle();
        check();
      }
    };
    // 옮기기: 새 부모의 답이 먼저 온다. 되돌리기: 옛 부모의 답이 먼저 온다
    await bump(1, [other.id, null, yaruo.id]);
    moved = false;
    await bump(2, [yaruo.id, null, other.id]);
    check();
    expect(container.querySelectorAll('[aria-selected="true"]')).toHaveLength(1);
    expect(container.querySelector('[aria-selected="true"]')).toHaveAttribute("data-node-id", `folder:${KEY}:${sub.id}`);
  });
});


describe("Tree 만들기, 이름 바꾸기, 지우기", () => {
  const LOCAL = "@local/sample00001";
  let practice: FolderInfo;

  const mountLocal = async () => {
    const view = render(<><Tree onOpen={vi.fn()} /><DialogHost /></>);
    await settle();
    return view;
  };
  const run = async (id: Parameters<typeof runAction>[0], sel: Selection) => {
    await act(async () => runAction(id, contextFor(sel)));
    await settle();
  };
  const repoSel: Selection = { repoKey: LOCAL, kind: "repo", id: LOCAL };
  const nameInput = () => screen.getByRole("textbox", { name: "이름" });

  beforeEach(async () => {
    mock = createMock(accountWorld());
    setApiForTests(mock);
    useUi.setState(ui0, true);
    useLibrary.setState(lib0, true);
    useTreeData.setState(tree0, true);
    useEdits.setState(edits0, true);
    useTabs.setState(tabs0, true);
    await useLibrary.getState().load();
    practice = (await mock.children(LOCAL, null)).folders[0];
  });

  it("로컬 저장소에서 새 폴더를 만들면 이름 입력란이 열리고 Enter로 이름이 바뀐다", async () => {
    await mountLocal();
    await run("folder.new", repoSel);
    const input = nameInput() as HTMLInputElement;
    expect(input.value).toBe("새 폴더");
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe("새 폴더".length);
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: "얼굴" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await settle();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(item("얼굴")).toBeInTheDocument();
    expect(useUi.getState().renaming).toBeNull();
    // 저장소 위에서 만든 것은 최상위에 놓이고, 저장소 줄은 펼쳐져 있다
    expect(itemAt("얼굴", 2)).toBeInTheDocument();
    expect(item(/내 AA/)).toHaveAttribute("aria-expanded", "true");
    expect((await mock.children(LOCAL, null)).folders.map((f) => f.name)).toContain("얼굴");
  });

  it("폴더 위에서 새 묶음을 만들면 그 폴더 안에 놓이고 탭으로 열린다", async () => {
    await mountLocal();
    await run("bundle.new", { repoKey: LOCAL, kind: "folder", id: practice.id });
    expect((nameInput() as HTMLInputElement).value).toBe("새 묶음");
    expect(screen.getAllByRole("treeitem", { name: /새 묶음/ })[0]).toHaveAttribute("aria-level", "3");
    expect((await mock.children(LOCAL, practice.id)).bundles.map((b) => b.title)).toContain("새 묶음");
    expect(useTabs.getState().tabs.some((x) => x.target.kind === "bundle")).toBe(true);
  });

  it("묶음 위에서 새 폴더를 만들면 그 묶음이 든 폴더에 놓인다", async () => {
    const bundleId = (await mock.children(LOCAL, practice.id)).bundles[0].id;
    await mountLocal();
    await run("folder.new", { repoKey: LOCAL, kind: "bundle", id: bundleId });
    expect((await mock.children(LOCAL, practice.id)).folders.map((f) => f.name)).toEqual(["새 폴더"]);
  });

  it("이름 고치기에서 Esc를 누르면 이름이 그대로이고 편집이 보내지지 않는다", async () => {
    await mountLocal();
    await run("folder.new", repoSel);
    const edit = vi.spyOn(mock, "edit");
    fireEvent.change(nameInput(), { target: { value: "버릴 이름" } });
    fireEvent.keyDown(nameInput(), { key: "Escape" });
    await settle();
    expect(edit).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(item("새 폴더")).toBeInTheDocument();
  });

  it("바깥을 눌러 초점이 나가도 반영하지 않는다", async () => {
    await mountLocal();
    await run("folder.new", repoSel);
    const edit = vi.spyOn(mock, "edit");
    fireEvent.change(nameInput(), { target: { value: "버릴 이름" } });
    fireEvent.blur(nameInput());
    await settle();
    expect(edit).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(item("새 폴더")).toBeInTheDocument();
  });

  it("창이 초점을 잃어서 생긴 blur는 이름 고치기를 닫지 않는다", async () => {
    await mountLocal();
    await run("folder.new", repoSel);
    fireEvent.change(nameInput(), { target: { value: "쓰던 이름" } });
    const has = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    fireEvent.blur(nameInput());
    await settle();
    expect(nameInput()).toHaveValue("쓰던 이름");
    has.mockRestore();
  });

  it("조합 중의 Enter는 반영하지 않는다", async () => {
    await mountLocal();
    await run("folder.new", repoSel);
    const edit = vi.spyOn(mock, "edit");
    fireEvent.change(nameInput(), { target: { value: "ㅇㅓ" } });
    fireEvent.keyDown(nameInput(), { key: "Enter", isComposing: true });
    await settle();
    expect(edit).not.toHaveBeenCalled();
    expect(nameInput()).toBeInTheDocument();
  });

  it("빈 이름으로 Enter를 누르면 입력란이 남고 알림이 뜬다", async () => {
    await mountLocal();
    await run("folder.new", repoSel);
    fireEvent.change(nameInput(), { target: { value: "  " } });
    fireEvent.keyDown(nameInput(), { key: "Enter" });
    await settle();
    expect((nameInput() as HTMLInputElement).value).toBe("  ");
    expect(useUi.getState().flash).toBe("이름을 한 글자 이상 넣어 주세요. 줄바꿈은 쓸 수 없습니다");
  });

  it("item.rename은 그 줄을 입력란으로 바꾼다. 저장소 이름도 고친다", async () => {
    await mountLocal();
    await run("item.rename", repoSel);
    expect((nameInput() as HTMLInputElement).value).toBe("내 AA");
    fireEvent.change(nameInput(), { target: { value: "내 서고" } });
    fireEvent.keyDown(nameInput(), { key: "Enter" });
    await settle();
    expect(item(/내 서고/)).toBeInTheDocument();
  });

  it("입력란 안의 화살표와 Enter는 트리의 동작을 일으키지 않는다", async () => {
    const onOpen = vi.fn();
    render(<Tree onOpen={onOpen} />);
    await settle();
    await run("item.rename", repoSel);
    onOpen.mockClear();
    fireEvent.keyDown(nameInput(), { key: "ArrowDown" });
    fireEvent.keyDown(nameInput(), { key: "Enter" });
    await settle();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("키보드: 로컬 저장소의 폴더 줄에 초점이 있을 때 F2는 그 줄을 입력란으로 바꾼다", async () => {
    const Shortcuts = () => { useShortcuts(); return null; };
    render(<><Tree onOpen={vi.fn()} /><Shortcuts /></>);
    await settle();
    await act(async () => useTreeData.getState().reveal(LOCAL, []));
    await settle();
    act(() => itemAt("연습", 2).focus());
    // 트리가 초점 줄을 고르고, 앱의 단축키(window)가 이름 고치기를 연다
    fireEvent.keyDown(itemAt("연습", 2), { key: "F2" });
    await settle();
    expect(useUi.getState().selection).toMatchObject({ kind: "folder", id: practice.id });
    expect((nameInput() as HTMLInputElement).value).toBe("연습");
  });

  async function makeFolderWithTwoBundles(): Promise<string> {
    const made = async (op: Parameters<typeof mock.edit>[1]) => (await mock.edit(LOCAL, op)).created!;
    const f = await made({ op: "create_folder", parent: null, name: "묶음 상자" });
    for (const title of ["하나", "둘"]) {
      const b = await made({ op: "create_bundle", parent: f, title });
      await mock.edit(LOCAL, { op: "add_aa", bundle: b, after: null, title: null, body: "x" });
    }
    await useLibrary.getState().changed(LOCAL);
    return f;
  }

  it("묶음 2개가 든 폴더를 지우면 확인 창에 수가 보이고, 확인하면 줄이 사라진다", async () => {
    const f = await makeFolderWithTwoBundles();
    await mountLocal();
    await act(async () => useTreeData.getState().reveal(LOCAL, []));
    await settle();
    await run("item.delete", { repoKey: LOCAL, kind: "folder", id: f });
    expect(screen.getByRole("dialog")).toHaveTextContent("폴더 '묶음 상자'와 그 안의 묶음 2개, AA 2개를 지웁니다");
    expect(screen.getByRole("dialog")).toHaveTextContent("실행 취소로 되돌릴 수 있습니다");
    await userEvent.click(screen.getByRole("button", { name: "삭제" }));
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("treeitem", { name: "묶음 상자" })).toBeNull();
  });

  it("폴더 안의 폴더까지 묶음과 AA의 수를 모두 센다", async () => {
    const made = async (op: Parameters<typeof mock.edit>[1]) => (await mock.edit(LOCAL, op)).created!;
    const outer = await made({ op: "create_folder", parent: null, name: "바깥" });
    const inner = await made({ op: "create_folder", parent: outer, name: "안쪽" });
    const b1 = await made({ op: "create_bundle", parent: outer, title: "하나" });
    const b2 = await made({ op: "create_bundle", parent: inner, title: "둘" });
    for (const b of [b1, b1, b2]) await mock.edit(LOCAL, { op: "add_aa", bundle: b, after: null, title: null, body: "x" });
    await useLibrary.getState().changed(LOCAL);
    await mountLocal();
    await run("item.delete", { repoKey: LOCAL, kind: "folder", id: outer });
    expect(useUi.getState().dialog).toMatchObject({ kind: "confirmDelete", folders: 1, bundles: 2, aas: 3 });
    expect(screen.getByRole("dialog")).toHaveTextContent("그 안의 묶음 2개, AA 3개");
  });

  it("확인 창에서 취소하면 그대로다", async () => {
    const f = await makeFolderWithTwoBundles();
    await mountLocal();
    await act(async () => useTreeData.getState().reveal(LOCAL, []));
    await settle();
    await run("item.delete", { repoKey: LOCAL, kind: "folder", id: f });
    await userEvent.click(screen.getByRole("button", { name: "취소" }));
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(item("묶음 상자")).toBeInTheDocument();
  });

  it("묶음을 지우는 확인 창은 AA 수를 보인다", async () => {
    const bundleId = (await mock.children(LOCAL, practice.id)).bundles[0].id;
    await mountLocal();
    await run("item.delete", { repoKey: LOCAL, kind: "bundle", id: bundleId });
    expect(screen.getByRole("dialog")).toHaveTextContent("묶음 '메모'와 AA 3개를 지웁니다");
  });

  it("AA 줄은 확인 없이 바로 지워진다", async () => {
    const b = (await mock.children(LOCAL, practice.id)).bundles[0];
    await mountLocal();
    await act(async () => useTreeData.getState().reveal(LOCAL, [practice], b.id));
    await settle();
    const aaId = (await mock.items(LOCAL, b.id)).find((i) => i.title === "첫 AA")!.id;
    expect(screen.getByRole("treeitem", { name: "첫 AA" })).toBeInTheDocument();
    await run("item.delete", { repoKey: LOCAL, kind: "aa", id: aaId, bundleId: b.id });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("treeitem", { name: "첫 AA" })).toBeNull();
  });
});


describe("잘라낸 줄", () => {
  afterEach(() => useClipboard.getState().clear());

  it("잘라낸 묶음의 줄에 data-cut이 있고, Esc를 누르면 없어진다", async () => {
    await mount();
    await act(async () => useTreeData.getState().reveal(KEY, [yaruo, sub]));
    await settle();
    expect(item(/基本/)).not.toHaveAttribute("data-cut");
    act(() => useClipboard.getState().cut({ repoKey: KEY, kind: "bundle", id: basic.id }));
    expect(item(/基本/)).toHaveAttribute("data-cut", "true");
    expect(item(/やる夫系/)).not.toHaveAttribute("data-cut");
    fireEvent.keyDown(item(/基本/), { key: "Escape" });
    expect(item(/基本/)).not.toHaveAttribute("data-cut");
    expect(useClipboard.getState().clip).toBeNull();
  });

  it("Esc는 복사해 둔 것을 비우지 않는다", async () => {
    await mount();
    await act(async () => useTreeData.getState().reveal(KEY, [yaruo, sub]));
    await settle();
    await runAction("item.copy", contextFor({ repoKey: KEY, kind: "bundle", id: basic.id }));
    const clip = useClipboard.getState().clip;
    expect(clip).not.toBeNull();
    fireEvent.keyDown(item(/基本/), { key: "Escape" });
    expect(useClipboard.getState().clip).toBe(clip);
  });

  it("잘라낸 AA와 폴더의 줄도 흐려진다. 복사한 것은 그대로다", async () => {
    await mount();
    await act(async () => useTreeData.getState().reveal(KEY, [yaruo, sub], basic.id));
    await settle();
    const aaId = (await mock.items(KEY, basic.id))[0].id;
    act(() => useClipboard.getState().cut({ repoKey: KEY, kind: "entries", bundleId: basic.id, ids: [aaId] }));
    expect(screen.getAllByRole("treeitem").filter((r) => r.hasAttribute("data-cut"))).toHaveLength(1);
    act(() => useClipboard.getState().cut({ repoKey: KEY, kind: "folder", id: yaruo.id }));
    expect(item(/やる夫系/)).toHaveAttribute("data-cut", "true");
    act(() => useClipboard.getState().copy({ repoKey: KEY, kind: "folder", id: yaruo.id }));
    expect(item(/やる夫系/)).not.toHaveAttribute("data-cut");
  });

  it("Mod+C, copy 이벤트는 초점이 있는 줄을 먼저 고른다", async () => {
    await mount();
    await act(async () => useTreeData.getState().reveal(KEY, [yaruo, sub]));
    await settle();
    fireEvent.keyDown(item(/基本/), { key: "c", ctrlKey: true });
    expect(useUi.getState().selection).toEqual({ repoKey: KEY, kind: "bundle", id: basic.id });
    act(() => useUi.getState().select({ repoKey: KEY, kind: "folder", id: yaruo.id }));
    fireEvent.copy(item(/基本/));
    expect(useUi.getState().selection).toEqual({ repoKey: KEY, kind: "bundle", id: basic.id });
  });
});

describe("저장소 줄의 표시", () => {
  const level1 = () => screen.getAllByRole("treeitem").filter((r) => r.getAttribute("aria-level") === "1");
  const repoRow = (title: string) => level1().find((r) => within(r).queryByText(title))!;

  beforeEach(async () => {
    mock = createMock(accountWorld());
    setApiForTests(mock);
    useUi.setState(ui0, true);
    useLibrary.setState(lib0, true);
    useTreeData.setState(tree0, true);
    await useLibrary.getState().load();
  });

  it("기본이 아닌 브랜치를 보고 있으면 이름 옆에 브랜치 이름을 보여 준다", async () => {
    await mount();
    expect(within(repoRow("특수효과")).queryByText("주제")).toBeNull();
    await act(async () => {
      await mock.switchBranch("tuna/특수효과", "주제");
      await useLibrary.getState().load();
    });
    const branch = within(repoRow("특수효과")).getByText("주제");
    expect(branch).toHaveAttribute("title", "브랜치 주제");
    // 기본 브랜치를 보는 저장소에는 브랜치 이름이 없다
    expect(within(repoRow("공용 1관")).queryByText("main")).toBeNull();
  });

  it("읽기만 되는 저장소와 연동되지 않은 저장소를 표시한다", async () => {
    await mount();
    // 로그인하지 않았으므로 남의 저장소(특수효과)의 기본 브랜치는 읽기만 된다
    expect(within(repoRow("특수효과")).getByRole("img", { name: "읽기만 됨" })).toBeInTheDocument();
    expect(within(repoRow("특수효과")).queryByRole("img", { name: "이 컴퓨터에만 있는 저장소" })).toBeNull();
    expect(within(repoRow("내 AA")).getByRole("img", { name: "이 컴퓨터에만 있는 저장소" })).toBeInTheDocument();
    expect(within(repoRow("내 AA")).queryByRole("img", { name: "읽기만 됨" })).toBeNull();
  });

  it("게시하지 않은 변경의 수를 보여 준다", async () => {
    await mount();
    const practice = (await mock.children("@local/sample00001", null)).folders[0];
    await act(async () => {
      await useEdits.getState().apply("@local/sample00001", { op: "rename_folder", id: practice.id, name: "연습 2" });
    });
    const badge = within(repoRow("내 AA")).getByRole("img", { name: "저장 지점 이후 변경 1건" });
    expect(badge).toHaveTextContent("1");
    expect(within(repoRow("특수효과")).queryByRole("img", { name: /변경/ })).toBeNull();
  });

  it("받은 제안의 수를 배지로 보여 준다", async () => {
    await mount();
    const badge = within(repoRow("공용 1관")).getByRole("button", { name: "받은 제안 2건" });
    expect(badge).toHaveTextContent("2");
    expect(within(repoRow("특수효과")).queryByRole("button", { name: /받은 제안/ })).toBeNull();
  });

  it("받은 제안 배지를 누르면 왼쪽의 제안 목록이 열리고 줄은 고르지 않는다", async () => {
    await mount();
    useUi.getState().select(null);
    await userEvent.click(within(repoRow("공용 1관")).getByRole("button", { name: "받은 제안 2건" }));
    expect(useUi.getState().navMode).toBe("proposals");
    expect(useUi.getState().selection).toBeNull();
  });

  it("저장소 줄에 초점이 있으면 I로 받은 제안 목록을 연다. 받은 제안이 없는 저장소에서는 아무 일도 없다", async () => {
    await mount();
    repoRow("특수효과").focus();
    await userEvent.keyboard("i");
    expect(useUi.getState().navMode).toBe("tree");
    repoRow("공용 1관").focus();
    await userEvent.keyboard("i");
    expect(useUi.getState().navMode).toBe("proposals");
  });

  it("받은 제안 배지는 탭 순서에 없고, 줄의 메뉴(Shift+F10)에 받은 제안 항목이 있다", async () => {
    await mount();
    expect(within(repoRow("공용 1관")).getByRole("button", { name: "받은 제안 2건" })).toHaveAttribute("tabindex", "-1");
    // 메뉴의 받은 제안은 쓸 수 있는 저장소에만 있다(이 세계는 로그인 전이라 쓸 수 없게 나온다)
    act(() => useLibrary.setState((l) => ({ repos: l.repos.map((r) => (r.key === "club/공용-1관" ? { ...r, canPush: true } : r)) })));
    repoRow("공용 1관").focus();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    expect(useContextMenu.getState().open).toBe(true);
    expect(useContextMenu.getState().ids).toContain("proposal.inbox");
    useContextMenu.getState().close();
  });
});
