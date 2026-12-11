import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { createMock, setApiForTests } from "../api";
import { setMacForTests } from "../actions/platform";
import { useLibrary } from "../state/library";
import { useTabs } from "../state/tabs";
import { useUi } from "../state/ui";
import { MenuBar } from "./MenuBar";

const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const tabs0 = useTabs.getState();

beforeEach(async () => {
  setMacForTests(false);
  setApiForTests(createMock());
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  useTabs.setState(tabs0, true);
  await useLibrary.getState().load();
});

const top = (name: string) => screen.getByRole("menuitem", { name });

describe("MenuBar", () => {
  it("메뉴 이름은 파일, 편집, 보기, 저장소", () => {
    render(<MenuBar />);
    expect(screen.getByRole("menubar")).toBeInTheDocument();
    expect(within(screen.getByRole("menubar")).getAllByRole("menuitem", { hidden: false }).map((e) => e.textContent)).toEqual(["파일", "편집", "보기", "저장소"]);
  });

  it("보기를 열면 배율 세 항목이 있고 지금 배율에 체크가 있다", async () => {
    useUi.getState().setZoom(150);
    render(<MenuBar />);
    await userEvent.click(top("보기"));
    const menu = screen.getByRole("menu");
    const zooms = within(menu).getAllByRole("menuitemcheckbox").filter((e) => /%/.test(e.textContent ?? ""));
    expect(zooms.map((z) => z.getAttribute("aria-checked"))).toEqual(["false", "true", "false"]);
  });

  it("단축키 문구를 오른쪽에 보이고, 쓸 수 없는 항목은 aria-disabled다", async () => {
    render(<MenuBar />);
    await userEvent.click(top("파일"));
    const close = screen.getByRole("menuitem", { name: /탭 닫기/ });
    expect(close).toHaveTextContent("Ctrl+W");
    expect(close).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(close);
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });

  it("항목을 누르면 돌리고 닫는다", async () => {
    render(<MenuBar />);
    await userEvent.click(top("보기"));
    await userEvent.click(screen.getByRole("menuitemcheckbox", { name: /200%/ }));
    expect(useUi.getState().zoom).toBe(200);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("저장소 주소 등록은 대화상자를 연다", async () => {
    render(<MenuBar />);
    await userEvent.click(top("파일"));
    await userEvent.click(screen.getByRole("menuitem", { name: /저장소 주소 등록/ }));
    expect(useUi.getState().dialog).toEqual({ kind: "addRepo" });
  });

  it("열린 채 다른 메뉴 위로 올리면 그 메뉴로 바뀐다", async () => {
    render(<MenuBar />);
    await userEvent.click(top("파일"));
    await userEvent.hover(top("저장소"));
    expect(within(screen.getByRole("menu")).getByRole("menuitem", { name: /모두 새로고침/ })).toBeInTheDocument();
    expect(screen.getAllByRole("menu")).toHaveLength(1);
  });

  it("키보드: Enter로 열고, 위아래와 좌우로 옮기고, Esc로 닫으면 초점이 돌아온다", () => {
    render(<MenuBar />);
    top("편집").focus();
    fireEvent.keyDown(top("편집"), { key: "ArrowRight" });
    expect(top("보기")).toHaveFocus();
    fireEvent.keyDown(top("보기"), { key: "Enter" });
    const menu = screen.getByRole("menu");
    expect(within(menu).getAllByRole("menuitemcheckbox")[0]).toHaveFocus();
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(within(menu).getAllByRole("menuitemcheckbox")[1]).toHaveFocus();
    fireEvent.keyDown(menu, { key: "ArrowRight" });
    expect(within(screen.getByRole("menu")).getByRole("menuitem", { name: /모두 새로고침/ })).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(top("저장소")).toHaveFocus();
  });

  it("바깥을 누르면 닫힌다", async () => {
    render(<MenuBar />);
    await userEvent.click(top("보기"));
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("macOS 형식의 단축키 문구", async () => {
    setMacForTests(true);
    render(<MenuBar />);
    await userEvent.click(top("편집"));
    expect(screen.getByRole("menuitem", { name: /찾기/ })).toHaveTextContent("⌘F");
  });
});
