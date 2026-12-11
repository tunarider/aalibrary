// 브랜치를 바꾸거나 만들 때 화면을 맞춘다. 한 브랜치의 것이 다른 브랜치의 화면에 남거나 다른 브랜치에 저장되지 않게 한다
import { api, isAppError } from "../api";
import { errorMessage } from "../api/errors";
import { openBody } from "../bench/openBody";
import { useSearch } from "../nav/searchStore";
import { useTreeData } from "../nav/useTreeData";
import { useBranches } from "../state/branches";
import { currentDrawer, inDrawer } from "../state/drawer";
import { useEdits } from "../state/edits";
import { useHistory } from "../state/history";
import { useLibrary } from "../state/library";
import { useTabs } from "../state/tabs";
import { useUi } from "../state/ui";

export type KeepBodyAnswer = "save" | "discard" | "cancel";

/** 고치던 본문을 묻는 창의 답. 창이 닫히기 전에 적는다 */
let keepBodyAnswer: KeepBodyAnswer = "cancel";

/** 고치던 본문을 묻는 창이 답을 적고 닫는다 */
export function answerKeepBody(answer: KeepBodyAnswer): void {
  keepBodyAnswer = answer;
  const d = useUi.getState().dialog;
  if (d?.kind !== "keepBody") return;
  // 그 아래에 있던 창(새 브랜치 등)으로 돌아간다
  if (d.back) useUi.getState().openDialog(d.back);
  else useUi.getState().closeDialog();
}

/** 창을 띄우고 닫힐 때까지 기다린다. 열려 있던 창은 아래에 둔다. 다른 방법으로 닫히면 취소다 */
function askKeepBody(): Promise<KeepBodyAnswer> {
  return new Promise((resolve) => {
    keepBodyAnswer = "cancel";
    const back = useUi.getState().dialog;
    const off = useUi.subscribe((s) => {
      if (s.dialog?.kind === "keepBody") return;
      off();
      resolve(keepBodyAnswer);
    });
    useUi.getState().openDialog({ kind: "keepBody", ...(back ? { back } : {}) });
  });
}

/**
 * 그 저장소의 본문 편집기와 구획 이름 입력을 닫는다. 고친 본문이 있으면 저장할지 버릴지 묻는다.
 * 닫았으면 true, 취소했거나 저장하지 못했으면 false
 */
async function settleEditors(key: string): Promise<boolean> {
  const ui = useUi.getState();
  if (ui.editingSection?.repoKey === key) ui.stopSectionEdit();
  if (useUi.getState().editingBody?.repoKey !== key) return true;
  const body = openBody();
  if (body?.changed()) {
    const answer = await askKeepBody();
    if (answer === "cancel") return false;
    if (answer === "save") {
      if (!(await body.save())) return false;
    } else {
      body.discard();
    }
  }
  if (useUi.getState().editingBody?.repoKey === key) useUi.getState().stopBodyEdit();
  return true;
}

/** 브랜치를 바꾸기 전: 편집기를 정리하고 그 저장소에 보낸 편집이 모두 끝나기를 기다린다 */
async function beforeChange(key: string): Promise<boolean> {
  if (!(await settleEditors(key))) return false;
  await useEdits.getState().idle(key);
  return true;
}

/** 그 저장소의 탭 가운데 새 브랜치에 없는 묶음과 브랜치에 딸린 것(저장 지점, 이전 모습)을 닫고, 남은 탭의 이름을 맞춘다. 검토 탭은 그대로 둔다 */
async function settleTabs(key: string): Promise<void> {
  const tabs = useTabs.getState();
  // 검토 탭은 남긴다: 지금 브랜치가 아니라 기본 브랜치와 제안을 견준다
  const mine = tabs.tabs.filter((x) => x.target.repoKey === key && x.target.kind !== "review");
  const stale = (x: (typeof mine)[number]): boolean => x.target.kind === "point" || x.target.kind === "versions";
  for (const x of mine) if (stale(x)) tabs.close(x.id);
  await Promise.all(
    mine.filter((x) => !stale(x)).map(async (x) => {
      const { target } = x;
      try {
        if (target.kind === "bundle") {
          const view = await inDrawer(api.bundle(key, target.id));
          if (view) useTabs.getState().setTitle(x.id, view.info.title);
        }
      } catch (e) {
        // 새 브랜치에 없으면 조용히, 다른 까닭으로 읽지 못했으면 알리고 닫는다(옛 브랜치의 이름이 남지 않게)
        useTabs.getState().close(x.id);
        if (!(isAppError(e) && e.code === "unknown_bundle")) useUi.getState().setFlash(errorMessage(e));
      }
    }),
  );
}

/**
 * 그 저장소의 열린 본문 편집기를 고친 글을 반영하지 않고 닫는다. 백엔드가 이미 다른 브랜치로 옮긴 뒤라
 * 편집기가 닫히며 반영하면 그 글이 새 브랜치에 써진다. 고친 글을 버렸으면 true
 */
export function dropBodyEdit(key: string): boolean {
  if (useUi.getState().editingBody?.repoKey !== key) return false;
  const body = openBody();
  const lost = body?.changed() ?? false;
  body?.discard();
  useUi.getState().stopBodyEdit();
  return lost;
}

/**
 * 그 저장소의 브랜치가 바뀐 뒤(바꾸기, 만들기, 새로고침이 기본 브랜치로 돌려놓음) 화면을 새 브랜치에 맞춘다:
 * 고른 것(저장소 줄로 옮긴다)과 고치는 줄, 트리, 찾은 것, 이력, 브랜치 목록, 실행 취소 표시를 버리고 다시 읽고, 탭을 정리한다.
 * 옛 브랜치를 읽던 답은 늦게 와도 버려진다
 */
export async function refreshBranchViews(key: string): Promise<void> {
  const drawer = currentDrawer();
  const ui = useUi.getState();
  // 고른 것은 그 저장소 줄로 옮긴다: 새 브랜치에 없을 수 있지만, 지금 다루는 저장소는 그대로다
  if (ui.selection?.repoKey === key && ui.selection.kind !== "repo") ui.select({ repoKey: key, kind: "repo", id: key });
  if (ui.renaming?.repoKey === key) ui.stopRename();
  if (ui.editingSection?.repoKey === key) ui.stopSectionEdit();
  dropBodyEdit(key);
  if (ui.focusAa?.repoKey === key) ui.requestAaFocus(null);
  useBranches.getState().drop(key);
  useHistory.getState().invalidate(key);
  useTreeData.getState().reload(key);
  useSearch.getState().repoChanged(key);
  for (const k of Object.keys(useLibrary.getState().bundles)) {
    if (k.startsWith(`${key}:`)) useLibrary.getState().evictBundle(key, k.slice(key.length + 1));
  }
  await settleTabs(key);
  if (drawer !== currentDrawer()) return;
  try {
    // version을 올려 열린 탭이 새 브랜치의 내용을 읽게 하고, 목록(지금 브랜치, 변경 수)을 다시 읽는다
    await useLibrary.getState().changed(key);
  } catch (e) {
    useUi.getState().setFlash(errorMessage(e));
  }
  if (drawer !== currentDrawer()) return;
  await useEdits.getState().branchChanged(key);
  void useBranches.getState().load(key).catch(() => undefined);
}

/** 고치던 본문이 있으면 저장하거나 버릴지 묻고, 브랜치를 바꾸고, 그 저장소에 딸린 화면 상태를 다시 읽는다. 바꿨으면 true */
export async function switchBranch(key: string, name: string): Promise<boolean> {
  if (!(await beforeChange(key))) return false;
  let switched;
  try {
    switched = await inDrawer(api.switchBranch(key, name));
  } catch (e) {
    useUi.getState().setFlash(errorMessage(e));
    return false;
  }
  if (switched === undefined) return false;
  await refreshBranchViews(key);
  return true;
}

/**
 * 새 브랜치를 만들고 바꾼 것으로 화면을 맞춘다. 만들었으면 true, 본문 물음에서 취소했거나 서랍이 바뀌었으면 false.
 * 백엔드의 거절(`invalid_branch_name`, `branch_exists` 등)은 그대로 던진다: 부른 창이 보인다
 */
export async function createBranch(key: string, name: string, moveChanges: boolean): Promise<boolean> {
  if (!(await beforeChange(key))) return false;
  const made = await inDrawer(api.createBranch(key, name, moveChanges));
  if (made === undefined) return false;
  await refreshBranchViews(key);
  return true;
}
