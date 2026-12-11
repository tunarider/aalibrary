import { t } from "../i18n";
import { BranchButton } from "../branch/BranchButton";
import { useLibrary } from "../state/library";
import { useCurrentRepoKey } from "../state/currentRepo";
import { useTabs } from "../state/tabs";
import styles from "./RepoStrip.module.css";

/** 오른쪽 패널 맨 위의 고정 칸: 지금 다루는 저장소의 이름과 브랜치 단추. 저장소가 없거나 제안 검토를 볼 때는 숨긴다 */
export function RepoStrip() {
  const repoKey = useCurrentRepoKey();
  const repo = useLibrary((s) => s.repos.find((r) => r.key === repoKey));
  const reviewing = useTabs((s) => s.tabs.find((tab) => tab.id === s.activeId)?.target.kind === "review");
  if (!repo || reviewing) return null;
  return (
    <section className={styles.strip} aria-label={t("side.repoStrip")}>
      <div className={styles.title} title={repo.title}>{repo.title}</div>
      {!repo.empty && !repo.needsAppUpdate && (
        <div className={styles.branch}>
          <span className={styles.label}>{t("side.branch")}</span>
          <BranchButton repoKey={repo.key} />
        </div>
      )}
    </section>
  );
}
