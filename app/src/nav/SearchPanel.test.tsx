import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMock, setApiForTests, type MockApi, type SearchHit } from "../api";
import { accountWorld } from "../test/worlds";
import { useLibrary } from "../state/library";
import { tabIdOf, useTabs } from "../state/tabs";
import { useUi } from "../state/ui";
import { SearchPanel } from "./SearchPanel";
import { useSearch } from "./searchStore";
import { useTreeData } from "./useTreeData";

const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const tabs0 = useTabs.getState();
const tree0 = useTreeData.getState();
const search0 = useSearch.getState();
const KEY = "someone/샘플";
let mock: MockApi;

const input = () => screen.getByRole("searchbox");
const type = (value: string) => fireEvent.change(input(), { target: { value } });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(async () => {
  vi.useFakeTimers();
  mock = createMock(accountWorld());
  setApiForTests(mock);
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  useTabs.setState(tabs0, true);
  useTreeData.setState(tree0, true);
  useSearch.setState(search0, true);
  await useLibrary.getState().load();
});
afterEach(() => vi.useRealTimers());

describe("SearchPanel", () => {
  it("입력이 멈추고 200ms 뒤에 찾고, 그 전에는 부르지 않는다", async () => {
    const search = vi.spyOn(mock, "search");
    render(<SearchPanel />);
    type("やる夫");
    await wait(199);
    expect(search).not.toHaveBeenCalled();
    await wait(1);
    expect(search).toHaveBeenCalledWith("やる夫", 50);
    expect(screen.getAllByRole("option").length).toBeGreaterThan(0);
  });

  it("연달아 입력하면 마지막 입력만 찾는다", async () => {
    const search = vi.spyOn(mock, "search");
    render(<SearchPanel />);
    type("基");
    await wait(100);
    type("基本");
    await wait(200);
    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith("基本", 50);
  });

  it("먼저 보낸 요청이 나중에 끝나도 화면에는 나중 결과가 남는다", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const real = mock.search.bind(mock);
    mock.search = async (q, n) => {
      if (q === "基") await gate;
      return real(q, n);
    };
    render(<SearchPanel />);
    type("基");
    await wait(200);
    type("表情");
    await wait(200);
    release();
    await wait(0);
    const names = screen.getAllByRole("option").map((o) => o.textContent ?? "");
    expect(names.some((n) => n.includes("表情"))).toBe(true);
    expect(names.some((n) => n.includes("基本"))).toBe(false);
  });

  it("결과 한 줄에는 종류, 제목, 태그, 위치가 있다", async () => {
    render(<SearchPanel />);
    type("基本");
    await wait(200);
    const row = screen.getAllByRole("option").find((o) => within(o).queryByText("묶음"))!;
    expect(within(row).getByText("基本")).toBeInTheDocument();
    expect(within(row).getByText("#기본")).toBeInTheDocument();
    expect(within(row).getByText("샘플 서고 › やる夫系 › やる夫")).toBeInTheDocument();
  });

  it("AA 결과의 위치에는 묶음 제목이 붙는다", async () => {
    render(<SearchPanel />);
    type("笑顔");
    await wait(200);
    const row = screen.getByRole("option");
    expect(within(row).getByText("AA")).toBeInTheDocument();
    expect(within(row).getByText("샘플 서고 › やる夫系 › やる夫 › 表情")).toBeInTheDocument();
  });

  it("AA 결과를 누르면 그 묶음이 미리보기 탭으로 열리고 그 AA가 골라진다", async () => {
    const hit = (await mock.search("笑顔", 50))[0];
    render(<SearchPanel />);
    type("笑顔");
    await wait(200);
    fireEvent.click(screen.getByRole("option"));
    const tabs = useTabs.getState();
    expect(tabs.activeId).toBe(tabIdOf({ kind: "bundle", repoKey: KEY, id: hit.bundleId! }));
    expect(tabs.tabs[0].pinned).toBe(false);
    expect(useUi.getState().selection).toEqual({ repoKey: KEY, kind: "aa", id: hit.id, bundleId: hit.bundleId });
  });

  it("두 번 누르면 고정하고, 트리에서 그 자리를 펼친다", async () => {
    const hit = (await mock.search("笑顔", 50))[0];
    render(<SearchPanel />);
    type("笑顔");
    await wait(200);
    fireEvent.doubleClick(screen.getByRole("option"));
    expect(useTabs.getState().tabs[0].pinned).toBe(true);
    const open = [...useTreeData.getState().expanded];
    expect(open).toContain(`repo:${KEY}`);
    expect(open).toContain(`folder:${KEY}:${hit.folders[1].id}`);
    expect(open).toContain(`bundle:${KEY}:${hit.bundleId}`);
  });

  it("묶음 결과는 그 탭을 열고, 폴더 결과는 탭을 열지 않는다", async () => {
    render(<SearchPanel />);
    type("基本");
    await wait(200);
    fireEvent.click(screen.getAllByRole("option")[0]);
    const active = useTabs.getState().tabs.find((t) => t.id === useTabs.getState().activeId)!;
    expect(active.target).toMatchObject({ kind: "bundle", repoKey: KEY });
    expect(useUi.getState().selection).toMatchObject({ kind: "bundle" });
    type("やる夫系");
    await wait(200);
    const folder = screen.getAllByRole("option").find((o) => within(o).queryByText("폴더"))!;
    fireEvent.click(folder);
    expect(useTabs.getState().tabs.map((t) => t.target.kind)).toEqual(["bundle"]);
    expect(useUi.getState().selection).toMatchObject({ kind: "folder" });
  });

  it("아래 화살표로 결과에 들어가 오르내리고, Enter로 미리보기로 연다", async () => {
    render(<SearchPanel />);
    type("やる夫");
    await wait(200);
    const options = screen.getAllByRole("option");
    expect(options.length).toBeGreaterThan(2);
    input().focus();
    fireEvent.keyDown(input(), { key: "ArrowDown" });
    expect(options[0]).toHaveFocus();
    fireEvent.keyDown(options[0], { key: "ArrowDown" });
    expect(options[1]).toHaveFocus();
    expect(options[1]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(options[1], { key: "ArrowUp" });
    expect(options[0]).toHaveFocus();
    fireEvent.keyDown(options[0], { key: "ArrowUp" });
    expect(input()).toHaveFocus();
    // 폴더가 아닌 첫 결과까지 내려가 Enter
    const at = options.findIndex((o) => !within(o).queryByText("폴더"));
    fireEvent.keyDown(input(), { key: "ArrowDown" });
    for (let i = 0; i < at; i++) fireEvent.keyDown(options[i], { key: "ArrowDown" });
    fireEvent.keyDown(options[at], { key: "Enter" });
    expect(useTabs.getState().tabs).toHaveLength(1);
    expect(useTabs.getState().tabs[0].pinned).toBe(false);
  });

  it("빈 입력은 안내, 결과가 없으면 그 문구", async () => {
    render(<SearchPanel />);
    expect(screen.getByText("폴더 이름, 묶음과 AA의 제목과 태그에서 찾습니다. 본문은 찾지 않습니다")).toBeInTheDocument();
    type("없는말없는말");
    await wait(200);
    expect(screen.getByText("찾은 것이 없습니다")).toBeInTheDocument();
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("공백만 넣으면 빈 입력으로 보고 찾지 않는다", async () => {
    const search = vi.spyOn(mock, "search");
    render(<SearchPanel />);
    type("   ");
    await wait(500);
    expect(search).not.toHaveBeenCalled();
    expect(screen.getByText(/본문은 찾지 않습니다/)).toBeInTheDocument();
    type("基本");
    await wait(200);
    type("  ");
    await wait(200);
    expect(screen.queryByRole("option")).toBeNull();
    expect(screen.getByText(/본문은 찾지 않습니다/)).toBeInTheDocument();
  });

  it("안쪽 폴더 결과의 위치에는 상위 폴더가 모두 나온다(실제 백엔드의 모양)", async () => {
    const outer = { id: "f1", name: "바깥", parentId: null };
    const middle = { id: "f2", name: "가운데", parentId: "f1" };
    // 백엔드는 폴더 결과의 folders에 그 폴더 자신을 넣지 않는다
    const hit: SearchHit = { repoKey: KEY, repoTitle: "샘플 서고", kind: "folder", id: "f3", bundleId: null, bundleTitle: null, title: "안쪽", tags: [], folders: [outer, middle] };
    mock.search = async () => [hit];
    render(<SearchPanel />);
    type("안쪽");
    await wait(200);
    expect(within(screen.getByRole("option")).getByText("샘플 서고 › 바깥 › 가운데")).toBeInTheDocument();
  });

  it("a folder hit reveals and selects the folder and opens no tab", async () => {
    const hit = (await mock.search("やる夫", 50)).find((h) => h.kind === "folder" && h.title === "やる夫")!;
    useUi.getState().setNavMode("search");
    render(<SearchPanel />);
    type("やる夫");
    await wait(200);
    const row = screen.getAllByRole("option").find((o) => within(o).queryByText("샘플 서고 › やる夫系") && within(o).queryByText("폴더"))!;
    fireEvent.doubleClick(row);
    const open = [...useTreeData.getState().expanded];
    expect(open).toContain(`repo:${KEY}`);
    expect(open).toContain(`folder:${KEY}:${hit.folders[0].id}`);
    expect(open).not.toContain(`folder:${KEY}:${hit.id}`);
    expect(useUi.getState().selection).toEqual({ repoKey: KEY, kind: "folder", id: hit.id });
    expect(useTabs.getState().tabs).toEqual([]);
    // 고른 폴더가 보이게 탐색 패널을 트리로 돌린다
    expect(useUi.getState().navMode).toBe("tree");
  });

  it("50건이 다 차면 안내한다", async () => {
    const hit: SearchHit = { repoKey: KEY, repoTitle: "샘플 서고", kind: "folder", id: "f", bundleId: null, bundleTitle: null, title: "가", tags: [], folders: [] };
    mock.search = async (_q, n) => Array.from({ length: n }, (_, i) => ({ ...hit, id: `f${i}` }));
    render(<SearchPanel />);
    type("가");
    await wait(200);
    expect(screen.getByText("처음 50건만 보여 줍니다")).toBeInTheDocument();
  });

  it("오류는 문구로 보인다", async () => {
    mock.failNext("search", { code: "network" });
    render(<SearchPanel />);
    type("基本");
    await wait(200);
    expect(screen.getByRole("alert")).toHaveTextContent("인터넷에 연결할 수 없습니다");
  });

  it("떠났다 돌아와도 입력과 결과가 남는다", async () => {
    const first = render(<SearchPanel />);
    type("基本");
    await wait(200);
    first.unmount();
    render(<SearchPanel />);
    expect(input()).toHaveValue("基本");
    expect(screen.getAllByRole("option").length).toBeGreaterThan(0);
  });

  it("떠나 있는 동안 입력한 찾기도 끝난다", async () => {
    const first = render(<SearchPanel />);
    type("基本");
    first.unmount();
    await wait(200);
    render(<SearchPanel />);
    expect(screen.getAllByRole("option").length).toBeGreaterThan(0);
  });

  it("저장소의 version이 바뀌면 다시 찾는다", async () => {
    const search = vi.spyOn(mock, "search");
    render(<SearchPanel />);
    type("基本");
    await wait(200);
    expect(search).toHaveBeenCalledTimes(1);
    act(() => useLibrary.setState((s) => ({ version: { ...s.version, [KEY]: 1 } })));
    await wait(0);
    expect(search).toHaveBeenCalledTimes(2);
  });

  it("떠나 있는 동안 version이 바뀌었으면 돌아올 때 다시 찾는다", async () => {
    const search = vi.spyOn(mock, "search");
    const first = render(<SearchPanel />);
    type("基本");
    await wait(200);
    first.unmount();
    act(() => useLibrary.setState((s) => ({ version: { ...s.version, [KEY]: 1 } })));
    render(<SearchPanel />);
    await wait(0);
    expect(search).toHaveBeenCalledTimes(2);
  });
});

describe("SearchPanel 초점 요청", () => {
  it("요청 번호가 바뀔 때만 글자를 고르고, 다시 보이기만 할 때는 건드리지 않는다", () => {
    const select = vi.spyOn(HTMLInputElement.prototype, "select");
    useUi.setState({ searchFocus: 1 });
    render(<SearchPanel />);
    expect(select).not.toHaveBeenCalled();
    act(() => useUi.getState().requestSearchFocus());
    expect(select).toHaveBeenCalledOnce();
    expect(input()).toHaveFocus();
  });
});
