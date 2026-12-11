import type { ReactNode } from "react";
import { t } from "../i18n";
import type { MessageKey } from "../i18n";
import { useInbox } from "../state/inbox";
import { useLibrary } from "../state/library";
import { useSent } from "../state/sent";
import { unreadIds, useTalk } from "../state/talk";
import { useUi, type NavMode } from "../state/ui";
import { HistoryClock } from "./icons";
import styles from "./ToolStrip.module.css";

function Btn(props: { label: MessageKey; pressed: boolean; onClick(): void; children: ReactNode; count?: number }) {
  const count = props.count ?? 0;
  const label = count > 0 ? t("strip.proposalsCount", { n: count }) : t(props.label);
  return (
    <button
      type="button"
      className={styles.btn}
      aria-label={label}
      title={label}
      aria-pressed={props.pressed}
      onClick={props.onClick}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">{props.children}</svg>
      {count > 0 && <span className={styles.count} aria-hidden="true">{count > 99 ? "99+" : count}</span>}
    </button>
  );
}

export function ToolStrip() {
  const navMode = useUi((s) => s.navMode);
  const navOpen = useUi((s) => s.navOpen);
  // 살펴볼 제안: 받은 열린 제안, 그리고 새 댓글이 달린 내가 보낸 제안(받은 목록에 이미 있는 것은 한 번만 센다)
  const received = useLibrary((s) => s.repos.reduce((n, r) => n + r.inbox, 0));
  const unread = useTalk((s) => unreadIds(s).join("\n"));
  const sent = useSent((s) => s.list);
  const inbox = useInbox((s) => s.byRepo);
  const sentUnread = unread.split("\n").filter((id) => {
    const cut = id.lastIndexOf("#");
    const [key, number] = [id.slice(0, cut), Number(id.slice(cut + 1))];
    return sent.some((p) => p.key === key && p.number === number) && !inbox[key]?.some((i) => i.number === number);
  }).length;

  /** 이미 그 모드로 열려 있으면 접고, 아니면 그 모드로 연다 */
  const pick = (mode: NavMode) => {
    const ui = useUi.getState();
    if (ui.navOpen && ui.navMode === mode) {
      ui.toggleNav();
      return;
    }
    ui.setNavMode(mode);
    if (!ui.navOpen) ui.toggleNav();
  };

  return (
    <nav className={styles.strip}>
      <Btn label="strip.nav" pressed={navOpen && navMode === "tree"} onClick={() => pick("tree")}>
        <path d="M2 4.5h4l1.5 1.5H14v6.5H2z" />
      </Btn>
      <Btn label="strip.search" pressed={navOpen && navMode === "search"} onClick={() => pick("search")}>
        <circle cx="7" cy="7" r="4" />
        <path d="M10 10l4 4" />
      </Btn>
      <Btn label="strip.history" pressed={navOpen && navMode === "history"} onClick={() => pick("history")}>
        <HistoryClock />
      </Btn>
      <Btn label="strip.proposals" pressed={navOpen && navMode === "proposals"} onClick={() => pick("proposals")} count={received + sentUnread}>
        <path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z" />
      </Btn>
    </nav>
  );
}
