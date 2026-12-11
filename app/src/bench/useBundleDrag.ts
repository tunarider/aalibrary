// 묶음 화면의 끌어 놓기. 끄는 장치는 탐색 패널과 같은 것(useDrag, useDragSource)을 쓴다
import { useEffect, useLayoutEffect, useRef, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import type { BundleView } from "../api";
import { t } from "../i18n";
import { aaLabel } from "../nav/treeModel";
import { useDrag } from "../state/drag";
import { isPlan, type Carry, type Spot } from "../transfer/plan";
import { dropTargetProps, useDragSource, useEdgeScroll } from "../transfer/useDragSource";

/** 묶음 화면의 한 줄. 판(AA)이나 구획 */
export interface DragRow {
  kind: "aa" | "section";
  id: string;
  title: string | null;
  body?: string;
}

/** before: 이 줄 앞에 놓인다. after: 맨 끝(마지막 줄 아래). refused: 놓을 수 없다 */
export type RowDrop = "before" | "after" | "refused";

interface Args {
  repoKey: string;
  bundleId: string;
  view: BundleView | null;
  rows: DragRow[];
  /** 구획을 끌 수 있는가(고칠 수 있는 묶음) */
  editable: boolean;
  /** 본문을 고치는 중인 판, 이름을 고치는 중인 구획. 끌 수 없다 */
  editingBodyId: string | null;
  editingSectionId: string | null;
  scrollRef: RefObject<HTMLElement | null>;
  /** 같은 저장소의 것이 이 묶음에 놓이고 그 일이 끝났을 때(취소나 실패면 부르지 않는다) */
  onLanded(id: string): void;
}

/** 줄에 펼쳐 넣는 것 */
export interface RowDropProps {
  "data-drop-row": string;
  "data-drop": RowDrop | undefined;
  onPointerEnter(): void;
  onPointerMove(): void;
}

export function useBundleDrag(args: Args) {
  const { repoKey, bundleId, view, rows, scrollRef } = args;
  const latest = useRef(args);
  useLayoutEffect(() => {
    latest.current = args;
  });

  // 누른 줄. 끌기가 시작될 때(문턱을 넘을 때) 그 줄의 지금 모습으로 든 것을 정한다
  const pressed = useRef<string | null>(null);
  const source = useDragSource(() => {
    const id = pressed.current;
    const a = latest.current;
    const row = id === null ? undefined : a.rows.find((r) => r.id === id);
    if (!row) return null;
    if (row.kind === "section" ? !a.editable || a.editingSectionId === id : a.editingBodyId === id) return null;
    const carry: Carry = { repoKey: a.repoKey, kind: "entries", bundleId: a.bundleId, ids: [row.id] };
    const label = row.kind === "section" ? (row.title ?? "") : aaLabel(row.title, row.body ?? "", t("tree.untitled"));
    return { carry, label };
  });

  /** 목록에서 누르기. 판의 이름표나 구획 줄만 손잡이다. 이름표 안의 단추와 입력란은 끌기가 아니다 */
  const onPointerDown = (e: ReactPointerEvent): void => {
    const el = e.target as HTMLElement;
    if (el.closest("button, input, textarea")) return;
    const id = el.closest("[data-drag-handle]")?.closest<HTMLElement>("[data-drop-row]")?.dataset.dropRow;
    if (id === undefined) return;
    pressed.current = id;
    source.onPointerDown(e);
  };

  useEdgeScroll(scrollRef);

  const lastId = rows[rows.length - 1]?.id ?? null;
  const entrySpot = (at: number): Spot => ({ repoKey, kind: "entry", bundleId, id: rows[at].id, nextId: rows[at + 1]?.id ?? null });
  const endSpot = (): Spot | null =>
    view && { repoKey, kind: "bundle", id: bundleId, parentId: view.info.parentId, path: view.folders.map((f) => f.id) };

  // 놓는 곳 표시. 이 묶음의 줄 위면 그 줄에, 이 묶음 자체(맨 끝) 위면 마지막 줄에 단다
  const over = useDrag((s) => s.over);
  const here = over !== null && over.spot.repoKey === repoKey ? over : null;
  const toEnd = here?.spot.kind === "bundle" && here.spot.id === bundleId ? here : null;
  const markOf = (id: string): RowDrop | undefined => {
    if (here?.spot.kind === "entry" && here.spot.bundleId === bundleId && here.spot.id === id) return isPlan(here.plan) ? "before" : "refused";
    if (toEnd && id === lastId && isPlan(toEnd.plan)) return "after";
    return undefined;
  };

  const rowProps = (at: number): RowDropProps => ({
    "data-drop-row": rows[at].id,
    "data-drop": markOf(rows[at].id),
    ...dropTargetProps(() => entrySpot(at)),
  });

  /** 목록 끝의 빈 곳("AA 추가" 단추 둘레 포함)은 맨 끝 자리다. 줄 위의 움직임은 줄이 받는다 */
  const onListPointer = (e: ReactPointerEvent): void => {
    const el = e.target as HTMLElement;
    if (el.closest("[data-drop-row]")) return;
    if (el === scrollRef.current || el.closest("[data-drop-end]")) dropTargetProps(endSpot).onPointerMove();
  };

  // 같은 저장소 안에서 이 묶음에 옮겨 놓였으면 알린다. 다른 저장소에서 온 복사본은 새 ID라 고르기가 따라간다
  useEffect(
    () =>
      useDrag.subscribe((s, prev) => {
        const l = s.landed;
        if (!l || l === prev.landed || l.carry.kind !== "entries") return;
        const a = latest.current;
        const { spot } = l;
        const mine = l.carry.repoKey === a.repoKey && spot.repoKey === a.repoKey
          && (spot.kind === "entry" ? spot.bundleId === a.bundleId : spot.kind === "bundle" && spot.id === a.bundleId);
        const id = l.carry.ids[0];
        if (mine && id !== undefined) a.onLanded(id);
      }),
    [],
  );

  return {
    /** 목록(스크롤 요소)에 펼쳐 넣는다 */
    listProps: {
      onPointerDown,
      onPointerOver: onListPointer,
      onPointerMove: onListPointer,
      "data-drop": toEnd && !isPlan(toEnd.plan) ? ("refused" as const) : undefined,
    },
    rowProps,
  };
}
