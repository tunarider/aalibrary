import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMock, setApiForTests, type BundleInfo, type EntryView, type MockApi } from "../api";
import { accountWorld } from "../test/worlds";
import { contextFor, runAction } from "../actions/registry";
import { useShortcuts } from "../actions/useShortcuts";
import { useClipboard } from "../state/clipboard";
import { useEdits } from "../state/edits";
import { useLibrary } from "../state/library";
import { tabIdOf, useTabs } from "../state/tabs";
import { useUi } from "../state/ui";
import { Bench } from "./Bench";
import { BundleTab } from "./BundleTab";

const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const tabs0 = useTabs.getState();
const KEY = "someone/샘플";
let mock: MockApi;
let big: BundleInfo;
let basic: BundleInfo;

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
async function mount(bundleId: string) {
  const view = render(<BundleTab repoKey={KEY} bundleId={bundleId} />);
  await settle();
  return view;
}

beforeEach(async () => {
  mock = createMock(accountWorld());
  setApiForTests(mock);
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  useTabs.setState(tabs0, true);
  await useLibrary.getState().load();
  const top = await mock.children(KEY, null);
  big = (await mock.children(KEY, top.folders.find((f) => f.name === "やる夫系")!.id)).bundles[0];
  const sub = (await mock.children(KEY, top.folders.find((f) => f.name === "やる夫系")!.id)).folders[0];
  basic = (await mock.children(KEY, sub.id)).bundles[0];
});
const scrollTo0 = Element.prototype.scrollTo;
afterEach(() => {
  vi.restoreAllMocks();
  Element.prototype.scrollTo = scrollTo0;
});

describe("BundleTab", () => {
  it("AA 1,000개짜리 묶음도 그려진 판이 100개를 넘지 않는다", async () => {
    await mount(big.id);
    const n = screen.getAllByRole("listitem").length;
    expect(n).toBeGreaterThan(3);
    expect(n).toBeLessThanOrEqual(100);
  });

  it("목록 상자에 묶음 제목이 이름으로 붙고, 경로와 AA 수가 보인다", async () => {
    await mount(basic.id);
    expect(screen.getByRole("list", { name: "基本" })).toBeInTheDocument();
    expect(screen.getByText(/샘플 서고/)).toBeInTheDocument();
    expect(screen.getByText("AA 3개")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
  });

  it("판의 번호는 AA 순서이고 구획은 세지 않는다", async () => {
    await mount(big.id);
    expect(screen.getByRole("separator", { name: "구역 1" })).toBeInTheDocument();
    const first = screen.getAllByRole("listitem")[0];
    expect(within(first).getByText("1")).toBeInTheDocument();
  });

  it("판을 누르면 그 AA가 선택된다", async () => {
    await mount(basic.id);
    const second = screen.getAllByRole("listitem")[1];
    fireEvent.click(second);
    const entries = (await mock.bundle(KEY, basic.id)).entries;
    expect(useUi.getState().selection).toEqual({ repoKey: KEY, kind: "aa", id: entries[1].id, bundleId: basic.id });
    expect(screen.getAllByRole("listitem")[1]).toHaveAttribute("aria-current", "true");
    expect(screen.getAllByRole("listitem")[0]).not.toHaveAttribute("aria-current");
  });

  it("복사 단추는 본문을 복사하고 상태 막대에 알린다", async () => {
    await mount(basic.id);
    fireEvent.click(within(screen.getAllByRole("listitem")[0]).getByRole("button", { name: "본문 복사" }));
    await settle();
    const first = (await mock.bundle(KEY, basic.id)).entries[0];
    expect(mock.lastCopied).toBe(first.kind === "aa" ? first.body : null);
    expect(useUi.getState().flash).toBe("본문을 복사했습니다");
  });

  it("밖에서 AA가 선택되면 그 줄로 스크롤한다", async () => {
    const scrollTo = vi.fn();
    Element.prototype.scrollTo = scrollTo as never;
    // jsdom은 스크롤 높이를 0으로 보고하므로 스크롤 가능한 높이를 흉내 낸다
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(1_000_000);
    await mount(big.id);
    const entries = (await mock.bundle(KEY, big.id)).entries;
    scrollTo.mockClear();
    act(() => useUi.getState().select({ repoKey: KEY, kind: "aa", id: entries[600].id, bundleId: big.id }));
    expect(scrollTo).toHaveBeenCalled();
    expect(scrollTo.mock.calls[scrollTo.mock.calls.length - 1][0].top).toBeGreaterThan(1000);
  });

  it("지워진 묶음을 다시 읽으면 안내 띠가 뜨고 전의 판은 그대로", async () => {
    await mount(basic.id);
    mock.removeBundle(KEY, basic.id);
    act(() => useLibrary.setState((s) => ({ version: { ...s.version, [KEY]: 1 } })));
    await settle();
    expect(screen.getByText("이 묶음은 원본에서 지워졌습니다")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
  });

  it("처음 읽기가 실패하면 오류 문구와 다시 시도, 누르면 다시 읽는다", async () => {
    mock.failNext("bundle", { code: "network" });
    await mount(basic.id);
    expect(screen.getByText("인터넷에 연결할 수 없습니다")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "다시 시도" }));
    await settle();
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
  });

  it("처음 읽을 때 묶음이 없으면 띠가 아니라 오류 상태", async () => {
    mock.removeBundle(KEY, basic.id);
    await mount(basic.id);
    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.getByRole("button", { name: "다시 시도" })).toBeInTheDocument();
  });

  it("읽은 내용을 묶음 캐시에 두고, 탭 제목을 채운다", async () => {
    useTabs.getState().openPreview({ kind: "bundle", repoKey: KEY, id: basic.id });
    await mount(basic.id);
    expect(useLibrary.getState().bundles[`${KEY}:${basic.id}`].info.title).toBe("基本");
    expect(useTabs.getState().tabs.find((t) => t.id === tabIdOf({ kind: "bundle", repoKey: KEY, id: basic.id }))?.title).toBe("基本");
  });

  it("더 느린 먼저의 읽기가 나중 읽기를 덮지 못한다", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const real = mock.bundle.bind(mock);
    let calls = 0;
    mock.bundle = async (k, id) => {
      const n = ++calls;
      const v = await real(k, id);
      if (n === 1) {
        await gate;
        return { ...v, info: { ...v.info, title: "낡은 것" } };
      }
      return v;
    };
    render(<BundleTab repoKey={KEY} bundleId={basic.id} />);
    act(() => useLibrary.setState((s) => ({ version: { ...s.version, [KEY]: 1 } })));
    await settle();
    release();
    await settle();
    expect(screen.getByRole("list", { name: "基本" })).toBeInTheDocument();
    expect(useLibrary.getState().bundles[`${KEY}:${basic.id}`].info.title).toBe("基本");
  });

  it("다시 읽기가 인터넷 오류로 실패하면 내용은 두고 오류를 띠로 보인다", async () => {
    await mount(basic.id);
    mock.failNext("bundle", { code: "network" });
    act(() => useLibrary.setState((s) => ({ version: { ...s.version, [KEY]: 1 } })));
    await settle();
    expect(screen.getByRole("status")).toHaveTextContent("인터넷에 연결할 수 없습니다");
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
  });

  it("지워졌다는 띠는 다음에 읽기에 성공하면 사라진다", async () => {
    await mount(basic.id);
    const removed = (await mock.bundle(KEY, basic.id));
    mock.removeBundle(KEY, basic.id);
    act(() => useLibrary.setState((s) => ({ version: { ...s.version, [KEY]: 1 } })));
    await settle();
    expect(screen.getByText("이 묶음은 원본에서 지워졌습니다")).toBeInTheDocument();
    const real = mock.bundle.bind(mock);
    mock.bundle = async () => ({ ...removed, info: removed.info });
    act(() => useLibrary.setState((s) => ({ version: { ...s.version, [KEY]: 2 } })));
    await settle();
    expect(screen.queryByText("이 묶음은 원본에서 지워졌습니다")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    mock.bundle = real;
  });

  it("처음 읽을 때 묶음이 없으면 탭 제목을 고정 문구로 바꾼다", async () => {
    const target = { kind: "bundle", repoKey: KEY, id: basic.id } as const;
    useTabs.getState().openPreview(target);
    mock.removeBundle(KEY, basic.id);
    await mount(basic.id);
    expect(useTabs.getState().tabs.find((t) => t.id === tabIdOf(target))?.title).toBe("지워진 묶음");
  });

  it("저장소 구독을 해제한 뒤 끝난 읽기는 캐시에 남지 않는다", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const real = mock.bundle.bind(mock);
    mock.bundle = async (k, id) => {
      const v = await real(k, id);
      await gate;
      return v;
    };
    render(<BundleTab repoKey={KEY} bundleId={basic.id} />);
    await useLibrary.getState().unsubscribe(KEY);
    release();
    await settle();
    expect(useLibrary.getState().bundles).toEqual({});
  });
});

describe("BundleTab 키보드", () => {
  const plates = () => screen.getAllByRole("listitem");
  const selectedId = () => {
    const sel = useUi.getState().selection;
    return sel?.kind === "aa" ? sel.id : null;
  };

  it("판은 하나만 탭으로 닿는다: 고른 것, 없으면 처음 그려진 것", async () => {
    await mount(basic.id);
    expect(plates().map((p) => p.tabIndex)).toEqual([0, -1, -1]);
    fireEvent.click(plates()[2]);
    expect(plates().map((p) => p.tabIndex)).toEqual([-1, -1, 0]);
  });

  it("위아래 화살표로 앞뒤 AA로 옮겨 고르고 초점을 준다. Home과 End는 처음과 끝", async () => {
    await mount(basic.id);
    const entries = (await mock.bundle(KEY, basic.id)).entries;
    act(() => plates()[0].focus());
    fireEvent.keyDown(plates()[0], { key: "ArrowDown" });
    await settle();
    expect(selectedId()).toBe(entries[1].id);
    expect(plates()[1]).toHaveFocus();
    expect(plates()[1]).toHaveAttribute("aria-current", "true");
    fireEvent.keyDown(plates()[1], { key: "End" });
    await settle();
    expect(selectedId()).toBe(entries[2].id);
    expect(plates()[2]).toHaveFocus();
    fireEvent.keyDown(plates()[2], { key: "ArrowDown" });
    await settle();
    expect(selectedId()).toBe(entries[2].id);
    fireEvent.keyDown(plates()[2], { key: "Home" });
    await settle();
    expect(selectedId()).toBe(entries[0].id);
    expect(plates()[0]).toHaveFocus();
    fireEvent.keyDown(plates()[0], { key: "ArrowUp" });
    await settle();
    expect(selectedId()).toBe(entries[0].id);
  });

  it("Enter와 Space는 초점이 있는 판을 고른다. 복사 단추 위의 Enter는 판을 고르지 않는다", async () => {
    await mount(basic.id);
    const entries = (await mock.bundle(KEY, basic.id)).entries;
    act(() => plates()[2].focus());
    fireEvent.keyDown(plates()[2], { key: "Enter" });
    expect(selectedId()).toBe(entries[2].id);
    act(() => plates()[1].focus());
    fireEvent.keyDown(plates()[1], { key: " " });
    expect(selectedId()).toBe(entries[1].id);
    const copy = within(plates()[0]).getByRole("button", { name: "본문 복사" });
    fireEvent.keyDown(copy, { key: "Enter" });
    expect(selectedId()).toBe(entries[1].id);
  });

  it("화살표는 구획을 건너뛴다", async () => {
    const seedEntries: EntryView[] = [
      { kind: "aa", id: "aaaaaaaaa1", title: "하나", tags: [], body: "1" },
      { kind: "section", id: "sssssssss1", title: "구획" },
      { kind: "aa", id: "aaaaaaaaa2", title: "둘", tags: [], body: "2" },
    ];
    const info = { id: "bbbbbbbbb1", title: "묶음", parentId: null, tags: [], source: null, aaCount: 2 };
    const m = createMock({
      repos: [{
        info: { key: "o/n", title: "서고", refreshedAt: null, lastError: null },
        folders: [],
        bundles: [{ info, entries: seedEntries }],
      }],
    });
    setApiForTests(m);
    await useLibrary.getState().load();
    render(<BundleTab repoKey="o/n" bundleId={info.id} />);
    await settle();
    act(() => plates()[0].focus());
    fireEvent.keyDown(plates()[0], { key: "ArrowDown" });
    await settle();
    expect(selectedId()).toBe("aaaaaaaaa2");
    expect(plates()[1]).toHaveFocus();
  });

  it("그려지지 않은 판으로 옮길 때는 먼저 그 자리로 스크롤한다", async () => {
    const scrollTo = vi.fn();
    Element.prototype.scrollTo = scrollTo as never;
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(1_000_000);
    await mount(big.id);
    const entries = (await mock.bundle(KEY, big.id)).entries;
    const last = [...entries].reverse().find((e) => e.kind === "aa")!;
    act(() => plates()[0].focus());
    scrollTo.mockClear();
    fireEvent.keyDown(plates()[0], { key: "End" });
    expect(selectedId()).toBe(last.id);
    expect(scrollTo).toHaveBeenCalled();
    expect(scrollTo.mock.calls[scrollTo.mock.calls.length - 1][0].top).toBeGreaterThan(10_000);
  });
});

describe("BundleTab 고치기", () => {
  const LOCAL = "@local/sample00001";
  const edits0 = useEdits.getState();
  let memo: BundleInfo;
  const bodies = async (key = LOCAL, id = memo.id) =>
    (await mock.bundle(key, id)).entries.map((e) => (e.kind === "aa" ? e.body : `§${e.title}`));
  const area = () => screen.getByRole("textbox", { name: "본문 입력" }) as HTMLTextAreaElement;
  const plates = () => screen.getAllByRole("listitem");

  function Harness({ repoKey = LOCAL, bundleId }: { repoKey?: string; bundleId: string }) {
    useShortcuts();
    return <BundleTab repoKey={repoKey} bundleId={bundleId} />;
  }
  async function open(repoKey = LOCAL, bundleId = memo.id) {
    useTabs.getState().openPreview({ kind: "bundle", repoKey, id: bundleId });
    const view = render(<Harness repoKey={repoKey} bundleId={bundleId} />);
    await settle();
    return view;
  }

  beforeEach(async () => {
    useEdits.setState(edits0, true);
    const practice = (await mock.children(LOCAL, null)).folders[0];
    memo = (await mock.children(LOCAL, practice.id)).bundles[0];
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
  });

  it("판을 두 번 누르면 textarea가 나타나고 그 탭이 고정된다", async () => {
    await open();
    expect(useTabs.getState().tabs[0].pinned).toBe(false);
    fireEvent.doubleClick(plates()[0]);
    await settle();
    const first = (await mock.bundle(LOCAL, memo.id)).entries[0];
    expect(area().value).toBe(first.kind === "aa" ? first.body : "");
    expect(document.activeElement).toBe(area());
    // 탭은 본문을 반영하는 편집이 보내질 때 고정된다
    fireEvent.change(area(), { target: { value: "바뀐 본문" } });
    fireEvent.blur(area());
    await settle();
    expect(useTabs.getState().tabs[0].pinned).toBe(true);
  });

  it("글을 고치고 바깥을 누르면 본문이 바뀌고 그 판에 노란 띠 표시가 있다", async () => {
    await open();
    const before = await bodies();
    fireEvent.doubleClick(plates()[1]);
    await settle();
    fireEvent.change(area(), { target: { value: "새 글" } });
    fireEvent.blur(area());
    await settle();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect((await bodies())[2]).toBe("새 글");
    expect(before[2]).not.toBe("새 글");
    const changed = plates().filter((p) => p.getAttribute("data-changed") === "true");
    expect(changed).toHaveLength(1);
    expect(changed[0].querySelector("pre")!.textContent).toBe("새 글");
  });

  it("글을 고치지 않고 바깥을 누르면 api.edit이 불리지 않는다", async () => {
    const spy = vi.spyOn(mock, "edit");
    await open();
    fireEvent.doubleClick(plates()[0]);
    await settle();
    fireEvent.blur(area());
    await settle();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });

  it("줄바꿈만 CRLF로 다른 글은 고친 것으로 치지 않는다", async () => {
    const spy = vi.spyOn(mock, "edit");
    await open();
    const first = (await mock.bundle(LOCAL, memo.id)).entries[0];
    const body = first.kind === "aa" ? first.body : "";
    fireEvent.doubleClick(plates()[0]);
    await settle();
    fireEvent.change(area(), { target: { value: body.replace(/\n/g, "\r\n") } });
    fireEvent.keyDown(area(), { key: "Enter", ctrlKey: true });
    await settle();
    expect(spy).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("Esc는 고친 글을 버린다", async () => {
    await open();
    const before = await bodies();
    fireEvent.doubleClick(plates()[0]);
    await settle();
    fireEvent.change(area(), { target: { value: "버릴 글" } });
    fireEvent.keyDown(area(), { key: "Escape" });
    await settle();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(await bodies()).toEqual(before);
  });

  it("aa.new는 고른 AA 바로 뒤에 빈 판을 만들고 textarea에 초점이 있다", async () => {
    await open();
    const entries = (await mock.bundle(LOCAL, memo.id)).entries;
    fireEvent.click(plates()[0]);
    await act(async () => { await runAction("aa.new"); });
    await settle();
    const after = (await mock.bundle(LOCAL, memo.id)).entries;
    expect(after).toHaveLength(entries.length + 1);
    expect(after[1].id).not.toBe(entries[1].id);
    expect(after[1]).toMatchObject({ kind: "aa", body: "" });
    expect(area().value).toBe("");
    expect(document.activeElement).toBe(area());
    expect(plates()[1]).toContainElement(area());
  });

  it("section.new는 구획 줄을 입력란으로 연다", async () => {
    await open();
    fireEvent.click(plates()[0]);
    await act(async () => { await runAction("section.new"); });
    await settle();
    const input = screen.getByRole("textbox", { name: "구획 이름" }) as HTMLInputElement;
    expect(input.value).toBe("새 구획");
    fireEvent.change(input, { target: { value: "새 이름" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await settle();
    expect(screen.getByRole("separator", { name: "새 이름" })).toBeInTheDocument();
  });

  it("구획 줄을 두 번 누르면 이름 고치기가 열린다", async () => {
    await open();
    fireEvent.doubleClick(screen.getByRole("separator", { name: "구획" }));
    expect(screen.getByRole("textbox", { name: "구획 이름" })).toBeInTheDocument();
  });

  it("고른 AA에서 Delete는 그 판을 지우고 다음 판을 고르며 초점을 준다", async () => {
    await open();
    fireEvent.click(plates()[0]);
    plates()[0].focus();
    fireEvent.keyDown(plates()[0], { key: "Delete" });
    await settle();
    expect(plates()).toHaveLength(2);
    const entries = (await mock.bundle(LOCAL, memo.id)).entries.filter((e) => e.kind === "aa");
    expect(useUi.getState().selection).toMatchObject({ kind: "aa", id: entries[0].id });
    expect(plates()[0]).toHaveAttribute("aria-current", "true");
    expect(document.activeElement).toBe(plates()[0]);
  });

  it("마지막 판을 지우면 앞의 판이 current다", async () => {
    await open();
    fireEvent.click(plates()[2]);
    plates()[2].focus();
    fireEvent.keyDown(plates()[2], { key: "Delete" });
    await settle();
    expect(plates()).toHaveLength(2);
    expect(plates()[1]).toHaveAttribute("aria-current", "true");
    expect(document.activeElement).toBe(plates()[1]);
  });

  it("마지막 하나까지 지우면 AA는 고르지 않고 그 묶음을 고른다", async () => {
    await open();
    for (let i = 0; i < 3; i++) {
      fireEvent.click(plates()[0]);
      await act(async () => { await runAction("item.delete"); });
      await settle();
    }
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    expect(useUi.getState().selection).toMatchObject({ kind: "bundle" });
  });

  it("textarea에 초점이 있을 때 Delete와 ArrowDown은 판을 지우거나 옮기지 않는다", async () => {
    await open();
    fireEvent.click(plates()[0]);
    fireEvent.doubleClick(plates()[0]);
    await settle();
    const before = await bodies();
    const sel = useUi.getState().selection;
    fireEvent.keyDown(area(), { key: "Delete" });
    fireEvent.keyDown(area(), { key: "ArrowDown" });
    await settle();
    expect(await bodies()).toEqual(before);
    expect(useUi.getState().selection).toEqual(sel);
    expect(screen.getByRole("textbox", { name: "본문 입력" })).toBeInTheDocument();
  });

  it("Enter: 로컬 저장소에서는 textarea가 열린다", async () => {
    await open();
    fireEvent.click(plates()[0]);
    plates()[0].focus();
    fireEvent.keyDown(plates()[0], { key: "Enter" });
    await settle();
    expect(area()).toBeInTheDocument();
  });

  it("Space는 고르기다", async () => {
    await open();
    plates()[1].focus();
    fireEvent.keyDown(plates()[1], { key: " " });
    expect(useUi.getState().selection).toMatchObject({ kind: "aa" });
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("구독 저장소: Enter와 두 번 누르기로 textarea가 열리지 않고 AA 추가 단추도 없다", async () => {
    cleanup();
    await open(KEY, basic.id);
    plates()[0].focus();
    fireEvent.keyDown(plates()[0], { key: "Enter" });
    fireEvent.doubleClick(plates()[0]);
    await settle();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(useUi.getState().selection).toMatchObject({ kind: "aa" });
    expect(screen.queryByRole("button", { name: "AA 추가" })).toBeNull();
  });

  it("로컬 저장소에는 묶음 끝의 AA 추가 단추가 있고 누르면 맨 끝에 더한다", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "AA 추가" }));
    await settle();
    const entries = (await mock.bundle(LOCAL, memo.id)).entries;
    expect(entries[entries.length - 1]).toMatchObject({ kind: "aa", body: "" });
    expect(area()).toBeInTheDocument();
  });

  it("고치는 중에 그 AA를 실행 취소로 없앤 뒤 Ctrl+Enter하면 입력란이 남고 알림이 뜬다", async () => {
    await open();
    await act(async () => { await runAction("aa.new"); });
    await settle();
    fireEvent.change(area(), { target: { value: "쓰던 글" } });
    // 만든 AA를 실행 취소로 없앤다
    await act(async () => { await useEdits.getState().undo(LOCAL); });
    await settle();
    expect(area().value).toBe("쓰던 글");
    fireEvent.keyDown(area(), { key: "Enter", ctrlKey: true });
    await settle();
    expect(area().value).toBe("쓰던 글");
    expect(useUi.getState().flash).toBe("그 항목이 없어졌습니다");
  });

  it("먼저 고치던 판의 뒤늦은 반영이 그 사이 연 다른 판의 입력란을 닫지 않는다", async () => {
    await open();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const real = mock.edit.bind(mock);
    mock.edit = async (k, op) => {
      await gate;
      return real(k, op);
    };
    fireEvent.doubleClick(plates()[0]);
    await settle();
    fireEvent.change(area(), { target: { value: "A 새 글" } });
    fireEvent.blur(area());
    fireEvent.doubleClick(plates()[1]);
    await settle();
    expect(area()).toBeInTheDocument();
    await act(async () => { release(); await new Promise((r) => setTimeout(r, 0)); });
    await settle();
    expect(screen.getByRole("textbox", { name: "본문 입력" })).toBeInTheDocument();
    expect((await bodies())[0]).toBe("A 새 글");
  });

  it("고친 글이 있는 채로 탭이 닫히면 그 글을 반영한다", async () => {
    const { unmount } = await open();
    fireEvent.doubleClick(plates()[0]);
    await settle();
    fireEvent.change(area(), { target: { value: "닫기 전의 글" } });
    useTabs.getState().close(tabIdOf({ kind: "bundle", repoKey: LOCAL, id: memo.id }));
    unmount();
    await settle();
    expect((await bodies())[0]).toBe("닫기 전의 글");
  });

  it("고치지 않았거나 Esc로 버린 채 닫히면 편집을 보내지 않는다", async () => {
    const spy = vi.spyOn(mock, "edit");
    const { unmount } = await open();
    fireEvent.doubleClick(plates()[0]);
    await settle();
    fireEvent.change(area(), { target: { value: "버릴 글" } });
    fireEvent.keyDown(area(), { key: "Escape" });
    unmount();
    await settle();
    expect(spy).not.toHaveBeenCalled();
  });
});


describe("BundleTab 복사, 잘라내기, 옮기기", () => {
  const LOCAL = "@local/sample00001";
  let memo: BundleInfo;
  const plates = () => screen.getAllByRole("listitem");
  const ids = async () => (await mock.bundle(LOCAL, memo.id)).entries.map((e) => e.id);

  function Harness() {
    useShortcuts();
    return <BundleTab repoKey={LOCAL} bundleId={memo.id} />;
  }
  async function open() {
    const view = render(<Harness />);
    await settle();
    return view;
  }

  beforeEach(async () => {
    useClipboard.getState().clear();
    const practice = (await mock.children(LOCAL, null)).folders[0];
    memo = (await mock.children(LOCAL, practice.id)).bundles[0];
  });
  afterEach(() => useClipboard.getState().clear());

  it("잘라낸 AA의 판에 data-cut이 있고, Esc를 누르면 없어진다", async () => {
    await open();
    const [a1] = await ids();
    act(() => useClipboard.getState().cut({ repoKey: LOCAL, kind: "entries", bundleId: memo.id, ids: [a1] }));
    expect(plates()[0]).toHaveAttribute("data-cut", "true");
    expect(plates()[1]).not.toHaveAttribute("data-cut");
    fireEvent.keyDown(plates()[0], { key: "Escape" });
    expect(plates()[0]).not.toHaveAttribute("data-cut");
    expect(useClipboard.getState().clip).toBeNull();
  });

  it("Esc는 복사해 둔 것을 비우지 않는다", async () => {
    await open();
    const [a1] = await ids();
    await runAction("item.copy", contextFor({ repoKey: LOCAL, kind: "aa", id: a1, bundleId: memo.id }));
    const clip = useClipboard.getState().clip;
    expect(clip).not.toBeNull();
    fireEvent.keyDown(plates()[0], { key: "Escape" });
    expect(useClipboard.getState().clip).toBe(clip);
  });

  it("다른 묶음에서 잘라낸 것은 이 묶음의 판을 흐리게 하지 않는다", async () => {
    await open();
    const [a1] = await ids();
    act(() => useClipboard.getState().cut({ repoKey: LOCAL, kind: "entries", bundleId: "다른 묶음", ids: [a1] }));
    expect(plates().some((p) => p.hasAttribute("data-cut"))).toBe(false);
  });

  it("판에서 Mod+C를 누르면 그 판을 골라 복사한다", async () => {
    await open();
    const [a1, , a2] = await ids();
    fireEvent.keyDown(plates()[1], { key: "c", ctrlKey: true });
    expect(useUi.getState().selection).toEqual({ repoKey: LOCAL, kind: "aa", id: a2, bundleId: memo.id });
    expect(useClipboard.getState().clip).toEqual({ carry: { repoKey: LOCAL, kind: "entries", bundleId: memo.id, ids: [a2] }, cut: false });
    expect(a1).not.toBe(a2);
  });

  it("판에서 Alt+ArrowDown을 누르면 AA가 한 칸 내려가고 계속 고른 것이며, 화살표 이동은 따로 일어나지 않는다", async () => {
    await open();
    const [a1, sec] = await ids();
    fireEvent.click(plates()[0]);
    plates()[0].focus();
    fireEvent.keyDown(plates()[0], { key: "ArrowDown", altKey: true });
    await vi.waitFor(async () => expect((await ids()).slice(0, 2)).toEqual([sec, a1]));
    await settle();
    expect(useUi.getState().selection).toEqual({ repoKey: LOCAL, kind: "aa", id: a1, bundleId: memo.id });
  });
});

describe("BundleTab 담기 단추", () => {
  const LOCAL = "@local/sample00001";
  const plates = () => screen.getAllByRole("listitem");

  it("구독 저장소의 판에는 '담기' 단추가 있고 누르면 담기 대화상자가 열린다", async () => {
    await mount(basic.id);
    const buttons = within(plates()[0]).getAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual(["본문 복사", "담기"]);
    fireEvent.click(within(plates()[0]).getByRole("button", { name: "담기" }));
    await settle();
    const first = (await mock.bundle(KEY, basic.id)).entries[0];
    expect(useUi.getState().dialog).toMatchObject({
      kind: "place", mode: "copy", carry: { repoKey: KEY, kind: "entries", bundleId: basic.id, ids: [first.id] },
    });
  });

  it("로컬 저장소의 판에는 '담기' 단추가 없다", async () => {
    const practice = (await mock.children(LOCAL, null)).folders[0];
    const memo = (await mock.children(LOCAL, practice.id)).bundles[0];
    render(<BundleTab repoKey={LOCAL} bundleId={memo.id} />);
    await settle();
    expect(within(plates()[0]).queryByRole("button", { name: "담기" })).toBeNull();
  });
});

describe("BundleTab 스크롤 위치 기억", () => {
  const list = (name: string) => screen.getByRole("list", { name });
  async function two() {
    useTabs.getState().pin({ kind: "bundle", repoKey: KEY, id: big.id });
    useTabs.getState().pin({ kind: "bundle", repoKey: KEY, id: basic.id });
    render(<Bench />);
    await settle();
    const idA = tabIdOf({ kind: "bundle", repoKey: KEY, id: big.id });
    const idB = tabIdOf({ kind: "bundle", repoKey: KEY, id: basic.id });
    act(() => useTabs.getState().activate(idA));
    await settle();
    return { idA, idB };
  }

  it("탭 A에서 스크롤한 뒤 탭 B로 갔다 돌아오면 scrollTop이 그대로다", async () => {
    const { idA, idB } = await two();
    const a = list("大量");
    a.scrollTop = 5000;
    fireEvent.scroll(a);
    act(() => useTabs.getState().activate(idB));
    await settle();
    expect(useTabs.getState().tabs.find((x) => x.id === idA)?.scrollTop).toBe(5000);
    expect(list("基本").scrollTop).toBe(0);
    act(() => useTabs.getState().activate(idA));
    await settle();
    expect(list("大量").scrollTop).toBe(5000);
  });

  it("고른 AA가 있는 탭으로 돌아와도 고른 판이 아니라 기억한 자리로 간다. 그 뒤 다른 AA를 고르면 그리로 간다", async () => {
    // scrollTo가 실제로 scrollTop을 바꾸게 해서, 고른 판으로 가는 스크롤이 일어나면 드러나게 한다
    Element.prototype.scrollTo = function (this: Element, o: ScrollToOptions) {
      if (o.top !== undefined) this.scrollTop = o.top;
    } as never;
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(1_000_000);
    const { idA, idB } = await two();
    const entries = (await mock.bundle(KEY, big.id)).entries;
    act(() => useUi.getState().select({ repoKey: KEY, kind: "aa", id: entries[2].id, bundleId: big.id }));
    await settle();
    const a = list("大量");
    a.scrollTop = 30000;
    fireEvent.scroll(a);
    act(() => useTabs.getState().activate(idB));
    await settle();
    act(() => useTabs.getState().activate(idA));
    await settle();
    expect(list("大量").scrollTop).toBe(30000);
    act(() => useUi.getState().select({ repoKey: KEY, kind: "aa", id: entries[900].id, bundleId: big.id }));
    await settle();
    expect(list("大量").scrollTop).toBeGreaterThan(30000);
  });

  it("focusAa가 있으면 기억한 자리가 아니라 그 판으로 간다", async () => {
    const scrollTo = vi.fn();
    Element.prototype.scrollTo = scrollTo as never;
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(1_000_000);
    const { idA, idB } = await two();
    const a = list("大量");
    a.scrollTop = 5000;
    fireEvent.scroll(a);
    act(() => useTabs.getState().activate(idB));
    await settle();
    const target = (await mock.bundle(KEY, big.id)).entries[600];
    scrollTo.mockClear();
    act(() => {
      useUi.getState().select({ repoKey: KEY, kind: "aa", id: target.id, bundleId: big.id });
      useUi.getState().requestAaFocus({ repoKey: KEY, id: target.id });
      useTabs.getState().activate(idA);
    });
    await settle();
    expect(list("大量").scrollTop).not.toBe(5000);
    expect(scrollTo).toHaveBeenCalled();
    const top = scrollTo.mock.calls[scrollTo.mock.calls.length - 1][0].top as number;
    expect(top).toBeGreaterThan(5000);
  });
});
