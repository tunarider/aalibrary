import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMock, setApiForTests, type BundleInfo, type FolderInfo, type MockApi } from "../api";
import { accountWorld } from "../test/worlds";
import { Tree } from "../nav/Tree";
import { useTreeData } from "../nav/useTreeData";
import { useClipboard } from "../state/clipboard";
import { useDrag } from "../state/drag";
import { useEdits } from "../state/edits";
import { useLibrary } from "../state/library";
import { useTabs } from "../state/tabs";
import { useUi } from "../state/ui";
import { DragGhost } from "../transfer/DragGhost";
import { BundleTab } from "./BundleTab";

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
let practice: FolderInfo;
/** 내 AA의 연습 폴더: 메모(첫 AA, 구획, 둘째 AA, 제목 없음), 둘째 묶음(끝 AA), 셋(a, b, c) */
let memo: BundleInfo;
let second: BundleInfo;
let three: BundleInfo;

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

async function mount(repoKey: string, bundleId: string) {
  render(
    <>
      <Tree onOpen={() => undefined} />
      <BundleTab repoKey={repoKey} bundleId={bundleId} />
      <DragGhost />
    </>,
  );
  await settle();
}
async function show(repoKey: string, folders: FolderInfo[], bundleId?: string) {
  await act(async () => useTreeData.getState().reveal(repoKey, folders, bundleId));
  await settle();
}

/** 제목이 title인 판 */
const plate = (title: string) => screen.getAllByRole("listitem").find((p) => within(p).queryByText(title) !== null)!;
/** 판의 이름표(끄는 손잡이) */
const label = (title: string) => plate(title).querySelector("header")!;
/** 판이나 구획이 든 줄(놓는 곳 표시가 붙는 곳) */
const rowOf = (el: HTMLElement) => el.closest<HTMLElement>("[data-drop-row]")!;
const treeRow = (name: string) => screen.getByRole("treeitem", { name: new RegExp(`^${name}`) });

function press(from: Element) {
  fireEvent.pointerDown(from, { button: 0, clientX: 50, clientY: 50 });
  fireEvent.pointerMove(window, { clientX: 50, clientY: 60, buttons: 1 });
}
function dragOver(from: Element, to: Element) {
  press(from);
  fireEvent.pointerEnter(to);
  fireEvent.pointerMove(to, { clientX: 50, clientY: 70, buttons: 1 });
}
async function release(repoKey = LOCAL) {
  fireEvent.pointerUp(window, { clientX: 50, clientY: 70 });
  await settle();
  await act(async () => { await useEdits.getState().idle(repoKey); });
  await settle();
}

const entries = async (bundleId: string, key = LOCAL) => (await mock.bundle(key, bundleId)).entries;
const ids = async (bundleId: string, key = LOCAL) => (await entries(bundleId, key)).map((e) => e.id);
const idOf = async (bundleId: string, title: string, key = LOCAL) => (await entries(bundleId, key)).find((e) => e.title === title)!.id;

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
  await mock.edit(LOCAL, { op: "create_bundle", parent: practice.id, title: "둘째 묶음" });
  await mock.edit(LOCAL, { op: "create_bundle", parent: practice.id, title: "셋" });
  const kids = await mock.children(LOCAL, practice.id);
  memo = kids.bundles.find((b) => b.title === "메모")!;
  second = kids.bundles.find((b) => b.title === "둘째 묶음")!;
  three = kids.bundles.find((b) => b.title === "셋")!;
  await mock.edit(LOCAL, { op: "add_aa", bundle: second.id, after: null, title: "끝 AA", body: "x" });
  let after: string | null = null;
  for (const t of ["a", "b", "c"]) {
    const out = await mock.edit(LOCAL, { op: "add_aa", bundle: three.id, after, title: t, body: `${t}본문` });
    after = out.created;
  }
  await useLibrary.getState().load();
});
afterEach(async () => {
  useDrag.getState().cancel();
  // 끌기 뒤의 click 삼키기는 한 차례 동안 남는다
  await new Promise((r) => setTimeout(r, 0));
});

describe("묶음 화면의 끌어 놓기", () => {
  it("판 c의 이름표를 끌어 판 a 위에 놓으면 a 앞으로 가고 c가 고른 것이다", async () => {
    await mount(LOCAL, three.id);
    const [a, b, c] = await ids(three.id);
    dragOver(label("c"), plate("a"));
    expect(rowOf(plate("a"))).toHaveAttribute("data-drop", "before");
    expect(screen.getByTestId("drag-ghost")).toHaveTextContent("c");
    expect(screen.getByTestId("drag-ghost")).toHaveTextContent("옮기기");
    await release();
    expect(await ids(three.id)).toEqual([c, a, b]);
    expect(useUi.getState().selection).toEqual({ repoKey: LOCAL, kind: "aa", id: c, bundleId: three.id });
    expect(screen.getAllByRole("listitem").map((p) => p.querySelector("pre")!.textContent)).toEqual(["c본문", "a본문", "b본문"]);
    expect(document.querySelectorAll("[data-drop]")).toHaveLength(0);
  });

  it("판 a를 목록 끝의 빈 곳에 놓으면 맨 끝으로 간다", async () => {
    await mount(LOCAL, three.id);
    const [a, b, c] = await ids(three.id);
    dragOver(label("a"), screen.getByRole("list", { name: "셋" }));
    // 맨 끝이면 마지막 줄 아래에 선을 보인다
    expect(rowOf(plate("c"))).toHaveAttribute("data-drop", "after");
    await release();
    expect(await ids(three.id)).toEqual([b, c, a]);
  });

  it("AA 추가 단추 위에 놓아도 맨 끝으로 간다", async () => {
    await mount(LOCAL, three.id);
    const [a, b, c] = await ids(three.id);
    dragOver(label("a"), screen.getByRole("button", { name: "AA 추가" }));
    await release();
    expect(await ids(three.id)).toEqual([b, c, a]);
  });

  it("판을 자기 자리에 놓으면 편집은 보내지만 바뀐 것이 없어 알림과 노란 표시가 없다", async () => {
    await mount(LOCAL, three.id);
    const before = await ids(three.id);
    const edit = vi.spyOn(mock, "edit");
    dragOver(label("b"), plate("b"));
    await release();
    expect(edit).toHaveBeenCalledTimes(1);
    expect(await ids(three.id)).toEqual(before);
    expect(useUi.getState().flash).toBeNull();
    expect(screen.getAllByRole("listitem").some((p) => p.hasAttribute("data-changed"))).toBe(false);
  });

  it("구획 줄을 끌어 다른 판 위에 놓으면 구획이 그 앞으로 간다", async () => {
    await mount(LOCAL, memo.id);
    const [first, sec, ...rest] = await ids(memo.id);
    dragOver(screen.getByRole("separator", { name: "구획" }), plate("첫 AA"));
    expect(rowOf(plate("첫 AA"))).toHaveAttribute("data-drop", "before");
    expect(screen.getByTestId("drag-ghost")).toHaveTextContent("구획");
    await release();
    expect(await ids(memo.id)).toEqual([sec, first, ...rest]);
  });

  it("판의 본문에서 누르고 끌면 끌기가 시작되지 않는다(글자 고르기)", async () => {
    await mount(LOCAL, three.id);
    press(plate("a").querySelector("pre")!);
    expect(useDrag.getState().carry).toBeNull();
    expect(document.documentElement).not.toHaveAttribute("data-dragging");
    fireEvent.pointerUp(window);
  });

  it("이름표의 '본문 복사' 단추를 누르고 움직이면 끌기가 시작되지 않는다", async () => {
    await mount(LOCAL, three.id);
    press(within(plate("a")).getByRole("button", { name: "본문 복사" }));
    expect(useDrag.getState().carry).toBeNull();
    fireEvent.pointerUp(window);
  });

  it("본문을 고치는 중인 판의 이름표는 끌 수 없다", async () => {
    await mount(LOCAL, three.id);
    fireEvent.doubleClick(plate("a"));
    await settle();
    expect(screen.getByRole("textbox", { name: "본문 입력" })).toBeInTheDocument();
    press(screen.getByRole("textbox", { name: "본문 입력" }).closest("[role=listitem]")!.querySelector("header")!);
    expect(useDrag.getState().carry).toBeNull();
    fireEvent.pointerUp(window);
    // 다른 판은 끌 수 있다
    press(label("b"));
    expect(useDrag.getState().carry).not.toBeNull();
    fireEvent.pointerUp(window);
  });

  it("구독 저장소의 묶음: 판은 끌 수 있고 같은 묶음 안에 놓으면 refused, 구획은 끌 수 없다", async () => {
    const top = await mock.children(SUB, null);
    const big = (await mock.children(SUB, top.folders.find((f) => f.name === "やる夫系")!.id)).bundles[0];
    await mount(SUB, big.id);
    const edit = vi.spyOn(mock, "edit");
    const copy = vi.spyOn(mock, "copy");
    const [p1, p2] = screen.getAllByRole("listitem");
    dragOver(p2.querySelector("header")!, p1);
    expect(useDrag.getState().carry).not.toBeNull();
    expect(rowOf(p1)).toHaveAttribute("data-drop", "refused");
    expect(screen.getByTestId("drag-ghost")).toHaveAttribute("data-refused", "true");
    await release(SUB);
    expect(edit).not.toHaveBeenCalled();
    expect(copy).not.toHaveBeenCalled();
    press(screen.getAllByRole("separator")[0]);
    expect(useDrag.getState().carry).toBeNull();
    fireEvent.pointerUp(window);
  });

  it("판을 탐색 패널의 다른 묶음 줄에 놓으면 그 묶음의 맨 끝으로 가고 이 묶음에서는 사라진다", async () => {
    await mount(LOCAL, three.id);
    await show(LOCAL, [practice]);
    const [a, b, c] = await ids(three.id);
    dragOver(label("a"), treeRow("둘째 묶음"));
    expect(treeRow("둘째 묶음")).toHaveAttribute("data-drop", "into");
    await release();
    const there = await ids(second.id);
    expect(there[there.length - 1]).toBe(a);
    expect(await ids(three.id)).toEqual([b, c]);
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("구독의 판을 로컬 묶음 줄에 놓으면 로컬 묶음에 복사본이 생기고 구독은 그대로다", async () => {
    const top = await mock.children(SUB, null);
    const yaruo = top.folders.find((f) => f.name === "やる夫系")!;
    const basic = (await mock.children(SUB, (await mock.children(SUB, yaruo.id)).folders[0].id)).bundles[0];
    await mount(SUB, basic.id);
    await show(LOCAL, [practice]);
    const subBefore = await ids(basic.id, SUB);
    const original = (await entries(basic.id, SUB))[0];
    dragOver(screen.getAllByRole("listitem")[0].querySelector("header")!, treeRow("셋"));
    expect(screen.getByTestId("drag-ghost")).toHaveTextContent("복사");
    await release();
    const made = await entries(three.id);
    expect(made).toHaveLength(4);
    const copied = made[3];
    expect(copied.id).not.toBe(original.id);
    expect(copied.kind === "aa" && original.kind === "aa" && copied.body === original.body).toBe(true);
    expect(await ids(basic.id, SUB)).toEqual(subBefore);
  });

  it("탐색 패널의 AA 줄을 묶음 화면의 판 위에 놓으면 그 판 앞에 들어간다", async () => {
    await mount(LOCAL, three.id);
    await show(LOCAL, [practice], second.id);
    const moving = await idOf(second.id, "끝 AA");
    const [a, b, c] = await ids(three.id);
    dragOver(treeRow("끝 AA"), plate("b"));
    expect(rowOf(plate("b"))).toHaveAttribute("data-drop", "before");
    await release();
    expect(await ids(three.id)).toEqual([a, moving, b, c]);
    expect(await ids(second.id)).toEqual([]);
    expect(useUi.getState().selection).toEqual({ repoKey: LOCAL, kind: "aa", id: moving, bundleId: three.id });
  });

  it("끌다가 Esc를 누르면 순서가 그대로이고 편집을 보내지 않는다", async () => {
    await mount(LOCAL, three.id);
    const before = await ids(three.id);
    const edit = vi.spyOn(mock, "edit");
    dragOver(label("c"), plate("a"));
    fireEvent.keyDown(plate("a"), { key: "Escape" });
    expect(screen.queryByTestId("drag-ghost")).toBeNull();
    expect(document.querySelectorAll("[data-drop]")).toHaveLength(0);
    await release();
    expect(edit).not.toHaveBeenCalled();
    expect(await ids(three.id)).toEqual(before);
  });

  it("이름표를 누르고 움직이지 않으면 전처럼 그 판을 고른다", async () => {
    await mount(LOCAL, three.id);
    const [a] = await ids(three.id);
    fireEvent.pointerDown(label("a"), { button: 0, clientX: 50, clientY: 50 });
    fireEvent.pointerUp(window);
    fireEvent.click(label("a"));
    expect(useUi.getState().selection).toEqual({ repoKey: LOCAL, kind: "aa", id: a, bundleId: three.id });
  });

  describe("놓은 뒤 따라가기", () => {
    let many: BundleInfo;
    const scrollTo0 = Element.prototype.scrollTo;
    let scrollTo: ReturnType<typeof vi.fn>;
    beforeEach(async () => {
      await mock.edit(LOCAL, { op: "create_bundle", parent: practice.id, title: "많음" });
      many = (await mock.children(LOCAL, practice.id)).bundles.find((b) => b.title === "많음")!;
      let after: string | null = null;
      for (let i = 0; i < 60; i++) {
        after = (await mock.edit(LOCAL, { op: "add_aa", bundle: many.id, after, title: `판${i}`, body: "x" })).created;
      }
      await useLibrary.getState().load();
      scrollTo = vi.fn();
      Element.prototype.scrollTo = scrollTo as never;
      vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(1_000_000);
    });
    afterEach(() => {
      Element.prototype.scrollTo = scrollTo0;
      vi.restoreAllMocks();
    });

    it("판을 맨 끝에 놓으면 다시 읽은 뒤 그 판으로 굴린다", async () => {
      await mount(LOCAL, many.id);
      scrollTo.mockClear();
      dragOver(label("판1"), screen.getByRole("list", { name: "많음" }));
      await release();
      const moved = await idOf(many.id, "판1");
      expect((await ids(many.id)).indexOf(moved)).toBe(59);
      // 트리도 고른 줄로 스크롤하므로 묶음 화면이 받은 것만 본다
      const list = screen.getByRole("list", { name: "많음" });
      const mine = scrollTo.mock.calls.filter((_, i) => scrollTo.mock.contexts[i] === list);
      expect(mine.length).toBeGreaterThan(0);
      expect(mine[mine.length - 1][0].top).toBeGreaterThan(2000);
    });

    it("끌다가 Esc로 그만둔 판은, 나중에 다른 까닭으로 자리가 바뀌어도 그리로 굴리지 않는다", async () => {
      await mount(LOCAL, many.id);
      dragOver(label("판5"), plate("판0"));
      fireEvent.keyDown(plate("판0"), { key: "Escape" });
      await release();
      // 멀리 굴려 두고, 판6을 판5 앞으로 옮긴다(판5의 자리가 바뀐다)
      const el = screen.getByRole("list", { name: "많음" });
      el.scrollTop = 3000;
      fireEvent.scroll(el);
      await settle();
      scrollTo.mockClear();
      const p5 = await idOf(many.id, "판5");
      const p6 = await idOf(many.id, "판6");
      await act(async () => { await useEdits.getState().apply(LOCAL, { op: "move_entries", from: many.id, ids: [p6], to: many.id, before: p5 }); });
      await settle();
      expect((await ids(many.id)).indexOf(p5)).toBe(6);
      expect(scrollTo).not.toHaveBeenCalled();
    });
  });
});
