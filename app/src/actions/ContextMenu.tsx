import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { t } from "../i18n";
import styles from "./ContextMenu.module.css";
import { useContextMenu } from "./contextMenuStore";
import { isMac } from "./platform";
import { actionById, actionLabel, runAction } from "./registry";
import { formatShortcut } from "./shortcuts";
import { useActionState } from "./useActionState";

const MARGIN = 4;

/** 우클릭 메뉴. 앱 맨 위에 하나만 둔다 */
export function ContextMenu() {
  const { open, x, y, ids, ctx, returnTo, close } = useContextMenu();
  useActionState();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  // 화면 안에 들어오게 옮긴다
  useLayoutEffect(() => {
    if (!open) return;
    const r = ref.current?.getBoundingClientRect();
    const w = r?.width ?? 0;
    const h = r?.height ?? 0;
    setPos({
      left: Math.max(MARGIN, Math.min(x, window.innerWidth - w - MARGIN)),
      top: Math.max(MARGIN, Math.min(y, window.innerHeight - h - MARGIN)),
    });
  }, [open, x, y, ids]);

  const items = (): HTMLElement[] => Array.from(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);

  useEffect(() => {
    if (open) items()[0]?.focus();
  }, [open]);

  // 바깥 클릭, 스크롤, 창이 초점을 잃음으로 닫는다
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent): void => {
      if (!(e.target instanceof Node && ref.current?.contains(e.target))) close();
    };
    document.addEventListener("mousedown", onDown, true);
    document.addEventListener("scroll", close, true);
    window.addEventListener("blur", close);
    return () => {
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("scroll", close, true);
      window.removeEventListener("blur", close);
    };
  }, [open, close]);

  if (!open || !ctx) return null;

  const closeAndRestore = (): void => {
    close();
    if (returnTo?.isConnected) returnTo.focus();
    else document.querySelector<HTMLElement>('[role="tree"]')?.focus();
  };

  const run = (id: (typeof ids)[number]): void => {
    if (!actionById(id).enabled(ctx)) return;
    closeAndRestore();
    void runAction(id, ctx);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    const list = items();
    const at = list.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown") list[(at + 1) % list.length]?.focus();
    else if (e.key === "ArrowUp") list[(at - 1 + list.length) % list.length]?.focus();
    else if (e.key === "Home") list[0]?.focus();
    else if (e.key === "End") list[list.length - 1]?.focus();
    else if (e.key === "Escape") closeAndRestore();
    else if (e.key === "Enter" || e.key === " ") {
      if (at >= 0) run(ids[at]);
    } else if (e.key === "Tab") closeAndRestore();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const mac = isMac();
  return createPortal(
    <div
      ref={ref}
      className={styles.menu}
      role="menu"
      aria-label={t("context.label")}
      style={{ left: pos.left, top: pos.top }}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
    >
      {ids.map((id) => {
        const a = actionById(id);
        const on = a.enabled(ctx);
        return (
          <div
            key={id}
            role="menuitem"
            tabIndex={-1}
            aria-disabled={!on}
            className={styles.item}
            onClick={() => run(id)}
          >
            <span>{actionLabel(a, ctx)}</span>
            {a.shortcut && <kbd>{formatShortcut(a.shortcut, mac)}</kbd>}
          </div>
        );
      })}
    </div>,
    document.body,
  );
}
