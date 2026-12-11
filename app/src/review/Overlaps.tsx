import { useState } from "react";
import type { ChoiceKey, Resolution, ReviewConflict } from "../api";
import { t, type MessageKey } from "../i18n";
import styles from "./review.module.css";

/** 한 번에 그리는 겹침의 수. 더 있으면 "더 보기"로 늘린다 */
const PAGE = 100;
const FIELDS = ["body", "title", "tags", "name", "parent", "source", "description", "language", "existence"];

/** 겹친 것 한 줄의 이름: `<이름> · <필드 이름>` */
function overlapName(c: ReviewConflict): string {
  const field = FIELDS.includes(c.field) ? c.field : "extra";
  return t("review.overlapRow", {
    label: c.label ?? t(`conflict.target.${c.target}`),
    field: t(`conflict.field.${field}` as MessageKey),
  });
}

/** 기본 브랜치와 제안이 같은 곳을 다르게 고친 것. 한 건마다 남길 쪽을 고르는 단추와 지금 고른 것 */
export function Overlaps({ conflicts, disabled, readOnly = false, onChoose }: {
  conflicts: ReviewConflict[];
  disabled: boolean;
  /** 보낸 쪽이 보는 것: 고르지 못하고 안내가 다르다 */
  readOnly?: boolean;
  onChoose(at: ChoiceKey, resolution: Resolution): void;
}) {
  const [shown, setShown] = useState(PAGE);
  const title = t("review.overlaps", { n: conflicts.length });
  return (
    <section className={styles.overlaps} aria-label={title}>
      <h3 className={styles.overlapsHead}>{title}</h3>
      <p className={styles.hint}>{t(readOnly ? "review.overlapsSentHint" : "review.overlapsHint")}</p>
      {conflicts.slice(0, shown).map((c) => {
        const name = overlapName(c);
        return (
          <div key={`${c.target}\n${c.id ?? ""}\n${c.field}\n${c.extra ?? ""}`} className={styles.overlap}>
            <span className={styles.overlapName}>{name}</span>
            <div className={styles.options} role="group" aria-label={name}>
              {c.options.map((o) => (
                <button
                  key={o}
                  type="button"
                  className={styles.option}
                  aria-pressed={c.resolution === o}
                  disabled={disabled || readOnly}
                  onClick={() => c.resolution !== o && onChoose(c, o)}
                >
                  {t(`review.choice.${o}`)}
                </button>
              ))}
            </div>
          </div>
        );
      })}
      {conflicts.length > shown && (
        <button type="button" className={`${styles.act} ${styles.more}`} onClick={() => setShown((n) => n + PAGE)}>
          {t("review.overlapsMore", { n: Math.min(PAGE, conflicts.length - shown) })}
        </button>
      )}
    </section>
  );
}
