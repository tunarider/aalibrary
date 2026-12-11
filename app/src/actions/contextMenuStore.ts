import type { MouseEvent as ReactMouseEvent } from "react";
import { create } from "zustand";
import { useLibrary } from "../state/library";
import { useUi, type Selection } from "../state/ui";
import { contextFor, contextMenuFor, type ActionContext, type ActionId } from "./registry";

interface ContextMenuState {
  open: boolean;
  x: number;
  y: number;
  ids: ActionId[];
  ctx: ActionContext | null;
  /** 닫을 때 초점을 돌려줄 곳 */
  returnTo: HTMLElement | null;
  close(): void;
}

export const useContextMenu = create<ContextMenuState>()((set) => ({
  open: false, x: 0, y: 0, ids: [], ctx: null, returnTo: null,
  close: () => set({ open: false, ctx: null, ids: [], returnTo: null }),
}));

/** 그 줄을 고르고 (x, y)에 메뉴를 연다. 본문을 이미 알면 bodyOverride로 준다 */
export function openContextMenu(
  at: { x: number; y: number },
  selection: Selection,
  returnTo: HTMLElement | null,
  bodyOverride?: string,
): void {
  useUi.getState().select(selection);
  useContextMenu.setState({
    open: true, x: at.x, y: at.y, ids: contextMenuFor(selection.kind, useLibrary.getState().repos.find((r) => r.key === selection.repoKey)),
    ctx: contextFor(selection, bodyOverride), returnTo,
  });
}

/** 줄의 contextmenu 이벤트로 연다. 운영체제의 기본 메뉴는 막는다 */
export function openContextMenuFromEvent(e: ReactMouseEvent<HTMLElement>, selection: Selection, bodyOverride?: string): void {
  e.preventDefault();
  openContextMenu({ x: e.clientX, y: e.clientY }, selection, e.currentTarget, bodyOverride);
}

/** 키보드(Shift+F10, 메뉴 키)로 그 줄의 왼쪽 아래에 연다 */
export function openContextMenuForElement(el: HTMLElement, selection: Selection): void {
  const r = el.getBoundingClientRect();
  openContextMenu({ x: r.left + 24, y: r.bottom }, selection, el);
}
