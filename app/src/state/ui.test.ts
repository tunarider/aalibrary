import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createUiStore } from "./ui";

describe("useUi", () => {
  it("너비는 범위로 맞춘다", () => {
    const s = createUiStore();
    s.getState().setNavWidth(100);
    expect(s.getState().navWidth).toBe(160);
    s.getState().setNavWidth(9999);
    expect(s.getState().navWidth).toBe(480);
    s.getState().setSideWidth(100);
    expect(s.getState().sideWidth).toBe(200);
    s.getState().setSideWidth(9999);
    expect(s.getState().sideWidth).toBe(480);
  });
  it("배율과 접기", () => {
    const s = createUiStore();
    s.getState().setZoom(150);
    expect(s.getState().zoom).toBe(150);
    s.getState().toggleNav();
    expect(s.getState().navOpen).toBe(false);
  });
  describe("flash", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());
    it("3초 뒤에 사라진다", () => {
      const s = createUiStore();
      s.getState().setFlash("복사했습니다");
      expect(s.getState().flash).toBe("복사했습니다");
      vi.advanceTimersByTime(2999);
      expect(s.getState().flash).toBe("복사했습니다");
      vi.advanceTimersByTime(1);
      expect(s.getState().flash).toBeNull();
    });
    it("다시 부르면 시간을 새로 센다", () => {
      const s = createUiStore();
      s.getState().setFlash("a");
      vi.advanceTimersByTime(2000);
      s.getState().setFlash("b");
      vi.advanceTimersByTime(2000);
      expect(s.getState().flash).toBe("b");
      vi.advanceTimersByTime(1000);
      expect(s.getState().flash).toBeNull();
    });
  });

  it("startRename과 stopRename은 이름을 고치는 줄을 기억하고 비운다", () => {
    const s = createUiStore();
    const sel = { repoKey: "k", kind: "folder", id: "f" } as const;
    expect(s.getState().renaming).toBeNull();
    s.getState().startRename(sel);
    expect(s.getState().renaming).toEqual(sel);
    s.getState().stopRename();
    expect(s.getState().renaming).toBeNull();
  });
});
