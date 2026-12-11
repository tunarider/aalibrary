import { act } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMock, setApiForTests, type Children, type MockApi } from "../api";
import { mixedWorld } from "../test/worlds";
import { useLibrary } from "../state/library";
import { useTreeData } from "./useTreeData";

const tree0 = useTreeData.getState();
const lib0 = useLibrary.getState();
const KEY = "someone/샘플";
/** 주소 형식이 ASCII인 구독(목 서버의 구독 주소 검사가 ASCII만 받는다) */
const ASCII = "someone/offline-lib";
let mock: MockApi;

async function setup(): Promise<void> {
  mock = createMock(mixedWorld());
  setApiForTests(mock);
  useLibrary.setState(lib0, true);
  useTreeData.setState(tree0, true);
  await useLibrary.getState().load();
}
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

beforeEach(setup);

describe("useTreeData", () => {
  it("처음 펼칠 때 children을 읽고, 접었다 다시 펼치면 다시 읽지 않는다", async () => {
    const spy = vi.spyOn(mock, "children");
    await act(async () => useTreeData.getState().toggle(`repo:${KEY}`));
    await settle();
    expect(useTreeData.getState().expanded.has(`repo:${KEY}`)).toBe(true);
    expect(useTreeData.getState().children.get(`repo:${KEY}`)?.folders.length).toBeGreaterThan(0);
    await act(async () => useTreeData.getState().toggle(`repo:${KEY}`));
    await act(async () => useTreeData.getState().toggle(`repo:${KEY}`));
    await settle();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(KEY, null);
  });

  it("펼쳐 둔 빈 저장소에 첫 내용이 오면 새로고침 뒤 그 내용이 보인다", async () => {
    const id = "repo:someone/empty-lib";
    await act(async () => useTreeData.getState().toggle(id));
    await settle();
    expect(useTreeData.getState().children.has(id)).toBe(false);
    mock.fillEmpty("someone/empty-lib");
    await act(async () => useLibrary.getState().refresh("someone/empty-lib"));
    await settle();
    const c = useTreeData.getState().children.get(id);
    expect(c?.folders.map((f) => f.name)).toEqual(["새 폴더"]);
  });

  it("repo.empty 저장소는 children을 부르지 않는다", async () => {
    const spy = vi.spyOn(mock, "children");
    await act(async () => useTreeData.getState().toggle("repo:someone/empty-lib"));
    await settle();
    expect(useTreeData.getState().expanded.has("repo:someone/empty-lib")).toBe(true);
    expect(spy).not.toHaveBeenCalled();
  });

  it("읽기에 실패하면 failed에 오류가 남고, 다시 펼치면 다시 읽는다", async () => {
    mock.failNext("children", { code: "network" });
    await act(async () => useTreeData.getState().toggle(`repo:${KEY}`));
    await settle();
    expect(useTreeData.getState().failed.get(`repo:${KEY}`)).toEqual({ code: "network" });
    await act(async () => useTreeData.getState().toggle(`repo:${KEY}`));
    await act(async () => useTreeData.getState().toggle(`repo:${KEY}`));
    await settle();
    expect(useTreeData.getState().failed.has(`repo:${KEY}`)).toBe(false);
    expect(useTreeData.getState().children.has(`repo:${KEY}`)).toBe(true);
  });

  it("묶음을 펼치면 api.items로 항목을 읽는다", async () => {
    const { bundles } = await mock.children(KEY, null);
    const id = bundles[0].id;
    await act(async () => useTreeData.getState().toggle(`bundle:${KEY}:${id}`));
    await settle();
    expect(useTreeData.getState().items.get(`bundle:${KEY}:${id}`)?.length).toBe(1);
  });

  it("version이 바뀌면 펼친 노드만 다시 읽고, 새 응답이 올 때까지 이전 내용을 둔다", async () => {
    await act(async () => useTreeData.getState().expand([`repo:${KEY}`]));
    await settle();
    useTreeData.getState().sync(useLibrary.getState().repos, useLibrary.getState().version);
    const before = useTreeData.getState().children.get(`repo:${KEY}`);
    const real = mock.children.bind(mock);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const spy = vi.spyOn(mock, "children").mockImplementation(async (k, p) => {
      await gate;
      return real(k, p);
    });
    act(() => useTreeData.getState().sync(useLibrary.getState().repos, { [KEY]: 1 }));
    expect(useTreeData.getState().children.get(`repo:${KEY}`)).toBe(before);
    await act(async () => release());
    await settle();
    expect(spy).toHaveBeenCalledTimes(1);
    const after = useTreeData.getState().children.get(`repo:${KEY}`);
    expect(after).toBeDefined();
    expect(after).not.toBe(before);
  });

  it("접혀 있던 노드의 낡은 내용은 버려서 다시 펼치면 다시 읽는다", async () => {
    const f1 = (await mock.children(KEY, null)).folders.find((f) => f.name === "やる夫系")!;
    await act(async () => useTreeData.getState().expand([`repo:${KEY}`, `folder:${KEY}:${f1.id}`]));
    await settle();
    act(() => useTreeData.getState().toggle(`folder:${KEY}:${f1.id}`));
    useTreeData.getState().sync(useLibrary.getState().repos, {});
    act(() => useTreeData.getState().sync(useLibrary.getState().repos, { [KEY]: 1 }));
    expect(useTreeData.getState().children.has(`folder:${KEY}:${f1.id}`)).toBe(false);
  });

  it("다시 읽은 결과에 없는 펼친 폴더는 펼침과 내용이 정리된다", async () => {
    const f1 = (await mock.children(KEY, null)).folders.find((f) => f.name === "やる夫系")!;
    const sub = (await mock.children(KEY, f1.id)).folders[0];
    await act(async () => useTreeData.getState().reveal(KEY, [f1, sub]));
    await settle();
    const real = mock.children.bind(mock);
    vi.spyOn(mock, "children").mockImplementation(async (k, p) => {
      const c = await real(k, p);
      return p === null ? { ...c, folders: c.folders.filter((f) => f.id !== f1.id) } : c;
    });
    useTreeData.getState().sync(useLibrary.getState().repos, {});
    act(() => useTreeData.getState().sync(useLibrary.getState().repos, { [KEY]: 1 }));
    await settle();
    const s = useTreeData.getState();
    expect([...s.expanded]).toEqual([`repo:${KEY}`]);
    expect([...s.children.keys()]).toEqual([`repo:${KEY}`]);
  });

  it("마지막 저장소를 구독 해제했다 다시 구독해도 트리가 지워지고 다시 읽는다", async () => {
    await act(async () => useTreeData.getState().expand([`repo:${ASCII}`]));
    await settle();
    // 로컬 저장소는 구독 해제가 아니라 지우기로만 없앤다
    await mock.deleteLocal("@local/sample00001");
    await act(async () => useLibrary.getState().load());
    for (const r of useLibrary.getState().repos) {
      if (r.key !== ASCII) await act(async () => useLibrary.getState().unsubscribe(r.key));
    }
    await act(async () => useLibrary.getState().unsubscribe(ASCII));
    expect(useLibrary.getState().repos).toHaveLength(0);
    expect(useTreeData.getState().expanded.size).toBe(0);
    await act(async () => void (await useLibrary.getState().subscribe(ASCII)));
    const spy = vi.spyOn(mock, "children");
    await act(async () => useTreeData.getState().toggle(`repo:${ASCII}`));
    await settle();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("구독 해제 전에 시작한 읽기의 응답은 다시 구독한 뒤에도 버린다", async () => {
    const real = mock.children.bind(mock);
    let release!: (c: Children) => void;
    const slow = new Promise<Children>((r) => (release = r));
    const spy = vi.spyOn(mock, "children").mockImplementationOnce(() => slow);
    spy.mockImplementation(real);
    await act(async () => useTreeData.getState().expand([`repo:${ASCII}`]));
    await act(async () => useLibrary.getState().unsubscribe(ASCII));
    await act(async () => void (await useLibrary.getState().subscribe(ASCII)));
    await act(async () => useTreeData.getState().expand([`repo:${ASCII}`]));
    await settle();
    await act(async () => release({ folders: [{ id: "stale", name: "옛 폴더", parentId: null }], bundles: [] }));
    await settle();
    expect(useTreeData.getState().children.get(`repo:${ASCII}`)?.folders.some((f) => f.id === "stale")).toBe(false);
  });

  it("무효화되기 전에 시작한 읽기의 응답은 버린다", async () => {
    const real = mock.children.bind(mock);
    let release!: (c: Children) => void;
    const slow = new Promise<Children>((r) => (release = r));
    const stale: Children = { folders: [{ id: "stale", name: "옛 폴더", parentId: null }], bundles: [] };
    const spy = vi.spyOn(mock, "children").mockImplementationOnce(() => slow);
    spy.mockImplementation(real);
    await act(async () => useTreeData.getState().expand([`repo:${KEY}`]));
    const repos = useLibrary.getState().repos;
    useTreeData.getState().sync(repos, { [KEY]: 0 });
    await act(async () => useTreeData.getState().sync(repos, { [KEY]: 1 }));
    await settle();
    await act(async () => release(stale));
    await settle();
    const got = useTreeData.getState().children.get(`repo:${KEY}`);
    expect(got?.folders.some((f) => f.id === "stale")).toBe(false);
    expect(got?.folders.length).toBeGreaterThan(0);
  });

  it("저장소가 목록에서 사라지면 그 저장소의 상태를 모두 지운다", async () => {
    await act(async () => useTreeData.getState().expand([`repo:${KEY}`]));
    await settle();
    const repos = useLibrary.getState().repos;
    useTreeData.getState().sync(repos, {});
    await act(async () => useTreeData.getState().sync(repos.filter((r) => r.key !== KEY), {}));
    const s = useTreeData.getState();
    expect(s.expanded.size).toBe(0);
    expect(s.children.size).toBe(0);
  });

  it("a move is applied atomically: B의 답이 A의 답보다 먼저 와도 어떤 순간에도 X가 두 부모에 함께 있지 않다", async () => {
    const top = await mock.children(KEY, null);
    const a = top.folders.find((f) => f.name === "やる夫系")!;
    const b = top.folders.find((f) => f.id !== a.id)!;
    const x = (await mock.children(KEY, a.id)).folders[0];
    await act(async () => useTreeData.getState().expand([`repo:${KEY}`, `folder:${KEY}:${a.id}`, `folder:${KEY}:${b.id}`]));
    await settle();
    expect(useTreeData.getState().children.get(`folder:${KEY}:${a.id}`)?.folders.some((f) => f.id === x.id)).toBe(true);
    // X가 A에서 B로 옮겨진 뒤의 답. 저마다 따로 풀어 B의 답이 먼저 오게 한다
    const real = mock.children.bind(mock);
    const gates = new Map<string | null, () => void>();
    vi.spyOn(mock, "children").mockImplementation(async (k, p) => {
      await new Promise<void>((r) => gates.set(p, r));
      const c = await real(k, p);
      if (p === a.id) return { ...c, folders: c.folders.filter((f) => f.id !== x.id) };
      if (p === b.id) return { ...c, folders: [...c.folders, { ...x, parentId: b.id }] };
      return c;
    });
    const parentsOfX = (): string[] =>
      [...useTreeData.getState().children].filter(([, c]) => c.folders.some((f) => f.id === x.id)).map(([k]) => k);
    const seen: string[][] = [];
    const unsub = useTreeData.subscribe(() => seen.push(parentsOfX()));
    useTreeData.getState().sync(useLibrary.getState().repos, {});
    act(() => useTreeData.getState().sync(useLibrary.getState().repos, { [KEY]: 1 }));
    await settle();
    for (const p of [b.id, null, a.id]) {
      await act(async () => gates.get(p)!());
      await settle();
    }
    unsub();
    expect(seen.every((parents) => parents.length <= 1)).toBe(true);
    expect(parentsOfX()).toEqual([`folder:${KEY}:${b.id}`]);
  });

  it("an older reload's answer is dropped when a newer one started", async () => {
    await act(async () => useTreeData.getState().expand([`repo:${KEY}`]));
    await settle();
    const real = mock.children.bind(mock);
    let release!: (c: Children) => void;
    const slow = new Promise<Children>((r) => (release = r));
    const spy = vi.spyOn(mock, "children").mockImplementationOnce(() => slow);
    spy.mockImplementation(real);
    act(() => useTreeData.getState().reload(KEY));
    await act(async () => useTreeData.getState().reload(KEY));
    await settle();
    await act(async () => release({ folders: [{ id: "stale", name: "옛 폴더", parentId: null }], bundles: [] }));
    await settle();
    const got = useTreeData.getState().children.get(`repo:${KEY}`);
    expect(got?.folders.some((f) => f.id === "stale")).toBe(false);
    expect(got?.folders.length).toBeGreaterThan(0);
  });

  it("a failed read keeps the previous children", async () => {
    const f1 = (await mock.children(KEY, null)).folders.find((f) => f.name === "やる夫系")!;
    await act(async () => useTreeData.getState().expand([`repo:${KEY}`, `folder:${KEY}:${f1.id}`]));
    await settle();
    const before = useTreeData.getState();
    const root0 = before.children.get(`repo:${KEY}`);
    const f10 = before.children.get(`folder:${KEY}:${f1.id}`);
    const real = mock.children.bind(mock);
    vi.spyOn(mock, "children").mockImplementation(async (k, p) => {
      if (p === f1.id) throw { code: "network" };
      return real(k, p);
    });
    useTreeData.getState().sync(useLibrary.getState().repos, {});
    act(() => useTreeData.getState().sync(useLibrary.getState().repos, { [KEY]: 1 }));
    await settle();
    const s = useTreeData.getState();
    expect(s.children.get(`repo:${KEY}`)).toBe(root0);
    expect(s.children.get(`folder:${KEY}:${f1.id}`)).toBe(f10);
    expect(s.failed.size).toBe(0);
  });

  it("reveal은 저장소, 폴더 사슬, 묶음을 펼친다", async () => {
    const f1 = (await mock.children(KEY, null)).folders.find((f) => f.name === "やる夫系")!;
    const sub = (await mock.children(KEY, f1.id)).folders[0];
    const b = (await mock.children(KEY, sub.id)).bundles[0];
    await act(async () => useTreeData.getState().reveal(KEY, [f1, sub], b.id));
    await settle();
    const s = useTreeData.getState();
    expect([...s.expanded].sort()).toEqual(
      [`repo:${KEY}`, `folder:${KEY}:${f1.id}`, `folder:${KEY}:${sub.id}`, `bundle:${KEY}:${b.id}`].sort(),
    );
    expect(s.items.has(`bundle:${KEY}:${b.id}`)).toBe(true);
  });
});
