import { useEffect, useId, useState } from "react";
import { errorMessage } from "../api/errors";
import { t } from "../i18n";
import { goToBranch } from "../proposal/goToBranch";
import { askWithdraw, openProposal } from "../proposal/ProposalChip";
import { Talk } from "../proposal/Talk";
import { useLibrary } from "../state/library";
import type { SentProposal } from "../api";
import { useBranches } from "../state/branches";
import { reviewKey, useReview } from "../state/review";
import { useSent } from "../state/sent";
import { proposalUrl } from "./ReviewTab";
import styles from "./review.module.css";

/**
 * 검토 탭이 활성일 때 속성 패널 자리에 오는 것: 제안 메시지, 오간 말과 댓글 쓰기, 답변(선택), [거절] [수락].
 * 수락 단추 아래에 둘 다 남기는 항목의 수를 적는다. 거절은 묻지 않고 바로 보낸다
 */
export function ReviewSide({ repoKey, number }: { repoKey: string; number: number }) {
  const entry = useReview((s) => s.byId[reviewKey(repoKey, number)]);
  const sent = useSent((s) => s.list.find((p) => p.key === repoKey && p.number === number));
  if (entry?.sentOnly && sent) return <SentSide sent={sent} />;
  return <ReceivedSide repoKey={repoKey} number={number} />;
}

/**
 * 내가 보낸 제안을 볼 때: 상태와 답변, 다음 할 일, 오간 말과 댓글 쓰기, [이 브랜치로 가기] [GitHub에서 보기] [제안 거두기].
 * 끝난 제안도 말은 읽고 쓸 수 있다
 */
function SentSide({ sent }: { sent: SentProposal }) {
  const headId = useId();
  const [problem, setProblem] = useState<string | null>(null);
  const behind = useBranches((s) => s.byRepo[sent.key]?.find((b) => b.name === sent.branch)?.behind ?? 0);
  // 받아들여진 브랜치가 뒤처졌는지는 브랜치 목록에 있다
  useEffect(() => {
    if (sent.state === "accepted") void useBranches.getState().load(sent.key).catch(() => undefined);
  }, [sent.key, sent.state]);
  return (
    <section className={styles.panel} aria-labelledby={headId}>
      <div id={headId} className={styles.headSide}>{t("review.side")}</div>
      <div className={styles.sideBody}>
        <span className={styles.label}>{t("review.sentState")}</span>
        <p className={styles.message}>{t(`sent.state.${sent.state}`)}</p>
        {sent.reply && <p className={styles.notice}>{t("sent.replyInline", { reply: sent.reply })}</p>}
        <p className={`${styles.notice} ${styles.quiet}`}>{t(`sent.next.${sent.state}`)}</p>
        {sent.state === "accepted" && behind > 0 && <p className={styles.notice}>{t("sent.behind", { n: behind })}</p>}
        <Talk repoKey={sent.key} number={sent.number} />
        {problem && <p className={styles.alert} role="alert">{problem}</p>}
        <div className={styles.buttons}>
          <button type="button" className={styles.act} onClick={() => void goToBranch(sent).then(setProblem)}>{t("sent.go")}</button>
          <button type="button" className={styles.act} onClick={() => openProposal(sent.url)}>{t("sent.view")}</button>
          {sent.state === "open" && (
            <button type="button" className={styles.act} onClick={() => askWithdraw(sent.key, sent.branch)}>{t("sent.withdraw")}</button>
          )}
        </div>
      </div>
    </section>
  );
}

function ReceivedSide({ repoKey, number }: { repoKey: string; number: number }) {
  const entry = useReview((s) => s.byId[reviewKey(repoKey, number)]);
  const repo = useLibrary((s) => s.repos.find((r) => r.key === repoKey));
  const replyId = useId();
  const headId = useId();
  const keepBoth = entry?.view?.conflicts.filter((c) => c.resolution === "keep_both").length ?? 0;
  const off = !entry?.view || entry.closed || entry.busy !== null;
  // 고른 해결의 결과가 오기 전에는 수락하지 않는다(화면이 고른 것을 아직 다 보이지 않는다)
  const acceptOff = off || entry.choosing;
  const url = proposalUrl(entry, repo, number);
  const failure = entry?.failure ?? null;
  const message = entry?.incoming?.body.trim() ?? "";

  return (
    <section className={styles.panel} aria-labelledby={headId}>
      <div id={headId} className={styles.headSide}>{t("review.side")}</div>
      <div className={styles.sideBody}>
        <span className={styles.label}>{t("review.message")}</span>
        <p className={`${styles.message} ${message === "" ? styles.quiet : ""}`}>{message === "" ? t("review.noMessage") : message}</p>
        {/* 수락하거나 거절한 제안은 받은 목록에서 빠져 더 읽을 수 없다 */}
        {entry?.incoming && !entry.closed && <Talk repoKey={repoKey} number={number} />}
        <label htmlFor={replyId} className={styles.label}>{t("review.reply")}</label>
        <textarea
          id={replyId}
          className={styles.reply}
          placeholder={t("review.replyHint")}
          value={entry?.reply ?? ""}
          disabled={!entry || entry.closed}
          onChange={(e) => useReview.getState().setReply(repoKey, number, e.target.value)}
        />
        {entry?.notice && <p className={styles.notice} role="status">{entry.notice}</p>}
        {failure && (
          <div role="alert">
            {failure.code === "push_declined" ? (
              <>
                <p className={styles.alert}>{t("review.pushDeclined")}</p>
                {failure.reason !== "" && <p className={styles.alert}>{t("publish.declinedReason", { reason: failure.reason })}</p>}
              </>
            ) : (
              <p className={styles.alert}>{errorMessage(failure)}</p>
            )}
          </div>
        )}
        {(failure?.code === "push_declined" || entry?.closed) && url && (
          <button type="button" className={styles.link} onClick={() => openProposal(url)}>{t("review.view")}</button>
        )}
        <div className={styles.buttons}>
          <button type="button" className={styles.act} disabled={off} onClick={() => void useReview.getState().decline(repoKey, number)}>
            {entry?.busy === "decline" ? t("review.declining") : t("review.decline")}
          </button>
          <button type="button" className={`${styles.act} ${styles.accept}`} disabled={acceptOff} onClick={() => void useReview.getState().accept(repoKey, number)}>
            {entry?.busy === "accept" ? t("review.accepting") : t("review.accept")}
          </button>
        </div>
        {keepBoth > 0 && <p className={styles.keepBoth}>{t("review.keepBoth", { n: keepBoth })}</p>}
      </div>
    </section>
  );
}
