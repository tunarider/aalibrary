import type { ReactNode } from "react";
import { AccountBadge } from "../account/AccountBadge";
import { t } from "../i18n";
import { useLibrary } from "../state/library";
import { useSent, waitingCount } from "../state/sent";
import { unreadIds, useTalk } from "../state/talk";
import { showProposals, useUi } from "../state/ui";
import styles from "./StatusBar.module.css";

export function StatusBar({ left }: { left: ReactNode }) {
  const flash = useUi((s) => s.flash);
  const flashAction = useUi((s) => s.flashAction);
  const running = useLibrary((s) => Object.values(s.refreshing).some((v) => v === "running"));
  const failed = useLibrary((s) => s.repos.filter((r) => r.lastError).length);
  const waiting = useSent((s) => waitingCount(s.list));
  const unread = useTalk((s) => unreadIds(s).join("\n"));
  const unreadCount = unread === "" ? 0 : unread.split("\n").length;
  const right = running ? t("status.refreshing") : failed > 0 ? t("status.refreshFailed", { count: failed }) : "";
  return (
    <div className={styles.status}>
      <span>{flash ?? left}</span>
      {flash && flashAction && (
        <button type="button" className={styles.sent} onClick={() => flashAction.run()}>
          {flashAction.label}
        </button>
      )}
      <span className={styles.right}>{right}</span>
      {unreadCount > 0 && (
        <button type="button" className={`${styles.sent} ${styles.fresh}`} onClick={showProposals}>
          {t("talk.status", { n: unreadCount })}
        </button>
      )}
      {waiting > 0 && (
        <button type="button" className={styles.sent} onClick={showProposals}>
          {t("sent.status", { n: waiting })}
        </button>
      )}
      <AccountBadge />
    </div>
  );
}
