import { FONT_SETS, ZOOMS } from "../aa/fontSets";
import { api } from "../api";
import type { NodeTarget } from "../nav/Tree";
import { parseNodeId, type NodeId } from "../nav/treeModel";
import { useTreeData } from "../nav/useTreeData";
import { currentDrawer, inDrawer, onDrawerChange } from "./drawer";
import { useLibrary } from "./library";
import { tabIdOf, useTabs } from "./tabs";
import { NAV_WIDTH, SIDE_WIDTH, useUi, type MltExportEncoding } from "./ui";

/** 설정 파일(모든 서랍이 같이 쓴다)에 두는 창의 상태. 설정 객체의 키와 같은 이름으로 평평하게 둔다 */
export interface Saved {
  navWidth: number;
  sideWidth: number;
  navOpen: boolean;
  sideOpen: boolean;
  fontSetId: string;
  zoom: number;
  /** MLT로 내보낼 때 마지막에 고른 인코딩 */
  mltExportEncoding: MltExportEncoding;
}

/** 서랍마다의 화면 상태(view.json) */
export interface SavedView {
  /** 고정 탭. scrollTop은 0이 아닐 때만, title은 알 때만(옛 파일에는 없다) */
  pinned: (NodeTarget & { scrollTop?: number; title?: string })[];
  activeId: string | null;
  /** 트리에서 펼친 노드. 옛 파일에는 없다 */
  expanded?: NodeId[];
}

const SAVE_DELAY_MS = 500;

/** 지금 상태에서 설정 파일에 저장할 것을 뽑는다. 선택, 알림, 탐색 모드는 담지 않는다 */
export function toSaved(): Saved {
  const ui = useUi.getState();
  return {
    navWidth: ui.navWidth,
    sideWidth: ui.sideWidth,
    navOpen: ui.navOpen,
    sideOpen: ui.sideOpen,
    fontSetId: ui.fontSetId,
    zoom: ui.zoom,
    mltExportEncoding: ui.mltExportEncoding,
  };
}

/** 지금 서랍에 저장할 화면 상태. 미리보기 탭, 저장 지점 탭, 이전 모습 탭, 검토 탭은 담지 않는다 */
export function toView(): SavedView {
  const tabs = useTabs.getState();
  return {
    pinned: tabs.tabs.flatMap((t) => {
      const target = t.target;
      if (!t.pinned || target.kind === "point" || target.kind === "versions" || target.kind === "review") return [];
      return [{
        ...target,
        ...(t.scrollTop > 0 ? { scrollTop: t.scrollTop } : {}),
        ...(t.title !== null ? { title: t.title } : {}),
      }];
    }),
    activeId: tabs.activeId,
    expanded: [...useTreeData.getState().expanded],
  };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === "string" && v !== "";

/** 범위 안의 유한한 수만 받는다. 아니면 기본값 */
function widthOf(v: unknown, r: { min: number; max: number; initial: number }): number {
  return typeof v === "number" && Number.isFinite(v) && v >= r.min && v <= r.max ? v : r.initial;
}

/** 되살리는 탭은 묶음 탭뿐이다. 예전에 기억해 둔 저장소 탭과 폴더 탭은 버린다 */
function targetOf(v: unknown): NodeTarget | null {
  if (!isRecord(v) || v.kind !== "bundle" || !isText(v.repoKey) || !isText(v.id)) return null;
  return { kind: "bundle", repoKey: v.repoKey, id: v.id };
}

/** 모양이 맞는 것만, 같은 탭이 겹치지 않게. 스크롤 위치는 0보다 큰 유한한 수일 때만 */
function pinnedOf(v: unknown): SavedView["pinned"] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  const out: SavedView["pinned"] = [];
  for (const item of v) {
    const target = targetOf(item);
    if (!target || seen.has(tabIdOf(target))) continue;
    seen.add(tabIdOf(target));
    const { scrollTop: top, title } = item as Record<string, unknown>;
    out.push({
      ...target,
      ...(typeof top === "number" && Number.isFinite(top) && top > 0 ? { scrollTop: top } : {}),
      ...(isText(title) ? { title } : {}),
    });
  }
  return out;
}

/** 펼친 노드 가운데 모양이 맞고 아는 저장소의 것만 */
function expandedOf(v: unknown, known: Set<string>): NodeId[] {
  if (!Array.isArray(v)) return [];
  return v.filter((id): id is NodeId => {
    if (typeof id !== "string") return false;
    const node = parseNodeId(id);
    return node !== null && known.has(node.repoKey);
  });
}

/**
 * 되살린 묶음 탭 가운데 읽어 둘 것을 읽는다: 이름 없이 저장된 옛 탭은 이름을 붙이고, 이름이 같은 탭은 위 폴더를
 * 덧붙여 구별할 수 있게 읽은 내용을 캐시에 넣는다. 못 읽으면 그대로 둔다(자리 표시, 덧붙임 없음). 서랍이 바뀌었으면 버린다
 */
function fetchRestoredTabs(): void {
  const bundles = useTabs.getState().tabs.filter((tab) => tab.target.kind === "bundle");
  const named = new Map<string, number>();
  for (const tab of bundles) if (tab.title !== null) named.set(tab.title, (named.get(tab.title) ?? 0) + 1);
  for (const tab of bundles) {
    const twin = tab.title !== null && (named.get(tab.title) ?? 0) > 1;
    if (tab.title !== null && !twin) continue;
    const { repoKey, id } = tab.target;
    inDrawer(api.bundle(repoKey, id)).then(
      (view) => {
        const now = useTabs.getState().tabs.find((t) => t.id === tab.id);
        if (!view || !now) return;
        if (now.title === null) useTabs.getState().setTitle(tab.id, view.info.title);
        if (twin) useLibrary.getState().setBundle(repoKey, view);
      },
      () => undefined,
    );
  }
}

/** 설정에서 읽은 값을 상태에 넣는다. 어떤 값이 와도 던지지 않고, 모르는 값은 기본값으로 둔다 */
export function applySaved(raw: unknown): void {
  const r = isRecord(raw) ? raw : {};
  const ui = useUi.getState();
  ui.setNavWidth(widthOf(r.navWidth, NAV_WIDTH));
  ui.setSideWidth(widthOf(r.sideWidth, SIDE_WIDTH));
  useUi.setState({
    navOpen: typeof r.navOpen === "boolean" ? r.navOpen : true,
    sideOpen: typeof r.sideOpen === "boolean" ? r.sideOpen : true,
  });
  ui.setFontSet(FONT_SETS.find((s) => s.id === r.fontSetId)?.id ?? FONT_SETS[0].id);
  ui.setZoom(ZOOMS.find((z) => z === r.zoom) ?? ZOOMS[0]);
  ui.setMltExportEncoding(r.mltExportEncoding === "shift_jis" ? "shift_jis" : "utf8");
}

/**
 * 지금 서랍의 화면 상태를 정해 둔 것. 저장은 이것과 다를 때만, 이 서랍일 때만 쓴다.
 * base는 view.json 전체(모르는 키를 지키려고 그 위에 합쳐 쓴다). 읽지 못했으면 null이고, 쓸 때 다시 읽는다
 */
let baseline: { drawer: number; base: Record<string, unknown> | null; text: string } | null = null;

/**
 * 서랍의 화면 상태(getView로 읽은 값, 읽지 못했으면 null)에서 지금 목록에 있는 저장소의 것만 되살린다:
 * 트리의 펼침을 먼저, 그다음 고정 탭. 탭이 활성이 되면 followActiveTab이 그 묶음을 고르고 드러낸다.
 * 사라진 폴더는 부모의 목록에 없어 그려지지 않는다. 어떤 값이 와도 던지지 않는다. 이 뒤로 그 서랍의 화면 상태를 저장한다
 */
export function restoreView(raw: unknown, repoKeys: string[]): void {
  const r = isRecord(raw) ? raw : {};
  const known = new Set(repoKeys);
  const expanded = expandedOf(r.expanded, known);
  if (expanded.length > 0) useTreeData.getState().expand(expanded);
  const targets = pinnedOf(r.pinned).filter((t) => known.has(t.repoKey));
  if (targets.length > 0) {
    useTabs.getState().restore(targets, typeof r.activeId === "string" ? r.activeId : null);
    fetchRestoredTabs();
  }
  baseline = { drawer: currentDrawer(), base: raw === null ? null : r, text: JSON.stringify(toView()) };
}

/** 지난번에 쓴(또는 시작할 때 적용한) 값에서 바뀐 키만 */
function changedKeys(saved: Saved, last: Saved): Partial<Saved> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(saved)) {
    if (JSON.stringify(v) !== JSON.stringify(last[k as keyof Saved])) out[k] = v;
  }
  return out as Partial<Saved>;
}

/** 500ms 뒤 한 번 부르는 타이머. flush는 기다리지 않고 바로 부른다 */
function debounced(run: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    pending: () => timer !== undefined,
    schedule(): void {
      clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        run();
      }, SAVE_DELAY_MS);
    },
    flush(): void {
      if (timer === undefined) return;
      clearTimeout(timer);
      timer = undefined;
      run();
    },
    cancel(): void {
      clearTimeout(timer);
      timer = undefined;
    },
  };
}

/**
 * 설정 파일: 지난번에 쓴 값에서 바뀐 키만 설정 파일 위에 합쳐 쓴다. 그래서 시작할 때 설정을 읽지 못해 기본값으로
 * 시작했더라도, 첫 변화가 파일에 있던 다른 값을 기본값으로 덮지 않는다. 파일을 읽을 수 있을 때까지는 쓰지 않는다
 */
function persistSettings(isStopped: () => boolean) {
  /** 설정 파일 전체. 다른 키를 지키려고 읽어 두고 그 위에 합쳐 쓴다. 아직 못 읽었으면 null */
  let base: Record<string, unknown> | null = null;
  let lastSaved = toSaved();
  let lastWritten = JSON.stringify(lastSaved);
  let writing = false;
  let again = false;

  api.getSettings().then(
    (v) => void (base ??= v),
    () => undefined,
  );

  const write = async (): Promise<void> => {
    if (isStopped()) return;
    if (writing) {
      again = true;
      return;
    }
    const saved = toSaved();
    const text = JSON.stringify(saved);
    if (text === lastWritten) return;
    writing = true;
    try {
      // 읽기가 실패하면 쓰지 않고(파일에 있는 것을 지킨다) 다음 변화에 다시 읽는다
      base ??= await api.getSettings();
      const next = { ...base, ...changedKeys(saved, lastSaved) };
      await api.setSettings(next);
      base = next;
      lastSaved = saved;
      lastWritten = text;
    } catch {
      // 다음 변화에 다시 쓴다
    } finally {
      writing = false;
      if (again) {
        again = false;
        void write();
      }
    }
  };

  const timer = debounced(() => void write());
  const schedule = (): void => {
    if (isStopped()) return;
    if (!timer.pending() && JSON.stringify(toSaved()) === lastWritten) return;
    timer.schedule();
  };
  return { timer, off: useUi.subscribe(schedule) };
}

/**
 * 서랍의 화면 상태(탭과 트리의 펼침): restoreView가 정해 둔 것과 다르면 지금 서랍의 view.json 위에 합쳐 쓴다.
 * 서랍이 바뀌면 기다리던 저장은 버리고, 새 서랍의 restoreView가 끝날 때까지 쓰지 않는다
 */
function persistView(isStopped: () => boolean) {
  let writing = false;
  let again = false;

  const write = async (): Promise<void> => {
    if (isStopped()) return;
    if (writing) {
      again = true;
      return;
    }
    const mine = baseline;
    if (!mine || mine.drawer !== currentDrawer()) return;
    const view = toView();
    const text = JSON.stringify(view);
    if (text === mine.text) return;
    writing = true;
    try {
      const base = mine.base ?? (await api.getView());
      if (baseline !== mine || mine.drawer !== currentDrawer()) return;
      const next = { ...base, ...view };
      await api.setView(next);
      if (baseline === mine) baseline = { ...mine, base: next, text };
    } catch {
      // 다음 변화에 다시 쓴다
    } finally {
      writing = false;
      if (again) {
        again = false;
        void write();
      }
    }
  };

  const timer = debounced(() => void write());
  const schedule = (): void => {
    if (isStopped() || !baseline || baseline.drawer !== currentDrawer()) return;
    if (!timer.pending() && JSON.stringify(toView()) === baseline.text) return;
    timer.schedule();
  };
  const offTabs = useTabs.subscribe(schedule);
  const offTree = useTreeData.subscribe((s, prev) => {
    if (s.expanded !== prev.expanded) schedule();
  });
  const offDrawer = onDrawerChange(() => timer.cancel());
  return {
    timer,
    off: () => {
      offTabs();
      offTree();
      offDrawer();
    },
  };
}

/** 바뀌면 500ms 뒤 한 번 저장한다: 창의 상태는 설정 파일에, 고정 탭과 활성 탭과 트리의 펼침은 지금 서랍에. 돌려준 함수로 멈춘다 */
export function startPersisting(): () => void {
  let stopped = false;
  const isStopped = (): boolean => stopped;
  const savers = [persistSettings(isStopped), persistView(isStopped)];
  const flush = (): void => savers.forEach((s) => s.timer.flush());
  window.addEventListener("beforeunload", flush);
  window.addEventListener("pagehide", flush);
  return () => {
    stopped = true;
    for (const s of savers) {
      s.timer.cancel();
      s.off();
    }
    window.removeEventListener("beforeunload", flush);
    window.removeEventListener("pagehide", flush);
  };
}
