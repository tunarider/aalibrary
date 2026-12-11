import { create } from "zustand";
import { api, isAppError } from "../api";
import type { AppError, SearchHit } from "../api";
import { onDrawerChange } from "../state/drawer";
import { useLibrary, type LibraryState } from "../state/library";

export const SEARCH_LIMIT = 50;
const DEBOUNCE_MS = 200;

/** 찾은 결과가 낡았는지 가르는 값: 저장소 목록과 각 저장소의 version */
export function stampOf(s: Pick<LibraryState, "repos" | "version">): string {
  return s.repos.map((r) => `${r.key}@${s.version[r.key] ?? 0}`).join(",");
}

export type SearchStatus = "idle" | "loading" | "done" | "error";

export interface SearchState {
  query: string;
  hits: SearchHit[];
  status: SearchStatus;
  error: AppError | null;
  /** 마지막으로 찾을 때의 저장소 목록과 version. 달라졌으면 다시 찾아야 한다 */
  ranWith: string | null;
  /** 입력을 바꾼다. 멈추고 200ms 뒤에 찾는다. 공백뿐이면 비운다 */
  setQuery(q: string): void;
  /** 지금 바로 찾는다. 입력이 비어 있으면 비운다 */
  run(): void;
  /** 그 저장소의 브랜치가 바뀌었다: 그 저장소의 결과를 빼고, 찾을 말이 있으면 다시 찾는다(늦게 온 이전 결과는 버린다) */
  repoChanged(repoKey: string): void;
  /** 서랍이 바뀌었다: 입력과 결과를 비우고, 기다리던 찾기와 늦게 온 결과는 버린다 */
  reset(): void;
}

/** 시험마다 새 저장소를 만들 수 있도록 공장으로 둔다. 입력과 결과는 화면 밖에 두어 모드를 바꿔도 남는다 */
export function createSearchStore() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** 늦게 온 이전 요청의 결과를 버리기 위한 번호 */
  let seq = 0;

  return create<SearchState>()((set, get) => {
    const clear = (): void => {
      clearTimeout(timer);
      timer = undefined;
      seq++;
      set({ hits: [], status: "idle", error: null });
    };

    const start = (): void => {
      clearTimeout(timer);
      timer = undefined;
      const query = get().query.trim();
      if (query === "") return clear();
      const mine = ++seq;
      // 찾는 동안 이전 결과는 그대로 둔다
      set({ status: "loading", error: null, ranWith: stampOf(useLibrary.getState()) });
      api.search(query, SEARCH_LIMIT).then(
        (hits) => {
          if (mine === seq) set({ hits, status: "done" });
        },
        (e: unknown) => {
          if (mine === seq) set({ hits: [], status: "error", error: isAppError(e) ? e : { code: "internal", detail: String(e) } });
        },
      );
    };

    return {
      query: "",
      hits: [],
      status: "idle",
      error: null,
      ranWith: null,
      setQuery: (query) => {
        set({ query });
        clearTimeout(timer);
        if (query.trim() === "") return clear();
        seq++;
        timer = setTimeout(start, DEBOUNCE_MS);
      },
      run: start,
      repoChanged: (repoKey) => {
        seq++;
        set((s) => ({ hits: s.hits.filter((h) => h.repoKey !== repoKey) }));
        if (get().query.trim() !== "") start();
      },
      reset: () => {
        clear();
        set({ query: "", ranWith: null });
      },
    };
  });
}

export const useSearch = createSearchStore();
onDrawerChange(() => useSearch.getState().reset());
