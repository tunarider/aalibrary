import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMock, setApiForTests, type MockApi, type RepoInfo } from "../api";
import { useLibrary } from "../state/library";
import { AddRepoDialog } from "./AddRepoDialog";
import { useTreeData } from "./useTreeData";

const lib0 = useLibrary.getState();
const tree0 = useTreeData.getState();
let mock: MockApi;

beforeEach(async () => {
  mock = createMock();
  setApiForTests(mock);
  useLibrary.setState(lib0, true);
  useTreeData.setState(tree0, true);
  await useLibrary.getState().load();
});

describe("AddRepoDialog", () => {
  it("모달 대화상자이고 제목으로 이름이 붙고 입력란에 초점이 간다", () => {
    render(<AddRepoDialog onClose={() => {}} />);
    const dlg = screen.getByRole("dialog", { name: "저장소 주소 등록" });
    expect(dlg).toHaveAttribute("aria-modal", "true");
    expect(screen.getByLabelText("저장소 주소")).toHaveFocus();
  });

  it("조합 중의 Enter는 폼을 보내지 않는다", async () => {
    render(<AddRepoDialog onClose={() => {}} />);
    const input = screen.getByLabelText("저장소 주소");
    fireEvent.change(input, { target: { value: "new/lib" } });
    expect(fireEvent.keyDown(input, { key: "Enter", isComposing: true })).toBe(false);
    expect(fireEvent.keyDown(input, { key: "Enter", keyCode: 229 })).toBe(false);
    await act(async () => {});
    expect((await mock.repos()).some((r) => r.key === "new/lib")).toBe(false);
  });

  it("빈 주소로 구독하면 오류 문구가 보이고 대화상자가 남는다", async () => {
    const onClose = vi.fn();
    render(<AddRepoDialog onClose={onClose} />);
    await userEvent.click(screen.getByRole("button", { name: "구독" }));
    expect(await screen.findByText("주소를 다시 확인해 주세요")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByLabelText("저장소 주소")).toHaveAttribute("aria-invalid", "true");
  });

  it("이미 있거나 없는 저장소의 오류도 입력란 아래에 보인다", async () => {
    render(<AddRepoDialog onClose={() => {}} />);
    await userEvent.type(screen.getByLabelText("저장소 주소"), "x/y{Enter}");
    expect(await screen.findByText("저장소를 찾을 수 없거나 공개되어 있지 않습니다")).toBeInTheDocument();
  });

  it("받는 동안 구독 버튼이 잠기고 진행 문구가 보이며 Esc와 취소도 막힌다", async () => {
    let release!: (r: RepoInfo) => void;
    const created: RepoInfo = { ...(await mock.repos())[0], key: "a/b", owner: "a", name: "b", title: "b" };
    vi.spyOn(mock, "subscribe").mockImplementation(() => new Promise<RepoInfo>((r) => (release = r)));
    const onClose = vi.fn();
    render(<AddRepoDialog onClose={onClose} />);
    await userEvent.type(screen.getByLabelText("저장소 주소"), "a/b");
    await userEvent.click(screen.getByRole("button", { name: "구독" }));
    expect(screen.getByRole("button", { name: "받아 오는 중…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "취소" })).toBeDisabled();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => release(created));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("성공하면 주소를 다듬어 구독하고, 닫고, 그 저장소를 펼친다", async () => {
    const onClose = vi.fn();
    const spy = vi.spyOn(mock, "subscribe");
    render(<AddRepoDialog onClose={onClose} />);
    await userEvent.type(screen.getByLabelText("저장소 주소"), "  new/lib  {Enter}");
    await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(spy).toHaveBeenCalledWith("new/lib");
    expect(useLibrary.getState().repos.some((r) => r.key === "new/lib")).toBe(true);
    expect(useTreeData.getState().expanded.has("repo:new/lib")).toBe(true);
  });

  it("Esc와 취소로 닫는다", async () => {
    const onClose = vi.fn();
    render(<AddRepoDialog onClose={onClose} />);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole("button", { name: "취소" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("닫히면 초점이 열었던 곳으로 돌아간다", () => {
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    const { unmount } = render(<AddRepoDialog onClose={() => {}} />);
    expect(opener).not.toHaveFocus();
    unmount();
    expect(opener).toHaveFocus();
    opener.remove();
  });

  it("초점이 body에 있어도 Esc로 닫는다", () => {
    const onClose = vi.fn();
    render(<AddRepoDialog onClose={onClose} />);
    (document.activeElement as HTMLElement).blur();
    expect(document.body).toHaveFocus();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("초점이 body에 있어도 Tab은 대화상자 안으로 들어온다", () => {
    render(<AddRepoDialog onClose={() => {}} />);
    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(document.body, { key: "Tab" });
    expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(true);
    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(document.body, { key: "Tab", shiftKey: true });
    expect(screen.getByRole("button", { name: "구독" })).toHaveFocus();
  });

  it("닫힌 뒤에는 키를 더 듣지 않는다", () => {
    const onClose = vi.fn();
    const { unmount } = render(<AddRepoDialog onClose={onClose} />);
    unmount();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("연 곳이 사라졌으면 닫을 때 트리로 초점을 옮긴다", () => {
    const tree = document.createElement("div");
    tree.setAttribute("role", "tree");
    tree.tabIndex = -1;
    const opener = document.createElement("button");
    document.body.append(tree, opener);
    opener.focus();
    const { unmount } = render(<AddRepoDialog onClose={() => {}} />);
    opener.remove();
    unmount();
    expect(tree).toHaveFocus();
    tree.remove();
  });
});
