import type { RepoInfo } from "../api";
import { belongsToRepo } from "../nav/treeModel";
import { useTreeData } from "../nav/useTreeData";
import { useClipboard } from "../state/clipboard";
import { useEdits } from "../state/edits";
import { useHistory } from "../state/history";
import { useLibrary } from "../state/library";
import { useTabs } from "../state/tabs";
import { useUi } from "../state/ui";

/**
 * 저장소의 키가 바뀌었다(처음 게시). 옛 키를 들고 있는 곳을 모두 새 키로 돌린다. 옛 키는 백엔드에 이제 없다.
 * 키를 들고 있는 곳은 여기서만 안다: 탭(저장 지점 탭과 이전 모습 탭은 닫는다), 고른 것과 고치는 중인 줄,
 * 펼친 트리 줄, 편집 상태(pending), 이력, 담아 둔 것, 저장소 목록.
 * 기억해 둔 탭은 탭에서 만들므로(persist의 toSaved) 탭을 돌리면 새 키로 저장된다.
 *
 * 순서가 중요하다. App이 듣는 쪽이 있다:
 * - 탭이 바뀌면 selectRepoOfClosedBundles가 닫힌 묶음 탭의 선택을 저장소 줄로 옮기고, evictClosedBundles가 읽은 묶음을 버린다.
 *   그래서 고른 것(ui)을 탭보다 먼저 새 키로 돌린다
 * - 목록에서 옛 키가 사라지면 closeTabsOfRemovedRepos, clearClipOfRemovedRepos, 트리 맞추기가 일하므로
 *   탭, 트리, 담아 둔 것을 그 전에 새 키로 돌려 놓는다
 * 목록 읽기와 다시 읽기는 기다리지 않는다
 */
export function rekey(from: string, to: RepoInfo): void {
  const key = to.key;
  if (from !== key) {
    useUi.getState().rekey(from, key);
    useTabs.getState().rekey(from, key);
    useTreeData.getState().rekey(from, key);
    useEdits.getState().rekey(from, key);
    useHistory.getState().invalidate(from);
    useClipboard.setState((s) =>
      s.clip && s.clip.carry.repoKey === from ? { clip: { ...s.clip, carry: { ...s.clip.carry, repoKey: key } } } : s,
    );
  }
  void useLibrary.getState().rekey(from, to).then(() => {
    // 펼친 줄은 새 키로 이미 옮겼다. 읽어 둔 것이 없으니 다시 읽게 한다
    const open = [...useTreeData.getState().expanded].filter((id) => belongsToRepo(id, key));
    useTreeData.getState().expand(open);
    void useEdits.getState().load();
  });
}
