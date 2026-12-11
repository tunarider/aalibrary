import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMock, setApiForTests, type MockApi } from "../api";
import { DialogHost } from "../actions/DialogHost";
import { useEdits } from "../state/edits";
import { useLibrary } from "../state/library";
import { useTabs } from "../state/tabs";
import { useUi } from "../state/ui";
import type { Carry } from "./plan";
import { accountWorld } from "../test/worlds";

const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const edits0 = useEdits.getState();
const tabs0 = useTabs.getState();
const SUB = "someone/샘플";
const LOCAL = "@local/sample00001";
let mock: MockApi;

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const row = (name: string | RegExp) => screen.getByRole("treeitem", { name });
const hasRow = (name: string | RegExp) => screen.queryByRole("treeitem", { name }) !== null;
const tree = () => screen.getByRole("tree");

/** 대화상자를 열고 그린다 */
async function open(carry: Carry, mode: "copy" | "move", label = "항목") {
  useUi.getState().openDialog({ kind: "place", carry, label, mode });
  render(<DialogHost />);
  await settle();
}
const subBundle = async () => (await mock.children(SUB, null)).bundles[0];
const subAa = async () => {
  const folder = (await mock.children(SUB, null)).folders.find((f) => f.name === "やる夫系")!;
  const sub = (await mock.children(SUB, folder.id)).folders[0];
  const bundle = (await mock.children(SUB, sub.id)).bundles[0];
  const entries = (await mock.bundle(SUB, bundle.id)).entries.filter((e) => e.kind === "aa");
  return { bundle, ids: entries.map((e) => e.id) };
};
const localBundle = async () => {
  const folder = (await mock.children(LOCAL, null)).folders[0];
  const bundle = (await mock.children(LOCAL, folder.id)).bundles[0];
  return { folder, bundle, ids: (await mock.bundle(LOCAL, bundle.id)).entries.filter((e) => e.kind === "aa").map((e) => e.id) };
};

beforeEach(async () => {
  mock = createMock(accountWorld());
  setApiForTests(mock);
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  useEdits.setState(edits0, true);
  useTabs.setState(tabs0, true);
  await useLibrary.getState().load();
});

describe("PlaceDialog 자식을 읽지 못할 때", () => {
  it("펼치기가 실패하면 오류가 보이고 줄은 접힌 채다. 다른 줄을 고르면 오류가 사라지고 거절 이유가 보인다", async () => {
    const other = await useEdits.getState().createLocal("다른 저장소");
    const { bundle, ids } = await subAa();
    await open({ repoKey: SUB, kind: "entries", bundleId: bundle.id, ids: [ids[0]] }, "copy", "AA");
    vi.spyOn(mock, "children").mockRejectedValueOnce({ code: "network" });
    await userEvent.click(row("내 AA"));
    await userEvent.keyboard("{ArrowRight}");
    await settle();
    expect(screen.getByRole("status")).toHaveTextContent("인터넷에 연결할 수 없습니다");
    expect(row("내 AA")).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(row(other.title));
    expect(screen.getByRole("status")).toHaveTextContent("AA는 묶음 안에만 놓을 수 있습니다");
    await userEvent.click(row("내 AA"));
    await userEvent.keyboard("{ArrowRight}");
    await settle();
    expect(row("내 AA")).toHaveAttribute("aria-expanded", "true");
  });
});

describe("PlaceDialog 담기", () => {
  it("구독의 묶음이면 줄에 '내 AA'만 있고 구독 저장소와 묶음 줄은 없다. 머리와 버튼이 정해진 문구다", async () => {
    const b = await subBundle();
    await open({ repoKey: SUB, kind: "bundle", id: b.id }, "copy", "未分類");
    expect(screen.getByRole("dialog", { name: "'未分類'(을)를 담을 곳" })).toBeInTheDocument();
    expect(hasRow("내 AA")).toBe(true);
    expect(hasRow("샘플 서고")).toBe(false);
    await userEvent.click(row("내 AA"));
    await userEvent.keyboard("{ArrowRight}");
    await settle();
    expect(hasRow("연습")).toBe(true);
    expect(hasRow("메모")).toBe(false);
    expect(screen.getByRole("button", { name: "담기" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "취소" })).toBeInTheDocument();
  });

  it("받침 있는 이름은 '을'로 이어진다", async () => {
    const b = await subBundle();
    await open({ repoKey: SUB, kind: "bundle", id: b.id }, "copy", "묶음");
    expect(screen.getByRole("dialog", { name: "'묶음'을 담을 곳" })).toBeInTheDocument();
  });

  it("'내 AA'를 고르고 담으면 최상위에 그 묶음이 생기고 닫히고 알림이 뜬다", async () => {
    const b = await subBundle();
    await open({ repoKey: SUB, kind: "bundle", id: b.id }, "copy", b.title);
    await userEvent.click(row("내 AA"));
    await userEvent.click(screen.getByRole("button", { name: "담기" }));
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect((await mock.children(LOCAL, null)).bundles.map((x) => x.title)).toEqual([b.title]);
    expect(useUi.getState().flash).toBe("복사했습니다");
  });

  it("폴더를 펼쳐 그 안을 고르고 담으면 그 폴더 안에 있다", async () => {
    const { folder } = await localBundle();
    await useEdits.getState().apply(LOCAL, { op: "create_folder", parent: folder.id, name: "하위" });
    const b = await subBundle();
    await open({ repoKey: SUB, kind: "bundle", id: b.id }, "copy", b.title);
    await userEvent.click(row("내 AA"));
    await userEvent.keyboard("{ArrowRight}");
    await settle();
    await userEvent.click(row("연습"));
    await userEvent.keyboard("{ArrowRight}");
    await settle();
    await userEvent.click(row("하위"));
    await userEvent.click(screen.getByRole("button", { name: "담기" }));
    await settle();
    const inside = (await mock.children(LOCAL, (await mock.children(LOCAL, folder.id)).folders[0].id)).bundles;
    expect(inside.map((x) => x.title)).toEqual([b.title]);
  });

  it("구독의 AA이면 묶음 줄이 보이고, 저장소 줄을 고르면 버튼이 꺼지고 이유가 보인다", async () => {
    const { bundle, ids } = await subAa();
    await open({ repoKey: SUB, kind: "entries", bundleId: bundle.id, ids: [ids[0]] }, "copy", "AA");
    await userEvent.click(row("내 AA"));
    await userEvent.keyboard("{ArrowRight}");
    await settle();
    await userEvent.click(row("연습"));
    await userEvent.keyboard("{ArrowRight}");
    await settle();
    expect(hasRow("메모")).toBe(true);
    await userEvent.click(row("내 AA"));
    expect(screen.getByRole("button", { name: "담기" })).toBeDisabled();
    expect(screen.getByText("AA는 묶음 안에만 놓을 수 있습니다")).toBeInTheDocument();
  });

  it("묶음 줄을 고르고 Enter를 누르면 그 묶음의 맨 끝에 AA가 있다", async () => {
    const { bundle, ids } = await subAa();
    const { bundle: memo } = await localBundle();
    const before = (await mock.bundle(LOCAL, memo.id)).entries.length;
    await open({ repoKey: SUB, kind: "entries", bundleId: bundle.id, ids: [ids[0]] }, "copy", "AA");
    await userEvent.click(row("내 AA"));
    await userEvent.keyboard("{ArrowRight}{ArrowDown}{ArrowRight}{ArrowDown}");
    await settle();
    expect(row("메모")).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{Enter}");
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
    const after = (await mock.bundle(LOCAL, memo.id)).entries;
    expect(after).toHaveLength(before + 1);
    const src = (await mock.bundle(SUB, bundle.id)).entries[0];
    const last = after[after.length - 1];
    expect(last.kind === "aa" && src.kind === "aa" && last.body === src.body).toBe(true);
  });

  it("한 번 담은 뒤 다른 AA로 다시 열면 같은 묶음이 고른 채로 열려 있고 Enter 한 번으로 끝난다", async () => {
    const { bundle, ids } = await subAa();
    const { bundle: memo } = await localBundle();
    const before = (await mock.bundle(LOCAL, memo.id)).entries.length;
    await open({ repoKey: SUB, kind: "entries", bundleId: bundle.id, ids: [ids[0]] }, "copy", "AA");
    await userEvent.click(row("내 AA"));
    await userEvent.keyboard("{ArrowRight}{ArrowDown}{ArrowRight}{ArrowDown}{Enter}");
    await settle();
    expect(useUi.getState().lastPlace).toMatchObject({ repoKey: LOCAL, kind: "bundle", id: memo.id });

    act(() => useUi.getState().openDialog({ kind: "place", carry: { repoKey: SUB, kind: "entries", bundleId: bundle.id, ids: [ids[1]] }, label: "AA2", mode: "copy" }));
    await settle();
    expect(row("메모")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("button", { name: "담기" })).toBeEnabled();
    await userEvent.keyboard("{Enter}");
    await settle();
    expect((await mock.bundle(LOCAL, memo.id)).entries).toHaveLength(before + 2);
  });

  it("놓을 수 없는 곳을 lastPlace가 가리키면 고른 것 없이 열린다", async () => {
    const b = await subBundle();
    useUi.getState().setLastPlace({ repoKey: LOCAL, kind: "folder", id: "없는폴더", path: ["없는폴더"] });
    await open({ repoKey: SUB, kind: "bundle", id: b.id }, "copy", b.title);
    expect(screen.getByRole("button", { name: "담기" })).toBeDisabled();
  });

  it("실패하면 대화상자가 남아 있다", async () => {
    const b = await subBundle();
    await open({ repoKey: SUB, kind: "bundle", id: b.id }, "copy", b.title);
    await userEvent.click(row("내 AA"));
    mock.failNext("copy", { code: "network" });
    await userEvent.click(screen.getByRole("button", { name: "담기" }));
    await settle();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "담기" })).toBeEnabled();
    expect(useUi.getState().lastPlace).toBeNull();
  });
});

describe("PlaceDialog 옮기기", () => {
  it("든 것의 저장소만 보이고 폴더를 자기 안으로는 옮길 수 없다", async () => {
    await useEdits.getState().createLocal("다른 저장소");
    await useEdits.getState().apply(LOCAL, { op: "create_folder", parent: null, name: "가" });
    const a = (await mock.children(LOCAL, null)).folders.find((f) => f.name === "가")!;
    await useEdits.getState().apply(LOCAL, { op: "create_folder", parent: a.id, name: "나" });
    await open({ repoKey: LOCAL, kind: "folder", id: a.id }, "move", "가");
    expect(screen.getByRole("dialog", { name: "'가'를 옮길 곳" })).toBeInTheDocument();
    expect(hasRow("내 AA")).toBe(true);
    expect(hasRow("다른 저장소")).toBe(false);
    await userEvent.click(row("내 AA"));
    await userEvent.keyboard("{ArrowRight}");
    await settle();
    await userEvent.click(row("가"));
    await userEvent.keyboard("{ArrowRight}");
    await settle();
    await userEvent.click(row("나"));
    expect(screen.getByRole("button", { name: "옮기기" })).toBeDisabled();
    expect(screen.getByText("폴더를 자기 안으로 옮길 수 없습니다")).toBeInTheDocument();
  });

  it("묶음을 폴더로 옮기면 ID는 그대로이고 parentId가 바뀐다", async () => {
    const { bundle, folder } = await localBundle();
    await useEdits.getState().apply(LOCAL, { op: "create_folder", parent: null, name: "대상" });
    const target = (await mock.children(LOCAL, null)).folders.find((f) => f.name === "대상")!;
    await open({ repoKey: LOCAL, kind: "bundle", id: bundle.id }, "move", bundle.title);
    await userEvent.click(row("내 AA"));
    await userEvent.keyboard("{ArrowRight}");
    await settle();
    await userEvent.click(row("대상"));
    await userEvent.click(screen.getByRole("button", { name: "옮기기" }));
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
    const moved = (await mock.children(LOCAL, target.id)).bundles;
    expect(moved.map((b) => b.id)).toEqual([bundle.id]);
    expect(moved[0].parentId).toBe(target.id);
    expect((await mock.children(LOCAL, folder.id)).bundles).toHaveLength(0);
    expect(useUi.getState().flash).toBe("옮겼습니다");
  });
});

describe("PlaceDialog 키보드", () => {
  it("열리면 초점이 트리에 있고, 위아래로 줄을 옮기고, 왼쪽은 접거나 윗줄로 간다", async () => {
    const b = await subBundle();
    await open({ repoKey: SUB, kind: "bundle", id: b.id }, "copy", b.title);
    expect(tree()).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    expect(row("내 AA")).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{ArrowRight}");
    await settle();
    expect(row("내 AA")).toHaveAttribute("aria-expanded", "true");
    await userEvent.keyboard("{ArrowDown}");
    expect(row("연습")).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{ArrowLeft}");
    expect(row("내 AA")).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{ArrowLeft}");
    expect(row("내 AA")).toHaveAttribute("aria-expanded", "false");
    expect(hasRow("연습")).toBe(false);
  });

  it("Esc는 닫고 취소 단추도 닫는다", async () => {
    const b = await subBundle();
    await open({ repoKey: SUB, kind: "bundle", id: b.id }, "copy", b.title);
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(async () => useUi.getState().openDialog({ kind: "place", carry: { repoKey: SUB, kind: "bundle", id: b.id }, label: "x", mode: "copy" }));
    await userEvent.click(screen.getByRole("button", { name: "취소" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("조합 중의 Enter는 실행하지 않는다", async () => {
    const b = await subBundle();
    await open({ repoKey: SUB, kind: "bundle", id: b.id }, "copy", b.title);
    await userEvent.click(row("내 AA"));
    fireEvent.keyDown(tree(), { key: "Enter", isComposing: true });
    fireEvent.keyDown(tree(), { key: "Enter", keyCode: 229 });
    await settle();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect((await mock.children(LOCAL, null)).bundles).toHaveLength(0);
  });
});
