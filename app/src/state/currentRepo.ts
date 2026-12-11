// "지금 다루는 저장소": 트리에서 고른 것의 저장소, 고른 것이 없으면 활성 탭의 저장소
import { useTabs } from "./tabs";
import { useUi } from "./ui";

const tabRepoKey = (s: ReturnType<typeof useTabs.getState>): string | null =>
  s.tabs.find((x) => x.id === s.activeId)?.target.repoKey ?? null;

export function currentRepoKey(): string | null {
  return useUi.getState().selection?.repoKey ?? tabRepoKey(useTabs.getState());
}

/** 화면에서 쓰는 같은 값. 탭이나 고른 것이 바뀌면 다시 그린다 */
export function useCurrentRepoKey(): string | null {
  const tabRepo = useTabs(tabRepoKey);
  const selRepo = useUi((s) => s.selection?.repoKey ?? null);
  return selRepo ?? tabRepo;
}
