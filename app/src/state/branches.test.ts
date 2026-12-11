import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMock, setApiForTests, type BranchInfo, type MockApi } from "../api";
import { DEFAULT_ACCOUNT } from "../api/mockDrawers";
import { currentBranch, useBranches } from "./branches";
import { drawerChanged } from "./drawer";
import { useLibrary } from "./library";

const KEY = "tuna/특수효과";
const lib0 = useLibrary.getState();
let mock: MockApi;

beforeEach(async () => {
  mock = createMock();
  setApiForTests(mock);
  mock.signIn(DEFAULT_ACCOUNT);
  useLibrary.setState(lib0, true);
  useBranches.setState({ byRepo: {} });
  await useLibrary.getState().load();
});

const repo = () => useLibrary.getState().repos.find((r) => r.key === KEY)!;

describe("브랜치 목록", () => {
  it("읽어 둔 목록에서 지금 브랜치를 찾는다", async () => {
    expect(currentBranch(repo())).toBeUndefined();
    await useBranches.getState().load(KEY);
    expect(useBranches.getState().byRepo[KEY]!.map((b) => b.name)).toEqual(["main", "주제"]);
    expect(currentBranch(repo())).toMatchObject({ name: "main", isDefault: true });
  });

  it("drop은 읽어 둔 목록을 버리고, 그 전에 시작한 읽기의 답도 버린다", async () => {
    let release!: (v: BranchInfo[]) => void;
    vi.spyOn(mock, "branches").mockReturnValueOnce(new Promise((r) => (release = r)));
    const p = useBranches.getState().load(KEY);
    useBranches.getState().drop(KEY);
    release([{ name: "옛것" } as BranchInfo]);
    await p;
    expect(useBranches.getState().byRepo[KEY]).toBeUndefined();
  });

  it("서랍이 바뀌면 모두 버린다", async () => {
    await useBranches.getState().load(KEY);
    drawerChanged();
    expect(useBranches.getState().byRepo).toEqual({});
  });

  it("읽지 못하면 던지고 이전 목록은 그대로 둔다", async () => {
    await useBranches.getState().load(KEY);
    mock.failNext("branches", { code: "network" });
    await expect(useBranches.getState().load(KEY)).rejects.toEqual({ code: "network" });
    expect(useBranches.getState().byRepo[KEY]).toHaveLength(2);
  });
});
