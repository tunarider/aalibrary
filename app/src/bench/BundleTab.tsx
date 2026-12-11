import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type CSSProperties, type KeyboardEvent } from "react";
import { defaultRangeExtractor, useVirtualizer, type Range } from "@tanstack/react-virtual";
import { openContextMenuFromEvent } from "../actions/contextMenuStore";
import { isMac } from "../actions/platform";
import { isTransferKey } from "../actions/shortcuts";
import { addAa, contextFor, runAction } from "../actions/registry";
import { AaPlate, plateHeightForLines, plateHeightPx } from "../aa/AaPlate";
import { fontSetById, scaled } from "../aa/fontSets";
import { PLATE_GAP_PX, PLATE_PAD_LEFT_PX, PLATE_PAD_RIGHT_PX, SECTION_ROW_PX, displayColumns } from "../aa/metrics";
import { api, isAppError } from "../api";
import type { BundleView, EntryView } from "../api";
import { errorMessage } from "../api/errors";
import { t } from "../i18n";
import { RenameInput } from "../nav/RenameInput";
import { useClipboard } from "../state/clipboard";
import { isEditable, useEdits } from "../state/edits";
import { useLibrary } from "../state/library";
import { tabIdOf, useTabs } from "../state/tabs";
import { useUi, type Selection } from "../state/ui";
import { observeRectWithFallback } from "../util/virtualRect";
import { BodyEditor, EDITOR_MIN_LINES } from "./BodyEditor";
import styles from "./BundleTab.module.css";
import { useBundleDrag } from "./useBundleDrag";
import { useScrollMemory } from "./useScrollMemory";

const INITIAL_RECT = { width: 800, height: 600 };
const PAD_START = 20;
const PAD_END = 60;
const SIDE_PAD = 34;

type Row =
  | { kind: "section"; id: string; title: string }
  | { kind: "aa"; id: string; no: number; title: string | null; tags: string[]; body: string };

function toRows(entries: EntryView[]): Row[] {
  let no = 0;
  return entries.map((e) => (e.kind === "section" ? { kind: "section", id: e.id, title: e.title } : { kind: "aa", id: e.id, no: ++no, title: e.title, tags: e.tags, body: e.body }));
}

const lf = (text: string): string => text.replace(/\r\n?/g, "\n");

export function BundleTab({ repoKey, bundleId }: { repoKey: string; bundleId: string }) {
  const version = useLibrary((s) => s.version[repoKey] ?? 0);
  const repoTitle = useLibrary((s) => s.repos.find((r) => r.key === repoKey)?.title ?? repoKey);
  const fontSetId = useUi((s) => s.fontSetId);
  const zoom = useUi((s) => s.zoom);
  const selection = useUi((s) => s.selection);
  const clip = useClipboard((s) => s.clip);
  const cutIds = clip?.cut && clip.carry.kind === "entries" && clip.carry.repoKey === repoKey && clip.carry.bundleId === bundleId ? clip.carry.ids : null;
  const fontSet = fontSetById(fontSetId);
  const editable = useLibrary((s) => isEditable(s.repos.find((r) => r.key === repoKey)));
  const editingBody = useUi((s) => s.editingBody);
  const editingSection = useUi((s) => s.editingSection);
  const focusAa = useUi((s) => s.focusAa);
  const pending = useEdits((s) => s.pending[repoKey]);
  const mineBody = editingBody?.repoKey === repoKey && editingBody.bundleId === bundleId ? editingBody : null;
  const mineSection = editingSection?.repoKey === repoKey && editingSection.bundleId === bundleId ? editingSection : null;
  /** 입력란의 줄 수. 줄 높이를 다시 재는 데 쓴다 */
  const [editLines, setEditLines] = useState(EDITOR_MIN_LINES);
  const onLines = useCallback((n: number) => setEditLines(n), []);
  // 저장 지점 이후에 더하거나 고치거나 옮긴 AA
  const changedIds = useMemo(() => {
    const ids = new Set<string>();
    for (const c of pending?.changes ?? []) {
      if ((c.kind === "item_added" || c.kind === "item_modified" || c.kind === "item_moved") && c.bundleId === bundleId && !c.section) ids.add(c.id);
    }
    return ids;
  }, [pending, bundleId]);

  const [view, setView] = useState<BundleView | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [gone, setGone] = useState(false);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  const alive = useRef(true);
  const hasView = useRef(false);
  /** 지금 보이는 내용을 읽기 시작할 때의 저장소 version */
  const loadedVersion = useRef(-1);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const load = useCallback(async (): Promise<void> => {
    const mine = ++seq.current;
    const ver = useLibrary.getState().version[repoKey] ?? 0;
    setLoading(true);
    try {
      const v = await api.bundle(repoKey, bundleId);
      if (!alive.current || mine !== seq.current) return;
      loadedVersion.current = ver;
      hasView.current = true;
      setView(v);
      setError(null);
      setGone(false);
      useLibrary.getState().setBundle(repoKey, v);
      useTabs.getState().setTitle(tabIdOf({ kind: "bundle", repoKey, id: bundleId }), v.info.title);
      const sel = useUi.getState().selection;
      // 고른 AA가 없어졌으면 이 묶음으로 옮긴다(비우면 지금 다루는 저장소가 다른 탭의 것으로 뛴다)
      if (sel?.kind === "aa" && sel.repoKey === repoKey && sel.bundleId === bundleId && !v.entries.some((e) => e.id === sel.id)) {
        useUi.getState().select({ repoKey, kind: "bundle", id: bundleId });
      }
    } catch (e) {
      if (!alive.current || mine !== seq.current) return;
      if (hasView.current && isAppError(e) && e.code === "unknown_bundle") setGone(true);
      else {
        setError(e);
        // 처음부터 없는 묶음이면 제목을 알 길이 없으므로 고정 문구를 쓴다
        if (!hasView.current && isAppError(e) && e.code === "unknown_bundle") {
          useTabs.getState().setTitle(tabIdOf({ kind: "bundle", repoKey, id: bundleId }), t("bench.goneTitle"));
        }
      }
    } finally {
      if (alive.current && mine === seq.current) setLoading(false);
    }
  }, [repoKey, bundleId]);

  // 처음과 저장소의 version이 바뀔 때마다 읽는다. 읽는 동안 이전 내용은 그대로 둔다
  useEffect(() => {
    void load();
  }, [load, version]);

  // 고치던 판이 다시 읽은 목록에서 사라져도(실행 취소 등) 입력란과 글은 남긴다. 반영이 실패했다고 알리고 사용자가 정한다
  const editId = mineBody?.id ?? null;
  const [kept, setKept] = useState<{ row: Row; at: number } | null>(null);
  const baseRows = useMemo(() => toRows(view?.entries ?? []), [view]);
  useEffect(() => {
    if (editId === null) {
      setKept(null);
      return;
    }
    const at = baseRows.findIndex((r) => r.id === editId);
    if (at >= 0) setKept({ row: baseRows[at], at });
  }, [baseRows, editId]);
  const rows = useMemo(() => {
    if (editId === null || baseRows.some((r) => r.id === editId) || kept?.row.id !== editId) return baseRows;
    const out = [...baseRows];
    out.splice(Math.min(kept.at, out.length), 0, kept.row);
    return out;
  }, [baseRows, editId, kept]);
  const editIndex = editId === null ? -1 : rows.findIndex((r) => r.id === editId);
  const heights = useMemo(
    () =>
      rows.map((r, i) =>
        r.kind === "section"
          ? SECTION_ROW_PX
          : i === editIndex
            ? plateHeightForLines(Math.max(editLines, EDITOR_MIN_LINES), fontSet, zoom)
            : plateHeightPx(r.body, fontSet, zoom),
      ),
    [rows, fontSet, zoom, editIndex, editLines],
  );
  const minWidth = useMemo(() => {
    const { fontSizePx } = scaled(fontSet, zoom);
    let cols = 0;
    for (const r of rows) if (r.kind === "aa") cols = Math.max(cols, displayColumns(r.body));
    return Math.ceil((cols * fontSizePx) / 2) + PLATE_PAD_LEFT_PX + PLATE_PAD_RIGHT_PX + SIDE_PAD * 2;
  }, [rows, fontSet, zoom]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => heights[i],
    overscan: 4,
    // 입력 중인 판은 화면 밖으로 굴려도 그려 둔다(쓰던 글이 사라지지 않게)
    rangeExtractor: (range: Range) => {
      const base = defaultRangeExtractor(range);
      return editIndex >= 0 && !base.includes(editIndex) ? [...base, editIndex].sort((a, b) => a - b) : base;
    },
    paddingStart: PAD_START,
    paddingEnd: PAD_END,
    initialRect: INITIAL_RECT,
    observeElementRect: observeRectWithFallback(INITIAL_RECT),
  });
  // 높이를 동적으로 재지 않으므로, 줄이나 글꼴, 배율이 바뀌면 직접 다시 계산시킨다
  useLayoutEffect(() => {
    virtualizer.measure();
  }, [virtualizer, heights]);

  // 밖에서(트리나 검색) 이 묶음의 AA가 골라지면 그 줄이 보이게 한다. 다시 읽기로는 움직이지 않는다
  const scrolledFor = useRef<unknown>(null);
  useEffect(() => {
    if (selection?.kind !== "aa" || selection.repoKey !== repoKey || selection.bundleId !== bundleId) return;
    if (scrolledFor.current === selection) return;
    const at = rows.findIndex((r) => r.id === selection.id);
    if (at < 0) return;
    scrolledFor.current = selection;
    virtualizer.scrollToIndex(at, { align: "auto" });
  }, [selection, rows, repoKey, bundleId, virtualizer]);

  // 본문 편집이 열리면 그 판이 보이게 한다(새로 만든 판은 다시 읽은 뒤에야 생긴다)
  const scrolledEdit = useRef<unknown>(null);
  useEffect(() => {
    if (!mineBody || scrolledEdit.current === mineBody || editIndex < 0) return;
    scrolledEdit.current = mineBody;
    virtualizer.scrollToIndex(editIndex, { align: "auto" });
  }, [mineBody, editIndex, virtualizer]);
  // 이 탭이 닫히면 열려 있던 입력은 닫는다
  useEffect(
    () => () => {
      const ui = useUi.getState();
      const b = ui.editingBody;
      if (b?.repoKey === repoKey && b.bundleId === bundleId) ui.stopBodyEdit();
      const sct = ui.editingSection;
      if (sct?.repoKey === repoKey && sct.bundleId === bundleId) ui.stopSectionEdit();
    },
    [repoKey, bundleId],
  );

  const aaSelection = (id: string): Selection => ({ repoKey, kind: "aa", id, bundleId });
  const copy = (id: string, body: string): void => {
    void runAction("aa.copyBody", contextFor(aaSelection(id), body));
  };

  // 키보드: 판 하나만 탭으로 닿고(고른 것, 없으면 처음 그려진 것), 화살표와 Home/End로 AA 사이를 옮긴다.
  // 옮겨 갈 판이 아직 그려지지 않았을 수 있어 먼저 스크롤하고, 그려지면 초점을 준다
  const selectedId =
    selection?.kind === "aa" && selection.repoKey === repoKey && selection.bundleId === bundleId ? selection.id : null;
  const pendingFocus = useRef<string | null>(null);
  const follow = useRef<{ id: string; at: number } | null>(null);
  const plateEl = (id: string): HTMLElement | null =>
    scrollRef.current?.querySelector<HTMLElement>(`[data-aa-id="${id}"] [role="listitem"]`) ?? null;
  // 밖(지우기 동작)에서 이 묶음의 판으로 초점을 옮기라고 하면 따른다
  useEffect(() => {
    if (!focusAa || focusAa.repoKey !== repoKey) return;
    const at = rows.findIndex((r) => r.id === focusAa.id);
    if (at < 0) return;
    scrolledFor.current = selection;
    virtualizer.scrollToIndex(at, { align: "auto" });
    pendingFocus.current = focusAa.id;
    follow.current = { id: focusAa.id, at };
    useUi.getState().requestAaFocus(null);
  }, [focusAa, rows, repoKey, selection, virtualizer]);
  // 초점을 준 판이 다시 읽은 목록에서 자리를 옮겼으면(위아래로 옮기기) 그 자리로 따라간다
  useEffect(() => {
    const f = follow.current;
    if (!f) return;
    const at = rows.findIndex((r) => r.id === f.id);
    if (at < 0 || at === f.at) return;
    follow.current = null;
    virtualizer.scrollToIndex(at, { align: "auto" });
  }, [rows, virtualizer]);
  useEffect(() => {
    const id = pendingFocus.current;
    if (id === null) return;
    // 그 사이 다른 것을 골랐으면 초점을 옮기지 않는다
    if (id !== selectedId) {
      pendingFocus.current = null;
      return;
    }
    const el = plateEl(id);
    if (el) {
      pendingFocus.current = null;
      el.focus();
    }
  });
  const moveTo = (at: number): void => {
    const row = rows[at];
    if (row?.kind !== "aa") return;
    const sel = aaSelection(row.id);
    // 밖에서 고른 것이 아니므로 아래의 스크롤 효과가 다시 움직이지 않게 한다
    scrolledFor.current = sel;
    useUi.getState().select(sel);
    virtualizer.scrollToIndex(at, { align: "auto" });
    pendingFocus.current = row.id;
  };
  // 탭마다 스크롤 위치를 기억한다. 고른 AA로 가라는 요청이 있으면 그쪽이 먼저다.
  // 기억한 자리로 갔으면 지금 고른 AA로는 다시 굴리지 않는다(새로 고른 것은 따라간다)
  const onScroll = useScrollMemory(
    scrollRef,
    tabIdOf({ kind: "bundle", repoKey, id: bundleId }),
    view !== null,
    () => {
      const f = useUi.getState().focusAa;
      return f !== null && f.repoKey === repoKey && rows.some((r) => r.id === f.id);
    },
    () => {
      scrolledFor.current = useUi.getState().selection;
    },
  );
  // 끌어 놓기. 옮겨 놓인 판으로 굴린다. 그 편집 뒤의 내용을 아직 읽지 않았으면 읽은 뒤에 한 번
  const landing = useRef<{ id: string; version: number } | null>(null);
  const drag = useBundleDrag({
    repoKey, bundleId, view, rows, editable, scrollRef,
    editingBodyId: mineBody?.id ?? null,
    editingSectionId: mineSection?.id ?? null,
    onLanded: (id) => {
      const version = useLibrary.getState().version[repoKey] ?? 0;
      const at = rows.findIndex((r) => r.id === id);
      if (loadedVersion.current < version) landing.current = { id, version };
      else if (at >= 0) virtualizer.scrollToIndex(at, { align: "auto" });
    },
  });
  useEffect(() => {
    const l = landing.current;
    if (!l || loadedVersion.current < l.version) return;
    landing.current = null;
    const at = rows.findIndex((r) => r.id === l.id);
    if (at >= 0) virtualizer.scrollToIndex(at, { align: "auto" });
  }, [rows, virtualizer]);
  const aaIndexes = (): number[] => rows.flatMap((r, i) => (r.kind === "aa" ? [i] : []));
  /** 복사, 잘라내기, 붙여넣기는 초점이 있는 판에 한다. 일은 앱 전체의 단축키와 문서의 clipboard 이벤트가 한다 */
  const onClipboard = (e: ClipboardEvent<HTMLDivElement>): void => {
    const id = (e.target as HTMLElement).closest<HTMLElement>("[data-aa-id]")?.dataset.aaId;
    if (id) useUi.getState().select(aaSelection(id));
  };
  const onListKey = (e: KeyboardEvent<HTMLDivElement>): void => {
    // 판 자체에 초점이 있을 때만. 복사 단추 위의 Enter와 Space는 단추가 받는다
    const target = e.target as HTMLElement;
    if (target.getAttribute("role") !== "listitem") return;
    const id = target.closest<HTMLElement>("[data-aa-id]")?.dataset.aaId;
    const at = rows.findIndex((r) => r.id === id);
    if (at < 0) return;
    if (isTransferKey(e, isMac())) {
      useUi.getState().select(aaSelection(rows[at].id));
      return;
    }
    if (e.key === "Escape") {
      if (useClipboard.getState().clip?.cut) useClipboard.getState().clear();
      return;
    }
    const aas = aaIndexes();
    const pos = aas.indexOf(at);
    if (e.key === "ArrowDown") moveTo(aas[Math.min(pos + 1, aas.length - 1)]);
    else if (e.key === "ArrowUp") moveTo(aas[Math.max(pos - 1, 0)]);
    else if (e.key === "Home") moveTo(aas[0]);
    else if (e.key === "End") moveTo(aas[aas.length - 1]);
    else if (e.key === "Enter" && editable) void runAction("aa.editBody", contextFor(aaSelection(rows[at].id)));
    else if (e.key === "Enter" || e.key === " ") useUi.getState().select(aaSelection(rows[at].id));
    else return;
    e.preventDefault();
  };

  /** 본문을 반영한다. 처음과 같으면(줄바꿈은 LF로 맞춘 뒤) 보내지 않는다. 실패하면 던져서 입력란을 열어 둔다 */
  const commitBody = async (row: Row & { kind: "aa" }, body: string): Promise<void> => {
    if (lf(body) !== lf(row.body)) {
      await useEdits.getState().apply(repoKey, { op: "set_body", bundle: bundleId, id: row.id, body });
    }
    // 뒤늦게 끝난 반영이 그 사이 열린 다른 판의 입력란을 닫지 않게 한다
    const cur = useUi.getState().editingBody;
    if (cur?.repoKey === repoKey && cur.bundleId === bundleId && cur.id === row.id) useUi.getState().stopBodyEdit();
  };
  const commitSection = async (id: string, title: string): Promise<void> => {
    await useEdits.getState().apply(repoKey, { op: "set_entry_title", bundle: bundleId, id, title });
    const cur = useUi.getState().editingSection;
    if (cur?.repoKey === repoKey && cur.bundleId === bundleId && cur.id === id) useUi.getState().stopSectionEdit();
  };
  const addAtEnd = (): void => {
    // 알림은 편집을 보내는 쪽(useEdits.apply)이 이미 냈다
    void addAa(repoKey, bundleId, null).catch(() => undefined);
  };

  if (!view) {
    if (error) {
      return (
        <div className={styles.state} role="alert">
          <p>{errorMessage(error)}</p>
          <button type="button" className={styles.retry} onClick={() => void load()}>{t("common.retry")}</button>
        </div>
      );
    }
    return <div className={styles.state}>{loading ? t("bench.loading") : null}</div>;
  }

  const showBand = gone || error != null;
  const rendered = virtualizer.getVirtualItems();
  // 탭으로 닿는 판: 고른 것이 그려져 있으면 그것, 아니면 처음 그려진 AA
  const renderedRows = rendered.map((v) => rows[v.index]);
  const tabStop = renderedRows.some((r) => r?.id === selectedId)
    ? selectedId
    : (renderedRows.find((r) => r?.kind === "aa")?.id ?? null);
  const path = [repoTitle, ...view.folders.map((f) => f.name), view.info.title];
  return (
    <div className={`${styles.tab} ${showBand ? styles.withBand : ""}`}>
      <div className={styles.path}>
        <span className={styles.crumbs}>
          {path.map((p, i) => (
            <span key={i} className={i === path.length - 1 ? styles.here : undefined}>
              {i > 0 && <i className={styles.sep}> › </i>}
              {p}
            </span>
          ))}
        </span>
        <span className={styles.count}>{t("status.aaCount", { n: view.info.aaCount })}</span>
      </div>
      {gone && <div className={styles.band} role="status">{t("bench.gone")}</div>}
      {!gone && error != null && <div className={styles.band} role="status">{errorMessage(error)}</div>}
      <div
        ref={scrollRef}
        className={styles.scroll}
        role="list"
        aria-label={view.info.title}
        onKeyDown={onListKey}
        onCopy={onClipboard}
        onCut={onClipboard}
        onPaste={onClipboard}
        onScroll={onScroll}
        {...drag.listProps}
      >
        <div className={styles.sizer} style={{ height: virtualizer.getTotalSize(), minWidth, "--drop-gap": `${PLATE_GAP_PX / 2}px` } as CSSProperties}>
          {rendered.map((v) => {
            const row = rows[v.index];
            const style = { top: v.start, height: v.size, left: SIDE_PAD };
            if (row.kind === "section") {
              return (
                <div key={row.id} className={styles.row} style={style} role="presentation" {...drag.rowProps(v.index)}>
                  {mineSection?.id === row.id ? (
                    <div className={styles.section}>
                      <RenameInput
                        initial={row.title}
                        ariaLabel={t("section.title")}
                        onCommit={(title) => commitSection(row.id, title)}
                        onCancel={() => useUi.getState().stopSectionEdit()}
                      />
                    </div>
                  ) : (
                    <div
                      className={styles.section}
                      role="separator"
                      aria-label={row.title}
                      data-drag-handle={editable ? "" : undefined}
                      onDoubleClick={() => editable && useUi.getState().startSectionEdit({ repoKey, bundleId, id: row.id })}
                    >
                      {row.title}
                    </div>
                  )}
                </div>
              );
            }
            return (
              <div key={row.id} className={styles.row} style={style} role="presentation" data-aa-id={row.id} {...drag.rowProps(v.index)}>
                <AaPlate
                  index={row.no}
                  title={row.title}
                  tags={row.tags}
                  body={row.body}
                  fontSet={fontSet}
                  zoom={zoom}
                  selected={selectedId === row.id}
                  tabIndex={row.id === tabStop ? 0 : -1}
                  changed={changedIds.has(row.id)}
                  cut={cutIds?.includes(row.id) === true}
                  editor={
                    mineBody?.id === row.id ? (
                      <BodyEditor
                        initial={row.body}
                        onCommit={(body) => commitBody(row, body)}
                        onCancel={() => useUi.getState().stopBodyEdit()}
                        onLines={onLines}
                      />
                    ) : undefined
                  }
                  onSelect={() => useUi.getState().select(aaSelection(row.id))}
                  onOpen={editable ? () => void runAction("aa.editBody", contextFor(aaSelection(row.id))) : undefined}
                  onCopyBody={() => copy(row.id, row.body)}
                  onPlace={editable ? undefined : () => void runAction("item.placeInto", contextFor(aaSelection(row.id), row.body))}
                  onContextMenu={(e) => openContextMenuFromEvent(e, aaSelection(row.id), row.body)}
                />
              </div>
            );
          })}
          {/* 마지막 줄 아래의 빈 곳: 맨 끝에 놓는 자리 */}
          <div className={styles.end} style={{ top: virtualizer.getTotalSize() - PAD_END, height: PAD_END }} data-drop-end="" />
        </div>
        {editable && (
          <button type="button" className={styles.add} onClick={addAtEnd} data-drop-end="">{t("action.aa.new")}</button>
        )}
      </div>
    </div>
  );
}
