import { useEffect, useState } from "react";
import type { Incoming, SentProposal } from "../api";
import { t } from "../i18n";
import nav from "../nav/NavPanel.module.css";
import { useInbox } from "../state/inbox";
import { useLibrary } from "../state/library";
import { openProposalTab, reviewTab } from "../state/review";
import { useSent } from "../state/sent";
import { tabIdOf, useTabs } from "../state/tabs";
import { isUnread, useTalk } from "../state/talk";
import { openProposal } from "./ProposalChip";
import styles from "./ProposalsPanel.module.css";

/** 목록의 한 줄. 누르면 가운데에 그 제안의 탭이 열린다. 앱에서 읽을 수 없는 제안은 GitHub로 연다 */
function Row({ repoKey, number, title, meta, url, unreadable = false }: {
  repoKey: string; number: number; title: string; meta: string; url: string; unreadable?: boolean;
}) {
  const fresh = useTalk((s) => isUnread(s, repoKey, number));
  const current = useTabs((s) => s.activeId === tabIdOf(reviewTab(repoKey, number)));
  return (
    <li>
      <button
        type="button"
        className={styles.row}
        aria-current={current ? "true" : undefined}
        onClick={() => (unreadable ? openProposal(url) : openProposalTab(repoKey, number, title))}
      >
        <span className={styles.title}>{t("proposals.rowTitle", { n: number, title })}</span>
        <span className={styles.meta}>
          {meta}
          {unreadable && ` · ${t("inbox.unreadable")}`}
          {fresh && <span className={styles.fresh}> · {t("talk.new")}</span>}
        </span>
      </button>
    </li>
  );
}

function Section({ label, empty, children }: { label: string; empty: boolean; children: React.ReactNode }) {
  return (
    <section aria-label={label}>
      <h3 className={styles.section}>{label}</h3>
      {empty ? <p className={styles.none}>{t("proposals.none")}</p> : <ul className={styles.list}>{children}</ul>}
    </section>
  );
}

/**
 * 왼쪽 패널의 제안 목록: 모든 저장소의 받은 제안(열린 것), 내가 보낸 제안(기다리는 것), 접어 둔 끝난 제안(내가 보낸 것만).
 * 받은 것이든 보낸 것이든 줄을 누르면 같은 제안 탭이 열린다
 */
export function ProposalsPanel() {
  const repos = useLibrary((s) => s.repos);
  const inbox = useInbox((s) => s.byRepo);
  const sent = useSent((s) => s.list);
  const [doneOpen, setDoneOpen] = useState(false);

  // 받은 제안이 있는 저장소의 목록을 읽는다(수가 바뀌면 다시). 읽지 못한 저장소는 건너뛴다
  const wanted = repos.filter((r) => r.inbox > 0).map((r) => `${r.key}\n${r.inbox}`).join("\0");
  useEffect(() => {
    for (const line of wanted.split("\0").filter(Boolean)) {
      void useInbox.getState().load(line.split("\n")[0]).catch(() => undefined);
    }
  }, [wanted]);
  // 열 때 보낸 기록을 다시 읽는다
  useEffect(() => {
    void useSent.getState().load();
  }, []);

  const titleOf = (key: string): string => repos.find((r) => r.key === key)?.title ?? key;
  const received: { key: string; item: Incoming }[] = repos.flatMap((r) => (inbox[r.key] ?? []).map((item) => ({ key: r.key, item })));
  const waiting = sent.filter((s) => s.state === "open");
  const done = sent.filter((s) => s.state !== "open");
  const sentRow = (s: SentProposal) => (
    <Row
      key={`${s.key}\n${s.branch}`}
      repoKey={s.key}
      number={s.number}
      title={s.title}
      url={s.url}
      meta={t("proposals.sentMeta", { repo: titleOf(s.key), state: t(`sent.state.${s.state}`) })}
    />
  );

  return (
    <div className={nav.panel}>
      <div className={nav.head}><span>{t("proposals.head")}</span></div>
      <div className={styles.body}>
        {received.length + sent.length === 0 && <p className={styles.empty}>{t("proposals.empty")}</p>}
        <Section label={t("proposals.received", { n: received.length })} empty={received.length === 0}>
          {received.map(({ key, item }) => (
            <Row
              key={`${key}#${item.number}`}
              repoKey={key}
              number={item.number}
              title={item.title}
              url={item.url}
              unreadable={item.unreadable}
              meta={t("proposals.receivedMeta", { repo: titleOf(key), author: item.mine ? t("inbox.mine") : item.author })}
            />
          ))}
        </Section>
        <Section label={t("proposals.sent", { n: waiting.length })} empty={waiting.length === 0}>
          {waiting.map(sentRow)}
        </Section>
        {done.length > 0 && (
          <section aria-label={t("proposals.done", { n: done.length })}>
            <h3 className={styles.section}>
              <button type="button" className={styles.fold} aria-expanded={doneOpen} onClick={() => setDoneOpen(!doneOpen)}>
                {doneOpen ? "▾" : "▸"} {t("proposals.done", { n: done.length })}
              </button>
            </h3>
            {doneOpen && <ul className={styles.list}>{done.map(sentRow)}</ul>}
          </section>
        )}
      </div>
    </div>
  );
}
