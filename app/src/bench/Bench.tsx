import { t } from "../i18n";
import { contextFor, runAction } from "../actions/registry";
import { useCurrentRepoKey } from "../state/currentRepo";
import { useLibrary } from "../state/library";
import { useTabs } from "../state/tabs";
import { PointTab } from "../history/PointTab";
import { VersionsTab } from "../history/VersionsTab";
import { ReviewTab } from "../review/ReviewTab";
import { BundleTab } from "./BundleTab";
import styles from "./Bench.module.css";
import { Tabs } from "./Tabs";

/** 작업대: 탭 줄과 활성 탭의 내용. 활성 탭만 그린다 */
export function Bench() {
  const active = useTabs((s) => s.tabs.find((tab) => tab.id === s.activeId) ?? null);
  if (!active) return <EmptyBench />;
  const target = active.target;
  return (
    <div className={styles.bench}>
      <Tabs />
      <div className={styles.body} role="tabpanel">
        {target.kind === "point" ? (
          <PointTab key={active.id} repoKey={target.repoKey} pointId={target.id} />
        ) : target.kind === "versions" ? (
          <VersionsTab key={active.id} repoKey={target.repoKey} aaId={target.id} />
        ) : target.kind === "review" ? (
          <ReviewTab key={active.id} repoKey={target.repoKey} number={Number(target.id)} />
        ) : (
          <BundleTab key={active.id} repoKey={target.repoKey} bundleId={target.id} />
        )}
      </div>
    </div>
  );
}

/** 열린 탭이 없을 때의 빈 화면. 지금 다루는 저장소가 비어 있으면 그 안내와 시작 단추를 함께 보인다 */
function EmptyBench() {
  const repoKey = useCurrentRepoKey();
  const repo = useLibrary((s) => s.repos.find((r) => r.key === repoKey));
  if (!repo?.empty) return <div className={styles.empty}>{t("bench.empty")}</div>;
  return (
    <div className={styles.empty}>
      <div className={styles.guide}>
        <p>{t("tree.noContent")}</p>
        {repo.linked && repo.canPush && (
          <button
            type="button"
            className={styles.start}
            onClick={() => void runAction("repo.startEmpty", contextFor({ repoKey: repo.key, kind: "repo", id: repo.key }))}
          >
            {t("action.repo.startEmpty")}
          </button>
        )}
      </div>
    </div>
  );
}
