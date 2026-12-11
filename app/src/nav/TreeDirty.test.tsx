import { act, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { createMock, setApiForTests, type MockApi } from "../api";
import { useEdits } from "../state/edits";
import { useLibrary } from "../state/library";
import { useUi } from "../state/ui";
import { DEFAULT_ACCOUNT } from "../api/mockDrawers";
import { accountWorld } from "../test/worlds";
import { Tree } from "./Tree";
import { useTreeData } from "./useTreeData";

const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const tree0 = useTreeData.getState();
const edits0 = useEdits.getState();
const LOCAL = "@local/sample00001";

let mock: MockApi;
beforeEach(async () => {
  mock = createMock(accountWorld());
  setApiForTests(mock);
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  useTreeData.setState(tree0, true);
  useEdits.setState(edits0, true);
  await useLibrary.getState().load();
});

describe("탐색 트리의 노란 표시", () => {
  it("저장 지점 이후 바뀐 로컬 저장소 줄에만 점이 있고, 저장 지점을 만들면 없어진다", async () => {
    render(<Tree onOpen={() => {}} />);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const rows = () => screen.getAllByRole("treeitem").filter((r) => r.getAttribute("aria-level") === "1");
    const dots = () => rows().flatMap((r) => Array.from(r.querySelectorAll("[data-unsaved]")));
    expect(dots()).toHaveLength(0);
    await act(async () => { await useEdits.getState().apply(LOCAL, { op: "create_folder", parent: null, name: "새 폴더" }); });
    expect(dots()).toHaveLength(1);
    expect(within(rows().find((r) => r.querySelector("[data-unsaved]"))!).getByText("내 AA")).toBeInTheDocument();
    await act(async () => { await useEdits.getState().savePoint(LOCAL, "메모"); });
    expect(dots()).toHaveLength(0);
  });
});

describe("게시한 저장소의 표시", () => {
  it("게시하지 않은 변경이 있으면 그 수가 보이고 게시하면 없어진다", async () => {
    const key = "tuna/특수효과";
    mock.signIn(DEFAULT_ACCOUNT);
    await useLibrary.getState().load();
    render(<Tree onOpen={() => {}} />);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const mineRow = () => screen.getAllByRole("treeitem").find((r) => r.getAttribute("aria-level") === "1" && within(r).queryByText("특수효과"))!;
    expect(mineRow().querySelector("[data-unsaved]")).toBeNull();
    await act(async () => { await useEdits.getState().apply(key, { op: "set_repo_title", title: "특수효과 2" }); });
    const row = screen.getAllByRole("treeitem").find((r) => r.getAttribute("aria-level") === "1" && within(r).queryByText("특수효과 2"))!;
    const badge = row.querySelector("[data-unsaved]");
    expect(badge).toHaveAttribute("aria-label", "게시하지 않은 변경 1건");
    await act(async () => { await useEdits.getState().publish(key, "main", "메모"); });
    expect(row.isConnected ? row.querySelector("[data-unsaved]") : null).toBeNull();
    expect(screen.getAllByRole("treeitem").filter((r) => r.querySelector("[data-unsaved]"))).toHaveLength(0);
  });
});
