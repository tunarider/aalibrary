import { useId, useRef } from "react";
import { createPortal } from "react-dom";
import { t } from "../i18n";
import styles from "../nav/AddRepoDialog.module.css";
import { useModal } from "../shell/useModal";
import { answerKeepBody } from "./switchBranch";

/** 브랜치를 바꾸기 전에 고치던 AA 본문을 저장할지 버릴지 묻는다. 기본 초점은 저장, Esc는 취소 */
export function KeepBodyDialog() {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const saveRef = useRef<HTMLButtonElement>(null);
  useModal(dialogRef, saveRef, true, () => answerKeepBody("cancel"));
  return createPortal(
    <div className={styles.veil}>
      <div ref={dialogRef} className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId} className={styles.head}>{t("keepBody.title")}</h2>
        <div className={styles.body}>
          <p>{t("keepBody.body")}</p>
        </div>
        <div className={styles.foot}>
          <button type="button" className={styles.btn} onClick={() => answerKeepBody("cancel")}>{t("keepBody.cancel")}</button>
          <button type="button" className={styles.btn} onClick={() => answerKeepBody("discard")}>{t("keepBody.discard")}</button>
          <button ref={saveRef} type="button" className={`${styles.btn} ${styles.go}`} onClick={() => answerKeepBody("save")}>{t("keepBody.save")}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
