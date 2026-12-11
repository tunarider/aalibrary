import { isEditable as editable } from "../api/editable";
import type { CopyDest, CopySource, EditOp, RepoInfo } from "../api";

export type Carry =
  | { repoKey: string; kind: "folder" | "bundle"; id: string }
  | { repoKey: string; kind: "entries"; bundleId: string; ids: string[] };
/** 끌어서 순서를 바꾸는 저장소 줄 */
export type RepoCarry = { repoKey: string; kind: "repo" };
/** 끌 수 있는 것: 폴더, 묶음, 항목, 그리고 저장소 줄(순서 바꾸기) */
export type DragCarry = Carry | RepoCarry;
export type Spot =
  | { repoKey: string; kind: "repo" }
  /** path: 최상위부터 이 폴더까지의 폴더 ID(자기 자신 포함) */
  | { repoKey: string; kind: "folder"; id: string; path: string[] }
  /** parentId: 이 묶음이 든 폴더. path: 최상위부터 그 폴더까지 */
  | { repoKey: string; kind: "bundle"; id: string; parentId: string | null; path: string[] }
  /** nextId: 같은 묶음에서 이 항목 바로 다음 항목(마지막이면 null) */
  | { repoKey: string; kind: "entry"; bundleId: string; id: string; nextId: string | null };
/** drag: 끌어 놓기. copy: 복사한 것을 붙여넣기 또는 담기. cut: 잘라낸 것을 붙여넣기 또는 옮기기 */
export type How = "drag" | "copy" | "cut";
export type Plan =
  | { effect: "move"; repoKey: string; op: EditOp }
  | { effect: "copy"; from: string; source: CopySource; to: string; dest: CopyDest; thenDelete: EditOp | null }
  /** 저장소 목록에서 key를 before의 앞으로(null이면 맨 끝으로) 옮긴다 */
  | { effect: "reorder"; key: string; before: string | null };
export type Refusal = "read_only" | "wrong_place" | "into_itself";

export const isPlan = (p: Plan | Refusal): p is Plan => typeof p !== "string";

/** 놓는 곳이 정해 주는 목적지. 폴더나 묶음은 들어갈 폴더, 항목은 들어갈 묶음과 그 앞 항목 */
type Target =
  | { kind: "folder"; parent: string | null; /** 놓는 곳까지의 폴더 사슬 */ path: string[] }
  | { kind: "bundle"; bundle: string; before: string | null };

function targetOf(carry: Carry, spot: Spot, how: How): Target | "wrong_place" {
  if (carry.kind === "entries") {
    if (spot.kind === "bundle") return { kind: "bundle", bundle: spot.id, before: null };
    if (spot.kind === "entry") return { kind: "bundle", bundle: spot.bundleId, before: how === "drag" ? spot.id : spot.nextId };
    return "wrong_place";
  }
  switch (spot.kind) {
    case "repo": return { kind: "folder", parent: null, path: [] };
    case "folder": return { kind: "folder", parent: spot.id, path: spot.path };
    case "bundle": return how === "drag" ? "wrong_place" : { kind: "folder", parent: spot.parentId, path: spot.path };
    default: return "wrong_place";
  }
}

const sourceOf = (c: Carry): CopySource =>
  c.kind === "entries" ? { kind: "entries", bundle: c.bundleId, ids: c.ids } : { kind: c.kind, id: c.id };

/** 원본을 지우는 편집 */
const deleteOf = (c: Carry): EditOp =>
  c.kind === "entries" ? { op: "delete_entries", bundle: c.bundleId, ids: c.ids }
  : c.kind === "folder" ? { op: "delete_folder", id: c.id }
  : { op: "delete_bundle", id: c.id };

/** 같은 저장소 안에서 옮기는 편집 */
const moveOf = (c: Carry, t: Target): EditOp =>
  c.kind === "entries"
    ? { op: "move_entries", from: c.bundleId, ids: c.ids, to: (t as { bundle: string }).bundle, before: (t as { before: string | null }).before }
    : c.kind === "folder"
      ? { op: "move_folder", id: c.id, parent: (t as { parent: string | null }).parent }
      : { op: "move_bundle", id: c.id, parent: (t as { parent: string | null }).parent };

/** 끌어 놓기나 붙여넣기가 무엇을 하는지(또는 왜 안 되는지) 정한다. 이름은 여기서 정하지 않는다(dest.name은 null) */
export function planTransfer(carry: Carry, spot: Spot, how: How, repos: RepoInfo[]): Plan | Refusal {
  const find = (key: string) => repos.find((r) => r.key === key);
  if (!editable(find(spot.repoKey))) return "read_only";
  const target = targetOf(carry, spot, how);
  if (target === "wrong_place") return "wrong_place";

  const same = carry.repoKey === spot.repoKey;
  const moves = how !== "copy" && same; // 같은 저장소의 drag, cut은 원본이 옮겨 간다
  // 원본을 건드리는 경우(옮기기, 저장소를 넘는 잘라내기)는 주는 저장소도 고칠 수 있어야 한다
  if ((moves || how === "cut") && !editable(find(carry.repoKey))) return "read_only";

  if (moves) {
    if (carry.kind === "folder" && target.kind === "folder" && target.path.includes(carry.id)) return "into_itself";
    return { effect: "move", repoKey: carry.repoKey, op: moveOf(carry, target) };
  }

  const dest: CopyDest = target.kind === "folder"
    ? { kind: "folder", parent: target.parent, name: null }
    : { kind: "bundle", bundle: target.bundle, before: target.before };
  return {
    effect: "copy", from: carry.repoKey, source: sourceOf(carry), to: spot.repoKey, dest,
    thenDelete: how === "cut" ? deleteOf(carry) : null,
  };
}

/** 끌어 놓기의 판단. 저장소 줄은 다른 저장소 줄 위에만 놓을 수 있고, 위로 끌면 그 줄의 앞, 아래로 끌면 그 줄의 뒤로 간다 */
export function planDrag(carry: DragCarry, spot: Spot, repos: RepoInfo[]): Plan | Refusal {
  if (carry.kind !== "repo") return planTransfer(carry, spot, "drag", repos);
  if (spot.kind !== "repo" || spot.repoKey === carry.repoKey) return "wrong_place";
  const keys = repos.map((r) => r.key);
  const from = keys.indexOf(carry.repoKey);
  const to = keys.indexOf(spot.repoKey);
  if (from < 0 || to < 0) return "wrong_place";
  return { effect: "reorder", key: carry.repoKey, before: from < to ? (keys[to + 1] ?? null) : spot.repoKey };
}

/** 같은 이름이 있으면 "이름 사본", "이름 사본 2"… 없으면 name 그대로. 대소문자를 가린다 */
export function copyName(name: string, siblings: string[], suffix: string): string {
  const taken = new Set(siblings);
  if (!taken.has(name)) return name;
  const first = `${name} ${suffix}`;
  if (!taken.has(first)) return first;
  for (let n = 2; ; n++) {
    const candidate = `${first} ${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}
