import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { isMac } from "../actions/platform";
import { ACTIONS, actionById, actionLabel, currentContext, runAction, type Action } from "../actions/registry";
import { formatShortcut } from "../actions/shortcuts";
import { useActionState } from "../actions/useActionState";
import { t, type MessageKey } from "../i18n";
import styles from "./MenuBar.module.css";

type MenuName = NonNullable<Action["menu"]>;
const MENUS: { name: MenuName; labelKey: MessageKey }[] = [
  { name: "file", labelKey: "menu.file" },
  { name: "edit", labelKey: "menu.edit" },
  { name: "view", labelKey: "menu.view" },
  { name: "repo", labelKey: "menu.repo" },
];

/** 창 안의 메뉴 막대. macOS의 Tauri 밖에서 쓴다 */
export function MenuBar() {
  useActionState();
  const [open, setOpen] = useState<number | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const tops = useRef<(HTMLButtonElement | null)[]>([]);
  const popup = useRef<HTMLDivElement>(null);
  // 열자마자 첫 항목으로 초점을 옮길지(키보드로 열었을 때)
  const focusFirst = useRef(false);
  const mac = isMac();

  const itemEls = (): HTMLElement[] => Array.from(popup.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? []);

  useEffect(() => {
    if (open !== null && focusFirst.current) {
      focusFirst.current = false;
      itemEls()[0]?.focus();
    }
  }, [open]);

  useEffect(() => {
    if (open === null) return;
    const onDown = (e: MouseEvent): void => {
      if (!(e.target instanceof Node && barRef.current?.contains(e.target))) setOpen(null);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const openAt = (i: number, withKeyboard: boolean): void => {
    focusFirst.current = withKeyboard;
    setOpen(i);
    if (withKeyboard) tops.current[i]?.focus();
  };

  const onTopKey = (e: KeyboardEvent, i: number): void => {
    const n = MENUS.length;
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      const next = (i + (e.key === "ArrowRight" ? 1 : n - 1)) % n;
      if (open !== null) openAt(next, true);
      else tops.current[next]?.focus();
    } else if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
      openAt(i, true);
    } else if (e.key === "Escape" && open !== null) {
      setOpen(null);
    } else return;
    e.preventDefault();
  };

  const onPopupKey = (e: KeyboardEvent, i: number): void => {
    const list = itemEls();
    const at = list.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown") list[(at + 1) % list.length]?.focus();
    else if (e.key === "ArrowUp") list[(at - 1 + list.length) % list.length]?.focus();
    else if (e.key === "ArrowRight") openAt((i + 1) % MENUS.length, true);
    else if (e.key === "ArrowLeft") openAt((i + MENUS.length - 1) % MENUS.length, true);
    else if (e.key === "Escape" || e.key === "Tab") {
      setOpen(null);
      tops.current[i]?.focus();
    } else if ((e.key === "Enter" || e.key === " ") && at >= 0) list[at].click();
    else return;
    e.preventDefault();
  };

  const ctx = currentContext();
  return (
    <div ref={barRef} className={styles.bar} role="menubar" aria-label={t("menu.label")}>
      {MENUS.map((m, i) => (
        <div key={m.name} className={styles.slot}>
          <button
            ref={(el) => void (tops.current[i] = el)}
            type="button"
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={open === i}
            className={`${styles.top} ${open === i ? styles.on : ""}`}
            onClick={() => (open === i ? setOpen(null) : openAt(i, false))}
            onMouseEnter={() => open !== null && open !== i && openAt(i, false)}
            onKeyDown={(e) => onTopKey(e, i)}
          >
            {t(m.labelKey)}
          </button>
          {open === i && (
            <div ref={popup} className={styles.menu} role="menu" aria-label={t(m.labelKey)} onKeyDown={(e) => onPopupKey(e, i)}>
              {ACTIONS.filter((a) => a.menu === m.name).map((a) => {
                const on = actionById(a.id).enabled(ctx);
                const checkable = a.checked !== undefined;
                return (
                  <div
                    key={a.id}
                    role={checkable ? "menuitemcheckbox" : "menuitem"}
                    aria-checked={checkable ? a.checked?.() : undefined}
                    aria-disabled={!on}
                    tabIndex={-1}
                    className={styles.item}
                    onClick={() => {
                      if (!on) return;
                      setOpen(null);
                      tops.current[i]?.focus();
                      void runAction(a.id, ctx);
                    }}
                  >
                    <span>{actionLabel(a, ctx)}</span>
                    {a.shortcut && <kbd>{formatShortcut(a.shortcut, mac)}</kbd>}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
