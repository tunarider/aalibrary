import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, isAppError } from "../api";
import type { LoginPrompt } from "../api";
import { errorMessage } from "../api/errors";
import { t } from "../i18n";
import styles from "../nav/AddRepoDialog.module.css";
import { useModal } from "../shell/useModal";
import { useLibrary } from "../state/library";
import { useSession } from "../state/session";
import { useUi, type Dialog } from "../state/ui";
import account from "./account.module.css";
import { finishLoginFlow } from "./requireLogin";

type View =
  | { kind: "loading" }
  | { kind: "code"; prompt: LoginPrompt }
  | { kind: "failed"; message: string; retry: boolean };

/**
 * GitHub 로그인 창: 기기 코드를 보이고, 사용자가 브라우저에서 승인할 때까지 기다린다.
 * 승인되면 세션을 넣고(서랍이 바뀌면 화면을 갈아 끼운다), 로그인 안 함 서랍에 저장소가 있으면 옮기기 창으로 넘어간다.
 * forKey는 로그인을 부른 동작의 저장소, back은 흐름이 끝나면 돌아갈 창이다(옮기기 창에 넘긴다)
 */
export function LoginDialog({ onClose, forKey, back }: { onClose(): void; forKey?: string; back?: Dialog }) {
  const [view, setView] = useState<View>({ kind: "loading" });
  const [copied, setCopied] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const titleId = useId();
  const errorId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const copyRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const retryRef = useRef<HTMLButtonElement>(null);
  useModal(dialogRef, copyRef, true, onClose);

  // 시도마다 번호를 매겨, 닫힌 뒤나 다시 시도한 뒤에 늦게 끝난 호출의 결과를 버린다
  const run = useRef(0);
  const waiting = useRef(false);
  const live = useRef(onClose);
  live.current = onClose;
  const flow = useRef({ forKey, back });
  flow.current = { forKey, back };

  const start = useCallback(async (again = false): Promise<void> => {
    const mine = ++run.current;
    const current = (): boolean => run.current === mine;
    setView({ kind: "loading" });
    setCopied(false);
    setNote(null);
    let prompt: LoginPrompt;
    try {
      prompt = await api.loginStart();
    } catch (e) {
      // 개발 모드(StrictMode)는 창을 두 번 마운트해 시작이 두 번 나가고, 백엔드는 새 시작이 옛 시작을 무효로 한다.
      // 두 호출이 엇갈리면 지금 쓰는 시도가 바로 거부된다: 사용자가 한 일이 아니므로 한 번만 다시 시작한다
      if (!current()) return;
      if (!again && isAppError(e) && e.code === "login_denied") {
        void start(true);
        return;
      }
      setView({ kind: "failed", message: errorMessage(e), retry: false });
      return;
    }
    if (!current()) return;
    setView({ kind: "code", prompt });
    waiting.current = true;
    try {
      const who = await api.loginWait();
      waiting.current = false;
      if (!current()) return;
      const before = useSession.getState().session;
      await useSession.getState().apply(who);
      // 같은 서랍이면(만료 뒤 다시 로그인) apply가 다시 읽지 않으므로 목록만 다시 읽는다: 권한이 바뀌었을 수 있다
      if (!before || before.epoch === who.epoch) await useLibrary.getState().load();
      // 목록을 다시 읽는 동안 창이 닫혔으면(다른 창이 열렸을 수 있다) 알림도 닫기도 하지 않는다. 세션은 승인된 것이므로 남긴다
      if (!current()) return;
      useUi.getState().setFlash(t("login.done", { login: who.account?.login ?? who.login ?? "" }));
      if (who.anonRepos > 0) {
        // 동작의 저장소는 로그인 전에 로그인 안 함 서랍에 있었을 때만 옮겨야 한다
        const { forKey, back } = flow.current;
        const mustMove = forKey !== undefined && before?.profile === "anon" ? forKey : null;
        useUi.getState().openDialog({ kind: "moveRepos", count: who.anonRepos, forKey: mustMove, ...(back ? { back } : {}) });
        return;
      }
      finishLoginFlow(true);
      live.current();
    } catch (e) {
      if (!current()) return;
      waiting.current = false;
      setView({ kind: "failed", message: errorMessage(e), retry: isAppError(e) && (e.code === "login_timeout" || e.code === "network") });
    }
  }, []);

  useEffect(() => {
    void start();
    return () => {
      // 닫히거나 사라지면 번호를 올려 남은 결과를 버리고, 기다리는 중이었으면 알린다
      run.current += 1;
      if (waiting.current) {
        waiting.current = false;
        // 취소가 닿기 전에 백엔드가 승인을 저장했을 수 있다: 세션을 다시 읽어 배지와 서랍을 맞춘다
        void api.loginCancel().catch(() => undefined).finally(() => void useSession.getState().load());
      }
    };
  }, [start]);

  // 화면이 바뀌면 초점이 있던 단추가 사라지므로 새 화면의 첫 단추로 옮긴다
  const kind = view.kind;
  const retry = view.kind === "failed" && view.retry;
  useEffect(() => {
    if (kind !== "failed") copyRef.current?.focus();
    else (retry ? retryRef : closeRef).current?.focus();
  }, [kind, retry]);

  const prompt = view.kind === "code" ? view.prompt : null;
  const guard = async (job: () => Promise<void>): Promise<void> => {
    try {
      await job();
    } catch (e) {
      setNote(errorMessage(e));
    }
  };
  const copy = (): Promise<void> => guard(async () => {
    if (!prompt) return;
    await api.copyText(prompt.userCode);
    setCopied(true);
  });
  const open = (): Promise<void> => guard(async () => {
    if (prompt) await api.openExternal(prompt.verificationUri);
  });

  return createPortal(
    <div className={styles.veil}>
      <div ref={dialogRef} className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId} className={styles.head}>{t("login.title")}</h2>
        <div className={styles.body}>
          {view.kind === "failed" ? (
            <p id={errorId} className={styles.error} role="alert">{view.message}</p>
          ) : (
            <>
              <p className={account.code} aria-live="polite">{prompt ? prompt.userCode : t("login.loading")}</p>
              <p className={account.hint}>{t("login.instruction")}</p>
              <p className={account.status} role="status">{prompt ? t("login.waiting") : ""}</p>
              <p className={styles.error} role="alert">{note}</p>
            </>
          )}
        </div>
        <div className={styles.foot}>
          {view.kind === "failed" ? (
            <>
              <button ref={closeRef} type="button" className={styles.btn} onClick={onClose}>{t("login.close")}</button>
              {view.retry && (
                <button ref={retryRef} type="button" className={`${styles.btn} ${styles.go}`} onClick={() => void start()}>{t("login.retry")}</button>
              )}
            </>
          ) : (
            <>
              <button type="button" className={styles.btn} onClick={onClose}>{t("login.cancel")}</button>
              <button type="button" className={styles.btn} aria-disabled={!prompt} onClick={() => void open()}>{t("login.open")}</button>
              <button ref={copyRef} type="button" className={`${styles.btn} ${styles.go}`} aria-disabled={!prompt} onClick={() => void copy()}>
                {copied ? t("login.copied") : t("login.copy")}
              </button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
