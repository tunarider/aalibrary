import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { ACTIONS } from "../actions/registry";
import { useUi } from "../state/ui";
import { ToolStrip } from "./ToolStrip";

const ui0 = useUi.getState();
beforeEach(() => useUi.setState(ui0, true));

describe("ToolStrip", () => {
  it("단추는 탐색, 찾기, 이력 순서다", () => {
    render(<ToolStrip />);
    const names = screen.getAllByRole("button").map((b) => b.getAttribute("aria-label"));
    expect(names.slice(0, 3)).toEqual(["탐색", "찾기", "이력"]);
  });

  it("\"이력\"을 누르면 navMode가 history, 다시 \"탐색\"을 누르면 tree", () => {
    render(<ToolStrip />);
    fireEvent.click(screen.getByRole("button", { name: "이력" }));
    expect(useUi.getState().navMode).toBe("history");
    expect(screen.getByRole("button", { name: "이력" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "탐색" }));
    expect(useUi.getState().navMode).toBe("tree");
    expect(screen.getByRole("button", { name: "이력" })).toHaveAttribute("aria-pressed", "false");
  });

  it("접힌 패널에서 \"이력\"을 누르면 이력으로 연다. 열린 이력에서 누르면 접는다", () => {
    useUi.setState({ navOpen: false });
    render(<ToolStrip />);
    fireEvent.click(screen.getByRole("button", { name: "이력" }));
    expect(useUi.getState()).toMatchObject({ navOpen: true, navMode: "history" });
    fireEvent.click(screen.getByRole("button", { name: "이력" }));
    expect(useUi.getState().navOpen).toBe(false);
  });

  it("동작 history.open은 보기 메뉴의 \"이력\"이고 이력 패널을 연다", () => {
    const a = ACTIONS.find((x) => x.id === "history.open")!;
    expect(a.menu).toBe("view");
    useUi.setState({ navOpen: false });
    void a.run({ target: null, aaBody: null, activeTabId: null });
    expect(useUi.getState()).toMatchObject({ navOpen: true, navMode: "history" });
  });
});
