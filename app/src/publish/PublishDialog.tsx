import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { api, isAppError } from "../api";
import type { PublishPreview } from "../api";
import { errorDetail, errorMessage } from "../api/errors";
import { requireLogin } from "../account/requireLogin";
import { t } from "../i18n";
import styles from "../nav/AddRepoDialog.module.css";
import { ErrorDetail } from "../shell/ErrorDetail";
import { useModal } from "../shell/useModal";
import { useBranches } from "../state/branches";
import { summaryText, useEdits } from "../state/edits";
import { useLibrary } from "../state/library";
import { currentDrawer } from "../state/drawer";
import { inDrawer } from "../state/session";
import { useUi } from "../state/ui";
import { CopyConsent } from "./CopyConsent";
import { PreviewPanel } from "./PreviewPanel";
import panel from "./publish.module.css";
import { signInAgain } from "./signIn";

/** 로그인을 다시 하면 풀릴 수 있는 오류 */
export const needsRelogin = (err: unknown): boolean =>
  isAppError(err) && (err.code === "login_expired" || err.code === "login_required" || err.code === "wrong_account");

/**
 * 지금 브랜치의 게시하지 않은 변경을 올리는 모달: 브랜치와 올라갈 곳(이 저장소 / 내 사본), 올라갈 변경과 먼저 합칠 변경,
 * 겹침을 보이고 메모를 받는다. 사본이 없으면 같은 창 안에서 사본을 만들어도 되는지 묻는다
 */
export function PublishDialog({ repoKey, onClose }: { repoKey: string; onClose(): void }) {
  const repo = useLibrary((s) => s.repos.find((r) => r.key === repoKey));
  const [preview, setPreview] = useState<PublishPreview | null>(null);
  const [memo, setMemo] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  /** GitHub가 올리기를 받지 않은 이유 */
  const [declined, setDeclined] = useState<string | null>(null);
  /** 사본을 만들어도 되는지 묻는 중 */
  const [asking, setAsking] = useState(false);
  /** 이 창에서 사본 만들기에 동의했다(다시 게시해도 묻지 않는다) */
  const [consented, setConsented] = useState(false);
  /** 미리보기를 다시 읽을 때마다 는다 */
  const [tries, setTries] = useState(0);
  const loggingIn = useUi((s) => s.dialog?.kind === "login" || s.dialog?.kind === "moveRepos");
  const titleId = useId();
  const errorId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useModal(dialogRef, inputRef, !busy, onClose, !loggingIn);
  // 사본 동의 단계에서 돌아오면 숨었던 폼의 입력란으로 초점을 돌린다
  const wasAsking = useRef(false);
  useEffect(() => {
    if (wasAsking.current && !asking) inputRef.current?.focus();
    wasAsking.current = asking;
  }, [asking]);

  const branch = repo?.branch ?? "";
  const isDefault = !!repo && repo.branch === repo.defaultBranch;
  const outgoing = preview ? summaryText(preview.outgoing) : "";
  const message = (): string => memo.trim() || outgoing || t("publish.defaultMessage");

  const clear = (): void => {
    setError(null);
    setDetail(null);
    setExpired(false);
    setDeclined(null);
  };

  const publish = async (allowCopy: boolean): Promise<void> => {
    if (busy || !preview) return;
    setBusy(true);
    setAsking(false);
    clear();
    const clicked = branch;
    try {
      const ran = await requireLogin(repoKey, async () => {
        // 로그인하는 사이 지금 브랜치가 바뀌었으면(합친 저장소는 계정 서랍의 브랜치를 쓴다) 보여 준 것과 다른 브랜치를
        // 게시하지 않는다: 바뀐 브랜치의 미리보기를 다시 읽고 다시 누르기를 기다린다
        if (useLibrary.getState().repos.find((r) => r.key === repoKey)?.branch !== clicked) {
          setPreview(null);
          setTries((n) => n + 1);
          setError(t("publish.branchChanged"));
          setBusy(false);
          return;
        }
        const out = await inDrawer(useEdits.getState().publish(repoKey, clicked, message(), allowCopy));
        // 그 사이 서랍이 바뀌었으면 이 창의 저장소는 지금 서랍의 것이 아닐 수 있다
        if (!out) return onClose();
        // 브랜치 목록의 "올라감"과 제안의 내용이 바뀐다
        useBranches.getState().drop(repoKey);
        void useBranches.getState().load(repoKey).catch(() => undefined);
        useUi.getState().setFlash(
          !out.published ? t(out.merged ? "publish.alreadyThere" : "publish.nothing")
          : out.conflicts > 0 ? t("publish.doneConflicts", { n: out.conflicts })
          : t(out.merged ? "publish.doneMerged" : "publish.done"),
        );
        onClose();
      }, { kind: "publish", repoKey });
      if (!ran) setBusy(false);
    } catch (err) {
      setBusy(false);
      if (isAppError(err) && err.code === "copy_needed") {
        setAsking(true);
        return;
      }
      if (isAppError(err) && err.code === "push_declined") {
        setError(errorMessage(err));
        setDeclined(err.reason);
        return;
      }
      setError(isAppError(err) && err.code === "copy_not_ready" ? t("publish.copyNotReady") : errorMessage(err));
      setDetail(errorDetail(err));
      setExpired(needsRelogin(err));
    }
  };

  const submit = (e?: FormEvent): void => {
    e?.preventDefault();
    if (preview?.publishes) void publish(consented);
  };

  const agree = (): void => {
    setConsented(true);
    void publish(true);
  };

  const relogin = async (): Promise<void> => {
    const drawer = currentDrawer();
    if (!(await signInAgain({ kind: "publish", repoKey }))) return;
    // 다른 계정으로 로그인해 서랍이 바뀌었으면 이 창의 저장소와 미리보기는 옛 서랍의 것이다
    if (drawer !== currentDrawer()) return onClose();
    clear();
  };

  return createPortal(
    <div className={styles.veil}>
      <div ref={dialogRef} className={`${styles.dialog} ${panel.wide}`} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId} className={styles.head}>{t("publish.heading", { name: branch })}</h2>
        {asking && (
          <CopyConsent agreeLabel={t("publish.copyAgree")} busy={busy} onAgree={agree} onCancel={() => setAsking(false)} />
        )}
        <form onSubmit={submit} hidden={asking}>
          <div className={styles.body}>
            <p className={panel.address}>{t(repo?.owned ? "publish.place.origin" : "publish.place.fork")}</p>
            <PreviewPanel key={tries} load={() => api.publishPreview(repoKey)} outgoingLabel={t("publish.outgoing")} onLoaded={setPreview} />
            {preview && !preview.publishes && <p className={panel.hint}>{t("publish.nothing")}</p>}
            <input
              ref={inputRef}
              className={styles.input}
              value={memo}
              readOnly={busy}
              spellCheck={false}
              autoComplete="off"
              placeholder={t("publish.memo")}
              aria-label={t("publish.memo")}
              aria-invalid={error !== null}
              aria-describedby={errorId}
              onKeyDown={(e) => {
                // 조합 중(또는 조합을 끝내는) Enter가 폼을 보내지 않게 한다
                if (e.key === "Enter" && (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229)) e.preventDefault();
              }}
              onChange={(e) => setMemo(e.target.value)}
            />
            <p id={errorId} className={styles.error} role="alert">{error}</p>
            {declined !== null && declined !== "" && <p className={panel.hint}>{t("publish.declinedReason", { reason: declined })}</p>}
            {declined !== null && isDefault && (
              <button
                type="button"
                className={`${styles.btn} ${panel.relogin}`}
                onClick={() => useUi.getState().openDialog({ kind: "newBranch", repoKey, moveChanges: true })}
              >
                {t("publish.moveToBranch")}
              </button>
            )}
            <ErrorDetail detail={detail} />
            {expired && (
              <button type="button" className={`${styles.btn} ${panel.relogin}`} disabled={busy} onClick={() => void relogin()}>
                {t("publish.relogin")}
              </button>
            )}
          </div>
          <div className={styles.foot}>
            <button type="button" className={styles.btn} disabled={busy} onClick={onClose}>{t("publish.cancel")}</button>
            <button type="submit" className={`${styles.btn} ${styles.go}`} disabled={busy || !preview?.publishes}>
              {busy ? t("publish.pending") : t("publish.submit")}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
