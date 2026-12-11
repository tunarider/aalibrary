// 복사, 잘라내기, 붙여넣기와 위아래로 옮기기의 판단과 실행. registry.ts의 동작이 이것을 쓴다
import { api, isAppError } from "../api";
import type { AppError } from "../api";
import { t } from "../i18n";
import { aaLabel, bundleNodeId, flatten } from "../nav/treeModel";
import { useTreeData } from "../nav/useTreeData";
import { isEditable, useEdits } from "../state/edits";
import { useClipboard } from "../state/clipboard";
import { useLibrary } from "../state/library";
import { useUi, type Selection } from "../state/ui";
import { isPlan, planTransfer, type Carry, type Spot } from "../transfer/plan";
import { runTransfer } from "../transfer/run";

/** 대상 줄을 든 것으로. 저장소 줄은 null */
export function carryOf(target: Selection): Carry | null {
  switch (target.kind) {
    case "repo": return null;
    case "folder":
    case "bundle": return { repoKey: target.repoKey, kind: target.kind, id: target.id };
    case "aa": return target.bundleId ? { repoKey: target.repoKey, kind: "entries", bundleId: target.bundleId, ids: [target.id] } : null;
  }
}

/** 읽어 둔 트리의 보이는 줄들 */
function treeRows() {
  const { expanded, children, items, failed } = useTreeData.getState();
  return flatten({ repos: useLibrary.getState().repos, expanded, children, items, failed });
}

/** 한 묶음의 항목 ID를 차례대로(구획 포함). 읽어 둔 묶음, 없으면 트리가 읽어 둔 항목에서 찾는다. 모르면 null */
function entryIdsOf(repoKey: string, bundleId: string): string[] | null {
  const view = useLibrary.getState().bundles[`${repoKey}:${bundleId}`];
  if (view) return view.entries.map((e) => e.id);
  return useTreeData.getState().items.get(bundleNodeId(repoKey, bundleId))?.map((i) => i.id) ?? null;
}

/** 대상 줄을 놓는 곳으로. 읽어 둔 트리와 묶음에서 path, parentId, nextId를 채운다. 알 수 없으면 null */
export function spotOf(target: Selection): Spot | null {
  const { repoKey } = target;
  switch (target.kind) {
    case "repo": return { repoKey, kind: "repo" };
    case "folder": {
      const row = treeRows().find((r) => r.type === "folder" && r.repoKey === repoKey && r.folder.id === target.id);
      return row?.type === "folder" ? { repoKey, kind: "folder", id: target.id, path: row.path } : null;
    }
    case "bundle": {
      const row = treeRows().find((r) => r.type === "bundle" && r.repoKey === repoKey && r.bundle.id === target.id);
      if (row?.type === "bundle") return { repoKey, kind: "bundle", id: target.id, parentId: row.path[row.path.length - 1] ?? null, path: row.path };
      const view = useLibrary.getState().bundles[`${repoKey}:${target.id}`];
      if (!view) return null;
      return { repoKey, kind: "bundle", id: target.id, parentId: view.info.parentId, path: view.folders.map((f) => f.id) };
    }
    case "aa": {
      if (!target.bundleId) return null;
      const ids = entryIdsOf(repoKey, target.bundleId);
      const at = ids?.indexOf(target.id) ?? -1;
      if (!ids || at < 0) return null;
      return { repoKey, kind: "entry", bundleId: target.bundleId, id: target.id, nextId: ids[at + 1] ?? null };
    }
  }
}

const repoOf = (repoKey: string) => useLibrary.getState().repos.find((r) => r.key === repoKey);

export const canCopy = (target: Selection | null): boolean => target !== null && carryOf(target) !== null;
export const canCut = (target: Selection | null): boolean => canCopy(target) && isEditable(repoOf(target!.repoKey));

export function copyItem(target: Selection, cut: boolean): void {
  const carry = carryOf(target);
  if (!carry) return;
  if (cut) useClipboard.getState().cut(carry);
  else useClipboard.getState().copy(carry);
}

/** 붙여넣을 수 있는가: 담아 둔 것이 있고 그 자리에 놓을 수 있다 */
export function canPaste(target: Selection | null): boolean {
  const clip = useClipboard.getState().clip;
  if (!clip || !target) return false;
  const spot = spotOf(target);
  if (!spot) return false;
  return isPlan(planTransfer(clip.carry, spot, clip.cut ? "cut" : "copy", useLibrary.getState().repos));
}

/** 오류가 담아 둔 것 자체가 사라졌다고 말하는가. 놓을 곳이 사라진 오류는 아니다 */
function goneClip(e: AppError, carry: Carry): boolean {
  switch (e.code) {
    case "unknown_repo": return e.key === carry.repoKey;
    case "unknown_folder": return e.key === carry.repoKey && carry.kind === "folder" && e.folder === carry.id;
    case "unknown_bundle":
      return e.key === carry.repoKey && e.bundle === (carry.kind === "entries" ? carry.bundleId : carry.kind === "bundle" ? carry.id : null);
    case "unknown_entry": return e.key === carry.repoKey && carry.kind === "entries" && e.bundle === carry.bundleId && carry.ids.includes(e.entry);
    default: return false;
  }
}

export async function pasteInto(target: Selection): Promise<void> {
  const clip = useClipboard.getState().clip;
  let spot = spotOf(target);
  if (!clip || !spot) return;
  // 항목 뒤에 붙일 때 바로 다음 항목은 늦지 않게 새로 읽은 것으로 정한다
  if (spot.kind === "entry") {
    await useEdits.getState().idle(spot.repoKey);
    const entry = spot;
    const view = await api.bundle(entry.repoKey, entry.bundleId);
    const at = view.entries.findIndex((e) => e.id === entry.id);
    if (at >= 0) spot = { ...entry, nextId: view.entries[at + 1]?.id ?? null };
  }
  const plan = planTransfer(clip.carry, spot, clip.cut ? "cut" : "copy", useLibrary.getState().repos);
  if (!isPlan(plan)) return;
  try {
    await runTransfer(plan);
  } catch (e) {
    if (isAppError(e) && goneClip(e, clip.carry)) useClipboard.getState().clear();
    throw e;
  }
  if (clip.cut && useClipboard.getState().clip === clip) useClipboard.getState().clear();
}

type Dir = "up" | "down";

/** 위아래로 옮길 수 있는 AA인가: 고칠 수 있는 묶음의 AA이고 그 방향에 항목이 있다(구획도 한 칸으로 센다) */
export function canMoveEntry(target: Selection | null, dir: Dir): boolean {
  if (target?.kind !== "aa" || !target.bundleId || !isEditable(repoOf(target.repoKey))) return false;
  const ids = entryIdsOf(target.repoKey, target.bundleId);
  const at = ids?.indexOf(target.id) ?? -1;
  if (!ids || at < 0) return false;
  return dir === "up" ? at > 0 : at < ids.length - 1;
}

export async function moveEntry(target: Selection, dir: Dir): Promise<void> {
  const { repoKey, bundleId } = target;
  if (target.kind !== "aa" || !bundleId) return;
  // 앞서 보낸 편집이 끝난 뒤의 순서로 정한다
  await useEdits.getState().idle(repoKey);
  const ids = (await api.bundle(repoKey, bundleId)).entries.map((e) => e.id);
  const at = ids.indexOf(target.id);
  if (at < 0 || (dir === "up" ? at === 0 : at === ids.length - 1)) return;
  const before = dir === "up" ? ids[at - 1] : (ids[at + 2] ?? null);
  const out = await useEdits.getState().apply(repoKey, { op: "move_entries", from: bundleId, ids: [target.id], to: bundleId, before });
  if (!out.changed) return;
  // 옮긴 AA가 계속 고른 것이고 판으로 스크롤한다
  const ui = useUi.getState();
  ui.select(target);
  ui.requestAaFocus({ repoKey, id: target.id });
}

/** 담기와 옮기기의 대화상자를 열 수 있는가: 담기는 고칠 수 있는 저장소가 하나라도 있을 때 */
export const canPlaceInto = (target: Selection | null): boolean =>
  canCopy(target) && useLibrary.getState().repos.some((r) => isEditable(r));
/** 옮기기는 든 것의 저장소를 고칠 수 있을 때 */
export const canMoveTo = (target: Selection | null): boolean => canCut(target);

/** 대화상자 머리에 쓸 이름. 트리 줄의 이름과 같은 규칙: 폴더 이름, 묶음 제목, AA 제목 또는 본문의 첫 줄 */
async function labelOf(target: Selection, aaBody: string | null): Promise<string> {
  const { repoKey } = target;
  if (target.kind === "folder") {
    const chain = await api.folder(repoKey, target.id);
    return chain[chain.length - 1]?.name ?? "";
  }
  if (target.kind === "bundle") {
    return (useLibrary.getState().bundles[`${repoKey}:${target.id}`] ?? (await api.bundle(repoKey, target.id))).info.title;
  }
  const entry = (useLibrary.getState().bundles[`${repoKey}:${target.bundleId}`] ?? (await api.bundle(repoKey, target.bundleId ?? ""))).entries
    .find((e) => e.kind === "aa" && e.id === target.id);
  const title = entry?.kind === "aa" ? entry.title : null;
  return aaLabel(title, aaBody ?? (entry?.kind === "aa" ? entry.body : ""), t("tree.untitled"));
}

/** 놓을 곳을 고르는 대화상자를 연다 */
export async function openPlaceDialog(target: Selection, aaBody: string | null, mode: "copy" | "move"): Promise<void> {
  const carry = carryOf(target);
  if (!carry) return;
  const label = await labelOf(target, aaBody);
  useUi.getState().openDialog({ kind: "place", carry, label, mode });
}
