// 탭을 바꾸면 트리의 선택이 그 탭의 것으로 옮겨 간다
import { api } from "../api";
import { inDrawer } from "./drawer";
import type { useTreeData } from "../nav/useTreeData";
import type { useLibrary } from "./library";
import type { useTabs } from "./tabs";
import type { Selection, useUi } from "./ui";

/** 고른 것이 이미 그 묶음이거나 그 안의 AA인가(트리에서 눌러 연 탭) */
const isInBundle = (sel: Selection | null, repoKey: string, id: string): boolean =>
  !!sel && sel.repoKey === repoKey && ((sel.kind === "bundle" && sel.id === id) || (sel.kind === "aa" && sel.bundleId === id));

/**
 * 활성 탭이 바뀌면(누르기, 단축키, 닫아서 옆 탭이 올라옴, 다시 켜서 되살림) 트리의 선택을 옮긴다.
 * 묶음 탭은 그 묶음을 고르고 위 폴더를 펼친다. 저장 지점, 이전 모습, 검토 탭은 그 저장소 줄을 고른다.
 * 고른 것이 이미 그 묶음(또는 그 안의 AA)이면 아무것도 하지 않는다. 해제하는 함수를 돌려준다
 */
export function selectionFollowsActiveTab(
  tabs: typeof useTabs,
  ui: typeof useUi,
  tree: typeof useTreeData,
  library: typeof useLibrary,
): () => void {
  return tabs.subscribe((s, prev) => {
    if (s.activeId === prev.activeId || s.activeId === null) return;
    const active = s.tabs.find((t) => t.id === s.activeId);
    if (!active) return;
    const { kind, repoKey, id } = active.target;
    if (kind !== "bundle") {
      ui.getState().select({ repoKey, kind: "repo", id: repoKey });
      return;
    }
    if (isInBundle(ui.getState().selection, repoKey, id)) return;
    ui.getState().select({ repoKey, kind: "bundle", id });
    const tabId = s.activeId;
    const cached = library.getState().bundles[`${repoKey}:${id}`];
    // 읽는 사이 서랍이 바뀌었으면 옛 서랍의 폴더를 펼치지 않는다
    void (cached ? Promise.resolve(cached) : inDrawer(api.bundle(repoKey, id))).then(
      (view) => {
        // 읽는 사이 다른 탭으로 옮겨 갔으면 펼치지 않는다
        if (view && tabs.getState().activeId === tabId) tree.getState().reveal(repoKey, view.folders);
      },
      () => undefined,
    );
  });
}
