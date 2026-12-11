import { create } from "zustand";
import { api as defaultApi, isAppError } from "../api";
import type { Api, AppError, BundleView, RefreshOutcome, RepoInfo } from "../api";
import { inDrawer, onDrawerChange } from "./drawer";

export type RefreshState = "idle" | "running";

export interface LibraryState {
  repos: RepoInfo[];
  loaded: boolean;
  /** 서고 목록을 읽지 못했을 때의 오류. 읽으면 null로 돌아온다 */
  loadError: AppError | null;
  /** 마지막 refreshAll이 끝난 시각(ms). 아직 한 번도 없으면 null */
  lastRefreshAllAt: number | null;
  refreshing: Record<string, RefreshState>;
  /** 저장소의 내용이 바뀔 때마다 1 늘어난다. 트리와 탭이 이것을 보고 다시 읽는다 */
  version: Record<string, number>;
  /** 마지막으로 읽은 묶음 내용. 키는 `${repoKey}:${bundleId}`. 속성 패널이 쓴다 */
  bundles: Record<string, BundleView>;
  /** 목록에 없는 저장소의 것은 무시한다(구독을 해제한 뒤 늦게 끝난 읽기) */
  setBundle(repoKey: string, view: BundleView): void;
  /** 그 묶음을 보는 탭이 없어졌을 때 캐시에서 뺀다 */
  evictBundle(repoKey: string, bundleId: string): void;
  /** 실패해도 던지지 않고 loadError에 담는다(loaded는 false) */
  load(): Promise<void>;
  subscribe(address: string): Promise<RepoInfo>;
  unsubscribe(key: string): Promise<void>;
  /** 저장소의 내용이 바뀌었다고 알린다: version을 올리고 목록을 다시 읽는다. 목록을 못 읽으면 던진다(version은 올라간다) */
  changed(key: string): Promise<void>;
  /** 목록과 캐시에서 저장소를 뺀다(api 호출은 하지 않는다). 로컬 저장소를 지운 뒤 쓴다 */
  forget(key: string): void;
  /** 실패해도 던지지 않는다. repos를 다시 읽어 lastError를 반영한다. 연동되지 않은 저장소는 건너뛴다 */
  refresh(key: string, manual?: boolean): Promise<void>;
  /** 한 번에 둘씩. skip이 참인 저장소는 건너뛴다(자동 새로고침이 고치는 중인 저장소를 비킨다) */
  refreshAll(opts?: { skip?(key: string): boolean; manual?: boolean }): Promise<void>;
  /** 새로고침이 끝날 때마다 부른다(받아 오지 못했으면 부르지 않는다). 해제하는 함수를 돌려준다 */
  onRefreshed(listener: RefreshListener): () => void;
  /** 저장소의 키가 바뀌었다(처음 게시): 목록의 그 줄을 `to`로 바꾸고 옛 키의 것을 치운 뒤 목록을 다시 읽는다. 읽지 못해도 던지지 않는다 */
  rekey(from: string, to: RepoInfo): Promise<void>;
  /** 목록에서 key를 before의 앞으로(null이면 맨 끝으로) 옮긴다. 화면의 순서를 먼저 바꾸고 백엔드에 적은 뒤 목록을 다시 읽는다. 실패하면 다시 읽고 던진다 */
  moveRepo(key: string, before: string | null): Promise<void>;
  /** 서랍이 바뀌었다: 목록과 캐시를 비우고, 아직 끝나지 않은 읽기와 새로고침의 결과는 버린다 */
  reset(): void;
}

export type RefreshListener = (key: string, outcome: RefreshOutcome) => void;

const POOL = 2;

/** api를 주지 않으면 호출할 때마다 api/index.ts의 현재 값을 쓴다 */
export function createLibraryStore(injected?: Api) {
  const a = (): Api => injected ?? defaultApi;
  const inFlight = new Map<string, Promise<void>>();
  /** 목록 읽기의 순번. 가장 나중에 시작한 읽기만 반영한다 */
  let readSeq = 0;
  /** 내용이 바뀌었지만 아직 반영하지 않은 저장소. 다음에 반영하는 목록과 함께 version을 올린다 */
  const pendingBumps = new Set<string>();
  const listeners = new Set<RefreshListener>();
  /** reset마다 1 는다. 새로고침이 시작한 서랍에서 끝났는지 본다 */
  let epoch = 0;

  return create<LibraryState>()((set, get) => {
    const bumped = (version: Record<string, number>, keys: string[]): Record<string, number> => {
      const next = { ...version };
      for (const k of keys) next[k] = (next[k] ?? 0) + 1;
      return next;
    };
    const takeBumps = (): string[] => {
      const keys = [...pendingBumps];
      pendingBumps.clear();
      return keys;
    };

    /**
     * 목록을 다시 읽는다. 늦게 끝난 앞의 읽기가 새 목록을 덮지 않게, 가장 나중에 시작한 것만 반영한다.
     * 쌓인 version 증가는 목록과 한 번에 반영한다: 트리가 바뀐 version을 볼 때 목록(empty 등)도 이미 새것이어야 한다
     */
    const reread = async (): Promise<void> => {
      const mine = ++readSeq;
      let repos: RepoInfo[];
      try {
        repos = await a().repos();
      } catch (e) {
        // 목록을 못 읽었으면 쌓인 version 증가만이라도 반영해 화면이 다시 읽게 한다
        if (mine === readSeq) {
          const keys = takeBumps();
          if (keys.length > 0) set((s) => ({ version: bumped(s.version, keys) }));
        }
        throw e;
      }
      if (mine !== readSeq) return;
      const keys = takeBumps();
      set((s) => (keys.length > 0 ? { repos, version: bumped(s.version, keys) } : { repos }));
    };

    const run = async (key: string, manual = false): Promise<void> => {
      set((s) => ({ refreshing: { ...s.refreshing, [key]: "running" } }));
      let outcome: RefreshOutcome | null = null;
      const drawer = epoch;
      try {
        outcome = (await inDrawer(a().refresh(key, manual))) ?? null;
        if (outcome?.changed) pendingBumps.add(key);
      } catch {
        // 실패는 lastError로 드러난다
      }
      // 그 사이 서랍이 바뀌었으면 옛 서랍의 결과다: 목록도 새로고침 표시도 건드리지 않는다(reset이 이미 비웠다)
      if (drawer !== epoch) return;
      try {
        await reread();
      } catch {
        // 목록을 못 읽어도 이전 값을 그대로 둔다
      }
      // 목록을 읽는 사이에 서랍이 바뀌었어도 새 서랍에 표시도 알림도 남기지 않는다
      if (drawer !== epoch) return;
      set((s) => ({ refreshing: { ...s.refreshing, [key]: "idle" } }));
      // 화면이 새 내용을 읽게 한 뒤에 알린다. 그 사이에 저장소가 사라졌으면 알리지 않는다
      if (outcome && get().repos.some((r) => r.key === key)) for (const l of [...listeners]) l(key, outcome);
    };

    /** 해제한 저장소를 목록과 캐시에서 뺀다. 해제 전에 시작한 목록 읽기는 그 저장소를 담고 있을 수 있으므로 버린다.
     *  그 읽기와 함께 반영하려던 다른 저장소의 version 증가는 여기서 반영한다 */
    const forgetRepo = (key: string): void => {
      readSeq++;
      pendingBumps.delete(key);
      const keys = takeBumps();
      set((s) => {
        const { [key]: _r, ...refreshing } = s.refreshing;
        const { [key]: _v, ...version } = bumped(s.version, keys);
        const bundles = Object.fromEntries(
          Object.entries(s.bundles).filter(([k]) => !k.startsWith(`${key}:`)),
        );
        return { repos: s.repos.filter((r) => r.key !== key), refreshing, version, bundles };
      });
    };

    return {
      repos: [],
      loaded: false,
      loadError: null,
      lastRefreshAllAt: null,
      refreshing: {},
      version: {},
      bundles: {},
      setBundle: (repoKey, view) =>
        set((s) =>
          s.repos.some((r) => r.key === repoKey)
            ? { bundles: { ...s.bundles, [`${repoKey}:${view.info.id}`]: view } }
            : s,
        ),
      evictBundle: (repoKey, bundleId) =>
        set((s) => {
          const key = `${repoKey}:${bundleId}`;
          if (!(key in s.bundles)) return s;
          const { [key]: _gone, ...bundles } = s.bundles;
          return { bundles };
        }),
      load: async () => {
        try {
          await reread();
          set({ loaded: true, loadError: null });
        } catch (e) {
          set({ loaded: false, loadError: isAppError(e) ? e : { code: "internal", detail: String(e) } });
        }
      },
      subscribe: async (address) => {
        const info = await a().subscribe(address);
        await reread();
        return info;
      },
      changed: async (key) => {
        pendingBumps.add(key);
        await reread();
      },
      forget: (key) => forgetRepo(key),
      unsubscribe: async (key) => {
        await a().unsubscribe(key);
        forgetRepo(key);
      },
      refresh: (key, manual) => {
        // 연동되지 않은 저장소는 받아 올 곳이 없다
        if (get().repos.find((r) => r.key === key)?.linked === false) return Promise.resolve();
        const running = inFlight.get(key);
        if (running) return running;
        const p: Promise<void> = run(key, manual).finally(() => {
          if (inFlight.get(key) === p) inFlight.delete(key);
        });
        inFlight.set(key, p);
        return p;
      },
      onRefreshed: (listener) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
      rekey: async (from, to) => {
        readSeq++; // 옛 키가 든 목록 읽기는 버린다
        pendingBumps.delete(from);
        pendingBumps.add(to.key);
        set((s) => {
          const { [from]: _r, ...refreshing } = s.refreshing;
          const { [from]: _v, ...version } = s.version;
          const bundles = Object.fromEntries(Object.entries(s.bundles).filter(([k]) => !k.startsWith(`${from}:`)));
          return { repos: s.repos.map((r) => (r.key === from ? to : r)), refreshing, version, bundles };
        });
        try {
          await reread();
        } catch {
          // 읽지 못하면 바꿔 둔 줄을 그대로 둔다
        }
      },
      moveRepo: async (key, before) => {
        set((s) => {
          const moving = s.repos.find((r) => r.key === key);
          if (!moving) return s;
          const rest = s.repos.filter((r) => r.key !== key);
          const at = before === null ? rest.length : rest.findIndex((r) => r.key === before);
          if (at < 0) return s;
          return { repos: [...rest.slice(0, at), moving, ...rest.slice(at)] };
        });
        try {
          await a().moveRepo(key, before);
        } finally {
          await reread().catch(() => undefined);
        }
      },
      reset: () => {
        epoch++;
        readSeq++;
        pendingBumps.clear();
        inFlight.clear();
        set({ repos: [], loaded: false, loadError: null, lastRefreshAllAt: null, refreshing: {}, version: {}, bundles: {} });
      },
      refreshAll: async (opts) => {
        const skip = opts?.skip;
        const keys = get().repos.filter((r) => r.linked && !skip?.(r.key)).map((r) => r.key);
        const worker = async (): Promise<void> => {
          for (let key = keys.shift(); key !== undefined; key = keys.shift()) {
            if (!skip?.(key)) await get().refresh(key, opts?.manual);
          }
        };
        await Promise.all(Array.from({ length: Math.min(POOL, keys.length) }, worker));
        set({ lastRefreshAllAt: Date.now() });
      },
    };
  });
}

export const useLibrary = createLibraryStore();
onDrawerChange(() => useLibrary.getState().reset());
