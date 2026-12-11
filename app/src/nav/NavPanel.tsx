import { t } from "../i18n";
import { useLibrary } from "../state/library";
import { runAction } from "../actions/registry";
import styles from "./NavPanel.module.css";
import { Tree, type OpenTarget } from "./Tree";

/** 탐색 패널(트리 모드): 머리, 트리, 주소 등록 대화상자 */
export function NavPanel({ onOpen }: { onOpen(target: OpenTarget, how: "preview" | "pin"): void }) {
  const loaded = useLibrary((s) => s.loaded);
  const none = useLibrary((s) => s.repos.length === 0);
  const empty = loaded && none;

  return (
    <div className={styles.panel}>
      <div className={styles.head}>
        <span>{t("nav.head")}</span>
        <button type="button" className={styles.add} onClick={() => void runAction("repo.add")}>
          {t("nav.addRepo")}
        </button>
      </div>
      <div className={styles.body}>
        {empty ? (
          <div className={styles.start}>
            <h2>{t("nav.empty.title")}</h2>
            <p>{t("nav.empty.body")}</p>
            <div className={styles.choices}>
              <button type="button" className={styles.go} onClick={() => void runAction("repo.new")}>
                {t("nav.newRepo")}
              </button>
              <button type="button" className={styles.go} onClick={() => void runAction("repo.add")}>
                {t("nav.addRepo")}
              </button>
            </div>
          </div>
        ) : (
          loaded && <Tree onOpen={onOpen} />
        )}
      </div>
    </div>
  );
}
