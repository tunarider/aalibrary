import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent, type MouseEvent } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { openContextMenuForElement, openContextMenuFromEvent } from "../actions/contextMenuStore";
import { isMac } from "../actions/platform";
import { isTransferKey } from "../actions/shortcuts";
import { carryOf } from "../actions/transferActions";
import type { EditOp } from "../api";
import { errorMessage, repoErrorMessage } from "../api/errors";
import { t } from "../i18n";
import { useClipboard, type Clip } from "../state/clipboard";
import { useDrag } from "../state/drag";
import { useEdits } from "../state/edits";
import { useLibrary } from "../state/library";
import { Glyph } from "../shell/icons";
import { showProposals, useUi, type Selection } from "../state/ui";
import { isPlan, type DragCarry, type Spot } from "../transfer/plan";
import { dropTargetProps, useDragSource, useEdgeScroll, useHoverTimer } from "../transfer/useDragSource";
import { observeRectWithFallback } from "../util/virtualRect";
import { RenameInput } from "./RenameInput";
import styles from "./Tree.module.css";
import { aaLabel, bundleNodeId, flatten, folderNodeId, repoNodeId, type NodeId, type Row } from "./treeModel";
import { useTreeData } from "./useTreeData";

/** 트리의 묶음(또는 그 안의 AA)이 여는 탭. 저장소와 폴더는 탭을 만들지 않는다 */
export type NodeTarget = { kind: "bundle"; repoKey: string; id: string };
/** 저장 지점 하나를 보는 탭. id는 저장 지점의 ID */
export type PointTarget = { kind: "point"; repoKey: string; id: string };
/** AA 하나의 이전 모습들을 보는 탭. id는 AA의 ID */
export type VersionsTarget = { kind: "versions"; repoKey: string; id: string };
/** 받은 제안 하나를 검토하는 탭. id는 제안 번호의 문자열 */
export type ReviewTarget = { kind: "review"; repoKey: string; id: string };
/** 작업대의 탭이 보는 것 */
export type OpenTarget = NodeTarget | PointTarget | VersionsTarget | ReviewTarget;
type OpenHow = "preview" | "pin";

export const ROW_HEIGHT = 22;
/** jsdom처럼 크기를 잴 수 없을 때의 첫 크기 */
const INITIAL_RECT = { width: 240, height: 600 };
const INDENT = 12;

type NodeRow = Extract<Row, { type: "repo" | "folder" | "bundle" | "aa" }>;
type Expandable = Extract<Row, { type: "repo" | "folder" | "bundle" }>;

const isNode = (r: Row): r is NodeRow => r.type !== "note" && r.type !== "section";
const isExpandable = (r: Row): r is Expandable => r.type === "repo" || r.type === "folder" || r.type === "bundle";

function selectionOf(row: NodeRow): Selection {
  switch (row.type) {
    case "repo": return { repoKey: row.repo.key, kind: "repo", id: row.repo.key };
    case "folder": return { repoKey: row.repoKey, kind: "folder", id: row.folder.id };
    case "bundle": return { repoKey: row.repoKey, kind: "bundle", id: row.bundle.id };
    case "aa": return { repoKey: row.repoKey, kind: "aa", id: row.item.id, bundleId: row.bundleId };
  }
}

/** 이름 고치기가 반영할 편집 */
function renameOp(row: NodeRow, value: string): EditOp | null {
  switch (row.type) {
    case "repo": return { op: "set_repo_title", title: value };
    case "folder": return { op: "rename_folder", id: row.folder.id, name: value };
    case "bundle": return { op: "rename_bundle", id: row.bundle.id, title: value };
    case "aa": return null;
  }
}

/** 잘라낸 것으로 담겨 있는 줄인가 */
function isCutRow(row: NodeRow, clip: Clip | null): boolean {
  if (!clip?.cut || row.type === "repo") return false;
  const c = clip.carry;
  if (row.type === "aa") return c.kind === "entries" && c.repoKey === row.repoKey && c.bundleId === row.bundleId && c.ids.includes(row.item.id);
  const id = row.type === "folder" ? row.folder.id : row.bundle.id;
  return c.kind === row.type && c.repoKey === row.repoKey && c.id === id;
}

/** 놓는 곳의 줄 ID */
function spotNodeId(spot: Spot): NodeId {
  switch (spot.kind) {
    case "repo": return repoNodeId(spot.repoKey);
    case "folder": return folderNodeId(spot.repoKey, spot.id);
    case "bundle": return bundleNodeId(spot.repoKey, spot.id);
    case "entry": return `aa:${spot.repoKey}:${spot.bundleId}:${spot.id}`;
  }
}

/** 줄을 놓는 곳으로. nextId는 트리가 읽어 둔 그 묶음의 항목에서 찾는다 */
function spotOfRow(row: NodeRow, items: Map<NodeId, { id: string }[]>): Spot {
  switch (row.type) {
    case "repo": return { repoKey: row.repo.key, kind: "repo" };
    case "folder": return { repoKey: row.repoKey, kind: "folder", id: row.folder.id, path: row.path };
    case "bundle": return { repoKey: row.repoKey, kind: "bundle", id: row.bundle.id, parentId: row.path[row.path.length - 1] ?? null, path: row.path };
    case "aa": {
      const list = items.get(bundleNodeId(row.repoKey, row.bundleId)) ?? [];
      const at = list.findIndex((i) => i.id === row.item.id);
      return { repoKey: row.repoKey, kind: "entry", bundleId: row.bundleId, id: row.item.id, nextId: list[at + 1]?.id ?? null };
    }
  }
}

type DropMark = "into" | "before" | "refused";

function labelOf(row: NodeRow): string {
  switch (row.type) {
    case "repo": return row.repo.title;
    case "folder": return row.folder.name;
    case "bundle": return row.bundle.title;
    case "aa": return aaLabel(row.item.title, row.item.preview, t("tree.untitled"));
  }
}

export function Tree({ onOpen }: { onOpen(target: NodeTarget, how: OpenHow): void }) {
  const repos = useLibrary((s) => s.repos);
  const refreshing = useLibrary((s) => s.refreshing);
  const { expanded, children, items, failed } = useTreeData();
  const selection = useUi((s) => s.selection);
  const clip = useClipboard((s) => s.clip);
  const renaming = useUi((s) => s.renaming);
  const toggle = useTreeData((s) => s.toggle);
  const over = useDrag((s) => s.over);
  const carryKind = useDrag((s) => s.carry?.kind ?? null);

  const rows = useMemo(
    () => flatten({ repos, expanded, children, items, failed }),
    [repos, expanded, children, items, failed],
  );

  const scrollRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 10,
    initialRect: INITIAL_RECT,
    observeElementRect: observeRectWithFallback(INITIAL_RECT),
  });

  useEdgeScroll(scrollRef);

  // 끄는 중에 놓는 곳 위의 줄과 그 표시. 접힌 줄 위에 머물면 펼친다(묶음은 AA를 들었을 때만)
  const overId = over ? spotNodeId(over.spot) : null;
  const dropMark = (row: NodeRow): DropMark | undefined =>
    !over || row.id !== overId ? undefined : !isPlan(over.plan) ? "refused" : row.type === "aa" ? "before" : "into";
  const overRow = overId === null ? undefined : rows.find((r) => r.id === overId);
  const expandKey = overRow && carryKind !== "repo" && isExpandable(overRow) && !overRow.expanded && (overRow.type !== "bundle" || carryKind === "entries") ? overRow.id : null;
  useHoverTimer(expandKey, (id) => {
    if (!useTreeData.getState().expanded.has(id)) toggle(id);
  });

  const [focusId, setFocusId] = useState<NodeId | null>(null);
  const pendingFocus = useRef<NodeId | null>(null);
  const firstNode = rows.find(isNode);
  const activeId = rows.some((r) => r.id === focusId && isNode(r)) ? focusId : (firstNode?.id ?? null);
  const virtualItems = virtualizer.getVirtualItems();
  const tabId = virtualItems.some((v) => rows[v.index]?.id === activeId) ? activeId : rows[virtualItems[0]?.index]?.id;

  // 키보드로 옮긴 초점은 그 줄이 그려진 뒤에 준다
  useEffect(() => {
    const want = pendingFocus.current;
    if (!want) return;
    const el = Array.from(scrollRef.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? []).find(
      (e) => e.dataset.nodeId === want,
    );
    if (el) {
      pendingFocus.current = null;
      el.focus();
    }
  });

  const isRenaming = (row: NodeRow): boolean => {
    if (!renaming || row.type === "aa") return false;
    const t0 = selectionOf(row);
    return renaming.kind === t0.kind && renaming.id === t0.id && renaming.repoKey === t0.repoKey;
  };

  // 이름을 고칠 줄이 화면 밖이면 그 자리로 스크롤한다
  const renamingIndex = renaming ? rows.findIndex((r) => isNode(r) && isRenaming(r)) : -1;
  useEffect(() => {
    if (renamingIndex >= 0) virtualizer.scrollToIndex(renamingIndex);
  }, [renamingIndex, virtualizer]);

  // 이름 고치기가 끝났는데 초점이 갈 곳을 잃었으면 그 줄로 돌려준다(Enter와 Esc를 누른 경우)
  const wasRenaming = useRef<NodeId | null>(null);
  const renamingId = renamingIndex >= 0 ? rows[renamingIndex].id : null;
  useEffect(() => {
    if (renamingId) {
      wasRenaming.current = renamingId;
    } else if (wasRenaming.current) {
      const id = wasRenaming.current;
      wasRenaming.current = null;
      if (document.activeElement === document.body || document.activeElement === null) {
        pendingFocus.current = id;
        setFocusId(id);
      }
    }
  }, [renamingId]);

  const finishRename = (): void => useUi.getState().stopRename();

  const commitRename = async (row: NodeRow, value: string): Promise<void> => {
    const op = renameOp(row, value);
    if (!op) return;
    await useEdits.getState().apply(row.type === "repo" ? row.repo.key : row.repoKey, op);
    finishRename();
  };

  const moveFocus = (index: number): void => {
    pendingFocus.current = rows[index].id;
    setFocusId(rows[index].id);
    virtualizer.scrollToIndex(index);
  };

  /** 고른다. 저장소와 폴더는 펼침을 뒤집고(탭을 만들지 않는다), 묶음과 AA는 그 묶음의 탭을 연다 */
  const activate = (row: NodeRow, how: OpenHow): void => {
    useUi.getState().select(selectionOf(row));
    if (row.type === "repo" || row.type === "folder") {
      toggle(row.id);
      return;
    }
    onOpen({ kind: "bundle", repoKey: row.repoKey, id: row.type === "aa" ? row.bundleId : row.bundle.id }, how);
  };

  const isSelected = (row: NodeRow): boolean => {
    if (!selection) return false;
    const t0 = selectionOf(row);
    return selection.kind === t0.kind && selection.id === t0.id && selection.repoKey === t0.repoKey && (row.type !== "aa" || selection.bundleId === row.bundleId);
  };

  // 새로 고른 줄이 화면 밖이면 그 자리로 스크롤한다. 줄이 아직 없으면(펼치는 중) 나타날 때 한다
  const selectedIndex = selection ? rows.findIndex((r) => isNode(r) && isSelected(r)) : -1;
  const scrolledFor = useRef<Selection | null>(null);
  useEffect(() => {
    if (selection === scrolledFor.current || selectedIndex < 0) return;
    scrolledFor.current = selection;
    virtualizer.scrollToIndex(selectedIndex);
  }, [selection, selectedIndex, virtualizer]);

  /** 키보드로 그 줄의 메뉴를 연다 */
  const openMenuAt = (row: NodeRow): void => {
    const el = Array.from(scrollRef.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? []).find((x) => x.dataset.nodeId === row.id);
    if (el) openContextMenuForElement(el, selectionOf(row));
  };

  /** 복사, 잘라내기, 붙여넣기는 초점이 있는 줄에 한다. 일은 앱 전체의 단축키와 문서의 clipboard 이벤트가 한다 */
  const selectFocused = (target: EventTarget): void => {
    const el = target instanceof Element ? target.closest<HTMLElement>('[role="treeitem"]') : null;
    const row = rows.find((r) => isNode(r) && r.id === el?.dataset.nodeId);
    if (row && isNode(row)) useUi.getState().select(selectionOf(row));
  };
  const onClipboard = (e: ClipboardEvent<HTMLDivElement>): void => selectFocused(e.target);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    const cur = rows.findIndex((r) => r.id === activeId);
    if (cur < 0) return;
    const row = rows[cur];
    if (!isNode(row)) return;
    if (isTransferKey(e, isMac())) {
      selectFocused(e.target);
      return;
    }
    // 잘라내기를 푼다. 이름 칸의 Esc는 그 칸의 일이다
    if (e.key === "Escape") {
      if ((e.target as HTMLElement).getAttribute("role") === "treeitem" && useClipboard.getState().clip?.cut) useClipboard.getState().clear();
      return;
    }
    const step = (dir: 1 | -1): void => {
      for (let i = cur + dir; i >= 0 && i < rows.length; i += dir) {
        if (isNode(rows[i])) return moveFocus(i);
      }
    };
    switch (e.key) {
      case "ArrowDown": step(1); break;
      case "ArrowUp": step(-1); break;
      case "ArrowRight":
        if (isExpandable(row) && !row.expanded) toggle(row.id);
        break;
      case "ArrowLeft":
        if (isExpandable(row) && row.expanded) {
          toggle(row.id);
        } else {
          for (let i = cur - 1; i >= 0; i--) {
            if (isNode(rows[i]) && rows[i].depth < row.depth) return moveFocus(i), e.preventDefault();
          }
        }
        break;
      case "Enter": activate(row, "preview"); break;
      case "ContextMenu": openMenuAt(row); break;
      case "i":
      case "I":
        // 받은 제안 배지는 줄 안의 단추라 탭으로 가지 않는다. 저장소 줄에 초점이 있으면 I로 그 목록을 연다
        if (row.type !== "repo" || row.repo.inbox === 0 || e.ctrlKey || e.metaKey || e.altKey) return;
        if ((e.target as HTMLElement).getAttribute("role") !== "treeitem") return;
        showProposals();
        break;
      case "F2":
      case "Delete":
      case "Backspace":
        // 키로 하는 일(이름 바꾸기, 삭제)은 초점이 있는 줄에 하게 한다. 일은 앱 전체의 단축키가 한다
        if (e.key !== "Backspace" || isMac()) useUi.getState().select(selectionOf(row));
        return;
      case "F10":
        if (!e.shiftKey) return;
        openMenuAt(row);
        break;
      default: return;
    }
    e.preventDefault();
  };

  return (
    <div ref={scrollRef} className={styles.scroll} role="tree" tabIndex={-1} aria-label={t("tree.label")} onKeyDown={onKeyDown} onCopy={onClipboard} onCut={onClipboard} onPaste={onClipboard}>
      <div className={styles.sizer} style={{ height: virtualizer.getTotalSize() }}>
        {virtualItems.map((v) => {
          const row = rows[v.index];
          const style = { top: v.start, paddingLeft: 8 + row.depth * INDENT };
          if (row.type === "note") return <NoteRow key={row.id} row={row} style={style} />;
          if (row.type === "section") {
            return (
              <div key={row.id} className={`${styles.row} ${styles.sec}`} style={style} role="separator" aria-label={row.item.title ?? ""}>
                <span className={styles.nm}>{row.item.title}</span>
              </div>
            );
          }
          return (
            <NodeItem
              key={row.id}
              row={row}
              style={style}
              selected={isSelected(row)}
              cut={isCutRow(row, clip)}
              drop={dropMark(row)}
              renaming={isRenaming(row)}
              dragging={() => {
                if (isRenaming(row)) return null;
                // 저장소 줄을 끌면 목록의 순서를 바꾼다
                const carry: DragCarry | null = row.type === "repo" ? { repoKey: row.repo.key, kind: "repo" } : carryOf(selectionOf(row));
                return carry ? { carry, label: labelOf(row) } : null;
              }}
              spot={() => spotOfRow(row, items)}
              onRename={(value) => commitRename(row, value)}
              onRenameCancel={finishRename}
              tabbable={row.id === tabId}
              refreshing={row.type === "repo" && refreshing[row.repo.key] === "running"}
              onFocus={() => setFocusId(row.id)}
              onToggle={() => toggle(row.id)}
              onClick={() => activate(row, "preview")}
              onDoubleClick={() => activate(row, "pin")}
              onContextMenu={(e) => openContextMenuFromEvent(e, selectionOf(row))}
            />
          );
        })}
      </div>
    </div>
  );
}

function NoteRow({ row, style }: { row: Extract<Row, { type: "note" }>; style: object }) {
  const text =
    row.note === "loading" ? t("tree.loading")
    : row.note === "empty" ? t("tree.empty")
    : row.note === "no_content" ? t("tree.noContent")
    : errorMessage(row.error);
  return (
    <div className={`${styles.row} ${styles.note}`} style={style}>
      <span className={styles.nm}>{text}</span>
    </div>
  );
}

interface ItemProps {
  row: NodeRow;
  style: object;
  selected: boolean;
  cut: boolean;
  /** 끄는 중에 이 줄이 놓는 곳이면 그 표시 */
  drop: DropMark | undefined;
  renaming: boolean;
  /** 이 줄을 끌면 드는 것. 끌 수 없으면 null */
  dragging(): { carry: DragCarry; label: string } | null;
  spot(): Spot;
  onRename(value: string): Promise<void>;
  onRenameCancel(): void;
  tabbable: boolean;
  refreshing: boolean;
  onFocus(): void;
  onToggle(): void;
  onClick(): void;
  onDoubleClick(): void;
  onContextMenu(e: MouseEvent<HTMLElement>): void;
}

function NodeItem({ row, style, selected, cut, drop, renaming, dragging, spot, onRename, onRenameCancel, tabbable, refreshing, onFocus, onToggle, onClick, onDoubleClick, onContextMenu }: ItemProps) {
  const expandable = isExpandable(row);
  const { onPointerDown } = useDragSource(dragging);
  const cls = [styles.row, styles[row.type], selected ? styles.on : ""].join(" ");
  const twisty = (e: MouseEvent): void => {
    e.stopPropagation();
    onToggle();
  };
  return (
    <div
      role="treeitem"
      className={cls}
      style={style}
      data-node-id={row.id}
      aria-level={row.depth + 1}
      aria-selected={selected}
      data-cut={cut ? "true" : undefined}
      data-drop={drop}
      aria-expanded={expandable ? row.expanded : undefined}
      tabIndex={tabbable ? 0 : -1}
      onFocus={onFocus}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      onPointerDown={onPointerDown}
      {...dropTargetProps(spot)}
    >
      <span className={styles.tw} data-testid={expandable ? "twisty" : undefined} aria-hidden="true" onClick={expandable ? twisty : undefined} onDoubleClick={expandable ? (e) => e.stopPropagation() : undefined}>
        {expandable ? (row.expanded ? "▼" : "▶") : ""}
      </span>
      {expandable && <Glyph kind={row.type} className={styles.gl} />}
      {renaming ? (
        <RenameInput initial={labelOf(row)} ariaLabel={t("tree.rename")} onCommit={onRename} onCancel={onRenameCancel} />
      ) : (
        <span className={styles.nm}>{labelOf(row)}</span>
      )}
      {row.type === "bundle" && <span className={styles.n}>{row.bundle.aaCount}</span>}
      {row.type === "repo" && row.repo.branch !== row.repo.defaultBranch && (
        <span className={styles.addr} title={t("tree.branch", { name: row.repo.branch })}>{row.repo.branch}</span>
      )}
      {row.type === "repo" && <RepoMarks repo={row.repo} refreshing={refreshing} />}
    </div>
  );
}

/** 줄 끝의 작은 기호. 읽어 주는 이름이 있다 */
function Flag({ label, path }: { label: string; path: string }) {
  return (
    <svg className={styles.flag} viewBox="0 0 12 12" role="img" aria-label={label}>
      <title>{label}</title>
      <path d={path} />
    </svg>
  );
}

/** 집: 이 컴퓨터에만 있는 저장소 */
const HOUSE = "M2 6L6 2.5L10 6M3 5.2V10H9V5.2";
/** 자물쇠: 읽기만 되는 저장소 */
const LOCK = "M3 5.5H9V10H3ZM4.2 5.5V4A1.8 1.8 0 0 1 7.8 4V5.5";

function RepoMarks({ repo, refreshing }: { repo: Extract<Row, { type: "repo" }>["repo"]; refreshing: boolean }) {
  const pendingLabel = t(repo.linked ? "tree.pending.published" : "tree.pending", { n: repo.pending });
  const inboxLabel = t("tree.inbox", { n: repo.inbox });
  return (
    <>
      {repo.needsAppUpdate && (
        <span className={styles.badge} title={t("tree.needsAppUpdate")}>{t("tree.updateBadge")}</span>
      )}
      {refreshing && <i className={styles.spin} role="status" aria-label={t("tree.refreshing")} />}
      {repo.pending > 0 && (
        <span className={styles.count} data-unsaved="true" role="img" aria-label={pendingLabel} title={pendingLabel}>{repo.pending}</span>
      )}
      {repo.inbox > 0 && (
        <button
          type="button"
          className={styles.inbox}
          aria-label={inboxLabel}
          title={t("tree.inbox.open", { n: repo.inbox })}
          tabIndex={-1}
          onPointerDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            showProposals();
          }}
        >
          {repo.inbox}
        </button>
      )}
      {!repo.linked && <Flag label={t("tree.unlinked")} path={HOUSE} />}
      {repo.linked && !repo.editable && <Flag label={t("tree.readOnly")} path={LOCK} />}
      {repo.lastError && (
        <i className={styles.mark} role="img" title={repoErrorMessage(repo)} aria-label={repoErrorMessage(repo)} />
      )}
    </>
  );
}
