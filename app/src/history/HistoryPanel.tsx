import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { PointInfo } from "../api";
import { errorMessage } from "../api/errors";
import { t } from "../i18n";
import { useCurrentRepoKey } from "../state/currentRepo";
import { summaryText, useEdits } from "../state/edits";
import { useHistory } from "../state/history";
import { useLibrary } from "../state/library";
import { tabIdOf, useTabs } from "../state/tabs";
import { useUi } from "../state/ui";
import { rovingIndex } from "../util/roving";
import styles from "./HistoryPanel.module.css";
import { pointMessage, pointTitle, pointWhen } from "./pointText";

/** 저장 지점 탭을 연다. 이름은 이미 아는 글로 바로 붙인다 */
function openPoint(repoKey: string, p: PointInfo, how: "preview" | "pin"): void {
  const target = { kind: "point", repoKey, id: p.id } as const;
  const tabs = useTabs.getState();
  if (how === "pin") tabs.pin(target);
  else tabs.openPreview(target);
  useTabs.getState().setTitle(tabIdOf(target), pointTitle(p));
}

/** 탐색 패널(이력 모드): 지금 저장소의 저장 지점들. now는 "오늘"을 가르는 지금 시각(ms) */
export function HistoryPanel({ now = Date.now }: { now?: () => number }) {
  const repoKey = useCurrentRepoKey();
  const repo = useLibrary((s) => s.repos.find((r) => r.key === repoKey));
  const page = useHistory((s) => (repoKey ? s.pages[repoKey] : undefined));
  const pendingCount = useEdits((s) => (repoKey ? s.pending[repoKey]?.changes.length ?? 0 : 0));
  const activeId = useTabs((s) => s.activeId);
  const [focusId, setFocusId] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // 읽은 것이 없으면(처음, 또는 invalidate 뒤) 첫 쪽을 읽는다
  useEffect(() => {
    if (repoKey && !page) void useHistory.getState().load(repoKey);
  }, [repoKey, page]);

  if (!repoKey) {
    return (
      <div className={styles.panel}>
        <div className={styles.head}>{t("history.noRepo")}</div>
        <div className={styles.body} />
      </div>
    );
  }

  const points = page?.points ?? [];
  const loading = !page || page.loading;
  const error = page?.error ?? null;
  const today = now();
  // 연동된 저장소의 변경은 게시하고, 연동되지 않은 저장소의 변경은 저장 지점으로 남긴다. 제안은 게시한 브랜치로 보낸다(작업 16)
  const published = repo?.linked === true;
  const canKeep = !!repo && (published ? repo.editable : true);
  const onlyCreation = !!page && !loading && !error && page.next === null && (points.length === 0 || (points.length === 1 && points[0].first));
  const idOf = (p: PointInfo): string => tabIdOf({ kind: "point", repoKey, id: p.id });
  // 로빙 tabIndex: 초점이 있는 줄, 없으면 열린 저장 지점, 없으면 첫 줄
  const focusedAt = points.findIndex((p) => p.id === focusId);
  const activeAt = points.findIndex((p) => idOf(p) === activeId);
  const focusAt = focusedAt >= 0 ? focusedAt : activeAt >= 0 ? activeAt : 0;

  const onListKey = (e: KeyboardEvent<HTMLDivElement>): void => {
    const rows = Array.from(listRef.current?.querySelectorAll<HTMLElement>("[data-row]") ?? []);
    const at = rows.indexOf(e.target as HTMLElement);
    if (at < 0) return;
    if (e.key === "Enter") {
      // 단추의 기본 동작(누르기 = 미리보기)을 막고 고정 탭으로 연다
      e.preventDefault();
      openPoint(repoKey, points[at], "pin");
      return;
    }
    const to = rovingIndex(e.key, at, rows.length);
    if (to === null) return;
    e.preventDefault();
    rows[to].focus();
  };

  const retry = (): void => {
    const h = useHistory.getState();
    void (points.length > 0 ? h.more(repoKey) : h.load(repoKey));
  };

  return (
    <div className={styles.panel}>
      <div className={styles.head}>
        <span className={styles.name}>{repo?.title ?? repoKey}</span>
      </div>
      <div className={styles.body}>
        {canKeep && pendingCount > 0 && (
          <button
            type="button"
            className={styles.pending}
            onClick={() => useUi.getState().openDialog({ kind: published ? "publish" : "savePoint", repoKey })}
          >
            <i className={styles.dirty} data-unsaved="true" aria-hidden="true" />
            {t(published ? "publish.count" : "savePoint.count", { n: pendingCount })}
          </button>
        )}
        {points.length > 0 && (
          <div
            ref={listRef}
            className={styles.list}
            role="list"
            aria-label={t("history.label")}
            onKeyDown={onListKey}
            onBlur={(e) => {
              // 초점이 목록 밖으로 나가면 로빙 자리는 열린 저장 지점으로 돌아간다
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocusId(null);
            }}
          >
            {points.map((p, i) => {
              const summary = p.unreadable ? t("history.unreadable") : summaryText(p.summary);
              return (
                <div key={p.id} role="listitem">
                  <button
                    type="button"
                    className={styles.row}
                    data-row=""
                    tabIndex={i === focusAt ? 0 : -1}
                    aria-current={idOf(p) === activeId ? "true" : undefined}
                    onFocus={() => setFocusId(p.id)}
                    onClick={() => openPoint(repoKey, p, "preview")}
                    onDoubleClick={() => openPoint(repoKey, p, "pin")}
                  >
                    <span className={styles.line}>
                      <span className={styles.when}>{pointWhen(p.time, today)}</span>
                      <span className={styles.msg}>{pointMessage(p)}</span>
                    </span>
                    {summary && <span className={`${styles.sum} ${p.unreadable ? styles.unreadable : ""}`}>{summary}</span>}
                  </button>
                </div>
              );
            })}
          </div>
        )}
        {onlyCreation && <p className={styles.note}>{t("history.none")}</p>}
        {page && page.next !== null && !loading && !error && (
          <button type="button" className={styles.more} onClick={() => void useHistory.getState().more(repoKey)}>
            {t("history.more")}
          </button>
        )}
        <p className={`${styles.note} ${styles.live}`} role="status">{loading ? t("history.loading") : ""}</p>
        {error && (
          <div className={styles.err} role="alert">
            <p>{errorMessage(error)}</p>
            <button type="button" className={styles.retry} onClick={retry}>{t("common.retry")}</button>
          </div>
        )}
      </div>
    </div>
  );
}
