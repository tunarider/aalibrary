// 가짜 백엔드의 편집과 변경 목록. 규칙은 crates/aa-app의 edit.rs, pending.rs와 같다.
import type { AppError, BundleInfo, ChangeView, CopyDest, CopySource, EditOp, EntryView, FolderInfo, Summary } from "./types";

export interface MockBundle { info: BundleInfo; entries: EntryView[] }
/** 저장소 한 곳의 내용. 저장된 상태와 지금 상태, 실행 취소 목록이 모두 이 모양이다 */
export interface Content { title: string; folders: FolderInfo[]; bundles: MockBundle[] }

export const MAX_UNDO = 100;

export const copyContent = (c: Content): Content => structuredClone(c);

/** 폴더, 묶음, 항목의 순서까지 같은 내용인가. 폴더와 묶음의 나열 순서는 보지 않는다 */
export function sameContent(a: Content, b: Content): boolean {
  const byId = <T,>(xs: T[], id: (x: T) => string) => [...xs].sort((p, q) => (id(p) < id(q) ? -1 : id(p) > id(q) ? 1 : 0));
  const norm = (c: Content) => ({
    title: c.title,
    folders: byId(c.folders, (f) => f.id),
    bundles: byId(c.bundles, (x) => x.info.id),
  });
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}

/** 코드 포인트순 비교. UTF-8 바이트순(SQLite의 기본 비교)과 같다. 같으면 0 */
export function cmpCodePoint(a: string, b: string): number {
  const x = Array.from(a);
  const y = Array.from(b);
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = x[i].codePointAt(0)! - y[i].codePointAt(0)!;
    if (d !== 0) return d;
  }
  return x.length - y.length;
}

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const invalidName = (): AppError => ({ code: "invalid_name" });

/** 앞뒤 공백을 떼고, 비었거나 제어 문자(줄바꿈 포함)가 있으면 거절한다 */
export function cleanName(input: string): string {
  const s = input.trim();
  if (s === "" || CONTROL.test(s)) throw invalidName();
  return s;
}
/** AA의 제목: 다듬은 뒤 비면 제목 없음 */
function aaTitle(title: string | null): string | null {
  return title === null || title.trim() === "" ? null : cleanName(title);
}
const normalizeBody = (body: string): string => body.replace(/\r\n/g, "\n").replace(/\r/g, "\n");

/** 편집 하나를 `c`(복사본)에 적용한다. 새로 만든 ID가 있으면 돌려준다. 실패하면 `c`는 버려야 한다 */
export function applyEdit(key: string, c: Content, op: EditOp, nextId: () => string): string | null {
  const unknownFolder = (folder: string): AppError => ({ code: "unknown_folder", key, folder });
  const unknownBundle = (bundle: string): AppError => ({ code: "unknown_bundle", key, bundle });
  const unknownEntry = (bundle: string, entry: string): AppError => ({ code: "unknown_entry", key, bundle, entry });
  const folder = (id: string): FolderInfo => c.folders.find((f) => f.id === id) ?? ((): never => { throw unknownFolder(id); })();
  const bundle = (id: string): MockBundle => c.bundles.find((b) => b.info.id === id) ?? ((): never => { throw unknownBundle(id); })();
  const checkFolder = (id: string | null) => { if (id !== null) folder(id); };
  const freshId = (): string => {
    for (;;) {
      const id = nextId();
      const used = c.folders.some((f) => f.id === id) || c.bundles.some((b) => b.info.id === id || b.entries.some((e) => e.id === id));
      if (!used) return id;
    }
  };
  const subtree = (root: string): string[] => {
    const out = [root];
    for (let i = 0; i < out.length; i++)
      for (const f of c.folders) if (f.parentId === out[i] && !out.includes(f.id)) out.push(f.id);
    return out;
  };
  const recount = (b: MockBundle) => { b.info.aaCount = b.entries.filter((e) => e.kind === "aa").length; };
  const slotAfter = (b: MockBundle, after: string | null): number => {
    if (after === null) return b.entries.length;
    const i = b.entries.findIndex((e) => e.id === after);
    if (i < 0) throw unknownEntry(b.info.id, after);
    return i + 1;
  };

  switch (op.op) {
    case "set_repo_title":
      c.title = cleanName(op.title);
      return null;
    case "create_folder": {
      const name = cleanName(op.name);
      checkFolder(op.parent);
      const id = freshId();
      c.folders.push({ id, name, parentId: op.parent });
      return id;
    }
    case "rename_folder": {
      const name = cleanName(op.name);
      folder(op.id).name = name;
      return null;
    }
    case "move_folder": {
      const f = folder(op.id);
      checkFolder(op.parent);
      if (op.parent !== null && subtree(op.id).includes(op.parent)) throw { code: "folder_cycle" } satisfies AppError;
      f.parentId = op.parent;
      return null;
    }
    case "delete_folder": {
      folder(op.id);
      const doomed = subtree(op.id);
      c.bundles = c.bundles.filter((b) => b.info.parentId === null || !doomed.includes(b.info.parentId));
      c.folders = c.folders.filter((f) => !doomed.includes(f.id));
      return null;
    }
    case "create_bundle": {
      const title = cleanName(op.title);
      checkFolder(op.parent);
      const id = freshId();
      c.bundles.push({ info: { id, title, parentId: op.parent, tags: [], source: null, aaCount: 0 }, entries: [] });
      return id;
    }
    case "rename_bundle": {
      const b = bundle(op.id);
      b.info.title = cleanName(op.title);
      return null;
    }
    case "move_bundle": {
      const b = bundle(op.id);
      checkFolder(op.parent);
      b.info.parentId = op.parent;
      return null;
    }
    case "delete_bundle": {
      const b = bundle(op.id);
      c.bundles.splice(c.bundles.indexOf(b), 1);
      return null;
    }
    case "add_aa": {
      const b = bundle(op.bundle);
      const title = aaTitle(op.title);
      const at = slotAfter(b, op.after);
      const id = freshId();
      b.entries.splice(at, 0, { kind: "aa", id, title, tags: [], body: normalizeBody(op.body) });
      recount(b);
      return id;
    }
    case "add_section": {
      const b = bundle(op.bundle);
      const title = cleanName(op.title);
      const at = slotAfter(b, op.after);
      const id = freshId();
      b.entries.splice(at, 0, { kind: "section", id, title });
      return id;
    }
    case "set_entry_title": {
      const b = bundle(op.bundle);
      const e = b.entries.find((x) => x.id === op.id);
      if (!e) throw unknownEntry(op.bundle, op.id);
      if (e.kind === "aa") e.title = aaTitle(op.title);
      else e.title = cleanName(op.title ?? "");
      return null;
    }
    case "set_body": {
      const b = bundle(op.bundle);
      const e = b.entries.find((x) => x.id === op.id);
      if (!e || e.kind !== "aa") throw unknownEntry(op.bundle, op.id);
      e.body = normalizeBody(op.body);
      return null;
    }
    case "delete_entries": {
      const b = bundle(op.bundle);
      const missing = op.ids.find((i) => !b.entries.some((e) => e.id === i));
      if (missing !== undefined) throw unknownEntry(op.bundle, missing);
      b.entries = b.entries.filter((e) => !op.ids.includes(e.id));
      recount(b);
      return null;
    }
    case "move_entries": {
      const src = bundle(op.from);
      const dst = bundle(op.to);
      const missing = op.ids.find((i) => !src.entries.some((e) => e.id === i));
      if (missing !== undefined) throw unknownEntry(op.from, missing);
      if (op.before !== null && !dst.entries.some((e) => e.id === op.before)) throw unknownEntry(op.to, op.before);
      if (op.ids.length === 0) return null;
      const moving = (e: EntryView) => op.ids.includes(e.id);
      // 옮길 항목은 지금의 순서대로, 놓을 자리는 옮기는 것을 뺀 목록에서 찾는다
      const moved = src.entries.filter(moving);
      const dstRest = dst.entries.filter((e) => !moving(e));
      let slot = dstRest.length;
      if (op.before !== null) {
        // before가 옮기는 것이면 그 뒤에서 처음 남는 항목 앞이 자리다
        const start = dst.entries.findIndex((e) => e.id === op.before);
        const next = dst.entries.slice(start).find((e) => !moving(e));
        if (next) slot = dstRest.findIndex((e) => e.id === next.id);
      }
      const srcRest = src.entries.filter((e) => !moving(e));
      dstRest.splice(slot, 0, ...moved);
      if (src !== dst) src.entries = srcRest;
      dst.entries = dstRest;
      recount(src);
      recount(dst);
      return null;
    }
  }
}

/**
 * 복사 하나를 `work`(받는 쪽의 복사본)에 적용한다. 규칙은 crates/aa-app의 copy.rs와 같다.
 * `src`는 주는 쪽의 지금 상태이고 `work`와 같은 데이터면 안 된다. `credit`은 묶음에 적을 출처(없으면 null).
 * 실패하면 `work`는 버려야 한다. 원본 쪽 오류는 `fromKey`, 놓을 곳 쪽 오류는 `toKey`를 단다.
 */
export function applyCopy(
  fromKey: string, src: Content, toKey: string, work: Content,
  source: CopySource, dest: CopyDest, credit: string | null, nextId: () => string,
): { created: string[]; bundles: { from: string; to: string }[] } {
  // 놓을 곳의 종류가 맞는지, 이름이 쓸 만한지부터 본다
  let rename: string | null = null;
  if (source.kind === "entries") {
    if (dest.kind !== "bundle") throw { code: "bad_destination" } satisfies AppError;
  } else {
    if (dest.kind !== "folder") throw { code: "bad_destination" } satisfies AppError;
    rename = dest.name === null ? null : cleanName(dest.name);
  }

  // 원본은 받는 쪽을 고치기 전에 모두 읽는다
  const srcBundle = (id: string): MockBundle =>
    src.bundles.find((b) => b.info.id === id) ?? ((): never => { throw { code: "unknown_bundle", key: fromKey, bundle: id } satisfies AppError; })();
  let folders: FolderInfo[] = [];
  let bundles: MockBundle[] = [];
  let entries: EntryView[] = [];
  if (source.kind === "bundle") {
    bundles = [srcBundle(source.id)];
  } else if (source.kind === "entries") {
    const b = srcBundle(source.bundle);
    const missing = source.ids.find((i) => !b.entries.some((e) => e.id === i));
    if (missing !== undefined) throw { code: "unknown_entry", key: fromKey, bundle: source.bundle, entry: missing } satisfies AppError;
    entries = b.entries.filter((e) => source.ids.includes(e.id));
  } else {
    const top = src.folders.find((f) => f.id === source.id);
    if (!top) throw { code: "unknown_folder", key: fromKey, folder: source.id } satisfies AppError;
    // 맨 위 폴더가 먼저고 부모는 항상 자식보다 앞에 온다
    folders = [top];
    for (let i = 0; i < folders.length; i++)
      for (const f of src.folders) if (f.parentId === folders[i].id && !folders.includes(f)) folders.push(f);
    for (const f of folders)
      bundles.push(...src.bundles.filter((b) => b.info.parentId === f.id)
        .sort((a, b) => cmpCodePoint(a.info.title, b.info.title) || cmpCodePoint(a.info.id, b.info.id)));
  }

  const used = new Set<string>([
    ...work.folders.map((f) => f.id),
    ...work.bundles.flatMap((b) => [b.info.id, ...b.entries.map((e) => e.id)]),
  ]);
  const fresh = (): string => {
    for (;;) {
      const id = nextId();
      if (!used.has(id)) { used.add(id); return id; }
    }
  };
  const checkFolder = (id: string | null) => {
    if (id !== null && !work.folders.some((f) => f.id === id)) throw { code: "unknown_folder", key: toKey, folder: id } satisfies AppError;
  };
  const copyEntry = (e: EntryView): EntryView => ({ ...structuredClone(e), id: fresh() });
  const placeBundle = (b: MockBundle, parentId: string | null, title: string | null): MockBundle => {
    const entries = b.entries.map(copyEntry);
    const info: BundleInfo = {
      ...structuredClone(b.info), id: fresh(), parentId, title: title ?? b.info.title,
      source: b.info.source ?? credit, aaCount: entries.filter((e) => e.kind === "aa").length,
    };
    return { info, entries };
  };

  if (dest.kind === "folder") {
    checkFolder(dest.parent);
    const map = new Map<string, string>();
    const created: string[] = [];
    folders.forEach((f, i) => {
      const id = fresh();
      map.set(f.id, id);
      const parentId = i === 0 ? dest.parent : (f.parentId === null ? null : map.get(f.parentId) ?? null);
      work.folders.push({ ...structuredClone(f), id, parentId, name: i === 0 && rename !== null ? rename : f.name });
    });
    if (folders.length > 0) created.push(map.get(folders[0].id)!);
    const pairs: { from: string; to: string }[] = [];
    for (const b of bundles) {
      const parent = source.kind === "folder" ? map.get(b.info.parentId!) ?? null : dest.parent;
      const copy = placeBundle(b, parent, source.kind === "bundle" ? rename : null);
      work.bundles.push(copy);
      pairs.push({ from: b.info.id, to: copy.info.id });
    }
    if (source.kind === "bundle") created.push(pairs[0].to);
    return { created, bundles: pairs };
  }

  const target = work.bundles.find((b) => b.info.id === dest.bundle);
  if (!target) throw { code: "unknown_bundle", key: toKey, bundle: dest.bundle } satisfies AppError;
  let at = target.entries.length;
  if (dest.before !== null) {
    at = target.entries.findIndex((e) => e.id === dest.before);
    if (at < 0) throw { code: "unknown_entry", key: toKey, bundle: dest.bundle, entry: dest.before } satisfies AppError;
  }
  const copies = entries.map(copyEntry);
  target.entries.splice(at, 0, ...copies);
  target.info.aaCount = target.entries.filter((e) => e.kind === "aa").length;
  return { created: copies.map((e) => e.id), bundles: [] };
}

const byId = <T,>(xs: T[], id: (x: T) => string): T[] => [...xs].sort((p, q) => (id(p) < id(q) ? -1 : id(p) > id(q) ? 1 : 0));

interface Placed { bundle: string; entry: EntryView }

/** 묶음 ID순, 묶음 안에서는 위치순으로 편 항목들 */
function place(c: Content): Placed[] {
  return byId(c.bundles, (b) => b.info.id).flatMap((b) => b.entries.map((entry) => ({ bundle: b.info.id, entry })));
}

/** 제목, 없으면 본문의 비어 있지 않은 첫 줄 */
function labelOf(e: EntryView): string {
  if (e.kind === "section") return e.title;
  if (e.title) return e.title;
  return e.body.split("\n").map((l) => l.trim()).find((l) => l !== "") ?? "";
}

const sameTags = (a: string[], b: string[]) => a.length === b.length && a.every((t, i) => t === b[i]);

function entryChanged(o: EntryView, n: EntryView): boolean {
  if (o.kind === "section" || n.kind === "section") return o.title !== n.title;
  return o.title !== n.title || o.body !== n.body || !sameTags(o.tags, n.tags);
}

/** 두 상태에 다 있는 항목만 놓고 본 묶음 안의 순서가 다른가 */
function reordered(o: MockBundle, n: MockBundle): boolean {
  const inN = new Set(n.entries.map((e) => e.id));
  const inO = new Set(o.entries.map((e) => e.id));
  const a = o.entries.map((e) => e.id).filter((i) => inN.has(i));
  const b = n.entries.map((e) => e.id).filter((i) => inO.has(i));
  return a.some((id, i) => id !== b[i]);
}

/** `saved`와 `now`의 차이. 순서는 저장소, 폴더, 묶음, 항목이다 */
export function describePending(saved: Content, now: Content): { changes: ChangeView[]; summary: Summary; bundles: string[] } {
  const changes: ChangeView[] = [];
  const touched = new Set<string>();
  const summary: Summary = {
    manifestModified: false, aaAdded: 0, aaModified: 0, aaRemoved: 0, aaMoved: 0, sectionsChanged: 0,
    bundlesAdded: 0, bundlesModified: 0, bundlesRemoved: 0, foldersAdded: 0, foldersModified: 0, foldersRemoved: 0,
  };
  const touchedByMeta = new Set<string>();

  if (saved.title !== now.title) {
    changes.push({ kind: "repo_modified" });
    summary.manifestModified = true;
  }

  const of = new Map(saved.folders.map((f) => [f.id, f]));
  const nf = new Map(now.folders.map((f) => [f.id, f]));
  for (const id of [...new Set([...of.keys(), ...nf.keys()])].sort()) {
    const o = of.get(id);
    const n = nf.get(id);
    if (!o && n) { changes.push({ kind: "folder_added", id, name: n.name }); summary.foldersAdded++; }
    else if (o && !n) { changes.push({ kind: "folder_removed", id, name: o.name }); summary.foldersRemoved++; }
    else if (o && n && (o.name !== n.name || o.parentId !== n.parentId)) {
      changes.push({ kind: "folder_modified", id, name: n.name });
      summary.foldersModified++;
    }
  }

  const ob = new Map(saved.bundles.map((b) => [b.info.id, b]));
  const nb = new Map(now.bundles.map((b) => [b.info.id, b]));
  for (const id of [...new Set([...ob.keys(), ...nb.keys()])].sort()) {
    const o = ob.get(id);
    const n = nb.get(id);
    if (!o && n) { changes.push({ kind: "bundle_added", id, title: n.info.title }); summary.bundlesAdded++; touched.add(id); }
    else if (o && !n) { changes.push({ kind: "bundle_removed", id, title: o.info.title }); summary.bundlesRemoved++; }
    else if (o && n) {
      const a = o.info;
      const b = n.info;
      if (a.title !== b.title || a.parentId !== b.parentId || a.source !== b.source || !sameTags(a.tags, b.tags)) {
        changes.push({ kind: "bundle_modified", id, title: b.title });
        touched.add(id);
        touchedByMeta.add(id);
      }
      if (reordered(o, n)) {
        changes.push({ kind: "bundle_reordered", id, title: b.title });
        touched.add(id);
        touchedByMeta.add(id);
      }
    }
  }
  summary.bundlesModified = touchedByMeta.size;

  const oldItems = place(saved);
  const newItems = place(now);
  const oldAt = new Map(oldItems.map((p) => [p.entry.id, p]));
  const newAt = new Map(newItems.map((p) => [p.entry.id, p]));
  const count = (section: boolean, aa: "aaAdded" | "aaModified" | "aaRemoved" | "aaMoved") => {
    if (section) summary.sectionsChanged++;
    else summary[aa]++;
  };
  for (const p of newItems) {
    const e = p.entry;
    const prev = oldAt.get(e.id);
    const section = e.kind === "section";
    if (!prev || prev.entry.kind !== e.kind) {
      changes.push({ kind: "item_added", bundleId: p.bundle, id: e.id, label: labelOf(e), section });
      count(section, "aaAdded");
      touched.add(p.bundle);
      continue;
    }
    if (prev.bundle !== p.bundle) {
      changes.push({ kind: "item_moved", bundleId: p.bundle, id: e.id, label: labelOf(e), section });
      count(section, "aaMoved");
      touched.add(prev.bundle);
      touched.add(p.bundle);
    }
    if (entryChanged(prev.entry, e)) {
      changes.push({ kind: "item_modified", bundleId: p.bundle, id: e.id, label: labelOf(e), section });
      count(section, "aaModified");
      touched.add(p.bundle);
    }
  }
  for (const p of oldItems) {
    const next = newAt.get(p.entry.id);
    if (next && next.entry.kind === p.entry.kind) continue;
    changes.push({ kind: "item_removed", bundleId: p.bundle, id: p.entry.id, label: labelOf(p.entry), section: p.entry.kind === "section" });
    count(p.entry.kind === "section", "aaRemoved");
    touched.add(p.bundle);
  }

  return { changes, summary, bundles: [...touched].filter((id) => nb.has(id)).sort() };
}
