import { create } from "zustand";
import { api as defaultApi, isAppError } from "../api";
import type { Api, AppError, PointInfo } from "../api";
import { onDrawerChange } from "./drawer";
import type { useLibrary } from "./library";

/** 저장소 하나의 읽은 이력 */
export interface HistoryPageState {
  /** 최근 것이 먼저다 */
  points: PointInfo[];
  /** 이어 읽을 저장 지점의 ID. 더 없으면 null */
  next: string | null;
  loading: boolean;
  error: AppError | null;
}

export interface HistoryState {
  /** 저장소 키별 */
  pages: Record<string, HistoryPageState>;
  /** 첫 쪽을 읽는다. 이미 읽었거나 읽는 중이면 다시 읽지 않는다(오류가 담겨 있으면 다시 읽는다). 던지지 않는다 */
  load(repoKey: string): Promise<void>;
  /** 다음 쪽을 읽어 뒤에 붙인다. 더 없거나 읽는 중이면 아무것도 하지 않는다. 던지지 않는다 */
  more(repoKey: string): Promise<void>;
  /** 읽은 이력을 버린다. 읽는 중이던 답도 버린다. 다음 load가 다시 읽는다 */
  invalidate(repoKey: string): void;
  /** 서랍이 바뀌었다: 읽은 이력을 모두 버린다. 읽는 중이던 답도 버린다 */
  reset(): void;
}

const asError = (e: unknown): AppError => (isAppError(e) ? e : { code: "internal", detail: String(e) });

/** 시험마다 새 저장소를 만들 수 있도록 공장으로 둔다. api를 주지 않으면 호출할 때마다 api/index.ts의 현재 값을 쓴다 */
export function createHistoryStore(injected?: Api) {
  const a = (): Api => injected ?? defaultApi;
  /** 저장소별 세대. invalidate가 올린다. 시작할 때와 세대가 다른 답은 버린다 */
  const gen = new Map<string, number>();
  /** 저장소별 읽는 중인 첫 쪽. 겹쳐 부른 load가 같은 것을 기다린다 */
  const loading = new Map<string, Promise<void>>();

  return create<HistoryState>()((set, get) => {
    const patch = (repoKey: string, p: Partial<HistoryPageState>): void =>
      set((s) => {
        const page = s.pages[repoKey] ?? { points: [], next: null, loading: false, error: null };
        return { pages: { ...s.pages, [repoKey]: { ...page, ...p } } };
      });

    const readFirst = async (repoKey: string, mine: number): Promise<void> => {
      patch(repoKey, { loading: true, error: null });
      try {
        const page = await a().history(repoKey, null);
        if (gen.get(repoKey) !== mine) return;
        patch(repoKey, { points: page.points, next: page.next, loading: false, error: null });
      } catch (e) {
        if (gen.get(repoKey) !== mine) return;
        patch(repoKey, { loading: false, error: asError(e) });
      }
    };

    return {
      pages: {},
      load: (repoKey) => {
        const running = loading.get(repoKey);
        if (running) return running;
        const page = get().pages[repoKey];
        if (page && !page.error) return Promise.resolve();
        const mine = gen.get(repoKey) ?? 0;
        gen.set(repoKey, mine);
        const p = readFirst(repoKey, mine).finally(() => {
          if (loading.get(repoKey) === p) loading.delete(repoKey);
        });
        loading.set(repoKey, p);
        return p;
      },
      more: async (repoKey) => {
        const page = get().pages[repoKey];
        if (!page || page.loading || page.next === null) return;
        const mine = gen.get(repoKey) ?? 0;
        patch(repoKey, { loading: true, error: null });
        try {
          const next = await a().history(repoKey, page.next);
          if (gen.get(repoKey) !== mine) return;
          patch(repoKey, { points: [...(get().pages[repoKey]?.points ?? []), ...next.points], next: next.next, loading: false });
        } catch (e) {
          if (gen.get(repoKey) !== mine) return;
          patch(repoKey, { loading: false, error: asError(e) });
        }
      },
      invalidate: (repoKey) => {
        gen.set(repoKey, (gen.get(repoKey) ?? 0) + 1);
        loading.delete(repoKey);
        set((s) => {
          if (!(repoKey in s.pages)) return s;
          const { [repoKey]: _gone, ...pages } = s.pages;
          return { pages };
        });
      },
      reset: () => {
        for (const key of new Set([...gen.keys(), ...Object.keys(get().pages)])) gen.set(key, (gen.get(key) ?? 0) + 1);
        loading.clear();
        set({ pages: {} });
      },
    };
  });
}

export const useHistory = createHistoryStore();
onDrawerChange(() => useHistory.getState().reset());

/**
 * 새로고침으로 구독 저장소의 내용이 바뀌면(version) 그 저장소의 이력을 버린다. 받아 온 내용은 새 저장 지점이다.
 * 연동되지 않은 저장소의 version은 편집으로 오르고 편집은 저장 지점을 만들지 않으므로 보지 않는다.
 * 목록에서 빠진 저장소(구독 해제, 지우기)의 이력도 버린다. 해제하는 함수를 돌려준다
 */
export function invalidateOnRefresh(history: typeof useHistory, library: typeof useLibrary): () => void {
  return library.subscribe((s, prev) => {
    const drop = (key: string) => history.getState().invalidate(key);
    if (s.version !== prev.version) {
      for (const key of Object.keys(s.version)) {
        if (s.version[key] === prev.version[key]) continue;
        if (s.repos.find((r) => r.key === key)?.linked === false) continue;
        drop(key);
      }
    }
    if (s.repos !== prev.repos) {
      const now = new Set(s.repos.map((r) => r.key));
      for (const r of prev.repos) if (!now.has(r.key)) drop(r.key);
    }
  });
}
