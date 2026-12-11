import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drawerChanged } from "./drawer";
import { useLibrary } from "./library";
import { useUi } from "./ui";
import { useAutoRefresh } from "./useAutoRefresh";

const lib0 = useLibrary.getState();
const MIN = 60_000;
let refreshAll: ReturnType<typeof vi.fn>;
let hidden = false;

const fakeRefreshAll = async (): Promise<void> => {
  useLibrary.setState({ lastRefreshAllAt: Date.now() });
};
const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(10_000_000);
  hidden = false;
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  refreshAll = vi.fn(fakeRefreshAll);
  useLibrary.setState({ ...lib0, refreshAll } as never, true);
});
afterEach(() => {
  vi.useRealTimers();
  delete (document as unknown as Record<string, unknown>).hidden;
});

describe("useAutoRefresh", () => {
  it("켜지면 바로 한 번, 그 뒤 30분마다 한 번씩", async () => {
    renderHook(() => useAutoRefresh(true));
    await tick(0);
    expect(refreshAll).toHaveBeenCalledTimes(1);
    await tick(30 * MIN - 1);
    expect(refreshAll).toHaveBeenCalledTimes(1);
    await tick(1);
    expect(refreshAll).toHaveBeenCalledTimes(2);
    await tick(30 * MIN);
    expect(refreshAll).toHaveBeenCalledTimes(3);
  });

  it("서랍이 바뀌면 새 서랍을 다 읽은 뒤 한 번 하고, 30분마다 다시 한다", async () => {
    renderHook(() => useAutoRefresh(true));
    await tick(0);
    expect(refreshAll).toHaveBeenCalledTimes(1);
    // 로그인이나 로그아웃: 목록을 비우고(마지막 시각도 잊는다) 새 서랍을 읽는다
    drawerChanged();
    expect(useLibrary.getState().lastRefreshAllAt).toBeNull();
    await tick(0);
    expect(refreshAll).toHaveBeenCalledTimes(1);
    useLibrary.setState({ loaded: true });
    await tick(0);
    expect(refreshAll).toHaveBeenCalledTimes(2);
    await tick(30 * MIN);
    expect(refreshAll).toHaveBeenCalledTimes(3);
  });

  it("아직 켜지 않았으면 아무것도 하지 않는다", async () => {
    renderHook(() => useAutoRefresh(false));
    await tick(60 * MIN);
    expect(refreshAll).not.toHaveBeenCalled();
  });

  it("직접 한 새로고침도 기준 시각이 된다", async () => {
    renderHook(() => useAutoRefresh(true));
    await tick(20 * MIN);
    useLibrary.setState({ lastRefreshAllAt: Date.now() });
    await tick(10 * MIN);
    expect(refreshAll).toHaveBeenCalledTimes(1);
    await tick(20 * MIN);
    expect(refreshAll).toHaveBeenCalledTimes(2);
  });

  it("창이 보이지 않으면 건너뛰고, 다시 보일 때 30분이 지났으면 한 번 한다", async () => {
    renderHook(() => useAutoRefresh(true));
    await tick(0);
    hidden = true;
    await tick(95 * MIN);
    expect(refreshAll).toHaveBeenCalledTimes(1);
    hidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
    await tick(0);
    expect(refreshAll).toHaveBeenCalledTimes(2);
  });

  it("다시 보였을 때 30분이 안 지났으면 하지 않고 제때를 기다린다", async () => {
    renderHook(() => useAutoRefresh(true));
    await tick(0);
    hidden = true;
    document.dispatchEvent(new Event("visibilitychange"));
    await tick(10 * MIN);
    hidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
    await tick(0);
    expect(refreshAll).toHaveBeenCalledTimes(1);
    await tick(20 * MIN);
    expect(refreshAll).toHaveBeenCalledTimes(2);
  });

  it("떼어 내면 타이머와 듣는 쪽을 정리한다", async () => {
    const { unmount } = renderHook(() => useAutoRefresh(true));
    await tick(0);
    unmount();
    await tick(120 * MIN);
    document.dispatchEvent(new Event("visibilitychange"));
    await tick(0);
    expect(refreshAll).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("본문을 고치는 중인 저장소는 건너뛴다", async () => {
    renderHook(() => useAutoRefresh(true));
    await tick(0);
    const skip = refreshAll.mock.calls[0][0].skip as (key: string) => boolean;
    expect(skip("a/b")).toBe(false);
    useUi.getState().startBodyEdit({ repoKey: "a/b", bundleId: "x", id: "y" });
    expect(skip("a/b")).toBe(true);
    expect(skip("c/d")).toBe(false);
    useUi.getState().stopBodyEdit();
    expect(skip("a/b")).toBe(false);
  });
});
