import { api } from "../api";
import { useTreeData } from "../nav/useTreeData";
import { useTabs } from "../state/tabs";
import { useUi } from "../state/ui";

/** 되살린 묶음을 트리에 드러내고 탭으로 열어 고른다. AA면 그 AA를 고른다 */
export async function showRevived(repoKey: string, bundleId: string, aaId: string | null): Promise<void> {
  try {
    const view = await api.bundle(repoKey, bundleId);
    useTreeData.getState().reveal(repoKey, view.folders);
  } catch {
    // 드러내지 못해도 되살리기는 끝났다
  }
  useTabs.getState().pin({ kind: "bundle", repoKey, id: bundleId });
  useUi.getState().select(aaId ? { repoKey, kind: "aa", id: aaId, bundleId } : { repoKey, kind: "bundle", id: bundleId });
}
