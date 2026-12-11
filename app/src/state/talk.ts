import { create } from "zustand";
import { api } from "../api";
import { inDrawer, onDrawerChange, signedInAccount } from "./drawer";
import { useLibrary } from "./library";

/** 읽은 곳을 적어 두는 자리(이 컴퓨터의 브라우저 저장소). 계정마다 따로 둔다 */
const STORE = "aalib.talkSeen";

export const talkId = (key: string, number: number): string => `${key}#${number}`;

interface TalkState {
  /** 제안마다 남이 마지막으로 남긴 댓글의 때(유닉스 초) */
  latest: Record<string, number>;
  /** 제안마다 내가 읽은 데까지의 때 */
  seen: Record<string, number>;
  /** 새 댓글이 있는지 알아본다. 로그인하지 않았으면 비운다. 실패하면 있던 것을 둔다 */
  load(): Promise<void>;
  /** 그 제안의 대화를 `at`까지 읽었다 */
  markSeen(key: string, number: number, at: number): void;
}

function readSeen(login: string): Record<string, number> {
  try {
    const all: unknown = JSON.parse(localStorage.getItem(STORE) ?? "{}");
    const mine = (all as Record<string, unknown> | null)?.[login];
    if (typeof mine !== "object" || mine === null) return {};
    return Object.fromEntries(Object.entries(mine).filter((e): e is [string, number] => typeof e[1] === "number"));
  } catch {
    return {};
  }
}

function writeSeen(login: string, seen: Record<string, number>): void {
  try {
    const all = JSON.parse(localStorage.getItem(STORE) ?? "{}") as Record<string, unknown>;
    localStorage.setItem(STORE, JSON.stringify({ ...all, [login]: seen }));
  } catch {
    // 적지 못하면 다음에 켰을 때 새 댓글로 다시 보일 뿐이다
  }
}

export const useTalk = create<TalkState>()((set, get) => ({
  latest: {},
  seen: {},
  load: async () => {
    const me = signedInAccount();
    if (!me) {
      set({ latest: {}, seen: {} });
      return;
    }
    try {
      const got = await inDrawer(api.proposalActivity());
      if (!got) return;
      set({ latest: Object.fromEntries(got.map((a) => [talkId(a.key, a.number), a.at])), seen: readSeen(me.login) });
    } catch {
      // 알아보지 못하면 있던 표시를 둔다
    }
  },
  markSeen: (key, number, at) => {
    const id = talkId(key, number);
    const upTo = Math.max(at, get().latest[id] ?? 0);
    if ((get().seen[id] ?? 0) >= upTo) return;
    const seen = { ...get().seen, [id]: upTo };
    set({ seen });
    const me = signedInAccount();
    if (me) writeSeen(me.login, seen);
  },
}));

/** 아직 읽지 않은 남의 댓글이 있는 제안 */
export const unreadIds = (s: Pick<TalkState, "latest" | "seen">): string[] =>
  Object.keys(s.latest).filter((id) => s.latest[id] > (s.seen[id] ?? 0));
export const isUnread = (s: Pick<TalkState, "latest" | "seen">, key: string, number: number): boolean => {
  const id = talkId(key, number);
  return (s.latest[id] ?? 0) > (s.seen[id] ?? 0);
};

// 새로고침이 끝날 때마다 다시 알아본다
useLibrary.subscribe((s, prev) => {
  if (s.refreshing === prev.refreshing) return;
  const was = Object.values(prev.refreshing).some((v) => v === "running");
  const is = Object.values(s.refreshing).some((v) => v === "running");
  if (was && !is) void useTalk.getState().load();
});
// 서랍이 바뀌면 옛 서랍의 표시를 지운다(새 서랍의 것은 그 뒤의 확인이 채운다)
onDrawerChange(() => useTalk.setState({ latest: {}, seen: {} }));
