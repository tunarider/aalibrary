import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { createMock, setApiForTests, type MockApi } from "../api";
import { DialogHost } from "../actions/DialogHost";
import { useEdits } from "../state/edits";
import { useLibrary } from "../state/library";
import { useUi } from "../state/ui";
import { Tree } from "./Tree";
import { useTreeData } from "./useTreeData";

const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const tree0 = useTreeData.getState();
const edits0 = useEdits.getState();
let mock: MockApi;

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

beforeEach(async () => {
  mock = createMock({ repos: [] });
  setApiForTests(mock);
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  useTreeData.setState(tree0, true);
  useEdits.setState(edits0, true);
  await useLibrary.getState().load();
  useUi.getState().openDialog({ kind: "newRepo" });
});

describe("NewRepoDialog", () => {
  it("제목 입력란, 안내 한 줄, 만들기와 취소가 있고 초점은 입력란에 있다", () => {
    render(<DialogHost />);
    expect(screen.getByRole("dialog", { name: "새 저장소 만들기" })).toBeInTheDocument();
    expect(screen.getByLabelText("저장소 이름")).toHaveFocus();
    expect(screen.getByText("이 컴퓨터에만 저장됩니다. 나중에 공개할 수 있습니다")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "취소" })).toBeInTheDocument();
  });

  it("빈 이름이면 만들기 버튼이 꺼져 있다", async () => {
    render(<DialogHost />);
    const submit = screen.getByRole("button", { name: "만들기" });
    expect(submit).toBeDisabled();
    await userEvent.type(screen.getByLabelText("저장소 이름"), "   ");
    expect(submit).toBeDisabled();
    await userEvent.type(screen.getByLabelText("저장소 이름"), "서고");
    expect(submit).toBeEnabled();
  });

  it("만들면 트리에 그 저장소가 보이고, 펼쳐져 있고, 고른 상태다", async () => {
    render(<><Tree onOpen={() => {}} /><DialogHost /></>);
    await settle();
    await userEvent.type(screen.getByLabelText("저장소 이름"), "  내 서고 {Enter}");
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
    // 저장소는 구역 머리줄 없이 한 목록이다
    expect(screen.queryByText("내 저장소")).toBeNull();
    const row = screen.getByRole("treeitem", { name: /내 서고/ });
    expect(row).toHaveAttribute("aria-expanded", "true");
    expect(row).toHaveAttribute("aria-selected", "true");
    expect(useUi.getState().selection).toMatchObject({ kind: "repo", repoKey: useLibrary.getState().repos[0].key });
  });

  it("조합 중의 Enter는 폼을 보내지 않는다", async () => {
    render(<DialogHost />);
    const input = screen.getByLabelText("저장소 이름");
    fireEvent.change(input, { target: { value: "서고" } });
    expect(fireEvent.keyDown(input, { key: "Enter", isComposing: true })).toBe(false);
    expect(fireEvent.keyDown(input, { key: "Enter", keyCode: 229 })).toBe(false);
    await settle();
    expect(useLibrary.getState().repos).toHaveLength(0);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("실패하면 창이 열려 있고 오류가 보인다", async () => {
    mock.failNext("createLocal", { code: "invalid_name" });
    render(<DialogHost />);
    await userEvent.type(screen.getByLabelText("저장소 이름"), "서고{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("이름을 한 글자 이상");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});

describe("저장소 삭제 확인", () => {
  it("되돌릴 수 없다고 알리고 확인하면 저장소가 사라진다", async () => {
    const repo = await useEdits.getState().createLocal("지울 서고");
    useUi.getState().openDialog({ kind: "confirmDeleteRepo", repoKey: repo.key });
    render(<><Tree onOpen={() => {}} /><DialogHost /></>);
    await settle();
    expect(screen.getByRole("dialog")).toHaveTextContent("저장소 '지울 서고'를 이 컴퓨터에서 지웁니다. 되돌릴 수 없습니다");
    expect(screen.getByRole("button", { name: "취소" })).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "저장소 삭제" }));
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(useLibrary.getState().repos.some((r) => r.key === repo.key)).toBe(false);
  });
});
