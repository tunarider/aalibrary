import { useId, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { errorMessage } from "../api/errors";
import { t } from "../i18n";
import { useModal } from "../shell/useModal";
import { useEdits } from "../state/edits";
import { useUi } from "../state/ui";
import styles from "./AddRepoDialog.module.css";
import { repoNodeId } from "./treeModel";
import { useTreeData } from "./useTreeData";

/** 이 컴퓨터에 새 저장소를 만드는 모달 대화상자 */
export function NewRepoDialog({ onClose }: { onClose(): void }) {
  const [title, setTitle] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleId = useId();
  const inputId = useId();
  const hintId = useId();
  const errorId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useModal(dialogRef, inputRef, !pending, onClose);

  const empty = title.trim() === "";

  const submit = async (e?: FormEvent): Promise<void> => {
    e?.preventDefault();
    if (pending || empty) return;
    setPending(true);
    setError(null);
    try {
      const repo = await useEdits.getState().createLocal(title.trim());
      useTreeData.getState().expand([repoNodeId(repo.key)]);
      useUi.getState().select({ repoKey: repo.key, kind: "repo", id: repo.key });
      onClose();
    } catch (err) {
      setError(errorMessage(err));
      setPending(false);
    }
  };

  return createPortal(
    <div className={styles.veil}>
      <div ref={dialogRef} className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId} className={styles.head}>{t("newRepo.title")}</h2>
        <form onSubmit={submit}>
          <div className={styles.body}>
            <label htmlFor={inputId} className={styles.label}>{t("newRepo.label")}</label>
            <input
              id={inputId}
              ref={inputRef}
              className={styles.input}
              value={title}
              readOnly={pending}
              spellCheck={false}
              autoComplete="off"
              aria-invalid={error !== null}
              aria-describedby={`${hintId} ${errorId}`}
              onKeyDown={(e) => {
                // 조합 중(또는 조합을 끝내는) Enter가 폼을 보내지 않게 한다
                if (e.key === "Enter" && (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229)) e.preventDefault();
              }}
              onChange={(e) => setTitle(e.target.value)}
            />
            <p id={hintId} className={styles.label}>{t("newRepo.hint")}</p>
            <p id={errorId} className={styles.error} role="alert">{error}</p>
          </div>
          <div className={styles.foot}>
            <button type="button" className={styles.btn} disabled={pending} onClick={onClose}>{t("newRepo.cancel")}</button>
            <button type="submit" className={`${styles.btn} ${styles.go}`} disabled={pending || empty}>
              {pending ? t("newRepo.pending") : t("newRepo.submit")}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
