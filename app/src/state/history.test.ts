import { describe, expect, it, vi } from "vitest";
import { createMock, type MockApi } from "../api";
import { createHistoryStore, invalidateOnRefresh } from "./history";
import { createLibraryStore } from "./library";
import { accountWorld } from "../test/worlds";


const LOCAL = "@local/sample00001";
const SUB = "someone/샘플";

/** 로컬 저장소에 저장 지점을 n개 더 만든다 */
async function addPoints(mock: MockApi, n: number) {
  const bundle = (await mock.edit(LOCAL, { op: "create_bundle", parent: null, title: "묶음" })).created!;
  for (let i = 0; i < n; i++) {
    await mock.edit(LOCAL, { op: "add_aa", bundle, after: null, title: `AA ${i}`, body: `${i}` });
    await mock.savePoint(LOCAL, `저장 ${i}`);
  }
}

describe("useHistory", () => {
  it("load가 첫 쪽을 채운다", async () => {
    const mock = createMock(accountWorld());
    const h = createHistoryStore(mock);
    const p = h.getState().load(SUB);
    expect(h.getState().pages[SUB]).toMatchObject({ points: [], loading: true, error: null });
    await p;
    const page = h.getState().pages[SUB];
    expect(page.loading).toBe(false);
    expect(page.points.map((x) => x.message)).toEqual(["미분류 묶음 더함", "웃는 얼굴 고침", "처음 모음"]);
    expect(page.next).toBeNull();
  });

  it("more가 다음 쪽을 잇는다", async () => {
    const mock = createMock(accountWorld());
    await addPoints(mock, 35);
    const h = createHistoryStore(mock);
    await h.getState().load(LOCAL);
    expect(h.getState().pages[LOCAL].points).toHaveLength(30);
    expect(h.getState().pages[LOCAL].next).not.toBeNull();
    await h.getState().more(LOCAL);
    const page = h.getState().pages[LOCAL];
    expect(page.points).toHaveLength(36);
    expect(page.points[0].message).toBe("저장 34");
    expect(page.points[35].first).toBe(true);
    expect(new Set(page.points.map((x) => x.id)).size).toBe(36);
    expect(page.next).toBeNull();
  });

  it("겹쳐 부른 load는 한 번만 읽고, 다 읽은 뒤의 load도 다시 읽지 않는다", async () => {
    const mock = createMock(accountWorld());
    const spy = vi.spyOn(mock, "history");
    const h = createHistoryStore(mock);
    await Promise.all([h.getState().load(SUB), h.getState().load(SUB)]);
    await h.getState().load(SUB);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("invalidate 뒤 load가 다시 읽고 새 저장 지점이 맨 위에 온다", async () => {
    const mock = createMock(accountWorld());
    const spy = vi.spyOn(mock, "history");
    const h = createHistoryStore(mock);
    await h.getState().load(LOCAL);
    await addPoints(mock, 1);
    h.getState().invalidate(LOCAL);
    expect(h.getState().pages[LOCAL]).toBeUndefined();
    await h.getState().load(LOCAL);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(h.getState().pages[LOCAL].points[0].message).toBe("저장 0");
  });

  it("읽는 중에 invalidate하면 늦게 온 앞의 답은 버린다", async () => {
    const mock = createMock(accountWorld());
    const h = createHistoryStore(mock);
    const old = h.getState().load(LOCAL);
    await addPoints(mock, 1);
    h.getState().invalidate(LOCAL);
    const fresh = h.getState().load(LOCAL);
    await Promise.all([old, fresh]);
    expect(h.getState().pages[LOCAL].points.map((x) => x.message)).toEqual(["저장 0", "init"]);
  });

  it("오류가 담기고, 다시 load하면 읽는다", async () => {
    const mock = createMock(accountWorld());
    mock.failNext("history", { code: "network" });
    const h = createHistoryStore(mock);
    await h.getState().load(SUB);
    expect(h.getState().pages[SUB]).toMatchObject({ points: [], loading: false, error: { code: "network" } });
    await h.getState().load(SUB);
    expect(h.getState().pages[SUB].error).toBeNull();
    expect(h.getState().pages[SUB].points).toHaveLength(3);
  });

  it("more의 오류는 읽은 줄을 지키고 다시 more하면 잇는다", async () => {
    const mock = createMock(accountWorld());
    await addPoints(mock, 35);
    const h = createHistoryStore(mock);
    await h.getState().load(LOCAL);
    mock.failNext("history", { code: "network" });
    await h.getState().more(LOCAL);
    expect(h.getState().pages[LOCAL]).toMatchObject({ loading: false, error: { code: "network" } });
    expect(h.getState().pages[LOCAL].points).toHaveLength(30);
    await h.getState().more(LOCAL);
    expect(h.getState().pages[LOCAL].points).toHaveLength(36);
    expect(h.getState().pages[LOCAL].error).toBeNull();
  });

  it("새로고침으로 구독 저장소가 바뀌면 그 이력을 비운다. 목록에서 빠진 저장소도", async () => {
    const mock = createMock(accountWorld());
    const library = createLibraryStore(mock);
    await library.getState().load();
    const h = createHistoryStore(mock);
    const off = invalidateOnRefresh(h, library);
    await h.getState().load(SUB);
    await h.getState().load(LOCAL);
    mock.setRefreshResult(SUB, false);
    await library.getState().refresh(SUB);
    expect(h.getState().pages[SUB]).toBeDefined();
    mock.setRefreshResult(SUB, true);
    await library.getState().refresh(SUB);
    expect(h.getState().pages[SUB]).toBeUndefined();
    // 로컬 저장소의 편집은 저장 지점을 만들지 않는다
    await library.getState().changed(LOCAL);
    expect(h.getState().pages[LOCAL]).toBeDefined();
    await h.getState().load(SUB);
    await library.getState().unsubscribe(SUB);
    expect(h.getState().pages[SUB]).toBeUndefined();
    off();
  });
});
