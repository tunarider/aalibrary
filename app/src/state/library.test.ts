import { afterEach, describe, expect, it, vi } from "vitest";
import { createMock } from "../api";
import type { Api, AppError } from "../api";
import { createLibraryStore } from "./library";
import { mixedWorld } from "../test/worlds";


const KEY = "someone/샘플";

describe("useLibrary", () => {
  it("load 뒤 저장소 여섯과 loaded", async () => {
    const s = createLibraryStore(createMock(mixedWorld()));
    expect(s.getState().loaded).toBe(false);
    await s.getState().load();
    expect(s.getState().repos).toHaveLength(6);
    expect(s.getState().loaded).toBe(true);
  });

  it("refresh 도중 running, 끝나면 idle", async () => {
    const s = createLibraryStore(createMock(mixedWorld()));
    const p = s.getState().refresh(KEY);
    expect(s.getState().refreshing[KEY]).toBe("running");
    await p;
    expect(s.getState().refreshing[KEY]).toBe("idle");
  });

  it("changed면 version이 늘고 아니면 그대로", async () => {
    const mock = createMock(mixedWorld());
    const s = createLibraryStore(mock);
    mock.setRefreshResult(KEY, true);
    await s.getState().refresh(KEY);
    expect(s.getState().version[KEY]).toBe(1);
    await s.getState().refresh(KEY);
    expect(s.getState().version[KEY]).toBe(1);
  });

  it("실행 중인 refresh를 또 부르면 같은 약속을 돌려준다", async () => {
    const s = createLibraryStore(createMock(mixedWorld()));
    const a = s.getState().refresh(KEY);
    expect(s.getState().refresh(KEY)).toBe(a);
    await a;
  });

  it("실패해도 던지지 않고 lastError가 반영된다", async () => {
    const mock = createMock(mixedWorld());
    const s = createLibraryStore(mock);
    await s.getState().load();
    // 가짜는 오류를 따로 저장하지 않으므로, repos가 돌려주는 값에 오류가 있는 저장소를 쓴다
    mock.failNext("refresh", { code: "network" });
    await expect(s.getState().refresh("someone/offline-lib")).resolves.toBeUndefined();
    expect(s.getState().repos.find((r) => r.key === "someone/offline-lib")?.lastError).toEqual({ code: "network" });
    expect(s.getState().refreshing["someone/offline-lib"]).toBe("idle");
  });

  it("subscribe 뒤 추가, unsubscribe 뒤 제거", async () => {
    const s = createLibraryStore(createMock(mixedWorld()));
    await s.getState().load();
    await s.getState().subscribe("a/b");
    expect(s.getState().repos.map((r) => r.key)).toContain("a/b");
    await s.getState().refresh("a/b");
    await s.getState().unsubscribe("a/b");
    expect(s.getState().repos.map((r) => r.key)).not.toContain("a/b");
    expect(s.getState().refreshing["a/b"]).toBeUndefined();
  });

  it("subscribe 실패는 던진다", async () => {
    const s = createLibraryStore(createMock(mixedWorld()));
    const err: AppError = { code: "bad_address" };
    await expect(s.getState().subscribe("???")).rejects.toEqual(err);
  });

  it("refreshAll은 동시에 둘까지만 돌고 전부 끝낸다", async () => {
    const mock = createMock(mixedWorld());
    let active = 0;
    let peak = 0;
    const api: Api = {
      ...mock,
      repos: () => mock.repos(),
      refresh: async (key) => {
        active++;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 5));
        active--;
        return mock.refresh(key);
      },
    };
    const s = createLibraryStore(api);
    await s.getState().load();
    await s.getState().subscribe("a/b");
    await s.getState().refreshAll();
    expect(peak).toBe(2);
    expect(Object.values(s.getState().refreshing).every((v) => v === "idle")).toBe(true);
  });
});

describe("useLibrary 건너뛰기와 알림", () => {
  it("refreshAll은 skip이 참인 저장소를 새로고침하지 않는다", async () => {
    const mock = createMock(mixedWorld());
    const refresh = vi.spyOn(mock, "refresh");
    const s = createLibraryStore(mock);
    await s.getState().load();
    await s.getState().subscribe("a/b");
    await s.getState().refreshAll({ skip: (key) => key === KEY });
    // 자동 새로고침은 권한 확인의 간격을 지킨다(manual이 아니다)
    expect(refresh).toHaveBeenCalledWith("a/b", false);
    expect(refresh.mock.calls.map((c) => c[0])).not.toContain(KEY);
    expect(s.getState().lastRefreshAllAt).not.toBeNull();
  });

  it("사람이 누른 새로고침은 manual로 부른다", async () => {
    const mock = createMock(mixedWorld());
    const refresh = vi.spyOn(mock, "refresh");
    const s = createLibraryStore(mock);
    await s.getState().load();
    await s.getState().refresh(KEY, true);
    expect(refresh).toHaveBeenLastCalledWith(KEY, true);
    refresh.mockClear();
    await s.getState().refreshAll({ manual: true });
    expect(refresh.mock.calls.length).toBeGreaterThan(0);
    expect(refresh.mock.calls.every((c) => c[1] === true)).toBe(true);
  });

  it("onRefreshed는 새로고침이 끝날 때 결과와 함께 불리고, 해제하면 그만 불린다", async () => {
    const mock = createMock(mixedWorld());
    const s = createLibraryStore(mock);
    await s.getState().load();
    const seen: unknown[] = [];
    const off = s.getState().onRefreshed((key, out) => seen.push([key, out]));
    mock.setRefreshResult(KEY, true);
    await s.getState().refresh(KEY);
    expect(seen).toEqual([[KEY, expect.objectContaining({ changed: true, mergedConflicts: 0, notes: [] })]]);
    off();
    await s.getState().refresh(KEY);
    expect(seen).toHaveLength(1);
  });
});

describe("useLibrary 시작과 전체 새로고침", () => {
  afterEach(() => vi.useRealTimers());

  it("load가 실패하면 loadError에 담고 loaded는 false로 둔다", async () => {
    const mock = createMock(mixedWorld());
    const s = createLibraryStore(mock);
    mock.failNext("repos", { code: "internal", detail: "디스크" });
    await s.getState().load();
    expect(s.getState().loadError).toEqual({ code: "internal", detail: "디스크" });
    expect(s.getState().loaded).toBe(false);
    await s.getState().load();
    expect(s.getState().loadError).toBeNull();
    expect(s.getState().loaded).toBe(true);
  });

  it("AppError가 아닌 실패는 internal로 감싼다", async () => {
    const mock = createMock(mixedWorld());
    mock.repos = () => Promise.reject(new Error("꺼짐"));
    const s = createLibraryStore(mock);
    await s.getState().load();
    expect(s.getState().loadError).toEqual({ code: "internal", detail: "Error: 꺼짐" });
  });

  it("refreshAll이 끝난 시각을 lastRefreshAllAt에 둔다", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const s = createLibraryStore(createMock(mixedWorld()));
    await s.getState().load();
    expect(s.getState().lastRefreshAllAt).toBeNull();
    await s.getState().refreshAll();
    expect(s.getState().lastRefreshAllAt).toBe(1_000_000);
  });
});

describe("목록 다시 읽기의 순서", () => {
  /** repos()가 부를 때마다 손으로 풀 약속을 돌려주는 가짜 */
  function held() {
    const mock = createMock(mixedWorld());
    const real = mock.repos.bind(mock);
    const waits: Array<() => void> = [];
    mock.repos = async () => {
      const value = await real();
      await new Promise<void>((r) => waits.push(r));
      return value;
    };
    const flush = () => new Promise((r) => setTimeout(r, 0));
    return { mock, waits, flush };
  }

  it("늦게 끝난 앞의 읽기가 구독 해제 뒤의 목록을 덮지 못한다", async () => {
    const { mock, waits, flush } = held();
    const s = createLibraryStore(mock);
    const loading = s.getState().load();
    await flush();
    waits.shift()!();
    await loading;
    // 새로고침의 목록 읽기를 붙잡아 둔 채로 해제한다
    const refreshing = s.getState().refresh(KEY);
    await flush();
    await s.getState().unsubscribe(KEY);
    expect(s.getState().repos.some((r) => r.key === KEY)).toBe(false);
    waits.shift()!();
    await refreshing;
    expect(s.getState().repos.some((r) => r.key === KEY)).toBe(false);
  });

  it("나중에 시작한 읽기만 반영한다", async () => {
    const { mock, waits, flush } = held();
    const s = createLibraryStore(mock);
    const first = s.getState().load();
    await flush();
    const subscribing = s.getState().subscribe("someone/new-lib");
    await flush();
    await flush();
    expect(waits).toHaveLength(2);
    // 구독 뒤의 읽기가 먼저 끝나고, 앞의 읽기가 나중에 끝난다
    waits[1]();
    await subscribing;
    expect(s.getState().repos.some((r) => r.key === "someone/new-lib")).toBe(true);
    waits[0]();
    await first;
    expect(s.getState().repos.some((r) => r.key === "someone/new-lib")).toBe(true);
  });

  it("바뀐 새로고침은 목록과 version을 한 번에 반영한다", async () => {
    const mock = createMock(mixedWorld());
    const s = createLibraryStore(mock);
    await s.getState().load();
    mock.fillEmpty("someone/empty-lib");
    const seen: Array<{ empty: boolean | undefined; version: number | undefined }> = [];
    s.subscribe((st) => seen.push({ empty: st.repos.find((r) => r.key === "someone/empty-lib")?.empty, version: st.version["someone/empty-lib"] }));
    await s.getState().refresh("someone/empty-lib");
    // version이 늘어난 첫 상태에서 이미 목록은 비어 있지 않다
    const bumped = seen.find((x) => x.version === 1);
    expect(bumped?.empty).toBe(false);
  });
});

describe("useLibrary 묶음 캐시", () => {
  const view = (id: string, title: string) => ({
    info: { id, title, parentId: null, tags: [], source: null, aaCount: 0 },
    folders: [],
    entries: [],
  });
  const loadedStore = async () => {
    const s = createLibraryStore(createMock(mixedWorld()));
    await s.getState().load();
    return s;
  };

  it("setBundle은 저장소와 묶음 ID로 마지막 내용을 둔다", async () => {
    const s = await loadedStore();
    s.getState().setBundle(KEY, view("b1", "첫"));
    expect(s.getState().bundles[`${KEY}:b1`].info.title).toBe("첫");
    s.getState().setBundle(KEY, view("b1", "둘"));
    expect(s.getState().bundles[`${KEY}:b1`].info.title).toBe("둘");
  });

  it("목록에 없는 저장소의 묶음은 두지 않는다", async () => {
    const s = await loadedStore();
    s.getState().setBundle("nobody/gone", view("b1", "늦게 온 것"));
    expect(s.getState().bundles).toEqual({});
  });

  it("evictBundle은 그 묶음 하나만 버린다", async () => {
    const s = await loadedStore();
    s.getState().setBundle(KEY, view("b1", "A"));
    s.getState().setBundle(KEY, view("b2", "B"));
    s.getState().evictBundle(KEY, "b1");
    expect(Object.keys(s.getState().bundles)).toEqual([`${KEY}:b2`]);
    const before = s.getState().bundles;
    s.getState().evictBundle(KEY, "없음");
    expect(s.getState().bundles).toBe(before);
  });

  it("구독을 해제하면 그 저장소의 캐시만 버린다", async () => {
    const s = await loadedStore();
    s.getState().setBundle(KEY, view("b1", "A"));
    s.getState().setBundle("someone/empty-lib", view("b2", "B"));
    await s.getState().unsubscribe(KEY);
    expect(Object.keys(s.getState().bundles)).toEqual(["someone/empty-lib:b2"]);
  });
});
