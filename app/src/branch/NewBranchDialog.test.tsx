import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMock, setApiForTests, type MockApi } from "../api";
import { DialogHost } from "../actions/DialogHost";
import { useLibrary } from "../state/library";
import { useUi } from "../state/ui";
import { accountWorld } from "../test/worlds";
import { createBranch } from "./switchBranch";

vi.mock("./switchBranch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./switchBranch")>()),
  createBranch: vi.fn(async () => true),
}));

const LOCAL = "@local/sample00001";
const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
let mock: MockApi;
const made = vi.mocked(createBranch);

beforeEach(async () => {
  mock = createMock(accountWorld());
  setApiForTests(mock);
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  made.mockReset();
  made.mockResolvedValue(true);
  await useLibrary.getState().load();
});

const open = (moveChanges = false) => {
  act(() => useUi.getState().openDialog({ kind: "newBranch", repoKey: LOCAL, moveChanges }));
  render(<DialogHost />);
};
const name = () => screen.getByLabelText("브랜치 이름");
const submit = () => screen.getByRole("button", { name: "만들고 바꾸기" });
const moveBox = () => screen.queryByRole("checkbox", { name: "게시하지 않은 변경을 새 브랜치로 옮기기" });

async function makeDirty() {
  const practice = (await mock.children(LOCAL, null)).folders[0].id;
  await mock.edit(LOCAL, { op: "rename_folder", id: practice, name: "연습 2" });
  await useLibrary.getState().load();
}

describe("NewBranchDialog", () => {
  it("이름을 받아 createBranch(key, name, false)를 부른다", async () => {
    open();
    expect(screen.getByRole("dialog", { name: "새 브랜치" })).toBeInTheDocument();
    expect(name()).toHaveFocus();
    expect(submit()).toBeDisabled();
    await userEvent.type(name(), "새-캐릭터");
    await userEvent.click(submit());
    expect(made).toHaveBeenCalledWith(LOCAL, "새-캐릭터", false);
    expect(useUi.getState().dialog).toBeNull();
  });

  it("기본 브랜치가 아닐 때만 그 브랜치에서 고친 것도 들어간다는 문장이 보인다", async () => {
    open();
    expect(screen.queryByText(/에서 고친 것도 새 브랜치에 들어갑니다/)).toBeNull();
    cleanup();
    useLibrary.setState((s) => ({ repos: s.repos.map((r) => (r.key === LOCAL ? { ...r, branch: "수정-중", defaultBranch: "main" } : r)) }));
    open();
    expect(screen.getByText(/수정-중에서 고친 것도 새 브랜치에 들어갑니다/)).toBeInTheDocument();
  });

  it("변경이 없으면 옮기기 체크가 보이지 않는다", () => {
    open();
    expect(moveBox()).toBeNull();
  });

  it("변경이 있으면 옮기기 체크가 꺼진 채 보이고, 켜면 옮긴다", async () => {
    await makeDirty();
    open();
    expect(moveBox()).not.toBeChecked();
    await userEvent.click(moveBox()!);
    await userEvent.type(name(), "옮김");
    fireEvent.submit(name().closest("form")!);
    await vi.waitFor(() => expect(made).toHaveBeenCalledWith(LOCAL, "옮김", true));
  });

  it("변경을 새 브랜치로 옮기기로 열면 체크가 켜져 있다", async () => {
    await makeDirty();
    open(true);
    expect(moveBox()).toBeChecked();
  });

  it("branch_exists를 입력 아래에 보이고 닫히지 않는다", async () => {
    made.mockRejectedValueOnce({ code: "branch_exists" });
    open();
    await userEvent.type(name(), "main");
    await userEvent.click(submit());
    expect(await screen.findByRole("alert")).toHaveTextContent("같은 이름의 브랜치가 이미 있습니다");
    expect(name()).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("dialog", { name: "새 브랜치" })).toBeInTheDocument();
    expect(useUi.getState().dialog).not.toBeNull();
  });

  it("invalid_branch_name을 입력 아래에 보이고 닫히지 않는다. 고쳐 치면 오류가 사라진다", async () => {
    made.mockRejectedValueOnce({ code: "invalid_branch_name" });
    open();
    await userEvent.type(name(), "a..b");
    await userEvent.click(submit());
    expect(await screen.findByRole("alert")).toHaveTextContent("브랜치 이름으로 쓸 수 없습니다. 빈칸, '..', 특수 문자 없이 넣어 주세요");
    expect(useUi.getState().dialog).not.toBeNull();
    await userEvent.type(name(), "c");
    expect(screen.getByRole("alert")).toHaveTextContent("");
  });

  it("본문 물음에서 취소해 만들지 않았으면 창을 그대로 둔다", async () => {
    made.mockResolvedValueOnce(false);
    open();
    await userEvent.type(name(), "x");
    await userEvent.click(submit());
    await vi.waitFor(() => expect(submit()).not.toBeDisabled());
    expect(useUi.getState().dialog?.kind).toBe("newBranch");
  });

  it("취소를 누르면 만들지 않고 닫는다", async () => {
    open();
    await userEvent.click(screen.getByRole("button", { name: "취소" }));
    expect(made).not.toHaveBeenCalled();
    expect(useUi.getState().dialog).toBeNull();
  });
});
