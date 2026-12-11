import { act, fireEvent, render, screen } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMock, setApiForTests, type MockApi } from "../api";
import { accountWorld } from "../test/worlds";
import { t } from "../i18n";
import { useTreeData } from "../nav/useTreeData";
import { useEdits } from "../state/edits";
import { useLibrary } from "../state/library";
import { useTabs } from "../state/tabs";
import { useUi } from "../state/ui";
import { Properties } from "./Properties";

const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const tabs0 = useTabs.getState();
const edits0 = useEdits.getState();
const LOCAL = "@local/sample00001";
const SUB = "someone/샘플";
let mock: MockApi;
let bundle: string;
let ids: string[]; // a1, 구획, a2, a3

/** BundleTab이 하는 일: 저장소가 바뀌면 묶음을 다시 읽어 캐시에 둔다 */
function Sync({ repoKey, bundleId }: { repoKey: string; bundleId: string }) {
  const version = useLibrary((s) => s.version[repoKey] ?? 0);
  useEffect(() => {
    void mock.bundle(repoKey, bundleId).then((v) => useLibrary.getState().setBundle(repoKey, v));
  }, [repoKey, bundleId, version]);
  return null;
}

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const title = () => screen.getByLabelText(t("props.title")) as HTMLInputElement;
const pick = (id: string, repoKey = LOCAL) =>
  act(() => useUi.getState().select({ repoKey, kind: "aa", id, bundleId: bundle }));
const mountAt = async (id: string) => {
  render(<><Sync repoKey={LOCAL} bundleId={bundle} /><Properties /></>);
  await settle();
  await pick(id);
};
const titleOf = async (id: string) => (await mock.bundle(LOCAL, bundle)).entries.find((e) => e.id === id)?.title ?? null;

const tree0 = useTreeData.getState();

beforeEach(async () => {
  mock = createMock(accountWorld());
  setApiForTests(mock);
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  useTabs.setState(tabs0, true);
  useEdits.setState(edits0, true);
  useTreeData.setState(tree0, true);
  await useLibrary.getState().load();
  bundle = (await mock.edit(LOCAL, { op: "create_bundle", parent: null, title: "시험" })).created!;
  const add = async (op: Parameters<MockApi["edit"]>[1]) => (await mock.edit(LOCAL, op)).created!;
  const a1 = await add({ op: "add_aa", bundle, after: null, title: "하나", body: "1" });
  const s = await add({ op: "add_section", bundle, after: a1, title: "구획" });
  const a2 = await add({ op: "add_aa", bundle, after: s, title: "둘", body: "2" });
  const a3 = await add({ op: "add_aa", bundle, after: a2, title: "셋", body: "3" });
  ids = [a1, s, a2, a3];
  useTabs.getState().pin({ kind: "bundle", repoKey: LOCAL, id: bundle });
  await useLibrary.getState().changed(LOCAL);
});
afterEach(() => vi.restoreAllMocks());

describe("Properties 제목 입력", () => {
  it("로컬 저장소의 AA는 제목이 입력란이고, 구독 저장소는 읽기 전용이다", async () => {
    await mountAt(ids[0]);
    expect(title()).not.toHaveAttribute("readonly");
    await settle();
    // 구독 저장소의 AA
    const view = {
      info: { id: "sb1", title: "구독", parentId: null, tags: [], source: null, aaCount: 1 },
      folders: [],
      entries: [{ kind: "aa" as const, id: "sa1", title: "남의 것", tags: [], body: "x" }],
    };
    act(() => useLibrary.getState().setBundle(SUB, view));
    await act(async () => useUi.getState().select({ repoKey: SUB, kind: "aa", id: "sa1", bundleId: "sb1" }));
    expect(title()).toHaveAttribute("readonly");
  });

  it("Enter: 제목을 반영하고 다음 AA를 골라 그 제목 입력란에 초점을 둔다", async () => {
    await mountAt(ids[0]);
    fireEvent.change(title(), { target: { value: "웃음" } });
    fireEvent.keyDown(title(), { key: "Enter" });
    await settle();
    expect(await titleOf(ids[0])).toBe("웃음");
    // 구획(ids[1])은 건너뛴다
    expect(useUi.getState().selection?.id).toBe(ids[2]);
    expect(title().value).toBe("둘");
    expect(title()).toHaveFocus();
  });

  it("마지막 AA에서 Enter: 반영만 하고 고른 것은 그대로", async () => {
    await mountAt(ids[3]);
    fireEvent.change(title(), { target: { value: "끝" } });
    fireEvent.keyDown(title(), { key: "Enter" });
    await settle();
    expect(await titleOf(ids[3])).toBe("끝");
    expect(useUi.getState().selection?.id).toBe(ids[3]);
    expect(title().value).toBe("끝");
  });

  it("Shift+Tab: 반영하고 앞의 AA로 간다", async () => {
    await mountAt(ids[2]);
    fireEvent.change(title(), { target: { value: "둘째" } });
    fireEvent.keyDown(title(), { key: "Tab", shiftKey: true });
    await settle();
    expect(await titleOf(ids[2])).toBe("둘째");
    expect(useUi.getState().selection?.id).toBe(ids[0]);
    expect(title()).toHaveFocus();
  });

  it("Esc: 입력하던 값을 버리고 편집을 보내지 않는다", async () => {
    await mountAt(ids[0]);
    const edit = vi.spyOn(mock, "edit");
    fireEvent.change(title(), { target: { value: "버릴 값" } });
    fireEvent.keyDown(title(), { key: "Escape" });
    expect(title().value).toBe("하나");
    fireEvent.blur(title());
    await settle();
    expect(edit).not.toHaveBeenCalled();
  });

  it("값을 바꾸지 않고 Enter: 편집은 없고 다음 AA로는 넘어간다", async () => {
    await mountAt(ids[0]);
    const edit = vi.spyOn(mock, "edit");
    fireEvent.keyDown(title(), { key: "Enter" });
    await settle();
    expect(edit).not.toHaveBeenCalled();
    expect(useUi.getState().selection?.id).toBe(ids[2]);
  });

  it("조합 중의 Enter는 아무 일도 하지 않는다", async () => {
    await mountAt(ids[0]);
    const edit = vi.spyOn(mock, "edit");
    fireEvent.change(title(), { target: { value: "ㅇ" } });
    fireEvent.keyDown(title(), { key: "Enter", isComposing: true });
    fireEvent.keyDown(title(), { key: "Tab", keyCode: 229 });
    await settle();
    expect(edit).not.toHaveBeenCalled();
    expect(useUi.getState().selection?.id).toBe(ids[0]);
  });

  it("제목을 지우고 Enter: 제목 없음", async () => {
    await mountAt(ids[0]);
    fireEvent.change(title(), { target: { value: "  " } });
    fireEvent.keyDown(title(), { key: "Enter" });
    await settle();
    expect(await titleOf(ids[0])).toBeNull();
  });

  it("초점을 잃으면 반영한다", async () => {
    await mountAt(ids[0]);
    fireEvent.change(title(), { target: { value: "바깥" } });
    fireEvent.blur(title());
    await settle();
    expect(await titleOf(ids[0])).toBe("바깥");
  });

  it("반영이 실패하면 고른 것이 넘어가지 않고 입력한 값이 남는다", async () => {
    await mountAt(ids[0]);
    vi.spyOn(mock, "edit").mockRejectedValue({ code: "internal" });
    fireEvent.change(title(), { target: { value: "실패" } });
    fireEvent.keyDown(title(), { key: "Enter" });
    await settle();
    expect(useUi.getState().selection?.id).toBe(ids[0]);
    expect(title().value).toBe("실패");
  });

  it("입력 중이 아니면 밖의 변화(실행 취소)가 반영된다", async () => {
    await mountAt(ids[0]);
    await act(async () => { await useEdits.getState().apply(LOCAL, { op: "set_entry_title", bundle, id: ids[0], title: "밖" }); });
    await settle();
    expect(title().value).toBe("밖");
    await act(async () => { await useEdits.getState().undo(LOCAL); });
    await settle();
    expect(title().value).toBe("하나");
  });

  it("태그는 로컬 저장소에서도 입력란이 아니다", async () => {
    await mountAt(ids[0]);
    expect(screen.getByRole("list", { name: t("props.tags") })).toBeInTheDocument();
    expect(screen.queryByLabelText(t("props.tags"), { selector: "input" })).toBeNull();
  });

  it("묶음: 제목을 고치고 Enter, 비우면 저장된 이름으로 되돌린다", async () => {
    render(<><Sync repoKey={LOCAL} bundleId={bundle} /><Properties /></>);
    await settle();
    fireEvent.change(title(), { target: { value: "새 이름" } });
    fireEvent.keyDown(title(), { key: "Enter" });
    await settle();
    expect((await mock.bundle(LOCAL, bundle)).info.title).toBe("새 이름");
    fireEvent.change(title(), { target: { value: "" } });
    fireEvent.keyDown(title(), { key: "Enter" });
    await settle();
    expect(title().value).toBe("새 이름");
  });

  it("저장소: 제목을 고친다", async () => {
    act(() => useUi.getState().select({ repoKey: LOCAL, kind: "repo", id: LOCAL }));
    render(<Properties />);
    fireEvent.change(title(), { target: { value: "내 서고" } });
    fireEvent.keyDown(title(), { key: "Enter" });
    await settle();
    expect(useLibrary.getState().repos.find((r) => r.key === LOCAL)?.title).toBe("내 서고");
  });

  it("마지막 AA의 Tab과 처음 AA의 Shift+Tab은 막지 않고 반영한다", async () => {
    await mountAt(ids[3]);
    fireEvent.change(title(), { target: { value: "끝2" } });
    expect(fireEvent.keyDown(title(), { key: "Tab" })).toBe(true);
    fireEvent.blur(title());
    await settle();
    expect(await titleOf(ids[3])).toBe("끝2");
    await pick(ids[0]);
    expect(fireEvent.keyDown(title(), { key: "Tab", shiftKey: true })).toBe(true);
    expect(useUi.getState().selection?.id).toBe(ids[0]);
  });

  it("이웃이 있는 Tab은 막는다", async () => {
    await mountAt(ids[0]);
    const edit = vi.spyOn(mock, "edit");
    fireEvent.change(title(), { target: { value: "이웃" } });
    expect(fireEvent.keyDown(title(), { key: "Tab" })).toBe(false);
    await settle();
    expect(edit).toHaveBeenCalledTimes(1);
  });

  it("제목 없는 AA에 공백만 넣고 Enter: 편집을 보내지 않는다", async () => {
    await mock.edit(LOCAL, { op: "set_entry_title", bundle, id: ids[0], title: null });
    await useLibrary.getState().changed(LOCAL);
    await mountAt(ids[0]);
    const edit = vi.spyOn(mock, "edit");
    fireEvent.change(title(), { target: { value: "   " } });
    fireEvent.keyDown(title(), { key: "Enter" });
    await settle();
    expect(edit).not.toHaveBeenCalled();
  });

  it("묶음에서 다른 묶음으로 바뀌면 입력하던 값이 따라가지 않는다", async () => {
    render(<><Sync repoKey={LOCAL} bundleId={bundle} /><Properties /></>);
    await settle();
    fireEvent.change(title(), { target: { value: "임시" } });
    const other = (await mock.edit(LOCAL, { op: "create_bundle", parent: null, title: "다른" })).created!;
    await useLibrary.getState().changed(LOCAL);
    await act(async () => useTabs.getState().pin({ kind: "bundle", repoKey: LOCAL, id: other }));
    act(() => useLibrary.getState().setBundle(LOCAL, { info: { id: other, title: "다른", parentId: null, tags: [], source: null, aaCount: 0 }, folders: [], entries: [] }));
    expect(title().value).toBe("다른");
  });

  it("폴더: 비우고 Enter하면 저장된 이름으로 되돌린다", async () => {
    const folder = (await mock.children(LOCAL, null)).folders[0];
    // 폴더 이름은 트리가 읽어 둔 것에서 찾는다
    await act(async () => useTreeData.getState().reveal(LOCAL, []));
    await settle();
    act(() => useUi.getState().select({ repoKey: LOCAL, kind: "folder", id: folder.id }));
    render(<Properties />);
    await settle();
    const before = title().value;
    expect(before).toBe(folder.name);
    fireEvent.change(title(), { target: { value: "" } });
    fireEvent.keyDown(title(), { key: "Enter" });
    await settle();
    expect(title().value).toBe(before);
  });

  it("저장소: 비우고 Enter하면 저장된 이름으로 되돌린다", async () => {
    act(() => useUi.getState().select({ repoKey: LOCAL, kind: "repo", id: LOCAL }));
    render(<Properties />);
    await settle();
    const before = title().value;
    expect(before).toBe(useLibrary.getState().repos.find((r) => r.key === LOCAL)?.title);
    fireEvent.change(title(), { target: { value: "" } });
    fireEvent.keyDown(title(), { key: "Enter" });
    await settle();
    expect(title().value).toBe(before);
  });
});

describe("Properties 로컬 저장소", () => {
  it("저장소 속성에 주소와 새로고침 줄이 없다", async () => {
    act(() => useUi.getState().select({ repoKey: LOCAL, kind: "repo", id: LOCAL }));
    render(<Properties />);
    await settle();
    expect(screen.queryByLabelText(t("props.address"))).toBeNull();
    expect(screen.queryByText(t("props.refreshed"))).toBeNull();
  });
});
