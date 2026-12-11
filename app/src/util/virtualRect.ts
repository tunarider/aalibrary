import type { Virtualizer } from "@tanstack/react-virtual";

export interface Size { width: number; height: number }

/**
 * 스크롤 영역의 크기를 재되, 잴 수 없는 환경(jsdom처럼 0×0)에서는 대체 크기를 알린다.
 * useVirtualizer의 observeElementRect에 그대로 넘긴다.
 */
export function observeRectWithFallback<T extends HTMLElement>(fallback: Size) {
  return (instance: Virtualizer<T, Element>, cb: (rect: Size) => void): (() => void) | void => {
    const el = instance.scrollElement;
    if (!el) return;
    const report = () => {
      const { width, height } = el.getBoundingClientRect();
      cb(width > 0 && height > 0 ? { width, height } : fallback);
    };
    report();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => ro.disconnect();
  };
}
