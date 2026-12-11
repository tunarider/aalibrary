import { useMemo, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import type { ChangeView, ReviewGroup } from "../api";
import { t } from "../i18n";
import { changeText } from "../side/PendingPanel";
import { observeRectWithFallback } from "../util/virtualRect";
import styles from "./review.module.css";

const ROW_HEIGHT = 22;
/** jsdom처럼 크기를 잴 수 없을 때의 첫 크기 */
const INITIAL_RECT = { width: 280, height: 600 };
const INDENT = 12;

type Row =
  | { type: "folder"; key: string; path: string[] }
  | { type: "group"; key: string; group: ReviewGroup; depth: number }
  | { type: "change"; key: string; group: string; change: ChangeView; depth: number }
  | { type: "loading"; key: string; depth: number };

const changeKey = (c: ChangeView): string => ("id" in c ? `${c.kind}:${c.id}` : c.kind);

/** 폴더 경로 줄, 무리 줄, 펼친 무리의 변경 줄을 한 줄로 늘어놓는다 */
function flatten(groups: ReviewGroup[], expanded: Record<string, ChangeView[] | undefined>, opening: ReadonlySet<string>): Row[] {
  const rows: Row[] = [];
  let lastPath: string | null = null;
  for (const g of groups) {
    const path = JSON.stringify(g.path);
    if (path !== lastPath && g.path.length > 0) rows.push({ type: "folder", key: `f:${path}`, path: g.path });
    lastPath = path;
    const depth = g.path.length > 0 ? 1 : 0;
    rows.push({ type: "group", key: `g:${g.id}`, group: g, depth });
    const list = expanded[g.id];
    if (list) {
      list.forEach((change, i) => rows.push({ type: "change", key: `c:${g.id}:${i}:${changeKey(change)}`, group: g.id, change, depth: depth + 1 }));
    } else if (opening.has(g.id)) {
      rows.push({ type: "loading", key: `l:${g.id}`, depth: depth + 1 });
    }
  }
  return rows;
}

interface Props {
  groups: ReviewGroup[];
  /** 펼친 무리의 변경 */
  expanded: Record<string, ChangeView[] | undefined>;
  selected: { group: string; change: ChangeView } | null;
  /** 끝나면(읽었거나 실패했으면) 풀린다 */
  onExpand(group: string): Promise<void>;
  onCollapse(group: string): void;
  onSelect(group: string, change: ChangeView): void;
}

/**
 * 검토의 변경을 묶음마다 모은 무리. 폴더 경로로 묶어 접힌 채 보이고(무리마다 건수), 펼칠 때 그 무리만 읽는다.
 * 변경이 수천 건이어도 보이는 줄만 그린다
 */
export function ChangeGroups({ groups, expanded, selected, onExpand, onCollapse, onSelect }: Props) {
  /** 펼치기를 눌렀고 아직 변경이 오지 않은 무리 */
  const [opening, setOpening] = useState<ReadonlySet<string>>(new Set());
  const rows = useMemo(() => flatten(groups, expanded, opening), [groups, expanded, opening]);
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollEl,
    estimateSize: () => ROW_HEIGHT,
    overscan: 10,
    initialRect: INITIAL_RECT,
    observeElementRect: observeRectWithFallback(INITIAL_RECT),
  });

  const settle = (id: string): void =>
    setOpening((s) => {
      if (!s.has(id)) return s;
      const n = new Set(s);
      n.delete(id);
      return n;
    });

  const toggle = (g: ReviewGroup): void => {
    if (expanded[g.id] !== undefined || opening.has(g.id)) {
      settle(g.id);
      onCollapse(g.id);
      return;
    }
    setOpening((s) => new Set(s).add(g.id));
    void onExpand(g.id).finally(() => settle(g.id));
  };

  const isOn = (group: string, c: ChangeView): boolean =>
    selected !== null && selected.group === group && changeKey(selected.change) === changeKey(c);

  return (
    <div ref={setScrollEl} className={styles.list} role="list" aria-label={t("review.changes")}>
      <div className={styles.rows} style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map((v) => {
          const row = rows[v.index];
          const style = { top: v.start, paddingLeft: 8 + ("depth" in row ? row.depth * INDENT : 0) };
          switch (row.type) {
            case "folder":
              return (
                <div key={row.key} role="listitem" className={`${styles.row} ${styles.folder}`} style={style}>
                  {row.path.join(" › ")}
                </div>
              );
            case "group": {
              const open = expanded[row.group.id] !== undefined || opening.has(row.group.id);
              const name = row.group.id === "" ? t("review.repoGroup") : row.group.title;
              return (
                <div key={row.key} role="listitem" className={styles.row} style={style}>
                  <button
                    type="button"
                    className={styles.rowBtn}
                    aria-expanded={open}
                    aria-label={t("review.groupLabel", { name, n: row.group.count })}
                    onClick={() => toggle(row.group)}
                  >
                    <span className={styles.tw} aria-hidden="true">{open ? "▼" : "▶"}</span>
                    <span className={styles.name}>{name}</span>
                    <span className={styles.count}>{t("review.groupCount", { n: row.group.count })}</span>
                  </button>
                </div>
              );
            }
            case "change": {
              const on = isOn(row.group, row.change);
              return (
                <div key={row.key} role="listitem" className={styles.row} style={style} data-on={on ? "true" : undefined}>
                  <button
                    type="button"
                    className={styles.rowBtn}
                    data-change=""
                    aria-current={on ? "true" : undefined}
                    onClick={() => onSelect(row.group, row.change)}
                  >
                    <span className={styles.name}>{changeText(row.change)}</span>
                  </button>
                </div>
              );
            }
            case "loading":
              return (
                <div key={row.key} role="listitem" className={`${styles.row} ${styles.loading}`} style={style}>{t("bench.loading")}</div>
              );
          }
        })}
      </div>
    </div>
  );
}
