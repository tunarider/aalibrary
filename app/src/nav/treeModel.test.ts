import { describe, expect, it } from "vitest";
import type { BundleInfo, Children, FolderInfo, ItemInfo, RepoInfo } from "../api";
import { ancestorsOf, flatten, type NodeId, type TreeData } from "./treeModel";

const repo = (key: string, over: Partial<RepoInfo> = {}): RepoInfo => {
  const [owner, name] = key.split("/");
  return {
    key, owner, name, title: name, empty: false, needsAppUpdate: false, linked: true, owned: false, canPush: false,
    defaultBranch: "main", branch: "main", editable: false, dirty: false, pending: 0, inbox: 0,
    refreshedAt: null, lastError: null, ...over,
  };
};
const folder = (id: string, parentId: string | null = null): FolderInfo => ({ id, name: `폴더 ${id}`, parentId });
const bundle = (id: string, parentId: string | null = null): BundleInfo => ({
  id, title: `묶음 ${id}`, parentId, tags: [], source: null, aaCount: 2,
});
const item = (id: string, position: number, kind: "aa" | "section" = "aa", title: string | null = null): ItemInfo => ({
  id, position, kind, title, preview: "", tags: [],
});

function data(over: Partial<TreeData> = {}): TreeData {
  return { repos: [repo("o/n")], expanded: new Set(), children: new Map(), items: new Map(), failed: new Map(), ...over };
}
const flat = (d: TreeData) => flatten(d);
const ids = (d: TreeData): string[] => flat(d).map((r) => (r.type === "note" ? `note:${r.note}` : r.type));

describe("flatten 저장소 순서", () => {
  it("저장소는 구역 없이 등록한 순서로 나온다", () => {
    const local = repo("@local/x", { owner: "@local", linked: false, editable: true });
    const mine = repo("me/lib", { owner: "me", owned: true, editable: true });
    const rows = flatten(data({ repos: [repo("a/a"), local, mine, repo("b/b")] }));
    expect(rows.map((r) => r.id)).toEqual(["repo:a/a", "repo:@local/x", "repo:me/lib", "repo:b/b"]);
    expect(rows.every((r) => r.type === "repo" && r.depth === 0)).toBe(true);
  });
});

describe("flatten", () => {
  it("아무것도 펼치지 않으면 저장소 줄만 나온다", () => {
    const rows = flat(data({ repos: [repo("a/a"), repo("b/b")] }));
    expect(rows.map((r) => r.id)).toEqual(["repo:a/a", "repo:b/b"]);
    expect(rows.every((r) => r.type === "repo" && r.depth === 0 && !r.expanded)).toBe(true);
  });

  it("펼쳤는데 자식을 아직 못 읽었으면 loading 한 줄", () => {
    const d = data({ expanded: new Set<NodeId>(["repo:o/n"]) });
    expect(ids(d)).toEqual(["repo", "note:loading"]);
    expect(flat(d)[1].depth).toBe(1);
  });

  it("폴더가 묶음보다 먼저, 받은 순서 그대로, depth 1", () => {
    const children = new Map<NodeId, Children>([
      ["repo:o/n", { folders: [folder("f2"), folder("f1")], bundles: [bundle("b1")] }],
    ]);
    const rows = flat(data({ expanded: new Set<NodeId>(["repo:o/n"]), children }));
    expect(rows.map((r) => r.id)).toEqual(["repo:o/n", "folder:o/n:f2", "folder:o/n:f1", "bundle:o/n:b1"]);
    expect(rows.slice(1).every((r) => r.depth === 1)).toBe(true);
  });

  it("폴더를 펼치면 자식이 depth 2로 바로 아래에 이어지고, 접으면 사라진다", () => {
    const children = new Map<NodeId, Children>([
      ["repo:o/n", { folders: [folder("f1"), folder("f2")], bundles: [] }],
      ["folder:o/n:f1", { folders: [], bundles: [bundle("b1", "f1")] }],
    ]);
    const open = data({ expanded: new Set<NodeId>(["repo:o/n", "folder:o/n:f1"]), children });
    const rows = flat(open);
    expect(rows.map((r) => r.id)).toEqual(["repo:o/n", "folder:o/n:f1", "bundle:o/n:b1", "folder:o/n:f2"]);
    expect(rows[2].depth).toBe(2);
    const closed = data({ expanded: new Set<NodeId>(["repo:o/n"]), children });
    expect(flat(closed).map((r) => r.id)).toEqual(["repo:o/n", "folder:o/n:f1", "folder:o/n:f2"]);
  });

  it("묶음을 펼치면 section과 aa 줄이 받은 순서로 나온다", () => {
    const d = data({
      expanded: new Set<NodeId>(["repo:o/n", "bundle:o/n:b1"]),
      children: new Map([["repo:o/n", { folders: [], bundles: [bundle("b1")] }]]),
      items: new Map([["bundle:o/n:b1", [item("s0", 0, "section", "구역"), item("a1", 1), item("a2", 2)]]]),
    });
    expect(ids(d)).toEqual(["repo", "bundle", "section", "aa", "aa"]);
    const rows = flat(d);
    expect(rows[2].depth).toBe(2);
    expect(rows[3].id).toBe("aa:o/n:b1:a1");
  });

  it("펼친 묶음의 항목을 아직 못 읽었으면 loading, 항목이 없으면 empty", () => {
    const children = new Map<NodeId, Children>([["repo:o/n", { folders: [], bundles: [bundle("b1")] }]]);
    const expanded = new Set<NodeId>(["repo:o/n", "bundle:o/n:b1"]);
    expect(ids(data({ expanded, children }))).toEqual(["repo", "bundle", "note:loading"]);
    expect(ids(data({ expanded, children, items: new Map([["bundle:o/n:b1", []]]) }))).toEqual(["repo", "bundle", "note:empty"]);
  });

  it("repo.empty 저장소는 no_content이고 children을 요구하지 않는다", () => {
    const d = data({ repos: [repo("o/n", { empty: true })], expanded: new Set<NodeId>(["repo:o/n"]) });
    expect(ids(d)).toEqual(["repo", "note:no_content"]);
  });

  it("자식이 없는 폴더는 empty, 실패했으면 error와 그 오류", () => {
    const children = new Map<NodeId, Children>([
      ["repo:o/n", { folders: [folder("f1"), folder("f2")], bundles: [] }],
      ["folder:o/n:f1", { folders: [], bundles: [] }],
    ]);
    const err = { code: "network" } as const;
    const d = data({
      expanded: new Set<NodeId>(["repo:o/n", "folder:o/n:f1", "folder:o/n:f2"]),
      children,
      failed: new Map([["folder:o/n:f2", err]]),
    });
    const rows = flat(d);
    expect(rows.map((r) => (r.type === "note" ? r.note : r.type))).toEqual(["repo", "folder", "empty", "folder", "error"]);
    const last = rows[4];
    expect(last.type === "note" && last.error).toEqual(err);
  });

  it("flatten emits an id once even when two parents list it", () => {
    // 옮기는 사이 두 부모의 목록이 함께 x를 가질 수 있다: 먼저 나온 자리만 남긴다(펼친 묶음의 AA 줄도)
    const children = new Map<NodeId, Children>([
      ["repo:o/n", { folders: [folder("a"), folder("b")], bundles: [] }],
      ["folder:o/n:a", { folders: [folder("x", "a")], bundles: [bundle("y", "a")] }],
      ["folder:o/n:b", { folders: [folder("x", "b")], bundles: [bundle("y", "b")] }],
      ["folder:o/n:x", { folders: [], bundles: [] }],
    ]);
    const d = data({
      expanded: new Set<NodeId>(["repo:o/n", "folder:o/n:a", "folder:o/n:b", "folder:o/n:x", "bundle:o/n:y"]),
      children,
      items: new Map([["bundle:o/n:y", [item("i1", 0)]]]),
    });
    const rows = flat(d);
    const all = rows.map((r) => r.id);
    expect(new Set(all).size).toBe(all.length);
    expect(all).toEqual([
      "repo:o/n", "folder:o/n:a", "folder:o/n:x", "note:folder:o/n:x", "bundle:o/n:y", "aa:o/n:y:i1", "folder:o/n:b",
    ]);
  });

  it("저장소 자체가 읽기에 실패해도 error 한 줄", () => {
    const d = data({ expanded: new Set<NodeId>(["repo:o/n"]), failed: new Map([["repo:o/n", { code: "network" }]]) });
    expect(ids(d)).toEqual(["repo", "note:error"]);
  });
});

describe("ancestorsOf", () => {
  it("저장소와 폴더 사슬을 펼칠 노드로 돌려준다", () => {
    expect(ancestorsOf("o/n", [folder("f1"), folder("f2")])).toEqual(["repo:o/n", "folder:o/n:f1", "folder:o/n:f2"]);
  });
});

describe("flatten의 path", () => {
  it("폴더 줄은 최상위부터 자기까지, 묶음 줄은 든 폴더까지의 폴더 ID를 가진다", () => {
    const children = new Map<NodeId, Children>([
      ["repo:o/n", { folders: [folder("a")], bundles: [bundle("top")] }],
      ["folder:o/n:a", { folders: [folder("b", "a")], bundles: [bundle("ba", "a")] }],
      ["folder:o/n:b", { folders: [], bundles: [bundle("bb", "b")] }],
    ]);
    const rows = flat(data({ expanded: new Set<NodeId>(["repo:o/n", "folder:o/n:a", "folder:o/n:b"]), children }));
    const path = (id: string) => {
      const r = rows.find((x) => x.id === id);
      return r && (r.type === "folder" || r.type === "bundle") ? r.path : undefined;
    };
    expect(path("folder:o/n:a")).toEqual(["a"]);
    expect(path("folder:o/n:b")).toEqual(["a", "b"]);
    expect(path("bundle:o/n:bb")).toEqual(["a", "b"]);
    expect(path("bundle:o/n:ba")).toEqual(["a"]);
    expect(path("bundle:o/n:top")).toEqual([]);
  });
});

describe("aaLabel", () => {
  it("제목, 없으면 첫 비지 않은 줄, 그것도 없으면 untitled", async () => {
    const { aaLabel, firstLine } = await import("./treeModel");
    expect(aaLabel(" 제목 ", "본문", "무제")).toBe("제목");
    expect(aaLabel(null, "\n  \n 둘째 줄 \n셋째", "무제")).toBe("둘째 줄");
    expect(aaLabel("  ", " \n ", "무제")).toBe("무제");
    expect(firstLine("")).toBe("");
  });
});
