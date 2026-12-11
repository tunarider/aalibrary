import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { createMock, setApiForTests } from "../api";
import { useDrag, type DragState } from "../state/drag";
import { useLibrary } from "../state/library";
import type { Carry, Spot } from "./plan";
import { dropTargetProps, edgeDirection, useDragSource, useHoverTimer } from "./useDragSource";
import { accountWorld } from "../test/worlds";

const LOCAL = "@local/sample00001";
const CARRY: Carry = { repoKey: LOCAL, kind: "folder", id: "f1" };
const SPOT: Spot = { repoKey: LOCAL, kind: "repo" };
const drag0 = useDrag.getState();
const lib0 = useLibrary.getState();

function Source({ onClick = vi.fn(), carry = CARRY as Carry | null }: { onClick?: () => void; carry?: Carry | null }) {
  const { onPointerDown } = useDragSource(() => (carry ? { carry, label: "든 것" } : null));
  return <div data-testid="src" onPointerDown={onPointerDown} onClick={onClick}>src</div>;
}
function Target() {
  return <div data-testid="dst" {...dropTargetProps(() => SPOT)}>dst</div>;
}

let start: Mock<DragState["start"]>;
let drop: Mock<DragState["drop"]>;
let cancel: Mock<DragState["cancel"]>;

beforeEach(async () => {
  setApiForTests(createMock(accountWorld()));
  useLibrary.setState(lib0, true);
  await useLibrary.getState().load();
  useDrag.setState(drag0, true);
  start = vi.fn(drag0.start);
  // 놓기와 그만두기는 끌기만 끝낸다
  drop = vi.fn(async () => { drag0.cancel(); });
  cancel = vi.fn(drag0.cancel);
  useDrag.setState({ start, drop, cancel });
});
afterEach(async () => {
  useDrag.getState().cancel();
  useDrag.setState(drag0, true);
  // 끌기 뒤에 click을 삼키려고 잠깐 달아 둔 리스너가 거둬지게 한 차례 넘긴다
  await new Promise((r) => setTimeout(r, 0));
});

const press = (el: Element, button = 0) => fireEvent.pointerDown(el, { button, clientX: 100, clientY: 100 });
/** 왼쪽 버튼을 누른 채 움직인다 */
const moveTo = (x: number, y = 100) => fireEvent.pointerMove(window, { clientX: x, clientY: y, buttons: 1 });

describe("useDragSource", () => {
  it("3px만 움직이면 끌기가 시작되지 않고 5px 움직이면 시작된다", () => {
    render(<Source />);
    press(screen.getByTestId("src"));
    moveTo(103);
    expect(start).not.toHaveBeenCalled();
    moveTo(105);
    expect(start).toHaveBeenCalledWith(CARRY, "든 것");
    expect(useDrag.getState().carry).toEqual(CARRY);
    expect(useDrag.getState().point).toEqual({ x: 105, y: 100 });
  });

  it("오른쪽 버튼으로 누르면 시작되지 않는다", () => {
    render(<Source />);
    press(screen.getByTestId("src"), 2);
    moveTo(120);
    expect(start).not.toHaveBeenCalled();
  });

  it("끌 것이 없는 줄(get이 null)은 시작되지 않는다", () => {
    render(<Source carry={null} />);
    press(screen.getByTestId("src"));
    moveTo(120);
    expect(start).not.toHaveBeenCalled();
    expect(useDrag.getState().carry).toBeNull();
  });

  it("끌기가 시작된 뒤 원래 요소를 떼어도 window의 pointerup에서 drop이 불린다", () => {
    const view = render(<><Source /><Target /></>);
    press(screen.getByTestId("src"));
    moveTo(120);
    fireEvent.pointerEnter(screen.getByTestId("dst"));
    expect(useDrag.getState().over?.spot).toEqual(SPOT);
    view.rerender(<Target />);
    expect(screen.queryByTestId("src")).toBeNull();
    fireEvent.pointerMove(screen.getByTestId("dst"), { clientX: 130, clientY: 100, buttons: 1 });
    fireEvent.pointerUp(window);
    expect(drop).toHaveBeenCalledTimes(1);
    expect(cancel).not.toHaveBeenCalled();
  });

  it("누른 버튼이 없는 움직임(잃어버린 pointerup)이 오면 끌기를 그만둔다", () => {
    render(<><Source /><Target /></>);
    press(screen.getByTestId("src"));
    moveTo(120);
    fireEvent.pointerEnter(screen.getByTestId("dst"));
    fireEvent.pointerMove(window, { clientX: 130, clientY: 100, buttons: 0 });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(useDrag.getState().carry).toBeNull();
    fireEvent.pointerUp(window);
    expect(drop).not.toHaveBeenCalled();
  });

  it("문턱을 넘기 전에 누른 버튼이 없는 움직임이 오면 시작되지 않는다", () => {
    render(<Source />);
    press(screen.getByTestId("src"));
    fireEvent.pointerMove(window, { clientX: 150, clientY: 100, buttons: 0 });
    moveTo(160);
    expect(start).not.toHaveBeenCalled();
  });

  it.each([
    ["왼쪽", -1, 100],
    ["오른쪽", window.innerWidth + 1, 100],
    ["위", 100, -1],
    ["아래", 100, window.innerHeight + 1],
  ])("창 %s 밖에서 떼면 놓는 곳 위였어도 drop 대신 cancel", (_side, x, y) => {
    render(<><Source /><Target /></>);
    press(screen.getByTestId("src"));
    moveTo(120);
    fireEvent.pointerEnter(screen.getByTestId("dst"));
    expect(useDrag.getState().over).not.toBeNull();
    fireEvent.pointerUp(window, { clientX: x, clientY: y });
    expect(drop).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("놓는 곳이 아닌 데서 떼면 cancel", () => {
    render(<><Source /><Target /></>);
    press(screen.getByTestId("src"));
    moveTo(120);
    fireEvent.pointerEnter(screen.getByTestId("dst"));
    fireEvent.pointerMove(screen.getByTestId("dst"), { clientX: 125, clientY: 100, buttons: 1 });
    expect(useDrag.getState().over).not.toBeNull();
    // 놓는 곳 밖으로 나간 움직임
    moveTo(300);
    expect(useDrag.getState().over).toBeNull();
    fireEvent.pointerUp(window);
    expect(drop).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("끌지 않을 때는 놓는 곳 위를 지나도 hover가 없다", () => {
    render(<Target />);
    fireEvent.pointerEnter(screen.getByTestId("dst"));
    fireEvent.pointerMove(screen.getByTestId("dst"));
    expect(useDrag.getState().over).toBeNull();
  });

  it.each([
    ["Esc", () => fireEvent.keyDown(window, { key: "Escape" })],
    ["pointercancel", () => fireEvent.pointerCancel(window)],
    ["창의 초점 잃음", () => fireEvent.blur(window)],
  ])("%s → cancel", (_name, act0) => {
    render(<Source />);
    press(screen.getByTestId("src"));
    moveTo(120);
    act0();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(useDrag.getState().carry).toBeNull();
  });

  it("끄는 중의 Esc는 다른 곳에 닿지 않는다", () => {
    const onKey = vi.fn();
    document.addEventListener("keydown", onKey);
    render(<Source />);
    press(screen.getByTestId("src"));
    moveTo(120);
    fireEvent.keyDown(document.body, { key: "Escape" });
    document.removeEventListener("keydown", onKey);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(onKey).not.toHaveBeenCalled();
  });

  it("끈 뒤의 click은 onClick에 닿지 않는다. 끌지 않은 click은 닿는다", () => {
    const onClick = vi.fn();
    render(<Source onClick={onClick} />);
    const src = screen.getByTestId("src");
    press(src);
    moveTo(120);
    fireEvent.pointerUp(window);
    fireEvent.click(src);
    expect(onClick).not.toHaveBeenCalled();
    press(src);
    moveTo(102);
    fireEvent.pointerUp(window);
    fireEvent.click(src);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("끄는 동안 문서에 끄는 중 표시가 있고(글자 고르기 막음) 끝나면 없다", () => {
    render(<Source />);
    press(screen.getByTestId("src"));
    moveTo(120);
    expect(document.documentElement).toHaveAttribute("data-dragging");
    fireEvent.pointerUp(window);
    expect(document.documentElement).not.toHaveAttribute("data-dragging");
  });

  it("끌기가 끝나면 window에 남는 리스너가 없다", () => {
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    render(<Source />);
    press(screen.getByTestId("src"));
    moveTo(120);
    fireEvent.pointerUp(window);
    fireEvent.click(screen.getByTestId("src"));
    const added = add.mock.calls.map((c) => `${c[0]}:${String(!!(c[2] as AddEventListenerOptions | boolean | undefined))}`);
    const removed = remove.mock.calls.map((c) => `${c[0]}:${String(!!(c[2] as AddEventListenerOptions | boolean | undefined))}`);
    expect(added.length).toBeGreaterThan(0);
    expect(removed.sort()).toEqual(added.sort());
    add.mockRestore();
    remove.mockRestore();
    // 끝난 뒤의 움직임은 아무것도 하지 않는다
    moveTo(200);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("누른 채 문턱을 넘기 전에 요소가 떼어지면 리스너를 거두고 끌기가 시작되지 않는다", () => {
    const view = render(<Source />);
    press(screen.getByTestId("src"));
    view.unmount();
    moveTo(150);
    expect(start).not.toHaveBeenCalled();
  });

  it("밖에서 끌기가 끝나면(cancel) 리스너도 거둔다", () => {
    render(<Source />);
    press(screen.getByTestId("src"));
    moveTo(120);
    act(() => useDrag.getState().cancel());
    fireEvent.pointerUp(window);
    expect(drop).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});

describe("edgeDirection", () => {
  const rect = { top: 100, bottom: 400 };
  it("위 끝 가까이면 -1, 아래 끝 가까이면 1, 가운데는 0", () => {
    expect(edgeDirection(110, rect)).toBe(-1);
    expect(edgeDirection(390, rect)).toBe(1);
    expect(edgeDirection(250, rect)).toBe(0);
  });
  it("높이가 없으면(잴 수 없음) 0", () => {
    expect(edgeDirection(0, { top: 0, bottom: 0 })).toBe(0);
  });
});

describe("useHoverTimer", () => {
  afterEach(() => vi.useRealTimers());
  it("같은 열쇠에 ms 머물면 한 번 부른다. 열쇠가 바뀌거나 null이 되면 다시 센다", () => {
    vi.useFakeTimers();
    const onElapse = vi.fn();
    const { rerender, unmount } = renderHook(({ k }: { k: string | null }) => useHoverTimer(k, onElapse, 700), { initialProps: { k: "a" as string | null } });
    vi.advanceTimersByTime(600);
    rerender({ k: "b" });
    vi.advanceTimersByTime(600);
    expect(onElapse).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(onElapse).toHaveBeenCalledWith("b");
    rerender({ k: null });
    vi.advanceTimersByTime(1000);
    expect(onElapse).toHaveBeenCalledTimes(1);
    rerender({ k: "c" });
    unmount();
    vi.advanceTimersByTime(1000);
    expect(onElapse).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
