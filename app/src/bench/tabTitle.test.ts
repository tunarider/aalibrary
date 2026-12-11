import { describe, expect, it } from "vitest";
import type { Children, RepoInfo } from "../api";
import type { Tab } from "../state/tabs";
import { folderNodeId, repoNodeId } from "../nav/treeModel";
import { nameInTree, tabTitle } from "./tabTitle";

const kids: Children = {
  folders: [{ id: "f1", name: "남의 폴더", parentId: null }],
  bundles: [{ id: "b1", title: "남의 묶음", parentId: null, tags: [], source: null, aaCount: 0 }],
};
const tab: Tab = { id: "bundle:o/n:b1", target: { kind: "bundle", repoKey: "o/n", id: "b1" }, pinned: false, title: null, scrollTop: 0 };

describe("tabTitle", () => {
  it("저장소 키는 정확히 같아야 읽어 둔 묶음을 쓴다", () => {
    const other = new Map([[folderNodeId("o/nx", "f1"), kids]]);
    expect(tabTitle(tab, { repos: [], bundles: {}, children: other }).title).toBe("…");
    const same = new Map([[folderNodeId("o/n", "f1"), kids], [repoNodeId("o/n"), kids]]);
    expect(tabTitle(tab, { repos: [], bundles: {}, children: same }).title).toBe("남의 묶음");
  });
});

const repo = (key: string, title: string) => ({ key, title }) as RepoInfo;
const bt = (id: string, title: string | null = null): Tab => ({ ...tab, id: `bundle:o/n:${id}`, target: { kind: "bundle", repoKey: "o/n", id }, title });
const view = (title: string, folders: string[]) => ({ info: { title }, folders: folders.map((name) => ({ name })) });

describe("tabTitle의 모습", () => {
  const review = (id: string, title: string | null): Tab => ({ ...tab, id: `review:o/n:${id}`, target: { kind: "review", repoKey: "o/n", id }, title });
  const src = { repos: [repo("o/n", "저장소")], bundles: {}, children: new Map() };

  it("검토 탭의 이름은 '#6 sug003', 제목을 모르면 '#6'", () => {
    expect(tabTitle(review("6", "sug003"), src).title).toBe("#6 sug003");
    expect(tabTitle(review("6", null), src).title).toBe("#6");
    const loaded = { ...src, incoming: () => ({ title: "받은 제목", author: "alice" }) };
    expect(tabTitle(review("6", null), loaded).title).toBe("#6 받은 제목");
  });

  it("같은 이름의 묶음 탭이 둘일 때만 위 폴더가 덧붙고, 맨 위면 저장소 이름이다", () => {
    const s = { ...src, bundles: { "o/n:a": view("manual", ["export_test"]), "o/n:b": view("manual", []), "o/n:c": view("다른", ["x"]) } };
    const a = bt("a"), b = bt("b"), c = bt("c");
    expect(tabTitle(a, s, [a, c]).hint).toBeNull();
    expect(tabTitle(a, s, [a, b, c]).hint).toBe("export_test");
    expect(tabTitle(b, s, [a, b, c]).hint).toBe("저장소");
    expect(tabTitle(c, s, [a, b, c]).hint).toBeNull();
  });

  it("같은 이름이어도 위 폴더를 아직 모르는 묶음 탭에는 덧붙이지 않는다(저장소 이름으로 짐작하지 않는다)", () => {
    const named = (id: string): Tab => ({ ...bt(id), title: "manual" });
    const a = named("a"), b = named("b");
    const s = { ...src, bundles: { "o/n:a": view("manual", ["export_test"]) } };
    expect(tabTitle(a, s, [a, b]).hint).toBe("export_test");
    expect(tabTitle(b, s, [a, b]).hint).toBeNull();
    // 읽었지만 사슬이 없는 것도 모르는 것이다
    const partial = { ...src, bundles: { "o/n:b": { info: { title: "manual" } } } };
    expect(tabTitle(b, partial, [a, b]).hint).toBeNull();
  });

  it("툴팁은 묶음이면 저장소 › 폴더 › 묶음, 사슬을 모르면 저장소 › 묶음, 검토면 저장소 · 보낸 사람 · #n", () => {
    const s = { ...src, bundles: { "o/n:a": view("manual", ["위", "아래"]), "o/n:b": { info: { title: "x" } } } };
    expect(tabTitle(bt("a"), s).tooltip).toBe("저장소 › 위 › 아래 › manual");
    expect(tabTitle(bt("b"), s).tooltip).toBe("저장소 › x");
    const loaded = { ...src, incoming: () => ({ title: "t", author: "alice" }) };
    const r: Tab = { ...tab, id: "review:o/n:6", target: { kind: "review", repoKey: "o/n", id: "6" }, title: null };
    expect(tabTitle(r, loaded).tooltip).toBe("저장소 · alice · #6");
    const p: Tab = { ...tab, id: "point:o/n:p", target: { kind: "point", repoKey: "o/n", id: "p" }, title: "저장 지점 이름" };
    expect(tabTitle(p, src).tooltip).toBe("저장소 › 저장 지점 이름");
  });
});

describe("nameInTree", () => {
  it("트리가 읽어 둔 폴더의 이름을 그 저장소에서만 찾는다", () => {
    const other = new Map([[repoNodeId("o/nx"), kids]]);
    expect(nameInTree(other, "o/n", "folder", "f1")).toBeNull();
    const same = new Map([[repoNodeId("o/n"), kids]]);
    expect(nameInTree(same, "o/n", "folder", "f1")).toBe("남의 폴더");
    expect(nameInTree(same, "o/n", "folder", "b1")).toBeNull();
  });
});
