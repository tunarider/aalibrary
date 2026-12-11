import { useEffect } from "react";
import { isAppError } from "../api";
import type { RepoInfo } from "../api";
import { errorMessage } from "../api/errors";
import { t } from "../i18n";
import { openProposal } from "../proposal/ProposalChip";
import { useLibrary } from "../state/library";
import { reviewKey, reviewTab, useReview, type ReviewEntry } from "../state/review";
import { useSent } from "../state/sent";
import { tabIdOf, useTabs } from "../state/tabs";
import { BeforeAfter } from "./BeforeAfter";
import { ChangeGroups } from "./ChangeGroups";
import { Overlaps } from "./Overlaps";
import styles from "./review.module.css";

const when = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium" });

/** 제안을 GitHub에서 볼 주소. 받은 제안의 목록에서 읽은 것이 없으면 저장소 주소로 만든다 */
export function proposalUrl(entry: ReviewEntry | undefined, repo: RepoInfo | undefined, number: number): string | null {
  if (entry?.incoming) return entry.incoming.url;
  const sent = repo && useSent.getState().list.find((p) => p.key === repo.key && p.number === number);
  if (sent) return sent.url;
  return repo?.linked ? `https://github.com/${repo.owner}/${repo.name}/pull/${number}` : null;
}

/** 앱이 읽을 수 없는 제안(AA 저장소가 아니거나 더 새 형식) */
const unreadable = (e: unknown): boolean => isAppError(e) && (e.code === "not_aa_repo" || e.code === "needs_app_update");

/**
 * 받은 제안의 검토 탭: 머리에 보낸 사람, 날짜, 변경 건수. 왼쪽에 겹친 것과 변경 무리(펼칠 때 그 무리만 읽는다),
 * 가운데에 고른 변경의 전(기본 브랜치)과 후(수락하면). 수락과 거절은 오른쪽(ReviewSide)에 있다
 */
export function ReviewTab({ repoKey, number }: { repoKey: string; number: number }) {
  const id = reviewKey(repoKey, number);
  const entry = useReview((s) => s.byId[id]);
  const repo = useLibrary((s) => s.repos.find((r) => r.key === repoKey));
  const sent = useSent((s) => s.list.find((p) => p.key === repoKey && p.number === number));
  const missing = entry === undefined;

  // 처음 열 때만 읽는다. 다른 탭에 갔다 오면 스토어에 남은 것을 그대로 보인다.
  // 수락이나 거절로 탭이 닫히며 검토가 버려진 때는 다시 열지 않는다
  useEffect(() => {
    const open = useTabs.getState().tabs.some((x) => x.id === tabIdOf(reviewTab(repoKey, number)));
    if (missing && open) void useReview.getState().open(repoKey, number);
  }, [missing, repoKey, number]);

  const url = proposalUrl(entry, repo, number);
  const viewButton = url && (
    <button type="button" className={styles.act} onClick={() => openProposal(url)}>{t("review.view")}</button>
  );

  if (entry?.error) {
    if (unreadable(entry.error)) {
      return (
        <div className={styles.state} role="status">
          <p>{t("review.cannot")}</p>
          <p>{t("review.cannotHint")}</p>
          {viewButton}
        </div>
      );
    }
    return (
      <div className={styles.state} role="alert">
        <p>{errorMessage(entry.error)}</p>
        <button type="button" className={styles.act} onClick={() => void useReview.getState().open(repoKey, number)}>{t("common.retry")}</button>
      </div>
    );
  }
  if (entry?.closed && !entry.view) {
    return (
      <div className={styles.state} role="status">
        <p>{t("review.closed")}</p>
        {viewButton}
      </div>
    );
  }
  if (!entry?.view) return <div className={styles.state} role="status">{t("bench.loading")}</div>;

  const { view, incoming } = entry;
  const locked = entry.closed || entry.busy !== null;
  return (
    <div className={styles.tab}>
      <div className={styles.head}>
        <h2 className={styles.title}>{incoming?.title ?? sent?.title ?? t("review.tabTitle", { n: number })}</h2>
        {entry.sentOnly && sent ? (
          <span className={styles.from}>
            {t("review.sentFrom", { repo: repo?.title ?? repoKey, date: when.format(new Date(sent.sentAt * 1000)), state: t(`sent.state.${sent.state}`) })}
          </span>
        ) : incoming && (
          <span className={styles.from}>{t("review.from", { author: incoming.author, date: when.format(new Date(incoming.createdAt * 1000)) })}</span>
        )}
        <span className={styles.total}>{t("review.total", { total: view.total })}</span>
      </div>
      {entry.closed ? <p className={styles.banner} role="status">{t("review.closed")}</p> : <div />}
      <div className={styles.split}>
        <div className={styles.left}>
          {view.conflicts.length > 0 ? (
            <Overlaps
              conflicts={view.conflicts}
              disabled={locked || entry.choosing}
              readOnly={entry.sentOnly}
              onChoose={(at, resolution) => void useReview.getState().choose(repoKey, number, at, resolution)}
            />
          ) : <div />}
          <ChangeGroups
            groups={view.groups}
            expanded={entry.groups}
            selected={entry.selected}
            onExpand={(group) => useReview.getState().expand(repoKey, number, group)}
            onCollapse={(group) => useReview.getState().collapse(repoKey, number, group)}
            onSelect={(group, change) => void useReview.getState().select(repoKey, number, group, change)}
          />
        </div>
        <BeforeAfter change={entry.selected?.change ?? null} item={entry.item} />
      </div>
    </div>
  );
}
