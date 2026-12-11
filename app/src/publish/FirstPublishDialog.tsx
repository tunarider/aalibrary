import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { api, isAppError } from "../api";
import type { FirstPublishCheck } from "../api";
import { errorDetail, errorMessage } from "../api/errors";
import { requireLogin } from "../account/requireLogin";
import { t } from "../i18n";
import { josa } from "../i18n/josa";
import styles from "../nav/AddRepoDialog.module.css";
import { ErrorDetail } from "../shell/ErrorDetail";
import { useModal } from "../shell/useModal";
import { inDrawer, useSession } from "../state/session";
import { summaryText, useEdits } from "../state/edits";
import { useUi } from "../state/ui";
import panel from "./publish.module.css";
import { needsRelogin } from "./PublishDialog";
import { rekey } from "./rekey";
import { isValidRepoName } from "./repoName";
import { signInAgain } from "./signIn";

/** 이 컴퓨터의 저장소를 GitHub에 처음 게시하는 모달: 이름을 받고, 무엇이 올라가는지 알린다 */
export function FirstPublishDialog({ repoKey, onClose }: { repoKey: string; onClose(): void }) {
  const [check, setCheck] = useState<FirstPublishCheck | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [memo, setMemo] = useState("");
  const [busy, setBusy] = useState(false);
  /** 이름 때문에 거절되었다(name_taken, already_added): 입력란 아래에 보인다 */
  const [nameError, setNameError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const account = useSession((s) => s.session?.account ?? null);
  const pending = useEdits((s) => s.pending[repoKey]);
  const loggingIn = useUi((s) => s.dialog?.kind === "login" || s.dialog?.kind === "moveRepos");
  const titleId = useId();
  const nameErrorId = useId();
  const errorId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  useModal(dialogRef, nameRef, !busy, onClose, !loggingIn);

  useEffect(() => {
    let live = true;
    api.firstPublishCheck(repoKey).then(
      (c) => {
        if (!live) return;
        setCheck(c);
        setName(c.suggestedName);
      },
      (e: unknown) => live && setLoadError(errorMessage(e)),
    );
    return () => {
      live = false;
    };
  }, [repoKey]);

  // 이름이 거절되면 입력란으로 초점을 돌려 바로 고치게 한다
  useEffect(() => {
    if (nameError) nameRef.current?.focus();
  }, [nameError]);

  const valid = isValidRepoName(name);
  const summary = pending ? summaryText(pending.summary) : "";

  const submit = async (e?: FormEvent): Promise<void> => {
    e?.preventDefault();
    if (busy || !check || !valid) return;
    setBusy(true);
    setNameError(null);
    setError(null);
    setDetail(null);
    setExpired(false);
    try {
      const ran = await requireLogin(repoKey, async () => {
        const info = await inDrawer(useEdits.getState().firstPublish(repoKey, name, memo.trim() || summary || t("publish.defaultMessage")));
        // 그 사이 서랍이 바뀌었으면 새 서랍의 화면을 옛 키로 고치지 않는다
        if (!info) return onClose();
        rekey(repoKey, info);
        const address = `${info.owner}/${info.name}`;
        useUi.getState().setFlash(t("firstPublish.done", { address, to: josa(address, "으로/로") }));
        onClose();
      }, { kind: "firstPublish", repoKey });
      if (!ran) setBusy(false);
    } catch (err) {
      if (isAppError(err) && (err.code === "name_taken" || err.code === "already_added")) setNameError(errorMessage(err));
      else {
        setError(errorMessage(err));
        setDetail(errorDetail(err));
        setExpired(needsRelogin(err));
      }
      setBusy(false);
    }
  };

  const relogin = async (): Promise<void> => {
    if (await signInAgain({ kind: "firstPublish", repoKey })) {
      setExpired(false);
      setError(null);
      setDetail(null);
    }
  };

  const nameProblem = nameError ?? (check && !valid ? t("firstPublish.nameRule") : null);
  const stopComposing = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    // 조합 중(또는 조합을 끝내는) Enter가 폼을 보내지 않게 한다
    if (e.key === "Enter" && (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229)) e.preventDefault();
  };
  return createPortal(
    <div className={styles.veil}>
      <div ref={dialogRef} className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId} className={styles.head}>{t("firstPublish.title")}</h2>
        <form onSubmit={submit}>
          <div className={styles.body}>
            <label className={styles.label} htmlFor={`${titleId}-name`}>{t("firstPublish.name")}</label>
            <input
              id={`${titleId}-name`}
              ref={nameRef}
              className={styles.input}
              value={name}
              readOnly={busy || !check}
              spellCheck={false}
              autoComplete="off"
              aria-invalid={nameProblem !== null}
              aria-describedby={nameErrorId}
              onKeyDown={stopComposing}
              onChange={(e) => {
                setName(e.target.value);
                setNameError(null);
              }}
            />
            <p id={nameErrorId} className={styles.error} role="alert">{nameProblem}</p>
            {!check && <p className={panel.status} aria-live="polite">{loadError ?? t("firstPublish.loading")}</p>}
            {check && (
              <>
                {account && valid && (
                  <p className={panel.address}>{t("firstPublish.address", { login: account.login, name })}</p>
                )}
                <p className={panel.hint}>{t("firstPublish.public")}</p>
                {check.savePoints > 0 && <p className={panel.hint}>{t("firstPublish.points", { n: check.savePoints })}</p>}
                {check.hasPending && (
                  <input
                    className={styles.input}
                    value={memo}
                    readOnly={busy}
                    spellCheck={false}
                    autoComplete="off"
                    placeholder={t("publish.memo")}
                    aria-label={t("publish.memo")}
                    onKeyDown={stopComposing}
                    onChange={(e) => setMemo(e.target.value)}
                  />
                )}
              </>
            )}
            <p id={errorId} className={styles.error} role="alert">{error}</p>
            <ErrorDetail detail={detail} />
            {expired && (
              <button type="button" className={`${styles.btn} ${panel.relogin}`} disabled={busy} onClick={() => void relogin()}>
                {t("publish.relogin")}
              </button>
            )}
          </div>
          <div className={styles.foot}>
            <button type="button" className={styles.btn} disabled={busy} onClick={onClose}>{t("firstPublish.cancel")}</button>
            <button type="submit" className={`${styles.btn} ${styles.go}`} disabled={busy || !check || !valid}>
              {busy ? t("firstPublish.pending") : t("firstPublish.submit")}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
