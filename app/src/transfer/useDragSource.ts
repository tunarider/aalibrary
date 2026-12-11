import { useEffect, useLayoutEffect, useRef, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { isMac } from "../actions/platform";
import { DRAG_THRESHOLD_PX, EDGE_SCROLL_PX, HOVER_EXPAND_MS, useDrag } from "../state/drag";
import type { DragCarry, Spot } from "./plan";

/** 이번 pointermove를 놓는 곳이 받았는가. 놓는 곳의 핸들러(React)가 window의 핸들러보다 먼저 돈다 */
let claimed = false;

/** 끌기가 끝난 바로 뒤의 click 하나를 삼킨다(놓인 줄이 열리지 않게). 그 뒤의 click에는 손대지 않는다 */
function swallowNextClick(): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = (): void => {
    clearTimeout(timer);
    window.removeEventListener("click", swallow, true);
  };
  function swallow(e: MouseEvent): void {
    e.stopPropagation();
    e.preventDefault();
    stop();
  }
  window.addEventListener("click", swallow, true);
  // 브라우저는 pointerup과 같은 차례에 click을 보낸다. 그 차례가 지나면 거둔다
  timer = setTimeout(stop, 0);
}

/** 누른 뒤부터 끌기가 끝날 때까지의 한 판. 리스너는 줄이 아니라 window에 단다 */
function beginPress(e: ReactPointerEvent, get: () => { carry: DragCarry; label: string } | null): () => void {
  const x0 = e.clientX;
  const y0 = e.clientY;
  let started = false;
  let unsubscribe = (): void => {};
  const drag = () => useDrag.getState();

  const end = (): void => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onCancel);
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("blur", onCancel);
    unsubscribe();
    delete document.documentElement.dataset.dragging;
  };

  function onMove(ev: PointerEvent): void {
    // 누른 버튼이 없다: pointerup을 잃었다(창 밖에서 뗐다). 끌기를 남겨 두지 않는다
    if ((ev.buttons & 1) === 0) return onCancel();
    if (!started) {
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) <= DRAG_THRESHOLD_PX) return;
      const what = get();
      if (!what) return end();
      started = true;
      drag().start(what.carry, what.label);
      document.documentElement.dataset.dragging = "true";
      window.getSelection()?.removeAllRanges();
      // 다른 곳에서 끌기가 끝나면(cancel) 이 판도 거둔다
      unsubscribe = useDrag.subscribe((s) => {
        if (s.carry === null) end();
      });
      claimed = false;
    }
    drag().move(ev.clientX, ev.clientY);
    if (!claimed) drag().hover(null);
    claimed = false;
  }
  function onUp(ev: PointerEvent): void {
    end();
    if (!started) return;
    swallowNextClick();
    const over = drag().over;
    // 창 밖에서 뗐으면 놓지 않는다
    const inside = ev.clientX >= 0 && ev.clientY >= 0 && ev.clientX <= window.innerWidth && ev.clientY <= window.innerHeight;
    if (inside && over && typeof over.plan !== "string") void drag().drop();
    else drag().cancel();
  }
  function onCancel(): void {
    end();
    if (started) drag().cancel();
  }
  function onKey(ev: KeyboardEvent): void {
    if (ev.key !== "Escape" || !started) return;
    ev.preventDefault();
    ev.stopPropagation();
    onCancel();
  }

  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onCancel);
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("blur", onCancel);
  /** 요소가 떼어질 때: 문턱을 넘기 전이면 거둔다. 이미 끄는 중이면 끝날 때까지 둔다 */
  return () => {
    if (!started) end();
  };
}

/** 줄이나 손잡이에 펼쳐 넣는 포인터 핸들러. 왼쪽 버튼으로 누른 채 DRAG_THRESHOLD_PX 넘게 움직이면 끌기가 시작된다 */
export function useDragSource(get: () => { carry: DragCarry; label: string } | null): { onPointerDown(e: ReactPointerEvent): void } {
  const getRef = useRef(get);
  useLayoutEffect(() => {
    getRef.current = get;
  });
  const release = useRef<(() => void) | null>(null);
  useEffect(() => () => release.current?.(), []);
  return {
    onPointerDown(e) {
      // macOS의 Ctrl+누르기는 우클릭이다
      if (e.button !== 0 || (e.ctrlKey && isMac())) return;
      if (useDrag.getState().carry) return;
      release.current?.();
      release.current = beginPress(e, () => getRef.current());
    },
  };
}

/** 놓는 곳이 되는 요소에 펼쳐 넣는다. 끄는 중일 때만 hover를 부른다 */
export function dropTargetProps(spot: () => Spot | null): { onPointerEnter(): void; onPointerMove(): void } {
  const report = (): void => {
    const drag = useDrag.getState();
    if (!drag.carry) return;
    claimed = true;
    drag.hover(spot());
  };
  return { onPointerEnter: report, onPointerMove: report };
}

/** 포인터가 목록의 위 끝 가까이면 -1, 아래 끝 가까이면 1, 아니면 0. 높이를 잴 수 없으면 0 */
export function edgeDirection(clientY: number, rect: { top: number; bottom: number }, edge = EDGE_SCROLL_PX): -1 | 0 | 1 {
  if (rect.bottom - rect.top <= 0) return 0;
  if (clientY < rect.top + edge) return -1;
  if (clientY > rect.bottom - edge) return 1;
  return 0;
}

const EDGE_STEP_PX = 8;
const EDGE_TICK_MS = 16;

/** 끄는 동안 포인터가 스크롤 요소의 위아래 끝에 있으면 그쪽으로 굴린다 */
export function useEdgeScroll(ref: RefObject<HTMLElement | null>): void {
  const dragging = useDrag((s) => s.carry !== null);
  useEffect(() => {
    if (!dragging) return;
    let dir: -1 | 0 | 1 = 0;
    let timer: ReturnType<typeof setInterval> | undefined;
    const stop = (): void => {
      clearInterval(timer);
      timer = undefined;
    };
    const onMove = (e: PointerEvent): void => {
      const rect = ref.current?.getBoundingClientRect();
      dir = rect && e.clientX >= rect.left && e.clientX <= rect.right ? edgeDirection(e.clientY, rect) : 0;
      if (dir === 0) return stop();
      if (timer === undefined) {
        timer = setInterval(() => {
          const el = ref.current;
          if (!el) return;
          const before = el.scrollTop;
          el.scrollTop += dir * EDGE_STEP_PX;
          // 굴러가면 포인터 아래의 줄이 바뀐다. 보이지 않는 곳에 놓지 않도록 놓을 자리를 비운다(다음 움직임이 다시 잡는다)
          if (el.scrollTop !== before) useDrag.getState().hover(null);
        }, EDGE_TICK_MS);
      }
    };
    window.addEventListener("pointermove", onMove);
    return () => {
      window.removeEventListener("pointermove", onMove);
      stop();
    };
  }, [dragging, ref]);
}

/** key가 ms 동안 바뀌지 않으면 onElapse(key)를 한 번 부른다. null이면 세지 않는다 */
export function useHoverTimer(key: string | null, onElapse: (key: string) => void, ms = HOVER_EXPAND_MS): void {
  const cb = useRef(onElapse);
  useLayoutEffect(() => {
    cb.current = onElapse;
  });
  useEffect(() => {
    if (key === null) return;
    const timer = setTimeout(() => cb.current(key), ms);
    return () => clearTimeout(timer);
  }, [key, ms]);
}
