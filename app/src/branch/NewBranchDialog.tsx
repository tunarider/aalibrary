import { useId, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { isAppError } from "../api";
import { errorMessage } from "../api/errors";
import { t } from "../i18n";
import styles from "../nav/AddRepoDialog.module.css";
import { useModal } from "../shell/useModal";
import { useLibrary } from "../state/library";
import { createBranch } from "./switchBranch";
import own from "./branch.module.css";

/** 브랜치 이름이 받아들여지지 않은 까닭. 입력 아래에 보인다 */
function nameError(e: unknown): string {
  if (isAppError(e) && e.code === "invalid_branch_name") return t("newBranch.invalid");
  if (isAppError(e) && e.code === "branch_exists") return t("newBranch.exists");
  return errorMessage(e);
}

/** 지금 브랜치의 지금 모습에서 새 브랜치를 만들고 그 브랜치로 바꾸는 창. 받지 못한 이름은 창을 닫지 않고 까닭을 보인다 */
export function NewBranchDialog({ repoKey, moveChanges, onClose }: { repoKey: string; moveChanges: boolean; onClose(): void }) {
  const repo = useLibrary((s) => s.repos.find((r) => r.key === repoKey));
  const hasChanges = (repo?.pending ?? 0) > 0;
  const [name, setName] = useState("");
  const [move, setMove] = useState(moveChanges);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleId = useId();
  const inputId = useId();
  const hintId = useId();
  const errorId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useModal(dialogRef, inputRef, !pending, onClose);

  const empty = name.trim() === "";

  const submit = async (e?: FormEvent): Promise<void> => {
    e?.preventDefault();
    if (pending || empty) return;
    setPending(true);
    setError(null);
    let made: boolean;
    try {
      made = await createBranch(repoKey, name, hasChanges && move);
    } catch (err) {
      setError(nameError(err));
      setPending(false);
      inputRef.current?.focus();
      return;
    }
    if (made) onClose();
    else setPending(false);
  };

  return createPortal(
    <div className={styles.veil}>
      <div ref={dialogRef} className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId} className={styles.head}>{t("newBranch.title")}</h2>
        <form onSubmit={submit}>
          <div className={styles.body}>
            <label htmlFor={inputId} className={styles.label}>{t("newBranch.label")}</label>
            <input
              id={inputId}
              ref={inputRef}
              className={styles.input}
              value={name}
              readOnly={pending}
              spellCheck={false}
              autoComplete="off"
              aria-invalid={error !== null}
              aria-describedby={`${hintId} ${errorId}`}
              onKeyDown={(e) => {
                // 조합 중(또는 조합을 끝내는) Enter가 폼을 보내지 않게 한다
                if (e.key === "Enter" && (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229)) e.preventDefault();
              }}
              onChange={(e) => {
                setName(e.target.value);
                setError(null);
              }}
            />
            <p id={hintId} className={styles.label}>{t("newBranch.hint", { name: repo?.branch ?? "" })}
              {repo && repo.branch !== repo.defaultBranch && ` ${t("newBranch.hint.carry", { name: repo.branch })}`}
            </p>
            <p id={errorId} className={styles.error} role="alert">{error}</p>
            {hasChanges && (
              <label className={own.check}>
                <input type="checkbox" checked={move} disabled={pending} onChange={(e) => setMove(e.target.checked)} />
                {t("newBranch.move")}
              </label>
            )}
          </div>
          <div className={styles.foot}>
            <button type="button" className={styles.btn} disabled={pending} onClick={onClose}>{t("newBranch.cancel")}</button>
            <button type="submit" className={`${styles.btn} ${styles.go}`} disabled={pending || empty}>
              {pending ? t("newBranch.pending") : t("newBranch.submit")}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
