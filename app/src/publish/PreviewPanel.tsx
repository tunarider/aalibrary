import { useEffect, useRef, useState } from "react";
import type { ConflictView, PublishPreview } from "../api";
import { errorMessage } from "../api/errors";
import { t, type MessageKey } from "../i18n";
import styles from "../nav/AddRepoDialog.module.css";
import rows from "../side/PendingPanel.module.css";
import { summaryText } from "../state/edits";
import panel from "./publish.module.css";

const FIELDS = ["body", "title", "tags", "name", "parent", "source", "description", "language", "existence", "extra"];
/** 겹침 목록에서 그리는 줄 수 */
const MAX_ROWS_SHOWN = 50;
const RESOLUTIONS = ["keep_both", "published", "other", "keep", "delete"];

/** 겹침 한 줄의 글: `<이름> · <필드 이름>: <합친 방식>`. 모르는 필드는 "그 밖의 값"으로 보인다 */
export function conflictText(c: ConflictView, upstream = false): string {
  const field = FIELDS.includes(c.field) ? c.field : "extra";
  return t("conflict.row", {
    label: c.label ?? t(`conflict.target.${c.target}`),
    field: t(`conflict.field.${field}` as MessageKey),
    how: t(`conflict.resolution.${upstream && c.resolution === "published" ? "upstream" : RESOLUTIONS.includes(c.resolution) ? c.resolution : "keep"}` as MessageKey),
  });
}

/** 겹침 목록(많으면 앞의 일부만 그린다) */
export function ConflictList({ conflicts, upstream = false }: { conflicts: ConflictView[]; upstream?: boolean }) {
  return (
    <div className={panel.conflicts} role="list">
      {conflicts.slice(0, MAX_ROWS_SHOWN).map((c, i) => (
        <div key={i} role="listitem" className={rows.row}>{conflictText(c, upstream)}</div>
      ))}
      {conflicts.length > MAX_ROWS_SHOWN && <div className={rows.more}>{t("pending.more", { n: conflicts.length - MAX_ROWS_SHOWN })}</div>}
    </div>
  );
}

/** 요약 글. 바뀐 것이 없으면 "바뀐 것이 없습니다" */
export const summaryOrNone = (s: Parameters<typeof summaryText>[0]): string => summaryText(s) || t("pending.empty");

/** 미리보기의 칸들: 나가는 변경, 먼저 받아 합칠 변경(있으면), 겹침(있으면) */
export function PreviewSections({ preview, outgoingLabel, upstream = false }: { preview: PublishPreview; outgoingLabel: string; upstream?: boolean }) {
  return (
    <>
      <div className={panel.section}>
        <span className={panel.heading}>{outgoingLabel}</span>
        <p className={panel.summary}>{summaryOrNone(preview.outgoing)}</p>
      </div>
      {preview.incoming && (
        <div className={panel.section}>
          <span className={panel.heading}>{t("publish.incoming")}</span>
          <p className={panel.summary}>{summaryOrNone(preview.incoming)}</p>
        </div>
      )}
      {preview.conflicts.length > 0 && (
        <div className={panel.section}>
          <span className={panel.heading}>{t("publish.conflicts")}</span>
          <ConflictList conflicts={preview.conflicts} upstream={upstream} />
        </div>
      )}
    </>
  );
}

/**
 * 게시 창이 쓰는 미리보기: 나가는 변경, 먼저 받아 합칠 변경, 겹침.
 * 읽기에 실패하면 "다시 시도"를 보인다. 읽은 미리보기는 onLoaded로 알린다
 */
export function PreviewPanel({ load, outgoingLabel, onLoaded, upstream = false }: { load(): Promise<PublishPreview>; outgoingLabel: string; onLoaded(preview: PublishPreview): void; upstream?: boolean }) {
  const [preview, setPreview] = useState<PublishPreview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const live = useRef({ load, onLoaded });
  live.current = { load, onLoaded };

  useEffect(() => {
    let current = true;
    live.current.load().then(
      (p) => {
        if (!current) return;
        setPreview(p);
        live.current.onLoaded(p);
      },
      (e: unknown) => current && setLoadError(errorMessage(e)),
    );
    return () => {
      current = false;
    };
  }, [tries]);

  return (
    <>
      {!preview && <p className={panel.status} aria-live="polite">{loadError ?? t("publish.loading")}</p>}
      {!preview && loadError !== null && (
        <button
          type="button"
          className={styles.btn}
          onClick={() => {
            setLoadError(null);
            setTries((n) => n + 1);
          }}
        >
          {t("publish.retryPreview")}
        </button>
      )}
      {preview && <PreviewSections preview={preview} outgoingLabel={outgoingLabel} upstream={upstream} />}
    </>
  );
}
