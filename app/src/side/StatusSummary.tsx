import { t } from "../i18n";
import { useLibrary } from "../state/library";
import { useTabs } from "../state/tabs";
import { useUi } from "../state/ui";
import { displayColumns, lineCount } from "../aa/metrics";
import { describeSelection } from "./describeSelection";

/** 상태 막대 왼쪽의 요약 */
export function StatusSummary() {
  const selection = useUi((s) => s.selection);
  const activeTab = useTabs((s) => s.tabs.find((tab) => tab.id === s.activeId) ?? null);
  const bundles = useLibrary((s) => s.bundles);
  const d = describeSelection({ selection, activeTab, bundles });
  if (d.kind === "aa") {
    const size = t("plate.size", { cols: displayColumns(d.entry.body), lines: lineCount(d.entry.body) });
    const aa = d.entry.title || t("status.aaNumber", { n: d.no });
    return <>{t("status.aaTitle", { bundle: d.view.info.title, aa, size })}</>;
  }
  if (d.kind === "bundle" && activeTab?.target.kind === "bundle" && d.view) {
    return <>{t("status.aaCount", { n: d.view.info.aaCount })}</>;
  }
  return null;
}
