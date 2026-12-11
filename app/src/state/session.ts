// 서랍 이름은 다른 스토어보다 먼저 내보낸다: 스토어들이 이 모듈을 읽는 도중에 불러도 이름이 이미 있다
export { inDrawer, onDrawerChange } from "./drawer";
import { create } from "zustand";
import { api } from "../api";
import type { Account, SessionView } from "../api";
import { currentDrawer, drawerChanged, provideAccount } from "./drawer";
import { useLibrary } from "./library";
import { restoreView } from "./persist";
import { useSent } from "./sent";
import { useTalk } from "./talk";

export interface SessionState {
  /** 아직 읽지 않았으면 null */
  session: SessionView | null;
  /** 지금 세션을 읽어 apply한다. 실패해도 던지지 않는다: 처음이면 로그인 안 함으로 본다 */
  load(): Promise<void>;
  /**
   * 새 세션을 넣는다. epoch가 달라졌으면 서랍에 딸린 상태를 모두 비우고(onDrawerChange) 새 서랍의
   * 저장소 목록과 고정 탭을 다시 읽는다. 다시 읽기가 끝나면 풀린다(epoch가 같으면 바로)
   */
  apply(next: SessionView): Promise<void>;
}

/**
 * 세션을 읽지 못했을 때 쓰는 값. epoch가 음수라 다음에 읽은 세션과 늘 달라서, 그때 서랍을 비우고 다시 읽는다:
 * 그 사이 보이던 것이 어느 서랍의 것이었는지 모르므로 다른 서랍에 섞이지 않게 한다
 */
const UNKNOWN: SessionView = { account: null, profile: "anon", login: null, expired: false, anonRepos: 0, epoch: -1 };

/** 서랍이 바뀐 뒤: 새 서랍의 저장소 목록, 고정 탭, 보낸 제안을 읽고 제안의 결과를 알아본다. 그 사이 또 바뀌면 그만둔다 */
async function reloadDrawer(): Promise<void> {
  const mine = currentDrawer();
  await useLibrary.getState().load();
  if (mine !== currentDrawer()) return;
  let view: unknown = null;
  try {
    view = await api.getView();
  } catch {
    // 읽지 못하면 탭 없이 시작한다. 저장은 다시 읽을 수 있을 때까지 쓰지 않는다(restoreView)
  }
  if (mine !== currentDrawer()) return;
  restoreView(view, useLibrary.getState().repos.map((r) => r.key));
  await useSent.getState().load();
  if (mine !== currentDrawer()) return;
  // 새 서랍에서 보낸 제안의 결과를 한 번 알아본다(로그인하지 않았으면 check가 건너뛴다)
  void useSent.getState().check();
  void useTalk.getState().load();
}

export const useSession = create<SessionState>()((set, get) => ({
  session: null,
  load: async () => {
    let next: SessionView;
    try {
      next = await api.account();
    } catch {
      if (!get().session) set({ session: UNKNOWN });
      return;
    }
    await get().apply(next);
  },
  apply: async (next) => {
    const prev = get().session;
    set({ session: next });
    if (!prev || prev.epoch === next.epoch) return;
    drawerChanged();
    await reloadDrawer();
  },
}));

/** 로그인한 계정. 로그인하지 않았거나 만료됐으면 null */
export const account = (): Account | null => useSession.getState().session?.account ?? null;
provideAccount(account);
