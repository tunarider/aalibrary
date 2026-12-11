import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { isAppError } from "../api";
import { errorMessage } from "../api/errors";
import { StartHereDialog } from "../proposal/StartHereDialog";
import { t } from "../i18n";
import { useModal } from "../shell/useModal";
import { useLibrary } from "../state/library";
import styles from "./AddRepoDialog.module.css";
import { repoNodeId } from "./treeModel";
import { useTreeData } from "./useTreeData";

/** 저장소 주소로 구독하는 모달 대화상자 */
export function AddRepoDialog({ onClose }: { onClose(): void }) {
  const [address, setAddress] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 매니페스트가 없어 시작할지 묻는 중인 주소 */
  const [startAt, setStartAt] = useState<string | null>(null);
  const titleId = useId();
  const inputId = useId();
  const errorId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useModal(dialogRef, inputRef, !pending, onClose);
  // 시작하기를 취소하고 돌아오면 입력란으로 초점을 돌려준다
  useEffect(() => {
    if (startAt === null) inputRef.current?.focus();
  }, [startAt]);

  const submit = async (e?: FormEvent): Promise<void> => {
    e?.preventDefault();
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      const repo = await useLibrary.getState().subscribe(address.trim());
      useTreeData.getState().expand([repoNodeId(repo.key)]);
      onClose();
    } catch (err) {
      if (isAppError(err) && err.code === "can_start") {
        setStartAt(err.address);
        return;
      }
      setError(errorMessage(err));
      setPending(false);
    }
  };

  if (startAt !== null) {
    return (
      <StartHereDialog
        address={startAt}
        onCancel={() => {
          setStartAt(null);
          setPending(false);
        }}
        onDone={(repo) => {
          useTreeData.getState().expand([repoNodeId(repo.key)]);
          onClose();
        }}
      />
    );
  }

  return createPortal(
    <div className={styles.veil}>
      <div ref={dialogRef} className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId} className={styles.head}>{t("addRepo.title")}</h2>
        <form onSubmit={submit}>
          <div className={styles.body}>
            <label htmlFor={inputId} className={styles.label}>{t("addRepo.label")}</label>
            <input
              id={inputId}
              ref={inputRef}
              className={styles.input}
              value={address}
              readOnly={pending}
              placeholder={t("addRepo.placeholder")}
              spellCheck={false}
              autoComplete="off"
              aria-invalid={error !== null}
              aria-describedby={errorId}
              onKeyDown={(e) => {
                // 조합 중(또는 조합을 끝내는) Enter가 폼을 보내지 않게 한다
                if (e.key === "Enter" && (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229)) e.preventDefault();
              }}
              onChange={(e) => setAddress(e.target.value)}
            />
            <p id={errorId} className={styles.error} role="alert">{error}</p>
          </div>
          <div className={styles.foot}>
            <button type="button" className={styles.btn} disabled={pending} onClick={onClose}>{t("addRepo.cancel")}</button>
            <button type="submit" className={`${styles.btn} ${styles.go}`} disabled={pending}>
              {pending ? t("addRepo.pending") : t("addRepo.submit")}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
