import { create, type StoreApi, type UseBoundStore } from "zustand";
import { api } from "../api";
import type { Incoming } from "../api";
import { inDrawer, onDrawerChange } from "./drawer";
import { useLibrary } from "./library";

export interface InboxState {
  /** 저장소 키별로 읽어 둔 받은 제안의 목록. 읽지 않았으면 undefined */
  byRepo: Record<string, Incoming[] | undefined>;
  /** 그 저장소의 받은 제안을 읽는다. 읽지 못하면 던지고 이전 목록은 그대로 둔다. 그 사이 다른 읽기가 시작됐거나 서랍이 바뀌었으면 답을 버린다 */
  load(key: string): Promise<void>;
}

/** 저장소마다 읽기 순번. 가장 나중에 시작한 읽기만 반영한다 */
const seq = new Map<string, number>();
const bump = (key: string): number => {
  const n = (seq.get(key) ?? 0) + 1;
  seq.set(key, n);
  return n;
};

export const useInbox: UseBoundStore<StoreApi<InboxState>> = create<InboxState>()((set) => ({
  byRepo: {},
  load: async (key) => {
    const mine = bump(key);
    const list = await inDrawer(api.inbox(key));
    if (list === undefined || seq.get(key) !== mine) return;
    set((s) => ({ byRepo: { ...s.byRepo, [key]: list } }));
  },
}));

onDrawerChange(() => {
  for (const key of [...seq.keys()]) bump(key);
  useInbox.setState({ byRepo: {} });
});

/** 읽어 둔 목록에서 받은 제안 하나. 없거나 읽지 않았으면 undefined */
export const incomingOf = (key: string, number: number): Incoming | undefined =>
  useInbox.getState().byRepo[key]?.find((i) => i.number === number);

// 새로고침 등으로 저장소의 받은 제안 수가 바뀌면, 이미 읽어 둔 저장소의 목록을 다시 읽는다
useLibrary.subscribe((s, prev) => {
  if (s.repos === prev.repos) return;
  const before = new Map(prev.repos.map((r) => [r.key, r.inbox]));
  for (const r of s.repos) {
    if (!before.has(r.key) || before.get(r.key) === r.inbox) continue;
    if (useInbox.getState().byRepo[r.key] !== undefined) void useInbox.getState().load(r.key).catch(() => undefined);
  }
});
