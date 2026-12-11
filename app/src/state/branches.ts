import { create, type StoreApi, type UseBoundStore } from "zustand";
import { api } from "../api";
import type { BranchInfo, RepoInfo } from "../api";
import { inDrawer, onDrawerChange } from "./drawer";

export interface BranchesState {
  /** 저장소 키별로 읽어 둔 브랜치 목록. 읽지 않았거나 버렸으면 undefined */
  byRepo: Record<string, BranchInfo[] | undefined>;
  /** 그 저장소의 브랜치 목록을 읽는다. 읽지 못하면 던지고 이전 목록은 그대로 둔다. 그 사이 drop이나 다른 읽기가 있었으면 답을 버린다 */
  load(key: string): Promise<void>;
  /** 읽어 둔 목록을 버린다(브랜치를 바꾸거나 만들거나 지운 뒤, 새로고침 뒤). 읽는 중이던 답도 버린다 */
  drop(key: string): void;
}

/** 저장소마다 읽기 순번. 가장 나중에 시작한 읽기만 반영한다 */
const seq = new Map<string, number>();
const bump = (key: string): number => {
  const n = (seq.get(key) ?? 0) + 1;
  seq.set(key, n);
  return n;
};

export const useBranches: UseBoundStore<StoreApi<BranchesState>> = create<BranchesState>()((set) => ({
  byRepo: {},
  load: async (key) => {
    const mine = bump(key);
    const list = await inDrawer(api.branches(key));
    if (list === undefined || seq.get(key) !== mine) return;
    set((s) => ({ byRepo: { ...s.byRepo, [key]: list } }));
  },
  drop: (key) => {
    bump(key);
    set((s) => {
      if (!(key in s.byRepo)) return s;
      const { [key]: _gone, ...byRepo } = s.byRepo;
      return { byRepo };
    });
  },
}));

onDrawerChange(() => {
  for (const key of [...seq.keys()]) bump(key);
  useBranches.setState({ byRepo: {} });
});

/** 읽어 둔 목록에서 그 저장소의 지금 브랜치. 아직 읽지 않았으면 undefined */
export const currentBranch = (repo: RepoInfo): BranchInfo | undefined =>
  useBranches.getState().byRepo[repo.key]?.find((b) => b.name === repo.branch);
