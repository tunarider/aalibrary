import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createMock, setApiForTests, type MockApi } from "../api";
import { accountWorld } from "../test/worlds";
import { Tree } from "../nav/Tree";
import { useTreeData } from "../nav/useTreeData";
import { useLibrary } from "../state/library";
import { useTabs } from "../state/tabs";
import { useUi } from "../state/ui";
import { ContextMenu } from "./ContextMenu";

const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const tabs0 = useTabs.getState();
const tree0 = useTreeData.getState();
const KEY = "someone/샘플";
const size0 = { w: window.innerWidth, h: window.innerHeight };
const rect0 = Element.prototype.getBoundingClientRect;
let mock: MockApi;

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
async function mount() {
  render(<><Tree onOpen={() => {}} /><ContextMenu /></>);
  await settle();
}
const repoRow = () => screen.getByRole("treeitem", { name: /샘플 서고/ });

beforeEach(async () => {
  mock = createMock(accountWorld());
  setApiForTests(mock);
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  useTabs.setState(tabs0, true);
  useTreeData.setState(tree0, true);
  await useLibrary.getState().load();
});

afterEach(() => {
  Element.prototype.getBoundingClientRect = rect0;
  Object.defineProperty(window, "innerWidth", { value: size0.w, configurable: true });
  Object.defineProperty(window, "innerHeight", { value: size0.h, configurable: true });
});

describe("ContextMenu", () => {
  it("구독 저장소 줄을 우클릭하면 항목이 보이고 그 줄이 선택된다", async () => {
    await mount();
    fireEvent.contextMenu(repoRow(), { clientX: 30, clientY: 40 });
    const menu = screen.getByRole("menu");
    const items = screen.getAllByRole("menuitem").map((i) => i.textContent);
    expect(items).toEqual(["붙여넣기Ctrl+V", "새 폴더", "새 묶음", "MLT 파일 가져오기…", "MLT 폴더 가져오기…", "MLT로 내보내기…", "이름 바꾸기F2", "브랜치 바꾸기…", "새 브랜치…", "변경을 새 브랜치로 옮기기…", "기본 브랜치의 변경 가져오기", "게시된 모습으로 되돌리기…", "이 저장소 새로고침", "구독 해제…"]);
    expect(menu).toHaveStyle({ left: "30px", top: "40px" });
    expect(useUi.getState().selection).toMatchObject({ kind: "repo", repoKey: KEY });
  });

  it("새로고침 중인 저장소에서는 새로고침 항목이 꺼져 있고 눌러도 아무 일이 없다", async () => {
    useLibrary.setState({ refreshing: { [KEY]: "running" } });
    await mount();
    fireEvent.contextMenu(repoRow());
    const refresh = screen.getByRole("menuitem", { name: "이 저장소 새로고침" });
    expect(refresh).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(refresh);
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });

  it("Esc와 바깥 클릭으로 닫히고 초점이 그 줄로 돌아온다", async () => {
    await mount();
    fireEvent.contextMenu(repoRow());
    expect(screen.getAllByRole("menuitem")[0]).toHaveFocus();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(repoRow()).toHaveFocus();
    fireEvent.contextMenu(repoRow());
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("스크롤하거나 창이 초점을 잃으면 닫힌다", async () => {
    await mount();
    fireEvent.contextMenu(repoRow());
    fireEvent.scroll(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.contextMenu(repoRow());
    fireEvent.blur(window);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("위아래 화살표로 옮기고 Enter로 돌린다", async () => {
    await mount();
    fireEvent.contextMenu(repoRow());
    const menu = screen.getByRole("menu");
    // 쓸 수 없는 항목(구독 저장소의 새 폴더 등)에도 초점은 머문다
    for (let i = 0; i < 12; i++) fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(screen.getByRole("menuitem", { name: "이 저장소 새로고침" })).toHaveFocus();
    for (let i = 0; i < 2; i++) fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(screen.getAllByRole("menuitem")[0]).toHaveFocus();
    fireEvent.keyDown(menu, { key: "ArrowUp" });
    fireEvent.keyDown(menu, { key: "Enter" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(useUi.getState().dialog).toEqual({ kind: "confirmUnsubscribe", repoKey: KEY });
  });

  it("Shift+F10으로 초점 있는 줄의 메뉴를 연다", async () => {
    await mount();
    repoRow().focus();
    fireEvent.keyDown(repoRow(), { key: "F10", shiftKey: true });
    expect(screen.getByRole("menu")).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    fireEvent.keyDown(repoRow(), { key: "ContextMenu" });
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });

  it("화면 밖으로 나가지 않는다", async () => {
    await mount();
    const rect = { width: 200, height: 100, top: 0, left: 0, right: 200, bottom: 100, x: 0, y: 0, toJSON: () => ({}) };
    Element.prototype.getBoundingClientRect = function () {
      return this.getAttribute("role") === "menu" ? (rect as DOMRect) : rect0.call(this);
    };
    Object.defineProperty(window, "innerWidth", { value: 300, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: 200, configurable: true });
    fireEvent.contextMenu(repoRow(), { clientX: 290, clientY: 190 });
    expect(screen.getByRole("menu")).toHaveStyle({ left: "96px", top: "96px" });
  });

  it("메뉴에서 이름 바꾸기를 돌리면 메뉴가 초점을 돌려준 뒤에도 입력란이 열려 있고 초점이 있다", async () => {
    await mount();
    const row = screen.getByRole("treeitem", { name: /내 AA/ });
    fireEvent.contextMenu(row);
    fireEvent.click(screen.getByRole("menuitem", { name: /이름 바꾸기/ }));
    const input = await screen.findByRole("textbox", { name: "이름" });
    await settle();
    expect(screen.queryByRole("menu")).toBeNull();
    expect(input).toBeInTheDocument();
    expect(input).toHaveFocus();
    expect(useUi.getState().renaming).toMatchObject({ kind: "repo" });
  });

  it("메뉴에서 새 폴더를 만들어도 이름 입력란이 열려 있다", async () => {
    await mount();
    fireEvent.contextMenu(screen.getByRole("treeitem", { name: /내 AA/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: "새 폴더" }));
    const input = await screen.findByRole("textbox", { name: "이름" });
    await settle();
    expect(input).toHaveFocus();
  });
});
