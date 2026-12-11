import { useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api";
import type { MoveReport } from "../api";
import { errorMessage } from "../api/errors";
import { t } from "../i18n";
import styles from "../nav/AddRepoDialog.module.css";
import { useModal } from "../shell/useModal";
import { useLibrary } from "../state/library";
import { useUi } from "../state/ui";
import { finishLoginFlow } from "./requireLogin";

/** 옮긴 결과의 알림: 이미 있던 저장소에 합쳤으면 그 저장소와 바뀐 브랜치 이름, 아니면 옮긴 수 */
function reportText(r: MoveReport): string {
  if (r.merged.length === 0) return t("move.done", { n: r.moved.length });
  const list = r.merged
    .map((m) => (m.branches.length > 0 ? `${m.key} (${m.branches.map((b) => `${b.from} → ${b.to}`).join(", ")})` : m.key))
    .join(", ");
  return t("move.merged", { list });
}

/**
 * 로그인한 뒤 로그인 안 함 서랍의 저장소(count개)를 계정의 서랍으로 옮길지 묻는다.
 * forKey가 있으면(로그인 안 함 서랍의 저장소에서 시작한 동작) 그 저장소는 옮겨야 한다: 그것만 또는 모두 옮기면 동작을 이어 가고,
 * 취소하면 동작을 하지 않는다. 그 저장소가 계정에 이미 있어 합쳤으면 알리고 동작을 하지 않는다. 없으면 옮기거나 옮기지 않거나 로그인은 끝난 것이다
 */
export function MoveReposDialog({ count, forKey, onClose }: { count: number; forKey: string | null; onClose(): void }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleId = useId();
  const errorId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const others = forKey ? count - 1 : count;

  /** 옮기지 않고 닫는다. 꼭 옮겨야 하는 저장소가 있으면 동작을 하지 않는다 */
  const skip = (): void => {
    finishLoginFlow(forKey === null);
    onClose();
  };
  useModal(dialogRef, cancelRef, !pending, skip);

  const move = async (keys: string[] | null): Promise<void> => {
    if (pending) return;
    setPending(true);
    setError(null);
    let report: MoveReport;
    try {
      report = await api.moveAnonRepos(keys);
    } catch (e) {
      setError(errorMessage(e));
      setPending(false);
      return;
    }
    // 옮긴 저장소가 목록에 보이게 다시 읽는다. 읽지 못해도 옮기기는 끝났다
    await useLibrary.getState().load();
    // 동작의 저장소가 계정에 이미 있어 합쳤으면 계정 서랍의 지금 브랜치가 그대로다: 창이 보여 준 것과 다른 브랜치에서
    // 동작이 돌 수 있으므로 이어 가지 않는다
    const stop = forKey !== null && report.merged.some((m) => m.key === forKey);
    useUi.getState().setFlash(stop ? `${reportText(report)}. ${t("move.mergedStop")}` : reportText(report));
    finishLoginFlow(!stop);
    onClose();
  };

  const go = `${styles.btn} ${styles.go}`;
  return createPortal(
    <div className={styles.veil}>
      <div ref={dialogRef} className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId} className={styles.head}>{t("move.title")}</h2>
        <div className={styles.body}>
          <p>{forKey === null ? t("move.ask", { n: count }) : others > 0 ? t("move.askForAction", { n: others }) : t("move.askOne")}</p>
          <p id={errorId} className={styles.error} role="alert">{error}</p>
        </div>
        <div className={styles.foot}>
          <button ref={cancelRef} type="button" className={styles.btn} disabled={pending} onClick={skip}>
            {forKey === null ? t("move.skip") : t("move.cancel")}
          </button>
          {forKey !== null && others > 0 && (
            <button type="button" className={styles.btn} disabled={pending} aria-describedby={errorId} onClick={() => void move([forKey])}>
              {t("move.onlyThis")}
            </button>
          )}
          <button type="button" className={go} disabled={pending} aria-describedby={errorId} onClick={() => void move(forKey !== null && others === 0 ? [forKey] : null)}>
            {pending ? t("move.pending") : forKey !== null && others > 0 ? t("move.all") : t("move.confirm")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
