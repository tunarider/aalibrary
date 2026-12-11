// 동작은 여기 한 곳에 정의하고, 메뉴와 버튼과 우클릭 메뉴가 같은 정의를 쓴다(설계 8.5절).
import { api } from "../api";
import type { BundleInfo, RepoInfo } from "../api";
import { errorDetail, errorMessage } from "../api/errors";
import { t, type MessageKey } from "../i18n";
import type { OpenTarget } from "../nav/Tree";
import { aaLabel } from "../nav/treeModel";
import { useTreeData } from "../nav/useTreeData";
import { requireLogin } from "../account/requireLogin";
import { account } from "../state/session";
import { currentRepoKey } from "../state/currentRepo";
import { isEditable, useEdits } from "../state/edits";
import { useLibrary } from "../state/library";
import { tabIdOf, useTabs } from "../state/tabs";
import { showProposals, useUi, type Selection } from "../state/ui";
import { askDeleteBranch, revertTo } from "../branch/confirmDialogs";
import { useBranchMenu } from "../branch/BranchMenu";
import { bringDefault } from "../branch/bring";
import { sentOf, useSent } from "../state/sent";
import { currentBranch, useBranches } from "../state/branches";
import { canExportMlt, canImportMlt, startExportMlt, startImportMlt } from "./mltActions";
import { canCopy, canCut, canMoveEntry, canMoveTo, canPaste, canPlaceInto, copyItem, moveEntry, openPlaceDialog, pasteInto } from "./transferActions";

export { carryOf, spotOf } from "./transferActions";

export type ActionId =
  | "repo.add" | "repo.refreshAll" | "repo.refresh" | "repo.unsubscribe" | "repo.remove" | "repo.publish" | "repo.firstPublish"
  | "proposal.send" | "proposal.sent" | "proposal.inbox" | "repo.startEmpty" | "repo.discardChanges"
  | "branch.new" | "branch.pick" | "branch.delete" | "branch.moveChanges" | "branch.bring"
  | "repo.new" | "repo.delete" | "folder.new" | "bundle.new" | "mlt.importFiles" | "mlt.importFolder" | "mlt.export" | "item.rename" | "item.delete"
  | "aa.new" | "section.new" | "aa.editBody" | "aa.versions"
  | "edit.undo" | "edit.redo" | "repo.savePoint"
  | "item.copy" | "item.cut" | "item.paste" | "item.placeInto" | "item.moveTo" | "entry.moveUp" | "entry.moveDown"
  | "item.open" | "aa.copyBody" | "find.open" | "history.open" | "tab.close"
  | "account.login" | "account.logout"
  | "view.zoom100" | "view.zoom150" | "view.zoom200" | "view.toggleNav" | "view.toggleSide";

/** 동작이 적용될 대상. 우클릭이면 그 줄, 아니면 지금 고른 것 */
export interface ActionContext {
  target: Selection | null;
  /** 대상이 AA이고 본문을 알고 있을 때 */
  aaBody: string | null;
  activeTabId: string | null;
  /** 브랜치 하나에 하는 동작(branch.delete)의 브랜치 이름. 브랜치 메뉴가 준다 */
  branch?: string;
}

export interface Action {
  id: ActionId;
  labelKey: MessageKey;
  /** 대상에 따라 이름이 다르면 그 이름의 키(없으면 labelKey) */
  labelFor?(ctx: ActionContext): MessageKey;
  /** "Mod+Shift+C" 형식. Mod는 macOS에서 Cmd, 그 밖에서 Ctrl */
  shortcut?: string;
  /** macOS에서만 같은 일을 하는 다른 키 */
  macShortcut?: string;
  /** 메뉴 막대의 메뉴. 없으면 우클릭 메뉴에만 나온다 */
  menu?: "file" | "edit" | "view" | "repo";
  enabled(ctx: ActionContext): boolean;
  /** 메뉴의 체크 표시. 없으면 체크 항목이 아니다 */
  checked?(): boolean;
  run(ctx: ActionContext): void | Promise<void>;
}

/** 메뉴에 보일 액션의 이름 */
export function actionLabel(a: Action, ctx: ActionContext): string {
  return t(a.labelFor?.(ctx) ?? a.labelKey);
}

/** 대상 줄의 ActionContext. 본문은 읽어 둔 묶음에서 찾고, 이미 알면 bodyOverride로 준다 */
export function contextFor(target: Selection | null, bodyOverride?: string): ActionContext {
  let aaBody: string | null = bodyOverride ?? null;
  if (aaBody === null && target?.kind === "aa" && target.bundleId) {
    const view = useLibrary.getState().bundles[`${target.repoKey}:${target.bundleId}`];
    const entry = view?.entries.find((e) => e.kind === "aa" && e.id === target.id);
    aaBody = entry?.kind === "aa" ? entry.body : null;
  }
  return { target, aaBody, activeTabId: useTabs.getState().activeId };
}

/** 지금 고른 것으로 만든 ActionContext */
export function currentContext(): ActionContext {
  return contextFor(useUi.getState().selection);
}

/** 대상이 열 탭. AA는 그 묶음이다. 저장소와 폴더는 탭을 만들지 않는다 */
export function openTargetOf(sel: Selection): OpenTarget | null {
  if (sel.kind === "aa") return sel.bundleId ? { kind: "bundle", repoKey: sel.repoKey, id: sel.bundleId } : null;
  if (sel.kind === "bundle") return { kind: "bundle", repoKey: sel.repoKey, id: sel.id };
  return null;
}

const repoOf = (c: ActionContext): RepoInfo | undefined =>
  c.target ? useLibrary.getState().repos.find((r) => r.key === c.target?.repoKey) : undefined;

/** 대상이 고칠 수 있는 저장소의 저장소, 폴더, 묶음인가 */
const canGrow = (c: ActionContext): boolean => c.target !== null && c.target.kind !== "aa" && isEditable(repoOf(c));

/** 묶음의 정보. 읽어 둔 것이 있으면 그것을 쓴다 */
async function bundleInfoOf(repoKey: string, id: string): Promise<BundleInfo> {
  return (useLibrary.getState().bundles[`${repoKey}:${id}`] ?? (await api.bundle(repoKey, id))).info;
}

/** 폴더 안에 놓는다는 뜻의 parent 값: 저장소면 최상위, 폴더면 그 폴더, 묶음이면 그 묶음이 든 폴더 */
async function parentFolderOf(target: Selection): Promise<string | null> {
  if (target.kind === "repo") return null;
  if (target.kind === "folder") return target.id;
  return (await bundleInfoOf(target.repoKey, target.id)).parentId;
}

/** 그 폴더(없으면 저장소)와 윗 폴더들을 펼쳐 안이 보이게 한다 */
async function expandFolder(repoKey: string, folderId: string | null): Promise<void> {
  const chain = folderId ? await api.folder(repoKey, folderId) : [];
  useTreeData.getState().reveal(repoKey, chain);
}

/** 대상 줄이 트리에 보이게 한다: 탐색 패널을 트리로 열고 윗 폴더들을 펼친다 */
async function showInTree(target: Selection): Promise<void> {
  const ui = useUi.getState();
  ui.setNavMode("tree");
  if (!useUi.getState().navOpen) ui.toggleNav();
  if (target.kind === "folder") {
    const chain = await api.folder(target.repoKey, target.id);
    useTreeData.getState().reveal(target.repoKey, chain.slice(0, -1));
  } else if (target.kind === "bundle") {
    await expandFolder(target.repoKey, (await bundleInfoOf(target.repoKey, target.id)).parentId);
  }
}

/** 대상 자리에 기본 이름으로 폴더나 묶음을 만들고 곧바로 이름을 고치게 한다 */
async function createNear(target: Selection, kind: "folder" | "bundle"): Promise<void> {
  const parent = await parentFolderOf(target);
  const out = await useEdits.getState().apply(
    target.repoKey,
    kind === "folder"
      ? { op: "create_folder", parent, name: t("tree.newFolder") }
      : { op: "create_bundle", parent, title: t("tree.newBundle") },
  );
  if (!out.created) return;
  const made: Selection = { repoKey: target.repoKey, kind, id: out.created };
  await showInTree(target);
  await expandFolder(target.repoKey, parent);
  const ui = useUi.getState();
  ui.select(made);
  ui.startRename(made);
  if (kind === "bundle") useTabs.getState().pin({ kind: "bundle", repoKey: made.repoKey, id: made.id });
}

/** 폴더 안의 폴더 수, 묶음 수, AA 수. api.children을 내려가며 센다 */
async function countInside(repoKey: string, folder: string): Promise<{ folders: number; bundles: number; aas: number }> {
  const sum = { folders: 0, bundles: 0, aas: 0 };
  const walk = async (id: string): Promise<void> => {
    const c = await api.children(repoKey, id);
    sum.bundles += c.bundles.length;
    for (const b of c.bundles) sum.aas += b.aaCount;
    for (const f of c.folders) {
      sum.folders++;
      await walk(f.id);
    }
  };
  await walk(folder);
  return sum;
}

/** 활성 탭이 고칠 수 있는 저장소의 묶음이면 그 묶음 */
function activeEditableBundle(c: ActionContext): { repoKey: string; id: string } | null {
  const tab = useTabs.getState().tabs.find((x) => x.id === c.activeTabId);
  if (tab?.target.kind !== "bundle") return null;
  const repo = useLibrary.getState().repos.find((r) => r.key === tab.target.repoKey);
  return isEditable(repo) ? { repoKey: tab.target.repoKey, id: tab.target.id } : null;
}

/** 그 묶음에서 지금 고른 AA의 ID. 없으면 null(맨 끝에 더하라는 뜻) */
function selectedAaIn(repoKey: string, bundleId: string): string | null {
  const sel = useUi.getState().selection;
  return sel?.kind === "aa" && sel.repoKey === repoKey && sel.bundleId === bundleId ? sel.id : null;
}

/** after 바로 뒤(null이면 맨 끝)에 빈 AA를 만들고 본문 편집을 연다 */
export async function addAa(repoKey: string, bundleId: string, after: string | null): Promise<void> {
  const out = await useEdits.getState().apply(repoKey, { op: "add_aa", bundle: bundleId, after, title: null, body: "" });
  if (!out.created) return;
  const ui = useUi.getState();
  ui.select({ repoKey, kind: "aa", id: out.created, bundleId });
  ui.startBodyEdit({ repoKey, bundleId, id: out.created });
}

async function addSection(repoKey: string, bundleId: string, after: string | null): Promise<void> {
  const out = await useEdits.getState().apply(repoKey, { op: "add_section", bundle: bundleId, after, title: t("section.new") });
  if (out.created) useUi.getState().startSectionEdit({ repoKey, bundleId, id: out.created });
}

/** 지울 AA 다음의 AA(마지막이면 앞의 AA). 읽어 둔 묶음에서 찾는다 */
function neighbourAa(repoKey: string, bundleId: string, id: string): string | null {
  const aas = (useLibrary.getState().bundles[`${repoKey}:${bundleId}`]?.entries ?? []).filter((e) => e.kind === "aa");
  const at = aas.findIndex((e) => e.id === id);
  if (at < 0) return null;
  return (aas[at + 1] ?? aas[at - 1])?.id ?? null;
}

async function deleteItem(target: Selection): Promise<void> {
  if (target.kind === "aa") {
    const bundleId = target.bundleId;
    if (!bundleId) return;
    const sel = useUi.getState().selection;
    const wasSelected = sel?.kind === "aa" && sel.repoKey === target.repoKey && sel.id === target.id;
    const next = wasSelected ? neighbourAa(target.repoKey, bundleId, target.id) : null;
    const out = await useEdits.getState().apply(target.repoKey, { op: "delete_entries", bundle: bundleId, ids: [target.id] });
    // 지운 것이 고른 것이었으면 다음 판(없으면 앞의 판)을 고르고 초점을 준다
    if (out.changed && next) {
      const ui = useUi.getState();
      ui.select({ repoKey: target.repoKey, kind: "aa", id: next, bundleId });
      ui.requestAaFocus({ repoKey: target.repoKey, id: next });
    }
    return;
  }
  if (target.kind === "bundle") {
    const info = await bundleInfoOf(target.repoKey, target.id);
    useUi.getState().openDialog({ kind: "confirmDelete", target, name: info.title, folders: 0, bundles: 1, aas: info.aaCount });
  } else if (target.kind === "folder") {
    const chain = await api.folder(target.repoKey, target.id);
    const inside = await countInside(target.repoKey, target.id);
    useUi.getState().openDialog({ kind: "confirmDelete", target, name: chain[chain.length - 1]?.name ?? "", ...inside });
  }
}

/** AA의 이전 모습 탭을 고정 탭으로 연다. 읽어 둔 묶음에 그 AA가 있으면 탭 이름을 바로 붙인다 */
function openVersions(target: Selection): void {
  const tab = { kind: "versions", repoKey: target.repoKey, id: target.id } as const;
  useTabs.getState().pin(tab);
  const view = target.kind === "aa" && target.bundleId ? useLibrary.getState().bundles[`${target.repoKey}:${target.bundleId}`] : undefined;
  const entry = view?.entries.find((e) => e.kind === "aa" && e.id === target.id);
  if (entry?.kind === "aa") {
    useTabs.getState().setTitle(tabIdOf(tab), t("versions.tab", { name: aaLabel(entry.title, entry.body, t("tree.untitled")) }));
  }
}

const zoomAction = (z: 100 | 150 | 200): Action => ({
  id: `view.zoom${z}`,
  labelKey: `action.view.zoom${z}`,
  menu: "view",
  enabled: () => true,
  checked: () => useUi.getState().zoom === z,
  run: () => useUi.getState().setZoom(z),
});

/** 지금 저장소의 쓸 수 있는 편집 상태. 고칠 수 있는 저장소가 아니면 null */
function currentPending(): { repoKey: string; canUndo: boolean; canRedo: boolean } | null {
  const repoKey = currentRepoKey();
  if (!repoKey || !isEditable(useLibrary.getState().repos.find((r) => r.key === repoKey))) return null;
  const p = useEdits.getState().pending[repoKey];
  return { repoKey, canUndo: p?.canUndo ?? false, canRedo: p?.canRedo ?? false };
}

/** 지금 저장소(활성 탭, 없으면 고른 것의 저장소) */
const currentRepo = (): RepoInfo | undefined => {
  const key = currentRepoKey();
  return key ? useLibrary.getState().repos.find((r) => r.key === key) : undefined;
};

/** 연동된 저장소에서 기본이 아니고 고칠 수 있는 브랜치는 내 브랜치다 */
export const onMyBranch = (r: RepoInfo): boolean => r.linked && r.editable && r.branch !== r.defaultBranch;

/** 지금 저장소가 연동되지 않았고 저장 지점 이후 바뀐 것이 있으면 그 키 */
function savableCurrent(): string | null {
  const r = currentRepo();
  return r && !r.linked && r.editable && r.dirty ? r.key : null;
}

/** 지금 저장소의 지금 브랜치에 게시할 것이 있으면 그 키: 게시하지 않은 변경이 있거나, 아직 올라가지 않은 내 브랜치다 */
function publishableCurrent(): string | null {
  const r = currentRepo();
  if (!r || !r.linked || !isEditable(r)) return null;
  if (r.dirty) return r.key;
  const b = currentBranch(r);
  return onMyBranch(r) && b !== undefined && !b.published ? r.key : null;
}

/** 지금 저장소의 지금 브랜치가 내 브랜치이고 기다리는 제안이 없으면 그 키(제안을 보낼 수 있다) */
function proposableCurrent(): string | null {
  const r = currentRepo();
  if (!r || !onMyBranch(r) || r.empty || r.needsAppUpdate) return null;
  return sentOf(useSent.getState().list, r.key, r.branch)?.state === "open" ? null : r.key;
}

/** 받은 제안을 볼 수 있는 저장소(연동돼 있고 쓸 수 있다)의 키. 대상이 없으면 지금 저장소 */
function inboxRepo(c: ActionContext): string | null {
  const r = repoOf(c) ?? currentRepo();
  return r && r.linked && r.canPush ? r.key : null;
}

/** 브랜치를 새로 만들 수 있는 저장소: 내용이 있고 앱이 읽을 수 있다 */
const canBranch = (r: RepoInfo | undefined): r is RepoInfo => !!r && !r.empty && !r.needsAppUpdate;

/** 브랜치 메뉴를 연다: 그 저장소의 브랜치 단추나 탐색 줄 아래, 둘 다 없으면 창 왼쪽 위 */
function openBranchMenu(key: string): void {
  const button = Array.from(document.querySelectorAll<HTMLElement>("[data-branch-of]")).find((el) => el.dataset.branchOf === key);
  const near = button ?? Array.from(document.querySelectorAll<HTMLElement>("[data-node-id]")).find((el) => el.dataset.nodeId === `repo:${key}`);
  const r = near?.getBoundingClientRect();
  useBranchMenu.getState().show(key, r ? { x: r.left + (button ? 0 : 24), y: r.bottom + (button ? 2 : 0) } : { x: 40, y: 40 }, near ?? null);
}

/** 글자를 고치는 칸(input, textarea, contenteditable)에 초점이 있는가. 그 안의 실행 취소는 글자에 대한 보통의 동작이다 */
export const textFieldFocused = (): boolean => {
  const el = document.activeElement;
  return el instanceof HTMLElement && el.closest("input, textarea, [contenteditable]:not([contenteditable='false'])") !== null;
};

export const ACTIONS: Action[] = [
  {
    id: "edit.undo", labelKey: "action.edit.undo", shortcut: "Mod+Z", menu: "edit",
    enabled: () => !textFieldFocused() && currentPending()?.canUndo === true,
    run: () => {
      const p = currentPending();
      return p ? useEdits.getState().undo(p.repoKey) : undefined;
    },
  },
  {
    id: "edit.redo", labelKey: "action.edit.redo", shortcut: "Mod+Shift+Z", menu: "edit",
    enabled: () => !textFieldFocused() && currentPending()?.canRedo === true,
    run: () => {
      const p = currentPending();
      return p ? useEdits.getState().redo(p.repoKey) : undefined;
    },
  },
  {
    id: "repo.new", labelKey: "action.repo.new", menu: "file",
    enabled: () => true,
    run: () => useUi.getState().openDialog({ kind: "newRepo" }),
  },
  {
    id: "folder.new", labelKey: "action.folder.new", menu: "file",
    enabled: canGrow,
    run: (c) => (c.target ? createNear(c.target, "folder") : undefined),
  },
  {
    id: "bundle.new", labelKey: "action.bundle.new", menu: "file",
    enabled: canGrow,
    run: (c) => (c.target ? createNear(c.target, "bundle") : undefined),
  },
  {
    id: "mlt.importFiles", labelKey: "action.mlt.importFiles", menu: "file",
    enabled: (c) => canImportMlt(c.target),
    run: (c) => (c.target ? startImportMlt(c.target, "files") : undefined),
  },
  {
    id: "mlt.importFolder", labelKey: "action.mlt.importFolder", menu: "file",
    enabled: (c) => canImportMlt(c.target),
    run: (c) => (c.target ? startImportMlt(c.target, "folder") : undefined),
  },
  {
    id: "mlt.export", labelKey: "action.mlt.export", menu: "file",
    enabled: (c) => canExportMlt(c.target),
    run: (c) => (c.target ? startExportMlt(c.target) : undefined),
  },
  {
    id: "aa.new", labelKey: "action.aa.new", menu: "edit",
    enabled: (c) => activeEditableBundle(c) !== null,
    run: (c) => {
      const b = activeEditableBundle(c);
      return b ? addAa(b.repoKey, b.id, selectedAaIn(b.repoKey, b.id)) : undefined;
    },
  },
  {
    id: "section.new", labelKey: "action.section.new", menu: "edit",
    enabled: (c) => activeEditableBundle(c) !== null,
    run: (c) => {
      const b = activeEditableBundle(c);
      return b ? addSection(b.repoKey, b.id, selectedAaIn(b.repoKey, b.id)) : undefined;
    },
  },
  // Enter는 묶음 화면의 목록이 직접 받는다(전역 단축키로 두면 단추 위의 Enter도 가로챈다)
  {
    id: "aa.editBody", labelKey: "action.aa.editBody",
    enabled: (c) => c.target?.kind === "aa" && !!c.target.bundleId && isEditable(repoOf(c)),
    run: (c) => {
      const t0 = c.target;
      if (t0?.kind !== "aa" || !t0.bundleId) return;
      const ui = useUi.getState();
      ui.select(t0);
      ui.startBodyEdit({ repoKey: t0.repoKey, bundleId: t0.bundleId, id: t0.id });
    },
  },
  {
    id: "aa.versions", labelKey: "action.aa.versions", menu: "edit",
    enabled: (c) => c.target?.kind === "aa",
    run: (c) => {
      if (c.target?.kind === "aa") openVersions(c.target);
    },
  },
  {
    id: "repo.add", labelKey: "action.repo.add", menu: "file",
    enabled: () => true,
    run: () => useUi.getState().openDialog({ kind: "addRepo" }),
  },
  {
    id: "tab.close", labelKey: "action.tab.close", shortcut: "Mod+W", menu: "file",
    enabled: (c) => c.activeTabId !== null,
    run: (c) => {
      if (c.activeTabId) useTabs.getState().close(c.activeTabId);
    },
  },
  {
    id: "aa.copyBody", labelKey: "action.aa.copyBody", shortcut: "Mod+Shift+C", menu: "edit",
    enabled: (c) => c.target?.kind === "aa" && c.aaBody !== null,
    run: async (c) => {
      if (c.aaBody === null) return;
      await api.copyText(c.aaBody);
      useUi.getState().setFlash(t("bench.copied"));
    },
  },
  {
    id: "item.copy", labelKey: "action.item.copy", shortcut: "Mod+C", menu: "edit",
    enabled: (c) => canCopy(c.target),
    run: (c) => {
      if (!c.target) return;
      copyItem(c.target, false);
      useUi.getState().setFlash(t("clip.copied"));
    },
  },
  {
    id: "item.cut", labelKey: "action.item.cut", shortcut: "Mod+X", menu: "edit",
    enabled: (c) => canCut(c.target),
    run: (c) => (c.target ? copyItem(c.target, true) : undefined),
  },
  {
    id: "item.paste", labelKey: "action.item.paste", shortcut: "Mod+V", menu: "edit",
    enabled: (c) => canPaste(c.target),
    run: (c) => (c.target ? pasteInto(c.target) : undefined),
  },
  {
    id: "item.placeInto", labelKey: "action.item.placeInto", menu: "edit",
    enabled: (c) => canPlaceInto(c.target),
    run: (c) => (c.target ? openPlaceDialog(c.target, c.aaBody, "copy") : undefined),
  },
  {
    id: "item.moveTo", labelKey: "action.item.moveTo", menu: "edit",
    enabled: (c) => canMoveTo(c.target),
    run: (c) => (c.target ? openPlaceDialog(c.target, c.aaBody, "move") : undefined),
  },
  {
    id: "entry.moveUp", labelKey: "action.entry.moveUp", shortcut: "Alt+ArrowUp", menu: "edit",
    enabled: (c) => canMoveEntry(c.target, "up"),
    run: (c) => (c.target ? moveEntry(c.target, "up") : undefined),
  },
  {
    id: "entry.moveDown", labelKey: "action.entry.moveDown", shortcut: "Alt+ArrowDown", menu: "edit",
    enabled: (c) => canMoveEntry(c.target, "down"),
    run: (c) => (c.target ? moveEntry(c.target, "down") : undefined),
  },
  {
    id: "find.open", labelKey: "action.find.open", shortcut: "Mod+F", menu: "edit",
    enabled: () => true,
    run: () => {
      const ui = useUi.getState();
      ui.setNavMode("search");
      if (!ui.navOpen) ui.toggleNav();
      ui.requestSearchFocus();
    },
  },
  {
    id: "item.rename", labelKey: "action.item.rename", shortcut: "F2", menu: "edit",
    enabled: canGrow,
    run: async (c) => {
      const target = c.target;
      if (!target) return;
      await showInTree(target);
      useUi.getState().select(target);
      useUi.getState().startRename(target);
    },
  },
  {
    id: "item.delete", labelKey: "action.item.delete", shortcut: "Delete", macShortcut: "Backspace", menu: "edit",
    enabled: (c) => c.target !== null && isEditable(repoOf(c)) && c.target.kind !== "repo",
    run: (c) => (c.target ? deleteItem(c.target) : undefined),
  },
  zoomAction(100),
  zoomAction(150),
  zoomAction(200),
  {
    id: "view.toggleNav", labelKey: "action.view.toggleNav", menu: "view",
    enabled: () => true,
    checked: () => useUi.getState().navOpen,
    run: () => useUi.getState().toggleNav(),
  },
  {
    id: "view.toggleSide", labelKey: "action.view.toggleSide", menu: "view",
    enabled: () => true,
    checked: () => useUi.getState().sideOpen,
    run: () => useUi.getState().toggleSide(),
  },
  {
    id: "history.open", labelKey: "action.history.open", menu: "view",
    enabled: () => true,
    run: () => {
      const ui = useUi.getState();
      ui.setNavMode("history");
      if (!ui.navOpen) ui.toggleNav();
    },
  },
  // 같은 단축키를 저장소와 브랜치가 가른다: 연동되지 않은 저장소는 저장 지점, 연동된 저장소는 게시, 게시할 것이 없는 내 브랜치는 제안 보내기
  {
    id: "repo.savePoint", labelKey: "action.repo.savePoint", shortcut: "Mod+Shift+P", menu: "repo",
    enabled: () => savableCurrent() !== null,
    run: () => {
      const repoKey = savableCurrent();
      if (repoKey) useUi.getState().openDialog({ kind: "savePoint", repoKey });
    },
  },
  {
    id: "repo.publish", labelKey: "action.repo.publish", shortcut: "Mod+Shift+P", menu: "repo",
    enabled: () => publishableCurrent() !== null,
    run: () => {
      const repoKey = publishableCurrent();
      if (repoKey) useUi.getState().openDialog({ kind: "publish", repoKey });
    },
  },
  {
    id: "proposal.send", labelKey: "action.proposal.send", shortcut: "Mod+Shift+P", menu: "repo",
    enabled: () => proposableCurrent() !== null,
    run: () => {
      const repoKey = proposableCurrent();
      if (repoKey) useUi.getState().openDialog({ kind: "sendProposal", repoKey });
    },
  },
  {
    id: "proposal.sent", labelKey: "action.proposal.sent", menu: "repo",
    enabled: () => true,
    run: () => showProposals(),
  },
  {
    id: "proposal.inbox", labelKey: "action.proposal.inbox", menu: "repo",
    enabled: (c) => inboxRepo(c) !== null,
    run: (c) => {
      if (inboxRepo(c)) showProposals();
    },
  },
  {
    id: "branch.pick", labelKey: "action.branch.pick", menu: "repo",
    enabled: (c) => canBranch(repoOf(c)),
    run: (c) => {
      if (c.target) openBranchMenu(c.target.repoKey);
    },
  },
  {
    id: "branch.new", labelKey: "action.branch.new", menu: "repo",
    enabled: (c) => canBranch(repoOf(c)),
    run: (c) => {
      if (c.target) useUi.getState().openDialog({ kind: "newBranch", repoKey: c.target.repoKey, moveChanges: false });
    },
  },
  // 게시할 수 없게 된 브랜치(읽기만 됨, 통째로 바뀜)에서도 변경을 옮길 수 있다
  {
    id: "branch.moveChanges", labelKey: "action.branch.moveChanges", menu: "repo",
    enabled: (c) => {
      const r = repoOf(c);
      return canBranch(r) && r.pending > 0;
    },
    run: (c) => {
      if (c.target) useUi.getState().openDialog({ kind: "newBranch", repoKey: c.target.repoKey, moveChanges: true });
    },
  },
  {
    id: "branch.bring", labelKey: "action.branch.bring", menu: "repo",
    enabled: (c) => {
      const r = repoOf(c);
      return !!r && isEditable(r) && r.branch !== r.defaultBranch;
    },
    run: async (c) => {
      if (c.target) await bringDefault(c.target.repoKey);
    },
  },
  // 브랜치 메뉴의 줄마다 쓴다: 지금 보고 있지 않은 내 브랜치(올라간 것도, 확인을 받고 GitHub에서도 지운다)
  {
    id: "branch.delete", labelKey: "action.branch.delete",
    enabled: (c) => {
      const r = repoOf(c);
      const b = r && c.branch !== undefined ? useBranches.getState().byRepo[r.key]?.find((x) => x.name === c.branch) : undefined;
      return !!r && !!b && b.mine && !b.isDefault && b.name !== r.branch;
    },
    run: (c) => {
      const r = repoOf(c);
      const b = r && useBranches.getState().byRepo[r.key]?.find((x) => x.name === c.branch);
      if (r && b) askDeleteBranch(r.key, b);
    },
  },
  // 마지막 저장 지점(게시한 저장소는 게시된 모습)으로 되돌리기. 읽기만 되는 내 브랜치(통째로 바뀜)에서는 실행 취소가 안 되는 변경 버리기다.
  // 그 변경 버리기는 "게시된 모습"으로 가므로 연동된 저장소에서만 켠다
  {
    id: "repo.discardChanges", labelKey: "action.repo.discardChanges", menu: "repo",
    labelFor: (c) => {
      const r = repoOf(c);
      if (!isEditable(r)) return "action.repo.discardChanges";
      return r?.linked ? "revert.all.published" : "revert.all.local";
    },
    enabled: (c) => {
      const r = repoOf(c);
      return !!r && r.pending > 0 && (isEditable(r) || r.linked);
    },
    run: async (c) => {
      const r = repoOf(c);
      if (r) await revertTo(r.key, null);
    },
  },
  {
    id: "repo.startEmpty", labelKey: "action.repo.startEmpty", menu: "repo",
    enabled: (c) => {
      const r = repoOf(c);
      return !!r && r.linked && r.canPush && r.empty;
    },
    run: async (c) => {
      if (!c.target) return;
      const key = c.target.repoKey;
      // 로그인해 있지 않으면 로그인 창을 띄우고, 로그인하면(그 저장소를 계정으로 옮기면) 이어서 한다
      await requireLogin(key, async () => {
        try {
          await api.startEmpty(key);
        } catch (e) {
          // GitHub가 받지 않은 까닭은 알림에 덧붙인다
          const detail = errorDetail(e);
          if (!detail) throw e;
          useUi.getState().setFlash(`${errorMessage(e)} (${detail})`);
          return;
        }
        await useLibrary.getState().changed(key);
        await useEdits.getState().load();
      });
    },
  },
  {
    id: "repo.firstPublish", labelKey: "action.repo.firstPublish", menu: "repo",
    enabled: (c) => repoOf(c)?.linked === false,
    run: (c) => {
      if (c.target) useUi.getState().openDialog({ kind: "firstPublish", repoKey: c.target.repoKey });
    },
  },
  {
    id: "repo.refreshAll", labelKey: "action.repo.refreshAll", shortcut: "F5", menu: "repo",
    enabled: () => useLibrary.getState().repos.length > 0,
    run: () => useLibrary.getState().refreshAll({ manual: true }),
  },
  {
    id: "repo.refresh", labelKey: "action.repo.refresh", menu: "repo",
    enabled: (c) => c.target !== null && useLibrary.getState().refreshing[c.target.repoKey] !== "running",
    run: (c) => (c.target ? useLibrary.getState().refresh(c.target.repoKey, true) : undefined),
  },
  {
    id: "repo.delete", labelKey: "action.repo.delete", menu: "repo",
    enabled: (c) => repoOf(c)?.linked === false,
    run: (c) => {
      if (c.target) useUi.getState().openDialog({ kind: "confirmDeleteRepo", repoKey: c.target.repoKey });
    },
  },
  {
    id: "repo.unsubscribe", labelKey: "action.repo.unsubscribe", menu: "repo",
    enabled: (c) => {
      const r = repoOf(c);
      return !!r && r.linked && !r.canPush;
    },
    run: (c) => {
      if (c.target) useUi.getState().openDialog({ kind: "confirmUnsubscribe", repoKey: c.target.repoKey });
    },
  },
  {
    id: "repo.remove", labelKey: "action.repo.remove", menu: "repo",
    enabled: (c) => {
      const r = repoOf(c);
      return !!r && r.linked && r.canPush;
    },
    run: (c) => {
      if (c.target) useUi.getState().openDialog({ kind: "confirmRemove", repoKey: c.target.repoKey });
    },
  },
  {
    id: "account.login", labelKey: "account.login", menu: "repo",
    enabled: () => account() === null,
    run: () => useUi.getState().openDialog({ kind: "login" }),
  },
  {
    id: "account.logout", labelKey: "account.logout", menu: "repo",
    enabled: () => account() !== null,
    // 지우면 잃는 것을 먼저 센다. 세지 못해도 창은 연다(남겨 두기는 잃는 것이 없다)
    run: async () => {
      const summary = await api.drawerSummary().catch(() => null);
      useUi.getState().openDialog({ kind: "logout", summary });
    },
  },
  {
    id: "item.open", labelKey: "action.item.open",
    enabled: (c) => c.target !== null && openTargetOf(c.target) !== null,
    run: (c) => {
      const target = c.target && openTargetOf(c.target);
      if (target) useTabs.getState().pin(target);
    },
  },
];

const CLIP_ITEMS: ActionId[] = ["item.copy", "item.cut", "item.paste", "item.placeInto", "item.moveTo"];
const GROW_ITEMS: ActionId[] = ["folder.new", "bundle.new", "mlt.importFiles", "mlt.importFolder", "mlt.export", "item.rename"];

const BRANCH_ITEMS: ActionId[] = ["branch.pick", "branch.new", "branch.moveChanges", "branch.bring"];

/** 저장소 줄에서 보일 저장소 동작. 연동되지 않은 저장소는 지우거나 게시하고, 연동된 저장소는 새로 받고, 되돌리고, 빼거나(쓸 수 있는 저장소) 구독을 해제한다 */
function repoItems(repo: RepoInfo | undefined): ActionId[] {
  if (repo && !repo.linked) return [...BRANCH_ITEMS, "repo.firstPublish", "repo.delete"];
  if (repo?.canPush) return [...BRANCH_ITEMS, "proposal.inbox", "repo.discardChanges", "repo.startEmpty", "repo.refresh", "repo.remove"];
  return [...BRANCH_ITEMS, "repo.discardChanges", "repo.refresh", "repo.unsubscribe"];
}

/** 그 종류의 줄에서 보일 동작, 보일 순서대로. repo는 그 줄의 저장소(구독인지 로컬인지에 따라 다르다) */
export function contextMenuFor(kind: Selection["kind"], repo?: RepoInfo): ActionId[] {
  switch (kind) {
    case "aa": return isEditable(repo)
      ? ["item.open", "aa.editBody", "aa.versions", "aa.copyBody", ...CLIP_ITEMS, "item.delete"]
      : ["item.open", "aa.versions", "aa.copyBody", ...CLIP_ITEMS, "item.delete"];
    case "bundle": return ["item.open", ...CLIP_ITEMS, ...GROW_ITEMS, "item.delete"];
    case "folder": return [...CLIP_ITEMS, ...GROW_ITEMS, "item.delete"];
    case "repo": return ["item.paste", ...GROW_ITEMS, ...repoItems(repo)];
  }
}

export const actionById = (id: ActionId): Action => ACTIONS.find((a) => a.id === id)!;

/** 쓸 수 있을 때만 돌린다. 실패는 던지지 않고 상태 막대의 알림으로 보인다 */
export async function runAction(id: ActionId, ctx: ActionContext = currentContext()): Promise<void> {
  const action = actionById(id);
  // 실행 취소와 다시 실행은 앞서 보낸 편집이 끝난 뒤의 상태로 가늠한다
  if (id === "edit.undo" || id === "edit.redo") {
    const key = currentRepoKey();
    if (key) await useEdits.getState().idle(key);
  }
  if (!action.enabled(ctx)) return;
  try {
    await action.run(ctx);
  } catch (e) {
    useUi.getState().setFlash(errorMessage(e));
  }
}
