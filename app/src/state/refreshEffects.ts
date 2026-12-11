import { keepsDraft } from "../api/editable";
import { dropBodyEdit, refreshBranchViews } from "../branch/switchBranch";
import { josa } from "../i18n/josa";
import { t } from "../i18n";
import { useBranches } from "./branches";
import type { useEdits } from "./edits";
import type { useLibrary } from "./library";
import { useSent } from "./sent";
import type { useUi } from "./ui";

/**
 * 새로고침이 끝난 뒤 화면을 맞춘다. 해제하는 함수를 돌려준다.
 * - 고칠 수 있는 저장소(내 저장소)가 바뀌었으면 초안과 실행 취소 줄이 달라졌으므로 pending과 열린 탭을 다시 읽는다
 * - 받아 온 변경과 겹친 것을 합쳤으면 알린다
 * - 새로고침이 확인한 보낸 제안의 결과를 알린다(새로고침이 이미 기록을 바꾸었으므로 다시 묻지 않는다)
 * - 브랜치 목록은 늘 버린다. 보던 브랜치가 지워졌으면(기본 브랜치로 돌아왔다) 알리고 화면을 새 브랜치에 맞춘다.
 *   원본이 통째로 바뀌었으면 변경을 새 브랜치로 옮길 수 있다고 알린다
 */
export function applyRefreshEffects(library: typeof useLibrary, edits: typeof useEdits, ui: typeof useUi): () => void {
  return library.getState().onRefreshed((key, out) => {
    const repo = library.getState().repos.find((r) => r.key === key);
    if (out.mergedConflicts > 0) ui.getState().setFlash(t("refresh.merged", { title: repo?.title ?? key, n: out.mergedConflicts }));
    useBranches.getState().drop(key);
    const gone = out.notes.find((n) => n.kind === "branch_gone");
    if (gone) {
      // 백엔드는 이미 기본 브랜치로 옮겼다: 고치던 본문을 거기에 쓰지 않게 먼저 버린다
      const lost = dropBodyEdit(key);
      const text = t("refresh.branchGone", { name: gone.branch, subj: josa(gone.branch, "이/가") });
      ui.getState().setFlash(lost ? `${text}. ${t("refresh.branchGone.bodyLost")}` : text);
      void refreshBranchViews(key);
      void useSent.getState().report(out.settled);
      return;
    }
    if (out.notes.some((n) => n.kind === "branch_replaced")) {
      ui.getState().setFlash(t("refresh.branchReplaced"), {
        label: t("refresh.branchReplaced.move"),
        run: () => ui.getState().openDialog({ kind: "newBranch", repoKey: key, moveChanges: true }),
      });
    }
    // 새로고침이 알아본 보낸 제안의 결과를 알린다
    void useSent.getState().report(out.settled);
    if (out.changed && repo && keepsDraft(repo)) void edits.getState().reload(key);
  });
}
