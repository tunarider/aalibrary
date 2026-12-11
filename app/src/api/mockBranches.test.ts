import { describe, expect, it } from "vitest";
import { accountWorld } from "../test/worlds";
import { createMock, type MockApi } from "./mock";
import { DEFAULT_ACCOUNT } from "./mockDrawers";

const CLUB = "club/공용-1관";

/** 지금 그 저장소가 보고 있는 브랜치(게시와 보내기에 보여 준 브랜치로 넘긴다) */
const on = async (m: { repos(): Promise<{ key: string; branch: string }[]> }, key: string): Promise<string> =>
  (await m.repos()).find((r) => r.key === key)?.branch ?? "";

const SPECIAL = "tuna/특수효과";
const SAMPLE = "someone/샘플";
const code = async (p: Promise<unknown>): Promise<unknown> => p.then(() => null, (e: unknown) => e);
const info = async (m: MockApi, key: string) => (await m.repos()).find((r) => r.key === key)!;
const retitle = (title: string) => ({ op: "set_repo_title", title }) as const;

async function signedIn() {
  const m = createMock();
  await m.loginWait();
  return m;
}

describe("브랜치", () => {
  it("새 브랜치는 지금 모습에서 갈라지고 그 브랜치로 바뀐다", async () => {
    const m = await signedIn();
    await m.edit(SPECIAL, retitle("고친 제목"));
    const made = await m.createBranch(SPECIAL, "  갈래 ", false);
    expect(made).toMatchObject({ key: SPECIAL, branch: "갈래", defaultBranch: "main", editable: true, dirty: true, pending: 1, title: "고친 제목" });
    expect((await m.pending(SPECIAL)).changes).toEqual([{ kind: "repo_modified" }]);
    // 옮기지 않았으면 원래 브랜치에도 같은 변경이 남는다
    expect(await m.switchBranch(SPECIAL, "main")).toMatchObject({ branch: "main", dirty: true, title: "고친 제목" });
    // 옮기면 원래 브랜치는 비고 실행 취소도 남지 않는다
    expect(await m.createBranch(SPECIAL, "옮김", true)).toMatchObject({ branch: "옮김", dirty: true, title: "고친 제목" });
    expect(await m.switchBranch(SPECIAL, "main")).toMatchObject({ dirty: false, pending: 0, title: "특수효과" });
    expect((await m.pending(SPECIAL)).canUndo).toBe(false);
    const list = await m.branches(SPECIAL);
    expect(list.map((b) => b.name)).toEqual(["main", "갈래", "옮김", "주제"]);
    expect(list[0]).toMatchObject({ isDefault: true, mine: false, editable: true, place: "origin", published: true });
    expect(list[1]).toEqual({
      name: "갈래", isDefault: false, mine: true, editable: true, place: "origin", published: false, gone: false, replaced: false,
      pending: 1, behind: 0, proposal: null,
    });
    expect(list[3]).toMatchObject({ name: "주제", mine: true, published: true, pending: 0 });
  });

  it("브랜치마다 변경이 따로 남는다", async () => {
    const m = await signedIn();
    await m.createBranch(SPECIAL, "갈래", false);
    expect((await m.edit(SPECIAL, retitle("갈래 제목"))).dirty).toBe(true);
    await m.switchBranch(SPECIAL, "main");
    expect(await info(m, SPECIAL)).toMatchObject({ branch: "main", title: "특수효과", dirty: false });
    expect((await m.pending(SPECIAL)).changes).toEqual([]);
    expect((await m.edit(SPECIAL, retitle("본 제목"))).dirty).toBe(true);
    await m.switchBranch(SPECIAL, "갈래");
    expect(await info(m, SPECIAL)).toMatchObject({ branch: "갈래", title: "갈래 제목", dirty: true });
    // 실행 취소 목록도 브랜치마다 따로다
    expect((await m.undo(SPECIAL)).dirty).toBe(false);
    expect((await info(m, SPECIAL)).title).toBe("특수효과");
    await m.switchBranch(SPECIAL, "main");
    expect((await info(m, SPECIAL)).title).toBe("본 제목");
    // 검색도 지금 브랜치를 본다
    expect((await m.search("빛", 10)).map((h) => h.repoTitle)).toContain("본 제목");
  });

  it("읽기만 되는 브랜치는 고칠 수 없다", async () => {
    const m = createMock();
    expect(await info(m, SAMPLE)).toMatchObject({ branch: "main", editable: false, linked: true, owned: false });
    expect(await code(m.edit(SAMPLE, retitle("x")))).toEqual({ code: "read_only", key: SAMPLE });
    await m.switchBranch(SAMPLE, "v2");
    expect(await info(m, SAMPLE)).toMatchObject({ branch: "v2", editable: false });
    expect(await code(m.edit(SAMPLE, retitle("x")))).toEqual({ code: "read_only", key: SAMPLE });
    const v2 = (await m.branches(SAMPLE)).find((b) => b.name === "v2")!;
    // 남이 주인인 저장소의 브랜치는 내 사본에 있을 때만 게시된 것으로 본다(Rust의 remote_of)
    expect(v2).toMatchObject({ mine: false, editable: false, published: false, place: "fork" });
    // 읽기만 되는 브랜치에서도 갈라져 나온 내 브랜치는 고칠 수 있다
    await m.createBranch(SAMPLE, "내-고침", false);
    expect((await m.edit(SAMPLE, retitle("고침"))).changed).toBe(true);
  });

  it.each(["", "a b", "a..b", "Main", "주제"])("tuna/특수효과에서 받지 못하는 이름 %s", async (name) => {
    const m = await signedIn();
    const before = await m.branches(SPECIAL);
    const expected = name === "Main" || name === "주제" ? "branch_exists" : "invalid_branch_name";
    expect(await code(m.createBranch(SPECIAL, name, false))).toEqual({ code: expected });
    expect(await m.branches(SPECIAL)).toEqual(before);
    expect((await info(m, SPECIAL)).branch).toBe("main");
  });

  it.each(["-x", "a/", "/a", "a//b", "x.lock", "a~b", "a:b", "a@{b", "가".repeat(101)])("Rust처럼 받지 못하는 이름 %s", async (name) => {
    const m = await signedIn();
    expect(await code(m.createBranch(SPECIAL, name, false))).toEqual({ code: "invalid_branch_name" });
  });

  it("앞머리가 겹치거나 조합형만 다른 이름은 이미 있는 것으로 본다", async () => {
    const m = await signedIn();
    expect(await code(m.createBranch(SPECIAL, "주제/하나", false))).toEqual({ code: "branch_exists" });
    expect(await code(m.createBranch(SPECIAL, "main/x", false))).toEqual({ code: "branch_exists" });
    await m.createBranch(SPECIAL, "한", false);
    expect(await code(m.createBranch(SPECIAL, "한", false))).toEqual({ code: "branch_exists" });
    await m.createBranch(SPECIAL, "고침/하나", false);
    expect(await code(m.createBranch(SPECIAL, "고침", false))).toEqual({ code: "branch_exists" });
  });

  it("목록에 그대로 없는 이름으로는 바꾸지 않는다", async () => {
    const m = await signedIn();
    expect(await code(m.switchBranch(SPECIAL, "MAIN"))).toEqual({ code: "unknown_branch", key: SPECIAL, branch: "MAIN" });
    expect(await code(m.switchBranch(SPECIAL, "없음"))).toEqual({ code: "unknown_branch", key: SPECIAL, branch: "없음" });
  });

  it("이 컴퓨터에만 있는 내 브랜치만 지운다", async () => {
    const m = await signedIn();
    await m.createBranch(SPECIAL, "갈래", false);
    expect(await code(m.deleteBranch(SPECIAL, "갈래"))).toEqual({ code: "branch_in_use" });
    await m.switchBranch(SPECIAL, "main");
    expect(await code(m.deleteBranch(SPECIAL, "main"))).toEqual({ code: "branch_in_use" });
    expect(await code(m.deleteBranch(SPECIAL, "없음"))).toEqual({ code: "unknown_branch", key: SPECIAL, branch: "없음" });
    await m.deleteBranch(SPECIAL, "갈래");
    expect((await m.branches(SPECIAL)).map((b) => b.name)).toEqual(["main", "주제"]);
    await m.switchBranch(SAMPLE, "v2");
    await m.switchBranch(SAMPLE, "main");
    expect(await code(m.deleteBranch(SAMPLE, "v2"))).toEqual({ code: "branch_published" });
  });

  it("올라간 내 브랜치는 로그인해야 지운다", async () => {
    const m = createMock(accountWorld());
    expect(await code(m.deleteBranch(CLUB, "오타-정리"))).toEqual({ code: "login_required" });
    m.signIn(DEFAULT_ACCOUNT);
    await m.deleteBranch(CLUB, "오타-정리");
    expect((await m.branches(CLUB)).map((b) => b.name)).not.toContain("오타-정리");
  });

  it("delete_published_branch_marks_open_proposal_withdrawn", async () => {
    const m = createMock(accountWorld());
    m.signIn(DEFAULT_ACCOUNT);
    const before = (await m.branches(CLUB)).find((b) => b.name === "오타-정리");
    expect(before?.proposal?.state).toBe("open");
    await m.deleteBranch(CLUB, "오타-정리");
    expect((await m.sentProposals()).filter((p) => p.branch === "오타-정리")).toMatchObject([{ state: "withdrawn", reply: null }]);
  });

  it("create_branch_forgets_a_settled_proposal_of_the_same_name", async () => {
    const m = createMock(accountWorld());
    m.signIn(DEFAULT_ACCOUNT);
    await m.deleteBranch(CLUB, "오타-정리");
    const others = (await m.sentProposals()).filter((p) => p.branch !== "오타-정리");
    await m.createBranch(CLUB, "오타-정리", false);
    expect((await m.sentProposals()).filter((p) => p.branch === "오타-정리")).toEqual([]);
    expect((await m.sentProposals()).filter((p) => p.branch !== "오타-정리")).toEqual(others);
    expect((await m.branches(CLUB)).find((b) => b.name === "오타-정리")?.proposal).toBeNull();
  });

  it("게시된 모습으로 되돌리면 지금 브랜치의 변경이 모두 사라진다", async () => {
    const m = await signedIn();
    await m.edit(SPECIAL, retitle("고침"));
    await m.discardChanges(SPECIAL);
    expect(await info(m, SPECIAL)).toMatchObject({ dirty: false, pending: 0, title: "특수효과" });
    expect((await m.pending(SPECIAL)).canUndo).toBe(false);
    await m.discardChanges(SPECIAL);
  });

  it("기본 브랜치의 변경을 가져오면 뒤처진 수가 0이 된다", async () => {
    const m = await signedIn();
    await m.switchBranch(SPECIAL, "주제");
    expect(await code(m.bringDefault(SPECIAL))).toBeNull();
    await m.switchBranch(SPECIAL, "main");
    expect(await code(m.bringDefault(SPECIAL))).toEqual({ code: "read_only", key: SPECIAL });
    await m.edit(SPECIAL, { op: "create_folder", parent: null, name: "새 폴더" });
    await m.publish(SPECIAL, await on(m, SPECIAL), "폴더를 더함", false);
    expect((await m.branches(SPECIAL)).find((b) => b.name === "주제")?.behind).toBe(1);
    await m.switchBranch(SPECIAL, "주제");
    expect(await m.bringDefault(SPECIAL)).toEqual({ changed: true, conflicts: [] });
    expect((await m.children(SPECIAL, null)).folders.map((f) => f.name)).toContain("새 폴더");
    expect((await m.branches(SPECIAL)).find((b) => b.name === "주제")).toMatchObject({ behind: 0, pending: 1 });
    expect(await m.bringDefault(SPECIAL)).toEqual({ changed: false, conflicts: [] });
  });

  it("revert_drops_brought_and_undo_restores_it", async () => {
    const m = await signedIn();
    await m.edit(SPECIAL, { op: "create_folder", parent: null, name: "새 폴더" });
    await m.publish(SPECIAL, await on(m, SPECIAL), "폴더를 더함", false);
    await m.switchBranch(SPECIAL, "주제");
    await m.bringDefault(SPECIAL);
    expect((await m.drawerSummary()).dirtyBranches).toBe(1);
    expect(await m.restore(SPECIAL, { kind: "point", point: null })).toMatchObject({ changed: true, dirty: false });
    expect((await m.drawerSummary()).dirtyBranches).toBe(0);
    expect((await m.children(SPECIAL, null)).folders.map((f) => f.name)).not.toContain("새 폴더");
    await m.undo(SPECIAL);
    expect((await m.drawerSummary()).dirtyBranches).toBe(1);
    expect((await m.children(SPECIAL, null)).folders.map((f) => f.name)).toContain("새 폴더");
    await m.redo(SPECIAL);
    expect((await m.drawerSummary()).dirtyBranches).toBe(0);
  });

  it("사본이 없으면 게시가 copy_needed를 낸다", async () => {
    const m = await signedIn();
    await m.createBranch(SAMPLE, "내-고침", false);
    await m.edit(SAMPLE, retitle("고친 샘플"));
    expect(await code(m.publish(SAMPLE, await on(m, SAMPLE), "고침", false))).toEqual({ code: "copy_needed" });
    expect(await m.publish(SAMPLE, await on(m, SAMPLE), "고침", true)).toEqual({ published: true, merged: false, conflicts: 0, branch: "내-고침", place: "fork" });
    expect((await m.branches(SAMPLE)).find((b) => b.name === "내-고침")).toMatchObject({ published: true, pending: 0, place: "fork" });
    expect(await info(m, SAMPLE)).toMatchObject({ dirty: false, title: "고친 샘플" });
  });

  it("로그인하지 않으면 게시하지 못하고, 기본 브랜치나 남의 브랜치는 게시할 수 없다", async () => {
    const m = createMock();
    await m.createBranch(SAMPLE, "내-고침", false);
    await m.edit(SAMPLE, retitle("x"));
    expect(await code(m.publish(SAMPLE, await on(m, SAMPLE), "고침", true))).toEqual({ code: "login_required" });
    await m.loginWait();
    expect(await code(m.publish(SAMPLE, await on(m, SAMPLE), "고침", true))).toEqual({ code: "read_only", key: SAMPLE });
    await m.edit(SPECIAL, retitle("고침"));
    expect(await m.publishPreview(SPECIAL)).toMatchObject({ publishes: true, incoming: null, conflicts: [] });
    expect(await m.publish(SPECIAL, await on(m, SPECIAL), "고침", false)).toMatchObject({ published: true, branch: "main", place: "origin" });
    expect(await m.publishPreview(SPECIAL)).toMatchObject({ publishes: false });
    expect(await m.publish(SPECIAL, await on(m, SPECIAL), "고침", false)).toMatchObject({ published: false });
  });
});
