import { create } from "zustand";
import { api } from "../api";
import type { SentProposal } from "../api";
import { t } from "../i18n";
import { useBranches } from "./branches";
import { currentDrawer, inDrawer, onDrawerChange, signedInAccount } from "./drawer";
import { useEdits } from "./edits";
import { useLibrary } from "./library";
import { useUi } from "./ui";

export interface SentState {
  /** 이 서랍에서 보낸 제안. 저장소와 브랜치마다 가장 최근 것 하나, 보낸 때의 역순 */
  list: SentProposal[];
  /** 기록을 다시 읽는다. 읽지 못하면 그대로 둔다 */
  load(): Promise<void>;
  /**
   * GitHub에서 결과를 알아본다(key를 주면 그 저장소만). 새로 나온 결과(받아들여짐, 받아들여지지 않음)마다 한 번씩 알린다.
   * 로그인하지 않았으면 알아보지 않는다. 실패는 던지지 않는다
   */
  check(key?: string): Promise<void>;
  /** 이미 결과가 적힌 제안(새로고침이 확인한 것)을 `check`와 같이 알리고 목록을 다시 읽는다. 비었으면 아무것도 하지 않는다 */
  report(changed: SentProposal[]): Promise<void>;
  /**
   * 지금 브랜치를 제안으로 보낸다(게시하지 않은 변경이 있으면 먼저 게시한다). 성공하든 실패하든 기록과 저장소, 편집 상태,
   * 브랜치 목록을 다시 읽는다(읽기의 실패는 결과에 영향이 없다). 서랍이 그 사이 바뀌었으면 undefined를 돌려주고 아무것도 읽지 않는다
   */
  /** branch는 화면이 보여 준 브랜치(다르면 `branch_changed`) */
  send(key: string, branch: string, message: string, allowCopy: boolean): Promise<SentProposal | undefined>;
  /** 열린 제안을 거둔다. 브랜치와 그 내용은 남는다. 서랍이 그 사이 바뀌었으면 undefined */
  withdraw(key: string, branch: string): Promise<SentProposal | undefined>;
}

/** 지금 보내는 중인 저장소. 자동 새로고침이 이 저장소는 건드리지 않는다 */
const sendingKeys = new Set<string>();
export const isSending = (key: string): boolean => sendingKeys.has(key);

/** 기다리는 제안의 수 */
export const waitingCount = (list: SentProposal[]): number => list.filter((s) => s.state === "open").length;

/** 그 저장소의 그 브랜치에서 보낸 가장 최근 제안 */
export const sentOf = (list: SentProposal[], key: string, branch: string): SentProposal | undefined =>
  list.find((s) => s.key === key && s.branch === branch);

/** 이미 알린 결과. 같은 결과가 두 번 돌아와도(새로고침과 시작의 확인이 겹침) 한 번만 알린다 */
const notified = new Set<string>();
const resultId = (s: SentProposal): string => `${s.key}\n${s.branch}\n${s.number}\n${s.state}`;

/** 결과 하나의 알림 글. 답변이 있으면 함께 적는다 */
function resultText(s: SentProposal): string {
  const head = t(s.state === "accepted" ? "sent.accepted" : "sent.declined", { title: s.title });
  return s.reply ? `${head} · ${t("sent.replyInline", { reply: s.reply })}` : head;
}

/** 보내기와 거두기 뒤: 그 저장소의 브랜치 목록(제안 상태, 올라갔는지)을 버리고 다시 읽는다 */
function rereadBranches(key: string): void {
  useBranches.getState().drop(key);
  void useBranches.getState().load(key).catch(() => undefined);
}

export const useSent = create<SentState>()((set, get) => ({
  list: [],
  load: async () => {
    try {
      // 서랍이 바뀐 뒤에 온 옛 서랍의 목록은 버린다
      const list = await inDrawer(api.sentProposals());
      if (list) set({ list });
    } catch {
      // 읽지 못하면 있던 목록을 둔다
    }
  },
  check: async (key) => {
    if (!signedInAccount()) return;
    let changed: SentProposal[];
    try {
      const got = await inDrawer(api.checkSent(key));
      if (!got) return;
      changed = got;
    } catch {
      return;
    }
    await get().report(changed);
  },
  report: async (changed) => {
    if (changed.length === 0) return;
    const drawer = currentDrawer();
    await get().load();
    if (drawer !== currentDrawer()) return;
    const fresh = changed.filter((s) => (s.state === "accepted" || s.state === "declined") && !notified.has(resultId(s)));
    if (fresh.length === 0) return;
    for (const s of fresh) notified.add(resultId(s));
    useUi.getState().setFlash(fresh.map(resultText).join(" / "));
  },
  send: async (key, branch, message, allowCopy) => {
    sendingKeys.add(key);
    const drawer = currentDrawer();
    try {
      return await inDrawer(api.sendProposal(key, branch, message, allowCopy));
    } finally {
      // 성공하든 실패하든 읽는다: 보내기는 네트워크 전에 게시할 수 있고, 게시는 초안과 되돌리기 기록을 비운다.
      // 서랍이 바뀌었으면 새 서랍에 옛 저장소의 것을 읽지 않는다
      if (drawer === currentDrawer()) {
        rereadBranches(key);
        await Promise.allSettled([useLibrary.getState().changed(key), useEdits.getState().reload(key), get().load()]);
      }
      sendingKeys.delete(key);
    }
  },
  withdraw: async (key, branch) => {
    const out = await inDrawer(api.withdrawProposal(key, branch));
    if (!out) return undefined;
    rereadBranches(key);
    await get().load();
    return out;
  },
}));

// 보낸 제안의 목록은 서랍마다 다르다. 서랍이 바뀌면 비운다(새 서랍의 것은 session이 다시 읽는다)
onDrawerChange(() => {
  notified.clear();
  useSent.setState({ list: [] });
});
