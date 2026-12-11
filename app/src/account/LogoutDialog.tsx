import { useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, isAppError } from "../api";
import type { DrawerSummary, SessionView } from "../api";
import { errorMessage } from "../api/errors";
import { t, type MessageKey } from "../i18n";
import styles from "../nav/AddRepoDialog.module.css";
import { useModal } from "../shell/useModal";
import { account, useSession } from "../state/session";
import { useUi } from "../state/ui";
import own from "./account.module.css";

type Choice = "keep" | "delete";

/** 지우면 사라지는 것. 0인 줄은 뺀다 */
function losses(s: DrawerSummary | null): string[] {
  if (!s) return [];
  const rows: [MessageKey, number][] = [
    ["logout.loses.dirty", s.dirtyBranches],
    ["logout.loses.unpublished", s.unpublishedBranches],
    ["logout.loses.unlinked", s.unlinkedRepos],
  ];
  return rows.filter(([, n]) => n > 0).map(([key, n]) => t(key, { n }));
}

/**
 * 로그아웃 창: 이 계정의 서랍을 이 컴퓨터에 남겨 둘지(기본) 지울지 고른다. 지우기를 고르면 사라지는 것을 센 수로 보인다.
 * summary는 지금 서랍의 요약(읽지 못했으면 null). 기본 초점은 취소에 둔다
 */
export function LogoutDialog({ summary, onClose }: { summary: DrawerSummary | null; onClose(): void }) {
  const login = useSession((s) => s.session?.login ?? s.session?.account?.login ?? "");
  const [choice, setChoice] = useState<Choice>("keep");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleId = useId();
  const errorId = useId();
  const name = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  useModal(dialogRef, cancelRef, !pending, onClose);
  const lost = losses(summary);

  const confirm = async (): Promise<void> => {
    if (pending) return;
    setPending(true);
    setError(null);
    let failure: unknown = null;
    let next: SessionView | null = null;
    try {
      next = await api.logout(choice === "delete");
    } catch (e) {
      failure = e;
    }
    // 백엔드가 로그아웃한 뒤에 오류를 낼 수 있다(지우기가 쓰는 중이라 거절됨, 키체인 삭제 실패): 세션을 다시 읽어 맞춘다
    if (!next) {
      try {
        next = await api.account();
      } catch {
        // 읽지 못하면 지금 세션을 그대로 둔다
      }
    }
    if (next) await useSession.getState().apply(next);
    const busy = isAppError(failure) && failure.code === "drawer_busy";
    if (failure !== null && !busy && account()) {
      setError(errorMessage(failure));
      setPending(false);
      return;
    }
    // 서랍을 쓰는 중이라 지우지 못했다: 로그아웃은 된 것으로 두고, 다시 로그인해 지울 수 있다고 알린다
    if (busy) useUi.getState().setFlash(t("logout.busy"));
    onClose();
  };

  const option = (value: Choice, label: MessageKey) => (
    <label className={own.choice}>
      <input type="radio" name={name} value={value} checked={choice === value} disabled={pending} onChange={() => setChoice(value)} />
      {t(label)}
    </label>
  );

  return createPortal(
    <div className={styles.veil}>
      <div ref={dialogRef} className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId} className={styles.head}>{t("logout.title")}</h2>
        <div className={styles.body}>
          <div role="radiogroup" aria-labelledby={titleId} className={own.choices}>
            {option("keep", "logout.keep")}
            {option("delete", "logout.delete")}
          </div>
          {choice === "keep" && <p className={own.note}>{t("logout.keepHint", { login })}</p>}
          {choice === "delete" && !summary && <p className={own.note}>{t("logout.deleteUnknown")}</p>}
          {choice === "delete" && summary && lost.length === 0 && <p className={own.note}>{t("logout.deleteNothing")}</p>}
          {choice === "delete" && lost.length > 0 && (
            <>
              <p className={own.note}>{t("logout.deleteHint")}</p>
              <ul className={own.losses}>
                {lost.map((line) => <li key={line}>{line}</li>)}
              </ul>
            </>
          )}
          <p id={errorId} className={styles.error} role="alert">{error}</p>
        </div>
        <div className={styles.foot}>
          <button ref={cancelRef} type="button" className={styles.btn} disabled={pending} onClick={onClose}>{t("delete.cancel")}</button>
          <button
            type="button"
            className={`${styles.btn} ${choice === "delete" ? styles.danger : styles.go}`}
            disabled={pending}
            aria-describedby={errorId}
            onClick={() => void confirm()}
          >
            {pending ? t("account.logout.pending") : t(choice === "delete" ? "logout.deleteSubmit" : "account.logout")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
