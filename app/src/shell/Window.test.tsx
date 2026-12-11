import { within, act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMock } from "../api";
import { setApiForTests } from "../api";
import { useLibrary } from "../state/library";
import { useUi } from "../state/ui";
import { Window } from "./Window";

const slots = { menu: null, nav: <i>nav</i>, bench: null, side: <i>side</i>, statusLeft: <b>요약</b> };
const ui0 = useUi.getState();
const lib0 = useLibrary.getState();

beforeEach(() => {
  setApiForTests(createMock());
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
});
afterEach(() => vi.useRealTimers());

describe("Window", () => {
  it("찾기를 누르면 search, 다시 누르면 접힌다", () => {
    render(<Window {...slots} />);
    fireEvent.click(screen.getByRole("button", { name: "찾기" }));
    expect(useUi.getState().navMode).toBe("search");
    expect(useUi.getState().navOpen).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "찾기" }));
    expect(useUi.getState().navOpen).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "탐색" }));
    expect(useUi.getState().navOpen).toBe(true);
    expect(useUi.getState().navMode).toBe("tree");
  });

  it("검토 탭이 활성이 되면 닫혀 있던 오른쪽 패널(수락과 거절)을 연다. 사람이 다시 닫으면 그대로 둔다", () => {
    useUi.setState({ sideOpen: false });
    const { rerender } = render(<Window {...slots} tabKind="bundle" />);
    expect(useUi.getState().sideOpen).toBe(false);
    rerender(<Window {...slots} tabKind="review" />);
    expect(useUi.getState().sideOpen).toBe(true);
    expect(screen.getByText("side")).toBeInTheDocument();
    act(() => useUi.getState().toggleSide());
    rerender(<Window {...slots} tabKind="review" />);
    expect(useUi.getState().sideOpen).toBe(false);
  });

  it("접으면 탐색 패널의 내용과 경계가 없다", () => {
    render(<Window {...slots} />);
    expect(screen.getByText("nav")).toBeInTheDocument();
    act(() => useUi.getState().toggleNav());
    expect(screen.queryByText("nav")).toBeNull();
    expect(screen.getAllByRole("separator")).toHaveLength(1);
  });

  it("왼쪽 띠에는 새로고침 단추가 없다(도구 모음에 하나만 둔다)", () => {
    render(<Window {...slots} />);
    expect(within(screen.getByRole("navigation")).queryByRole("button", { name: /새로고침/ })).toBeNull();
  });

  it("경계는 키보드로 16px씩 바꾸고, 오른쪽은 반대 방향", () => {
    render(<Window {...slots} />);
    const [left, right] = screen.getAllByRole("separator");
    fireEvent.keyDown(left, { key: "ArrowRight" });
    expect(useUi.getState().navWidth).toBe(256);
    fireEvent.keyDown(right, { key: "ArrowLeft" });
    expect(useUi.getState().sideWidth).toBe(276);
  });

  it("경계를 끌면 너비가 바뀐다", () => {
    render(<Window {...slots} />);
    const [left, right] = screen.getAllByRole("separator");
    fireEvent.pointerDown(left, { clientX: 100, pointerId: 1 });
    fireEvent.pointerMove(left, { clientX: 150, pointerId: 1 });
    fireEvent.pointerUp(left, { pointerId: 1 });
    expect(useUi.getState().navWidth).toBe(290);
    fireEvent.pointerDown(right, { clientX: 500, pointerId: 1 });
    fireEvent.pointerMove(right, { clientX: 450, pointerId: 1 });
    expect(useUi.getState().sideWidth).toBe(310);
  });

  it("배율 셀렉트를 바꾸면 zoom이 바뀐다", () => {
    render(<Window {...slots} />);
    fireEvent.change(screen.getByLabelText("배율"), { target: { value: "150" } });
    expect(useUi.getState().zoom).toBe(150);
    expect(screen.getByLabelText("글꼴")).toBeInTheDocument();
  });

  it("상태 막대: 평소엔 요약, flash가 있으면 flash", () => {
    vi.useFakeTimers();
    render(<Window {...slots} />);
    expect(screen.getByText("요약")).toBeInTheDocument();
    act(() => useUi.getState().setFlash("복사했습니다"));
    expect(screen.queryByText("요약")).toBeNull();
    expect(screen.getByText("복사했습니다")).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(3000));
    expect(screen.getByText("요약")).toBeInTheDocument();
  });

  it("상태 막대 오른쪽: 진행 중, 실패 수, 비어 있음", () => {
    const repo = createMock().repos;
    render(<Window {...slots} />);
    expect(screen.queryByText(/새로고침 중|받지 못했습니다/)).toBeNull();
    act(() =>
      useLibrary.setState({
        repos: [{ key: "a/b", owner: "a", name: "b", title: "b", empty: false, needsAppUpdate: false, linked: true, owned: false, canPush: false, defaultBranch: "main", branch: "main", editable: false, dirty: false, pending: 0, inbox: 0, refreshedAt: null, lastError: { code: "network" } }],
      }),
    );
    expect(screen.getByText("저장소 1곳을 새로 받지 못했습니다")).toBeInTheDocument();
    act(() => useLibrary.setState({ refreshing: { "a/b": "running" } }));
    expect(screen.getByText("새로고침 중")).toBeInTheDocument();
    void repo;
  });

  it("제안 탭이 활성이면 오른쪽 패널에 게시하지 않은 변경을 두지 않는다", () => {
    const props = { menu: null, nav: null, bench: null, side: <div>옆</div>, sideExtra: <div>게시하지 않은 변경</div>, statusLeft: "" };
    const view = render(<Window {...props} tabKind="bundle" />);
    expect(view.getByText("게시하지 않은 변경")).toBeInTheDocument();
    view.rerender(<Window {...props} tabKind="review" />);
    expect(view.queryByText("게시하지 않은 변경")).toBeNull();
    expect(view.getByText("옆")).toBeInTheDocument();
  });
});
