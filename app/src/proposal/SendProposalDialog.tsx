import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { api, isAppError } from "../api";
import type { ProposalPreview } from "../api";
import { errorDetail, errorMessage } from "../api/errors";
import { requireLogin } from "../account/requireLogin";
import { bringDefault } from "../branch/bring";
import { t } from "../i18n";
import styles from "../nav/AddRepoDialog.module.css";
import { CopyConsent } from "../publish/CopyConsent";
import { PreviewSections } from "../publish/PreviewPanel";
import { needsRelogin } from "../publish/PublishDialog";
import panel from "../publish/publish.module.css";
import { signInAgain } from "../publish/signIn";
import { ErrorDetail } from "../shell/ErrorDetail";
import { useModal } from "../shell/useModal";
import { summaryText } from "../state/edits";
import { currentDrawer } from "../state/drawer";
import { useLibrary } from "../state/library";
import { sentOf, useSent } from "../state/sent";
import { useUi } from "../state/ui";
import local from "./proposal.module.css";

/**
 * 지금 브랜치를 기본 브랜치에 넣어 달라는 제안을 보내는 모달. 위에서부터 먼저 게시할 변경(있으면), 기본 브랜치와의 차이,
 * 뒤처졌으면 가져오기 권유, 메시지(첫 줄이 제목). 사본이 없으면 같은 창 안에서 사본을 만들어도 되는지 묻는다
 */
export function SendProposalDialog({ repoKey, onClose }: { repoKey: string; onClose(): void }) {
  const repo = useLibrary((s) => s.repos.find((r) => r.key === repoKey));
  const branch = repo?.branch ?? "";
  const last = useSent((s) => sentOf(s.list, repoKey, branch));
  const [preview, setPreview] = useState<ProposalPreview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const [memo, setMemo] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const [asking, setAsking] = useState(false);
  const [consented, setConsented] = useState(false);
  const loggingIn = useUi((s) => s.dialog?.kind === "login" || s.dialog?.kind === "moveRepos");
  const titleId = useId();
  const errorId = useId();
  const hintId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useModal(dialogRef, inputRef, !busy, onClose, !loggingIn);
  // 사본 동의 단계에서 돌아오면 숨었던 폼의 입력란으로 초점을 돌린다
  const wasAsking = useRef(false);
  useEffect(() => {
    if (wasAsking.current && !asking) inputRef.current?.focus();
    wasAsking.current = asking;
  }, [asking]);

  // 열 때와 가져오기 뒤에 미리보기를 (다시) 읽는다
  useEffect(() => {
    let live = true;
    api.proposalPreview(repoKey).then(
      (p) => live && setPreview(p),
      (e: unknown) => live && setLoadError(errorMessage(e)),
    );
    return () => {
      live = false;
    };
  }, [repoKey, tries]);
  const reload = (): void => {
    setLoadError(null);
    setTries((n) => n + 1);
  };

  const diff = preview ? summaryText(preview.diff) : "";
  const message = (): string => memo.trim() || diff || t("sendProposal.defaultMessage");

  const clear = (): void => {
    setError(null);
    setDetail(null);
    setExpired(false);
  };

  const send = async (allowCopy: boolean): Promise<void> => {
    if (busy || !preview || !diff) return;
    setBusy(true);
    setAsking(false);
    clear();
    const clicked = branch;
    try {
      const ran = await requireLogin(repoKey, async () => {
        // 로그인하는 사이 지금 브랜치가 바뀌었으면(합친 저장소는 계정 서랍의 브랜치를 쓴다) 보여 준 것과 다른 브랜치를
        // 보내지 않는다: 바뀐 브랜치의 미리보기를 다시 읽고 다시 누르기를 기다린다
        if (useLibrary.getState().repos.find((r) => r.key === repoKey)?.branch !== clicked) {
          setPreview(null);
          reload();
          setError(t("sendProposal.branchChanged"));
          setBusy(false);
          return;
        }
        const out = await useSent.getState().send(repoKey, clicked, message(), allowCopy);
        // 그 사이 서랍이 바뀌었으면 이 창의 저장소는 지금 서랍의 것이 아닐 수 있다
        if (!out) return onClose();
        useUi.getState().setFlash(t("sent.done"));
        onClose();
      }, { kind: "sendProposal", repoKey });
      if (!ran) setBusy(false);
    } catch (err) {
      setBusy(false);
      if (isAppError(err) && err.code === "copy_needed") {
        setAsking(true);
        return;
      }
      setError(isAppError(err) && err.code === "copy_not_ready" ? t("sendProposal.copyNotReady") : errorMessage(err));
      setDetail(isAppError(err) && err.code === "push_declined" && err.reason ? t("publish.declinedReason", { reason: err.reason }) : errorDetail(err));
      setExpired(needsRelogin(err));
      // 게시까지는 됐을 수 있다: 먼저 게시할 변경을 다시 읽는다
      reload();
    }
  };

  const bring = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    clear();
    try {
      if ((await bringDefault(repoKey)) !== undefined) reload();
    } catch (err) {
      setError(errorMessage(err));
    }
    setBusy(false);
  };

  const submit = (e?: FormEvent): void => {
    e?.preventDefault();
    void send(consented);
  };

  const relogin = async (): Promise<void> => {
    const drawer = currentDrawer();
    if (!(await signInAgain({ kind: "sendProposal", repoKey }))) return;
    // 다른 계정으로 로그인해 서랍이 바뀌었으면 이 창의 저장소와 미리보기는 옛 서랍의 것이다
    if (drawer !== currentDrawer()) return onClose();
    clear();
  };

  return createPortal(
    <div className={styles.veil}>
      <div ref={dialogRef} className={`${styles.dialog} ${panel.wide}`} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId} className={styles.head}>{t("sendProposal.title")}</h2>
        {asking && (
          <CopyConsent agreeLabel={t("sendProposal.copyAgree")} busy={busy} onAgree={() => { setConsented(true); void send(true); }} onCancel={() => setAsking(false)} />
        )}
        <form onSubmit={submit} hidden={asking}>
          <div className={styles.body}>
            <p className={panel.address}>{t("sendProposal.what", { name: branch, base: repo?.defaultBranch ?? "" })}</p>
            {!preview && <p className={panel.status} aria-live="polite">{loadError ?? t("publish.loading")}</p>}
            {!preview && loadError !== null && (
              <button type="button" className={styles.btn} onClick={reload}>{t("publish.retryPreview")}</button>
            )}
            {preview && (
              <>
                {preview.open && <p className={local.note}>{t("sendProposal.alreadyOpen")}</p>}
                {preview.publish && <PreviewSections preview={preview.publish} outgoingLabel={t("sendProposal.publishFirst")} />}
                <div className={panel.section}>
                  <span className={panel.heading}>{t("sendProposal.diff")}</span>
                  <p className={panel.summary}>{diff || t("sendProposal.noDiff")}</p>
                </div>
                {preview.behind > 0 && (
                  <div className={panel.section}>
                    <p className={panel.hint}>{t("sendProposal.behind", { n: preview.behind })}</p>
                    {last?.state === "accepted" && !preview.open && <p className={panel.hint}>{t("sendProposal.behindAccepted")}</p>}
                    <button type="button" className={`${styles.btn} ${panel.relogin}`} disabled={busy} onClick={() => void bring()}>
                      {t("action.branch.bring")}
                    </button>
                  </div>
                )}
              </>
            )}
            <textarea
              ref={inputRef}
              className={`${styles.input} ${local.message}`}
              value={memo}
              readOnly={busy}
              rows={3}
              spellCheck={false}
              placeholder={t("sendProposal.memo")}
              aria-label={t("sendProposal.memo")}
              aria-invalid={error !== null}
              aria-describedby={`${hintId} ${errorId}`}
              onChange={(e) => setMemo(e.target.value)}
            />
            <p id={hintId} className={panel.hint}>{t("sendProposal.memoHint")}</p>
            <p id={errorId} className={styles.error} role="alert">{error}</p>
            <ErrorDetail detail={detail} />
            {expired && (
              <button type="button" className={`${styles.btn} ${panel.relogin}`} disabled={busy} onClick={() => void relogin()}>
                {t("publish.relogin")}
              </button>
            )}
          </div>
          <div className={styles.foot}>
            <button type="button" className={styles.btn} disabled={busy} onClick={onClose}>{t("publish.cancel")}</button>
            <button type="submit" className={`${styles.btn} ${styles.go}`} disabled={busy || !preview || !diff}>
              {busy ? t("sendProposal.pending") : t("sendProposal.submit")}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
