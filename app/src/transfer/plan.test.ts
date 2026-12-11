import { describe, expect, it } from "vitest";
import type { RepoInfo } from "../api";
import { copyName, isPlan, planDrag, planTransfer, type Carry, type Spot } from "./plan";

const repo = (key: string, over: Partial<RepoInfo> = {}): RepoInfo => ({
  key, owner: "@local", name: key, title: key, empty: false, needsAppUpdate: false, linked: false, owned: false,
  canPush: false, defaultBranch: "main", branch: "main", editable: true, dirty: false, pending: 0, inbox: 0,
  refreshedAt: null, lastError: null, ...over,
});
const A = "@local/a";
const B = "@local/b";
const SUB = "o/sub";
const SUB2 = "o/sub2";
const OLD = "@local/old";
const repos = [
  repo(A), repo(B), repo(SUB, { linked: true, editable: false }), repo(SUB2, { linked: true, editable: false }),
  repo(OLD, { needsAppUpdate: true }),
];

const folder = (repoKey = A, id = "f1"): Carry => ({ repoKey, kind: "folder", id });
const bundle = (repoKey = A, id = "b1"): Carry => ({ repoKey, kind: "bundle", id });
const entries = (repoKey = A, bundleId = "b1", ids = ["e1", "e2"]): Carry => ({ repoKey, kind: "entries", bundleId, ids });
const atRepo = (repoKey = A): Spot => ({ repoKey, kind: "repo" });
const atFolder = (repoKey = A, id = "f9", path = ["f9"]): Spot => ({ repoKey, kind: "folder", id, path });
const atBundle = (repoKey = A, id = "b9", parentId: string | null = "f9", path = ["f9"]): Spot =>
  ({ repoKey, kind: "bundle", id, parentId, path });
const atEntry = (repoKey = A, bundleId = "b9", id = "x1", nextId: string | null = "x2"): Spot =>
  ({ repoKey, kind: "entry", bundleId, id, nextId });

const plan = (c: Carry, s: Spot, how: "drag" | "copy" | "cut") => planTransfer(c, s, how, repos);
const copyTo = (to: string, dest: object, thenDelete: object | null = null) => expect.objectContaining({ effect: "copy", to, dest, thenDelete });

describe("planTransfer: 놓는 곳 표", () => {
  it("폴더, 묶음을 저장소에 놓으면 최상위", () => {
    expect(plan(folder(), atRepo(), "drag")).toEqual({ effect: "move", repoKey: A, op: { op: "move_folder", id: "f1", parent: null } });
    expect(plan(bundle(), atRepo(), "cut")).toEqual({ effect: "move", repoKey: A, op: { op: "move_bundle", id: "b1", parent: null } });
  });
  it("폴더, 묶음을 폴더에 놓으면 그 폴더 안", () => {
    expect(plan(bundle(), atFolder(), "drag")).toEqual({ effect: "move", repoKey: A, op: { op: "move_bundle", id: "b1", parent: "f9" } });
    expect(plan(folder(), atFolder(), "cut")).toEqual({ effect: "move", repoKey: A, op: { op: "move_folder", id: "f1", parent: "f9" } });
  });
  it("폴더, 묶음을 묶음에 놓으면: drag는 wrong_place, 붙여넣기는 그 묶음이 든 폴더", () => {
    expect(plan(folder(), atBundle(), "drag")).toBe("wrong_place");
    expect(plan(bundle(), atBundle(), "drag")).toBe("wrong_place");
    expect(plan(bundle(), atBundle(), "cut")).toEqual({ effect: "move", repoKey: A, op: { op: "move_bundle", id: "b1", parent: "f9" } });
    expect(plan(folder(), atBundle(A, "b9", null, []), "copy")).toEqual(
      expect.objectContaining({ effect: "copy", dest: { kind: "folder", parent: null, name: null } }),
    );
  });
  it("폴더, 묶음을 항목에 놓으면 wrong_place", () => {
    for (const how of ["drag", "copy", "cut"] as const) {
      expect(plan(folder(), atEntry(), how)).toBe("wrong_place");
      expect(plan(bundle(), atEntry(), how)).toBe("wrong_place");
    }
  });
  it("항목을 묶음에 놓으면 맨 끝", () => {
    expect(plan(entries(), atBundle(), "drag")).toEqual({
      effect: "move", repoKey: A, op: { op: "move_entries", from: "b1", ids: ["e1", "e2"], to: "b9", before: null },
    });
    expect(plan(entries(), atBundle(), "copy")).toEqual({
      effect: "copy", from: A, source: { kind: "entries", bundle: "b1", ids: ["e1", "e2"] }, to: A,
      dest: { kind: "bundle", bundle: "b9", before: null }, thenDelete: null,
    });
  });
  it("항목을 항목에 놓으면: drag는 앞, 붙여넣기는 뒤", () => {
    expect(plan(entries(), atEntry(), "drag")).toEqual({
      effect: "move", repoKey: A, op: { op: "move_entries", from: "b1", ids: ["e1", "e2"], to: "b9", before: "x1" },
    });
    expect(plan(entries(), atEntry(), "cut")).toEqual({
      effect: "move", repoKey: A, op: { op: "move_entries", from: "b1", ids: ["e1", "e2"], to: "b9", before: "x2" },
    });
    expect(plan(entries(), atEntry(A, "b9", "x2", null), "cut")).toEqual(
      expect.objectContaining({ op: expect.objectContaining({ before: null }) }),
    );
    expect(plan(entries(), atEntry(), "copy")).toEqual(
      expect.objectContaining({ dest: { kind: "bundle", bundle: "b9", before: "x2" } }),
    );
  });
  it("항목을 저장소나 폴더에 놓으면 wrong_place", () => {
    for (const how of ["drag", "copy", "cut"] as const) {
      expect(plan(entries(), atRepo(), how)).toBe("wrong_place");
      expect(plan(entries(), atFolder(), how)).toBe("wrong_place");
    }
  });
});

describe("planTransfer: 저장소를 넘을 때", () => {
  it("drag 묶음 → 저장소는 복사이고 지우지 않는다", () => {
    expect(plan(bundle(), atRepo(B), "drag")).toEqual({
      effect: "copy", from: A, source: { kind: "bundle", id: "b1" }, to: B,
      dest: { kind: "folder", parent: null, name: null }, thenDelete: null,
    });
  });
  it("cut 묶음 → 폴더는 복사 뒤 원본을 지운다", () => {
    expect(plan(bundle(), atFolder(B), "cut")).toEqual(copyTo(B, { kind: "folder", parent: "f9", name: null }, { op: "delete_bundle", id: "b1" }));
  });
  it("cut 폴더, 항목도 알맞은 지우기", () => {
    expect(plan(folder(), atRepo(B), "cut")).toEqual(copyTo(B, { kind: "folder", parent: null, name: null }, { op: "delete_folder", id: "f1" }));
    expect(plan(entries(), atBundle(B), "cut")).toEqual(
      copyTo(B, { kind: "bundle", bundle: "b9", before: null }, { op: "delete_entries", bundle: "b1", ids: ["e1", "e2"] }),
    );
  });
  it("같은 저장소의 copy는 move가 아니다", () => {
    const p = plan(folder(), atRepo(), "copy");
    expect(isPlan(p) && p.effect).toBe("copy");
  });
  it("구독에서 로컬로 copy와 drag는 된다", () => {
    expect(isPlan(plan(bundle(SUB), atRepo(A), "copy"))).toBe(true);
    expect(plan(bundle(SUB), atRepo(A), "drag")).toEqual(copyTo(A, { kind: "folder", parent: null, name: null }, null));
  });
});

describe("planTransfer: 거절", () => {
  it("받는 쪽이 구독이면 read_only", () => {
    expect(plan(bundle(SUB), atRepo(SUB2), "copy")).toBe("read_only");
    expect(plan(bundle(), atRepo(SUB), "drag")).toBe("read_only");
  });
  it("구독 안에서 drag는 read_only", () => {
    expect(plan(bundle(SUB), atFolder(SUB), "drag")).toBe("read_only");
  });
  it("구독의 것을 cut해서 로컬에 놓으면 read_only", () => {
    expect(plan(bundle(SUB), atRepo(A), "cut")).toBe("read_only");
  });
  it("앱 업데이트가 필요한 저장소에는 놓을 수 없다", () => {
    expect(plan(bundle(), atRepo(OLD), "drag")).toBe("read_only");
  });
  it("폴더를 자기 안으로 옮기면 into_itself, 복사는 막지 않는다", () => {
    const inside = atFolder(A, "f2", ["f1", "f2"]);
    expect(plan(folder(), inside, "drag")).toBe("into_itself");
    expect(plan(folder(), atFolder(A, "f1", ["f1"]), "cut")).toBe("into_itself");
    expect(plan(folder(), atBundle(A, "b9", "f2", ["f1", "f2"]), "cut")).toBe("into_itself");
    expect(isPlan(plan(folder(), inside, "copy"))).toBe(true);
  });
  it("다른 저장소의 같은 ID는 into_itself가 아니다", () => {
    expect(isPlan(plan(folder(), atFolder(B, "f1", ["f1"]), "drag"))).toBe(true);
  });
});

describe("copyName", () => {
  it("겹치지 않으면 그대로", () => expect(copyName("基本", [], "사본")).toBe("基本"));
  it("겹치면 사본, 사본 2, 사본 3", () => {
    expect(copyName("基本", ["基本"], "사본")).toBe("基本 사본");
    expect(copyName("基本", ["基本", "基本 사본"], "사본")).toBe("基本 사본 2");
    expect(copyName("基本", ["基本", "基本 사본", "基本 사본 2"], "사본")).toBe("基本 사본 3");
  });
  it("대소문자를 가린다", () => expect(copyName("a", ["A"], "사본")).toBe("a"));
});

describe("planDrag: 저장소 줄 끌기", () => {
  const carry = (repoKey: string) => ({ repoKey, kind: "repo" } as const);
  const at = (repoKey: string): Spot => ({ repoKey, kind: "repo" });

  it("위로 끌면 놓은 줄의 앞, 아래로 끌면 놓은 줄의 뒤(맨 끝이면 null)", () => {
    expect(planDrag(carry(SUB), at(A), repos)).toEqual({ effect: "reorder", key: SUB, before: A });
    expect(planDrag(carry(A), at(SUB), repos)).toEqual({ effect: "reorder", key: A, before: SUB2 });
    expect(planDrag(carry(A), at(OLD), repos)).toEqual({ effect: "reorder", key: A, before: null });
  });

  it("자기 줄이나 폴더, 묶음, 항목 위는 wrong_place. 읽기만 되는 저장소도 옮길 수 있다", () => {
    expect(planDrag(carry(A), at(A), repos)).toBe("wrong_place");
    expect(planDrag(carry(A), { repoKey: B, kind: "folder", id: "f", path: ["f"] }, repos)).toBe("wrong_place");
    expect(planDrag(carry(A), { repoKey: B, kind: "bundle", id: "b", parentId: null, path: [] }, repos)).toBe("wrong_place");
    expect(isPlan(planDrag(carry(SUB2), at(SUB), repos))).toBe(true);
  });

  it("폴더, 묶음, 항목은 planTransfer의 drag와 같다", () => {
    expect(planDrag(folder(), at(B), repos)).toEqual(planTransfer(folder(), at(B), "drag", repos));
  });
});
