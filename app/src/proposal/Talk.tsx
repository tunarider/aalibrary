import { useCallback, useEffect, useId, useState } from "react";
import { api } from "../api";
import type { ProposalComment } from "../api";
import { errorMessage } from "../api/errors";
import { t } from "../i18n";
import { inDrawer } from "../state/session";
import { useTalk } from "../state/talk";
import styles from "./proposal.module.css";

const when = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short" });
/** 댓글 하나에 받는 글자 수(셸의 `COMMENT_MAX`와 같다) */
const MAX = 10000;

/** 읽은 말 가운데 남이 쓴 마지막 것까지 읽었다고 적는다(새 댓글 표시가 꺼진다) */
function seen(repoKey: string, number: number, list: ProposalComment[]): void {
  useTalk.getState().markSeen(repoKey, number, Math.max(0, ...list.filter((c) => !c.mine).map((c) => c.at)));
}

/**
 * 제안에 오간 말과 댓글 쓰기. 내가 보낸 제안과 내 저장소가 받은 제안에서 쓴다.
 * 열 때와 "새로 읽기"를 누를 때 읽는다(저절로 다시 읽지 않는다). 쓴 글은 GitHub의 그 제안에 공개로 남는다
 */
export function Talk({ repoKey, number }: { repoKey: string; number: number }) {
  const [list, setList] = useState<ProposalComment[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState<"read" | "write" | null>("read");
  const inputId = useId();

  const read = useCallback(async (): Promise<void> => {
    setBusy("read");
    setProblem(null);
    try {
      const got = await inDrawer(api.proposalComments(repoKey, number));
      if (got) {
        setList(got);
        seen(repoKey, number, got);
      }
    } catch (e) {
      setProblem(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }, [repoKey, number]);

  useEffect(() => {
    setList(null);
    void read();
  }, [read]);

  const text = draft.trim();
  const write = async (): Promise<void> => {
    if (text === "" || text.length > MAX || busy) return;
    setBusy("write");
    setProblem(null);
    try {
      const got = await inDrawer(api.addProposalComment(repoKey, number, text));
      if (got) {
        setList(got);
        seen(repoKey, number, got);
      }
      setDraft("");
    } catch (e) {
      // 쓴 글은 지우지 않는다(다시 보낼 수 있게)
      setProblem(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className={styles.talk}>
      <div className={styles.talkHead}>
        <span className={styles.meta}>{t("talk.title")}</span>
        <button type="button" className={styles.link} disabled={busy !== null} onClick={() => void read()}>
          {busy === "read" ? t("talk.reading") : t("talk.reload")}
        </button>
      </div>
      {list !== null && list.length === 0 && <p className={styles.note}>{t("talk.empty")}</p>}
      {list !== null && list.length > 0 && (
        <ol className={styles.said} aria-label={t("talk.title")}>
          {list.map((c, i) => (
            <li key={`${c.at}-${i}`} className={`${styles.line} ${c.mine ? styles.mine : ""}`}>
              <span className={styles.meta}>
                {c.mine ? t("talk.me") : c.author === "" ? t("talk.unknown") : c.author}
                {c.at > 0 && ` · ${when.format(new Date(c.at * 1000))}`}
              </span>
              <span className={styles.reply}>{c.body}</span>
            </li>
          ))}
        </ol>
      )}
      {problem && <p className={styles.talkAlert} role="alert">{problem}</p>}
      <label htmlFor={inputId} className={styles.meta}>{t("talk.write")}</label>
      <textarea
        id={inputId}
        className={styles.talkInput}
        value={draft}
        maxLength={MAX}
        placeholder={t("talk.hint")}
        disabled={busy === "write"}
        onChange={(e) => setDraft(e.target.value)}
      />
      <div className={styles.actions}>
        <button type="button" className={styles.talkSend} disabled={text === "" || busy !== null} onClick={() => void write()}>
          {busy === "write" ? t("talk.sending") : t("talk.send")}
        </button>
      </div>
    </div>
  );
}
