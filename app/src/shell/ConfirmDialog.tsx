import { useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { errorDetail, errorMessage } from "../api/errors";
import styles from "../nav/AddRepoDialog.module.css";
import { ErrorDetail } from "./ErrorDetail";
import { useModal } from "./useModal";

/** 지우기 전의 확인 창이 같이 쓰는 틀. 기본 초점은 취소에 둔다. 지우다 실패하면 창을 닫지 않고 오류를 보인다 */
export function ConfirmDialog(props: {
  title: string;
  message: string;
  note?: string | string[];
  confirmLabel: string;
  pendingLabel: string;
  cancelLabel: string;
  danger: boolean;
  run(): Promise<void>;
  onClose(): void;
  /** 취소와 Esc. 주지 않으면 onClose */
  onCancel?(): void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const titleId = useId();
  const errorId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  useModal(dialogRef, cancelRef, !pending, props.onCancel ?? props.onClose);

  const confirm = async (): Promise<void> => {
    if (pending) return;
    setPending(true);
    setError(null);
    setDetail(null);
    try {
      await props.run();
    } catch (e) {
      setError(errorMessage(e));
      setDetail(errorDetail(e));
      setPending(false);
      return;
    }
    props.onClose();
  };

  return createPortal(
    <div className={styles.veil}>
      <div ref={dialogRef} className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId} className={styles.head}>{props.title}</h2>
        <div className={styles.body}>
          <p>{props.message}</p>
          {[props.note ?? []].flat().map((n) => <p key={n}>{n}</p>)}
          <p id={errorId} className={styles.error} role="alert">{error}</p>
          <ErrorDetail detail={detail} />
        </div>
        <div className={styles.foot}>
          <button ref={cancelRef} type="button" className={styles.btn} disabled={pending} onClick={props.onCancel ?? props.onClose}>{props.cancelLabel}</button>
          <button
            type="button"
            className={`${styles.btn} ${props.danger ? styles.danger : ""}`}
            disabled={pending}
            aria-describedby={errorId}
            onClick={() => void confirm()}
          >
            {pending ? props.pendingLabel : props.confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
