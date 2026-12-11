import { describe, expect, it } from "vitest";
import { createMock, defaultSeed, type MockSeed } from "./mock";
import { fileStem } from "./mockMlt";
import type {
  AppError, BundleInfo, ChangeView, CopyDest, CopySource, EditOp, EditOutcome, ImportFile, Progress, RepoInfo, RestoreOp, SavedTarget,
  ScannedFile,
} from "./types";

/** 계정의 서랍(`내 AA`가 든)으로 로그인한 가짜 */
async function signedIn(seed?: MockSeed) {
  const m = createMock(seed);
  await m.loginWait();
  return m;
}

async function bigBundle(m: ReturnType<typeof createMock>) {
  for (const r of await m.repos()) {
    if (r.empty || r.lastError) continue;
    const all: BundleInfo[] = [];
    const walk = async (parent: string | null) => {
      const c = await m.children(r.key, parent);
      all.push(...c.bundles);
      for (const f of c.folders) await walk(f.id);
    };
    await walk(null);
    const big = all.find((b) => b.aaCount >= 1000);
    if (big) return { key: r.key, id: big.id };
  }
  throw new Error("큰 묶음이 없다");
}

describe("createMock", () => {
  it("로그인 안 함 서랍에는 읽기만 되는 남의 저장소 하나", async () => {
    const m = createMock();
    const repos = await m.repos();
    expect(repos).toEqual([{
      key: "someone/샘플", owner: "someone", name: "샘플", title: "샘플 서고", empty: false, needsAppUpdate: false,
      linked: true, owned: false, canPush: false, defaultBranch: "main", branch: "main", editable: false, dirty: false,
      pending: 0, inbox: 0, refreshedAt: 1_765_000_000, lastError: null,
    }]);
  });
  it("AA 1,000개 묶음", async () => {
    const m = createMock();
    const { key, id } = await bigBundle(m);
    const v = await m.bundle(key, id);
    expect(v.entries.length).toBeGreaterThanOrEqual(1000);
    expect((await m.items(key, id)).length).toBe(v.entries.length);
    expect(v.entries.some((e) => e.kind === "section")).toBe(true);
    expect(v.entries.some((e) => e.kind === "aa" && e.title === null)).toBe(true);
  });
  it("ID는 영소문자와 숫자 10자", async () => {
    const m = createMock();
    const { id } = await bigBundle(m);
    expect(id).toMatch(/^[a-z0-9]{10}$/);
  });
  it("비동기로 응답한다", async () => {
    const m = createMock();
    // 동기 구현이면 호출 직후 이미 값이 바뀐다
    const p = m.copyText("abc");
    expect(m.lastCopied).toBeNull();
    await p;
    expect(m.lastCopied).toBe("abc");
  });
  it("잘못된 주소는 오류", async () => {
    const m = createMock();
    await expect(m.subscribe("")).rejects.toMatchObject({ code: "bad_address" });
    await expect(m.subscribe("x/y")).rejects.toMatchObject({ code: "not_found_or_private" });
  });
  it("구독과 해제", async () => {
    const m = createMock();
    const r = await m.subscribe("someone/new-lib");
    expect(r).toMatchObject({ key: "someone/new-lib", linked: true, owned: false, editable: false, branch: "main" });
    expect(await m.repos()).toHaveLength(2);
    await expect(m.subscribe("someone/new-lib")).rejects.toMatchObject({ code: "already_added" });
    await m.unsubscribe(r.key);
    expect(await m.repos()).toHaveLength(1);
    await expect(m.unsubscribe(r.key)).rejects.toMatchObject({ code: "unknown_repo" });
  });
  it("검색은 제목과 태그만 보고 본문은 보지 않는다", async () => {
    const m = createMock();
    const hits = await m.search("やる夫", 50);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.some((h) => h.kind === "folder")).toBe(true);
    expect(await m.search("　", 50)).toEqual([]);
    expect(await m.search("やる夫", 1)).toHaveLength(1);
  });
  it("설정이 메모리에서 동작한다", async () => {
    const m = createMock();
    await m.setSettings({ a: 1 });
    expect(await m.getSettings()).toEqual({ a: 1 });
  });
  it("copyText는 마지막 값을 기억한다", async () => {
    const m = createMock();
    expect(m.lastCopied).toBeNull();
    await m.copyText("abc");
    expect(m.lastCopied).toBe("abc");
  });
  it("removeBundle 뒤 bundle()은 unknown_bundle", async () => {
    const m = createMock();
    const { key, id } = await bigBundle(m);
    m.removeBundle(key, id);
    await expect(m.bundle(key, id)).rejects.toMatchObject({ code: "unknown_bundle" });
  });
  it("failNext는 한 번만 실패시킨다", async () => {
    const m = createMock();
    m.failNext("repos", { code: "network" });
    await expect(m.repos()).rejects.toMatchObject({ code: "network" });
    expect(await m.repos()).toHaveLength(1);
  });
  it("refresh 결과를 정할 수 있다", async () => {
    const m = createMock();
    const key = (await m.repos())[0].key;
    m.setRefreshResult(key, true);
    expect(await m.refresh(key)).toMatchObject({ changed: true, mergedConflicts: 0, notes: [], repo: { key } });
    expect(await m.refresh(key)).toMatchObject({ changed: false, mergedConflicts: 0, notes: [] });
  });
  it("모르는 폴더의 folder()는 빈 목록", async () => {
    const m = createMock();
    const key = (await m.repos())[0].key;
    expect(await m.folder(key, "nonexistent")).toEqual([]);
  });
  it("같은 seed로 만든 가짜끼리 상태를 공유하지 않는다", async () => {
    const seed = defaultSeed();
    const a = createMock(seed);
    const b = createMock(seed);
    const { key, id } = await bigBundle(a);
    a.removeBundle(key, id);
    await expect(a.bundle(key, id)).rejects.toMatchObject({ code: "unknown_bundle" });
    await expect(b.bundle(key, id)).resolves.toBeDefined();
  });
  it("seed로 내용을 바꿀 수 있다", async () => {
    const m = createMock({ repos: [] });
    expect(await m.repos()).toEqual([]);
  });
  it("폴더 결과의 folders는 실제 백엔드처럼 그 폴더의 상위만 담는다", async () => {
    const m = createMock();
    const hits = await m.search("やる夫", 50);
    const nested = hits.find((h) => h.kind === "folder" && h.title === "やる夫")!;
    expect(nested.folders.map((f) => f.name)).toEqual(["やる夫系"]);
    const top = hits.find((h) => h.kind === "folder" && h.title === "やる夫系")!;
    expect(top.folders).toEqual([]);
  });
  it("x/new는 앱 업데이트가 필요한 저장소", async () => {
    const m = createMock();
    await expect(m.subscribe("x/new")).rejects.toMatchObject({ code: "needs_app_update" });
    expect(await m.repos()).toHaveLength(1);
  });
  it("fillEmpty 뒤의 refresh는 빈 저장소에 내용을 채운다", async () => {
    const key = "someone/empty-lib";
    const m = createMock({ repos: [{ info: { key, title: "empty-lib", empty: true, refreshedAt: null }, folders: [], bundles: [] }] });
    m.fillEmpty(key);
    expect((await m.repos()).find((r) => r.key === key)?.empty).toBe(true);
    expect(await m.refresh(key)).toMatchObject({ changed: true, mergedConflicts: 0, notes: [], repo: { key, empty: false } });
    expect((await m.repos()).find((r) => r.key === key)?.empty).toBe(false);
    const top = await m.children(key, null);
    expect(top.folders.length + top.bundles.length).toBeGreaterThan(0);
    expect(await m.refresh(key)).toMatchObject({ changed: false, mergedConflicts: 0 });
  });
});

const LOCAL = "@local/sample00001";

/** 새 로컬 저장소와 편집 도우미 */
async function fresh() {
  const m = await signedIn();
  const key = (await m.createLocal("내 서고")).key;
  const edit = (op: EditOp) => m.edit(key, op);
  const made = async (op: EditOp): Promise<string> => {
    const o = await edit(op);
    expect(o.changed).toBe(true);
    return o.created!;
  };
  const bundle = (title = "묶음") => made({ op: "create_bundle", parent: null, title });
  const aa = (b: string, body: string, title: string | null = null, after: string | null = null) =>
    made({ op: "add_aa", bundle: b, after, title, body });
  const ids = async (b: string) => (await m.bundle(key, b)).entries.map((e) => e.id);
  const dirty = async () => (await m.repos()).find((r) => r.key === key)!.dirty;
  return { m, key, edit, made, bundle, aa, ids, dirty };
}

describe("로컬 저장소", () => {
  it("샘플 데이터에 편집할 거리가 든 로컬 저장소가 있다", async () => {
    const m = await signedIn();
    const r = (await m.repos()).find((x) => x.key === LOCAL) as RepoInfo;
    expect(r).toMatchObject({ linked: false, owned: false, editable: true, branch: "main", title: "내 AA", dirty: false, empty: false });
    const top = await m.children(LOCAL, null);
    expect(top.folders).toHaveLength(1);
    const inner = await m.children(LOCAL, top.folders[0].id);
    expect(inner.bundles).toHaveLength(1);
    const v = await m.bundle(LOCAL, inner.bundles[0].id);
    expect(v.entries.filter((e) => e.kind === "aa").length).toBeGreaterThanOrEqual(3);
    expect(v.entries.filter((e) => e.kind === "section")).toHaveLength(1);
  });
  it("create_local_trims_and_validates_title", async () => {
    const m = createMock();
    const r = await m.createLocal("  새 서고  ");
    expect(r).toMatchObject({ linked: false, editable: true, title: "새 서고", dirty: false, owner: "@local", refreshedAt: null });
    expect(r.key).toMatch(/^@local\/[a-z0-9]{10}$/);
    for (const bad of ["", "   ", "가\n나"])
      await expect(m.createLocal(bad)).rejects.toMatchObject({ code: "invalid_name" });
    expect(await m.repos()).toHaveLength(2);
  });
  it("unsubscribe_local_is_refused, refresh는 바뀐 것 없음, subscribe(@local)은 bad_address", async () => {
    const m = await signedIn();
    await expect(m.unsubscribe(LOCAL)).rejects.toEqual({ code: "read_only", key: LOCAL });
    expect(await m.refresh(LOCAL)).toMatchObject({ changed: false, mergedConflicts: 0, notes: [], repo: { key: LOCAL } });
    await expect(m.subscribe("@local/abcdefghij")).rejects.toMatchObject({ code: "bad_address" });
  });
  it("delete_local", async () => {
    const m = await signedIn();
    await m.deleteLocal(LOCAL);
    expect((await m.repos()).some((r) => r.key === LOCAL)).toBe(false);
    await expect(m.children(LOCAL, null)).rejects.toMatchObject({ code: "unknown_repo" });
    await expect(m.deleteLocal(LOCAL)).rejects.toMatchObject({ code: "unknown_repo" });
    await expect(m.deleteLocal("someone/샘플")).rejects.toEqual({ code: "read_only", key: "someone/샘플" });
  });
  it("edit_on_subscription_is_read_only", async () => {
    const m = createMock();
    const key = "someone/샘플";
    await expect(m.edit(key, { op: "set_repo_title", title: "x" })).rejects.toEqual({ code: "read_only", key });
    await expect(m.undo(key)).rejects.toMatchObject({ code: "read_only" });
    await expect(m.savePoint(key, "x")).rejects.toMatchObject({ code: "read_only" });
    const p = await m.pending(key);
    expect(p.changes).toEqual([]);
    expect(p.canUndo || p.canRedo).toBe(false);
    await expect(m.edit("no/such", { op: "set_repo_title", title: "x" })).rejects.toMatchObject({ code: "unknown_repo" });
  });
});

describe("폴더와 묶음의 편집", () => {
  it("폴더 만들기와 이름 바꾸기", async () => {
    const { m, key, edit, made, dirty } = await fresh();
    const a = await made({ op: "create_folder", parent: null, name: " 가 " });
    const b = await made({ op: "create_folder", parent: a, name: "나" });
    expect((await m.children(key, null)).folders.map((f) => f.name)).toEqual(["가"]);
    expect((await m.children(key, a)).folders[0].id).toBe(b);
    expect(await dirty()).toBe(true);
    const o = await edit({ op: "rename_folder", id: a, name: "새 이름" });
    expect(o.changed && o.created === null).toBe(true);
    expect((await m.children(key, null)).folders[0].name).toBe("새 이름");
    expect((await edit({ op: "rename_folder", id: a, name: "새 이름" })).changed).toBe(false);
    await expect(edit({ op: "rename_folder", id: "nope", name: "x" })).rejects.toMatchObject({ code: "unknown_folder" });
  });
  it("create_folder_under_missing_parent", async () => {
    const { key, edit, dirty } = await fresh();
    await expect(edit({ op: "create_folder", parent: "nope", name: "x" })).rejects.toEqual({
      code: "unknown_folder", key, folder: "nope",
    });
    expect(await dirty()).toBe(false);
  });
  it("이름 규칙: 비었거나 줄바꿈이 있으면 거절", async () => {
    const { edit, bundle } = await fresh();
    for (const bad of ["", "  ", "a\nb", "a\u0007"]) {
      await expect(edit({ op: "create_folder", parent: null, name: bad })).rejects.toMatchObject({ code: "invalid_name" });
      await expect(edit({ op: "create_bundle", parent: null, title: bad })).rejects.toMatchObject({ code: "invalid_name" });
      await expect(edit({ op: "set_repo_title", title: bad })).rejects.toMatchObject({ code: "invalid_name" });
    }
    const b = await bundle();
    await expect(edit({ op: "add_section", bundle: b, after: null, title: " " })).rejects.toMatchObject({ code: "invalid_name" });
    await expect(edit({ op: "add_aa", bundle: b, after: null, title: "a\nb", body: "" })).rejects.toMatchObject({ code: "invalid_name" });
  });
  it("move_folder_into_own_child_is_cycle", async () => {
    const { m, key, edit, made } = await fresh();
    const a = await made({ op: "create_folder", parent: null, name: "a" });
    const b = await made({ op: "create_folder", parent: a, name: "b" });
    for (const target of [a, b])
      await expect(edit({ op: "move_folder", id: a, parent: target })).rejects.toEqual({ code: "folder_cycle" });
    await expect(edit({ op: "move_folder", id: a, parent: "nope" })).rejects.toMatchObject({ code: "unknown_folder" });
    expect((await edit({ op: "move_folder", id: b, parent: null })).changed).toBe(true);
    expect((await m.children(key, null)).folders).toHaveLength(2);
    expect((await m.children(key, a)).folders).toEqual([]);
    expect((await edit({ op: "move_folder", id: b, parent: null })).changed).toBe(false);
  });
  it("delete_folder_removes_everything_under_it", async () => {
    const { m, key, edit, made, bundle } = await fresh();
    const a = await made({ op: "create_folder", parent: null, name: "a" });
    const b = await made({ op: "create_folder", parent: a, name: "b" });
    const inA = await made({ op: "create_bundle", parent: a, title: "A 안" });
    const inB = await made({ op: "create_bundle", parent: b, title: "B 안" });
    const keep = await bundle("남김");
    await edit({ op: "delete_folder", id: a });
    const top = await m.children(key, null);
    expect(top.folders).toEqual([]);
    expect(top.bundles.map((x) => x.id)).toEqual([keep]);
    for (const gone of [inA, inB]) await expect(m.bundle(key, gone)).rejects.toMatchObject({ code: "unknown_bundle" });
    await expect(edit({ op: "delete_folder", id: a })).rejects.toMatchObject({ code: "unknown_folder" });
  });
  it("묶음 만들기, 이름 바꾸기, 옮기기, 지우기", async () => {
    const { m, key, edit, made, bundle } = await fresh();
    const f = await made({ op: "create_folder", parent: null, name: "f" });
    const b = await bundle("제목");
    const v = await m.bundle(key, b);
    expect(v.info).toMatchObject({ title: "제목", aaCount: 0, tags: [], source: null });
    expect((await edit({ op: "rename_bundle", id: b, title: "제목" })).changed).toBe(false);
    expect((await edit({ op: "rename_bundle", id: b, title: " 새 제목 " })).changed).toBe(true);
    expect((await m.bundle(key, b)).info.title).toBe("새 제목");
    expect((await edit({ op: "move_bundle", id: b, parent: f })).changed).toBe(true);
    expect((await m.children(key, f)).bundles).toHaveLength(1);
    await expect(edit({ op: "move_bundle", id: b, parent: "nope" })).rejects.toMatchObject({ code: "unknown_folder" });
    await expect(edit({ op: "rename_bundle", id: "nope", title: "x" })).rejects.toMatchObject({ code: "unknown_bundle" });
    await edit({ op: "delete_bundle", id: b });
    await expect(m.bundle(key, b)).rejects.toMatchObject({ code: "unknown_bundle" });
    await expect(edit({ op: "delete_bundle", id: b })).rejects.toMatchObject({ code: "unknown_bundle" });
  });
  it("저장소 제목", async () => {
    const { m, key, edit } = await fresh();
    expect((await edit({ op: "set_repo_title", title: " 새 서고 " })).changed).toBe(true);
    expect((await m.repos()).find((r) => r.key === key)!.title).toBe("새 서고");
    expect((await edit({ op: "set_repo_title", title: "새 서고" })).changed).toBe(false);
  });
});

describe("AA와 구획의 편집", () => {
  it("add_aa_at_end_and_after", async () => {
    const { ids, bundle, aa } = await fresh();
    const b = await bundle();
    const x = await aa(b, "x");
    const n1 = await aa(b, "y");
    expect(await ids(b)).toEqual([x, n1]);
    const n2 = await aa(b, "z", null, x);
    expect(await ids(b)).toEqual([x, n2, n1]);
  });
  it("add_aa: 없는 앞 항목과 묶음, aaCount와 ID 형식", async () => {
    const { m, key, edit, bundle, aa } = await fresh();
    const b = await bundle();
    const id = await aa(b, "x");
    expect(id).toMatch(/^[a-z0-9]{10}$/);
    expect((await m.bundle(key, b)).info.aaCount).toBe(1);
    await expect(edit({ op: "add_aa", bundle: b, after: "nope", title: null, body: "" })).rejects.toEqual({
      code: "unknown_entry", key, bundle: b, entry: "nope",
    });
    await expect(edit({ op: "add_aa", bundle: "nope", after: null, title: null, body: "" })).rejects.toMatchObject({ code: "unknown_bundle" });
  });
  it("구획 만들기와 이름 바꾸기, 구획은 AA 수에 들지 않는다", async () => {
    const { m, key, edit, made, bundle, aa } = await fresh();
    const b = await bundle();
    await aa(b, "x");
    const s = await made({ op: "add_section", bundle: b, after: null, title: "구획" });
    expect((await m.bundle(key, b)).info.aaCount).toBe(1);
    await edit({ op: "set_entry_title", bundle: b, id: s, title: "새 구획" });
    const e = (await m.bundle(key, b)).entries.find((x) => x.id === s)!;
    expect(e).toMatchObject({ kind: "section", title: "새 구획" });
    await expect(edit({ op: "set_entry_title", bundle: b, id: s, title: null })).rejects.toMatchObject({ code: "invalid_name" });
  });
  it("set_entry_title_none_and_blank_clear_title", async () => {
    const { m, key, edit, bundle, aa } = await fresh();
    const b = await bundle();
    const a = await aa(b, "x", "제목");
    const title = async () => {
      const e = (await m.bundle(key, b)).entries[0];
      return e.kind === "aa" ? e.title : "구획";
    };
    expect(await title()).toBe("제목");
    expect((await edit({ op: "set_entry_title", bundle: b, id: a, title: " 다시 " })).changed).toBe(true);
    expect(await title()).toBe("다시");
    for (const clear of [null, "", "  "]) {
      await edit({ op: "set_entry_title", bundle: b, id: a, title: "채움" });
      expect((await edit({ op: "set_entry_title", bundle: b, id: a, title: clear })).changed).toBe(true);
      expect(await title()).toBeNull();
    }
    expect((await edit({ op: "set_entry_title", bundle: b, id: a, title: null })).changed).toBe(false);
    await expect(edit({ op: "set_entry_title", bundle: b, id: a, title: "a\nb" })).rejects.toMatchObject({ code: "invalid_name" });
    await expect(edit({ op: "set_entry_title", bundle: b, id: "nope", title: "x" })).rejects.toMatchObject({ code: "unknown_entry" });
  });
  it("set_body_normalizes_only_line_endings", async () => {
    const { m, key, edit, bundle, aa } = await fresh();
    const b = await bundle();
    const a = await aa(b, "");
    const body = async () => {
      const e = (await m.bundle(key, b)).entries[0];
      return e.kind === "aa" ? e.body : null;
    };
    await edit({ op: "set_body", bundle: b, id: a, body: "\n\u3000a  \r\n\r\n" });
    expect(await body()).toBe("\n\u3000a  \n\n");
    await edit({ op: "set_body", bundle: b, id: a, body: "a\rb" });
    expect(await body()).toBe("a\nb");
    expect((await edit({ op: "set_body", bundle: b, id: a, body: "" })).changed).toBe(true);
    expect(await body()).toBe("");
  });
  it("set_body_same_value_changes_nothing", async () => {
    const { m, key, edit, bundle, aa, made } = await fresh();
    const b = await bundle();
    const a = await aa(b, "x");
    const s = await made({ op: "add_section", bundle: b, after: null, title: "구획" });
    await m.savePoint(key, "기준");
    const o = await edit({ op: "set_body", bundle: b, id: a, body: "x" });
    expect(o).toEqual({ created: null, changed: false, dirty: false, canUndo: false, canRedo: false });
    // 구획의 본문은 고칠 수 없다
    await expect(edit({ op: "set_body", bundle: b, id: s, body: "x" })).rejects.toMatchObject({ code: "unknown_entry" });
  });
  it("delete_entries_all_or_nothing", async () => {
    const { m, key, edit, ids, bundle, aa } = await fresh();
    const b = await bundle();
    const x = await aa(b, "x");
    const y = await aa(b, "y");
    await expect(edit({ op: "delete_entries", bundle: b, ids: [x, "nope"] })).rejects.toMatchObject({ code: "unknown_entry" });
    expect(await ids(b)).toEqual([x, y]);
    expect((await edit({ op: "delete_entries", bundle: b, ids: [] })).changed).toBe(false);
    expect((await edit({ op: "delete_entries", bundle: b, ids: [x] })).changed).toBe(true);
    expect(await ids(b)).toEqual([y]);
    expect((await m.bundle(key, b)).info.aaCount).toBe(1);
  });
});

describe("항목 옮기기", () => {
  async function four() {
    const f = await fresh();
    const b = await f.bundle();
    const [a, bb, c, d] = [await f.aa(b, "a"), await f.aa(b, "b"), await f.aa(b, "c"), await f.aa(b, "d")];
    const mv = (list: string[], before: string | null) =>
      f.edit({ op: "move_entries", from: b, ids: list, to: b, before });
    return { ...f, b, a, bb, c, d, mv };
  }
  it("move_entries_reorders_within_bundle", async () => {
    const { ids, b, a, bb, c, d, mv } = await four();
    expect((await mv([a, c], d)).changed).toBe(true);
    expect(await ids(b)).toEqual([bb, a, c, d]);
    // 지금 자리에 그대로 놓으면 바뀐 것이 없다
    expect((await mv([a], bb)).changed).toBe(true);
    expect(await ids(b)).toEqual([a, bb, c, d]);
    expect((await mv([a], bb)).changed).toBe(false);
    expect((await mv([a], null)).changed).toBe(true);
    expect(await ids(b)).toEqual([bb, c, d, a]);
    // before가 옮기는 것 가운데 하나여도 된다
    expect((await mv([a, bb], d)).changed).toBe(true);
    expect(await ids(b)).toEqual([c, bb, a, d]); // 옮기는 것은 지금의 순서(bb, a)대로
  });
  it("move_entries_with_missing_ids_changes_nothing", async () => {
    const { ids, edit, b, a, bb, c, d, mv } = await four();
    const before = await ids(b);
    await expect(mv([a, "nope"], null)).rejects.toMatchObject({ code: "unknown_entry" });
    await expect(mv([a], "nope")).rejects.toMatchObject({ code: "unknown_entry" });
    await expect(edit({ op: "move_entries", from: "nope", ids: [a], to: b, before: null })).rejects.toMatchObject({ code: "unknown_bundle" });
    expect(await ids(b)).toEqual(before);
    expect((await mv([], null)).changed).toBe(false);
    expect([bb, c, d].length).toBe(3);
  });
  it("move_entries_to_other_bundle_keeps_ids", async () => {
    const { m, key, edit, ids, bundle, b, a, bb, c, d } = await four();
    const other = await bundle("다른");
    const x = await edit({ op: "add_aa", bundle: other, after: null, title: null, body: "x" });
    const o = await edit({ op: "move_entries", from: b, ids: [bb], to: other, before: x.created });
    expect(o.changed).toBe(true);
    expect(await ids(b)).toEqual([a, c, d]);
    expect(await ids(other)).toEqual([bb, x.created]);
    expect((await m.bundle(key, b)).info.aaCount).toBe(3);
    expect((await m.bundle(key, other)).info.aaCount).toBe(2);
  });
});

describe("실행 취소와 저장 지점", () => {
  it("undo_redo_walks_through_edits", async () => {
    const { m, key, edit, ids, bundle, aa } = await fresh();
    const b = await bundle();
    expect((await m.savePoint(key, "기준"))).toBe(true);
    const x = await aa(b, "x");
    const o = await edit({ op: "add_aa", bundle: b, after: x, title: null, body: "y" });
    expect(o).toMatchObject({ canUndo: true, canRedo: false });
    expect(await ids(b)).toHaveLength(2);

    expect(await m.undo(key)).toMatchObject({ changed: true, dirty: true, canUndo: true, canRedo: true });
    expect(await ids(b)).toEqual([x]);
    expect(await m.undo(key)).toMatchObject({ changed: true, dirty: false, canUndo: false, canRedo: true });
    expect(await ids(b)).toEqual([]);
    expect(await m.redo(key)).toMatchObject({ changed: true, dirty: true, canUndo: true, canRedo: true });
    expect(await ids(b)).toEqual([x]);
    const after = await edit({ op: "set_body", bundle: b, id: x, body: "z" });
    expect(after).toMatchObject({ canRedo: false, canUndo: true });
  });
  it("undo with nothing to undo changes nothing", async () => {
    const { m, key } = await fresh();
    const o: EditOutcome = await m.undo(key);
    expect(o).toEqual({ created: null, changed: false, dirty: false, canUndo: false, canRedo: false });
    expect((await m.redo(key)).changed).toBe(false);
  });
  it("editing_back_to_saved_state_clears_dirty", async () => {
    const { m, key, edit, dirty, bundle, aa } = await fresh();
    const b = await bundle();
    const a = await aa(b, "x", "원래");
    await m.savePoint(key, "기준");
    expect((await edit({ op: "set_entry_title", bundle: b, id: a, title: "바뀐" })).dirty).toBe(true);
    expect((await m.pending(key)).changes).not.toEqual([]);
    const o = await edit({ op: "set_entry_title", bundle: b, id: a, title: "원래" });
    expect(o).toMatchObject({ changed: true, dirty: false, canUndo: true });
    expect(await dirty()).toBe(false);
    const p = await m.pending(key);
    expect(p.changes).toEqual([]);
    expect(p.bundles).toEqual([]);
    expect((await m.undo(key)).dirty).toBe(true);
  });
  it("undo_limit_is_100", async () => {
    const { m, key, edit, bundle, aa } = await fresh();
    const b = await bundle();
    const a = await aa(b, "x", "t");
    for (let i = 0; i < 103; i++) await edit({ op: "set_entry_title", bundle: b, id: a, title: `제목${i}` });
    for (let i = 0; i < 100; i++) expect((await m.undo(key)).changed).toBe(true);
    expect(await m.undo(key)).toMatchObject({ changed: false, canUndo: false, canRedo: true });
  });
  it("pending_lists_changes", async () => {
    const { m, key, edit, made, bundle, aa } = await fresh();
    const b = await bundle("기존");
    const a1 = await aa(b, "일", "지울제목");
    const a2 = await aa(b, "이", "고칠제목");
    await m.savePoint(key, "기준");

    await made({ op: "create_folder", parent: null, name: "새 폴더" });
    const nb = await bundle("새 묶음");
    const n1 = await aa(b, "\n  첫줄\n둘째줄");
    await aa(b, "삼", "제목있음");
    await edit({ op: "set_body", bundle: b, id: a2, body: "고침" });
    await edit({ op: "delete_entries", bundle: b, ids: [a1] });
    await edit({ op: "add_section", bundle: b, after: null, title: "구획" });

    const p = await m.pending(key);
    expect(p.summary).toMatchObject({
      aaAdded: 2, aaModified: 1, aaRemoved: 1, foldersAdded: 1, bundlesAdded: 1, sectionsChanged: 1,
      bundlesModified: 0, manifestModified: false,
    });
    expect(p.canUndo && !p.canRedo).toBe(true);
    expect(p.changes).toContainEqual({ kind: "item_added", id: n1, label: "첫줄", section: false, bundleId: b });
    expect(p.changes).toContainEqual({ kind: "item_removed", id: a1, label: "지울제목", section: false, bundleId: b });
    expect(p.changes).toContainEqual({ kind: "item_modified", id: a2, label: "고칠제목", section: false, bundleId: b });
    expect(p.changes).toContainEqual({ kind: "bundle_added", id: nb, title: "새 묶음" });
    expect(p.changes.some((c) => c.kind === "item_added" && c.section && c.label === "구획")).toBe(true);
    expect(p.bundles).toEqual([b, nb].sort());
    // 순서: 폴더, 묶음, 항목
    const order = p.changes.map((c) => c.kind.split("_")[0]);
    expect(order.indexOf("folder")).toBeLessThan(order.indexOf("bundle"));
    expect(order.lastIndexOf("bundle")).toBeLessThan(order.indexOf("item"));
  });
  it("pending: 저장소 제목, 이름 바꾸기, 다른 묶음으로 옮김, 순서 바꿈, 지운 묶음", async () => {
    const { m, key, edit, made, bundle, aa } = await fresh();
    const b1 = await bundle("하나");
    const b2 = await bundle("둘");
    const gone = await bundle("지울");
    const x = await aa(b1, "x", "엑스");
    const y = await aa(b1, "y", "와이");
    const z = await aa(b2, "z", "제트");
    await m.savePoint(key, "기준");
    expect((await m.pending(key)).changes).toEqual([]);

    await edit({ op: "set_repo_title", title: "새 제목" });
    await edit({ op: "rename_bundle", id: b2, title: "둘둘" });
    await edit({ op: "move_entries", from: b1, ids: [y], to: b2, before: null });
    await edit({ op: "move_entries", from: b1, ids: [x], to: b1, before: null }); // 하나뿐이라 그대로
    await edit({ op: "delete_bundle", id: gone });
    const f = await made({ op: "create_folder", parent: null, name: "f" });
    await edit({ op: "rename_folder", id: f, name: "g" });
    const p = await m.pending(key);
    expect(p.summary).toMatchObject({ manifestModified: true, aaMoved: 1, bundlesRemoved: 1, bundlesModified: 1, foldersAdded: 1 });
    expect(p.changes[0]).toEqual({ kind: "repo_modified" });
    expect(p.changes).toContainEqual({ kind: "item_moved", id: y, label: "와이", section: false, bundleId: b2 });
    expect(p.changes).toContainEqual({ kind: "bundle_removed", id: gone, title: "지울" });
    expect(p.changes).toContainEqual({ kind: "folder_added", id: f, name: "g" });
    // 지운 묶음은 bundles에 없고, 옮겨 간 쪽과 나온 쪽이 모두 든다
    expect(p.bundles).toEqual([b1, b2].sort());
    expect(p.bundles).not.toContain(gone);
    expect(z).toBeDefined();

    // 같은 묶음 안에서 순서만 바꾸면 bundle_reordered
    await m.savePoint(key, "다음");
    const u = await made({ op: "add_aa", bundle: b2, after: null, title: "유", body: "u" });
    await m.savePoint(key, "다음 2");
    await edit({ op: "move_entries", from: b2, ids: [u], to: b2, before: z });
    const q = await m.pending(key);
    expect(q.changes).toEqual([{ kind: "bundle_reordered", id: b2, title: "둘둘" }]);
    expect(q.summary.bundlesModified).toBe(1);
  });
  it("지워진 항목의 라벨은 저장된 쪽에서 가져온다", async () => {
    const { m, key, edit, bundle, aa } = await fresh();
    const b = await bundle();
    const a = await aa(b, "\n\n  첫 줄  \n둘째", null);
    await m.savePoint(key, "기준");
    await edit({ op: "delete_entries", bundle: b, ids: [a] });
    expect((await m.pending(key)).changes).toEqual([
      { kind: "item_removed", id: a, label: "첫 줄", section: false, bundleId: b },
    ]);
  });
  it("save_point_moves_main_and_clears_draft", async () => {
    const { m, key, dirty, bundle, aa } = await fresh();
    const b = await bundle();
    await aa(b, "x");
    expect(await m.savePoint(key, "  AA 2개 추가 ")).toBe(true);
    expect(await m.undo(key)).toEqual({ created: null, changed: false, dirty: false, canUndo: false, canRedo: false });
    expect(await dirty()).toBe(false);
    expect((await m.pending(key)).changes).toEqual([]);
    expect((await m.items(key, b)).length).toBe(1);
    // 저장 지점 뒤의 편집은 새 기준 위에 쌓인다
    await aa(b, "y");
    expect(await dirty()).toBe(true);
    expect((await m.pending(key)).summary.aaAdded).toBe(1);
  });
  it("save_point without changes returns false, blank message is invalid", async () => {
    const { m, key, bundle, dirty } = await fresh();
    expect(await m.savePoint(key, "아무것도")).toBe(false);
    await bundle();
    await expect(m.savePoint(key, " \n ")).rejects.toEqual({ code: "invalid_name" });
    expect(await dirty()).toBe(true);
  });
  it("search_finds_draft_content", async () => {
    const { m, key, edit, bundle, aa } = await fresh();
    const b = await bundle();
    const a = await aa(b, "x", "처음");
    await m.savePoint(key, "기준");
    await edit({ op: "set_entry_title", bundle: b, id: a, title: "초안제목" });
    expect(await m.search("초안제목", 10)).toHaveLength(1);
    await m.undo(key);
    expect(await m.search("초안제목", 10)).toHaveLength(0);
    await m.redo(key);
    expect(await m.search("초안제목", 10)).toHaveLength(1);
  });
  it("편집은 이미 받아 간 결과를 바꾸지 않는다", async () => {
    const { m, key, edit, bundle, aa } = await fresh();
    const b = await bundle();
    await aa(b, "x");
    const seen = await m.bundle(key, b);
    await edit({ op: "add_aa", bundle: b, after: null, title: null, body: "y" });
    expect(seen.entries).toHaveLength(1);
    expect(seen.info.aaCount).toBe(1);
  });
});

describe("실제 백엔드와 같은 순서", () => {
  it("children은 이름(제목)순, 같으면 ID순, 코드 포인트 기준", async () => {
    const { m, key, made } = await fresh();
    for (const name of ["나", "𠀀", "가", "Ａ", "가"]) await made({ op: "create_folder", parent: null, name });
    for (const title of ["다", "가", "다"]) await made({ op: "create_bundle", parent: null, title });
    const c = await m.children(key, null);
    // U+FF21(전각 A)은 U+D7A3 이후 BMP, 𠀀(U+20000)은 그 뒤. UTF-16 비교면 𠀀가 앞선다
    expect(c.folders.map((f) => f.name)).toEqual(["가", "가", "나", "Ａ", "𠀀"]);
    expect(c.folders[0].id < c.folders[1].id).toBe(true);
    expect(c.bundles.map((b) => b.title)).toEqual(["가", "다", "다"]);
    expect(c.bundles[1].id < c.bundles[2].id).toBe(true);
  });
  it("search는 폴더, 묶음, AA 순에 제목순", async () => {
    const { m, made } = await fresh();
    const b = await made({ op: "create_bundle", parent: null, title: "zz묶음" });
    await made({ op: "add_aa", bundle: b, after: null, title: "zz아", body: "x" });
    await made({ op: "create_folder", parent: null, name: "zz폴더" });
    await made({ op: "create_bundle", parent: null, title: "zz가" });
    const hits = await m.search("zz", 50);
    expect(hits.map((h) => `${h.kind}:${h.title}`)).toEqual(["folder:zz폴더", "bundle:zz가", "bundle:zz묶음", "aa:zz아"]);
  });
  it("묶음이 없으면 이름이나 폴더가 틀려도 unknown_bundle", async () => {
    const { edit } = await fresh();
    const gone = "nopenopeno";
    await expect(edit({ op: "rename_bundle", id: gone, title: " " })).rejects.toMatchObject({ code: "unknown_bundle" });
    await expect(edit({ op: "move_bundle", id: gone, parent: "nope" })).rejects.toMatchObject({ code: "unknown_bundle" });
    await expect(edit({ op: "add_aa", bundle: gone, after: null, title: "a\nb", body: "" })).rejects.toMatchObject({ code: "unknown_bundle" });
    await expect(edit({ op: "add_section", bundle: gone, after: null, title: " " })).rejects.toMatchObject({ code: "unknown_bundle" });
  });
});

describe("복사", () => {
  const SUB = "someone/샘플";
  const toFolder = (parent: string | null = null, name: string | null = null): CopyDest => ({ kind: "folder", parent, name });
  const toBundle = (bundle: string, before: string | null = null): CopyDest => ({ kind: "bundle", bundle, before });
  const entriesOf = (bundle: string, ids: string[]): CopySource => ({ kind: "entries", bundle, ids });
  const bundleOf = (id: string): CopySource => ({ kind: "bundle", id });
  const folderOf = (id: string): CopySource => ({ kind: "folder", id });

  /** 샘플 구독 저장소의 기본 묶음과 폴더 */
  async function sample(m: ReturnType<typeof createMock>) {
    const top = await m.children(SUB, null);
    const yaruo = top.folders.find((f) => f.name === "やる夫系")!;
    const inner = (await m.children(SUB, yaruo.id)).folders[0];
    const kihon = (await m.children(SUB, inner.id)).bundles.find((b) => b.title === "基本")!;
    return { yaruo, inner, kihon };
  }

  it("copy_bundle_within_repo_gets_new_ids", async () => {
    const { m, key, bundle, aa, made, edit } = await fresh();
    const f = await made({ op: "create_folder", parent: null, name: "폴더" });
    const b = await bundle("基本");
    await aa(b, "본문1", "첫째");
    await edit({ op: "add_section", bundle: b, after: null, title: "구획" });
    await aa(b, "본문2");
    const before = (await m.bundle(key, b)).entries;
    const o = await m.copy(key, bundleOf(b), key, toFolder(f, " 基本 사본 "));
    expect(o).toMatchObject({ changed: true, dirty: true, canUndo: true, canRedo: false });
    expect(o.created).toHaveLength(1);
    expect(o.bundles).toEqual([{ from: b, to: o.created[0] }]);
    const v = await m.bundle(key, o.created[0]);
    expect(v.info).toMatchObject({ title: "基本 사본", parentId: f, source: null, aaCount: 2 });
    expect(v.entries).toHaveLength(3);
    v.entries.forEach((e, i) => {
      expect(e.id).not.toBe(before[i].id);
      expect(e.id).toMatch(/^[a-z0-9]{10}$/);
      expect({ ...e, id: "" }).toEqual({ ...before[i], id: "" });
    });
    expect(await m.bundle(key, b)).toMatchObject({ entries: before });
    // 이름이 없으면 제목 그대로, 최상위
    const o2 = await m.copy(key, bundleOf(b), key, toFolder());
    expect((await m.bundle(key, o2.created[0])).info).toMatchObject({ title: "基本", parentId: null });
  });
  it("copy_bundle_from_subscription_sets_source", async () => {
    const m = await signedIn();
    const { kihon } = await sample(m);
    const o = await m.copy(SUB, bundleOf(kihon.id), LOCAL, toFolder());
    const v = await m.bundle(LOCAL, o.created[0]);
    expect(v.info.source).toBe("https://github.com/someone/샘플");
    expect(v.entries).toHaveLength(3);
  });
  it("copy_bundle_keeps_existing_source", async () => {
    // 출처가 있는 구독 묶음을 만들려고 시드를 직접 고친다
    const seed = defaultSeed();
    const sub = seed.drawers!.u1.find((r) => r.info.key === SUB)!;
    const target = sub.bundles.find((b) => b.info.title === "基本")!;
    target.info.source = "https://example.com/x";
    const m = await signedIn(seed);
    const o = await m.copy(SUB, bundleOf(target.info.id), LOCAL, toFolder());
    expect((await m.bundle(LOCAL, o.created[0])).info.source).toBe("https://example.com/x");
  });
  it("copy_bundle_between_local_repos_has_no_source", async () => {
    const m = await signedIn();
    const other = (await m.createLocal("둘째")).key;
    const top = await m.children(LOCAL, null);
    const inner = (await m.children(LOCAL, top.folders[0].id)).bundles[0];
    const o = await m.copy(LOCAL, bundleOf(inner.id), other, toFolder());
    expect((await m.bundle(other, o.created[0])).info.source).toBeNull();
  });
  it("copy_folder_copies_subtree", async () => {
    const m = await signedIn();
    const { yaruo, inner } = await sample(m);
    const o = await m.copy(SUB, folderOf(yaruo.id), LOCAL, toFolder());
    expect(o.created).toHaveLength(1);
    expect(o.bundles).toHaveLength(3);
    const top = (await m.children(LOCAL, null)).folders.find((f) => f.id === o.created[0])!;
    expect(top).toMatchObject({ name: "やる夫系", parentId: null });
    expect(top.id).not.toBe(yaruo.id);
    const sub = (await m.children(LOCAL, top.id)).folders;
    expect(sub).toHaveLength(1);
    expect(sub[0]).toMatchObject({ name: "やる夫", parentId: top.id });
    expect(sub[0].id).not.toBe(inner.id);
    const orig = new Map<string, BundleInfo>();
    for (const f of [yaruo.id, inner.id]) for (const b of (await m.children(SUB, f)).bundles) orig.set(b.id, b);
    for (const pair of o.bundles) {
      const from = orig.get(pair.from)!;
      const copy = (await m.bundle(LOCAL, pair.to)).info;
      expect(copy.title).toBe(from.title);
      expect(copy.aaCount).toBe(from.aaCount);
      expect(copy.parentId).toBe(from.parentId === yaruo.id ? top.id : sub[0].id);
      expect(copy.source).toBe("https://github.com/someone/샘플");
    }
  });
  it("copy_folder_into_itself_is_allowed", async () => {
    const { m, key, made, aa } = await fresh();
    const a = await made({ op: "create_folder", parent: null, name: "a" });
    const inner = await made({ op: "create_bundle", parent: a, title: "안" });
    await aa(inner, "x");
    const o = await m.copy(key, folderOf(a), key, toFolder(a));
    const copy = o.created[0];
    const underA = await m.children(key, a);
    expect(underA.folders.map((f) => f.id)).toEqual([copy]);
    expect(underA.bundles).toHaveLength(1);
    const underCopy = await m.children(key, copy);
    expect(underCopy.folders).toEqual([]);
    expect(underCopy.bundles).toHaveLength(1);
    expect(underCopy.bundles[0].id).not.toBe(inner);
  });
  it("copy_entries_to_end_and_before", async () => {
    const { m, key, bundle, aa, ids } = await fresh();
    const src = await bundle("원본");
    const [x, y, z] = [await aa(src, "X", "x"), await aa(src, "Y", "y"), await aa(src, "Z", "z")];
    const dst = await bundle("받는");
    const p = await aa(dst, "P");
    const q = await aa(dst, "Q");
    const o = await m.copy(key, entriesOf(src, [z, x]), key, toBundle(dst, q));
    expect(o.created).toHaveLength(2);
    expect(o.bundles).toEqual([]);
    expect(await ids(dst)).toEqual([p, o.created[0], o.created[1], q]);
    const bodies = (await m.bundle(key, dst)).entries.map((e) => (e.kind === "aa" ? e.body : ""));
    expect(bodies).toEqual(["P", "X", "Z", "Q"]);
    const o2 = await m.copy(key, entriesOf(src, [y]), key, toBundle(dst));
    const after = await ids(dst);
    expect(after).toHaveLength(5);
    expect(after[4]).toBe(o2.created[0]);
    expect((await m.bundle(key, dst)).info.aaCount).toBe(5);
    expect(await ids(src)).toEqual([x, y, z]);
  });
  it("copy_entries_into_same_bundle_duplicates", async () => {
    const { m, key, bundle, aa, ids } = await fresh();
    const b = await bundle("b");
    const x = await aa(b, "X", "x");
    const y = await aa(b, "Y", "y");
    const o = await m.copy(key, entriesOf(b, [x]), key, toBundle(b, y));
    expect(await ids(b)).toEqual([x, o.created[0], y]);
  });
  it("copy_entries_all_or_nothing", async () => {
    const { m, key, bundle, aa, ids } = await fresh();
    const s = await bundle("s");
    const x = await aa(s, "x");
    const d = await bundle("d");
    const before = await ids(d);
    await expect(m.copy(key, entriesOf(s, [x, "zzzzzzzzzz"]), key, toBundle(d))).rejects.toMatchObject({ code: "unknown_entry" });
    expect(await ids(d)).toEqual(before);
  });
  it("copy_empty_ids_changes_nothing", async () => {
    const { m, key, bundle } = await fresh();
    const s = await bundle("s");
    await m.savePoint(key, "기준");
    const o = await m.copy(key, entriesOf(s, []), key, toBundle(s));
    expect(o).toEqual({ created: [], bundles: [], changed: false, dirty: false, canUndo: false, canRedo: false });
  });
  it("copy_is_one_undo_step", async () => {
    const { m, key, made, aa } = await fresh();
    const a = await made({ op: "create_folder", parent: null, name: "a" });
    const b = await made({ op: "create_bundle", parent: a, title: "b" });
    await aa(b, "x");
    await m.savePoint(key, "기준");
    const o = await m.copy(key, folderOf(a), key, toFolder());
    expect(o.dirty).toBe(true);
    const u = await m.undo(key);
    expect(u).toMatchObject({ changed: true, dirty: false });
    expect((await m.children(key, null)).folders).toHaveLength(1);
    await expect(m.children(key, o.created[0])).resolves.toEqual({ folders: [], bundles: [] });
    expect((await m.redo(key)).changed).toBe(true);
    expect((await m.children(key, null)).folders).toHaveLength(2);
  });
  it("copy_reads_current_state_of_source", async () => {
    const m = await signedIn();
    const other = (await m.createLocal("둘째")).key;
    const top = await m.children(LOCAL, null);
    const b = (await m.children(LOCAL, top.folders[0].id)).bundles[0].id;
    const first = (await m.bundle(LOCAL, b)).entries.find((e) => e.kind === "aa")!;
    await m.edit(LOCAL, { op: "set_body", bundle: b, id: first.id, body: "고친 뒤" });
    const o = await m.copy(LOCAL, bundleOf(b), other, toFolder());
    const copy = (await m.bundle(other, o.created[0])).entries.find((e) => e.kind === "aa")!;
    expect(copy.kind === "aa" && copy.body).toBe("고친 뒤");
  });
  it("copy_into_subscription_is_read_only", async () => {
    const m = await signedIn();
    const { kihon } = await sample(m);
    await expect(m.copy(LOCAL, bundleOf("zzzzzzzzzz"), SUB, toFolder())).rejects.toEqual({ code: "read_only", key: SUB });
    await expect(m.copy(SUB, bundleOf(kihon.id), SUB, toFolder())).rejects.toEqual({ code: "read_only", key: SUB });
    await expect(m.copy(SUB, bundleOf(kihon.id), "no/such", toFolder())).rejects.toMatchObject({ code: "unknown_repo", key: "no/such" });
    await expect(m.copy("no/such", bundleOf(kihon.id), LOCAL, toFolder())).rejects.toMatchObject({ code: "unknown_repo", key: "no/such" });
  });
  it("copy_wrong_destination_kind", async () => {
    const { m, key, bundle, aa, made } = await fresh();
    const b = await bundle("b");
    const f = await made({ op: "create_folder", parent: null, name: "f" });
    const x = await aa(b, "x");
    for (const src of [bundleOf(b), folderOf(f)])
      await expect(m.copy(key, src, key, toBundle(b))).rejects.toEqual({ code: "bad_destination" });
    await expect(m.copy(key, entriesOf(b, [x]), key, toFolder())).rejects.toEqual({ code: "bad_destination" });
  });
  it("copy_unknown_source_and_destination", async () => {
    const m = await signedIn();
    const a = LOCAL;
    const b = (await m.createLocal("둘째")).key;
    const top = await m.children(a, null);
    const bundle = (await m.children(a, top.folders[0].id)).bundles[0].id;
    const x = (await m.bundle(a, bundle)).entries[0].id;
    const dst = (await m.edit(b, { op: "create_bundle", parent: null, title: "d" })).created!;
    const none = "zzzzzzzzzz";
    await expect(m.copy(a, folderOf(none), b, toFolder())).rejects.toEqual({ code: "unknown_folder", key: a, folder: none });
    await expect(m.copy(a, bundleOf(none), b, toFolder())).rejects.toEqual({ code: "unknown_bundle", key: a, bundle: none });
    await expect(m.copy(a, entriesOf(none, [x]), b, toBundle(dst))).rejects.toEqual({ code: "unknown_bundle", key: a, bundle: none });
    await expect(m.copy(a, entriesOf(bundle, [none]), b, toBundle(dst))).rejects.toEqual({ code: "unknown_entry", key: a, bundle, entry: none });
    await expect(m.copy(a, bundleOf(bundle), b, toFolder(none))).rejects.toEqual({ code: "unknown_folder", key: b, folder: none });
    await expect(m.copy(a, entriesOf(bundle, [x]), b, toBundle(none))).rejects.toEqual({ code: "unknown_bundle", key: b, bundle: none });
    await expect(m.copy(a, entriesOf(bundle, [x]), b, toBundle(dst, none))).rejects.toEqual({ code: "unknown_entry", key: b, bundle: dst, entry: none });
  });
  it("copy_invalid_name", async () => {
    const { m, key, bundle } = await fresh();
    const b = await bundle("b");
    for (const name of ["  ", "a\nb"])
      await expect(m.copy(key, bundleOf(b), key, toFolder(null, name))).rejects.toEqual({ code: "invalid_name" });
  });
  it("failed_copy_leaves_destination_unchanged", async () => {
    const { m, key, bundle, aa, ids } = await fresh();
    const b = await bundle("b");
    const x = await aa(b, "x");
    const other = (await m.createLocal("원본")).key;
    const ob = (await m.edit(other, { op: "create_bundle", parent: null, title: "ob" })).created!;
    await expect(m.copy(other, bundleOf(ob), key, toFolder("zzzzzzzzzz"))).rejects.toBeDefined();
    await expect(m.copy(key, entriesOf(b, [x, "zzzzzzzzzz"]), key, toBundle(b))).rejects.toBeDefined();
    await expect(m.copy(key, bundleOf(b), key, toFolder(null, " "))).rejects.toBeDefined();
    expect(await ids(b)).toEqual([x]);
    expect((await m.children(key, null)).bundles).toHaveLength(1);
    expect(await m.undo(key)).toMatchObject({ changed: true });
  });
  it("복사 뒤 pending(받는 쪽).summary가 더한 수를 말한다", async () => {
    const { m, key, bundle, aa } = await fresh();
    const b = await bundle("묶음");
    await aa(b, "하나");
    await aa(b, "둘");
    await m.savePoint(key, "기준");
    expect((await m.pending(key)).summary.bundlesAdded).toBe(0);
    await m.copy(key, bundleOf(b), key, toFolder());
    // 실제 백엔드(aa_merge::diff, summarize)도 새 묶음 1개와 그 안의 AA 2개를 각각 센다
    expect((await m.pending(key)).summary).toMatchObject({
      bundlesAdded: 1, aaAdded: 2, bundlesModified: 0, foldersAdded: 0, aaModified: 0, aaRemoved: 0, sectionsChanged: 0,
    });
  });
});

describe("MLT 가져오기와 내보내기", () => {
  const ROOT = "/가짜/MLT";
  const KIHON = `${ROOT}/やる夫/基本.mlt`;
  const HYOUJOU = `${ROOT}/やる夫/表情.mlt`;
  const FUKAKUJITSU = `${ROOT}/기타/불확실.mlt`;
  const EMPTY = `${ROOT}/빈.mlt`;
  const MEMO = `${ROOT}/메모.txt`;
  const OUT = "/가짜/내보냄";
  const asImport = (files: ScannedFile[]): ImportFile[] =>
    files.map((f) => ({ path: f.path, folders: f.folders, title: f.title, encoding: f.encoding }));
  const bodiesOf = async (m: ReturnType<typeof createMock>, key: string, id: string) =>
    (await m.bundle(key, id)).entries.map((e) => (e.kind === "aa" ? e.body : `[구획 ${e.title}]`));

  /** 폴더, 묶음, AA를 만들어 두고 ID를 돌려준다 */
  async function build() {
    const t = await fresh();
    const folder = (parent: string | null, name: string) => t.made({ op: "create_folder", parent, name });
    const mk = async (parent: string | null, title: string, bodies: string[]) => {
      const id = await t.made({ op: "create_bundle", parent, title });
      for (const body of bodies) await t.aa(id, body);
      return id;
    };
    const names = (dir: string) => {
      const out = new Set<string>();
      for (const p of [...Object.keys(t.m.exported), ...t.m.exportedDirs])
        if (p.startsWith(`${dir}/`)) out.add(p.slice(dir.length + 1).split("/")[0]);
      return [...out].sort();
    };
    return { ...t, folder, mk, names };
  }

  describe("고르기 창", () => {
    it("pick_defaults", async () => {
      const m = createMock();
      expect(await m.pickMltFiles()).toEqual([KIHON, FUKAKUJITSU]);
      expect(await m.pickFolder()).toBe(ROOT);
      expect(await m.pickSaveFile("묶음.mlt")).toBe(`${OUT}/묶음.mlt`);
    });
    it("pick이 setPicked(…, null) 뒤에 null을 돌려준다", async () => {
      const m = createMock();
      m.setPicked("files", null);
      m.setPicked("folder", null);
      m.setPicked("save", null);
      expect(await m.pickMltFiles()).toBeNull();
      expect(await m.pickFolder()).toBeNull();
      expect(await m.pickSaveFile("x.mlt")).toBeNull();
    });
    it("setPicked로 고른 값을 바꾼다", async () => {
      const m = createMock();
      m.setPicked("files", [MEMO]);
      m.setPicked("folder", "/다른");
      m.setPicked("save", "/다른/저장.mlt");
      expect(await m.pickMltFiles()).toEqual([MEMO]);
      expect(await m.pickFolder()).toBe("/다른");
      expect(await m.pickSaveFile("x.mlt")).toBe("/다른/저장.mlt");
    });
  });

  describe("훑기", () => {
    it("scan_folder_builds_folder_names", async () => {
      const m = createMock();
      const r = await m.scanMlt([ROOT]);
      // 경로 문자열의 코드 포인트순이고, 폴더 안에서는 .mlt만 본다(메모.txt는 빠진다)
      expect(r.files.map((f) => [f.path, f.folders, f.title])).toEqual([
        [KIHON, ["MLT", "やる夫"], "基本"],
        [HYOUJOU, ["MLT", "やる夫"], "表情"],
        [FUKAKUJITSU, ["MLT", "기타"], "불확실"],
      ]);
      expect(r.files.map((f) => f.aaCount)).toEqual([3, 2, 1]);
    });
    it("scan_single_file", async () => {
      const m = createMock();
      const r = await m.scanMlt([MEMO]);
      expect(r.skipped).toEqual([]);
      expect(r.files).toHaveLength(1);
      expect(r.files[0]).toMatchObject({ path: MEMO, folders: [], title: "메모", encoding: "utf8", sure: true, aaCount: 1 });
    });
    it("scan_files_are_sorted_by_path", async () => {
      const m = createMock();
      const r = await m.scanMlt([FUKAKUJITSU, KIHON, EMPTY]);
      expect(r.files.map((f) => f.path)).toEqual([KIHON, FUKAKUJITSU]);
      expect(r.files.every((f) => f.folders.length === 0)).toBe(true);
    });
    it("scan_skips_empty", async () => {
      const m = createMock();
      const r = await m.scanMlt([ROOT]);
      expect(r.skipped).toEqual([{ path: EMPTY, reason: "empty" }]);
    });
    it("scan_skips_too_large_and_unreadable", async () => {
      const m = createMock();
      m.mltFiles[`${ROOT}/큼.mlt`] = { sure: true, encoding: "utf8", textBy: { utf8: "a" }, tooLarge: true };
      const r = await m.scanMlt([`${ROOT}/없음.mlt`, `${ROOT}/큼.mlt`, KIHON]);
      expect(r.files.map((f) => f.path)).toEqual([KIHON]);
      expect(r.skipped).toEqual([
        { path: `${ROOT}/없음.mlt`, reason: "read" },
        { path: `${ROOT}/큼.mlt`, reason: "too_large" },
      ]);
    });
    it("scan_reports_unsure", async () => {
      const m = createMock();
      const r = await m.scanMlt([FUKAKUJITSU]);
      expect(r.files[0]).toMatchObject({ encoding: "shift_jis", sure: false, aaCount: 1 });
      const sure = await m.scanMlt([HYOUJOU]);
      expect(sure.files[0]).toMatchObject({ encoding: "shift_jis", sure: true, aaCount: 2 });
    });
    it("scan_missing_folder_is_io", async () => {
      const m = createMock();
      await expect(m.scanMlt(["/가짜/없음"])).rejects.toEqual({ code: "io", path: "/가짜/없음" });
    });
    it("scan_progress_reaches_total", async () => {
      const m = createMock();
      const seen: Progress[] = [];
      await m.scanMlt([ROOT], (p) => seen.push(p));
      expect(seen).toEqual([1, 2, 3, 4].map((done) => ({ done, total: 4 })));
      seen.length = 0;
      await m.scanMlt([KIHON, EMPTY], (p) => seen.push(p));
      expect(seen).toEqual([{ done: 1, total: 2 }, { done: 2, total: 2 }]);
    });
    it("scan_split_rule", async () => {
      const m = createMock();
      // 빈 줄은 비었거나 반각 공백, 탭뿐인 줄이다. 전각 공백 줄은 본문이다
      m.mltFiles["/가짜/규칙.mlt"] = {
        sure: true, encoding: "utf8",
        textBy: { utf8: "﻿a\r\n　\r\n \t \r\n[SPLIT]\r\n \t\r\n[SPLIT]\r\nb\r\n \r\n　[SPLIT]\r\n" },
      };
      const f = (await m.scanMlt(["/가짜/규칙.mlt"])).files[0];
      expect(f.aaCount).toBe(2);
      expect(f.preview).toBe("a\n　");
      m.mltFiles["/가짜/공백.mlt"] = { sure: true, encoding: "utf8", textBy: { utf8: "  \n[SPLIT]\n\t\n" } };
      expect((await m.scanMlt(["/가짜/공백.mlt"])).skipped).toEqual([{ path: "/가짜/공백.mlt", reason: "empty" }]);
    });
    it("scan_preview_is_first_20_lines", async () => {
      const m = createMock();
      const body = Array.from({ length: 30 }, (_, i) => `줄${i + 1}`).join("\n");
      m.mltFiles["/가짜/길다.mlt"] = { sure: true, encoding: "utf8", textBy: { utf8: `${body}\n[SPLIT]\n둘째` } };
      const f = (await m.scanMlt(["/가짜/길다.mlt"])).files[0];
      expect(f.preview.split("\n")).toHaveLength(20);
      expect(f.preview.endsWith("줄20")).toBe(true);
    });
    it("rescan_changes_decoding", async () => {
      const m = createMock();
      const first = (await m.scanMlt([FUKAKUJITSU])).files[0];
      expect(first.preview).not.toMatch(/[가-힣]/);
      const again = await m.rescanMlt(FUKAKUJITSU, "cp949");
      expect(again.preview).toMatch(/^[가-힣 ]+$/);
      expect(again).toMatchObject({ encoding: "cp949", sure: true, folders: [], title: "불확실", path: FUKAKUJITSU });
    });
    it("rescan_empty_file_has_zero_count_and_missing_is_io", async () => {
      const m = createMock();
      expect(await m.rescanMlt(EMPTY, "utf8")).toMatchObject({ aaCount: 0, preview: "", sure: true, encoding: "utf8" });
      await expect(m.rescanMlt("/가짜/없음.mlt", "utf8")).rejects.toEqual({ code: "io", path: "/가짜/없음.mlt" });
    });
  });

  describe("가져오기", () => {
    it("import_files_into_folder", async () => {
      const { m, key, folder } = await build();
      const f = await folder(null, "f");
      const scan = await m.scanMlt([KIHON, FUKAKUJITSU]);
      const o = await m.importMlt(key, f, asImport(scan.files));
      expect([o.folders, o.bundles, o.aas]).toEqual([0, 2, 4]);
      expect(o).toMatchObject({ changed: true, dirty: true, canUndo: true, canRedo: false, skipped: [] });
      const c = await m.children(key, f);
      expect(c.bundles.map((b) => b.title)).toEqual(["基本", "불확실"]);
      expect(o.first).toBe(c.bundles.find((b) => b.title === "基本")!.id);
      expect(c.bundles.every((b) => b.source === null && b.tags.length === 0)).toBe(true);
      expect(await bodiesOf(m, key, o.first!)).toHaveLength(3);
      expect(c.bundles.map((b) => b.aaCount)).toEqual([3, 1]);
    });
    it("import_uses_the_chosen_encoding", async () => {
      const { m, key } = await build();
      const scan = await m.scanMlt([FUKAKUJITSU]);
      const files = asImport(scan.files);
      const asSjis = await m.importMlt(key, null, files);
      const asCp949 = await m.importMlt(key, null, [{ ...files[0], encoding: "cp949" }]);
      expect((await bodiesOf(m, key, asSjis.first!))[0]).not.toMatch(/[가-힣]/);
      expect((await bodiesOf(m, key, asCp949.first!))[0]).toMatch(/[가-힣]/);
    });
    it("import_folder_tree", async () => {
      const { m, key } = await build();
      const scan = await m.scanMlt([ROOT]);
      const o = await m.importMlt(key, null, asImport(scan.files));
      expect([o.folders, o.bundles, o.aas]).toEqual([3, 3, 6]);
      const top = await m.children(key, null);
      expect(top.folders.map((f) => f.name)).toEqual(["MLT"]);
      const mid = await m.children(key, top.folders[0].id);
      expect(mid.folders.map((f) => f.name)).toEqual(["やる夫", "기타"]);
      expect(mid.bundles).toEqual([]);
      const yaruo = await m.children(key, mid.folders[0].id);
      expect(yaruo.bundles.map((b) => b.title)).toEqual(["基本", "表情"]);
      const etc = await m.children(key, mid.folders[1].id);
      expect(etc.bundles.map((b) => b.title)).toEqual(["불확실"]);
    });
    it("import_is_one_undo_step", async () => {
      const { m, key } = await build();
      const scan = await m.scanMlt([ROOT]);
      const o = await m.importMlt(key, null, asImport(scan.files));
      expect(o.dirty).toBe(true);
      const u = await m.undo(key);
      expect(u).toMatchObject({ changed: true, dirty: false });
      const c = await m.children(key, null);
      expect(c.folders).toEqual([]);
      expect(c.bundles).toEqual([]);
      expect(await m.redo(key)).toMatchObject({ changed: true, dirty: true });
      expect((await m.children(key, null)).folders).toHaveLength(1);
    });
    it("import_skips_unreadable_but_keeps_rest", async () => {
      const { m, key } = await build();
      const scan = await m.scanMlt([KIHON, HYOUJOU]);
      delete m.mltFiles[HYOUJOU];
      const o = await m.importMlt(key, null, asImport(scan.files));
      expect([o.bundles, o.aas]).toEqual([1, 3]);
      expect(o.skipped).toEqual([{ path: HYOUJOU, reason: "read" }]);
    });
    it("import_skips_empty_and_too_large_files", async () => {
      const { m, key } = await build();
      m.mltFiles["/가짜/큼.mlt"] = { sure: true, encoding: "utf8", textBy: { utf8: "a" }, tooLarge: true };
      const files: ImportFile[] = ["/가짜/큼.mlt", EMPTY].map((path) => ({ path, folders: ["빈 폴더"], title: "x", encoding: "utf8" }));
      const o = await m.importMlt(key, null, files);
      expect(o.skipped).toEqual([{ path: "/가짜/큼.mlt", reason: "too_large" }, { path: EMPTY, reason: "empty" }]);
      // 받아들인 파일이 없으면 폴더도 만들지 않는다
      expect([o.folders, o.bundles, o.aas, o.changed]).toEqual([0, 0, 0, false]);
      expect((await m.children(key, null)).folders).toEqual([]);
    });
    it("import_skips_bad_names", async () => {
      const { m, key } = await build();
      const o = await m.importMlt(key, null, [
        { path: KIHON, folders: [], title: "  ", encoding: "utf8" },
        { path: KIHON, folders: ["줄\n바꿈"], title: "x", encoding: "utf8" },
        { path: KIHON, folders: [" 앞뒤 "], title: " 제목 ", encoding: "utf8" },
      ]);
      expect(o.skipped).toEqual([{ path: KIHON, reason: "read" }, { path: KIHON, reason: "read" }]);
      expect((await m.children(key, null)).folders.map((f) => f.name)).toEqual(["앞뒤"]);
    });
    it("import_nothing_makes_no_commit", async () => {
      const { m, key } = await build();
      const scan = await m.scanMlt([KIHON]);
      delete m.mltFiles[KIHON];
      const o = await m.importMlt(key, null, asImport(scan.files));
      expect(o).toMatchObject({ changed: false, dirty: false, canUndo: false, first: null, folders: 0, bundles: 0, aas: 0 });
      expect(o.skipped).toEqual([{ path: KIHON, reason: "read" }]);
      expect(await m.undo(key)).toMatchObject({ changed: false });
    });
    it("import_nothing_reports_current_undo_state", async () => {
      const { m, key, dirty } = await build();
      await m.edit(key, { op: "create_folder", parent: null, name: "먼저" });
      const o = await m.importMlt(key, null, []);
      expect(o).toMatchObject({ changed: false, dirty: true, canUndo: true, canRedo: false });
      expect(await dirty()).toBe(true);
    });
    it("import_into_subscription_is_read_only", async () => {
      const m = createMock();
      await expect(m.importMlt("someone/샘플", null, [])).rejects.toEqual({ code: "read_only", key: "someone/샘플" });
      await expect(m.importMlt("no/such", null, [])).rejects.toEqual({ code: "unknown_repo", key: "no/such" });
    });
    it("import_unknown_parent", async () => {
      const { m, key } = await build();
      await expect(m.importMlt(key, "nope", [])).rejects.toEqual({ code: "unknown_folder", key, folder: "nope" });
    });
    it("import_keeps_duplicate_names", async () => {
      const { m, key, folder, mk } = await build();
      await mk(null, "基本", []);
      await folder(null, "MLT");
      const scan = await m.scanMlt([ROOT]);
      await m.importMlt(key, null, asImport(scan.files));
      let top = await m.children(key, null);
      expect(top.folders.filter((f) => f.name === "MLT")).toHaveLength(2);
      const again = await m.importMlt(key, null, [{ path: KIHON, folders: [], title: "基本", encoding: "utf8" }]);
      top = await m.children(key, null);
      expect(top.bundles.filter((b) => b.title === "基本")).toHaveLength(2);
      expect(again.bundles).toBe(1);
    });
    it("import_progress_counts_before_and_after_each_file", async () => {
      const { m, key } = await build();
      const seen: Progress[] = [];
      await m.importMlt(key, null, asImport((await m.scanMlt([KIHON, HYOUJOU])).files), (p) => seen.push(p));
      expect(seen).toEqual([{ done: 0, total: 2 }, { done: 1, total: 2 }, { done: 2, total: 2 }]);
    });
    it("import_pending_summary", async () => {
      const { m, key } = await build();
      const scan = await m.scanMlt([ROOT]);
      await m.importMlt(key, null, asImport(scan.files));
      const s = (await m.pending(key)).summary;
      expect([s.foldersAdded, s.bundlesAdded, s.aaAdded]).toEqual([3, 3, 6]);
    });
    it("failNext가 가져오기와 훑기에도 듣는다", async () => {
      const m = createMock();
      m.failNext("scanMlt", { code: "io", path: "/x" });
      await expect(m.scanMlt([ROOT])).rejects.toEqual({ code: "io", path: "/x" });
      expect((await m.scanMlt([ROOT])).files).toHaveLength(3);
    });
  });

  describe("내보내기", () => {
    it("export_bundle_writes_blocks", async () => {
      const { m, key, mk, edit } = await build();
      const b = await mk(null, "t", ["a", "b"]);
      const first = (await m.bundle(key, b)).entries[0].id;
      await edit({ op: "add_section", bundle: b, after: first, title: "구획제목" });
      const o = await m.exportMlt(key, { kind: "bundle", id: b }, `${OUT}/x.mlt`, "utf8");
      expect(o).toEqual({ files: 1, root: `${OUT}/x.mlt` });
      expect(m.exported[`${OUT}/x.mlt`]).toBe("a\r\n[SPLIT]\r\n구획제목\r\n[SPLIT]\r\nb\r\n");
    });
    it("export_empty_bundle_is_empty_file_and_overwrites", async () => {
      const { m, key, mk } = await build();
      const b = await mk(null, "t", []);
      m.exported[`${OUT}/x.mlt`] = "옛";
      await m.exportMlt(key, { kind: "bundle", id: b }, `${OUT}/x.mlt`, "utf8");
      expect(m.exported[`${OUT}/x.mlt`]).toBe("");
    });
    it("export_multiline_bodies_use_crlf", async () => {
      const { m, key, mk } = await build();
      const b = await mk(null, "t", ["1\n2"]);
      await m.exportMlt(key, { kind: "bundle", id: b }, `${OUT}/x.mlt`, "utf8");
      expect(m.exported[`${OUT}/x.mlt`]).toBe("1\r\n2\r\n");
    });
    it("export_then_import_roundtrip", async () => {
      const { m, key, mk, edit } = await build();
      const b = await mk(null, "원본", ["첫째", "둘째\n줄"]);
      const first = (await m.bundle(key, b)).entries[0].id;
      await edit({ op: "add_section", bundle: b, after: first, title: "구획" });
      await m.exportMlt(key, { kind: "bundle", id: b }, `${OUT}/원본.mlt`, "utf8");
      // 내보낸 글을 가짜 파일로 되돌려 읽는다
      m.mltFiles[`${OUT}/원본.mlt`] = { sure: true, encoding: "utf8", textBy: { utf8: m.exported[`${OUT}/원본.mlt`] } };
      const scan = await m.scanMlt([`${OUT}/원본.mlt`]);
      const o = await m.importMlt(key, null, asImport(scan.files));
      expect(await bodiesOf(m, key, o.first!)).toEqual(["첫째", "구획", "둘째\n줄"]);
    });
    it("export_folder_keeps_structure", async () => {
      const { m, key, folder, mk, names } = await build();
      const f = await folder(null, "f");
      const g = await folder(f, "g");
      await folder(f, "h");
      await mk(f, "x", ["1"]);
      await mk(g, "y", ["2"]);
      await mk(null, "밖", ["3"]);
      const seen: Progress[] = [];
      const o = await m.exportMlt(key, { kind: "folder", id: f }, OUT, "utf8", (p) => seen.push(p));
      expect(o).toEqual({ files: 2, root: `${OUT}/f` });
      expect(names(OUT)).toEqual(["f"]);
      expect(names(`${OUT}/f`)).toEqual(["g", "h", "x.mlt"]);
      expect(names(`${OUT}/f/g`)).toEqual(["y.mlt"]);
      expect(names(`${OUT}/f/h`)).toEqual([]);
      expect(m.exported[`${OUT}/f/g/y.mlt`]).toBe("2\r\n");
      // 폴더가 먼저, 묶음이 다음이므로 y가 x보다 먼저 끝난다
      expect(seen).toEqual([{ done: 1, total: 2 }, { done: 2, total: 2 }]);
    });
    it("export_folder_dedups_names", async () => {
      const { m, key, folder, mk, names } = await build();
      const f = await folder(null, "f");
      for (const [title, body] of [["t", "1"], ["t", "2"], ["A", "3"], ["a", "4"]]) await mk(f, title, [body]);
      // 폴더와 파일은 같은 이름 공간이다
      await folder(f, "t.mlt");
      await m.exportMlt(key, { kind: "folder", id: f }, OUT, "utf8");
      expect(names(`${OUT}/f`)).toEqual(["A.mlt", "a (2).mlt", "t (2).mlt", "t (3).mlt", "t.mlt"]);
    });
    it("export_folder_never_overwrites", async () => {
      const { m, key, folder, mk, names } = await build();
      const f = await folder(null, "f");
      await mk(f, "x", ["1"]);
      m.exportedDirs.add(`${OUT}/f`);
      m.exported[`${OUT}/f/keep.txt`] = "그대로";
      const o = await m.exportMlt(key, { kind: "folder", id: f }, OUT, "utf8");
      expect(o.root).toBe(`${OUT}/f (2)`);
      expect(names(OUT)).toEqual(["f", "f (2)"]);
      expect(names(`${OUT}/f`)).toEqual(["keep.txt"]);
      expect(m.exported[`${OUT}/f/keep.txt`]).toBe("그대로");
      // 이름 비교는 대소문자를 가리지 않는다
      const again = await m.exportMlt(key, { kind: "folder", id: f }, OUT, "utf8");
      expect(again.root).toBe(`${OUT}/f (3)`);
    });
    it("export_hostile_titles_stay_inside", async () => {
      const { m, key, folder, mk, names } = await build();
      const f = await folder(null, "..");
      await mk(f, "../../evil", ["1"]);
      await mk(f, "가".repeat(300), ["2"]);
      await m.exportMlt(key, { kind: "folder", id: f }, OUT, "utf8");
      expect(names(OUT)).toEqual(["묶음"]);
      const inner = names(`${OUT}/묶음`);
      expect(inner).toHaveLength(2);
      expect(inner).toContain(".._.._evil.mlt");
      // 한글 제목은 200바이트(66자)에서 잘린다
      expect(inner).toContain(`${"가".repeat(66)}.mlt`);
    });
    it("export_repo_uses_title", async () => {
      const { m, key, folder, mk, names } = await build();
      const f = await folder(null, "f");
      await mk(f, "x", ["1"]);
      await mk(null, "루트", ["2"]);
      const o = await m.exportMlt(key, { kind: "repo" }, OUT, "utf8");
      expect(o).toEqual({ files: 2, root: `${OUT}/내 서고` });
      expect(names(`${OUT}/내 서고`)).toEqual(["f", "루트.mlt"]);
      expect(names(`${OUT}/내 서고/f`)).toEqual(["x.mlt"]);
    });
    it("export_uses_draft_state", async () => {
      const { m, key, mk, edit } = await build();
      const b = await mk(null, "t", ["옛 본문"]);
      expect(await m.savePoint(key, "저장")).toBe(true);
      const id = (await m.bundle(key, b)).entries[0].id;
      await edit({ op: "set_body", bundle: b, id, body: "고친 본문" });
      await m.exportMlt(key, { kind: "bundle", id: b }, `${OUT}/x.mlt`, "utf8");
      expect(m.exported[`${OUT}/x.mlt`]).toBe("고친 본문\r\n");
    });
    it("export_from_subscription_works", async () => {
      const m = createMock();
      const o = await m.exportMlt("someone/샘플", { kind: "repo" }, OUT, "utf8");
      expect(o.files).toBe(4);
      expect(o.root).toBe(`${OUT}/샘플 서고`);
      expect(m.exported[`${OUT}/샘플 서고/未分類.mlt`]).toContain("（5）");
      expect(Object.keys(m.exported).filter((p) => p.endsWith("基本.mlt"))).toEqual([`${OUT}/샘플 서고/やる夫系/やる夫/基本.mlt`]);
    });
    it("check_export_counts_unmappable", async () => {
      const { m, key, mk } = await build();
      const hangul = await mk(null, "한글", ["가나다"]);
      await mk(null, "일본어", ["ｱｲｳ"]);
      // 모의의 규칙: 한글 음절(U+AC00–D7A3)과 BMP 밖 글자를 쓸 수 없는 글자로 센다
      await mk(null, "astral", ["😀"]);
      const r = await m.checkExport(key, { kind: "repo" }, "shift_jis");
      expect([r.bundles, r.aas]).toEqual([3, 3]);
      expect(r.unmappable).toEqual([
        { bundleId: expect.any(String), title: "astral", count: 1 },
        { bundleId: hangul, title: "한글", count: 3 },
      ]);
      const u = await m.checkExport(key, { kind: "repo" }, "utf8");
      expect(u.unmappable).toEqual([]);
      expect([u.bundles, u.aas]).toEqual([3, 3]);
    });
    it("check_export_scopes", async () => {
      const { m, key, folder, mk } = await build();
      const f = await folder(null, "f");
      const g = await folder(f, "g");
      const b = await mk(g, "안", ["가", "나"]);
      await mk(null, "밖", ["다"]);
      expect(await m.checkExport(key, { kind: "folder", id: f }, "utf8")).toMatchObject({ bundles: 1, aas: 2 });
      const one = await m.checkExport(key, { kind: "bundle", id: b }, "shift_jis");
      expect([one.bundles, one.aas]).toEqual([1, 2]);
      expect(one.unmappable).toEqual([{ bundleId: b, title: "안", count: 2 }]);
    });
    it("check_export_counts_sections_as_blocks_but_not_as_aa", async () => {
      const { m, key, mk, edit } = await build();
      const b = await mk(null, "t", ["a"]);
      await edit({ op: "add_section", bundle: b, after: null, title: "한글구획" });
      const r = await m.checkExport(key, { kind: "bundle", id: b }, "shift_jis");
      expect(r.aas).toBe(1);
      expect(r.unmappable[0].count).toBe(4);
    });
    it("shift_jis 내보내기는 쓸 수 없는 글자를 숫자 참조로 쓴다", async () => {
      const { m, key, mk } = await build();
      const b = await mk(null, "t", ["あ가"]);
      await m.exportMlt(key, { kind: "bundle", id: b }, `${OUT}/x.mlt`, "shift_jis");
      expect(m.exported[`${OUT}/x.mlt`]).toBe("あ&#44032;\r\n");
    });
    it("shift_jis_whitelist", async () => {
      const { m, key, mk } = await build();
      const writable = ["ア", "あ", "漢", "─", "●", "ＡＡ", "ｱ", "∀", "A", " ", "　", "¥", "Ω", "я", "→"];
      const not = ["가", "ㅋ", "ㅇ", "♥", "♡", "é", "©", "\u301C", "😀", "ก"];
      const b = await mk(null, "w", [writable.join("")]);
      expect((await m.checkExport(key, { kind: "bundle", id: b }, "shift_jis")).unmappable).toEqual([]);
      for (const ch of not) {
        const id = await mk(null, `n${ch}`, [`a${ch}b`]);
        expect((await m.checkExport(key, { kind: "bundle", id }, "shift_jis")).unmappable, ch).toEqual([{ bundleId: id, title: `n${ch}`, count: 1 }]);
      }
      const id = await mk(null, "x", ["ㅋ♥é"]);
      await m.exportMlt(key, { kind: "bundle", id }, `${OUT}/x.mlt`, "shift_jis");
      expect(m.exported[`${OUT}/x.mlt`]).toBe("&#12619;&#9829;&#233;\r\n");
    });
    it("export_repo_puts_orphans_at_top", async () => {
      const seed = defaultSeed();
      const local = seed.drawers!.u1.find((r) => r.info.key === LOCAL)!;
      local.folders.push({ id: "orphanfold", name: "떨어진 폴더", parentId: "gone000000" });
      local.bundles.push({ info: { id: "orphanbund", title: "떨어진 묶음", parentId: "gone000000", tags: [], source: null, aaCount: 1 }, entries: [{ kind: "aa", id: "orphanaa00", title: null, tags: [], body: "x" }] });
      const m = await signedIn(seed);
      const check = await m.checkExport(LOCAL, { kind: "repo" }, "utf8");
      expect(check.bundles).toBe(2);
      const o = await m.exportMlt(LOCAL, { kind: "repo" }, OUT, "utf8");
      expect(o.files).toBe(2);
      expect(m.exported[`${o.root}/떨어진 묶음.mlt`]).toBe("x\r\n");
      expect(m.exportedDirs.has(`${o.root}/떨어진 폴더`)).toBe(true);
    });
    it("export_bundle_onto_existing_dir_is_io", async () => {
      const { m, key, mk } = await build();
      const b = await mk(null, "t", ["1"]);
      m.exportedDirs.add(`${OUT}/d`);
      await expect(m.exportMlt(key, { kind: "bundle", id: b }, `${OUT}/d`, "utf8")).rejects.toEqual({ code: "io", path: `${OUT}/d` });
    });
    it("export_cp949_is_refused", async () => {
      const { m, key, mk } = await build();
      const b = await mk(null, "t", ["1"]);
      await expect(m.exportMlt(key, { kind: "bundle", id: b }, `${OUT}/x.mlt`, "cp949")).rejects.toEqual({ code: "internal", detail: "encoding" });
      expect(m.exported[`${OUT}/x.mlt`]).toBeUndefined();
      await expect(m.checkExport(key, { kind: "bundle", id: b }, "cp949")).rejects.toMatchObject({ code: "internal" });
    });
    it("export_unknown_bundle_and_folder", async () => {
      const { m, key } = await build();
      await expect(m.exportMlt(key, { kind: "bundle", id: "nope" }, `${OUT}/x.mlt`, "utf8")).rejects.toEqual({ code: "unknown_bundle", key, bundle: "nope" });
      await expect(m.exportMlt(key, { kind: "folder", id: "nope" }, OUT, "utf8")).rejects.toEqual({ code: "unknown_folder", key, folder: "nope" });
      expect(Object.keys(m.exported)).toEqual([]);
      await expect(m.exportMlt("no/such", { kind: "repo" }, OUT, "utf8")).rejects.toMatchObject({ code: "unknown_repo" });
    });
    it("export_missing_dest_is_io", async () => {
      const { m, key, mk } = await build();
      const b = await mk(null, "t", ["1"]);
      await expect(m.exportMlt(key, { kind: "repo" }, "/가짜/없는 폴더", "utf8")).rejects.toEqual({ code: "io", path: "/가짜/없는 폴더" });
      await expect(m.exportMlt(key, { kind: "bundle", id: b }, "/가짜/없는 폴더/x.mlt", "utf8")).rejects.toEqual({ code: "io", path: "/가짜/없는 폴더/x.mlt" });
    });
    it("export_reserved_names_get_an_underscore", () => {
      expect(fileStem("con")).toBe("_con");
      expect(fileStem("NUL.txt")).toBe("_NUL.txt");
      expect(fileStem("Com9")).toBe("_Com9");
      expect(fileStem("con1")).toBe("con1");
      expect(fileStem("console")).toBe("console");
    });
    it("file_stem_rules", () => {
      expect(fileStem("a/b:c?")).toBe("a_b_c_");
      expect(fileStem("x . . ")).toBe("x");
      expect(fileStem("")).toBe("묶음");
      expect(fileStem("...")).toBe("묶음");
      expect(Array.from(fileStem("a".repeat(300)))).toHaveLength(100);
      expect(fileStem(`${"a".repeat(99)}${" ".repeat(10)}`)).toBe("a".repeat(99));
    });
    it("file_stem_long_hangul_fits_in_200_bytes", () => {
      const bytes = (s: string) => new TextEncoder().encode(s).length;
      const stem = fileStem("가".repeat(150));
      expect(bytes(stem)).toBeLessThanOrEqual(200);
      expect(stem).toBe("가".repeat(66));
      // 자른 자리 앞이 공백이나 점이면 떼어 낸다
      const mixed = fileStem(`${"가".repeat(66)} .${"나".repeat(80)}`);
      expect(bytes(mixed)).toBeLessThanOrEqual(200);
      expect(mixed).toBe("가".repeat(66));
    });
  });
});

describe("이력과 되돌리기", () => {
  const SUB = "someone/샘플";
  const POINT_ID = /^[0-9a-f]{40}$/;

  /** 새 로컬 저장소와 이력 도우미. Rust 시험의 같은 이름 도우미를 옮겼다 */
  async function lab(now?: () => number, seed?: MockSeed) {
    const m = createMock(seed, now ? { now } : {});
    const key = (await m.createLocal("내 AA")).key;
    const edit = async (op: EditOp) => {
      const o = await m.edit(key, op);
      expect(o.changed).toBe(true);
      return o;
    };
    const made = async (op: EditOp) => (await edit(op)).created!;
    const folder = (name: string, parent: string | null = null) => made({ op: "create_folder", parent, name });
    const bundle = (title = "묶음", parent: string | null = null) => made({ op: "create_bundle", parent, title });
    /** 맨 끝에 AA를 더한다 */
    const aa = (b: string, body: string, title: string | null = null) => made({ op: "add_aa", bundle: b, after: null, title, body });
    const setBody = (b: string, id: string, body: string) => edit({ op: "set_body", bundle: b, id, body });
    const setTitle = (b: string, id: string, title: string) => edit({ op: "set_entry_title", bundle: b, id, title });
    const del = (b: string, id: string) => edit({ op: "delete_entries", bundle: b, ids: [id] });
    const mv = (from: string, id: string, to: string, before: string | null = null) =>
      edit({ op: "move_entries", from, ids: [id], to, before });
    const save = async (message: string) => expect(await m.savePoint(key, message)).toBe(true);
    const tip = async () => (await m.history(key, null)).points[0].id;
    const ids = async (b: string) => (await m.bundle(key, b)).entries.map((e) => e.id);
    const bodyTitle = async (b: string, id: string): Promise<[string, string | null]> => {
      const e = (await m.bundle(key, b)).entries.find((x) => x.id === id)!;
      if (e.kind !== "aa") throw new Error("AA가 아님");
      return [e.body, e.title];
    };
    const dirty = async () => (await m.repos()).find((r) => r.key === key)!.dirty;
    const item = (point: string, id: string): RestoreOp => ({ kind: "item", point, id });
    const bundleOp = (point: string, id: string): RestoreOp => ({ kind: "bundle", point, id });
    const saved = (target: SavedTarget): RestoreOp => ({ kind: "saved", target });
    const restore = async (op: RestoreOp) => {
      const o = await m.restore(key, op);
      expect(o.changed).toBe(true);
      return o;
    };
    /** 저장된 모습과 같아졌다 */
    const assertClean = async () => {
      expect((await m.pending(key)).changes).toEqual([]);
      expect(await dirty()).toBe(false);
    };
    /** 오류가 났고 아무것도 바뀌지 않았다 */
    const refused = async (op: RestoreOp, want: AppError) => {
      const before = JSON.stringify([await m.pending(key), await m.children(key, null)]);
      await expect(m.restore(key, op)).rejects.toEqual(want);
      expect(JSON.stringify([await m.pending(key), await m.children(key, null)])).toBe(before);
    };
    const unknownBundle = (bundle: string): AppError => ({ code: "unknown_bundle", key, bundle });
    const bundleIds = async (parent: string | null) => (await m.children(key, parent)).bundles.map((b) => b.id);
    const folderIds = async (parent: string | null) => (await m.children(key, parent)).folders.map((f) => f.id);
    /** 묶음 하나에 AA들을 넣고 저장한다 */
    const savedBundle = async (bodies: string[]) => {
      const b = await bundle();
      const xs: string[] = [];
      for (const body of bodies) xs.push(await aa(b, body));
      await save("저장");
      return { b, xs, point: await tip() };
    };
    return {
      m, key, edit, made, folder, bundle, aa, setBody, setTitle, del, mv, save, tip, ids, bodyTitle, dirty,
      item, bundleOp, saved, restore, assertClean, refused, unknownBundle, bundleIds, folderIds, savedBundle,
    };
  }
  const messagesOf = (page: { points: { message: string }[] }) => page.points.map((p) => p.message);

  describe("history", () => {
    it("history_lists_points_newest_first", async () => {
      const { m, key, bundle, aa, save, tip } = await lab();
      const before = Math.floor(Date.now() / 1000);
      const init = await tip();
      const b = await bundle();
      await save("첫째");
      const first = await tip();
      await aa(b, "x");
      await save("둘째");
      const second = await tip();

      const page = await m.history(key, null);
      expect(page.points.map((p) => p.id)).toEqual([second, first, init]);
      for (const p of page.points) expect(p.id).toMatch(POINT_ID);
      expect(messagesOf(page)).toEqual(["둘째", "첫째", "init"]);
      expect(page.points.map((p) => p.first)).toEqual([false, false, true]);
      for (const p of page.points) {
        expect(p.time).toBeGreaterThanOrEqual(before - 1);
        expect(p.time).toBeLessThanOrEqual(Math.floor(Date.now() / 1000) + 1);
        expect(p.unreadable).toBe(false);
      }
      expect(page.next).toBeNull();
      // 만든 지점은 빈 저장소와 비교해 아무것도 바뀌지 않았다
      const s = page.points[2].summary;
      expect(s.manifestModified).toBe(false);
      expect([s.aaAdded, s.bundlesAdded, s.foldersAdded]).toEqual([0, 0, 0]);
      expect(page.points[0].summary.aaAdded).toBe(1);
    });
    it("history_summary_per_point", async () => {
      const { m, key, bundle, aa, setBody, save } = await lab();
      const b = await bundle();
      const x = await aa(b, "x");
      await aa(b, "y");
      await save("첫째");
      await setBody(b, x, "x2");
      await save("둘째");
      const page = await m.history(key, null);
      const [s2, s1] = [page.points[0].summary, page.points[1].summary];
      expect([s2.aaAdded, s2.aaModified, s2.bundlesAdded]).toEqual([0, 1, 0]);
      expect([s1.aaAdded, s1.aaModified, s1.bundlesAdded]).toEqual([2, 0, 1]);
      expect(s1.manifestModified || s2.manifestModified).toBe(false);
    });
    it("history_ignores_draft", async () => {
      const { m, key, bundle, aa, save, tip } = await lab();
      const b = await bundle();
      await save("첫째");
      await aa(b, "저장하지 않은 것");
      expect(await m.pending(key)).toMatchObject({ changes: expect.any(Array) });
      const page = await m.history(key, null);
      expect(messagesOf(page)).toEqual(["첫째", "init"]);
      expect(page.points[0].id).toBe(await tip());
    });
    it("history_pages", async () => {
      const { m, key, bundle, aa, save } = await lab();
      const b = await bundle();
      for (let i = 0; i < 35; i++) {
        await aa(b, `본문 ${i}`);
        await save(`지점 ${i}`);
      }
      // 저장 지점 35개와 만든 지점 하나
      const first = await m.history(key, null);
      expect(first.points).toHaveLength(30);
      expect(first.points[0].message).toBe("지점 34");
      expect(first.points[29].message).toBe("지점 5");
      const next = first.next!;
      const rest = await m.history(key, next);
      expect(rest.points[0].id).toBe(next);
      expect(messagesOf(rest)).toEqual(["지점 4", "지점 3", "지점 2", "지점 1", "지점 0", "init"]);
      expect(rest.next).toBeNull();
      expect(rest.points[rest.points.length - 1].first).toBe(true);
    });
    it("history_unknown_from", async () => {
      const { m, key, bundle, aa, save } = await lab();
      const b = await bundle();
      await save("첫째");
      await aa(b, "초안");
      for (const bad of ["xyz", "", "0".repeat(40)])
        await expect(m.history(key, bad)).rejects.toEqual({ code: "unknown_point", key, point: bad });
    });
    it("history_of_subscription", async () => {
      const m = createMock();
      const page = await m.history(SUB, null);
      expect(page.points).toHaveLength(3);
      for (const p of page.points) expect(p.id).toMatch(POINT_ID);
      expect(page.points.map((p) => p.first)).toEqual([false, false, true]);
      expect(page.points[0].summary).toMatchObject({ aaAdded: 1, bundlesAdded: 1, aaModified: 0 });
      expect(page.points[1].summary).toMatchObject({ aaModified: 1, aaAdded: 0, bundlesAdded: 0 });
      expect(page.points[2].summary.aaAdded).toBeGreaterThan(0);
      expect(page.points[2].summary.bundlesAdded).toBeGreaterThan(0);
      expect(page.points[0].time).toBeGreaterThan(page.points[1].time);
      expect(page.points[1].time).toBeGreaterThan(page.points[2].time);
      expect(page.next).toBeNull();
      // 지금 내용은 마지막 저장 지점의 내용이다
      const d = await m.historyPoint(SUB, page.points[0].id);
      expect(d.changes).toEqual([
        { kind: "bundle_added", id: expect.any(String), title: "未分類" },
        { kind: "item_added", bundleId: expect.any(String), id: expect.any(String), label: "テスト", section: false },
      ]);
      // 구독 저장소에는 초안이 없다
      expect((await m.pending(SUB)).changes).toEqual([]);
    });
    it("history_of_subscription_without_points_is_empty", async () => {
      const m = createMock({ repos: [{ info: { key: "someone/empty-lib", title: "empty-lib", empty: true }, folders: [], bundles: [] }] });
      expect(await m.history("someone/empty-lib", null)).toEqual({ points: [], next: null });
      expect(await m.aaVersions("someone/empty-lib", "aaaaaaaaaa")).toEqual({ versions: [], truncated: false, unreadable: 0, current: null });
    });
    it("history_unknown_repo", async () => {
      const { m } = await lab();
      const unknown = { code: "unknown_repo", key: "nobody/none" };
      await expect(m.history("nobody/none", null)).rejects.toEqual(unknown);
      await expect(m.historyPoint("nobody/none", "x")).rejects.toEqual(unknown);
      await expect(m.historyItem("nobody/none", "x", "y")).rejects.toEqual(unknown);
      await expect(m.aaVersions("nobody/none", "y")).rejects.toEqual(unknown);
    });
    it("history_exactly_one_page", async () => {
      const { m, key, bundle, aa, save } = await lab();
      const b = await bundle();
      // 만든 지점과 저장 지점 29개
      for (let i = 0; i < 29; i++) {
        await aa(b, `본문 ${i}`);
        await save(`지점 ${i}`);
      }
      const page = await m.history(key, null);
      expect(page.points).toHaveLength(30);
      expect(page.next).toBeNull();
      expect(page.points[29].first).toBe(true);
    });
    it("history_from_oldest", async () => {
      const { m, key, bundle, save, tip } = await lab();
      const init = await tip();
      await bundle();
      await save("첫째");
      const page = await m.history(key, init);
      expect(page.points).toHaveLength(1);
      expect(page.points[0]).toMatchObject({ id: init, first: true });
      expect(page.next).toBeNull();
    });
    it("history_from_draft_is_unknown", async () => {
      const { m, key } = await lab();
      // 초안은 목록에 없으므로 모든 ID가 모르는 저장 지점이다. 대문자나 짧은 ID도 받지 않는다
      const init = (await m.history(key, null)).points[0].id;
      for (const bad of [init.toUpperCase(), init.slice(0, 7), `${init}0`])
        await expect(m.history(key, bad)).rejects.toEqual({ code: "unknown_point", key, point: bad });
    });
    it("history uses the injected clock", async () => {
      let t = 5000;
      const { m, key, bundle, save } = await lab(() => t);
      t = 6000;
      await bundle();
      await save("둘째");
      expect((await m.history(key, null)).points.map((p) => p.time)).toEqual([6000, 5000]);
    });
    it("point ids are deterministic per mock", async () => {
      const a = await lab();
      const b = await lab();
      await a.bundle();
      await a.save("가");
      await b.bundle();
      await b.save("가");
      expect(await a.tip()).toBe(await b.tip());
    });
    it("savePoint trims the message", async () => {
      const { m, key, bundle, save } = await lab();
      await bundle();
      await save("  앞뒤 공백  ");
      expect((await m.history(key, null)).points[0].message).toBe("앞뒤 공백");
    });
  });

  describe("historyPoint", () => {
    it("point_changes_match_pending", async () => {
      const { m, key, edit, bundle, aa, setBody, setTitle, del, mv, save, tip } = await lab();
      const b1 = await bundle("하나");
      const b2 = await bundle("둘");
      const x = await aa(b1, "x", "엑스");
      const y = await aa(b1, "y");
      const z = await aa(b1, "z");
      const w = await aa(b2, "w");
      await save("기준");
      const base = await tip();

      await setTitle(b1, x, "새 제목");
      await setBody(b2, w, "w2");
      await del(b1, y);
      await mv(b1, z, b2);
      await aa(b2, "새것");
      await edit({ op: "create_folder", parent: null, name: "새 폴더" });
      await edit({ op: "set_repo_title", title: "바뀐 서고" });
      await bundle("셋");
      const pending = await m.pending(key);
      expect(pending.changes.length).toBeGreaterThanOrEqual(8);
      await save("여러 가지");

      const point = await tip();
      const d = await m.historyPoint(key, point);
      expect(d.changes).toEqual(pending.changes);
      expect(d.point.summary).toEqual(pending.summary);
      expect(d.point.id).toBe(point);
      expect(d.point.message).toBe("여러 가지");
      expect(d.point.first).toBe(false);
      expect(d.parent).toBe(base);
      expect(d.changes).toContainEqual({ kind: "repo_modified" });
    });
    it("point_of_first_commit_has_no_parent", async () => {
      const { m, key, tip } = await lab();
      const d = await m.historyPoint(key, await tip());
      expect(d.parent).toBeNull();
      expect(d.point.first).toBe(true);
      expect(d.changes).toEqual([]);
      // 내용이 든 첫 지점은 빈 저장소에 모두 더한 것이다. 서고 제목은 바뀐 것으로 치지 않는다
      const sub = createMock();
      const oldest = (await sub.history(SUB, null)).points[2];
      const e = await sub.historyPoint(SUB, oldest.id);
      expect(e.parent).toBeNull();
      expect(e.changes.some((c) => c.kind === "bundle_added")).toBe(true);
      expect(e.changes.some((c) => c.kind === "repo_modified")).toBe(false);
      await expect(sub.historyPoint(SUB, "zz")).rejects.toEqual({ code: "unknown_point", key: SUB, point: "zz" });
    });
  });

  describe("historyItem", () => {
    it("item_modified_before_after", async () => {
      const { m, key, bundle, aa, setBody, save, tip } = await lab();
      const b = await bundle();
      const x = await aa(b, "a", "엑스");
      await save("만듦");
      await setBody(b, x, "b");
      await save("고침");
      const at = await m.historyItem(key, await tip(), x);
      expect(at.before).toMatchObject({ bundleId: b, bundleTitle: "묶음", entry: { kind: "aa", body: "a" } });
      expect(at.after).toEqual({
        bundleId: b, bundleTitle: "묶음", entry: { kind: "aa", id: x, title: "엑스", tags: [], body: "b" },
      });
    });
    it("item_added_has_no_before", async () => {
      const { m, key, bundle, aa, edit, save, tip } = await lab();
      const b = await bundle();
      await save("묶음 만듦");
      const x = await aa(b, "새것");
      const s = (await edit({ op: "add_section", bundle: b, after: null, title: "구획" })).created!;
      await save("더함");
      const point = await tip();
      const at = await m.historyItem(key, point, x);
      expect(at.before).toBeNull();
      expect(at.after).toMatchObject({ entry: { kind: "aa", body: "새것" } });
      // 구획도 같은 모양으로 낸다
      const sec = await m.historyItem(key, point, s);
      expect(sec.before).toBeNull();
      expect(sec.after!.entry).toEqual({ kind: "section", id: s, title: "구획" });
    });
    it("item_removed_has_no_after", async () => {
      const { m, key, bundle, aa, del, save, tip } = await lab();
      const b = await bundle();
      const x = await aa(b, "지울 것");
      await save("만듦");
      await del(b, x);
      await save("지움");
      const at = await m.historyItem(key, await tip(), x);
      expect(at.after).toBeNull();
      expect(at.before).toMatchObject({ entry: { kind: "aa", body: "지울 것" } });
    });
    it("item_moved_between_bundles", async () => {
      const { m, key, bundle, aa, mv, save, tip } = await lab();
      const b1 = await bundle("하나");
      const b2 = await bundle("둘");
      const x = await aa(b1, "옮길 것");
      await save("만듦");
      await mv(b1, x, b2);
      await save("옮김");
      const at = await m.historyItem(key, await tip(), x);
      expect(at.before).toMatchObject({ bundleId: b1, bundleTitle: "하나" });
      expect(at.after).toMatchObject({ bundleId: b2, bundleTitle: "둘" });
      expect(at.before!.entry).toEqual(at.after!.entry);
    });
    it("item_unknown_in_point", async () => {
      const { m, key, bundle, aa, setBody, save, tip } = await lab();
      const b1 = await bundle("하나");
      const b2 = await bundle("둘");
      const x = await aa(b1, "x");
      const z = await aa(b2, "그대로");
      await save("만듦");
      await setBody(b1, x, "x2");
      await save("고침");
      const point = await tip();
      // 바뀌지 않은 묶음의 항목과 없는 항목
      for (const id of [z, "zzzzzzzzzz"])
        await expect(m.historyItem(key, point, id)).rejects.toEqual({ code: "unknown_entry", key, bundle: "", entry: id });
      await expect(m.historyItem(key, "nope", x)).rejects.toEqual({ code: "unknown_point", key, point: "nope" });
    });
  });

  describe("aaVersions", () => {
    it("versions_lists_only_content_changes", async () => {
      const { m, key, bundle, aa, setBody, setTitle, mv, save } = await lab();
      const b1 = await bundle("하나");
      const b2 = await bundle("둘");
      const y = await aa(b1, "y");
      await save("기준");
      const x = await aa(b1, "x");
      await save("만듦");
      await setBody(b1, x, "x2");
      await save("본문 고침");
      await setBody(b1, y, "y2");
      await save("다른 AA 고침");
      await mv(b1, x, b2);
      await save("묶음 옮김");
      await setTitle(b2, x, "제목");
      await save("제목 고침");

      const v = await m.aaVersions(key, x);
      expect(v.truncated).toBe(false);
      expect(v.unreadable).toBe(0);
      expect(v.versions.map((e) => e.point.message)).toEqual(["제목 고침", "본문 고침", "만듦"]);
      expect(v.versions.map((e) => [e.at!.bundleId, e.at!.entry.kind === "aa" ? e.at!.entry.body : ""])).toEqual([
        [b2, "x2"], [b1, "x2"], [b1, "x"],
      ]);
      // 점마다 요약이 붙는다
      expect(v.versions[2].point.summary.aaAdded).toBe(1);
    });
    it("versions_shows_deletion", async () => {
      const { m, key, bundle, aa, del, save } = await lab();
      const b = await bundle();
      const x = await aa(b, "x");
      await save("만듦");
      await del(b, x);
      await save("지움");
      const v = await m.aaVersions(key, x);
      expect(v.versions.map((e) => e.point.message)).toEqual(["지움", "만듦"]);
      expect(v.versions[0].at).toBeNull();
      expect(v.versions[1].at).not.toBeNull();
      expect(v.truncated).toBe(false);
    });
    it("versions_current_follows_saved_move", async () => {
      const { m, key, bundle, aa, setBody, mv, save } = await lab();
      const b1 = await bundle("하나");
      const b2 = await bundle("둘");
      const x = await aa(b1, "x");
      await save("만듦");
      await setBody(b1, x, "x2");
      await save("고침");
      const before = await m.aaVersions(key, x);
      expect(before.current?.bundleId).toBe(b1);
      await mv(b1, x, b2);
      await save("옮김");
      const v = await m.aaVersions(key, x);
      expect(v.versions).toHaveLength(before.versions.length);
      expect(v.current?.bundleId).toBe(b2);
      expect(v.current?.bundleTitle).toBe("둘");
      expect(v.current?.entry.kind === "aa" && v.current.entry.body).toBe("x2");
    });
    it("versions_current_none_when_deleted", async () => {
      const { m, key, bundle, aa, del, save } = await lab();
      const b = await bundle();
      const x = await aa(b, "x");
      const y = await aa(b, "y");
      await save("만듦");
      await del(b, x);
      await save("지움");
      expect((await m.aaVersions(key, x)).current).toBeNull();
      expect((await m.aaVersions(key, y)).current).not.toBeNull();
      // 초안의 지움
      await del(b, y);
      const v = await m.aaVersions(key, y);
      expect(v.versions).toHaveLength(1);
      expect(v.current).toBeNull();
    });
    it("versions_follow_across_bundles", async () => {
      const { m, key, bundle, aa, setBody, mv, save } = await lab();
      const b1 = await bundle("하나");
      const b2 = await bundle("둘");
      const x = await aa(b1, "x");
      await save("만듦");
      await mv(b1, x, b2);
      await save("옮김");
      await setBody(b2, x, "x2");
      await save("고침");
      const v = await m.aaVersions(key, x);
      expect(v.versions.map((e) => [e.point.message, e.at!.bundleId])).toEqual([["고침", b2], ["만듦", b1]]);
    });
    it("versions_unknown_id_is_empty", async () => {
      const { m, key, bundle, aa, save } = await lab();
      await aa(await bundle(), "x");
      await save("만듦");
      const v = await m.aaVersions(key, "zzzzzzzzzz");
      expect(v.versions).toEqual([]);
      expect(v.truncated).toBe(false);
    });
    it("versions_of_section_id_is_empty", async () => {
      const { m, key, bundle, edit, save } = await lab();
      const b = await bundle();
      const s = (await edit({ op: "add_section", bundle: b, after: null, title: "구획" })).created!;
      await save("구획 더함");
      const v = await m.aaVersions(key, s);
      expect(v.versions).toEqual([]);
      expect(v.truncated).toBe(false);
    });
    it("versions_truncated_boundary", async () => {
      const { m, key, bundle, aa, save } = await lab();
      const b = await bundle();
      // 만든 지점이 하나 있으므로 199개를 더하면 정확히 200개
      for (let i = 0; i < 199; i++) {
        await aa(b, `${i}`);
        await save(`${i}`);
      }
      expect((await m.aaVersions(key, "zzzzzzzzzz")).truncated).toBe(false);
      await aa(b, "하나 더");
      await save("하나 더");
      const v = await m.aaVersions(key, "zzzzzzzzzz");
      expect(v.truncated).toBe(true);
      expect(v.unreadable).toBe(0);
    });
  });

  describe("읽을 수 없는 저장 지점", () => {
    /** 만듦(b1에 x, b2에 y) → 깨짐(b1 고침) → 고침(b1 고침) → 다른 것(b2 고침). 깨짐과 고침을 읽을 수 없게 표시한다 */
    async function damaged() {
      const l = await lab();
      const b1 = await l.bundle("하나");
      const b2 = await l.bundle("둘");
      const x = await l.aa(b1, "x");
      const y = await l.aa(b2, "y");
      await l.save("만듦");
      await l.setBody(b1, x, "깨짐");
      await l.save("깨짐");
      const broken = await l.tip();
      await l.setBody(b1, x, "x2");
      await l.save("고침");
      const fixed = await l.tip();
      await l.setBody(b2, y, "y2");
      await l.save("다른 것");
      const other = await l.tip();
      l.m.markUnreadable(l.key, broken);
      l.m.markUnreadable(l.key, fixed);
      return { ...l, x, y, broken, fixed, other };
    }
    it("history_degrades_unreadable_point", async () => {
      const { m, key, broken, fixed, other } = await damaged();
      const page = await m.history(key, null);
      expect(page.points.map((p) => [p.message, p.unreadable])).toEqual([
        ["다른 것", false], ["고침", true], ["깨짐", true], ["만듦", false], ["init", false],
      ]);
      expect(page.points[0].id).toBe(other);
      expect(page.points[0].summary.aaModified).toBe(1);
      // 읽을 수 없는 줄은 머리만 채우고 요약은 모두 0이다
      for (const i of [1, 2]) {
        const s = page.points[i].summary;
        expect(Object.values(s).every((v) => v === 0 || v === false)).toBe(true);
        expect(page.points[i].first).toBe(false);
      }
      expect(page.points[1].id).toBe(fixed);
      expect(page.points[4].first).toBe(true);
      expect(page.next).toBeNull();
      // 깨진 지점에서 이어 읽어도 된다
      const rest = await m.history(key, broken);
      expect(rest.points).toHaveLength(3);
      expect(rest.points[0].unreadable).toBe(true);
    });
    it("versions_skip_unreadable_point", async () => {
      const { m, key, x, y } = await damaged();
      const v = await m.aaVersions(key, x);
      expect(v.unreadable).toBe(2);
      expect(v.versions.map((e) => e.point.message)).toEqual(["만듦"]);
      const w = await m.aaVersions(key, y);
      expect(w.unreadable).toBe(2);
      expect(w.versions.map((e) => e.point.message)).toEqual(["다른 것", "만듦"]);
      expect(w.versions.every((e) => !e.point.unreadable)).toBe(true);
    });
    it("history_point_of_unreadable_is_error", async () => {
      const { m, key, x, broken, fixed, other } = await damaged();
      for (const id of [broken, fixed]) {
        await expect(m.historyPoint(key, id)).rejects.toMatchObject({ code: "damaged" });
        await expect(m.historyItem(key, id, x)).rejects.toMatchObject({ code: "damaged" });
      }
      await expect(m.historyPoint(key, other)).resolves.toBeDefined();
    });
  });

  describe("restore: 항목", () => {
    it("item_to_earlier_version_keeps_place", async () => {
      const { m, key, bundle, aa, setBody, setTitle, mv, save, tip, ids, bodyTitle, item, restore } = await lab();
      const b = await bundle();
      const x = await aa(b, "v1", "옛 제목");
      const y = await aa(b, "y");
      await save("첫째");
      const first = await tip();
      await setBody(b, x, "v2");
      await setTitle(b, x, "새 제목");
      await save("둘째");
      await setBody(b, x, "v3");
      await mv(b, x, b);
      expect(await ids(b)).toEqual([y, x]);

      const o = await restore(item(first, x));
      expect(o.created).toBeNull();
      expect(o.dirty && o.canUndo).toBe(true);
      expect(await bodyTitle(b, x)).toEqual(["v1", "옛 제목"]);
      expect(await ids(b)).toEqual([y, x]);
      expect((await m.bundle(key, b)).info.aaCount).toBe(2);
    });
    it("item_restore_same_content_is_no_change", async () => {
      const { m, key, setBody, savedBundle, item } = await lab();
      const { b, xs, point } = await savedBundle(["x", "y"]);
      await setBody(b, xs[1], "y2");
      const o = await m.restore(key, item(point, xs[0]));
      expect(o).toMatchObject({ changed: false, dirty: true, canUndo: true, canRedo: false });
      // 실행 취소 한 번이면 y를 고치기 전으로 간다(되돌리기가 단계를 더하지 않았다)
      expect((await m.undo(key)).canUndo).toBe(false);
    });
    it("item_restore_deleted_goes_after_nearest_survivor", async () => {
      const { del, savedBundle, item, restore, ids, bodyTitle } = await lab();
      const { b, xs, point } = await savedBundle(["a", "b", "c", "d"]);
      await del(b, xs[2]);
      await del(b, xs[1]);
      const o = await restore(item(point, xs[2]));
      expect(o.created).toBe(xs[2]);
      expect(await ids(b)).toEqual([xs[0], xs[2], xs[3]]);
      expect((await bodyTitle(b, xs[2]))[0]).toBe("c");
    });
    it("item_restore_deleted_first_goes_to_front", async () => {
      const { del, mv, savedBundle, item, restore, ids } = await lab();
      const { b, xs, point } = await savedBundle(["a", "b", "c"]);
      await del(b, xs[0]);
      await mv(b, xs[2], b, xs[1]);
      await restore(item(point, xs[0]));
      expect(await ids(b)).toEqual([xs[0], xs[2], xs[1]]);
    });
    it("item_restore_deleted_when_bundle_gone_is_unknown_bundle", async () => {
      const { edit, savedBundle, item, refused, unknownBundle } = await lab();
      const { b, xs, point } = await savedBundle(["a"]);
      await edit({ op: "delete_bundle", id: b });
      await refused(item(point, xs[0]), unknownBundle(b));
    });
    it("item_restore_only_missing_refuses_living", async () => {
      const { m, key, del, save, setBody, savedBundle, restore, refused, bodyTitle } = await lab();
      const { b, xs, point } = await savedBundle(["a", "b"]);
      await del(b, xs[0]);
      await save("지움");
      const revive: RestoreOp = { kind: "item", point, id: xs[0], onlyMissing: true };
      expect((await restore(revive)).created).toBe(xs[0]);
      await setBody(b, xs[0], "고친 본문");
      await refused(revive, { code: "already_exists" });
      expect((await bodyTitle(b, xs[0]))[0]).toBe("고친 본문");
      // 실행 취소 단계도 늘지 않았다
      await m.undo(key);
      expect((await bodyTitle(b, xs[0]))[0]).toBe("a");
    });
    it("item_restore_moved_item_stays_where_it_is_now", async () => {
      const { bundle, aa, setBody, mv, savedBundle, item, restore, ids, bodyTitle } = await lab();
      const { b: a, xs, point } = await savedBundle(["v1", "w"]);
      const other = await bundle("다른");
      const z = await aa(other, "z");
      await setBody(a, xs[0], "v2");
      await mv(a, xs[0], other);
      await restore(item(point, xs[0]));
      expect(await ids(other)).toEqual([z, xs[0]]);
      expect(await ids(a)).toEqual([xs[1]]);
      expect((await bodyTitle(other, xs[0]))[0]).toBe("v1");
    });
    it("item_restore_section", async () => {
      const { m, key, bundle, edit, setTitle, del, save, tip, item, restore, ids } = await lab();
      const b = await bundle();
      const s = (await edit({ op: "add_section", bundle: b, after: null, title: "구획1" })).created!;
      await save("저장");
      const point = await tip();
      await setTitle(b, s, "구획2");
      await restore(item(point, s));
      expect((await m.bundle(key, b)).entries).toEqual([{ kind: "section", id: s, title: "구획1" }]);
      // 지운 구획도 되살린다
      await del(b, s);
      const o = await restore(item(point, s));
      expect(o.created).toBe(s);
      expect(await ids(b)).toEqual([s]);
    });
    it("item_unknown_in_point (restore)", async () => {
      const { aa, savedBundle, item, refused, key } = await lab();
      const { b, point } = await savedBundle(["a"]);
      const later = await aa(b, "나중");
      await refused(item(point, later), { code: "unknown_entry", key, bundle: "", entry: later });
      await refused(item(point, "zzzzzzzzzz"), { code: "unknown_entry", key, bundle: "", entry: "zzzzzzzzzz" });
    });
    it("unknown_point", async () => {
      const { setBody, savedBundle, item, bundleOp, refused, key } = await lab();
      const { b, xs, point } = await savedBundle(["a"]);
      await setBody(b, xs[0], "b");
      for (const bad of ["0".repeat(40), "abc", point.toUpperCase()]) {
        await refused(item(bad, xs[0]), { code: "unknown_point", key, point: bad });
        await refused(bundleOp(bad, b), { code: "unknown_point", key, point: bad });
      }
    });
    it("restore_is_one_undo_step", async () => {
      const { m, key, del, savedBundle, item, restore, ids } = await lab();
      const { b, xs, point } = await savedBundle(["a", "b"]);
      await del(b, xs[1]);
      await restore(item(point, xs[1]));
      expect(await ids(b)).toEqual(xs);
      const o = await m.undo(key);
      expect(o).toMatchObject({ changed: true, canUndo: true, canRedo: true });
      expect(await ids(b)).toEqual([xs[0]]);
      await m.redo(key);
      expect(await ids(b)).toEqual(xs);
    });
    it("restore_in_subscription_is_read_only", async () => {
      const m = createMock();
      const point = (await m.history(SUB, null)).points[0].id;
      const readOnly = { code: "read_only", key: SUB };
      for (const op of [
        { kind: "item", point, id: "a000000001" },
        { kind: "bundle", point, id: "b000000001" },
        { kind: "saved", target: { kind: "repo" } },
      ] satisfies RestoreOp[])
        await expect(m.restore(SUB, op)).rejects.toEqual(readOnly);
    });
    it("restore_from_unreadable_point_is_damaged", async () => {
      const { m, key, bundle, aa, save, tip, item } = await lab();
      const b = await bundle();
      const x = await aa(b, "x");
      await save("저장");
      m.markUnreadable(key, await tip());
      await expect(m.restore(key, item(await tip(), x))).rejects.toMatchObject({ code: "damaged" });
    });
  });

  describe("restore: 묶음", () => {
    it("bundle_restore_brings_back_everything", async () => {
      const f = "f000000001";
      const seed: MockSeed = {
        repos: [{
          info: { key: "@local/seedlocal01", title: "시드", refreshedAt: null },
          folders: [{ id: f, name: "폴더", parentId: null }],
          bundles: [{
            info: { id: "b000000001", title: "묶음", parentId: f, tags: ["묶음태그"], source: "출처", aaCount: 2 },
            entries: [
              { kind: "aa", id: "a000000001", title: "제목", tags: ["고양이", "점"], body: "본문" },
              { kind: "section", id: "s000000001", title: "구획" },
              { kind: "aa", id: "a000000002", title: null, tags: [], body: "둘째" },
            ],
          }],
        }],
      };
      const m = createMock(seed);
      const key = "@local/seedlocal01";
      const point = (await m.history(key, null)).points[0].id;
      const original = await m.bundle(key, "b000000001");
      await m.edit(key, { op: "delete_bundle", id: "b000000001" });
      const o = await m.restore(key, { kind: "bundle", point, id: "b000000001" });
      expect(o).toMatchObject({ created: "b000000001", changed: true, dirty: false });
      expect(await m.bundle(key, "b000000001")).toEqual(original);
      expect((await m.pending(key)).changes).toEqual([]);
    });
    it("bundle_restore_skips_items_alive_elsewhere", async () => {
      const { bundle, aa, mv, edit, save, tip, bundleOp, restore, ids } = await lab();
      const a = await bundle("A");
      const b = await bundle("B");
      const x = await aa(b, "x");
      const y = await aa(b, "y");
      await save("옮기기 전");
      const point = await tip();
      await mv(b, x, a);
      await edit({ op: "delete_bundle", id: b });
      await restore(bundleOp(point, b));
      expect(await ids(b)).toEqual([y]);
      expect(await ids(a)).toEqual([x]);
    });
    it("bundle_restore_existing_is_already_exists", async () => {
      const { edit, savedBundle, bundleOp, refused } = await lab();
      const { b, point } = await savedBundle(["a"]);
      await edit({ op: "rename_bundle", id: b, title: "새" });
      await refused(bundleOp(point, b), { code: "already_exists" });
    });
    it("bundle_unknown_in_point", async () => {
      const { bundle, edit, savedBundle, bundleOp, refused, unknownBundle } = await lab();
      const { point } = await savedBundle(["a"]);
      const later = await bundle("나중");
      await edit({ op: "delete_bundle", id: later });
      await refused(bundleOp(point, later), unknownBundle(later));
    });
    it("restored_item_is_searchable", async () => {
      const { m, bundle, aa, del, save, tip, item, restore } = await lab();
      const b = await bundle();
      const x = await aa(b, "x", "춤추는고양이");
      await save("저장");
      const point = await tip();
      await del(b, x);
      expect((await m.search("춤추는", 10)).filter((h) => h.kind === "aa")).toEqual([]);
      await restore(item(point, x));
      const hits = (await m.search("춤추는", 10)).filter((h) => h.kind === "aa");
      expect(hits).toHaveLength(1);
      expect(hits[0]).toMatchObject({ id: x, bundleId: b });
    });
  });

  describe("restore: 폴더", () => {
    const folderOp = (point: string, id: string): RestoreOp => ({ kind: "folder", point, id });

    it("restore_bundle_revives_missing_parent_chain", async () => {
      const { m, key, folder, bundle, aa, edit, save, tip, bundleOp, restore, folderIds, bundleIds, ids } = await lab();
      const a = await folder("가");
      const b = await folder("나", a);
      const sibling = await bundle("형제", b);
      const target = await bundle("묶음", b);
      const x = await aa(target, "x");
      await save("저장");
      const point = await tip();
      await edit({ op: "delete_bundle", id: sibling });
      await edit({ op: "delete_bundle", id: target });
      await edit({ op: "delete_folder", id: b });
      await edit({ op: "delete_folder", id: a });
      await restore(bundleOp(point, target));
      expect(await folderIds(null)).toEqual([a]);
      expect(await folderIds(a)).toEqual([b]);
      expect((await m.children(key, null)).folders[0].name).toBe("가");
      expect((await m.children(key, a)).folders[0].name).toBe("나");
      expect(await bundleIds(b)).toEqual([target]);
      expect(await ids(target)).toEqual([x]);
    });
    it("restore_bundle_uses_the_living_parent", async () => {
      const { m, key, folder, bundle, edit, save, tip, bundleOp, restore, bundleIds, folderIds } = await lab();
      const f = await folder("옛이름");
      const dest = await folder("다른곳");
      const b = await bundle("묶음", f);
      await save("저장");
      const point = await tip();
      await edit({ op: "delete_bundle", id: b });
      await edit({ op: "rename_folder", id: f, name: "새이름" });
      await edit({ op: "move_folder", id: f, parent: dest });
      await restore(bundleOp(point, b));
      expect(await bundleIds(f)).toEqual([b]);
      expect(await folderIds(null)).toEqual([dest]);
      expect((await m.children(key, dest)).folders[0].name).toBe("새이름");
    });
    it("restore_bundle_does_not_revive_siblings", async () => {
      const { folder, bundle, edit, save, tip, bundleOp, restore, bundleIds, folderIds } = await lab();
      const f = await folder("폴더");
      const other = await folder("옆 폴더", f);
      const b = await bundle("묶음", f);
      const sibling = await bundle("형제", f);
      await save("저장");
      const point = await tip();
      await edit({ op: "delete_bundle", id: sibling });
      await edit({ op: "delete_bundle", id: b });
      await edit({ op: "delete_folder", id: other });
      await edit({ op: "delete_folder", id: f });
      await restore(bundleOp(point, b));
      expect(await folderIds(null)).toEqual([f]);
      expect(await folderIds(f)).toEqual([]);
      expect(await bundleIds(f)).toEqual([b]);
    });
    it("restore_folder_revives_contents", async () => {
      const { m, key, folder, bundle, aa, edit, save, tip, restore, folderIds, bundleIds, ids } = await lab();
      const f = await folder("폴더");
      const inner = await folder("안", f);
      const b1 = await bundle("위", f);
      const b2 = await bundle("아래", inner);
      const x = await aa(b1, "x");
      const y = await aa(b2, "y");
      await save("저장");
      const point = await tip();
      await edit({ op: "delete_bundle", id: b1 });
      await edit({ op: "delete_bundle", id: b2 });
      await edit({ op: "delete_folder", id: inner });
      await edit({ op: "delete_folder", id: f });
      const o = await restore(folderOp(point, f));
      expect(o.created).toBe(f);
      expect(await folderIds(null)).toEqual([f]);
      expect(await folderIds(f)).toEqual([inner]);
      expect((await m.children(key, f)).folders[0].name).toBe("안");
      expect(await bundleIds(f)).toEqual([b1]);
      expect(await bundleIds(inner)).toEqual([b2]);
      expect(await ids(b1)).toEqual([x]);
      expect(await ids(b2)).toEqual([y]);
    });
    it("restore_folder_skips_living_descendants", async () => {
      const { folder, bundle, aa, edit, save, tip, mv, restore, folderIds, bundleIds, ids } = await lab();
      const f = await folder("폴더");
      const livingFolder = await folder("산 폴더", f);
      const goneFolder = await folder("죽은 폴더", f);
      const livingBundle = await bundle("산 묶음", f);
      const goneBundle = await bundle("죽은 묶음", f);
      const x = await aa(goneBundle, "x");
      const y = await aa(goneBundle, "y");
      await save("저장");
      const point = await tip();
      // 산 폴더와 산 묶음은 다른 곳으로 옮겨 둔다. x는 다른 묶음에서 살아 있다
      await edit({ op: "move_folder", id: livingFolder, parent: null });
      await edit({ op: "move_bundle", id: livingBundle, parent: null });
      await mv(goneBundle, x, livingBundle);
      await edit({ op: "delete_bundle", id: goneBundle });
      await edit({ op: "delete_folder", id: goneFolder });
      await edit({ op: "delete_folder", id: f });
      await restore(folderOp(point, f));
      expect((await folderIds(null)).sort()).toEqual([f, livingFolder].sort());
      expect(await folderIds(f)).toEqual([goneFolder]);
      expect((await bundleIds(null)).sort()).toEqual([livingBundle].sort());
      expect(await bundleIds(f)).toEqual([goneBundle]);
      expect(await ids(goneBundle)).toEqual([y]);
      expect(await ids(livingBundle)).toEqual([x]);
    });
    it("restore_folder_existing_is_refused", async () => {
      const { folder, save, tip, edit, refused } = await lab();
      const f = await folder("폴더");
      await save("저장");
      const point = await tip();
      await edit({ op: "rename_folder", id: f, name: "새" });
      await refused(folderOp(point, f), { code: "already_exists" });
    });
    it("restore_folder_unknown_is_refused", async () => {
      const { key, folder, bundle, save, tip, edit, refused } = await lab();
      await bundle("바탕");
      await save("저장");
      const point = await tip();
      const later = await folder("나중");
      await edit({ op: "delete_folder", id: later });
      await refused(folderOp(point, later), { code: "unknown_folder", key, folder: later });
    });
    it("restore_folder_keeps_same_named_sibling", async () => {
      const { m, key, folder, edit, save, tip, restore, folderIds } = await lab();
      const f = await folder("같은 이름");
      await save("저장");
      const point = await tip();
      await edit({ op: "delete_folder", id: f });
      const twin = await folder("같은 이름");
      await restore(folderOp(point, f));
      expect((await folderIds(null)).sort()).toEqual([f, twin].sort());
      expect((await m.children(key, null)).folders.map((x) => x.name)).toEqual(["같은 이름", "같은 이름"]);
    });
    it("restore_folder_is_one_undo_step", async () => {
      const { m, key, folder, bundle, aa, edit, save, tip, restore, folderIds, bundleIds, assertClean } = await lab();
      const f = await folder("폴더");
      const inner = await folder("안", f);
      const b = await bundle("묶음", inner);
      await aa(b, "x");
      await save("저장");
      const point = await tip();
      await edit({ op: "delete_bundle", id: b });
      await edit({ op: "delete_folder", id: inner });
      await edit({ op: "delete_folder", id: f });
      await restore(folderOp(point, f));
      await assertClean();
      await m.undo(key);
      expect(await folderIds(null)).toEqual([]);
      await m.redo(key);
      expect(await folderIds(f)).toEqual([inner]);
      expect(await bundleIds(inner)).toEqual([b]);
    });
  });

  describe("restore: 저장 지점으로 되돌아가기", () => {
    it("revert_to_point_makes_the_tree_equal", async () => {
      const { m, key, savedBundle, aa, folder, tip, restore, ids, bodyTitle } = await lab();
      const { b, xs, point } = await savedBundle(["a"]);
      const second = await aa(b, "b");
      await m.savePoint(key, "둘째");
      const f = await folder("새 폴더");
      await aa(b, "c");
      const o = await restore({ kind: "point", point });
      expect(o.dirty).toBe(true);
      expect(await ids(b)).toEqual(xs);
      expect(await bodyTitle(b, xs[0])).toEqual(["a", null]);
      expect((await m.children(key, null)).folders.map((x) => x.id)).not.toContain(f);
      expect(second).not.toBeUndefined();
      // 이력은 그대로다
      expect((await m.history(key, null)).points[0].id).toBe(await tip());
      await expect(m.restore(key, { kind: "point", point: "zz" })).rejects.toMatchObject({ code: "unknown_point" });
    });
    it("revert_to_base_drops_all_pending", async () => {
      const { m, key, savedBundle, aa, bundle, restore, assertClean } = await lab();
      const { b } = await savedBundle(["a"]);
      await aa(b, "b");
      await bundle("또");
      await restore({ kind: "point", point: null });
      await assertClean();
      expect((await m.pending(key)).canUndo).toBe(true);
    });
    it("revert_then_undo_brings_back_pending", async () => {
      const { m, key, savedBundle, aa, restore, ids } = await lab();
      const { b, xs } = await savedBundle(["a"]);
      const extra = await aa(b, "b");
      await restore({ kind: "point", point: null });
      expect(await ids(b)).toEqual(xs);
      await m.undo(key);
      expect(await ids(b)).toEqual([...xs, extra]);
      expect((await m.pending(key)).changes.length).toBeGreaterThan(0);
      await m.redo(key);
      expect(await ids(b)).toEqual(xs);
    });
    it("revert_same_as_now_changes_nothing", async () => {
      const { m, key, savedBundle, tip } = await lab();
      const { point } = await savedBundle(["a"]);
      const before = (await m.pending(key)).canUndo;
      expect(await m.restore(key, { kind: "point", point: null })).toMatchObject({ changed: false, dirty: false });
      expect(await m.restore(key, { kind: "point", point })).toMatchObject({ changed: false });
      expect(await m.restore(key, { kind: "point", point: await tip() })).toMatchObject({ changed: false });
      expect((await m.pending(key)).canUndo).toBe(before);
    });
  });

  describe("restore: 저장 지점 이후 변경", () => {
    it("saved_item_modified", async () => {
      const { savedBundle, setBody, setTitle, saved, restore, bodyTitle, assertClean } = await lab();
      const { b, xs } = await savedBundle(["a", "b"]);
      await setBody(b, xs[0], "a2");
      await setTitle(b, xs[0], "제목");
      const o = await restore(saved({ kind: "item", id: xs[0] }));
      expect(o.dirty).toBe(false);
      expect(await bodyTitle(b, xs[0])).toEqual(["a", null]);
      await assertClean();
    });
    it("saved_item_added_is_deleted", async () => {
      const { aa, savedBundle, saved, restore, ids, assertClean } = await lab();
      const { b, xs } = await savedBundle(["a"]);
      const n = await aa(b, "새것");
      const o = await restore(saved({ kind: "item", id: n }));
      expect(o.created).toBeNull();
      expect(await ids(b)).toEqual(xs);
      await assertClean();
    });
    it("saved_item_removed_comes_back", async () => {
      const { del, savedBundle, saved, restore, ids, assertClean } = await lab();
      const { b, xs } = await savedBundle(["a", "b", "c"]);
      await del(b, xs[1]);
      const o = await restore(saved({ kind: "item", id: xs[1] }));
      expect(o.created).toBe(xs[1]);
      expect(await ids(b)).toEqual(xs);
      await assertClean();
    });
    it("saved_item_moved_goes_back_with_content", async () => {
      const { bundle, aa, setBody, mv, save, saved, restore, ids, bodyTitle, assertClean } = await lab();
      const a = await bundle("A");
      const other = await bundle("B");
      const x = await aa(a, "x");
      const w = await aa(a, "w");
      const z = await aa(other, "z");
      await save("저장");
      await setBody(a, x, "x2");
      await mv(a, x, other);
      await restore(saved({ kind: "item", id: x }));
      expect(await ids(a)).toEqual([x, w]);
      expect(await ids(other)).toEqual([z]);
      expect((await bodyTitle(a, x))[0]).toBe("x");
      await assertClean();
    });
    it("saved_item_moved_back_when_bundle_deleted_is_unknown_bundle", async () => {
      const { bundle, aa, mv, edit, save, saved, refused, unknownBundle, savedBundle } = await lab();
      const a = await bundle("A");
      const other = await bundle("B");
      const x = await aa(a, "x");
      await save("저장");
      await mv(a, x, other);
      await edit({ op: "delete_bundle", id: a });
      await refused(saved({ kind: "item", id: x }), unknownBundle(a));
      // 지운 AA도 묶음이 없으면 같다
      const { b: b2, xs: ys } = await savedBundle(["y"]);
      await edit({ op: "delete_bundle", id: b2 });
      await refused(saved({ kind: "item", id: ys[0] }), unknownBundle(b2));
    });
    it("saved_bundle_meta", async () => {
      const { m, key, folder, edit, aa, savedBundle, saved, restore, ids } = await lab();
      const f = await folder("폴더");
      const { b, xs } = await savedBundle(["a"]);
      await edit({ op: "rename_bundle", id: b, title: "새 제목" });
      await edit({ op: "move_bundle", id: b, parent: f });
      const n = await aa(b, "새것");
      await restore(saved({ kind: "bundle", id: b }));
      const info = (await m.bundle(key, b)).info;
      expect(info.title).toBe("묶음");
      expect(info.parentId).toBeNull();
      // 항목은 건드리지 않는다
      expect(await ids(b)).toEqual([xs[0], n]);
      const changes = (await m.pending(key)).changes;
      expect(changes).toEqual([{ kind: "item_added", bundleId: b, id: n, label: "새것", section: false }]);
    });
    it("saved_bundle_added_is_deleted", async () => {
      const { bundle, aa, savedBundle, saved, restore, bundleIds, assertClean } = await lab();
      const { b } = await savedBundle(["a"]);
      const n = await bundle("새 묶음");
      await aa(n, "안의 것");
      const o = await restore(saved({ kind: "bundle", id: n }));
      expect(o.created).toBeNull();
      expect(await bundleIds(null)).toEqual([b]);
      await assertClean();
    });
    it("saved_bundle_removed_comes_back", async () => {
      const { edit, savedBundle, saved, restore, ids, assertClean } = await lab();
      const { b, xs } = await savedBundle(["a", "b"]);
      await edit({ op: "delete_bundle", id: b });
      const o = await restore(saved({ kind: "bundle", id: b }));
      expect(o.created).toBe(b);
      expect(await ids(b)).toEqual(xs);
      await assertClean();
    });
    it("saved_bundle_removed_with_its_folder_revives_the_folder", async () => {
      const { m, key, folder, bundle, aa, edit, save, saved, restore, folderIds, bundleIds, ids, assertClean } = await lab();
      const f = await folder("폴더");
      const b = await bundle("묶음", f);
      const x = await aa(b, "x");
      await save("저장");
      await edit({ op: "delete_bundle", id: b });
      await edit({ op: "delete_folder", id: f });
      const o = await restore(saved({ kind: "bundle", id: b }));
      expect(o.created).toBe(b);
      expect(await folderIds(null)).toEqual([f]);
      expect((await m.children(key, null)).folders[0].name).toBe("폴더");
      expect(await bundleIds(f)).toEqual([b]);
      expect(await ids(b)).toEqual([x]);
      await assertClean();
    });
    it("saved_bundle_moved_folder_gone_keeps_folder", async () => {
      const { m, key, folder, bundle, edit, save, saved, restore } = await lab();
      const f1 = await folder("하나");
      const b = await bundle("묶음", f1);
      await save("저장");
      const f2 = await folder("둘");
      await edit({ op: "move_bundle", id: b, parent: f2 });
      await edit({ op: "delete_folder", id: f1 });
      await edit({ op: "rename_bundle", id: b, title: "새 제목" });
      await restore(saved({ kind: "bundle", id: b }));
      const info = (await m.bundle(key, b)).info;
      expect(info.title).toBe("묶음");
      expect(info.parentId).toBe(f2);
    });
    it("saved_bundle_order", async () => {
      const { m, key, edit, mv, savedBundle, saved, restore, ids, refused, unknownBundle } = await lab();
      const { b, xs } = await savedBundle(["a", "b", "c"]);
      const [a, bb, c] = xs;
      await mv(b, c, b, a);
      const n = (await edit({ op: "add_aa", bundle: b, after: c, title: null, body: "n" })).created!;
      expect(await ids(b)).toEqual([c, n, a, bb]);
      await restore(saved({ kind: "bundle_order", id: b }));
      expect(await ids(b)).toEqual([a, n, bb, c]);
      expect((await m.pending(key)).changes).toEqual([{ kind: "item_added", bundleId: b, id: n, label: "n", section: false }]);
      // 이미 저장된 순서면 바뀌는 것이 없다
      expect((await m.restore(key, saved({ kind: "bundle_order", id: b }))).changed).toBe(false);
      await refused(saved({ kind: "bundle_order", id: "zzzzzzzzzz" }), unknownBundle("zzzzzzzzzz"));
    });
    it("saved_folder_renamed_and_moved", async () => {
      const { m, key, folder, edit, save, saved, restore, assertClean } = await lab();
      const f1 = await folder("하나");
      const f2 = await folder("둘");
      await save("저장");
      await edit({ op: "rename_folder", id: f2, name: "새 이름" });
      await edit({ op: "move_folder", id: f2, parent: f1 });
      await restore(saved({ kind: "folder", id: f2 }));
      const path = await m.folder(key, f2);
      expect(path.map((f) => f.name)).toEqual(["둘"]);
      await assertClean();
    });
    it("saved_folder_parent_gone_is_bad_destination", async () => {
      const { folder, edit, save, saved, refused } = await lab();
      const f1 = await folder("하나");
      const f2 = await folder("둘", f1);
      await save("저장");
      // 저장된 위 폴더가 자기 아래로 들어갔다
      await edit({ op: "move_folder", id: f2, parent: null });
      await edit({ op: "move_folder", id: f1, parent: f2 });
      await refused(saved({ kind: "folder", id: f2 }), { code: "bad_destination" });
      // 저장된 위 폴더가 없다
      await edit({ op: "move_folder", id: f1, parent: null });
      await edit({ op: "delete_folder", id: f1 });
      await refused(saved({ kind: "folder", id: f2 }), { code: "bad_destination" });
    });
    it("saved_folder_added_empty_is_deleted", async () => {
      const { folder, savedBundle, saved, restore, folderIds, bundleIds, assertClean } = await lab();
      const { b } = await savedBundle(["a"]);
      const f = await folder("새 폴더");
      const o = await restore(saved({ kind: "folder", id: f }));
      expect(o.created).toBeNull();
      expect(await folderIds(null)).toEqual([]);
      expect(await bundleIds(null)).toEqual([b]);
      await assertClean();
    });
    it("saved_folder_added_with_bundle_is_not_empty", async () => {
      const { edit, folder, bundle, save, saved, refused } = await lab();
      await edit({ op: "set_repo_title", title: "저장된 제목" });
      await save("저장");
      const f = await folder("새 폴더");
      await bundle("안의 묶음", f);
      await refused(saved({ kind: "folder", id: f }), { code: "not_empty" });
      const g = await folder("또 새 폴더");
      await folder("안의 폴더", g);
      await refused(saved({ kind: "folder", id: g }), { code: "not_empty" });
    });
    it("saved_folder_removed_comes_back_alone", async () => {
      const { m, key, folder, bundle, edit, save, saved, restore, folderIds, bundleIds } = await lab();
      const f = await folder("폴더");
      const inner = await folder("안", f);
      const b = await bundle("묶음", f);
      await save("저장");
      await edit({ op: "delete_folder", id: f });
      const o = await restore(saved({ kind: "folder", id: f }));
      expect(o.created).toBe(f);
      expect(await folderIds(null)).toEqual([f]);
      expect(await folderIds(f)).toEqual([]);
      expect(await bundleIds(f)).toEqual([]);
      await expect(m.bundle(key, b)).rejects.toMatchObject({ code: "unknown_bundle" });
      // 위 폴더가 지금 없으면 최상위에 되살린다
      await edit({ op: "delete_folder", id: f });
      await restore(saved({ kind: "folder", id: inner }));
      expect(await folderIds(null)).toEqual([inner]);
      expect((await m.folder(key, inner))[0].parentId).toBeNull();
    });
    it("saved_unknown_ids", async () => {
      const { edit, save, saved, refused, unknownBundle, key } = await lab();
      await edit({ op: "set_repo_title", title: "저장된 제목" });
      await save("저장");
      const z = "zzzzzzzzzz";
      await refused(saved({ kind: "folder", id: z }), { code: "unknown_folder", key, folder: z });
      await refused(saved({ kind: "bundle", id: z }), unknownBundle(z));
      await refused(saved({ kind: "item", id: z }), { code: "unknown_entry", key, bundle: "", entry: z });
    });
    it("saved_repo_title", async () => {
      const { m, key, edit, save, saved, restore, assertClean } = await lab();
      await edit({ op: "set_repo_title", title: "저장된 제목" });
      await save("저장");
      await edit({ op: "set_repo_title", title: "바꾼 제목" });
      await restore(saved({ kind: "repo" }));
      expect((await m.repos()).find((r) => r.key === key)!.title).toBe("저장된 제목");
      await assertClean();
      expect((await m.restore(key, saved({ kind: "repo" }))).changed).toBe(false);
    });
    it("saved_each_change_row_clears_it", async () => {
      // 화면처럼 한 번에 한 줄씩 되돌린다. 매번 목록을 다시 읽고, 위에서부터 처음으로 무언가를 바꾸는 줄을
      // 되돌린다. 아직 차례가 아닌 줄과 앞의 되돌리기로 이미 풀린 줄은 건너뛴다.
      const { m, key, edit, folder, bundle, aa, setBody, del, mv, save, tip, ids, dirty, saved } = await lab();
      const f = await folder("폴더");
      const goneFolder = await folder("지울 폴더");
      const b = await bundle("묶음");
      const c = await bundle("다른 묶음");
      const goneBundle = await bundle("지울 묶음");
      const xs: string[] = [];
      for (const body of ["a", "b", "c", "d"]) xs.push(await aa(b, body));
      await aa(goneBundle, "지워질 것");
      await edit({ op: "set_repo_title", title: "저장된 제목" });
      await save("저장");
      const point = await tip();

      await edit({ op: "set_repo_title", title: "바꾼 제목" });
      const newFolder = await folder("새 폴더");
      const inNew = await bundle("새 묶음", newFolder);
      await aa(inNew, "새 묶음의 것");
      await edit({ op: "rename_folder", id: f, name: "새 이름" });
      await edit({ op: "delete_folder", id: goneFolder });
      await edit({ op: "delete_bundle", id: goneBundle });
      await edit({ op: "rename_bundle", id: b, title: "새 제목" });
      await mv(b, xs[3], b, xs[0]);
      await setBody(b, xs[0], "a2");
      await setBody(b, xs[1], "b2");
      await mv(b, xs[1], c);
      await del(b, xs[2]);
      await aa(b, "새것");
      // 열두 종류가 다 나온다
      const kinds = new Set((await m.pending(key)).changes.map((r) => r.kind));
      expect(kinds.size).toBe(12);

      const targetOf = (row: ChangeView): SavedTarget => {
        switch (row.kind) {
          case "repo_modified": return { kind: "repo" };
          case "folder_added": case "folder_removed": case "folder_modified": return { kind: "folder", id: row.id };
          case "bundle_added": case "bundle_removed": case "bundle_modified": return { kind: "bundle", id: row.id };
          case "bundle_reordered": return { kind: "bundle_order", id: row.id };
          default: return { kind: "item", id: row.id };
        }
      };
      let steps = 0;
      for (;;) {
        const rows = (await m.pending(key)).changes;
        if (rows.length === 0) break;
        let progressed = false;
        for (const row of rows) {
          try {
            const o = await m.restore(key, saved(targetOf(row)));
            if (o.changed) { progressed = true; break; }
          } catch (e) {
            const code = (e as { code?: string }).code;
            if (!["not_empty", "bad_destination", "unknown_bundle", "unknown_entry"].includes(code ?? "")) throw e;
          }
        }
        expect(progressed, `더 되돌릴 수 없는 줄: ${JSON.stringify(rows)}`).toBe(true);
        expect(++steps).toBeLessThan(50);
      }
      expect(await dirty()).toBe(false);
      expect((await m.history(key, null)).points[0].id).toBe(point);
      expect(await ids(b)).toEqual(xs);
    });
  });
});
