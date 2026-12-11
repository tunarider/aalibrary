import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { createMock, setApiForTests } from "../api";
import { useLibrary } from "../state/library";
import { DialogHost } from "../actions/DialogHost";
import { useUi } from "../state/ui";
import { NavPanel } from "./NavPanel";
import { useTreeData } from "./useTreeData";

const lib0 = useLibrary.getState();
const ui0 = useUi.getState();
const tree0 = useTreeData.getState();

async function mount(seed: "full" | "empty") {
  setApiForTests(
    createMock(seed === "empty" ? { repos: [] } : undefined),
  );
  useLibrary.setState(lib0, true);
  useUi.setState(ui0, true);
  useTreeData.setState(tree0, true);
  await useLibrary.getState().load();
  render(<><NavPanel onOpen={() => {}} /><DialogHost /></>);
}

beforeEach(() => void 0);

describe("NavPanel", () => {
  it("머리의 버튼이 대화상자를 열고, 닫으면 버튼으로 초점이 돌아온다", async () => {
    await mount("full");
    expect(screen.getByRole("tree")).toBeInTheDocument();
    const open = screen.getByRole("button", { name: "저장소 주소 등록" });
    await userEvent.click(open);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "취소" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(open).toHaveFocus();
  });

  it("저장소가 하나도 없으면 안내와 같은 버튼을 가운데에 보여 준다", async () => {
    await mount("empty");
    expect(screen.queryByRole("tree")).toBeNull();
    expect(screen.getByText("저장소를 만들거나 주소를 붙여 넣어 시작하세요")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "저장소 주소 등록" })).toHaveLength(2);
    expect(screen.getByRole("button", { name: "새 저장소 만들기" })).toBeInTheDocument();
  });

  it("빈 화면의 새 저장소 만들기 버튼이 대화상자를 연다", async () => {
    await mount("empty");
    await userEvent.click(screen.getByRole("button", { name: "새 저장소 만들기" }));
    expect(screen.getByRole("dialog", { name: "새 저장소 만들기" })).toBeInTheDocument();
  });

  it("불러오기 전에는 안내를 깜빡이지 않는다", async () => {
    setApiForTests(createMock({ repos: [] }));
    useLibrary.setState(lib0, true);
    render(<NavPanel onOpen={() => {}} />);
    expect(screen.queryByText("저장소를 만들거나 주소를 붙여 넣어 시작하세요")).toBeNull();
    await act(async () => useLibrary.getState().load());
    expect(screen.getByText("저장소를 만들거나 주소를 붙여 넣어 시작하세요")).toBeInTheDocument();
  });

  it("구독에 성공하면 그 저장소가 트리에 나타나 펼쳐진다", async () => {
    await mount("empty");
    await userEvent.click(screen.getAllByRole("button", { name: "저장소 주소 등록" })[0]);
    await userEvent.type(screen.getByLabelText("저장소 주소"), "new/lib{Enter}");
    expect(await screen.findByRole("treeitem", { name: /lib/ })).toHaveAttribute("aria-expanded", "true");
  });
});
