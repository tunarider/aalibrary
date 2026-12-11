import { t } from "../i18n";
import { useDrag } from "../state/drag";
import styles from "./DragGhost.module.css";

/** 포인터에서 이만큼 떨어져 따라다닌다 */
const OFFSET = 12;

/** 끄는 동안 포인터를 따라다니는 이름표: 든 것의 이름과 놓으면 일어날 일. 창에 한 번만 그린다 */
export function DragGhost() {
  const carry = useDrag((s) => s.carry);
  const label = useDrag((s) => s.label);
  const plan = useDrag((s) => s.over?.plan ?? null);
  const point = useDrag((s) => s.point);
  if (!carry) return null;
  const effect = plan !== null && typeof plan !== "string" ? plan.effect : null;
  return (
    <div
      className={styles.ghost}
      data-testid="drag-ghost"
      data-refused={effect === null ? "true" : undefined}
      aria-hidden="true"
      style={{ transform: `translate(${point.x + OFFSET}px, ${point.y + OFFSET}px)` }}
    >
      <span className={styles.name}>{label}</span>
      {effect && <span className={styles.what}>{t(effect === "move" ? "drag.move" : effect === "reorder" ? "drag.reorder" : "drag.copy")}</span>}
    </div>
  );
}
