import { useId, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { errorMessage } from "../api/errors";
import { t } from "../i18n";
import styles from "../nav/AddRepoDialog.module.css";
import { PendingRows } from "../side/PendingPanel";
import { summaryText, useEdits } from "../state/edits";
import { useUi } from "../state/ui";
import panel from "./SavePointDialog.module.css";
import { useModal } from "./useModal";

/** 저장 지점을 만드는 모달 대화상자: 변경 요약과 목록을 보이고 메모를 받는다 */
export function SavePointDialog({ repoKey, onClose }: { repoKey: string; onClose(): void }) {
  const pendingView = useEdits((s) => s.pending[repoKey]);
  const [memo, setMemo] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleId = useId();
  const inputId = useId();
  const errorId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useModal(dialogRef, inputRef, !busy, onClose);

  const summary = pendingView ? summaryText(pendingView.summary) : "";
  // 바뀐 것이 없으면 만들 저장 지점이 없다
  const empty = !pendingView || pendingView.changes.length === 0;

  const submit = async (e?: FormEvent): Promise<void> => {
    e?.preventDefault();
    if (busy || empty) return;
    setBusy(true);
    setError(null);
    try {
      await useEdits.getState().savePoint(repoKey, memo.trim() || summary);
      useUi.getState().setFlash(t("savePoint.done"));
      onClose();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return createPortal(
    <div className={styles.veil}>
      <div ref={dialogRef} className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId} className={styles.head}>{t("savePoint.title")}</h2>
        <form onSubmit={submit}>
          <div className={styles.body}>
            <p className={panel.summary}>{summary}</p>
            <div className={panel.list} role="list" aria-label={t("pending.head")}>
              <PendingRows changes={pendingView?.changes ?? []} />
            </div>
            <input
              id={inputId}
              ref={inputRef}
              className={styles.input}
              value={memo}
              readOnly={busy}
              spellCheck={false}
              autoComplete="off"
              placeholder={t("savePoint.memo")}
              aria-label={t("savePoint.memo")}
              aria-invalid={error !== null}
              aria-describedby={errorId}
              onKeyDown={(e) => {
                // 조합 중(또는 조합을 끝내는) Enter가 폼을 보내지 않게 한다
                if (e.key === "Enter" && (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229)) e.preventDefault();
              }}
              onChange={(e) => setMemo(e.target.value)}
            />
            <p id={errorId} className={styles.error} role="alert">{error}</p>
          </div>
          <div className={styles.foot}>
            <button type="button" className={styles.btn} disabled={busy} onClick={onClose}>{t("savePoint.cancel")}</button>
            <button type="submit" className={`${styles.btn} ${styles.go}`} disabled={busy || empty}>
              {busy ? t("savePoint.pending") : t("savePoint.submit")}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
