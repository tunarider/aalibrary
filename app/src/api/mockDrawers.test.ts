import { describe, expect, it } from "vitest";
import { createMock } from "./mock";

const SPECIAL = "tuna/특수효과";
const SAMPLE = "someone/샘플";
const code = async (p: Promise<unknown>): Promise<unknown> => p.then(() => null, (e: unknown) => e);
const names = async (m: ReturnType<typeof createMock>, key: string) => (await m.branches(key)).map((b) => b.name);

async function signedIn() {
  const m = createMock();
  await m.loginWait();
  return m;
}

describe("서랍", () => {
  it("로그인하면 계정의 서랍으로 바뀌고 epoch가 는다", async () => {
    const m = createMock();
    const before = await m.account();
    expect(before).toMatchObject({ account: null, profile: "anon", login: null, expired: false, anonRepos: 0 });
    expect((await m.repos()).map((r) => r.key)).toEqual([SAMPLE]);
    const after = await m.loginWait();
    expect(after).toEqual({
      account: { login: "tuna", id: 1 }, profile: "u1", login: "tuna", expired: false, anonRepos: 1, epoch: before.epoch + 1,
    });
    expect(await m.account()).toEqual(after);
    const repos = await m.repos();
    expect(repos.map((r) => r.key)).toEqual(["@local/sample00001", SPECIAL, "club/공용-1관", SAMPLE]);
    expect(repos.map((r) => [r.linked, r.owned, r.canPush])).toEqual([
      [false, false, false], [true, true, true], [true, false, true], [true, false, false],
    ]);
  });

  it("남겨 두고 로그아웃하면 다시 로그인했을 때 그대로다", async () => {
    const m = await signedIn();
    await m.createBranch(SPECIAL, "새-갈래", false);
    const epoch = (await m.account()).epoch;
    const out = await m.logout(false);
    expect(out).toMatchObject({ account: null, profile: "anon", login: null, epoch: epoch + 1 });
    expect((await m.repos()).map((r) => r.key)).toEqual([SAMPLE]);
    await m.loginWait();
    expect(await names(m, SPECIAL)).toContain("새-갈래");
    expect((await m.repos()).find((r) => r.key === SPECIAL)?.branch).toBe("새-갈래");
  });

  it("지우고 로그아웃하면 처음 상태로 돌아간다", async () => {
    const m = await signedIn();
    await m.createBranch(SPECIAL, "새-갈래", false);
    await m.createLocal("새 서고");
    await m.logout(true);
    await m.loginWait();
    expect(await names(m, SPECIAL)).not.toContain("새-갈래");
    expect((await m.repos()).find((r) => r.key === SPECIAL)?.branch).toBe("main");
    expect(await m.repos()).toHaveLength(4);
  });

  it("로그인 안 함 서랍의 저장소를 옮긴다", async () => {
    const m = await signedIn();
    expect((await m.account()).anonRepos).toBe(1);
    expect(await m.moveAnonRepos(null)).toEqual({ moved: [], merged: [{ key: SAMPLE, branches: [] }] });
    expect((await m.account()).anonRepos).toBe(0);
    expect(await m.repos()).toHaveLength(4);
    await m.logout(false);
    expect(await m.repos()).toEqual([]);
  });

  it("옮기면 없는 저장소는 통째로, 겹치는 브랜치 이름은 바꿔서 넣는다", async () => {
    const m = createMock();
    const local = await m.createLocal("로그인 전 서고");
    await m.createBranch(SAMPLE, "고침", false);
    await m.edit(SAMPLE, { op: "set_repo_title", title: "로그인 전 고침" });
    await m.loginWait();
    await m.createBranch(SAMPLE, "고침", false);
    const report = await m.moveAnonRepos(null);
    expect(report).toEqual({ moved: [local.key], merged: [{ key: SAMPLE, branches: [{ from: "고침", to: "고침-로그인전" }] }] });
    expect(await names(m, SAMPLE)).toEqual(["main", "고침", "고침-로그인전", "v2"]);
    await m.switchBranch(SAMPLE, "고침-로그인전");
    expect((await m.repos()).find((r) => r.key === SAMPLE)).toMatchObject({ title: "로그인 전 고침", dirty: true });
    expect((await m.repos()).some((r) => r.key === local.key)).toBe(true);
  });

  it("로그인 안 함 서랍에서는 옮기지 않는다", async () => {
    const m = createMock();
    expect(await code(m.moveAnonRepos(null))).toEqual({ code: "login_required" });
  });

  it("서랍 요약은 잃을 것의 수를 센다", async () => {
    const m = await signedIn();
    expect(await m.drawerSummary()).toEqual({ repos: 4, dirtyBranches: 0, unpublishedBranches: 0, unlinkedRepos: 1 });
    await m.createBranch(SPECIAL, "새-갈래", false);
    await m.edit(SPECIAL, { op: "set_repo_title", title: "고침" });
    expect(await m.drawerSummary()).toEqual({ repos: 4, dirtyBranches: 1, unpublishedBranches: 1, unlinkedRepos: 1 });
  });

  it("목록의 순서를 옮기고 화면 상태는 서랍마다 따로다", async () => {
    const m = await signedIn();
    await m.moveRepo(SAMPLE, SPECIAL);
    expect((await m.repos()).map((r) => r.key)).toEqual(["@local/sample00001", SAMPLE, SPECIAL, "club/공용-1관"]);
    await m.moveRepo("@local/sample00001", null);
    expect((await m.repos()).map((r) => r.key)).toEqual([SAMPLE, SPECIAL, "club/공용-1관", "@local/sample00001"]);
    expect(await code(m.moveRepo("no/such", null))).toEqual({ code: "unknown_repo", key: "no/such" });
    await m.setView({ pinned: ["a"] });
    expect(await m.getView()).toEqual({ pinned: ["a"] });
    await m.logout(false);
    expect(await m.getView()).toEqual({});
    await m.loginWait();
    expect(await m.getView()).toEqual({ pinned: ["a"] });
  });

  it("다른 계정으로 로그인하면 빈 서랍이 열린다", async () => {
    const m = createMock();
    m.setLogin("approve", { login: "kim", id: 9 });
    expect(await m.loginWait()).toMatchObject({ profile: "u9", login: "kim", anonRepos: 1 });
    expect(await m.repos()).toEqual([]);
  });
});
