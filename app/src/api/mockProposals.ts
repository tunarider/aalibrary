// 가짜 백엔드의 제안: 세 모습 합치기, 검토, 제안의 제목. 규칙은 crates/aa-merge와 crates/aa-app의 inbox.rs, outbox.rs와 같다.
import { copyContent, type Content, type MockBundle } from "./mockEdit";
import type {
  ChangeView, Choice, ChoiceKey, ConflictView, EntryView, FolderInfo, Incoming, Located, Resolution, ReviewConflict, ReviewGroup,
} from "./types";

/** 받은 제안 하나와 그 내용. `base`는 제안이 갈라진 기본 브랜치의 모습이다 */
export interface MockIncoming extends Incoming { base: Content; content: Content }

/** 제안의 제목이 비었을 때 */
export const DEFAULT_PROPOSAL_TITLE = "AA 서고에서 보낸 제안";

/** 보낼 제안의 제목: 다듬은 메시지의 첫 줄을 72자까지 */
export function proposalTitle(message: string): string {
  const first = (message.trim().split("\n")[0] ?? "").trim();
  return first === "" ? DEFAULT_PROPOSAL_TITLE : Array.from(first).slice(0, 72).join("");
}

const BODY: Resolution[] = ["keep_both", "published", "other"];
const EXISTENCE: Resolution[] = ["keep", "delete"];
const EITHER: Resolution[] = ["published", "other"];

export interface Merged { content: Content; conflicts: ReviewConflict[] }

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
export const sameKey = (a: ChoiceKey, b: ChoiceKey): boolean =>
  a.target === b.target && a.id === b.id && a.field === b.field && (a.extra ?? null) === (b.extra ?? null);
/** 둘 다 남길 때 생기는 사본의 ID. 같은 겹침이면 같은 ID다(검토와 수락이 같은 결과를 낸다) */
const cloneId = (id: string): string => `${id.slice(0, 6)}copy`;

/**
 * 세 모습을 합친다: `base`는 공통 조상, `published`는 기본 브랜치(게시된 쪽), `other`는 제안이나 브랜치.
 * 한쪽만 바꾼 것은 그 쪽을 따르고, 양쪽이 다르게 바꾼 것은 겹친 것으로 적고 고른 해결(없으면 첫째 해결)을 쓴다.
 */
export function mergeContents(base: Content, published: Content, other: Content, choices: Choice[] = []): Merged {
  const conflicts: ReviewConflict[] = [];
  const resolve = (target: ChoiceKey["target"], id: string | null, field: string, label: string | null, options: Resolution[]): Resolution => {
    const key: ChoiceKey = { target, id, field, extra: null };
    const chosen = choices.find((c) => sameKey(c, key))?.resolution;
    const resolution = chosen && options.includes(chosen) ? chosen : options[0];
    conflicts.push({ ...key, label, resolution, options });
    return resolution;
  };
  /** 한 값의 세 모습. 양쪽이 다르게 바꿨으면 `onBoth` */
  const three = <T>(b: T, p: T, o: T, onBoth: () => T): T => (same(p, o) || same(b, o) ? p : same(b, p) ? o : onBoth());

  const title = three(base.title, published.title, other.title, () =>
    resolve("manifest", null, "title", null, EITHER) === "other" ? other.title : published.title);

  const folders = mergeById(base.folders, published.folders, other.folders, (f) => f.id, (b, p, o) => {
    if (p && o) return three(b, p, o, () => (resolve("folder", p.id, "name", p.name, EITHER) === "other" ? o : p));
    const kept = (p ?? o)!;
    return resolve("folder", kept.id, "existence", kept.name, EXISTENCE) === "keep" ? kept : undefined;
  });

  const bundles = mergeById(base.bundles, published.bundles, other.bundles, (x) => x.info.id, (b, p, o) => {
    if (p && o) return mergeBundle(b, p, o, resolve, three);
    const kept = (p ?? o)!;
    return resolve("bundle", kept.info.id, "existence", kept.info.title, EXISTENCE) === "keep" ? kept : undefined;
  });
  return { content: copyContent({ title, folders, bundles }), conflicts };
}

type Resolve = (target: ChoiceKey["target"], id: string | null, field: string, label: string | null, options: Resolution[]) => Resolution;
type Three = <T>(b: T, p: T, o: T, onBoth: () => T) => T;

/**
 * ID로 맞춰 합친다. 게시된 쪽의 순서를 따르고 다른 쪽에만 새로 생긴 것은 다른 쪽의 앞 이웃 뒤에 둔다.
 * 한쪽에서 지웠고 다른 쪽은 그대로면 지운다. 한쪽에서 지웠는데 다른 쪽이 바꿨으면 `pick`이 정한다(`p`나 `o` 중 하나가 없다).
 */
function mergeById<T>(
  base: T[], published: T[], other: T[], idOf: (x: T) => string,
  pick: (b: T | undefined, p: T | undefined, o: T | undefined) => T | undefined,
): T[] {
  const b = new Map(base.map((x) => [idOf(x), x]));
  const p = new Map(published.map((x) => [idOf(x), x]));
  const o = new Map(other.map((x) => [idOf(x), x]));
  const order = published.map(idOf);
  // 다른 쪽에만 있는 것(새로 생겼거나 게시된 쪽이 지운 것)
  other.forEach((x, i) => {
    const id = idOf(x);
    if (p.has(id)) return;
    const prev = other.slice(0, i).reverse().map(idOf).find((q) => order.includes(q));
    order.splice(prev === undefined ? 0 : order.indexOf(prev) + 1, 0, id);
  });
  const out: T[] = [];
  for (const id of order) {
    const [bx, px, ox] = [b.get(id), p.get(id), o.get(id)];
    let r: T | undefined;
    if (px && ox) r = pick(bx, px, ox);
    else if (!bx) r = px ?? ox; // 한쪽에서 새로 생겼다
    else if (same(bx, px ?? ox)) r = undefined; // 다른 쪽이 지웠고 이쪽은 그대로다
    else r = pick(bx, px, ox);
    if (r !== undefined) out.push(r);
  }
  return out;
}

function mergeBundle(b: MockBundle | undefined, p: MockBundle, o: MockBundle, resolve: Resolve, three: Three): MockBundle {
  const meta = (x: MockBundle | undefined) => x && { title: x.info.title, parentId: x.info.parentId, tags: x.info.tags, source: x.info.source };
  const m = three(meta(b), meta(p), meta(o), () =>
    resolve("bundle", p.info.id, "title", p.info.title, EITHER) === "other" ? meta(o) : meta(p))!;
  // 둘 다 남긴 것의 사본(원래 것의 ID → 사본). 원래 것 바로 뒤에 둔다
  const clones = new Map<string, EntryView>();
  const merged = mergeById(b?.entries ?? [], p.entries, o.entries, (x) => x.id, (be, pe, oe) => {
    if (!pe || !oe) {
      const kept = (pe ?? oe)!;
      return resolve("item", kept.id, "existence", labelOf(kept), EXISTENCE) === "keep" ? kept : undefined;
    }
    if (pe.kind !== "aa" || oe.kind !== "aa" || (be && be.kind !== "aa")) {
      return three(be, pe, oe, () => (resolve("item", pe.id, "title", labelOf(pe), EITHER) === "other" ? oe : pe));
    }
    const bb = be?.kind === "aa" ? be : undefined;
    const title = three(bb?.title, pe.title, oe.title, () => (resolve("item", pe.id, "title", labelOf(pe), EITHER) === "other" ? oe.title : pe.title))!;
    const tags = three(bb?.tags, pe.tags, oe.tags, () => (resolve("item", pe.id, "tags", labelOf(pe), EITHER) === "other" ? oe.tags : pe.tags))!;
    const body = three(bb?.body, pe.body, oe.body, () => {
      const r = resolve("item", pe.id, "body", labelOf(pe), BODY);
      if (r === "keep_both") clones.set(pe.id, { ...oe, id: cloneId(oe.id) });
      return r === "other" ? oe.body : pe.body;
    })!;
    return { ...pe, title, tags, body };
  });
  const entries = merged.flatMap((e) => [e, ...(clones.has(e.id) ? [clones.get(e.id)!] : [])]);
  return {
    info: { ...p.info, ...m, aaCount: entries.filter((e) => e.kind === "aa").length },
    entries,
  };
}

/** 겹친 것의 이름: 제목, 없으면 본문의 비어 있지 않은 첫 줄 */
function labelOf(e: EntryView): string {
  if (e.kind === "section" || e.title) return e.title ?? "";
  return e.body.split("\n").find((l) => l.trim() !== "")?.trim() ?? "";
}

/** 게시 미리보기나 가져오기가 보여 줄 모양 */
export const conflictViews = (conflicts: ReviewConflict[]): ConflictView[] =>
  conflicts.map(({ target, id, label, field, resolution }) => ({ target, id, label, field, resolution }));

/** 검토에서 이 변경이 드는 무리: 묶음과 항목의 변경은 그 묶음의 ID, 저장소와 폴더의 변경은 "" */
export function changeGroup(c: ChangeView): string {
  switch (c.kind) {
    case "repo_modified": case "folder_added": case "folder_removed": case "folder_modified":
      return "";
    case "bundle_added": case "bundle_removed": case "bundle_modified": case "bundle_reordered":
      return c.id;
    default:
      return c.bundleId;
  }
}

/** 변경을 묶음마다 센다. 폴더 경로순, 그 안에서 묶음 제목순 */
export function reviewGroups(changes: ChangeView[], before: Content, after: Content): ReviewGroup[] {
  const counts = new Map<string, number>();
  for (const c of changes) counts.set(changeGroup(c), (counts.get(changeGroup(c)) ?? 0) + 1);
  const bundles = new Map([...before.bundles, ...after.bundles].map((b) => [b.info.id, b]));
  const folders = new Map<string, FolderInfo>([...before.folders, ...after.folders].map((f) => [f.id, f]));
  const pathOf = (parent: string | null): string[] => {
    const out: string[] = [];
    for (let cur = parent, guard = 0; cur && guard < 1000; guard++) {
      const f = folders.get(cur);
      if (!f) break;
      out.unshift(f.name);
      cur = f.parentId;
    }
    return out;
  };
  const groups = [...counts].map(([id, count]) => {
    const b = bundles.get(id);
    return { id, title: b?.info.title ?? "", path: b ? pathOf(b.info.parentId) : [], count };
  });
  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return groups.sort((a, b) => cmp(JSON.stringify(a.path), JSON.stringify(b.path)) || cmp(a.title, b.title) || cmp(a.id, b.id));
}

/** 그 모습에서 항목을 찾는다. `bundle`에서 먼저 찾고 없으면 다른 묶음에서 */
export function locate(c: Content, bundle: string, id: string): Located | null {
  const order = [...c.bundles.filter((b) => b.info.id === bundle), ...c.bundles.filter((b) => b.info.id !== bundle)];
  for (const b of order) {
    const entry = b.entries.find((e) => e.id === id);
    if (entry) return { bundleId: b.info.id, bundleTitle: b.info.title, entry };
  }
  return null;
}
