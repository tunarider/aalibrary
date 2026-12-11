import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMock, setApiForTests, type ChangeView, type MockApi } from "../api";
import { accountWorld } from "../test/worlds";
import { DialogHost } from "../actions/DialogHost";
import { t } from "../i18n";
import { useEdits } from "../state/edits";
import { useLibrary } from "../state/library";
import { useTabs } from "../state/tabs";
import { useUi } from "../state/ui";
import { publishedRepo } from "../publish/fixture";
import { changeTarget, PendingPanel, PendingRow } from "./PendingPanel";

const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const tabs0 = useTabs.getState();
const edits0 = useEdits.getState();
const LOCAL = "@local/sample00001";
const SUB = "someone/샘플";
let mock: MockApi;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

beforeEach(async () => {
  mock = createMock(accountWorld());
  setApiForTests(mock);
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  useTabs.setState(tabs0, true);
  useEdits.setState(edits0, true);
  await useLibrary.getState().load();
});

const edit = (op: Parameters<MockApi["edit"]>[1]) => act(async () => { await useEdits.getState().apply(LOCAL, op); });

describe("PendingPanel", () => {
  it("구독 저장소만 고른 상태면 아무것도 그리지 않는다", () => {
    act(() => useUi.getState().select({ repoKey: SUB, kind: "repo", id: SUB }));
    const { container } = render(<PendingPanel />);
    expect(container).toBeEmptyDOMElement();
  });

  it("변경이 없으면 안내 문구", async () => {
    act(() => useUi.getState().select({ repoKey: LOCAL, kind: "repo", id: LOCAL }));
    render(<PendingPanel />);
    expect(screen.getByText(t("pending.empty"))).toBeInTheDocument();
  });

  it("AA 더하기와 고치기: 두 줄과 건수, 줄을 누르면 탭과 고르기", async () => {
    const b = (await mock.edit(LOCAL, { op: "create_bundle", parent: null, title: "표정" })).created!;
    await useEdits.getState().load();
    await edit({ op: "add_aa", bundle: b, after: null, title: "기본 정면", body: "x" });
    await edit({ op: "add_aa", bundle: b, after: null, title: "우는 얼굴", body: "y" });
    await useEdits.getState().savePoint(LOCAL, "m");
    const view = await mock.bundle(LOCAL, b);
    const first = view.entries.find((e) => e.title === "기본 정면")!;
    await edit({ op: "set_entry_title", bundle: b, id: first.id, title: "기본 정면 2" });
    await edit({ op: "add_aa", bundle: b, after: null, title: "웃음", body: "z" });
    act(() => useUi.getState().select({ repoKey: LOCAL, kind: "repo", id: LOCAL }));
    render(<PendingPanel />);
    expect(screen.getByText(t("pending.count", { n: 2 }))).toBeInTheDocument();
    expect(screen.getByText("추가 · 웃음")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "수정 · 기본 정면 2" }));
    expect(useTabs.getState().activeId).toBe(`bundle:${LOCAL}:${b}`);
    expect(useUi.getState().selection).toMatchObject({ kind: "aa", id: first.id, bundleId: b });
  });

  it("지운 AA의 줄은 버튼이 아니다", async () => {
    const b = (await mock.edit(LOCAL, { op: "create_bundle", parent: null, title: "표정" })).created!;
    const a = (await mock.edit(LOCAL, { op: "add_aa", bundle: b, after: null, title: "지울 것", body: "x" })).created!;
    await useEdits.getState().savePoint(LOCAL, "m");
    await edit({ op: "delete_entries", bundle: b, ids: [a] });
    act(() => useUi.getState().select({ repoKey: LOCAL, kind: "repo", id: LOCAL }));
    render(<PendingPanel />);
    await settle();
    expect(screen.getByText("삭제 · 지울 것")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /지울 것/ })).toBeNull();
  });

  it("변경 250건이면 200줄과 그 밖에 50건", () => {
    const changes: ChangeView[] = Array.from({ length: 250 }, (_, i) => ({ kind: "folder_added", id: `f${i}`, name: `폴더${i}` }));
    useEdits.setState({
      pending: { [LOCAL]: { summary: {} as never, changes, bundles: [], canUndo: false, canRedo: false } },
    });
    act(() => useUi.getState().select({ repoKey: LOCAL, kind: "repo", id: LOCAL }));
    render(<PendingPanel />);
    expect(screen.getAllByRole("listitem")).toHaveLength(200);
    expect(screen.getByText(t("pending.more", { n: 50 }))).toBeInTheDocument();
  });
});

describe("PendingRow", () => {
  it("onOpen이 없으면 글자만", () => {
    render(<PendingRow change={{ kind: "bundle_added", id: "b", title: "表情" }} />);
    expect(screen.getByText("묶음 추가 · 表情")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });
  it("저장소 정보 변경은 이름이 없고 누를 수 없다", () => {
    render(<PendingRow change={{ kind: "repo_modified" }} onOpen={() => undefined} />);
    expect(screen.getByText("저장소 정보 변경")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("changeTarget", () => {
  it("종류마다 되돌릴 대상", () => {
    const item = { bundleId: "b", id: "i", label: "L", section: false };
    const cases: [ChangeView, ReturnType<typeof changeTarget>][] = [
      [{ kind: "repo_modified" }, { kind: "repo" }],
      [{ kind: "folder_added", id: "f", name: "F" }, { kind: "folder", id: "f" }],
      [{ kind: "folder_removed", id: "f", name: "F" }, { kind: "folder", id: "f" }],
      [{ kind: "folder_modified", id: "f", name: "F" }, { kind: "folder", id: "f" }],
      [{ kind: "bundle_added", id: "b", title: "B" }, { kind: "bundle", id: "b" }],
      [{ kind: "bundle_removed", id: "b", title: "B" }, { kind: "bundle", id: "b" }],
      [{ kind: "bundle_modified", id: "b", title: "B" }, { kind: "bundle", id: "b" }],
      [{ kind: "bundle_reordered", id: "b", title: "B" }, { kind: "bundle_order", id: "b" }],
      [{ kind: "item_added", ...item }, { kind: "item", id: "i" }],
      [{ kind: "item_removed", ...item }, { kind: "item", id: "i" }],
      [{ kind: "item_modified", ...item, section: true }, { kind: "item", id: "i" }],
      [{ kind: "item_moved", ...item }, { kind: "item", id: "i" }],
    ];
    for (const [c, want] of cases) expect(changeTarget(c)).toEqual(want);
  });
});

describe("변경 한 줄 되돌리기", () => {
  const REVERT = "저장된 모습으로 되돌리기";
  const pick = () => act(() => useUi.getState().select({ repoKey: LOCAL, kind: "repo", id: LOCAL }));
  const panel = () => screen.getByRole("region", { name: t("pending.head") });
  const itemOf = (text: string) => within(panel()).getByText(text).closest("[role=listitem]") as HTMLElement;

  /** 묶음 "표정"에 AA "기본"(x)을 두고 저장 */
  async function saved() {
    const b = (await mock.edit(LOCAL, { op: "create_bundle", parent: null, title: "표정" })).created!;
    const a = (await mock.edit(LOCAL, { op: "add_aa", bundle: b, after: null, title: "기본", body: "x" })).created!;
    await mock.savePoint(LOCAL, "m");
    await useEdits.getState().load();
    return { b, a };
  }

  it("줄마다 되돌리기 단추가 있고 이름은 \"저장된 모습으로 되돌리기\", 줄의 글로 설명된다", async () => {
    const { b, a } = await saved();
    await edit({ op: "set_body", bundle: b, id: a, body: "y" });
    await edit({ op: "add_aa", bundle: b, after: null, title: "웃음", body: "z" });
    pick();
    render(<PendingPanel />);
    const buttons = within(panel()).getAllByRole("button", { name: REVERT });
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toHaveTextContent(t("pending.revert"));
    expect(buttons.map((x) => x.getAttribute("tabindex"))).not.toContain("-1");
    expect(within(itemOf("수정 · 기본")).getByRole("button", { name: REVERT })).toHaveAccessibleDescription("수정 · 기본");
  });

  it("고친 AA 줄을 되돌리면 줄이 사라지고 본문이 저장된 것, 알림", async () => {
    const { b, a } = await saved();
    await edit({ op: "set_body", bundle: b, id: a, body: "y" });
    pick();
    render(<PendingPanel />);
    await act(async () => { fireEvent.click(within(itemOf("수정 · 기본")).getByRole("button", { name: REVERT })); });
    await settle();
    const e = (await mock.bundle(LOCAL, b)).entries.find((x) => x.id === a)!;
    expect(e.kind === "aa" && e.body).toBe("x");
    expect(within(panel()).queryByText("수정 · 기본")).toBeNull();
    expect(screen.getByText(t("pending.empty"))).toBeInTheDocument();
    expect(useUi.getState().flash).toBe(t("point.reverted"));
  });

  it("두 번 눌러도 한 번만 보낸다", async () => {
    const { b, a } = await saved();
    await edit({ op: "set_body", bundle: b, id: a, body: "y" });
    const spy = vi.spyOn(mock, "restore");
    pick();
    render(<PendingPanel />);
    const button = within(itemOf("수정 · 기본")).getByRole("button", { name: REVERT });
    await act(async () => {
      fireEvent.click(button);
      fireEvent.click(button);
    });
    await settle();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("더한 묶음이 든 새 폴더의 줄을 되돌리면 not_empty 문구가 알림으로 뜨고 줄은 남는다", async () => {
    await saved();
    const folder = (await mock.edit(LOCAL, { op: "create_folder", parent: null, name: "새 칸" })).created!;
    await edit({ op: "create_bundle", parent: folder, title: "든 것" });
    pick();
    render(<PendingPanel />);
    await act(async () => { fireEvent.click(within(itemOf("폴더 추가 · 새 칸")).getByRole("button", { name: REVERT })); });
    await settle();
    expect(useUi.getState().flash).toBe(t("error.not_empty"));
    expect(within(panel()).getByText("폴더 추가 · 새 칸")).toBeInTheDocument();
    expect((await mock.children(LOCAL, null)).folders.some((f) => f.id === folder)).toBe(true);
  });

  it("저장된 부모 폴더가 지금 없는 폴더 줄을 되돌리면 위 폴더를 먼저 되돌리라는 알림이 한 번 뜨고 줄은 남는다", async () => {
    // 저장: 폴더 "위" 안에 폴더 "아래". 그 뒤 "아래"를 맨 위로 옮기고 "위"를 지운다
    const top = (await mock.edit(LOCAL, { op: "create_folder", parent: null, name: "위" })).created!;
    const low = (await mock.edit(LOCAL, { op: "create_folder", parent: top, name: "아래" })).created!;
    await mock.savePoint(LOCAL, "m");
    await useEdits.getState().load();
    await edit({ op: "move_folder", id: low, parent: null });
    await edit({ op: "delete_folder", id: top });
    pick();
    render(<PendingPanel />);
    const flash = vi.spyOn(useUi.getState(), "setFlash");
    await act(async () => { fireEvent.click(within(itemOf("폴더 수정 · 아래")).getByRole("button", { name: REVERT })); });
    await settle();
    expect(useUi.getState().flash).toBe(t("restore.parentGone"));
    expect(flash.mock.calls).toEqual([[t("restore.parentGone")]]);
    expect(within(panel()).getByText("폴더 수정 · 아래")).toBeInTheDocument();
  });

  it("저장된 묶음이 지금 없는 AA 줄을 되돌리면 묶음을 먼저 되살리라는 알림이 한 번 뜨고 줄은 남는다", async () => {
    // 저장: 묶음 "표정"에 "기본". 그 뒤 "기본"을 다른 묶음으로 옮기고 "표정"을 지운다
    const { b, a } = await saved();
    const other = (await mock.edit(LOCAL, { op: "create_bundle", parent: null, title: "옛것" })).created!;
    await edit({ op: "move_entries", from: b, ids: [a], to: other, before: null });
    await edit({ op: "delete_bundle", id: b });
    pick();
    render(<PendingPanel />);
    const flash = vi.spyOn(useUi.getState(), "setFlash");
    await act(async () => { fireEvent.click(within(itemOf("이동 · 기본")).getByRole("button", { name: REVERT })); });
    await settle();
    expect(useUi.getState().flash).toBe(t("restore.bundleGone"));
    expect(flash.mock.calls).toEqual([[t("restore.bundleGone")]]);
    expect(within(panel()).getByText("이동 · 기본")).toBeInTheDocument();
  });

  it("한 줄을 되돌리는 동안 다른 줄의 단추는 aria-disabled이고 초점은 받는다", async () => {
    const { b, a } = await saved();
    await edit({ op: "set_body", bundle: b, id: a, body: "y" });
    await edit({ op: "add_aa", bundle: b, after: null, title: "웃음", body: "z" });
    let release: (() => void) | null = null;
    const real = mock.restore.bind(mock);
    vi.spyOn(mock, "restore").mockImplementation(async (key, op) => {
      await new Promise<void>((r) => { release = r; });
      return real(key, op);
    });
    pick();
    render(<PendingPanel />);
    const mine = within(itemOf("수정 · 기본")).getByRole("button", { name: REVERT });
    const other = () => within(itemOf("추가 · 웃음")).getByRole("button", { name: REVERT });
    await act(async () => { fireEvent.click(mine); });
    expect(other()).toHaveAttribute("aria-disabled", "true");
    expect(mine).not.toHaveAttribute("aria-disabled");
    act(() => other().focus());
    expect(other()).toHaveFocus();
    await act(async () => { release?.(); });
    await settle();
    expect(other()).not.toHaveAttribute("aria-disabled");
  });

  it("200줄을 넘는 줄에는 단추가 없다(그리지 않는다)", () => {
    const changes: ChangeView[] = Array.from({ length: 250 }, (_, i) => ({ kind: "folder_added", id: `f${i}`, name: `폴더${i}` }));
    useEdits.setState({
      pending: { [LOCAL]: { summary: {} as never, changes, bundles: [], canUndo: false, canRedo: false } },
    });
    pick();
    render(<PendingPanel />);
    expect(within(panel()).getAllByRole("button", { name: REVERT })).toHaveLength(200);
  });

  it("고칠 수 없는 저장소(앱 갱신이 필요한 저장소)에는 단추가 없다", async () => {
    const { b, a } = await saved();
    await edit({ op: "set_body", bundle: b, id: a, body: "y" });
    useLibrary.setState((s) => ({ repos: s.repos.map((r) => (r.key === LOCAL ? { ...r, needsAppUpdate: true } : r)) }));
    pick();
    render(<PendingPanel />);
    expect(within(panel()).getByText("수정 · 기본")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: REVERT })).toBeNull();
  });

  it("구독한 저장소에서는 패널이 없고, 저장 지점 만들기 대화상자의 목록에는 단추가 없다", async () => {
    const { b, a } = await saved();
    await edit({ op: "set_body", bundle: b, id: a, body: "y" });
    act(() => useUi.getState().select({ repoKey: SUB, kind: "repo", id: SUB }));
    const { unmount } = render(<PendingPanel />);
    expect(screen.queryByRole("button", { name: REVERT })).toBeNull();
    unmount();
    act(() => useUi.getState().openDialog({ kind: "savePoint", repoKey: LOCAL }));
    render(<DialogHost />);
    const dialog = screen.getByRole("dialog", { name: t("savePoint.title") });
    expect(within(dialog).getByText("수정 · 기본")).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: REVERT })).toBeNull();
  });
});

describe("PendingPanel의 게시한 저장소", () => {
  it("제목과 되돌리기 단추의 문구가 바뀌고, 되돌리면 게시된 모습이 된다", async () => {
    const key = await publishedRepo(mock, { dirty: true });
    await useEdits.getState().load();
    act(() => useUi.getState().select({ repoKey: key, kind: "repo", id: key }));
    render(<PendingPanel />);
    expect(screen.getByRole("region", { name: "게시하지 않은 변경" })).toBeInTheDocument();
    expect(screen.queryByText("저장 지점 이후 변경")).toBeNull();
    const revert = within(screen.getByRole("list")).getByRole("button", { name: "게시된 모습으로 되돌리기" });
    fireEvent.click(revert);
    await settle();
    expect(screen.getByText(t("pending.empty"))).toBeInTheDocument();
    expect((await mock.repos()).find((r) => r.key === key)?.title).not.toBe("바뀐 제목");
  });
});

describe("PendingPanel의 모두 되돌리기", () => {
  const ALL = t("revert.all.local");
  const ALL_PUBLISHED = t("revert.all.published");
  const dirtyLocal = async () => {
    await edit({ op: "set_repo_title", title: "바뀐 제목" });
    act(() => useUi.getState().select({ repoKey: LOCAL, kind: "repo", id: LOCAL }));
  };

  it("고칠 수 있고 변경이 1건 이상일 때만 단추가 보인다", async () => {
    act(() => useUi.getState().select({ repoKey: LOCAL, kind: "repo", id: LOCAL }));
    const { unmount } = render(<PendingPanel />);
    expect(screen.queryByRole("button", { name: ALL })).toBeNull();
    unmount();
    await dirtyLocal();
    const again = render(<PendingPanel />);
    expect(screen.getByRole("button", { name: ALL })).toBeInTheDocument();
    again.unmount();
    useLibrary.setState((s) => ({ repos: s.repos.map((r) => (r.key === LOCAL ? { ...r, needsAppUpdate: true } : r)) }));
    render(<PendingPanel />);
    expect(screen.queryByRole("button", { name: ALL })).toBeNull();
  });

  it("누르면 변경 수를 보이고 확인한 뒤 {kind: point, point: null}을 보낸다", async () => {
    await dirtyLocal();
    const spy = vi.spyOn(mock, "restore");
    render(<><PendingPanel /><DialogHost /></>);
    fireEvent.click(screen.getByRole("button", { name: ALL }));
    expect(spy).not.toHaveBeenCalled();
    expect(screen.getByText(t("revert.confirm.body.local", { n: 1 }))).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: t("revert.confirm.ok") }));
    await vi.waitFor(() => expect(useUi.getState().dialog).toBeNull());
    expect(spy).toHaveBeenCalledWith(LOCAL, { kind: "point", point: null });
    expect(useLibrary.getState().repos.find((r) => r.key === LOCAL)!.pending).toBe(0);
    expect(useUi.getState().flash).toBe(t("revert.done"));
  });

  it("게시한 저장소의 단추와 확인 문구는 게시된 모습을 말한다", async () => {
    const key = await publishedRepo(mock, { dirty: true });
    await useEdits.getState().load();
    act(() => useUi.getState().select({ repoKey: key, kind: "repo", id: key }));
    render(<><PendingPanel /><DialogHost /></>);
    expect(screen.queryByRole("button", { name: ALL })).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: ALL_PUBLISHED })[0]);
    expect(screen.getByText(/^게시하지 않은 변경 \d+건이 사라집니다/)).toBeInTheDocument();
  });
});
