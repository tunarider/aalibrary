import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMock, setApiForTests, type MockApi, type SearchHit } from "../api";
import { useLibrary } from "../state/library";
import { accountWorld } from "../test/worlds";
import { createSearchStore } from "./searchStore";

const LOCAL = "@local/sample00001";
const SUB = "someone/샘플";
const lib0 = useLibrary.getState();
let mock: MockApi;

const hit = (repoKey: string, title: string) => ({ repoKey, kind: "bundle", id: title, title }) as unknown as SearchHit;

beforeEach(async () => {
  mock = createMock(accountWorld());
  setApiForTests(mock);
  useLibrary.setState(lib0, true);
  await useLibrary.getState().load();
});

describe("repoChanged", () => {
  it("브랜치를 바꾼 저장소의 결과를 바로 빼고, 다시 찾는다", async () => {
    const store = createSearchStore();
    store.setState({ query: "AA", hits: [hit(LOCAL, "옛것"), hit(SUB, "남의 것")], status: "done" });
    let release!: (v: SearchHit[]) => void;
    vi.spyOn(mock, "search").mockReturnValueOnce(new Promise((r) => (release = r)));
    store.getState().repoChanged(LOCAL);
    expect(store.getState().hits.map((h) => h.title)).toEqual(["남의 것"]);
    expect(store.getState().status).toBe("loading");
    expect(mock.search).toHaveBeenCalledTimes(1);
    release([hit(LOCAL, "새것"), hit(SUB, "남의 것")]);
    await vi.waitFor(() => expect(store.getState().status).toBe("done"));
    expect(store.getState().hits.map((h) => h.title)).toEqual(["새것", "남의 것"]);
  });

  it("바꾸기 전에 시작한 찾기의 답은 늦게 와도 버린다", async () => {
    const store = createSearchStore();
    store.setState({ query: "AA" });
    let releaseOld!: (v: SearchHit[]) => void;
    const search = vi.spyOn(mock, "search");
    search.mockReturnValueOnce(new Promise((r) => (releaseOld = r)));
    store.getState().run();
    search.mockResolvedValueOnce([hit(SUB, "새 결과")]);
    store.getState().repoChanged(LOCAL);
    await vi.waitFor(() => expect(store.getState().status).toBe("done"));
    releaseOld([hit(LOCAL, "옛 브랜치")]);
    await new Promise((r) => setTimeout(r, 0));
    expect(store.getState().hits.map((h) => h.title)).toEqual(["새 결과"]);
  });

  it("찾을 말이 없으면 결과만 빼고 찾지 않는다", () => {
    const store = createSearchStore();
    store.setState({ query: "", hits: [hit(LOCAL, "x")] });
    const search = vi.spyOn(mock, "search");
    store.getState().repoChanged(LOCAL);
    expect(store.getState().hits).toEqual([]);
    expect(search).not.toHaveBeenCalled();
  });
});
