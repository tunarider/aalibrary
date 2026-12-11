// 가짜 백엔드의 이력과 되돌리기. 규칙은 crates/aa-app의 history.rs, restore.rs와 같다.
import { copyContent, describePending, type Content, type MockBundle } from "./mockEdit";
import type {
  AaVersion, AppError, EntryView, FolderInfo, HistoryPage, ItemAt, Located, PointDetail, PointInfo, RestoreOp, Summary, Versions,
} from "./types";

/** `history`가 한 번에 내는 저장 지점 수 */
export const HISTORY_PAGE = 30;
/** `aaVersions`가 끝에서부터 훑는 저장 지점 수 */
export const VERSION_SCAN = 200;

/** 저장 지점 하나. 그 시점의 내용 전부를 들고 있다 */
export interface MockPoint { id: string; time: number; message: string; content: Content }
/** 저장소 하나의 이력. `points`는 오래된 것이 먼저고 `unreadable`은 읽을 수 없게 표시된 저장 지점의 ID다 */
export interface HistoryState { points: MockPoint[]; unreadable: Set<string> }

/** 시드가 심는 저장 지점(ID는 만들 때 붙인다) */
export interface SeedPoint { time: number; message: string; content: Content }

/** 번호에서 만드는 영소문자 16진 40자. 같은 번호면 같은 값이 나오는 결정적 생성 */
export function pointIdFor(n: number): string {
  let h = (0x811c9dc5 ^ Math.imul(n, 0x9e3779b1)) | 0;
  let out = "";
  for (let i = 0; i < 5; i++) {
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
    h ^= h >>> 15;
    out += (h >>> 0).toString(16).padStart(8, "0");
    h = (h + 0x9e3779b9 + i) | 0;
  }
  return out;
}

const emptyLike = (c: Content): Content => ({ title: c.title, folders: [], bundles: [] });
/** 빈 저장소 쪽의 요약. 모두 0이다 */
const zeroSummary = (): Summary => describePending(emptyLike({ title: "", folders: [], bundles: [] }), { title: "", folders: [], bundles: [] }).summary;

/** 저장 지점 `i`의 앞 모습. 처음 저장 지점은 같은 제목의 빈 저장소와 견준다(제목은 바뀐 것으로 치지 않는다) */
const parentContent = (points: MockPoint[], i: number): Content => (i === 0 ? emptyLike(points[0].content) : points[i - 1].content);

const unknownPoint = (key: string, point: string): AppError => ({ code: "unknown_point", key, point });

/** 읽을 수 없는 저장 지점을 열려 할 때 나는 오류. 실제 백엔드의 깨진 묶음 파일 오류와 같은 모양이다 */
function damaged(p: MockPoint): AppError {
  const id = [...p.content.bundles].sort((a, b) => (a.info.id < b.info.id ? -1 : 1))[0]?.info.id ?? "unreadable";
  return { code: "damaged", file: `bundles/${id}.jsonl`, line: 1, reason: "json" };
}

/**
 * 저장 지점의 ID로 그 지점의 번호를 찾는다. 이력 위에 없으면(초안, 짧거나 대문자인 ID 포함) `unknown_point`.
 * ID는 영소문자 16진 40자 그대로여야 한다.
 */
function locate(key: string, h: HistoryState, point: string): number {
  const i = /^[0-9a-f]{40}$/.test(point) ? h.points.findIndex((p) => p.id === point) : -1;
  if (i < 0) throw unknownPoint(key, point);
  return i;
}

function info(h: HistoryState, i: number): PointInfo {
  const p = h.points[i];
  const base = { id: p.id, time: p.time, message: p.message, first: i === 0 };
  // 읽을 수 없는 줄도 머리는 채우고 요약은 모두 0이다
  if (h.unreadable.has(p.id)) return { ...base, summary: zeroSummary(), unreadable: true };
  return { ...base, summary: describePending(parentContent(h.points, i), p.content).summary, unreadable: false };
}

/** `from`이 없으면 끝에서, 있으면 그 저장 지점부터 `HISTORY_PAGE`개. 최근 것이 먼저다 */
export function historyPage(key: string, h: HistoryState, from: string | null): HistoryPage {
  const start = from === null ? h.points.length - 1 : locate(key, h, from);
  if (start < 0) return { points: [], next: null };
  const end = Math.max(start - HISTORY_PAGE, -1);
  const points: PointInfo[] = [];
  for (let i = start; i > end; i--) points.push(info(h, i));
  return { points, next: end >= 0 ? h.points[end].id : null };
}

/** 저장 지점과 그 앞 저장 지점의 차이. `pending`과 같은 모양, 같은 순서다 */
export function historyPoint(key: string, h: HistoryState, point: string): PointDetail {
  const i = locate(key, h, point);
  if (h.unreadable.has(h.points[i].id)) throw damaged(h.points[i]);
  const { changes, summary } = describePending(parentContent(h.points, i), h.points[i].content);
  return {
    point: { ...info(h, i), summary },
    parent: i === 0 ? null : h.points[i - 1].id,
    changes,
  };
}

const byId = (bundles: MockBundle[]): MockBundle[] => [...bundles].sort((a, b) => (a.info.id < b.info.id ? -1 : a.info.id > b.info.id ? 1 : 0));

/** `id`인 항목(구획 포함)을 묶음 ID순으로 찾아 처음 것을 낸다 */
function findEntry(bundles: MockBundle[], id: string): { b: MockBundle; e: EntryView } | null {
  for (const b of byId(bundles)) {
    const e = b.entries.find((x) => x.id === id);
    if (e) return { b, e };
  }
  return null;
}

const located = (hit: { b: MockBundle; e: EntryView } | null): Located | null =>
  hit && { bundleId: hit.b.info.id, bundleTitle: hit.b.info.title, entry: structuredClone(hit.e) };

/** 두 모습 사이에서 묶음 파일이 달라진 묶음만(없어지거나 생긴 것 포함). 항목을 찾을 때는 이 안에서만 본다 */
function changedBundles(old: Content, now: Content): { old: MockBundle[]; now: MockBundle[] } {
  const same = (a: MockBundle | undefined, b: MockBundle | undefined) => !!a && !!b && JSON.stringify(a) === JSON.stringify(b);
  return {
    old: old.bundles.filter((b) => !same(b, now.bundles.find((x) => x.info.id === b.info.id))),
    now: now.bundles.filter((b) => !same(b, old.bundles.find((x) => x.info.id === b.info.id))),
  };
}

/** 그 저장 지점에서 `id`의 전(앞 저장 지점에서의 모습)과 후. 바뀐 묶음 안에서만 찾는다 */
export function historyItem(key: string, h: HistoryState, point: string, id: string): ItemAt {
  const i = locate(key, h, point);
  if (h.unreadable.has(h.points[i].id)) throw damaged(h.points[i]);
  const changed = changedBundles(parentContent(h.points, i), h.points[i].content);
  const before = located(findEntry(changed.old, id));
  const after = located(findEntry(changed.now, id));
  // 어느 묶음인지 모르므로 `bundle`은 빈 문자열
  if (!before && !after) throw { code: "unknown_entry", key, bundle: "", entry: id } satisfies AppError;
  return { before, after };
}

/** 구획은 AA가 아니므로 없는 것으로 본다 */
function findAa(bundles: MockBundle[], id: string): { b: MockBundle; e: Extract<EntryView, { kind: "aa" }> } | null {
  const hit = findEntry(bundles, id);
  return hit && hit.e.kind === "aa" ? { b: hit.b, e: hit.e } : null;
}

/**
 * 끝에서 `VERSION_SCAN`개까지 훑어 그 AA가 생겼거나 내용이 바뀌었거나 지워진 저장 지점만 모은다.
 * `current`는 지금 모습(`now`, 초안 포함)에서 바로 찾는다(실제 백엔드는 훑은 것과 초안으로 정한다)
 */
export function aaVersions(h: HistoryState, id: string, now: Content): Versions {
  const n = h.points.length;
  const versions: AaVersion[] = [];
  let unreadable = 0;
  for (let i = n - 1; i >= Math.max(n - VERSION_SCAN, 0); i--) {
    if (h.unreadable.has(h.points[i].id)) {
      unreadable++;
      continue;
    }
    const before = findAa(parentContent(h.points, i).bundles, id);
    const after = findAa(h.points[i].content.bundles, id);
    // 제목, 태그, 본문. 위치와 묶음은 보지 않는다
    const same = before && after && before.e.title === after.e.title && before.e.body === after.e.body
      && before.e.tags.length === after.e.tags.length && before.e.tags.every((t, k) => t === after.e.tags[k]);
    if ((!before && !after) || same) continue;
    versions.push({ point: info(h, i), at: located(after) });
  }
  const hit = findAa(now.bundles, id);
  return { versions, truncated: n > VERSION_SCAN, unreadable, current: hit && located(hit) };
}

// ---------- 되돌리기 ----------

const position = (entries: EntryView[], id: string): number => entries.findIndex((e) => e.id === id);

/** 그때 순서에서 `id` 앞에 있던 것 가운데 지금도 `now`에 있는 가장 가까운 것 뒤, 없으면 맨 앞 */
function slot(thenOrder: { id: string }[], id: string, now: { id: string }[]): number {
  const at = Math.max(thenOrder.findIndex((e) => e.id === id), 0);
  for (let i = at - 1; i >= 0; i--) {
    const p = now.findIndex((e) => e.id === thenOrder[i].id);
    if (p >= 0) return p + 1;
  }
  return 0;
}

const recount = (b: MockBundle) => { b.info.aaCount = b.entries.filter((e) => e.kind === "aa").length; };

/**
 * 되돌리기 하나를 `work`(지금 모습의 복사본)에 적용한다. 되살린 것의 ID가 있으면 돌려준다.
 * 실패하면 `work`는 버려야 한다. `saved`는 저장된 모습, 항목과 묶음 되돌리기의 "그때"는 고른 저장 지점의 모습이다.
 */
export function applyRestore(key: string, h: HistoryState, saved: Content, work: Content, op: RestoreOp): string | null {
  const unknownBundle = (bundle: string): AppError => ({ code: "unknown_bundle", key, bundle });
  // 어느 묶음인지 모르므로 `bundle`은 빈 문자열(history_item과 같다)
  const unknownEntry = (entry: string): AppError => ({ code: "unknown_entry", key, bundle: "", entry });
  const unknownFolder = (folder: string): AppError => ({ code: "unknown_folder", key, folder });

  // 저장 지점으로 되돌아가기: 지금 모습 전체를 그 지점의 것으로 바꾼다(`null`은 저장된 모습)
  if (op.kind === "point") {
    let target = saved;
    if (op.point !== null) {
      const i = locate(key, h, op.point);
      if (h.unreadable.has(h.points[i].id)) throw damaged(h.points[i]);
      target = h.points[i].content;
    }
    const copy = structuredClone(target);
    work.title = copy.title;
    work.folders = copy.folders;
    work.bundles = copy.bundles;
    return null;
  }

  let then: Content;
  if (op.kind === "saved") {
    then = saved;
  } else {
    const i = locate(key, h, op.point);
    if (h.unreadable.has(h.points[i].id)) throw damaged(h.points[i]);
    then = h.points[i].content;
  }
  const nowBundle = (id: string): MockBundle | undefined => work.bundles.find((b) => b.info.id === id);
  const thenBundle = (id: string): MockBundle | undefined => then.bundles.find((b) => b.info.id === id);
  const subtree = (root: string): string[] => {
    const out = [root];
    for (let i = 0; i < out.length; i++)
      for (const f of work.folders) if (f.parentId === out[i] && !out.includes(f.id)) out.push(f.id);
    return out;
  };

  const insert = (home: MockBundle, thenB: MockBundle, entry: EntryView) => {
    home.entries.splice(slot(thenB.entries, entry.id, home.entries), 0, structuredClone(entry));
  };
  const drop = (b: MockBundle, id: string) => { b.entries = b.entries.filter((e) => e.id !== id); };

  /**
   * 항목 하나를 그때 모습으로. `savedOnly`면 `saved`의 `item` 규칙을, 아니면 `item` 규칙을 따른다.
   * `onlyMissing`이면 지금 어디에든 있을 때 아무것도 고치지 않고 거절한다
   */
  const item = (id: string, savedOnly: boolean, onlyMissing = false): string | null => {
    const thenHit = findEntry(then.bundles, id);
    const nowHit = findEntry(work.bundles, id);
    if (onlyMissing && nowHit) throw { code: "already_exists" } satisfies AppError;
    if (!thenHit) {
      // 저장된 모습에 없고 지금만 있으면 지운다
      if (nowHit && savedOnly) {
        drop(nowHit.b, id);
        return null;
      }
      throw unknownEntry(id);
    }
    const home = thenHit.b.info.id;
    if (nowHit && (!savedOnly || nowHit.b.info.id === home)) {
      // 자리는 그대로 두고 내용만 그때 것으로
      nowHit.b.entries[position(nowHit.b.entries, id)] = structuredClone(thenHit.e);
      return null;
    }
    const homeNow = nowBundle(home);
    if (!homeNow) throw unknownBundle(home);
    if (nowHit) {
      // 저장된 묶음으로 되옮기고 내용도 저장된 것으로
      drop(nowHit.b, id);
      insert(homeNow, thenHit.b, thenHit.e);
      return null;
    }
    // 지금 없으면 그때 묶음에 되살린다
    insert(homeNow, thenHit.b, thenHit.e);
    return id;
  };

  /**
   * 그때의 폴더 `id`가 지금 없으면 그때의 이름으로 되살린다(없는 위 폴더들이 먼저). 지금 있는 폴더는 이름과 자리를 그대로 둔다.
   * 되살리거나 이미 있는 폴더의 ID를 낸다(`null`이면 그대로 `null`)
   */
  const reviveChain = (id: string | null): string | null => {
    if (id === null || work.folders.some((f) => f.id === id)) return id;
    const s = then.folders.find((f) => f.id === id);
    if (!s) return null;
    const parentId = reviveChain(s.parentId);
    work.folders.splice(slot(then.folders, id, work.folders), 0, { ...s, parentId });
    return id;
  };

  /** 지금 없는 묶음을 그때 모습, 같은 ID로 되살린다. 지금 없는 그때의 위 폴더들도 되살려 그 안에 넣는다(코어의 revive_bundle) */
  const reviveBundle = (id: string): string | null => {
    const thenB = thenBundle(id);
    if (!thenB) throw unknownBundle(id);
    if (nowBundle(id)) throw { code: "already_exists" } satisfies AppError;
    const b = structuredClone(thenB);
    // 그 사이 다른 묶음으로 옮겨져 지금도 살아 있는 항목은 뺀다
    const alive = new Set(work.bundles.flatMap((x) => x.entries.map((e) => e.id)));
    b.entries = b.entries.filter((e) => !alive.has(e.id));
    b.info.parentId = reviveChain(b.info.parentId);
    work.bundles.push(b);
    return id;
  };

  /** 지워진 폴더를 그 안의 폴더, 묶음과 함께 되살린다. 지금 살아 있는 것은 건드리지 않는다 */
  const reviveFolder = (id: string): string | null => {
    if (work.folders.some((f) => f.id === id)) throw { code: "already_exists" } satisfies AppError;
    if (!then.folders.some((f) => f.id === id)) throw unknownFolder(id);
    const inside = new Set([id]);
    for (let grew = true; grew;) {
      grew = false;
      for (const f of then.folders) if (f.parentId !== null && inside.has(f.parentId) && !inside.has(f.id)) { inside.add(f.id); grew = true; }
    }
    // 그때 순서대로. 위 폴더가 아직 없으면 `reviveChain`이 먼저 되살린다
    for (const f of then.folders) if (inside.has(f.id)) reviveChain(f.id);
    for (const b of then.bundles)
      if (b.info.parentId !== null && inside.has(b.info.parentId) && !nowBundle(b.info.id)) reviveBundle(b.info.id);
    return id;
  };

  const savedBundle = (id: string): string | null => {
    const s = thenBundle(id);
    const now = nowBundle(id);
    if (!s && !now) throw unknownBundle(id);
    if (s && !now) return reviveBundle(id);
    if (!s && now) {
      work.bundles = work.bundles.filter((b) => b !== now);
      return null;
    }
    // 저장된 폴더가 지금 없으면 폴더는 그대로 둔다
    const parentOk = s!.info.parentId === null || work.folders.some((f) => f.id === s!.info.parentId);
    now!.info.title = s!.info.title;
    now!.info.tags = [...s!.info.tags];
    now!.info.source = s!.info.source;
    if (parentOk) now!.info.parentId = s!.info.parentId;
    return null;
  };

  /** 양쪽에 다 있는 항목들을, 지금 그 항목들이 차지한 자리들 안에서 저장된 순서로 다시 놓는다 */
  const order = (id: string): string | null => {
    const s = thenBundle(id);
    if (!s) throw unknownBundle(id);
    const now = nowBundle(id);
    if (!now) throw unknownBundle(id);
    const cur = [...now.entries];
    const common = s.entries.filter((e) => position(cur, e.id) >= 0);
    const slots = cur.map((e, i) => (position(s.entries, e.id) >= 0 ? i : -1)).filter((i) => i >= 0);
    const entries = [...cur];
    slots.forEach((at, k) => { entries[at] = cur[position(cur, common[k].id)]; });
    now.entries = entries;
    return null;
  };

  const folder = (id: string): string | null => {
    const s = then.folders.find((f) => f.id === id);
    const i = work.folders.findIndex((f) => f.id === id);
    if (!s && i < 0) throw unknownFolder(id);
    if (!s) {
      // 저장된 모습에 없는 폴더는 비어 있을 때만 지운다
      if (work.folders.some((f) => f.parentId === id) || work.bundles.some((b) => b.info.parentId === id))
        throw { code: "not_empty" } satisfies AppError;
      work.folders.splice(i, 1);
      return null;
    }
    if (i >= 0) {
      const p = s.parentId;
      if (p !== null && (!work.folders.some((f) => f.id === p) || subtree(id).includes(p)))
        throw { code: "bad_destination" } satisfies AppError;
      work.folders[i].name = s.name;
      work.folders[i].parentId = s.parentId;
      return null;
    }
    const back: FolderInfo = { ...s };
    if (back.parentId !== null && !work.folders.some((f) => f.id === back.parentId)) back.parentId = null;
    work.folders.splice(slot(then.folders, id, work.folders), 0, back);
    return id;
  };

  let created: string | null;
  switch (op.kind) {
    case "item": created = item(op.id, false, op.onlyMissing ?? false); break;
    case "bundle": created = reviveBundle(op.id); break;
    case "folder": created = reviveFolder(op.id); break;
    case "saved":
      switch (op.target.kind) {
        case "repo": work.title = then.title; created = null; break;
        case "folder": created = folder(op.target.id); break;
        case "bundle": created = savedBundle(op.target.id); break;
        case "bundle_order": created = order(op.target.id); break;
        case "item": created = item(op.target.id, true); break;
      }
  }
  for (const b of work.bundles) recount(b);
  return created;
}

/** 이력의 첫 저장 지점들을 시드에서 만든다. `nextPointId`가 ID를 붙인다 */
export function seedHistory(points: SeedPoint[], nextPointId: () => string): HistoryState {
  return {
    points: points.map((p) => ({ id: nextPointId(), time: p.time, message: p.message, content: copyContent(p.content) })),
    unreadable: new Set(),
  };
}
