import { FONT_SETS, ZOOMS } from "../aa/fontSets";
import type { Zoom } from "../aa/fontSets";
import type { RepoInfo } from "../api";
import { actionById, contextFor, currentContext, runAction, type ActionId } from "../actions/registry";
import { useContextMenu } from "../actions/contextMenuStore";
import { isMac } from "../actions/platform";
import { formatShortcut } from "../actions/shortcuts";
import { useActionState } from "../actions/useActionState";
import { t, type MessageKey } from "../i18n";
import { useCurrentRepoKey } from "../state/currentRepo";
import { useEdits } from "../state/edits";
import { useLibrary } from "../state/library";
import { sentOf, useSent } from "../state/sent";
import { ProposalChip } from "../proposal/ProposalChip";
import { useUi } from "../state/ui";
import { TOOL_ICONS, type ToolIcon } from "./toolIcons";
import styles from "./OptionsBar.module.css";

export type TabKind = "bundle" | "point" | "versions" | "review";

/** MLT 가져오기 단추가 여는 메뉴의 동작 */
const IMPORTS: ActionId[] = ["mlt.importFiles", "mlt.importFolder"];

/**
 * 늘 같은 자리에 두는 아이콘 단추의 묶음. 쓸 수 없으면 끈다(숨기지 않는다).
 * 찾기와 이력은 왼쪽 도구 띠에 있어 여기에 두지 않는다. 여기의 새로고침은 고른 저장소 하나다(모두 새로고침은 메뉴와 F5)
 */
export const TOOL_GROUPS: (ActionId | "import")[][] = [
  ["edit.undo", "edit.redo"],
  ["repo.new", "repo.add", "repo.refresh"],
  ["folder.new", "bundle.new", "aa.new", "section.new"],
  ["item.copy", "item.cut", "item.paste", "item.rename", "item.delete"],
  ["import", "mlt.export"],
];

function ToolButton({ icon, label, on, onClick }: { icon: ToolIcon; label: string; on: boolean; onClick(el: HTMLButtonElement): void }) {
  return (
    <button type="button" className={styles.tool} aria-label={label} title={label} disabled={!on} onClick={(e) => onClick(e.currentTarget)}>
      <svg viewBox="0 0 16 16" aria-hidden="true">{TOOL_ICONS[icon]}</svg>
    </button>
  );
}

/** 아이콘 단추들. 대상은 지금 고른 것이다 */
function Tools() {
  const ctx = currentContext();
  const mac = isMac();
  return (
    <div className={styles.tools} role="toolbar" aria-label={t("options.tools")}>
      {TOOL_GROUPS.map((group, i) => (
        <div key={i} className={styles.group}>
          {group.map((id) => {
            if (id === "import") {
              return (
                <ToolButton
                  key={id}
                  icon="import"
                  label={t("options.import")}
                  on={IMPORTS.some((x) => actionById(x).enabled(ctx))}
                  onClick={(el) => {
                    const r = el.getBoundingClientRect();
                    useContextMenu.setState({ open: true, x: r.left, y: r.bottom + 2, ids: IMPORTS, ctx: currentContext(), returnTo: el });
                  }}
                />
              );
            }
            const a = actionById(id);
            const name = t(a.labelKey).replace(/…$/, "");
            const label = a.shortcut ? `${name} (${formatShortcut(a.shortcut, mac)})` : name;
            return <ToolButton key={id} icon={id as ToolIcon} label={label} on={a.enabled(ctx)} onClick={() => void runAction(id)} />;
          })}
        </div>
      ))}
    </div>
  );
}

/** 켜져 있을 때 눈에 띄게 그리는 단추(그 저장소에서 할 일의 끝) */
const HOT = new Set<ActionId>(["repo.savePoint", "repo.publish", "proposal.send"]);
/** 동작 이름과 다르게 짧게 보이는 단추 */
const LABEL: Partial<Record<ActionId, MessageKey>> = { "repo.publish": "publish.submit", "proposal.send": "proposal.send" };

/**
 * 도구 모음의 오른쪽에 둘 저장소 단추. 새 브랜치는 늘 있고, 연동되지 않은 저장소는 저장 지점과 처음 게시,
 * 고칠 수 있는 기본 브랜치는 게시, 내 브랜치(기본이 아닌 고칠 수 있는 브랜치)는 게시와 제안 보내기가 더해진다
 */
export function toolbarActions(repo: RepoInfo): ActionId[] {
  if (!repo.linked) return ["branch.new", "repo.savePoint", "repo.firstPublish"];
  if (!repo.editable) return ["branch.new"];
  if (repo.branch === repo.defaultBranch) return ["branch.new", "repo.publish"];
  return ["branch.new", "repo.publish", "proposal.send"];
}

/** 위쪽의 도구 모음: 왼쪽에 고치는 단추, 오른쪽에 저장소 단추와 글꼴, 배율 */
export function OptionsBar(_props: { tabKind?: TabKind | null }) {
  useActionState();
  const fontSetId = useUi((s) => s.fontSetId);
  const zoom = useUi((s) => s.zoom);
  const setFontSet = useUi((s) => s.setFontSet);
  const setZoom = useUi((s) => s.setZoom);
  const repoKey = useCurrentRepoKey();
  const repo = useLibrary((s) => s.repos.find((r) => r.key === repoKey));
  const changes = useEdits((s) => (repoKey ? s.pending[repoKey]?.changes.length ?? 0 : 0));
  // 지금 브랜치에서 보낸 가장 최근 제안: 기다리는 중이면 "제안 보내기" 자리에, 결과가 났으면 그 옆에 상태를 보인다
  const sent = useSent((s) => (repo ? sentOf(s.list, repo.key, repo.branch) : undefined));
  const all = repo ? toolbarActions(repo) : [];
  const waiting = sent?.state === "open" && all.includes("proposal.send");
  const buttons = waiting ? all.filter((id) => id !== "proposal.send") : all;
  const chip = repo && sent && all.includes("proposal.send")
    ? <ProposalChip proposal={{ number: sent.number, state: sent.state, url: sent.url, reply: sent.reply }} repoKey={repo.key} branch={repo.branch} />
    : null;
  // 저장소 단추는 지금 저장소를 대상으로 돈다(고른 것이 다른 저장소여도)
  const ctx = repo ? contextFor({ repoKey: repo.key, kind: "repo", id: repo.key }) : currentContext();
  const count = buttons.includes("repo.savePoint") && actionById("repo.savePoint").enabled(ctx)
    ? "savePoint.count"
    : buttons.includes("repo.publish") && actionById("repo.publish").enabled(ctx) ? "publish.count" : null;
  return (
    <div className={styles.options}>
      <Tools />
      {(buttons.length > 0 || chip) && (
        <div className={styles.save}>
          {count && changes > 0 && <span className={styles.unsaved} title={t(count, { n: changes })}>{t("options.count", { n: changes })}</span>}
          {buttons.map((id) => {
            const on = actionById(id).enabled(ctx);
            return (
              <button
                key={id}
                type="button"
                className={`${styles.act} ${on && HOT.has(id) ? styles.hot : ""}`}
                disabled={!on}
                onClick={() => void runAction(id, ctx)}
              >
                {t(LABEL[id] ?? actionById(id).labelKey)}
              </button>
            );
          })}
          {chip}
        </div>
      )}
      <div className={`${styles.field} ${buttons.length > 0 || chip ? "" : styles.pushed}`}>
        <select aria-label={t("options.fontSet")} title={t("options.fontSet")} value={fontSetId} onChange={(e) => setFontSet(e.target.value)}>
          {FONT_SETS.map((f) => (
            <option key={f.id} value={f.id}>{t(f.nameKey)}</option>
          ))}
        </select>
        <select aria-label={t("options.zoom")} title={t("options.zoom")} value={zoom} onChange={(e) => setZoom(Number(e.target.value) as Zoom)}>
          {ZOOMS.map((z) => (
            <option key={z} value={z}>{t("zoom.value", { n: z })}</option>
          ))}
        </select>
      </div>
    </div>
  );
}
