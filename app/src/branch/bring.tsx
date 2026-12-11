// 기본 브랜치의 변경 가져오기와 그 결과(겹친 항목) 창
import { useId, useRef } from "react";
import { createPortal } from "react-dom";
import { api } from "../api";
import type { BringOutcome, ConflictView } from "../api";
import { t } from "../i18n";
import styles from "../nav/AddRepoDialog.module.css";
import { ConflictList } from "../publish/PreviewPanel";
import panel from "../publish/publish.module.css";
import { useModal } from "../shell/useModal";
import { useBranches } from "../state/branches";
import { inDrawer } from "../state/drawer";
import { useEdits } from "../state/edits";
import { useLibrary } from "../state/library";
import { useUi } from "../state/ui";

/**
 * 기본 브랜치의 지금 모습을 지금 브랜치에 합친다. 결과는 게시하지 않은 변경으로 남는다. 알림: 가져올 것이 없었다 / 가져왔다
 * (겹친 항목이 있으면 건수와 목록을 여는 단추). 서랍이 그 사이 바뀌었으면 아무것도 하지 않고 undefined. 실패하면 던진다
 */
export async function bringDefault(key: string): Promise<BringOutcome | undefined> {
  await useEdits.getState().idle(key);
  const out = await inDrawer(api.bringDefault(key));
  if (!out) return undefined;
  useBranches.getState().drop(key);
  void useBranches.getState().load(key).catch(() => undefined);
  if (!out.changed) {
    useUi.getState().setFlash(t("bring.nothing"));
    return out;
  }
  await useLibrary.getState().changed(key);
  await useEdits.getState().reload(key);
  const { conflicts } = out;
  if (conflicts.length === 0) useUi.getState().setFlash(t("bring.done"));
  else {
    useUi.getState().setFlash(t("bring.doneConflicts", { n: conflicts.length }), {
      label: t("bring.showConflicts"),
      run: () => useUi.getState().openDialog({ kind: "bringConflicts", conflicts }),
    });
  }
  return out;
}

/** 가져오며 겹친 항목을 기본값으로 어떻게 합쳤는지 보여 주는 창 */
export function BringConflictsDialog({ conflicts, onClose }: { conflicts: ConflictView[]; onClose(): void }) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useModal(dialogRef, closeRef, true, onClose);
  return createPortal(
    <div className={styles.veil}>
      <div ref={dialogRef} className={`${styles.dialog} ${panel.wide}`} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId} className={styles.head}>{t("bring.conflictsTitle")}</h2>
        <div className={styles.body}>
          <p className={panel.hint}>{t("bring.conflictsNote", { n: conflicts.length })}</p>
          <ConflictList conflicts={conflicts} />
        </div>
        <div className={styles.foot}>
          <button ref={closeRef} type="button" className={styles.btn} onClick={onClose}>{t("sent.close")}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
