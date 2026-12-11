import { fireEvent, render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMock, setApiForTests, type MockApi } from "../api";
import { setMacForTests } from "./platform";
import { useClipboard } from "../state/clipboard";
import { useEdits } from "../state/edits";
import { useLibrary } from "../state/library";
import { useTabs } from "../state/tabs";
import { useUi } from "../state/ui";
import { publishedRepo } from "../publish/fixture";
import { accountWorld } from "../test/worlds";
import { DEFAULT_ACCOUNT } from "../api/mockDrawers";
import { DEDUP_MS, useShortcuts } from "./useShortcuts";

const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const tabs0 = useTabs.getState();
const KEY = "someone/샘플";
let mock: MockApi;

function Host() {
  useShortcuts();
  return <input aria-label="입력" />;
}

beforeEach(async () => {
  setMacForTests(false);
  mock = createMock(accountWorld());
  setApiForTests(mock);
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  useTabs.setState(tabs0, true);
  await useLibrary.getState().load();
});

describe("단축키", () => {
  it("Mod+Shift+C는 고른 AA의 본문을 복사한다", async () => {
    useUi.getState().select({ repoKey: KEY, kind: "aa", id: "a1", bundleId: "b1" });
    useLibrary.setState({
      bundles: { [`${KEY}:b1`]: { info: { id: "b1", title: "t", parentId: null, tags: [], source: null, aaCount: 1 }, folders: [], entries: [{ kind: "aa", id: "a1", title: null, tags: [], body: "본문" }] } },
    });
    render(<Host />);
    const e = new KeyboardEvent("keydown", { key: "C", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true });
    window.dispatchEvent(e);
    await vi.waitFor(() => expect(mock.lastCopied).toBe("본문"));
    expect(e.defaultPrevented).toBe(true);
  });

  it("입력란에 초점이 있으면 Mod+Shift+C는 건드리지 않고 Mod+F는 처리한다", () => {
    const { getByLabelText } = render(<Host />);
    const input = getByLabelText("입력");
    input.focus();
    const copy = fireEvent.keyDown(input, { key: "C", ctrlKey: true, shiftKey: true });
    expect(copy).toBe(true); // 막지 않았다
    useUi.setState({ navMode: "tree" });
    const find = fireEvent.keyDown(input, { key: "f", ctrlKey: true });
    expect(find).toBe(false);
    expect(useUi.getState().navMode).toBe("search");
  });

  it("Mod+W는 활성 탭을 닫는다", () => {
    useTabs.getState().pin({ kind: "bundle", repoKey: KEY, id: "b" });
    render(<Host />);
    fireEvent.keyDown(window, { key: "w", ctrlKey: true });
    expect(useTabs.getState().tabs).toHaveLength(0);
  });

  it("F5는 모두 새로고침하고 Mod+R은 웹뷰의 새로고침을 막는다", async () => {
    render(<Host />);
    expect(fireEvent.keyDown(window, { key: "F5" })).toBe(false);
    await vi.waitFor(() => expect(useLibrary.getState().lastRefreshAllAt).not.toBeNull());
    expect(fireEvent.keyDown(window, { key: "r", ctrlKey: true })).toBe(false);
  });

  it("복사와 붙여넣기와 전체 선택은 막지 않는다", () => {
    render(<Host />);
    for (const key of ["c", "v", "a"]) expect(fireEvent.keyDown(window, { key, ctrlKey: true })).toBe(true);
  });

  it("대화상자가 열려 있으면 다른 단축키는 무시한다", () => {
    useTabs.getState().pin({ kind: "bundle", repoKey: KEY, id: "b" });
    useUi.setState({ dialog: { kind: "addRepo" } });
    render(<Host />);
    fireEvent.keyDown(window, { key: "w", ctrlKey: true });
    expect(useTabs.getState().tabs).toHaveLength(1);
  });

  it("macOS에서는 Cmd를 쓴다", () => {
    setMacForTests(true);
    useTabs.getState().pin({ kind: "bundle", repoKey: KEY, id: "b" });
    render(<Host />);
    fireEvent.keyDown(window, { key: "w", ctrlKey: true });
    expect(useTabs.getState().tabs).toHaveLength(1);
    fireEvent.keyDown(window, { key: "w", metaKey: true });
    expect(useTabs.getState().tabs).toHaveLength(0);
  });

  it("입력란 밖의 우클릭은 기본 메뉴를 막고, 입력란 안은 둔다", () => {
    const { getByLabelText } = render(<Host />);
    expect(fireEvent.contextMenu(document.body)).toBe(false);
    expect(fireEvent.contextMenu(getByLabelText("입력"))).toBe(true);
  });

  it("지워질 때 듣기를 멈춘다", () => {
    useTabs.getState().pin({ kind: "bundle", repoKey: KEY, id: "b" });
    const { unmount } = render(<Host />);
    unmount();
    fireEvent.keyDown(window, { key: "w", ctrlKey: true });
    expect(useTabs.getState().tabs).toHaveLength(1);
  });

  it("키를 누르고 있어도 한 번만 돈다(반복은 무시)", () => {
    useTabs.getState().pin({ kind: "bundle", repoKey: KEY, id: "b" });
    useTabs.getState().pin({ kind: "bundle", repoKey: KEY, id: "b2" });
    render(<Host />);
    fireEvent.keyDown(window, { key: "w", ctrlKey: true });
    expect(useTabs.getState().tabs).toHaveLength(1);
    fireEvent.keyDown(window, { key: "w", ctrlKey: true, repeat: true });
    expect(useTabs.getState().tabs).toHaveLength(1);
  });

  it("반복되는 F5도 웹뷰의 새로고침은 계속 막는다", () => {
    render(<Host />);
    expect(fireEvent.keyDown(window, { key: "F5", repeat: true })).toBe(false);
  });

  it("글자 조합 중에는 처리하지 않는다", () => {
    useTabs.getState().pin({ kind: "bundle", repoKey: KEY, id: "b" });
    render(<Host />);
    fireEvent.keyDown(window, { key: "w", ctrlKey: true, isComposing: true });
    fireEvent.keyDown(window, { key: "w", ctrlKey: true, keyCode: 229 });
    expect(useTabs.getState().tabs).toHaveLength(1);
  });
});


describe("편집 단축키", () => {
  const LOCAL = "@local/sample00001";

  it("F2는 고른 줄의 이름 고치기를 연다. 입력란에서는 건드리지 않는다", async () => {
    useUi.getState().select({ repoKey: LOCAL, kind: "repo", id: LOCAL });
    const { getByLabelText } = render(<Host />);
    const input = getByLabelText("입력");
    input.focus();
    expect(fireEvent.keyDown(input, { key: "F2" })).toBe(true);
    expect(useUi.getState().renaming).toBeNull();
    fireEvent.keyDown(window, { key: "F2" });
    await vi.waitFor(() => expect(useUi.getState().renaming).toMatchObject({ kind: "repo", id: LOCAL }));
  });

  const selectAa = () => useUi.getState().select({ repoKey: LOCAL, kind: "aa", id: "a1", bundleId: "b1" });
  const call = { op: "delete_entries", bundle: "b1", ids: ["a1"] };

  it("Delete는 고른 AA를 지우고 Backspace는 그러지 않는다", async () => {
    const edit = vi.spyOn(useEdits.getState(), "apply");
    selectAa();
    render(<Host />);
    fireEvent.keyDown(window, { key: "Backspace" });
    await new Promise((r) => setTimeout(r, 0));
    expect(edit).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "Delete" });
    await vi.waitFor(() => expect(edit).toHaveBeenCalledWith(LOCAL, call));
    edit.mockRestore();
  });

  it("macOS에서는 Backspace도 지운다", async () => {
    const edit = vi.spyOn(useEdits.getState(), "apply");
    setMacForTests(true);
    selectAa();
    render(<Host />);
    fireEvent.keyDown(window, { key: "Backspace" });
    await vi.waitFor(() => expect(edit).toHaveBeenCalledWith(LOCAL, call));
    edit.mockRestore();
  });

  it("textarea에 초점이 있을 때 Mod+Z는 edit.undo를 부르지 않는다", () => {
    const undo = vi.spyOn(useEdits.getState(), "undo");
    useUi.getState().select({ repoKey: LOCAL, kind: "repo", id: LOCAL });
    render(<><Host /><textarea aria-label="본문" /></>);
    const area = document.querySelector("textarea")!;
    area.focus();
    expect(fireEvent.keyDown(area, { key: "z", ctrlKey: true })).toBe(true);
    expect(undo).not.toHaveBeenCalled();
    undo.mockRestore();
  });

  it("Delete는 탐색 트리와 판 안에서만 지우고, 오른쪽 패널의 단추에서는 지우지 않는다", async () => {
    const edit = vi.spyOn(useEdits.getState(), "apply");
    selectAa();
    render(
      <>
        <Host />
        <div role="tree"><div role="treeitem" tabIndex={0}>줄</div></div>
        <div data-aa-id="a1"><div role="listitem" tabIndex={0}>판</div></div>
        <aside><button type="button">패널 단추</button></aside>
      </>,
    );
    const button = document.querySelector("aside button") as HTMLElement;
    button.focus();
    expect(fireEvent.keyDown(button, { key: "Delete" })).toBe(true);
    await new Promise((r) => setTimeout(r, 0));
    expect(edit).not.toHaveBeenCalled();
    (document.querySelector('[role="treeitem"]') as HTMLElement).focus();
    fireEvent.keyDown(document.activeElement!, { key: "Delete" });
    await vi.waitFor(() => expect(edit).toHaveBeenCalledTimes(1));
    (document.querySelector('[role="listitem"]') as HTMLElement).focus();
    fireEvent.keyDown(document.activeElement!, { key: "Delete" });
    await vi.waitFor(() => expect(edit).toHaveBeenCalledTimes(2));
    edit.mockRestore();
  });
});


describe("복사, 잘라내기, 붙여넣기, 옮기기 단축키", () => {
  const LOCAL = "@local/sample00001";
  const clip0 = useClipboard.getState();
  const bundleSel = { repoKey: KEY, kind: "bundle" as const, id: "b1" };
  const carried = { carry: { repoKey: KEY, kind: "bundle", id: "b1" }, cut: false };

  function Scoped() {
    useShortcuts();
    return (
      <>
        <div role="tree" tabIndex={0} aria-label="트리"><div role="treeitem" tabIndex={0}>줄</div></div>
        <div data-aa-id="a2"><div role="listitem" tabIndex={0}>판</div></div>
        <textarea aria-label="본문" />
        <input aria-label="입력" />
        <aside><button type="button">패널 단추</button></aside>
      </>
    );
  }
  const focused = (selector: string): HTMLElement => {
    const el = document.querySelector<HTMLElement>(selector)!;
    el.focus();
    return el;
  };
  const clipEvent = (type: "copy" | "cut" | "paste", target: EventTarget = document) => {
    const e = new Event(type, { bubbles: true, cancelable: true });
    target.dispatchEvent(e);
    return e;
  };

  beforeEach(() => {
    useClipboard.setState(clip0, true);
    useUi.getState().select(bundleSel);
  });

  it("트리의 줄에 초점이 있으면 Mod+C가 item.copy를 돌리고, textarea에서는 돌리지 않는다", () => {
    render(<Scoped />);
    const row = focused('[role="treeitem"]');
    expect(fireEvent.keyDown(row, { key: "c", ctrlKey: true })).toBe(false);
    expect(useClipboard.getState().clip).toEqual(carried);
    useClipboard.getState().clear();
    const area = focused("textarea");
    expect(fireEvent.keyDown(area, { key: "c", ctrlKey: true })).toBe(true);
    expect(useClipboard.getState().clip).toBeNull();
  });

  it("오른쪽 패널의 단추에서는 Mod+C를 처리하지 않는다", () => {
    render(<Scoped />);
    const button = focused("aside button");
    expect(fireEvent.keyDown(button, { key: "c", ctrlKey: true })).toBe(true);
    expect(useClipboard.getState().clip).toBeNull();
  });

  it("글자를 고른 상태의 Mod+C와 Mod+X는 처리하지 않고 막지도 않는다", () => {
    const sel = vi.spyOn(window, "getSelection").mockReturnValue({ isCollapsed: false } as Selection);
    render(<Scoped />);
    const row = focused('[role="treeitem"]');
    expect(fireEvent.keyDown(row, { key: "c", ctrlKey: true })).toBe(true);
    expect(fireEvent.keyDown(row, { key: "x", ctrlKey: true })).toBe(true);
    expect(clipEvent("copy", row).defaultPrevented).toBe(false);
    expect(useClipboard.getState().clip).toBeNull();
    sel.mockRestore();
  });

  it("document의 copy 이벤트는 item.copy를 한 번 돌리고 막는다", () => {
    render(<Scoped />);
    focused('[role="treeitem"]');
    expect(clipEvent("copy").defaultPrevented).toBe(true);
    expect(useClipboard.getState().clip).toEqual(carried);
  });

  it("cut 이벤트는 item.cut을 돌린다(로컬 저장소의 묶음)", () => {
    useUi.getState().select({ repoKey: LOCAL, kind: "bundle", id: "b1" });
    render(<Scoped />);
    focused('[role="treeitem"]');
    expect(clipEvent("cut").defaultPrevented).toBe(true);
    expect(useClipboard.getState().clip).toEqual({ carry: { repoKey: LOCAL, kind: "bundle", id: "b1" }, cut: true });
  });

  it("keydown과 copy 이벤트가 연달아 와도 담아 두는 것은 한 번이다. 시간이 지나면 다시 돈다", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      render(<Scoped />);
      const row = focused('[role="treeitem"]');
      const seen: unknown[] = [];
      const stop = useClipboard.subscribe((s) => seen.push(s.clip));
      fireEvent.keyDown(row, { key: "c", ctrlKey: true });
      expect(clipEvent("copy", row).defaultPrevented).toBe(true);
      expect(seen).toHaveLength(1);
      // 이벤트가 먼저 오고 keydown이 뒤따르는 순서도 마찬가지다
      vi.setSystemTime(Date.now() + DEDUP_MS + 1);
      clipEvent("copy", row);
      fireEvent.keyDown(row, { key: "c", ctrlKey: true });
      expect(seen).toHaveLength(2);
      // 같은 길로 연달아 오는 것은 걸러지지 않는다
      vi.setSystemTime(Date.now() + DEDUP_MS + 1);
      fireEvent.keyDown(row, { key: "c", ctrlKey: true });
      fireEvent.keyDown(row, { key: "c", ctrlKey: true });
      expect(seen).toHaveLength(4);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("입력란에 초점이 있으면 paste 이벤트는 item.paste를 돌리지 않고 막지도 않는다. 트리에서는 돈다", async () => {
    const copy = vi.spyOn(mock, "copy");
    useUi.getState().select({ repoKey: LOCAL, kind: "repo", id: LOCAL });
    useClipboard.getState().copy({ repoKey: KEY, kind: "bundle", id: (await mock.children(KEY, null)).bundles[0]?.id ?? "x" });
    render(<Scoped />);
    focused("input");
    expect(clipEvent("paste").defaultPrevented).toBe(false);
    await new Promise((r) => setTimeout(r, 0));
    expect(copy).not.toHaveBeenCalled();
    focused('[role="treeitem"]');
    expect(clipEvent("paste").defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(copy).toHaveBeenCalledTimes(1));
    copy.mockRestore();
  });

  it("Alt+ArrowDown은 판에 초점이 있을 때 entry.moveDown을 돌린다", async () => {
    const folder = (await mock.children(LOCAL, null)).folders[0];
    const bundle = (await mock.children(LOCAL, folder.id)).bundles[0];
    const view = await mock.bundle(LOCAL, bundle.id);
    useLibrary.getState().setBundle(LOCAL, view);
    const [a1, sec] = view.entries.map((e) => e.id);
    useUi.getState().select({ repoKey: LOCAL, kind: "aa", id: a1, bundleId: bundle.id });
    render(<Scoped />);
    const plate = focused('[role="listitem"]');
    expect(fireEvent.keyDown(plate, { key: "ArrowDown", altKey: true })).toBe(false);
    await vi.waitFor(async () => expect((await mock.bundle(LOCAL, bundle.id)).entries.map((e) => e.id).slice(0, 2)).toEqual([sec, a1]));
    // 패널의 단추에서는 돌지 않는다
    const edit = vi.spyOn(useEdits.getState(), "apply");
    fireEvent.keyDown(focused("aside button"), { key: "ArrowDown", altKey: true });
    await new Promise((r) => setTimeout(r, 0));
    expect(edit).not.toHaveBeenCalled();
    edit.mockRestore();
  });
});

describe("저장 지점과 게시가 나눠 쓰는 Mod+Shift+P", () => {
  const press = () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "P", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }));

  it("이 컴퓨터의 저장소에서는 저장 지점 창, 게시한 저장소에서는 게시 창을 연다", async () => {
    const local = "@local/sample00001";
    // 로그인하면 내 저장소(tuna/특수효과)가 보인다
    mock.signIn(DEFAULT_ACCOUNT);
    const mine = "tuna/특수효과";
    await mock.edit(mine, { op: "set_repo_title", title: "바뀐 제목" });
    await mock.edit(local, { op: "set_repo_title", title: "바뀜" });
    await useLibrary.getState().load();
    render(<Host />);
    useUi.getState().select({ repoKey: local, kind: "repo", id: local });
    press();
    expect(useUi.getState().dialog).toEqual({ kind: "savePoint", repoKey: local });
    useUi.getState().closeDialog();
    useUi.getState().select({ repoKey: mine, kind: "repo", id: mine });
    press();
    expect(useUi.getState().dialog).toEqual({ kind: "publish", repoKey: mine });
  });

  it("게시할 것이 없는 내 브랜치에서는 제안 보내기 창 종류를 연다", async () => {
    const key = "club/공용-1관";
    mock.signIn(DEFAULT_ACCOUNT);
    await mock.switchBranch(key, "오타-정리");
    await useLibrary.getState().load();
    render(<Host />);
    useUi.getState().select({ repoKey: key, kind: "repo", id: key });
    press();
    expect(useUi.getState().dialog).toEqual({ kind: "sendProposal", repoKey: key });
  });

  it("바뀐 것이 없는 게시한 저장소에서는 아무 창도 열지 않는다", async () => {
    const mine = await publishedRepo(mock);
    render(<Host />);
    useUi.getState().select({ repoKey: mine, kind: "repo", id: mine });
    press();
    expect(useUi.getState().dialog).toBeNull();
  });
});
