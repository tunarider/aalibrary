import { describe, expect, it } from "vitest";
import type { BundleView } from "../api";
import type { Selection } from "../state/ui";
import type { Tab } from "../state/tabs";
import { describeSelection } from "./describeSelection";

const view: BundleView = {
  info: { id: "b1", title: "묶음", parentId: null, tags: [], source: null, aaCount: 2 },
  folders: [],
  entries: [
    { kind: "section", id: "s1", title: "구획" },
    { kind: "aa", id: "a1", title: null, tags: [], body: "x" },
    { kind: "aa", id: "a2", title: "둘", tags: [], body: "y" },
  ],
};
const bundles = { "r:b1": view };
const tab = (kind: "bundle" | "point" | "review", id: string): Tab => ({
  id: `${kind}:r:${id}`, target: { kind, repoKey: "r", id }, pinned: true, title: null, scrollTop: 0,
});
const sel = (kind: Selection["kind"], id: string, bundleId?: string): Selection => ({ repoKey: "r", kind, id, bundleId });

describe("describeSelection", () => {
  it("캐시에 있는 묶음의 AA를 골랐으면 AA이고, 번호는 AA끼리 센 1부터의 순서다", () => {
    const d = describeSelection({ selection: sel("aa", "a2", "b1"), activeTab: tab("bundle", "b1"), bundles });
    expect(d).toMatchObject({ kind: "aa", repoKey: "r", bundleId: "b1", no: 2 });
    expect(d.kind === "aa" && d.entry.id).toBe("a2");
  });
  it("AA의 묶음이 캐시에 없으면 활성 묶음 탭의 묶음 속성으로 떨어진다(내용은 아직 없음)", () => {
    const d = describeSelection({ selection: sel("aa", "a2", "b9"), activeTab: tab("bundle", "b9"), bundles });
    expect(d).toEqual({ kind: "bundle", repoKey: "r", bundleId: "b9", view: null });
  });
  it("AA가 캐시된 묶음에 없으면 묶음 속성", () => {
    const d = describeSelection({ selection: sel("aa", "zz", "b1"), activeTab: tab("bundle", "b1"), bundles });
    expect(d).toMatchObject({ kind: "bundle", bundleId: "b1", view });
  });
  it("묶음 탭이 활성이고 AA를 고르지 않았으면 묶음", () => {
    expect(describeSelection({ selection: null, activeTab: tab("bundle", "b1"), bundles })).toMatchObject({ kind: "bundle", view });
    expect(describeSelection({ selection: sel("bundle", "b9"), activeTab: tab("bundle", "b1"), bundles })).toMatchObject({ kind: "bundle", bundleId: "b1" });
  });
  it("a selected folder is described even while a bundle tab is active", () => {
    expect(describeSelection({ selection: sel("folder", "f"), activeTab: tab("bundle", "b1"), bundles })).toEqual({ kind: "folder", repoKey: "r", id: "f" });
    expect(describeSelection({ selection: sel("repo", "r"), activeTab: tab("bundle", "b1"), bundles })).toEqual({ kind: "repo", repoKey: "r" });
  });
  it("폴더와 저장소는 고른 것. 고른 것이 없으면 저장 지점이나 검토 탭은 그 저장소", () => {
    expect(describeSelection({ selection: sel("folder", "f"), activeTab: null, bundles })).toEqual({ kind: "folder", repoKey: "r", id: "f" });
    expect(describeSelection({ selection: sel("repo", "r"), activeTab: null, bundles })).toEqual({ kind: "repo", repoKey: "r" });
    expect(describeSelection({ selection: null, activeTab: tab("point", "p"), bundles })).toEqual({ kind: "repo", repoKey: "r" });
    expect(describeSelection({ selection: null, activeTab: tab("review", "1"), bundles })).toEqual({ kind: "repo", repoKey: "r" });
  });
  it("트리에서 묶음만 골랐으면 캐시에서 찾는다", () => {
    expect(describeSelection({ selection: sel("bundle", "b1"), activeTab: null, bundles })).toMatchObject({ kind: "bundle", view });
  });
  it("아무것도 없으면 none", () => {
    expect(describeSelection({ selection: null, activeTab: null, bundles })).toEqual({ kind: "none" });
    expect(describeSelection({ selection: sel("aa", "a1", "b1"), activeTab: null, bundles: {} })).toEqual({ kind: "none" });
  });
});
