import { useEffect, useRef } from "react";
import { t } from "../i18n";
import styles from "../nav/AddRepoDialog.module.css";
import panel from "./publish.module.css";

/**
 * 사본을 만들어도 되는지 묻는 단계. 게시 창과 제안 보내기 창이 같은 창 안에서 내용을 이것으로 바꾼다.
 * agreeLabel은 동의하면 일어나는 일 그대로("사본 만들고 게시" 등). 만들지 않기를 누르면 onCancel, 동의하면 onAgree
 */
export function CopyConsent({ agreeLabel, busy = false, onAgree, onCancel }: { agreeLabel: string; busy?: boolean; onAgree(): void; onCancel(): void }) {
  // 이 단계가 나타나면 폼(과 초점이 있던 단추)은 숨는다: 초점을 동의 단추로 옮긴다
  const agreeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => agreeRef.current?.focus(), []);
  return (
    <>
      <div className={styles.body}>
        <p className={panel.summary}>{t("copy.consent")}</p>
        <p className={panel.hint}>{t("copy.what")}</p>
        <p className={panel.hint}>{t("copy.once")}</p>
      </div>
      <div className={styles.foot}>
        <button type="button" className={styles.btn} disabled={busy} onClick={onCancel}>{t("copy.decline")}</button>
        <button ref={agreeRef} type="button" className={`${styles.btn} ${styles.go}`} disabled={busy} onClick={onAgree}>{agreeLabel}</button>
      </div>
    </>
  );
}
