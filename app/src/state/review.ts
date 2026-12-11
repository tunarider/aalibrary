// 받은 제안의 검토 탭이 쓰는 상태. 탭은 활성일 때만 그려지므로 검토의 상태(펼친 무리, 고른 해결, 답변)는 여기 둔다
import { create, type StoreApi, type UseBoundStore } from "zustand";
import { api, isAppError } from "../api";
import type { AppError, ChangeView, Choice, ChoiceKey, Incoming, ItemAt, Resolution, ReviewView } from "../api";
import { keepsDraft } from "../api/editable";
import { errorMessage } from "../api/errors";
import type { OpenTarget } from "../nav/Tree";
import { t } from "../i18n";
import { useBranches } from "./branches";
import { currentDrawer, inDrawer, onDrawerChange } from "./drawer";
import { useEdits } from "./edits";
import { incomingOf, useInbox } from "./inbox";
import { useLibrary } from "./library";
import { useSent } from "./sent";
import { tabIdOf, useTabs } from "./tabs";
import { useUi } from "./ui";

export interface ReviewEntry {
  view: ReviewView | null;
  /** 검토를 열지 못한 까닭 */
  error: AppError | null;
  /** 받은 제안의 목록에서 읽은 것(보낸 사람, 날짜, 메시지, 주소). 목록에 없었으면 null */
  incoming: Incoming | null;
  /** 내가 보낸 제안을 보기만 한다(수락, 거절, 겹친 것 고르기가 없고 끝난 뒤에도 본다). 받은 제안을 볼 수 있는 저장소면 false */
  sentOnly: boolean;
  /** 사람이 고른 해결만. 고르지 않은 겹침은 기본값(첫 선택지)이다 */
  choices: Choice[];
  /** 펼친 무리만 */
  groups: Record<string, ChangeView[] | undefined>;
  selected: { group: string; change: ChangeView } | null;
  item: ItemAt | null;
  reply: string;
  busy: "accept" | "decline" | null;
  /** 다른 사람이 이미 처리했다 */
  closed: boolean;
  /** 수락이나 거절이 실패한 까닭(`push_declined` 등) */
  failure: AppError | null;
  /** 다시 확인해 달라는 안내(검토한 뒤 바뀜, 이미 처리됨) */
  notice: string | null;
  /** 고른 해결을 보냈고 그 결과(view)가 아직 오지 않았다. 그동안 화면이 고른 것을 다 보이지 않으므로 수락하지 않는다 */
  choosing: boolean;
}

export interface ReviewState {
  /** 키는 `${repoKey}#${number}` */
  byId: Record<string, ReviewEntry | undefined>;
  /** 검토를 연다(reviewOpen). 이미 열었던 것이면 같은 키의 선택과 답변을 남기고 다시 읽는다 */
  open(key: string, number: number): Promise<void>;
  /** 그 무리의 변경만 읽어 펼친다 */
  expand(key: string, number: number, group: string): Promise<void>;
  collapse(key: string, number: number, group: string): void;
  /** 변경을 고르고, 항목이면 그 전과 후를 읽는다 */
  select(key: string, number: number, group: string, change: ChangeView): Promise<void>;
  /** 겹친 것의 해결을 고른다: review를 다시 부르고 펼친 무리와 고른 항목을 다시 읽는다 */
  choose(key: string, number: number, at: ChoiceKey, resolution: Resolution): Promise<void>;
  setReply(key: string, number: number, reply: string): void;
  accept(key: string, number: number): Promise<void>;
  decline(key: string, number: number): Promise<void>;
}

/** 이 서랍에서 그 저장소로 보낸 그 번호의 제안 */
export const sentProposalOf = (key: string, number: number) =>
  useSent.getState().list.find((p) => p.key === key && p.number === number);

/** 제안을 가운데의 고정 탭으로 연다(받은 것이든 보낸 것이든 같은 탭) */
export function openProposalTab(repoKey: string, number: number, title: string): void {
  const target = reviewTab(repoKey, number);
  useTabs.getState().pin(target);
  useTabs.getState().setTitle(tabIdOf(target), title);
}

export const reviewKey = (key: string, number: number): string => `${key}#${number}`;
export const reviewTab = (repoKey: string, number: number): OpenTarget => ({ kind: "review", repoKey, id: String(number) });

const sameKey = (a: ChoiceKey, b: ChoiceKey): boolean => a.target === b.target && a.id === b.id && a.field === b.field && a.extra === b.extra;
const keyOnly = ({ target, id, field, extra }: ChoiceKey): ChoiceKey => ({ target, id, field, extra });

const fresh = (): ReviewEntry => ({
  view: null, error: null, incoming: null, sentOnly: false, choices: [], groups: {}, selected: null, item: null,
  reply: "", busy: null, closed: false, failure: null, notice: null, choosing: false,
});

/** 검토마다 순번. 선택이나 내용이 바뀔 때 올려, 앞선 선택으로 읽은 늦은 답을 버린다 */
const gens = new Map<string, number>();
const bump = (id: string): number => {
  const n = (gens.get(id) ?? 0) + 1;
  gens.set(id, n);
  return n;
};

/** 검토마다 펼치려는 무리. 읽는 사이 접으면 늦게 온 답으로 다시 펼치지 않는다 */
const wanted = new Map<string, Set<string>>();

/** 항목 변경이면 그 묶음과 ID */
function itemOf(c: ChangeView): { bundle: string; id: string } | null {
  if (c.kind === "item_added" || c.kind === "item_removed" || c.kind === "item_modified" || c.kind === "item_moved") {
    return { bundle: c.bundleId, id: c.id };
  }
  return null;
}

export const useReview: UseBoundStore<StoreApi<ReviewState>> = create<ReviewState>()((set, get) => {
  const entry = (id: string): ReviewEntry | undefined => get().byId[id];
  /** 아직 열려 있는 검토만 고친다 */
  const patch = (id: string, change: Partial<ReviewEntry>): void =>
    set((s) => {
      const e = s.byId[id];
      return e ? { byId: { ...s.byId, [id]: { ...e, ...change } } } : s;
    });

  /** 그 선택으로 고른 항목의 전과 후를 읽는다. 순번이 바뀌었거나 그 사이 다른 변경을 골랐으면 버린다 */
  const readItem = async (key: string, number: number, id: string, gen: number): Promise<void> => {
    const e = entry(id);
    const picked = e?.selected ?? null;
    const at = picked ? itemOf(picked.change) : null;
    if (!e || !at) return;
    const current = (): boolean => gens.get(id) === gen && entry(id)?.selected === picked;
    try {
      const item = await inDrawer(api.reviewItem(key, number, e.choices, at.bundle, at.id));
      if (item !== undefined && current()) patch(id, { item });
    } catch {
      // 새 선택으로 그 항목이 없어졌다(지움을 고름 등): 전과 후 모두 없음으로 보인다
      if (current()) patch(id, { item: { before: null, after: null } });
    }
  };

  /** 펼친 무리와 고른 항목을 지금 선택으로 다시 읽는다 */
  const reread = async (key: string, number: number, id: string, gen: number): Promise<void> => {
    const e = entry(id);
    if (!e) return;
    const open = Object.keys(e.groups).filter((g) => e.groups[g] !== undefined);
    await Promise.all([
      ...open.map(async (group) => {
        try {
          const list = await inDrawer(api.reviewChanges(key, number, e.choices, group));
          if (list !== undefined && gens.get(id) === gen) patch(id, { groups: { ...entry(id)!.groups, [group]: list } });
        } catch (err) {
          useUi.getState().setFlash(errorMessage(err));
        }
      }),
      readItem(key, number, id, gen),
    ]);
  };

  /** 수락이나 거절이 끝났다: 탭을 닫고 그 저장소의 목록, 받은 제안, 보낸 제안을 다시 읽는다 */
  const finish = (key: string, number: number): void => {
    useTabs.getState().close(tabIdOf(reviewTab(key, number)));
    void useInbox.getState().load(key).catch(() => undefined);
    void useSent.getState().load();
  };

  /** 이미 처리된 제안이다: 받은 제안 목록과 저장소 목록(트리의 배지)을 다시 읽는다 */
  const reloadAfterClosed = (key: string): void => {
    void useInbox.getState().load(key).catch(() => undefined);
    void useLibrary.getState().load();
  };

  /** 저장소의 내용이 바뀌었다: 열려 있고 진행 중이 아닌 검토를 지금의 선택으로 다시 계산한다 */
  const recompute = async (key: string, number: number): Promise<void> => {
    const id = reviewKey(key, number);
    const e = entry(id);
    if (!e?.view || e.closed || e.busy !== null || e.choosing) return;
    const gen = bump(id);
    try {
      const view = await inDrawer(api.review(key, number, e.choices));
      if (view === undefined || gens.get(id) !== gen) return;
      patch(id, { view });
    } catch (err) {
      if (gens.get(id) !== gen) return;
      if (isAppError(err) && err.code === "proposal_closed") {
        patch(id, { closed: true, notice: t("review.closed") });
        reloadAfterClosed(key);
      }
      return;
    }
    await reread(key, number, id, gen);
  };

  // 그 저장소의 version이 바뀌면(게시, 새로고침) 열린 검토의 겹침과 무리를 다시 계산한다
  let seen = useLibrary.getState().version;
  useLibrary.subscribe((s) => {
    const prev = seen;
    seen = s.version;
    if (s.version === prev) return;
    for (const id of Object.keys(get().byId)) {
      const cut = id.lastIndexOf("#");
      const key = id.slice(0, cut);
      if (s.version[key] !== prev[key]) void recompute(key, Number(id.slice(cut + 1)));
    }
  });

  return {
    byId: {},

    open: async (key, number) => {
      const id = reviewKey(key, number);
      const gen = bump(id);
      const drawer = currentDrawer();
      const before = entry(id);
      if (!before) set((s) => ({ byId: { ...s.byId, [id]: fresh() } }));
      else patch(id, { error: null, view: null, groups: {}, selected: null, item: null, choosing: false });
      wanted.delete(id);
      if (!incomingOf(key, number)) await useInbox.getState().load(key).catch(() => undefined);
      if (drawer !== currentDrawer() || gens.get(id) !== gen) return;
      const repo = useLibrary.getState().repos.find((r) => r.key === key);
      patch(id, {
        incoming: incomingOf(key, number) ?? entry(id)?.incoming ?? null,
        sentOnly: !(repo?.linked && repo.canPush && incomingOf(key, number)) && sentProposalOf(key, number) !== undefined,
      });
      try {
        let view = await inDrawer(api.reviewOpen(key, number));
        if (view === undefined || gens.get(id) !== gen) return;
        // 바뀐 내용에도 같은 겹침이 있으면 고른 것을 남긴다
        const kept = (entry(id)?.choices ?? []).filter((c) => view!.conflicts.some((x) => sameKey(x, c)));
        if (kept.length > 0) {
          view = await inDrawer(api.review(key, number, kept));
          if (view === undefined || gens.get(id) !== gen) return;
        }
        // 읽었으면 열린 제안이다: 그 사이 받은 제안의 목록이 닫힌 것으로 둔 것을 되돌린다
        const notice = entry(id)?.notice === t("review.closed") ? null : entry(id)?.notice ?? null;
        patch(id, { view, choices: kept, error: null, closed: false, notice });
      } catch (e) {
        if (gens.get(id) !== gen) return;
        if (isAppError(e) && e.code === "proposal_closed") {
          patch(id, { closed: true, notice: t("review.closed") });
          reloadAfterClosed(key);
        } else patch(id, { error: isAppError(e) ? e : { code: "internal", detail: String(e) } });
      }
    },

    expand: async (key, number, group) => {
      const id = reviewKey(key, number);
      if (!wanted.has(id)) wanted.set(id, new Set());
      wanted.get(id)!.add(group);
      // 읽는 사이 선택이 바뀌면 새 선택으로 다시 읽는다
      for (;;) {
        const e = entry(id);
        if (!e?.view) return;
        const gen = gens.get(id);
        let list;
        try {
          list = await inDrawer(api.reviewChanges(key, number, e.choices, group));
        } catch (err) {
          if (gens.get(id) === gen) useUi.getState().setFlash(errorMessage(err));
          return;
        }
        if (list === undefined || !wanted.get(id)?.has(group)) return;
        if (gens.get(id) !== gen) continue;
        patch(id, { groups: { ...entry(id)!.groups, [group]: list } });
        return;
      }
    },

    collapse: (key, number, group) => {
      const id = reviewKey(key, number);
      wanted.get(id)?.delete(group);
      const e = entry(id);
      if (!e || e.groups[group] === undefined) return;
      const { [group]: _gone, ...groups } = e.groups;
      patch(id, { groups });
    },

    select: async (key, number, group, change) => {
      const id = reviewKey(key, number);
      if (!entry(id)) return;
      patch(id, { selected: { group, change }, item: null });
      await readItem(key, number, id, gens.get(id) ?? 0);
    },

    choose: async (key, number, at, resolution) => {
      const id = reviewKey(key, number);
      const e = entry(id);
      if (!e?.view || e.closed || e.busy !== null) return;
      const before = e.choices;
      const choices = [...before.filter((c) => !sameKey(c, at)), { ...keyOnly(at), resolution }];
      const gen = bump(id);
      patch(id, { choices, choosing: true });
      try {
        const view = await inDrawer(api.review(key, number, choices));
        if (view === undefined || gens.get(id) !== gen) return;
        patch(id, { view, choosing: false });
      } catch (err) {
        if (gens.get(id) !== gen) return;
        if (isAppError(err) && err.code === "proposal_closed") {
          patch(id, { closed: true, notice: t("review.closed"), choosing: false });
          reloadAfterClosed(key);
        } else {
          // 보이는 view와 맞도록 고르기 전으로 돌린다
          patch(id, { choices: before, choosing: false });
          useUi.getState().setFlash(errorMessage(err));
        }
        return;
      }
      await reread(key, number, id, gen);
    },

    setReply: (key, number, reply) => patch(reviewKey(key, number), { reply }),

    accept: async (key, number) => {
      const id = reviewKey(key, number);
      const e = entry(id);
      if (!e?.view || e.busy !== null || e.closed || e.choosing) return;
      const view = e.view;
      patch(id, { busy: "accept", failure: null, notice: null });
      let result;
      try {
        result = await inDrawer(api.acceptProposal(key, number, view.head, view.conflicts.map(keyOnly), e.choices, e.reply));
      } catch (err) {
        patch(id, { busy: null });
        if (isAppError(err) && (err.code === "proposal_changed" || err.code === "review_changed")) {
          // 검토한 것과 다른 것을 올리지 않는다: 다시 읽어 보여 주고 다시 누르기를 기다린다
          const notice = t(err.code === "proposal_changed" ? "review.proposalChanged" : "review.reviewChanged");
          await get().open(key, number);
          patch(id, { notice });
          useUi.getState().setFlash(notice);
        } else if (isAppError(err) && err.code === "proposal_closed") {
          patch(id, { closed: true, notice: t("review.closed") });
          reloadAfterClosed(key);
        } else {
          patch(id, { failure: isAppError(err) ? err : { code: "internal", detail: String(err) } });
        }
        return;
      }
      if (result === undefined) return;
      useUi.getState().setFlash(result.replyFailed ? `${t("review.accepted")}. ${t("review.replyFailed")}` : t("review.accepted"));
      finish(key, number);
      // 기본 브랜치가 바뀌었다: 목록과 내용(version), 게시하지 않은 변경, 브랜치 목록을 다시 읽는다
      try {
        await useLibrary.getState().changed(key);
      } catch {
        // 목록을 못 읽어도 수락은 됐다. 다음 새로고침이 맞춘다
      }
      const repo = useLibrary.getState().repos.find((r) => r.key === key);
      if (repo && keepsDraft(repo)) void useEdits.getState().reload(key);
      useBranches.getState().drop(key);
      void useBranches.getState().load(key).catch(() => undefined);
    },

    decline: async (key, number) => {
      const id = reviewKey(key, number);
      const e = entry(id);
      if (!e || e.busy !== null || e.closed) return;
      patch(id, { busy: "decline", failure: null, notice: null });
      let done;
      try {
        done = await inDrawer(api.declineProposal(key, number, e.reply));
      } catch (err) {
        patch(id, { busy: null });
        if (isAppError(err) && err.code === "proposal_closed") {
          patch(id, { closed: true, notice: t("review.closed") });
          reloadAfterClosed(key);
        } else patch(id, { failure: isAppError(err) ? err : { code: "internal", detail: String(err) } });
        return;
      }
      if (done === undefined) return;
      useUi.getState().setFlash(done.replyFailed ? `${t("review.declined")}. ${t("review.replyFailed")}` : t("review.declined"));
      finish(key, number);
      void useLibrary.getState().load();
    },
  };
});

onDrawerChange(() => {
  for (const id of [...gens.keys()]) bump(id);
  wanted.clear();
  useReview.setState({ byId: {} });
});

// 받은 제안의 목록을 다시 읽었는데 열린 검토의 제안이 없으면 다른 사람이 처리한 것이다
useInbox.subscribe((s, prev) => {
  if (s.byRepo === prev.byRepo) return;
  for (const [id, e] of Object.entries(useReview.getState().byId)) {
    if (!e || e.closed || e.sentOnly) continue;
    const cut = id.lastIndexOf("#");
    const key = id.slice(0, cut);
    const list = s.byRepo[key];
    if (!list || list === prev.byRepo[key] || e.busy !== null) continue;
    if (!list.some((i) => i.number === Number(id.slice(cut + 1)))) {
      useReview.setState((r) => ({ byId: { ...r.byId, [id]: { ...e, closed: true, notice: t("review.closed") } } }));
    }
  }
});

// 검토 탭을 닫으면 그 검토를 버린다
useTabs.subscribe((s, prev) => {
  const now = new Set(s.tabs.map((x) => x.id));
  for (const x of prev.tabs) {
    if (x.target.kind !== "review" || now.has(x.id)) continue;
    const id = reviewKey(x.target.repoKey, Number(x.target.id));
    bump(id);
    wanted.delete(id);
    useReview.setState((r) => {
      if (!(id in r.byId)) return r;
      const { [id]: _gone, ...byId } = r.byId;
      return { byId };
    });
  }
});
