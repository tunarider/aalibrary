import { describe, expect, it } from "vitest";
import { isEditable, isPublished } from "./editable";
import { createMock } from "./mock";
import { isValidRepoName, suggestName } from "./mockPublish";
import type { EditOp, RepoInfo } from "./types";

/** 지금 그 저장소가 보고 있는 브랜치(게시와 보내기에 보여 준 브랜치로 넘긴다) */
const on = async (m: { repos(): Promise<{ key: string; branch: string }[]> }, key: string): Promise<string> =>
  (await m.repos()).find((r) => r.key === key)?.branch ?? "";

const LOCAL = "@local/sample00001";
const code = async (p: Promise<unknown>): Promise<unknown> => p.then(() => null, (e: unknown) => e);

/** 로그인하고 `내 AA`를 내 저장소로 게시한 가짜 */
async function published(opts: { dirty?: boolean } = {}) {
  const m = createMock();
  await m.loginWait();
  const mine = await m.firstPublish(LOCAL, "My-AA", "처음 게시");
  if (opts.dirty) await m.edit(mine.key, { op: "set_repo_title", title: "바뀐 제목" });
  return { m, key: mine.key };
}
const sampleBundle = async (m: ReturnType<typeof createMock>, key: string) => {
  const root = await m.children(key, null);
  const f = root.folders[0];
  return (await m.children(key, f.id)).bundles[0];
};

describe("계정", () => {
  it("계정의 서랍에서는 주인이 나인 저장소(대소문자 무시)가 내 저장소다", async () => {
    const m = createMock();
    expect((await m.account()).account).toBeNull();
    // 로그인 안 함 서랍에서는 주인이 같아도 내 저장소가 아니다
    expect(await m.subscribe("TUNA/lib")).toMatchObject({ owned: false, editable: false });
    await m.loginStart();
    expect((await m.loginWait()).account).toEqual({ login: "tuna", id: 1 });
    expect((await m.account()).account).toEqual({ login: "tuna", id: 1 });
    expect(await m.subscribe("TUNA/lib")).toMatchObject({ owned: true, canPush: true, editable: true });
    expect(await m.subscribe("other/lib")).toMatchObject({ owned: false, canPush: false, editable: false });
  });
  it("취소한 로그인은 login_denied로 끝나고 계정이 없다", async () => {
    const m = createMock();
    await m.loginStart();
    const wait = m.loginWait();
    await m.loginCancel();
    expect(await code(wait)).toEqual({ code: "login_denied" });
    expect((await m.account()).account).toBeNull();
    m.setLogin("deny");
    await m.loginStart();
    expect(await code(m.loginWait())).toEqual({ code: "login_denied" });
    m.setLogin("timeout");
    expect(await code(m.loginWait())).toEqual({ code: "login_timeout" });
    expect(await m.account()).toMatchObject({ account: null, profile: "anon" });
  });
  it("기본 로그인 결과는 tuna", async () => {
    const m = createMock();
    expect((await m.loginStart()).userCode).not.toBe("");
    expect(await m.loginWait()).toMatchObject({ account: { login: "tuna", id: 1 }, profile: "u1" });
  });
  it("로그아웃하면 내 저장소는 그 계정의 서랍에 남는다", async () => {
    const { m, key } = await published();
    expect(await m.logout(false)).toMatchObject({ account: null, profile: "anon" });
    expect((await m.repos()).some((r) => r.key === key)).toBe(false);
    expect(await code(m.publish(key, await on(m, key), "m", false))).toEqual({ code: "login_required" });
    // 다른 계정의 서랍은 따로다
    m.signIn({ login: "else", id: 2 });
    expect(await m.repos()).toEqual([]);
    m.signIn({ login: "tuna", id: 1 });
    expect((await m.repos()).find((r) => r.key === key)).toMatchObject({ owned: true, linked: true });
  });
  it("openExternal은 GitHub 주소만 연다", async () => {
    const m = createMock();
    await m.openExternal("https://github.com/login/device");
    expect(m.opened).toEqual(["https://github.com/login/device"]);
    expect(await code(m.openExternal("https://evil.example/"))).toEqual({ code: "bad_address" });
    expect(m.opened).toHaveLength(1);
  });
});

describe("게시", () => {
  it("게시하면 초안이 비고 이력에 한 줄이 생기고 실행 취소가 비워진다", async () => {
    const { m, key } = await published({ dirty: true });
    expect((await m.pending(key)).canUndo).toBe(true);
    const before = (await m.history(key, null)).points.length;
    expect(await m.publish(key, await on(m, key), " 제목을 바꿈 ", false)).toEqual({ published: true, merged: false, conflicts: 0, branch: "main", place: "origin" });
    const page = await m.history(key, null);
    expect(page.points).toHaveLength(before + 1);
    expect(page.points[0].message).toBe("제목을 바꿈");
    const p = await m.pending(key);
    expect(p.changes).toEqual([]);
    expect(p.canUndo).toBe(false);
    expect((await m.repos()).find((r) => r.key === key)?.dirty).toBe(false);
    // 올릴 것이 없으면 published: false
    expect((await m.publish(key, await on(m, key), "또", false)).published).toBe(false);
  });
  it("로그인 없이 게시하면 login_required, 메시지가 비면 invalid_name", async () => {
    const { m, key } = await published({ dirty: true });
    await m.logout(false);
    expect(await code(m.publish(key, await on(m, key), "m", false))).toEqual({ code: "login_required" });
    await m.loginWait();
    expect(await code(m.publish(key, await on(m, key), "  ", false))).toEqual({ code: "invalid_name" });
    // 실패하면 아무것도 바뀌지 않는다
    expect((await m.pending(key)).changes).not.toEqual([]);
  });
  it("원격 편집이 쌓여 있으면 게시가 merged: true이고 두 변경이 모두 남는다", async () => {
    const { m, key } = await published();
    const b = await sampleBundle(m, key);
    await m.edit(key, { op: "rename_bundle", id: b.id, title: "내 이름" });
    const remote: EditOp = { op: "create_folder", parent: null, name: "원격 폴더" };
    m.remoteEdit(key, remote);
    m.setConflicts(key, [{ target: "bundle", id: b.id, label: "내 이름", field: "title", resolution: "published" }]);
    const preview = await m.publishPreview(key);
    expect(preview.outgoing.bundlesModified).toBe(1);
    expect(preview.incoming?.foldersAdded).toBe(1);
    expect(preview.conflicts).toHaveLength(1);
    expect(preview.publishes).toBe(true);
    expect(await m.publish(key, await on(m, key), "합침", false)).toEqual({ published: true, merged: true, conflicts: 1, branch: "main", place: "origin" });
    expect((await m.children(key, null)).folders.map((f) => f.name)).toContain("원격 폴더");
    expect((await m.bundle(key, b.id)).info.title).toBe("내 이름");
    expect((await m.pending(key)).changes).toEqual([]);
    // 겹침은 한 번 쓰면 비워진다
    expect((await m.publishPreview(key)).conflicts).toEqual([]);
  });
  it("연동되지 않은 저장소의 미리보기는 read_only", async () => {
    const m = createMock();
    await m.loginWait();
    expect(await code(m.publishPreview(LOCAL))).toEqual({ code: "read_only", key: LOCAL });
  });
  it("새로고침이 원격 편집을 받아 오고 내 초안의 변경은 pending에 남는다", async () => {
    const { m, key } = await published({ dirty: true });
    m.remoteEdit(key, { op: "create_folder", parent: null, name: "원격 폴더" });
    const points = (await m.history(key, null)).points.length;
    expect(await m.refresh(key)).toMatchObject({ changed: true, mergedConflicts: 0, notes: [], repo: { key, dirty: true } });
    expect((await m.children(key, null)).folders.map((f) => f.name)).toContain("원격 폴더");
    expect((await m.history(key, null)).points).toHaveLength(points + 1);
    const p = await m.pending(key);
    expect(p.changes).toEqual([{ kind: "repo_modified" }]);
    expect(p.canUndo).toBe(false);
  });
  it("원격이 그대로면 새로고침은 changed: false이고 실행 취소를 비우지 않는다", async () => {
    const { m, key } = await published({ dirty: true });
    expect(await m.refresh(key)).toMatchObject({ changed: false, mergedConflicts: 0, notes: [] });
    expect((await m.pending(key)).canUndo).toBe(true);
    // 적용되지 않는 편집만 쌓였을 때도 그렇다
    m.remoteEdit(key, { op: "delete_folder", id: "없는폴더" });
    expect((await m.refresh(key)).changed).toBe(false);
  });
  it("게시한 저장소에 savePoint와 deleteLocal은 read_only, unsubscribe는 된다", async () => {
    const { m, key } = await published({ dirty: true });
    expect(await code(m.savePoint(key, "m"))).toEqual({ code: "read_only", key });
    expect(await code(m.deleteLocal(key))).toEqual({ code: "read_only", key });
    await m.unsubscribe(key);
    expect(await code(m.pending(key))).toEqual({ code: "unknown_repo", key });
    const local = await m.createLocal("다른 서고");
    expect(await code(m.unsubscribe(local.key))).toEqual({ code: "read_only", key: local.key });
  });
  it("빈 내 저장소는 고칠 수 없다", async () => {
    const m = createMock({ repos: [], drawers: { u1: [{ info: { key: "tuna/empty", title: "empty", empty: true }, folders: [], bundles: [] }] } });
    await m.loginWait();
    const info = (await m.repos()).find((r) => r.key === "tuna/empty") as RepoInfo;
    expect(info).toMatchObject({ owned: true, editable: false });
    expect(isPublished(info)).toBe(true);
    expect(isEditable(info)).toBe(false);
    expect(await code(m.edit(info.key, { op: "create_folder", parent: null, name: "x" }))).toEqual({ code: "read_only", key: info.key });
  });
  it("시드의 내 저장소는 고칠 수 있다", async () => {
    const m = createMock();
    await m.loginWait();
    const info = (await m.repos()).find((r) => r.key === "tuna/특수효과") as RepoInfo;
    expect(isEditable(info)).toBe(true);
    expect(isPublished(info)).toBe(true);
    expect((await m.edit(info.key, { op: "set_repo_title", title: "새 제목" })).dirty).toBe(true);
  });
});

describe("처음 게시", () => {
  it("처음 게시하면 키가 바뀌고 옛 키는 unknown_repo다. 이력의 줄 수는 저장 지점 수 + 변경 한 줄", async () => {
    const m = createMock();
    await m.loginWait();
    const local = (await m.repos()).find((r) => r.key === LOCAL)!;
    await m.edit(local.key, { op: "create_folder", parent: null, name: "저장한 폴더" });
    await m.savePoint(local.key, "하나");
    await m.edit(local.key, { op: "create_folder", parent: null, name: "안 저장한 폴더" });
    const oldIds = (await m.history(local.key, null)).points.map((p) => p.id);
    const check = await m.firstPublishCheck(local.key);
    expect(check).toEqual({ suggestedName: "AA", savePoints: 1, hasPending: true, title: local.title });
    const first = await m.firstPublish(local.key, "My-AA", " 게시 전 변경 ");
    expect(first).toMatchObject({ key: "tuna/my-aa", owner: "tuna", name: "My-AA", linked: true, owned: true, editable: true, dirty: false });
    expect(await code(m.pending(local.key))).toEqual({ code: "unknown_repo", key: local.key });
    const page = await m.history(first.key, null);
    expect(page.points).toHaveLength(3);
    expect(page.points[0].message).toBe("게시 전 변경");
    expect(page.points.map((p) => p.id).some((id) => oldIds.includes(id))).toBe(false);
    expect((await m.pending(first.key)).canUndo).toBe(false);
    expect((await m.children(first.key, null)).folders.map((f) => f.name)).toContain("안 저장한 폴더");
  });
  it("변경이 없으면 pendingMessage가 비어도 된다", async () => {
    const m = createMock();
    await m.loginWait();
    const local = (await m.repos()).find((r) => r.key === LOCAL)!;
    expect((await m.firstPublishCheck(local.key)).hasPending).toBe(false);
    const first = await m.firstPublish(local.key, "x", "");
    expect((await m.history(first.key, null)).points).toHaveLength(1);
  });
  it("검사 순서: read_only, bad_address, already_added, login_required, invalid_name", async () => {
    const m = createMock();
    const sub = "someone/샘플";
    const anonLocal = await m.createLocal("로그인 전 서고");
    expect(await code(m.firstPublish(sub, "x", "m"))).toEqual({ code: "read_only", key: sub });
    expect(await code(m.firstPublish(anonLocal.key, "나쁜 이름", "m"))).toEqual({ code: "bad_address" });
    expect(await code(m.firstPublish(anonLocal.key, "x", "m"))).toEqual({ code: "login_required" });
    await m.loginWait();
    await m.subscribe("other/x");
    await m.subscribe("tuna/taken");
    expect(await code(m.firstPublish(LOCAL, "Taken", "m"))).toEqual({ code: "already_added", key: "tuna/taken" });
    await m.edit(LOCAL, { op: "create_folder", parent: null, name: "f" });
    expect(await code(m.firstPublish(LOCAL, "ok", " "))).toEqual({ code: "invalid_name" });
    // 실패하면 아무것도 바뀌지 않는다
    expect((await m.repos()).find((r) => r.key === LOCAL)?.linked).toBe(false);
  });
  it("이름 규칙", () => {
    for (const ok of ["a", "A-b_c.d", "x".repeat(100)]) expect(isValidRepoName(ok), ok).toBe(true);
    for (const bad of ["", ".", "..", "a b", "한글", "x".repeat(101), "repo.git", "Repo.GIT", "a/b"]) expect(isValidRepoName(bad), bad).toBe(false);
  });
  it("이름 제안", () => {
    expect(suggestName("My AA 모음")).toBe("My-AA");
    expect(suggestName("  내 AA  ")).toBe("AA");
    expect(suggestName("모음")).toBe("aa-library");
    expect(suggestName("a -- b")).toBe("a-b");
    expect(suggestName(".-x_y.-")).toBe("x_y");
  });
});
