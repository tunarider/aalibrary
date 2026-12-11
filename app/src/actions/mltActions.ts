// MLT 가져오기와 내보내기 동작의 판단과 실행. registry.ts의 동작이 이것을 쓴다
import { api } from "../api";
import type { ExportSource } from "../api";
import { useLibrary } from "../state/library";
import { isEditable } from "../state/edits";
import { useUi, type Selection } from "../state/ui";

const repoOf = (repoKey: string) => useLibrary.getState().repos.find((r) => r.key === repoKey);

/** 묶음의 정보. 읽어 둔 것이 있으면 그것을 쓴다 */
async function bundleInfoOf(repoKey: string, id: string) {
  return (useLibrary.getState().bundles[`${repoKey}:${id}`] ?? (await api.bundle(repoKey, id))).info;
}

/** 대상이 가리키는 묶음의 ID. 묶음 줄과 AA 줄만 있다 */
const bundleIdOf = (t: Selection): string | null =>
  t.kind === "bundle" ? t.id : t.kind === "aa" ? (t.bundleId ?? null) : null;

/** 가져오기: 고칠 수 있는 저장소의 저장소, 폴더, 묶음, AA(묶음을 알 때) */
export function canImportMlt(target: Selection | null): boolean {
  if (!target || !isEditable(repoOf(target.repoKey))) return false;
  return target.kind !== "aa" || !!target.bundleId;
}

/** 내보내기: 저장소, 폴더, 묶음, AA(그 묶음). 구독 저장소도 된다 */
export function canExportMlt(target: Selection | null): boolean {
  return target !== null && (target.kind !== "aa" || !!target.bundleId);
}

/** 받는 자리: 저장소는 최상위, 폴더는 그 폴더, 묶음이나 AA는 그 묶음이 있는 폴더 */
async function receivingFolder(target: Selection): Promise<string | null> {
  if (target.kind === "repo") return null;
  if (target.kind === "folder") return target.id;
  const id = bundleIdOf(target);
  return id === null ? null : (await bundleInfoOf(target.repoKey, id)).parentId;
}

/** 고르기 창을 띄우고 경로를 얻으면 가져오기 대화상자를 연다. 취소하면 아무 일도 없다 */
export async function startImportMlt(target: Selection, mode: "files" | "folder"): Promise<void> {
  const paths = mode === "files" ? await api.pickMltFiles() : await api.pickFolder().then((p) => (p === null ? null : [p]));
  if (paths === null || paths.length === 0) return;
  const parent = await receivingFolder(target);
  useUi.getState().openDialog({ kind: "importMlt", repoKey: target.repoKey, parent, paths });
}

/** 내보낼 것과 그 이름으로 내보내기 대화상자를 연다 */
export async function startExportMlt(target: Selection): Promise<void> {
  const { repoKey } = target;
  let source: ExportSource;
  let name: string;
  const bundleId = bundleIdOf(target);
  if (bundleId !== null) {
    source = { kind: "bundle", id: bundleId };
    name = (await bundleInfoOf(repoKey, bundleId)).title;
  } else if (target.kind === "folder") {
    source = { kind: "folder", id: target.id };
    name = (await api.folder(repoKey, target.id)).slice(-1)[0]?.name ?? "";
  } else {
    source = { kind: "repo" };
    name = repoOf(repoKey)?.title ?? repoKey;
  }
  useUi.getState().openDialog({ kind: "exportMlt", repoKey, source, name });
}
