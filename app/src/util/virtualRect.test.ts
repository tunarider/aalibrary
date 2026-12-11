import { describe, expect, it, vi } from "vitest";
import { observeRectWithFallback } from "./virtualRect";

type Rect = { width: number; height: number };
function fakeInstance(rect: Rect) {
  const el = { getBoundingClientRect: () => rect } as unknown as HTMLElement;
  return { scrollElement: el } as never;
}

describe("observeRectWithFallback", () => {
  it("크기를 잴 수 없으면(0×0) 대체 크기를 알린다", () => {
    const cb = vi.fn();
    observeRectWithFallback({ width: 800, height: 600 })(fakeInstance({ width: 0, height: 0 }), cb);
    expect(cb).toHaveBeenCalledWith({ width: 800, height: 600 });
  });

  it("잴 수 있으면 잰 크기를 알린다", () => {
    const cb = vi.fn();
    observeRectWithFallback({ width: 800, height: 600 })(fakeInstance({ width: 300, height: 200 }), cb);
    expect(cb).toHaveBeenCalledWith({ width: 300, height: 200 });
  });
});
