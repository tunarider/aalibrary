import type { KeyboardEvent, MouseEvent } from "react";
import { t } from "../i18n";
import type { MessageKey } from "../i18n";
import { TabKindIcon } from "../shell/icons";
import { incomingOf, useInbox } from "../state/inbox";
import { useTreeData } from "../nav/useTreeData";
import { useEdits } from "../state/edits";
import { useLibrary } from "../state/library";
import { useTabs } from "../state/tabs";
import styles from "./Tabs.module.css";
import { tabTitle } from "./tabTitle";

export function Tabs() {
  const tabs = useTabs((s) => s.tabs);
  const activeId = useTabs((s) => s.activeId);
  const repos = useLibrary((s) => s.repos);
  const bundles = useLibrary((s) => s.bundles);
  const children = useTreeData((s) => s.children);
  const pending = useEdits((s) => s.pending);
  // 받은 제안을 나중에 읽으면 검토 탭의 이름과 보낸 사람을 다시 그린다(incomingOf는 그때의 값을 읽는다)
  useInbox((s) => s.byRepo);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>, at: number): void => {
    const to = e.key === "ArrowRight" ? at + 1 : e.key === "ArrowLeft" ? at - 1 : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : null;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      useTabs.getState().activate(tabs[at].id);
    } else if (to !== null && tabs[to]) {
      e.preventDefault();
      useTabs.getState().activate(tabs[to].id);
      // 활성 탭이 바뀐 뒤 그 탭으로 초점을 옮긴다
      const strip = e.currentTarget.parentElement;
      queueMicrotask(() => strip?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus());
    }
  };

  return (
    <div className={styles.strip} role="tablist" aria-label={t("tabs.label")}>
      {tabs.map((tab, at) => {
        const on = tab.id === activeId;
        const { title, hint, tooltip } = tabTitle(tab, { repos, bundles, children, incoming: (k, n) => incomingOf(k, n) }, tabs);
        const kind = t(`tabs.kind.${tab.target.kind}` as MessageKey);
        const name = `${kind} ${title}`;
        const unsaved = tab.target.kind === "bundle" && pending[tab.target.repoKey]?.bundles.includes(tab.target.id) === true;
        const repo = repos.find((r) => r.key === tab.target.repoKey);
        const published = repo?.linked === true;
        return (
          <div
            key={tab.id}
            role="tab"
            aria-selected={on}
            aria-label={unsaved ? t(published ? "tabs.unsavedLabel.published" : "tabs.unsavedLabel", { title: name }) : name}
            title={tab.pinned ? tooltip : `${tooltip}\n${t("tabs.previewHint")}`}
            tabIndex={on ? 0 : -1}
            className={`${styles.tab} ${on ? styles.on : ""}`}
            onClick={() => useTabs.getState().activate(tab.id)}
            onDoubleClick={() => useTabs.getState().pin(tab.target)}
            onMouseDown={(e) => e.button === 1 && e.preventDefault()}
            onAuxClick={(e: MouseEvent) => {
              if (e.button === 1) useTabs.getState().close(tab.id);
            }}
            onKeyDown={(e) => onKeyDown(e, at)}
          >
            {unsaved && (
              <i className={styles.dot} data-unsaved="true" aria-hidden="true" />
            )}
            <TabKindIcon kind={tab.target.kind} label={kind} className={styles.kind} />
            <span className={`${styles.name} ${tab.pinned ? "" : styles.preview}`}>{title}</span>
            {hint !== null && <span className={styles.hint} data-hint="true">{hint}</span>}
            <button
              type="button"
              className={styles.x}
              aria-label={t("tabs.close")}
              tabIndex={-1}
              onClick={(e) => {
                e.stopPropagation();
                useTabs.getState().close(tab.id);
              }}
              onDoubleClick={(e) => e.stopPropagation()}
            >
              ✕
            </button>
          </div>
        );
      })}
    </div>
  );
}
