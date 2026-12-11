import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMock, setApiForTests, type ChangeView, type EditOp, type ItemAt, type MockApi, type PendingView } from "../api";
import { accountWorld } from "../test/worlds";
import type { MockBundle } from "../api/mockEdit";
import { Bench } from "../bench/Bench";
import { t } from "../i18n";
import { changeText } from "../side/PendingPanel";
import { useEdits } from "../state/edits";
import { useHistory } from "../state/history";
import { useLibrary } from "../state/library";
import { tabIdOf, useTabs } from "../state/tabs";
import { useUi } from "../state/ui";
import { PointTab } from "./PointTab";

const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const tabs0 = useTabs.getState();
const edits0 = useEdits.getState();
const history0 = useHistory.getState();
const LOCAL = "@local/sample00001";
const SUB = "someone/샘플";
let mock: MockApi;

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const changeList = () => screen.getByRole("list", { name: t("point.changes") });
const rowButton = (text: string) => within(changeList()).getByRole("button", { name: text });
/** 탭의 머리: 글(h2)과 날짜, 요약 */
const head = () => screen.getByRole("heading", { level: 2 }).parentElement!;
const pane = (name: "before" | "after") => screen.queryByRole("region", { name: t(`point.${name}`) });

beforeEach(async () => {
  mock = createMock(accountWorld());
  setApiForTests(mock);
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  useTabs.setState(tabs0, true);
  useEdits.setState(edits0, true);
  useHistory.setState(history0, true);
  await useLibrary.getState().load();
});

const edit = async (op: EditOp) => (await mock.edit(LOCAL, op)).created;
const tip = async (key = LOCAL) => (await mock.history(key, null)).points[0].id;

/**
 * 기준: 묶음 "표정"(기본 x, 울음 y, 지울것 z)과 묶음 "옛것"(남 w), 저장.
 * 바꿈: 기본의 본문을 x2로, 지울것을 지움, 울음을 "옛것"으로 옮김, 웃음을 더함, "옛것"… 은 남기고 묶음 "버림"을 지움.
 */
async function fixture() {
  const face = (await edit({ op: "create_bundle", parent: null, title: "표정" }))!;
  const old = (await edit({ op: "create_bundle", parent: null, title: "옛것" }))!;
  const dropped = (await edit({ op: "create_bundle", parent: null, title: "버림" }))!;
  const basic = (await edit({ op: "add_aa", bundle: face, after: null, title: "기본", body: "x" }))!;
  const cry = (await edit({ op: "add_aa", bundle: face, after: null, title: "울음", body: "y" }))!;
  const gone = (await edit({ op: "add_aa", bundle: face, after: null, title: "지울것", body: "z" }))!;
  await edit({ op: "add_aa", bundle: dropped, after: null, title: "버린 AA", body: "q" });
  await mock.savePoint(LOCAL, "기준");
  await edit({ op: "set_body", bundle: face, id: basic, body: "x2" });
  await edit({ op: "delete_entries", bundle: face, ids: [gone] });
  await edit({ op: "move_entries", from: face, ids: [cry], to: old, before: null });
  const smile = (await edit({ op: "add_aa", bundle: face, after: null, title: "웃음", body: "s" }))!;
  await edit({ op: "delete_bundle", id: dropped });
  const pending: PendingView = await mock.pending(LOCAL);
  await mock.savePoint(LOCAL, "바꿈");
  await useEdits.getState().load();
  return { face, old, dropped, basic, cry, gone, smile, pending, point: await tip() };
}

async function mount(repoKey: string, id: string) {
  act(() => useTabs.getState().openPreview({ kind: "point", repoKey, id }));
  const view = render(<PointTab repoKey={repoKey} pointId={id} />);
  await settle();
  return view;
}

describe("PointTab", () => {
  it("머리에 글, 날짜와 시각, 요약. 탭 이름은 글이다", async () => {
    const f = await fixture();
    await mount(LOCAL, f.point);
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("바꿈");
    expect(head().textContent).toMatch(/오전|오후/);
    expect(head()).toHaveTextContent("AA 1개 추가");
    expect(useTabs.getState().tabs[0].title).toBe("바꿈");
  });

  it("만든 지점의 탭 이름은 \"저장소를 만듦\"이고 \"init\"은 보이지 않는다", async () => {
    const id = await tip();
    await mount(LOCAL, id);
    expect(useTabs.getState().tabs[0].title).toBe(t("history.first"));
    expect(head()).toHaveTextContent(t("history.first"));
    expect(screen.queryByText("init")).toBeNull();
  });

  it("변경 목록이 pending과 같은 문구로 보인다. 첫 AA 줄이 골라져 전후 판이 보인다", async () => {
    const f = await fixture();
    await mount(LOCAL, f.point);
    const items = within(changeList()).getAllByRole("listitem");
    expect(items).toHaveLength(f.pending.changes.length);
    f.pending.changes.forEach((c, i) => expect(items[i]).toHaveTextContent(changeText(c)));
    const firstAa = f.pending.changes.findIndex((c) => c.kind.startsWith("item_") && !(c as { section: boolean }).section);
    const selected = within(changeList()).getAllByRole("button").filter((b) => b.getAttribute("aria-current") === "true");
    expect(selected).toHaveLength(1);
    expect(selected[0]).toHaveTextContent(changeText(f.pending.changes[firstAa]));
    expect(pane("before") ?? pane("after")).not.toBeNull();
  });

  it("고친 AA는 전과 후 두 판을 나란히 보인다", async () => {
    const f = await fixture();
    await mount(LOCAL, f.point);
    fireEvent.click(rowButton("수정 · 기본"));
    await settle();
    expect(within(pane("before")!).getByText("x")).toBeInTheDocument();
    expect(within(pane("after")!).getByText("x2")).toBeInTheDocument();
  });

  it("더해진 AA는 후만, 지워진 AA는 전만", async () => {
    const f = await fixture();
    await mount(LOCAL, f.point);
    fireEvent.click(rowButton("추가 · 웃음"));
    await settle();
    expect(pane("before")).toBeNull();
    expect(within(pane("after")!).getByText("s")).toBeInTheDocument();
    fireEvent.click(rowButton("삭제 · 지울것"));
    await settle();
    expect(within(pane("before")!).getByText("z")).toBeInTheDocument();
    expect(pane("after")).toBeNull();
  });

  it("묶음을 옮긴 AA는 두 묶음 이름을 판 위에 적는다", async () => {
    const f = await fixture();
    await mount(LOCAL, f.point);
    fireEvent.click(rowButton("이동 · 울음"));
    await settle();
    expect(within(pane("before")!).getByText("표정")).toBeInTheDocument();
    expect(within(pane("after")!).getByText("옛것")).toBeInTheDocument();
  });

  it("묶음 줄을 고르면 판 자리에 그 줄의 문구만 보인다", async () => {
    const f = await fixture();
    await mount(LOCAL, f.point);
    fireEvent.click(rowButton("묶음 삭제 · 버림"));
    await settle();
    expect(pane("before")).toBeNull();
    expect(pane("after")).toBeNull();
    expect(screen.getByRole("region", { name: t("point.detail") })).toHaveTextContent("묶음 삭제 · 버림");
  });

  it("화살표로 변경 줄을 옮겨 다니며 고른다", async () => {
    const f = await fixture();
    await mount(LOCAL, f.point);
    const buttons = () => within(changeList()).getAllByRole("button").filter((b) => b.dataset.row !== undefined);
    const at = buttons().findIndex((b) => b.getAttribute("aria-current") === "true");
    act(() => buttons()[at].focus());
    fireEvent.keyDown(buttons()[at], { key: "ArrowDown" });
    await settle();
    expect(buttons()[at + 1]).toHaveAttribute("aria-current", "true");
    expect(document.activeElement).toBe(buttons()[at + 1]);
  });

  it("지워진 AA의 \"되살리기\" → 묶음에 다시 있고, 알림, 되돌리기 한 번으로 사라진다", async () => {
    const f = await fixture();
    await mount(LOCAL, f.point);
    const item = within(changeList()).getByText("삭제 · 지울것").closest("[role=listitem]") as HTMLElement;
    await act(async () => {
      fireEvent.click(within(item).getByRole("button", { name: t("point.revive") }));
    });
    await settle();
    expect((await mock.bundle(LOCAL, f.face)).entries.some((e) => e.id === f.gone)).toBe(true);
    expect(useUi.getState().flash).toBe(t("point.revived"));
    expect(useTabs.getState().activeId).toBe(tabIdOf({ kind: "bundle", repoKey: LOCAL, id: f.face }));
    expect(useUi.getState().selection).toEqual({ repoKey: LOCAL, kind: "aa", id: f.gone, bundleId: f.face });
    await act(async () => { await useEdits.getState().undo(LOCAL); });
    expect((await mock.bundle(LOCAL, f.face)).entries.some((e) => e.id === f.gone)).toBe(false);
  });

  it("지워진 묶음의 \"되살리기\" → 트리에 다시 있고 단추는 \"지금 있습니다\"", async () => {
    const f = await fixture();
    await mount(LOCAL, f.point);
    const item = () => within(changeList()).getByText("묶음 삭제 · 버림").closest("[role=listitem]") as HTMLElement;
    await act(async () => {
      fireEvent.click(within(item()).getByRole("button", { name: t("point.revive") }));
    });
    await settle();
    expect((await mock.children(LOCAL, null)).bundles.some((b) => b.id === f.dropped)).toBe(true);
    expect(useTabs.getState().activeId).toBe(tabIdOf({ kind: "bundle", repoKey: LOCAL, id: f.dropped }));
    expect(useUi.getState().selection).toEqual({ repoKey: LOCAL, kind: "bundle", id: f.dropped });
    expect(within(item()).queryByRole("button", { name: t("point.revive") })).toBeNull();
    expect(within(item()).getByText(t("point.exists"))).toBeInTheDocument();
  });

  it("지워진 폴더 줄에 \"되살리기\"가 있고, 누르면 그 지점의 부모로 folder 연산을 보낸다", async () => {
    const f = (await edit({ op: "create_folder", parent: null, name: "버릴폴더" }))!;
    const b = (await edit({ op: "create_bundle", parent: f, title: "안쪽" }))!;
    await mock.savePoint(LOCAL, "기준");
    const before = await tip();
    await edit({ op: "delete_bundle", id: b });
    await edit({ op: "delete_folder", id: f });
    await mock.savePoint(LOCAL, "지움");
    const point = await tip();
    await useEdits.getState().load();
    const restore = vi.spyOn(useEdits.getState(), "restore");
    await mount(LOCAL, point);
    const item = () => within(changeList()).getByText(/버릴폴더/).closest("[role=listitem]") as HTMLElement;
    await act(async () => {
      fireEvent.click(within(item()).getByRole("button", { name: t("point.revive") }));
    });
    await settle();
    expect(restore).toHaveBeenCalledWith(LOCAL, { kind: "folder", point: before, id: f });
    expect((await mock.children(LOCAL, null)).folders.some((x) => x.id === f)).toBe(true);
    expect((await mock.children(LOCAL, f)).bundles.map((x) => x.id)).toEqual([b]);
    expect(useUi.getState().flash).toBe(t("restore.done.folder", { name: "버릴폴더", obj: "를" }));
    expect(within(item()).getByText(t("point.exists"))).toBeInTheDocument();
  });

  it("첫 지점에는 \"되살리기\"가 없다", async () => {
    const pts = (await mock.history(LOCAL, null)).points;
    const first = pts[pts.length - 1].id;
    await mount(LOCAL, first);
    expect(screen.queryByRole("button", { name: t("point.revive") })).toBeNull();
  });

  it("지금 있는 AA를 되살리면(바뀐 것이 없으면) \"지금 있습니다\"", async () => {
    const f = await fixture();
    await mount(LOCAL, f.point);
    await act(async () => { await useEdits.getState().restore(LOCAL, { kind: "item", point: (await mock.historyPoint(LOCAL, f.point)).parent!, id: f.gone }); });
    const item = within(changeList()).getByText("삭제 · 지울것").closest("[role=listitem]") as HTMLElement;
    await act(async () => {
      fireEvent.click(within(item).getByRole("button", { name: t("point.revive") }));
    });
    await settle();
    expect(within(item).getByText(t("point.exists"))).toBeInTheDocument();
  });

  it("되살린 AA는 \"지금 있습니다\". 고친 뒤 탭을 다시 열어 또 눌러도 고친 본문을 덮지 않는다", async () => {
    const f = await fixture();
    const view = await mount(LOCAL, f.point);
    const item = () => within(changeList()).getByText("삭제 · 지울것").closest("[role=listitem]") as HTMLElement;
    await act(async () => {
      fireEvent.click(within(item()).getByRole("button", { name: t("point.revive") }));
    });
    await settle();
    expect(useUi.getState().flash).toBe(t("point.revived"));
    // 되살린 뒤 단추는 "지금 있습니다"로 바뀐다
    expect(within(item()).queryByRole("button", { name: t("point.revive") })).toBeNull();
    expect(within(item()).getByText(t("point.exists"))).toBeInTheDocument();
    await mock.edit(LOCAL, { op: "set_body", bundle: f.face, id: f.gone, body: "고친 본문" });
    view.unmount();
    act(() => useUi.setState({ flash: null }));
    await mount(LOCAL, f.point);
    await act(async () => {
      fireEvent.click(within(item()).getByRole("button", { name: t("point.revive") }));
    });
    await settle();
    expect(within(item()).getByText(t("point.exists"))).toBeInTheDocument();
    const e = (await mock.bundle(LOCAL, f.face)).entries.find((x) => x.id === f.gone)!;
    expect(e.kind === "aa" && e.body).toBe("고친 본문");
    expect(useUi.getState().flash).not.toBe(t("point.revived"));
  });

  it("되살린 것을 실행 취소하면 \"되살리기\" 단추가 돌아온다", async () => {
    const f = await fixture();
    await mount(LOCAL, f.point);
    const item = () => within(changeList()).getByText("삭제 · 지울것").closest("[role=listitem]") as HTMLElement;
    await act(async () => {
      fireEvent.click(within(item()).getByRole("button", { name: t("point.revive") }));
    });
    await settle();
    expect(within(item()).getByText(t("point.exists"))).toBeInTheDocument();
    await act(async () => { await useEdits.getState().undo(LOCAL); });
    await settle();
    expect(within(item()).getByRole("button", { name: t("point.revive") })).toBeInTheDocument();
  });

  it("묶음이 지금 없는 AA를 되살리면 묶음을 먼저 되살리라는 알림", async () => {
    const f = await fixture();
    await mock.edit(LOCAL, { op: "delete_bundle", id: f.face });
    await mount(LOCAL, f.point);
    const item = within(changeList()).getByText("삭제 · 지울것").closest("[role=listitem]") as HTMLElement;
    const flash = vi.spyOn(useUi.getState(), "setFlash");
    await act(async () => {
      fireEvent.click(within(item).getByRole("button", { name: t("point.revive") }));
    });
    await settle();
    expect(useUi.getState().flash).toBe(t("restore.bundleGone"));
    expect(flash.mock.calls).toEqual([[t("restore.bundleGone"), { label: t("restore.bundleGone.action"), run: expect.any(Function) }]]);
    expect(within(item).getByRole("button", { name: t("point.revive") })).toBeInTheDocument();
  });

  it("고쳐진 AA의 \"이 모습으로 되돌리기\" → 본문이 전의 것", async () => {
    const f = await fixture();
    await mount(LOCAL, f.point);
    fireEvent.click(rowButton("수정 · 기본"));
    await settle();
    expect(within(pane("after")!).queryByRole("button", { name: t("point.revert") })).toBeNull();
    await act(async () => {
      fireEvent.click(within(pane("before")!).getByRole("button", { name: t("point.revert") }));
    });
    await settle();
    const e = (await mock.bundle(LOCAL, f.face)).entries.find((x) => x.id === f.basic)!;
    expect(e.kind === "aa" && e.body).toBe("x");
  });

  it("구독한 저장소에서는 되살리기와 되돌리기 단추가 없다", async () => {
    // 지운 묶음과 지운 AA와 고친 AA가 있는 구독 저장소
    const bundle = (id: string, title: string, entries: MockBundle["entries"]): MockBundle => ({
      info: { id, title, parentId: null, tags: [], source: null, aaCount: entries.length }, entries,
    });
    const keep = bundle("bkeep00001", "남은 것", [
      { kind: "aa", id: "aaone00001", title: "하나", tags: [], body: "1" },
    ]);
    const before = {
      title: "남의 서고", folders: [],
      bundles: [
        bundle("bkeep00001", "남은 것", [
          { kind: "aa", id: "aaone00001", title: "하나", tags: [], body: "0" },
          { kind: "aa", id: "aatwo00001", title: "둘", tags: [], body: "2" },
        ]),
        bundle("bgone00001", "사라진 것", [{ kind: "aa", id: "aathr00001", title: "셋", tags: [], body: "3" }]),
      ],
    };
    const after = { title: "남의 서고", folders: [], bundles: [keep] };
    mock = createMock({
      repos: [{
        info: {
          key: "o/sub", title: "남의 서고", refreshedAt: null, lastError: null,
        },
        folders: [], bundles: [structuredClone(keep)],
        points: [{ time: 1, message: "처음", content: before }, { time: 2, message: "줄임", content: after }],
      }],
    });
    setApiForTests(mock);
    useLibrary.setState(lib0, true);
    await useLibrary.getState().load();
    await mount("o/sub", await tip("o/sub"));
    expect(within(changeList()).getByText("묶음 삭제 · 사라진 것")).toBeInTheDocument();
    expect(within(changeList()).getByText("삭제 · 둘")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: t("point.revive") })).toBeNull();
    fireEvent.click(rowButton("수정 · 하나"));
    await settle();
    expect(within(pane("before")!).getByText("0")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: t("point.revert") })).toBeNull();
  });

  it("변경 250건이면 200줄과 \"그 밖에 50건\"", async () => {
    const id = await tip();
    const changes: ChangeView[] = Array.from({ length: 250 }, (_, i) => ({ kind: "folder_added", id: `f${i}`, name: `폴더${i}` }));
    const real = await mock.historyPoint(LOCAL, id);
    vi.spyOn(mock, "historyPoint").mockResolvedValue({ ...real, changes });
    await mount(LOCAL, id);
    expect(within(changeList()).getAllByRole("listitem")).toHaveLength(200);
    expect(screen.getByText(t("pending.more", { n: 50 }))).toBeInTheDocument();
  });

  it("없는 저장 지점이면 안내 문구", async () => {
    await mount(LOCAL, "0".repeat(40));
    expect(screen.getByText(t("point.gone"))).toBeInTheDocument();
    expect(t("point.gone")).toBe("이 저장 지점은 더 볼 수 없습니다");
    expect(screen.queryByRole("button", { name: t("common.retry") })).toBeNull();
  });

  it("그 밖의 오류는 그 문구와 다시 시도. 다시 시도하면 읽는다", async () => {
    const f = await fixture();
    mock.failNext("historyPoint", { code: "network" });
    await mount(LOCAL, f.point);
    expect(screen.getByRole("alert")).toHaveTextContent(t("error.network"));
    fireEvent.click(screen.getByRole("button", { name: t("common.retry") }));
    await settle();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(changeList()).toBeInTheDocument();
  });

  it("읽을 수 없는 저장 지점은 그 오류의 문구와 다시 시도", async () => {
    const f = await fixture();
    mock.markUnreadable(LOCAL, f.point);
    await mount(LOCAL, f.point);
    expect(screen.getByRole("alert").textContent).toContain("손상");
    expect(screen.getByRole("button", { name: t("common.retry") })).toBeInTheDocument();
  });

  it("고른 줄을 바꾸는 사이 늦게 온 앞 줄의 답은 버린다", async () => {
    const f = await fixture();
    const real = mock.historyItem.bind(mock);
    let release: (() => void) | null = null;
    vi.spyOn(mock, "historyItem").mockImplementation(async (key, point, id): Promise<ItemAt> => {
      const out = await real(key, point, id);
      if (id === f.smile) await new Promise<void>((r) => { release = r; });
      return out;
    });
    await mount(LOCAL, f.point);
    fireEvent.click(rowButton("추가 · 웃음"));
    await settle();
    fireEvent.click(rowButton("삭제 · 지울것"));
    await settle();
    await act(async () => { release?.(); });
    await settle();
    expect(within(pane("before")!).getByText("z")).toBeInTheDocument();
    expect(pane("after")).toBeNull();
  });

  it("다른 저장소가 지금 저장소여도 탭은 제 저장소를 읽는다", async () => {
    const id = await tip(SUB);
    act(() => useUi.getState().select({ repoKey: LOCAL, kind: "repo", id: LOCAL }));
    await mount(SUB, id);
    expect(head()).toHaveTextContent("미분류 묶음 더함");
  });

  it("작업대가 point 탭을 이 화면으로 그린다", async () => {
    const id = await tip(SUB);
    act(() => useTabs.getState().pin({ kind: "point", repoKey: SUB, id }));
    render(<Bench />);
    await settle();
    expect(head()).toHaveTextContent("미분류 묶음 더함");
    expect(screen.getByRole("tab", { name: `${t("tabs.kind.point")} 미분류 묶음 더함` })).toBeInTheDocument();
  });
});

describe("PointTab 되돌아가기 단추", () => {
  const BTN = t("revert.point.local");
  const flash = () => useUi.getState().flash;

  it("머리의 단추는 이 지점 자신으로 되돌린다. 담지 않은 변경이 없으면 확인 없이 한다", async () => {
    const f = await fixture();
    const first = (await mock.history(LOCAL, null)).points[1].id;
    await mount(LOCAL, first);
    const spy = vi.spyOn(mock, "restore");
    fireEvent.click(screen.getByRole("button", { name: BTN }));
    await settle();
    expect(useUi.getState().dialog).toBeNull();
    expect(spy).toHaveBeenCalledWith(LOCAL, { kind: "point", point: first });
    expect(first).not.toBe(f.point);
    expect(flash()).toBe(t("revert.done"));
  });

  it("지금 모습과 같으면 \"지금 모습과 같습니다\"를 알린다", async () => {
    const f = await fixture();
    await mount(LOCAL, f.point);
    fireEvent.click(screen.getByRole("button", { name: BTN }));
    await settle();
    expect(flash()).toBe(t("revert.same"));
  });

  it("담지 않은 변경이 있으면 확인 창이 먼저 뜬다", async () => {
    const f = await fixture();
    await edit({ op: "set_repo_title", title: "또 바뀜" });
    await useEdits.getState().load();
    await useLibrary.getState().load();
    await mount(LOCAL, f.point);
    const spy = vi.spyOn(mock, "restore");
    fireEvent.click(screen.getByRole("button", { name: BTN }));
    await settle();
    expect(spy).not.toHaveBeenCalled();
    expect(useUi.getState().dialog).toEqual({ kind: "confirmRevert", repoKey: LOCAL, point: f.point, pending: 1 });
  });

  it("고칠 수 없는 브랜치에서는 단추가 꺼지고 안내가 보인다", async () => {
    await mount(SUB, await tip(SUB));
    expect(screen.getByRole("button", { name: t("revert.point.published") })).toBeDisabled();
    expect(screen.getByText(t("revert.readOnly"))).toBeInTheDocument();
  });
});
