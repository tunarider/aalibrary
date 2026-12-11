import { create } from "zustand";
import type { OpenTarget } from "../nav/Tree";
import { onDrawerChange } from "./drawer";
import type { useLibrary } from "./library";
import type { useUi } from "./ui";

/** id는 `${kind}:${repoKey}:${id}` */
export interface Tab {
  id: string;
  target: OpenTarget;
  pinned: boolean;
  /** 화면이 읽어서 알게 된 이름. 아직 모르면 null */
  title: string | null;
  /** 이 탭을 떠날 때의 스크롤 위치(px). 돌아오면 그 자리로 간다 */
  scrollTop: number;
}
export interface TabsState { tabs: Tab[]; activeId: string | null }

export const tabIdOf = (t: OpenTarget): string => `${t.kind}:${t.repoKey}:${t.id}`;
const make = (target: OpenTarget, pinned: boolean, scrollTop = 0, title: string | null = null): Tab =>
  ({ id: tabIdOf(target), target, pinned, title, scrollTop });

/** 스크롤 위치로 쓸 수 있는 값만. 아니면 0 */
const validTop = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);

/** 미리보기 탭은 많아야 하나. 그 탭의 내용을 바꾸고 활성화한다 */
export function openPreview(s: TabsState, target: OpenTarget): TabsState {
  const id = tabIdOf(target);
  if (s.tabs.some((t) => t.id === id)) return { ...s, activeId: id };
  const at = s.tabs.findIndex((t) => !t.pinned);
  if (at < 0) return { tabs: [...s.tabs, make(target, false)], activeId: id };
  const tabs = s.tabs.slice();
  tabs[at] = make(target, false);
  return { tabs, activeId: id };
}

/** 미리보기 탭이면 그 자리에서 고정하고, 열려 있지 않으면 고정 탭을 맨 뒤에 만든다 */
export function pin(s: TabsState, target: OpenTarget): TabsState {
  const id = tabIdOf(target);
  if (s.tabs.some((t) => t.id === id)) {
    return { tabs: s.tabs.map((t) => (t.id === id ? { ...t, pinned: true } : t)), activeId: id };
  }
  return { tabs: [...s.tabs, make(target, true)], activeId: id };
}

/** 활성 탭을 닫으면 오른쪽, 없으면 왼쪽이 활성이 된다 */
export function close(s: TabsState, id: string): TabsState {
  const at = s.tabs.findIndex((t) => t.id === id);
  if (at < 0) return s;
  const tabs = s.tabs.filter((t) => t.id !== id);
  if (s.activeId !== id) return { tabs, activeId: s.activeId };
  return { tabs, activeId: (tabs[at] ?? tabs[at - 1])?.id ?? null };
}

export function activate(s: TabsState, id: string): TabsState {
  return s.tabs.some((t) => t.id === id) ? { ...s, activeId: id } : s;
}

/** 탭의 대상을 바꾼다. 자리, 고정 여부, 활성 여부는 그대로. to의 탭이 이미 있으면 from의 탭만 닫는다 */
export function retarget(s: TabsState, from: OpenTarget, to: OpenTarget): TabsState {
  const fromId = tabIdOf(from);
  if (!s.tabs.some((t) => t.id === fromId)) return s;
  const toId = tabIdOf(to);
  if (s.tabs.some((t) => t.id === toId)) return close(s, fromId);
  return {
    tabs: s.tabs.map((t) => (t.id === fromId ? { ...t, id: toId, target: to, title: null } : t)),
    activeId: s.activeId === fromId ? toId : s.activeId,
  };
}

/** 구독을 해제한 저장소의 탭을 닫는다 */
export function dropRepo(s: TabsState, repoKey: string): TabsState {
  const tabs = s.tabs.filter((t) => t.target.repoKey !== repoKey);
  if (tabs.length === s.tabs.length) return s;
  if (tabs.some((t) => t.id === s.activeId)) return { tabs, activeId: s.activeId };
  // 활성 탭이 사라졌다: 원래 자리 오른쪽에 남은 탭, 없으면 왼쪽 끝쪽 탭
  const was = s.tabs.findIndex((t) => t.id === s.activeId);
  const right = s.tabs.slice(was + 1).find((t) => t.target.repoKey !== repoKey);
  const left = s.tabs.slice(0, Math.max(was, 0)).reverse().find((t) => t.target.repoKey !== repoKey);
  return { tabs, activeId: (right ?? left)?.id ?? null };
}

/**
 * 저장소의 키가 바뀌었다(처음 게시). 묶음 탭과 검토 탭은 새 키로 잇고(자리, 고정, 활성, 이름은 그대로),
 * 저장 지점 탭과 이전 모습 탭은 닫는다: 저장 지점의 ID가 모두 새로 매겨진다
 */
export function rekeyRepo(s: TabsState, from: string, to: string): TabsState {
  let cur = s;
  for (const t of s.tabs) {
    if (t.target.repoKey === from && (t.target.kind === "point" || t.target.kind === "versions")) cur = close(cur, t.id);
  }
  const map = (id: string): string => {
    const t = cur.tabs.find((x) => x.id === id);
    return t && t.target.repoKey === from ? tabIdOf({ ...t.target, repoKey: to }) : id;
  };
  return {
    tabs: cur.tabs.map((t) => {
      if (t.target.repoKey !== from) return t;
      const target: OpenTarget = { ...t.target, repoKey: to };
      return { ...t, id: tabIdOf(target), target };
    }),
    activeId: cur.activeId === null ? null : map(cur.activeId),
  };
}

export interface TabsStore extends TabsState {
  rekey(from: string, to: string): void;
  openPreview(t: OpenTarget): void;
  pin(t: OpenTarget): void;
  close(id: string): void;
  activate(id: string): void;
  dropRepo(repoKey: string): void;
  retarget(from: OpenTarget, to: OpenTarget): void;
  setTitle(id: string, title: string): void;
  setScroll(id: string, top: number): void;
  /** 고정 탭을 되살린다. scrollTop이 있으면 그 자리도, title이 있으면 그 이름으로 */
  restore(pinned: (OpenTarget & { scrollTop?: number; title?: string })[], activeId: string | null): void;
}

/** 시험마다 새 저장소를 만들 수 있도록 공장으로 둔다 */
export function createTabsStore() {
  return create<TabsStore>()((set) => {
    const apply = (f: (s: TabsState) => TabsState) => set((s) => f({ tabs: s.tabs, activeId: s.activeId }));
    return {
      tabs: [],
      activeId: null,
      openPreview: (t) => apply((s) => openPreview(s, t)),
      pin: (t) => apply((s) => pin(s, t)),
      close: (id) => apply((s) => close(s, id)),
      activate: (id) => apply((s) => activate(s, id)),
      dropRepo: (key) => apply((s) => dropRepo(s, key)),
      retarget: (from, to) => apply((s) => retarget(s, from, to)),
      rekey: (from, to) => apply((s) => rekeyRepo(s, from, to)),
      setTitle: (id, title) =>
        set((s) =>
          s.tabs.some((t) => t.id === id && t.title !== title)
            ? { tabs: s.tabs.map((t) => (t.id === id ? { ...t, title } : t)) }
            : s,
        ),
      setScroll: (id, top) =>
        set((s) =>
          s.tabs.some((t) => t.id === id && t.scrollTop !== top)
            ? { tabs: s.tabs.map((t) => (t.id === id ? { ...t, scrollTop: top } : t)) }
            : s,
        ),
      restore: (pinned, activeId) => {
        const tabs = pinned.map(({ scrollTop, title, ...target }) =>
          make(target, true, validTop(scrollTop), typeof title === "string" && title !== "" ? title : null));
        const wanted = tabs.find((t) => t.id === activeId);
        set({ tabs, activeId: (wanted ?? tabs[tabs.length - 1])?.id ?? null });
      },
    };
  });
}

export const useTabs = createTabsStore();
// 서랍이 바뀌면 탭을 모두 닫는다. 새 서랍의 고정 탭은 session이 되살린다
onDrawerChange(() => useTabs.setState({ tabs: [], activeId: null }));

/** 저장소가 목록에서 사라지면(구독 해제) 그 저장소의 탭을 닫는다. 해제하는 함수를 돌려준다 */
export function closeTabsOfRemovedRepos(tabs: typeof useTabs, library: typeof useLibrary): () => void {
  let known = new Set(library.getState().repos.map((r) => r.key));
  return library.subscribe((s) => {
    const now = new Set(s.repos.map((r) => r.key));
    for (const key of known) if (!now.has(key)) tabs.getState().dropRepo(key);
    known = now;
  });
}

/** 열린 탭이 없는 묶음의 읽은 내용을 캐시에서 뺀다. 해제하는 함수를 돌려준다 */
export function evictClosedBundles(tabs: typeof useTabs, library: typeof useLibrary): () => void {
  return tabs.subscribe((s) => {
    const open = new Set(s.tabs.filter((t) => t.target.kind === "bundle").map((t) => `${t.target.repoKey}:${t.target.id}`));
    for (const key of Object.keys(library.getState().bundles)) {
      if (open.has(key)) continue;
      const cut = key.lastIndexOf(":");
      library.getState().evictBundle(key.slice(0, cut), key.slice(cut + 1));
    }
  });
}

const bundleKeyOf = (t: Tab): string | null => (t.target.kind === "bundle" ? `${t.target.repoKey}:${t.target.id}` : null);

/**
 * 고른 것(AA나 묶음)이 든 묶음의 탭이 닫히면 선택을 그 저장소 줄로 옮긴다. 그 묶음의 읽은 내용은 캐시에서도 빠지므로,
 * 그대로 두면 속성 패널과 상태 막대가 오지 않을 내용을 기다린다. 비우지 않고 저장소 줄로 옮겨 지금 다루는 저장소가
 * 다른 탭의 저장소로 뛰지 않게 한다. 저장소가 목록에 없으면(구독 해제) 비운다. 해제하는 함수를 돌려준다
 */
export function selectRepoOfClosedBundles(tabs: typeof useTabs, ui: typeof useUi, library: typeof useLibrary): () => void {
  return tabs.subscribe((s, prev) => {
    const now = new Set(s.tabs.map(bundleKeyOf));
    const closed = new Set(prev.tabs.map(bundleKeyOf).filter((k): k is string => k !== null && !now.has(k)));
    if (closed.size === 0) return;
    const sel = ui.getState().selection;
    const bundleId = sel?.kind === "aa" ? sel.bundleId : sel?.kind === "bundle" ? sel.id : undefined;
    if (!sel || !bundleId || !closed.has(`${sel.repoKey}:${bundleId}`)) return;
    const known = library.getState().repos.some((r) => r.key === sel.repoKey);
    ui.getState().select(known ? { repoKey: sel.repoKey, kind: "repo", id: sel.repoKey } : null);
  });
}

/**
 * 저장소의 내용이 바뀌면(version) 그 저장소의 묶음 가운데 활성이 아닌 탭의 읽은 내용을 버린다.
 * 활성 탭은 곧 다시 읽어 제 것을 바꾸고, 활성이 아닌 탭은 활성이 될 때 다시 읽는다.
 * 그래서 본문 복사가 낡은 본문을 복사하지 않는다. 해제하는 함수를 돌려준다
 */
export function evictStaleBundles(tabs: typeof useTabs, library: typeof useLibrary): () => void {
  return library.subscribe((s, prev) => {
    if (s.version === prev.version) return;
    const changed = Object.keys(s.version).filter((k) => s.version[k] !== prev.version[k]);
    if (changed.length === 0) return;
    const { tabs: open, activeId } = tabs.getState();
    const active = open.find((t) => t.id === activeId);
    const keep = active ? bundleKeyOf(active) : null;
    for (const key of Object.keys(s.bundles)) {
      if (key === keep) continue;
      const cut = key.lastIndexOf(":");
      const repoKey = key.slice(0, cut);
      if (changed.includes(repoKey)) library.getState().evictBundle(repoKey, key.slice(cut + 1));
    }
  });
}
