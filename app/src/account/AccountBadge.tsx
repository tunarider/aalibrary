import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { t } from "../i18n";
import { actionById, runAction } from "../actions/registry";
import { useSession } from "../state/session";
import styles from "./account.module.css";

/**
 * 상태 막대 오른쪽 끝의 계정 표시: 로그인하면 이름, 아니면 "로그인". 로그인 상태에서 누르면 로그아웃 메뉴.
 * 계정의 서랍인데 로그인이 만료됐으면 "다시 로그인해 주세요"(서랍의 내용은 그대로 보인다)
 */
export function AccountBadge() {
  const account = useSession((s) => s.session?.account ?? null);
  const expired = useSession((s) => s.session?.expired === true);
  const loaded = useSession((s) => s.session !== null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const item = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    item.current?.focus();
    const close = (): void => setMenu(null);
    const onDown = (e: MouseEvent): void => {
      if (!(e.target instanceof Node && item.current?.parentElement?.contains(e.target))) close();
    };
    document.addEventListener("mousedown", onDown, true);
    window.addEventListener("blur", close);
    return () => {
      document.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("blur", close);
    };
  }, [menu]);

  const press = (): void => {
    if (!account) {
      void runAction("account.login");
      return;
    }
    const r = button.current?.getBoundingClientRect();
    setMenu({ x: Math.max(4, (r?.right ?? 0) - 120), y: (r?.top ?? 0) - 36 });
  };
  const closeMenu = (): void => {
    setMenu(null);
    button.current?.focus();
  };
  const logout = (): void => {
    closeMenu();
    if (actionById("account.logout").enabled({ target: null, aaBody: null, activeTabId: null })) void runAction("account.logout");
  };

  // 세션을 읽기 전에는 "로그인"을 보이지 않는다(로그인해 있는데 잘못 보일 수 있다)
  if (!loaded) return null;
  return (
    <>
      <button
        ref={button}
        type="button"
        className={expired && !account ? `${styles.badge} ${styles.expired}` : styles.badge}
        aria-haspopup={account ? "menu" : undefined}
        aria-expanded={account ? menu !== null : undefined}
        onClick={press}
      >
        {account ? account.login : expired ? t("account.expired") : t("account.badge")}
      </button>
      {menu && createPortal(
        <div
          className={styles.menu}
          role="menu"
          aria-label={t("account.badge.label")}
          style={{ left: menu.x, top: menu.y }}
          onKeyDown={(e) => {
            if (e.key === "Escape" || e.key === "Tab") {
              e.preventDefault();
              e.stopPropagation();
              closeMenu();
            } else if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              logout();
            }
          }}
        >
          <div ref={item} role="menuitem" tabIndex={-1} className={styles.item} onClick={logout}>{t("account.logout")}</div>
        </div>,
        document.body,
      )}
    </>
  );
}
