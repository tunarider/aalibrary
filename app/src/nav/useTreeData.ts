import { create } from "zustand";
import { api, isAppError } from "../api";
import type { AppError, Children, FolderInfo, ItemInfo, RepoInfo } from "../api";
import { onDrawerChange } from "../state/drawer";
import { useLibrary } from "../state/library";
import {
  ancestorsOf, belongsToRepo, bundleNodeId, folderNodeId, parseNodeId, rekeyNodeId, repoNodeId, type NodeId,
} from "./treeModel";

export interface TreeDataState {
  expanded: Set<NodeId>;
  children: Map<NodeId, Children>;
  items: Map<NodeId, ItemInfo[]>;
  failed: Map<NodeId, AppError>;
  /** 펼치거나 접는다. 처음 펼칠 때(또는 지난번 읽기가 실패했을 때) 읽어 온다 */
  toggle(id: NodeId): void;
  /** 이미 펼쳐진 것은 그대로 두고 나머지를 펼친다 */
  expand(ids: NodeId[]): void;
  /** 저장소, 폴더 사슬, 묶음을 펼쳐 그 자리를 드러낸다 */
  reveal(repoKey: string, folders: FolderInfo[], bundleId?: string): void;
  /** 저장소의 키가 바뀌었다(처음 게시): 펼친 줄을 새 키로 옮기고 읽어 둔 것은 버린다. 다시 읽는 것은 부른 쪽이 expand로 한다 */
  rekey(from: string, to: string): void;
  /** 그 저장소의 브랜치가 바뀌었다: 읽어 둔 것을 모두 버리고(읽는 중이던 답도) 펼친 줄은 새로 읽는다 */
  reload(repoKey: string): void;
  /** 저장소 목록과 version을 맞춘다: 바뀐 저장소는 읽어 둔 것을 버리고 다시 읽고, 사라진 저장소는 지운다 */
  sync(repos: RepoInfo[], version: Record<string, number>): void;
  /** 서랍이 바뀌었다: 펼침과 읽어 둔 것을 모두 비우고, 읽는 중이던 답은 도착해도 버린다 */
  clear(): void;
}

const toAppError = (e: unknown): AppError => (isAppError(e) ? e : { code: "internal", detail: String(e) });

function without<K, V>(m: Map<K, V>, drop: (k: K) => boolean): Map<K, V> {
  return new Map([...m].filter(([k]) => !drop(k)));
}

function withoutIds(set: Set<NodeId>, drop: (k: NodeId) => boolean): Set<NodeId> {
  return new Set([...set].filter((k) => !drop(k)));
}

/** 읽어 온 목록에 든 폴더와 묶음의 노드 ID. 묶음의 항목이면 없다 */
function childIds(repoKey: string, c: Children | ItemInfo[] | undefined): NodeId[] {
  if (!c || Array.isArray(c)) return [];
  return [...c.folders.map((f) => folderNodeId(repoKey, f.id)), ...c.bundles.map((b) => bundleNodeId(repoKey, b.id))];
}

type Loaded = Pick<TreeDataState, "children" | "items" | "failed" | "expanded">;

/** 시험마다 새 저장소를 만들 수 있도록 공장으로 둔다 */
export function createTreeData() {
  /**
   * 저장소마다 읽기 세대. 전체에서 하나씩 늘어나는 값이라 지웠다 다시 만들어도 옛 값과 겹치지 않는다.
   * 읽기를 시작할 때의 값과 달라졌으면 응답을 버린다
   */
  const epoch = new Map<string, number>();
  let clock = 0;
  const stampOf = (repoKey: string): number => {
    let v = epoch.get(repoKey);
    if (v === undefined) epoch.set(repoKey, (v = ++clock));
    return v;
  };
  /** 읽는 중인 노드와 그 읽기를 시작할 때의 무효화 횟수 */
  const inFlight = new Map<NodeId, number>();
  const seen = new Map<string, number>();

  return create<TreeDataState>()((set, get) => {
    /** 그 노드의 자식(저장소, 폴더) 또는 항목(묶음)을 읽는다. 읽을 수 없는 노드면 null */
    const fetchNode = (id: NodeId): Promise<Children | ItemInfo[]> | null => {
      const node = parseNodeId(id);
      if (!node) return null;
      const repo = useLibrary.getState().repos.find((r) => r.key === node.repoKey);
      if (!repo || (node.kind === "repo" && repo.empty)) return null;
      return node.kind === "repo" ? api.children(node.repoKey, null)
        : node.kind === "folder" ? api.children(node.repoKey, node.id)
        : api.items(node.repoKey, node.id);
    };

    /**
     * 읽어 온 답들(fresh)을 상태에 한 번에 반영한다. 다시 읽은 부모의 목록에서 빠진 폴더와 묶음은
     * 다른 다시 읽은 부모의 목록에 없을 때만 펼침과 읽어 둔 내용을 그 아래까지 함께 정리한다
     */
    const apply = (s: TreeDataState, repoKey: string, fresh: Map<NodeId, Children | ItemInfo[]>): Loaded => {
      const listedBy = new Map<NodeId, NodeId[]>();
      for (const [parent, c] of fresh) for (const k of childIds(repoKey, c)) listedBy.set(k, [...(listedBy.get(k) ?? []), parent]);
      const removed = [...fresh].flatMap(([parent, c]) => {
        const now = new Set(childIds(repoKey, c));
        return childIds(repoKey, s.children.get(parent)).filter((k) => !now.has(k));
      });
      // 사라진 것의 아래도 사라진다. 다만 살아 있는 부모가 새로 목록에 올린 것은 남는다
      const gone = new Set<NodeId>();
      for (let grew = true; grew;) {
        grew = false;
        const suspects = [...removed, ...[...gone].flatMap((g) => [...childIds(repoKey, s.children.get(g)), ...childIds(repoKey, fresh.get(g))])];
        for (const n of suspects) {
          if (gone.has(n) || (listedBy.get(n) ?? []).some((p) => !gone.has(p))) continue;
          gone.add(n);
          grew = true;
        }
      }
      const children = without(s.children, (k) => gone.has(k));
      const items = without(s.items, (k) => gone.has(k));
      for (const [id, v] of fresh) {
        if (gone.has(id)) continue;
        if (Array.isArray(v)) items.set(id, v);
        else children.set(id, v);
      }
      return {
        children,
        items,
        failed: without(s.failed, (k) => gone.has(k) || fresh.has(k)),
        expanded: gone.size === 0 ? s.expanded : withoutIds(s.expanded, (k) => gone.has(k)),
      };
    };

    /** 펼친 노드 하나를 읽는다(처음 펼칠 때) */
    const load = (id: NodeId): void => {
      const node = parseNodeId(id);
      if (!node || inFlight.get(id) === stampOf(node.repoKey)) return;
      const p = fetchNode(id);
      if (!p) return;
      const stamp = stampOf(node.repoKey);
      inFlight.set(id, stamp);
      p.then(
        (value) => {
          if (!current(id, node.repoKey, stamp)) return;
          set((s) => apply(s, node.repoKey, new Map([[id, value]])));
        },
        (e: unknown) => {
          if (!current(id, node.repoKey, stamp)) return;
          set((s) => ({ failed: new Map(s.failed).set(id, toAppError(e)) }));
        },
      ).finally(() => {
        if (inFlight.get(id) === stamp) inFlight.delete(id);
      });
    };

    /**
     * 한 저장소의 펼친 노드를 모두 읽고 답이 다 온 뒤 한 번에 반영한다. 답마다 따로 반영하면
     * 옮긴 것이 잠깐 두 부모에 함께 들어간다. 읽는 사이 그 저장소의 다음 다시 읽기가 시작됐으면 버린다.
     * 하나라도 실패하면 옛 목록을 그대로 둔다(옛 목록이 없는 노드에만 오류를 남긴다).
     * 다만 사라진 노드(다시 읽은 목록 어디에도 없는 것)의 실패는 세지 않는다
     */
    const rereadRepo = (repoKey: string): void => {
      const stamp = stampOf(repoKey);
      const jobs = [...get().expanded]
        .filter((id) => belongsToRepo(id, repoKey))
        .flatMap((id) => {
          const p = fetchNode(id);
          return p ? [{ id, p }] : [];
        });
      if (jobs.length === 0) return;
      for (const { id } of jobs) inFlight.set(id, stamp);
      void Promise.allSettled(jobs.map((j) => j.p)).then((results) => {
        for (const { id } of jobs) if (inFlight.get(id) === stamp) inFlight.delete(id);
        if (epoch.get(repoKey) !== stamp || !useLibrary.getState().repos.some((r) => r.key === repoKey)) return;
        const fresh = new Map<NodeId, Children | ItemInfo[]>();
        const errors = new Map<NodeId, AppError>();
        results.forEach((r, i) => {
          if (r.status === "fulfilled") fresh.set(jobs[i].id, r.value);
          else errors.set(jobs[i].id, toAppError(r.reason));
        });
        const listed = new Set([...fresh.values()].flatMap((c) => childIds(repoKey, c)));
        const counts = [...errors.keys()].some((id) => id === repoNodeId(repoKey) || listed.has(id));
        set((s) => {
          if (counts) {
            // 옛 목록이 있는 노드는 그대로 두고, 없는 노드(브랜치를 바꿔 비운 것)만 읽은 것이나 오류로 채운다
            const blank = (id: NodeId): boolean => !s.children.has(id) && !s.items.has(id);
            const next = apply(s, repoKey, new Map([...fresh].filter(([id]) => blank(id))));
            return { ...next, failed: new Map([...next.failed, ...[...errors].filter(([id]) => blank(id))]) };
          }
          const next = apply(s, repoKey, fresh);
          if (errors.size === 0) return next;
          // 사라진 노드의 실패: 다시 펼치면 다시 읽도록 오류로 남긴다
          return {
            ...next,
            children: without(next.children, (k) => errors.has(k)),
            items: without(next.items, (k) => errors.has(k)),
            failed: new Map([...next.failed, ...errors]),
          };
        });
      });
    };

    /** 읽는 동안 무효화되거나 저장소가 사라지지 않았는가 */
    const current = (id: NodeId, repoKey: string, stamp: number): boolean => {
      if (epoch.get(repoKey) !== stamp) return false;
      return get().expanded.has(id) && useLibrary.getState().repos.some((r) => r.key === repoKey);
    };

    const loaded = (id: NodeId): boolean => get().children.has(id) || get().items.has(id);

    const open = (ids: NodeId[]): void => {
      const fresh = ids.filter((id) => !get().expanded.has(id));
      set((s) => ({ expanded: new Set([...s.expanded, ...ids]) }));
      // 이미 펼쳐져 있어도 아직 못 읽었거나 지난번에 실패했다면 읽는다
      for (const id of ids) {
        if (fresh.includes(id) || !loaded(id)) {
          if (get().failed.has(id)) set((s) => ({ failed: without(s.failed, (k) => k === id) }));
          if (!loaded(id)) load(id);
        }
      }
    };

    return {
      expanded: new Set(),
      children: new Map(),
      items: new Map(),
      failed: new Map(),
      toggle: (id) => {
        if (get().expanded.has(id)) {
          set((s) => ({ expanded: withoutIds(s.expanded, (k) => k === id) }));
          return;
        }
        open([id]);
      },
      expand: (ids) => open(ids),
      reveal: (repoKey, folders, bundleId) => {
        const ids = ancestorsOf(repoKey, folders);
        if (bundleId) ids.push(bundleNodeId(repoKey, bundleId));
        open(ids);
      },
      rekey: (from, to) => {
        epoch.delete(from);
        set((s) => ({
          expanded: new Set([...s.expanded].map((id) => rekeyNodeId(id, from, to))),
          children: without(s.children, (k) => belongsToRepo(k, from)),
          items: without(s.items, (k) => belongsToRepo(k, from)),
          failed: without(s.failed, (k) => belongsToRepo(k, from)),
        }));
      },
      reload: (repoKey) => {
        epoch.set(repoKey, ++clock);
        set((s) => ({
          children: without(s.children, (k) => belongsToRepo(k, repoKey)),
          items: without(s.items, (k) => belongsToRepo(k, repoKey)),
          failed: without(s.failed, (k) => belongsToRepo(k, repoKey)),
        }));
        rereadRepo(repoKey);
      },
      sync: (repos, version) => {
        const keys = new Set(repos.map((r) => r.key));
        const gone = [...seen.keys()].filter((k) => !keys.has(k));
        const changed = repos.filter((r) => seen.has(r.key) && (version[r.key] ?? 0) !== seen.get(r.key));
        for (const r of repos) seen.set(r.key, version[r.key] ?? 0);
        for (const k of gone) seen.delete(k);
        if (gone.length === 0 && changed.length === 0) return;

        for (const k of changed.map((r) => r.key)) epoch.set(k, ++clock);
        for (const k of gone) epoch.delete(k);
        const goneNode = (id: NodeId): boolean => gone.some((k) => belongsToRepo(id, k));
        const staleNode = (id: NodeId): boolean => changed.some((r) => belongsToRepo(id, r.key)) || goneNode(id);
        const reread = new Set([...get().expanded].filter((id) => !goneNode(id) && staleNode(id)));
        // 다시 읽을 노드는 새 응답이 올 때까지 이전 내용을 둬서 깜박이지 않게 한다. 나머지 낡은 내용은 버린다
        const drop = (id: NodeId): boolean => staleNode(id) && !reread.has(id);
        set((s) => ({
          expanded: withoutIds(s.expanded, goneNode),
          children: without(s.children, drop),
          items: without(s.items, drop),
          failed: without(s.failed, drop),
        }));
        for (const k of changed.map((r) => r.key)) rereadRepo(k);
      },
      clear: () => {
        // 세대를 지우면 다시 읽을 때 새 값을 받으므로(clock은 줄지 않는다) 옛 서랍의 답은 current에서 걸린다
        epoch.clear();
        inFlight.clear();
        seen.clear();
        set({ expanded: new Set(), children: new Map(), items: new Map(), failed: new Map() });
      },
    };
  });
}

export const useTreeData = createTreeData();
// 펼침은 서랍마다 따로다. 새 서랍의 것은 session이 view.json으로 되살린다
onDrawerChange(() => useTreeData.getState().clear());

/** 저장소 목록과 version이 바뀔 때마다 트리를 맞춘다. 트리 화면이 떠 있는지와 상관없다 */
export function syncTreeWithLibrary(tree: typeof useTreeData, library: typeof useLibrary): () => void {
  tree.getState().sync(library.getState().repos, library.getState().version);
  return library.subscribe((s) => tree.getState().sync(s.repos, s.version));
}

syncTreeWithLibrary(useTreeData, useLibrary);
