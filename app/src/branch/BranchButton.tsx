import { t } from "../i18n";
import { useLibrary } from "../state/library";
import styles from "./branch.module.css";
import { useBranchMenu } from "./BranchMenu";

/** 지금 브랜치 이름을 보이는 단추. 누르면 그 저장소의 브랜치 메뉴가 단추 아래에 열린다 */
export function BranchButton({ repoKey }: { repoKey: string }) {
  const branch = useLibrary((s) => s.repos.find((r) => r.key === repoKey)?.branch);
  const open = useBranchMenu((s) => s.open?.repoKey === repoKey);
  if (branch === undefined) return null;
  return (
    <button
      type="button"
      className={styles.button}
      aria-haspopup="menu"
      data-branch-of={repoKey}
      aria-expanded={open}
      aria-label={t("branch.button", { name: branch })}
      title={t("branch.button", { name: branch })}
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        useBranchMenu.getState().show(repoKey, { x: r.left, y: r.bottom + 2 }, e.currentTarget);
      }}
    >
      <svg className={styles.glyph} viewBox="0 0 12 12" aria-hidden="true">
        <path d="M3.5 2V10M3.5 7.5C3.5 5.5 8.5 6.5 8.5 4M8.5 4A1.2 1.2 0 1 0 8.5 1.6A1.2 1.2 0 0 0 8.5 4" />
      </svg>
      <span className={styles.branch}>{branch}</span>
      <span className={styles.caret} aria-hidden="true">▾</span>
    </button>
  );
}
