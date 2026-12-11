import { AaPlate } from "../aa/AaPlate";
import { fontSetById } from "../aa/fontSets";
import { api } from "../api";
import type { ChangeView, ItemAt, Located } from "../api";
import { errorMessage } from "../api/errors";
import { t } from "../i18n";
import { changeText } from "../side/PendingPanel";
import { useUi } from "../state/ui";
import styles from "./review.module.css";

const isItem = (c: ChangeView): boolean =>
  c.kind === "item_added" || c.kind === "item_removed" || c.kind === "item_modified" || c.kind === "item_moved";

async function copyBody(body: string): Promise<void> {
  try {
    await api.copyText(body);
    useUi.getState().setFlash(t("bench.copied"));
  } catch (e) {
    useUi.getState().setFlash(errorMessage(e));
  }
}

/** 전이나 후 한 판. 없는 쪽은 "없음". 묶음이 달라졌으면 판 위에 묶음 이름 */
function Side({ which, at, moved }: { which: "before" | "after"; at: Located | null; moved: boolean }) {
  const fontSet = fontSetById(useUi((s) => s.fontSetId));
  const zoom = useUi((s) => s.zoom);
  const label = t(`review.${which}`);
  return (
    <section className={styles.side} aria-label={label}>
      <div className={styles.sideHead}>
        <span className={styles.which}>{label}</span>
        {at && moved && <span className={styles.bundle}>{at.bundleTitle}</span>}
      </div>
      {!at ? (
        <p className={styles.none}>{t("review.none")}</p>
      ) : at.entry.kind === "aa" ? (
        <AaPlate
          readOnly
          title={at.entry.title}
          tags={at.entry.tags}
          body={at.entry.body}
          fontSet={fontSet}
          zoom={zoom}
          selected={false}
          onSelect={() => undefined}
          onCopyBody={() => void copyBody((at.entry as { body: string }).body)}
        />
      ) : (
        <p className={styles.text}>{at.entry.title}</p>
      )}
    </section>
  );
}

/** 고른 변경의 전(기본 브랜치)과 후(수락하면)를 나란히. 항목이 아닌 변경(묶음, 폴더, 저장소 정보)은 한 줄로 */
export function BeforeAfter({ change, item }: { change: ChangeView | null; item: ItemAt | null }) {
  let body;
  if (!change) {
    body = <p className={styles.text}>{t("review.pick")}</p>;
  } else if (!isItem(change)) {
    body = <p className={styles.text}>{changeText(change)}</p>;
  } else if (!item) {
    body = <p className={styles.text} role="status">{t("bench.loading")}</p>;
  } else {
    const moved = !!item.before && !!item.after && item.before.bundleId !== item.after.bundleId;
    body = (
      <div className={styles.sides}>
        <Side which="before" at={item.before} moved={moved} />
        <Side which="after" at={item.after} moved={moved} />
      </div>
    );
  }
  return <section className={styles.detail} aria-label={t("point.detail")}>{body}</section>;
}
