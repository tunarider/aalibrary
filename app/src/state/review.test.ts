import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMock, setApiForTests, type ChangeView, type MockApi } from "../api";
import { signedIn } from "../test/worlds";
import { useBranches } from "./branches";
import { drawerChanged } from "./drawer";
import { useInbox } from "./inbox";
import { useLibrary } from "./library";
import { reviewKey, reviewTab, useReview } from "./review";
import { useSent } from "./sent";
import { useSession } from "./session";
import { tabIdOf, useTabs } from "./tabs";
import { useUi } from "./ui";

const CLUB = "club/공용-1관";
const KIM = 11;
const KEY = reviewKey(CLUB, KIM);
const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const tabs0 = useTabs.getState();
const sent0 = useSent.getState();
const session0 = useSession.getState();
let mock: MockApi;

const entry = () => useReview.getState().byId[KEY]!;
const review = () => useReview.getState();

beforeEach(async () => {
  mock = createMock();
  setApiForTests(mock);
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  useTabs.setState(tabs0, true);
  useSent.setState(sent0, true);
  useSession.setState(session0, true);
  useReview.setState({ byId: {} });
  useInbox.setState({ byRepo: {} });
  useBranches.setState({ byRepo: {} });
  await signedIn(mock);
  await useLibrary.getState().load();
  await useInbox.getState().load(CLUB);
  useTabs.getState().pin(reviewTab(CLUB, KIM));
});
afterEach(() => vi.restoreAllMocks());

/** 인사 무리를 펼치고 겹친 AA("안녕")의 변경을 고른다 */
async function pickConflicted(): Promise<{ group: string; change: ChangeView }> {
  const group = entry().view!.groups.find((g) => g.title === "인사")!.id;
  await review().expand(CLUB, KIM, group);
  const id = entry().view!.conflicts[0].id;
  const change = entry().groups[group]!.find((c) => "id" in c && c.id === id)!;
  await review().select(CLUB, KIM, group, change);
  return { group, change };
}

describe("검토 스토어", () => {
  it("무리는 펼칠 때만 읽는다", async () => {
    const changes = vi.spyOn(mock, "reviewChanges");
    await review().open(CLUB, KIM);
    expect(entry().view?.number).toBe(KIM);
    expect(entry().groups).toEqual({});
    expect(changes).toHaveBeenCalledTimes(0);
    const group = entry().view!.groups.find((g) => g.title === "인사")!;
    await review().expand(CLUB, KIM, group.id);
    expect(changes).toHaveBeenCalledTimes(1);
    expect(changes).toHaveBeenCalledWith(CLUB, KIM, [], group.id);
    expect(entry().groups[group.id]).toHaveLength(group.count);
    // 다른 무리는 그대로 접혀 있다
    expect(Object.keys(entry().groups)).toEqual([group.id]);
  });

  it("선택을 바꾸면 review를 다시 부르고 고른 항목의 후가 바뀐다", async () => {
    await review().open(CLUB, KIM);
    const conflict = entry().view!.conflicts[0];
    // 제안의 것을 고르면 겹친 AA("안녕")가 고친 항목으로 나온다
    await review().choose(CLUB, KIM, conflict, "other");
    await pickConflicted();
    expect(entry().item?.after?.entry).toMatchObject({ kind: "aa", body: "안녕하세요!!" });
    const reviewCall = vi.spyOn(mock, "review");
    const changes = vi.spyOn(mock, "reviewChanges");
    await review().choose(CLUB, KIM, conflict, "published");
    expect(reviewCall).toHaveBeenCalledTimes(1);
    expect(reviewCall.mock.calls[0][2]).toEqual([{ target: conflict.target, id: conflict.id, field: conflict.field, extra: conflict.extra, resolution: "published" }]);
    expect(entry().view!.conflicts[0].resolution).toBe("published");
    // 펼친 무리와 고른 항목을 새 선택으로 다시 읽는다
    expect(changes).toHaveBeenCalledTimes(1);
    expect(entry().item?.after?.entry).toMatchObject({ kind: "aa", body: "안녕하세요(고침)" });
  });

  it("수락은 본 겹침의 키와 고른 선택과 head를 넘긴다", async () => {
    await review().open(CLUB, KIM);
    const view = entry().view!;
    const conflict = view.conflicts[0];
    await review().choose(CLUB, KIM, conflict, "other");
    review().setReply(CLUB, KIM, "고맙습니다");
    const accept = vi.spyOn(mock, "acceptProposal");
    await review().accept(CLUB, KIM);
    const key = { target: conflict.target, id: conflict.id, field: conflict.field, extra: conflict.extra };
    expect(accept).toHaveBeenCalledWith(CLUB, KIM, view.head, [key], [{ ...key, resolution: "other" }], "고맙습니다");
    // 성공하면 탭을 닫고 알리고, 그 저장소의 받은 제안과 목록을 다시 읽는다
    expect(useTabs.getState().tabs).toEqual([]);
    expect(useUi.getState().flash).toBe("제안을 수락했습니다");
    await vi.waitFor(() => expect(useInbox.getState().byRepo[CLUB]?.map((i) => i.number)).toEqual([12]));
    await vi.waitFor(() => expect(useLibrary.getState().repos.find((r) => r.key === CLUB)?.inbox).toBe(1));
    expect(useReview.getState().byId[KEY]).toBeUndefined();
  });

  it("답변을 남기지 못했으면 알림에 덧붙인다", async () => {
    await review().open(CLUB, KIM);
    vi.spyOn(mock, "acceptProposal").mockResolvedValue({ conflicts: 1, replyFailed: true });
    await review().accept(CLUB, KIM);
    expect(useUi.getState().flash).toBe("제안을 수락했습니다. 답변은 남기지 못했습니다");
  });

  it("proposal_changed면 다시 읽고 같은 키의 선택만 남긴다", async () => {
    await review().open(CLUB, KIM);
    const conflict = entry().view!.conflicts[0];
    await review().choose(CLUB, KIM, conflict, "other");
    // 사라진 겹침에 골라 둔 것
    useReview.setState((s) => ({
      byId: { ...s.byId, [KEY]: { ...entry(), choices: [...entry().choices, { target: "item", id: "zzzz", field: "title", extra: null, resolution: "other" }] } },
    }));
    mock.failNext("acceptProposal", { code: "proposal_changed" });
    const opened = vi.spyOn(mock, "reviewOpen");
    const reviewCall = vi.spyOn(mock, "review");
    await review().accept(CLUB, KIM);
    expect(opened).toHaveBeenCalledTimes(1);
    expect(entry().choices).toEqual([{ target: conflict.target, id: conflict.id, field: conflict.field, extra: conflict.extra, resolution: "other" }]);
    expect(reviewCall).toHaveBeenLastCalledWith(CLUB, KIM, entry().choices);
    expect(entry().view!.conflicts[0].resolution).toBe("other");
    expect(entry().notice).toBe("제안의 내용이 바뀌었습니다. 다시 확인해 주세요.");
    expect(entry().busy).toBeNull();
    expect(useTabs.getState().tabs).toHaveLength(1);
  });

  it("review_changed면 새 겹침을 보여 주고 다시 묻는다(스스로 다시 수락하지 않는다). 다음 수락은 새 겹침을 본 것으로 넘긴다", async () => {
    await review().open(CLUB, KIM);
    const first = entry().view!.conflicts[0];
    // 다시 읽으면 기본 브랜치가 앞서 가 겹친 것이 하나 더 있다
    const extra = { target: "manifest" as const, id: null, field: "title", extra: null, label: null, resolution: "published" as const, options: ["published" as const, "other" as const] };
    const real = mock.reviewOpen.bind(mock);
    const opened = vi.spyOn(mock, "reviewOpen").mockImplementationOnce(async (...a) => {
      const v = await real(...a);
      return { ...v, conflicts: [...v.conflicts, extra] };
    });
    mock.failNext("acceptProposal", { code: "review_changed" });
    const accept = vi.spyOn(mock, "acceptProposal");
    await review().accept(CLUB, KIM);
    expect(opened).toHaveBeenCalledTimes(1);
    expect(accept).toHaveBeenCalledTimes(1);
    expect(accept.mock.calls[0][3]).toEqual([{ target: first.target, id: first.id, field: first.field, extra: first.extra }]);
    expect(entry().notice).toBe("그 사이 기본 브랜치가 바뀌어 겹친 항목이 생겼습니다. 다시 확인해 주세요.");
    expect(entry().view!.conflicts).toHaveLength(2);
    expect(entry().busy).toBeNull();
    // 사람이 다시 누르면 새로 읽은 겹침 둘을 모두 본 것으로 넘긴다
    await review().accept(CLUB, KIM);
    expect(accept).toHaveBeenCalledTimes(2);
    expect(accept.mock.calls[1][3]).toEqual([
      { target: first.target, id: first.id, field: first.field, extra: first.extra },
      { target: "manifest", id: null, field: "title", extra: null },
    ]);
  });

  it("앞서 고른 변경의 전과 후가 늦게 오면 버리고 지금 고른 것을 보인다", async () => {
    await review().open(CLUB, KIM);
    const group = entry().view!.groups.find((g) => g.title === "인사")!.id;
    await review().expand(CLUB, KIM, group);
    const [a, b] = entry().groups[group]!;
    let release: () => void = () => undefined;
    const real = mock.reviewItem.bind(mock);
    vi.spyOn(mock, "reviewItem").mockImplementationOnce(async (...args) => {
      await new Promise<void>((r) => (release = r));
      return real(...args);
    });
    const late = review().select(CLUB, KIM, group, a);
    await review().select(CLUB, KIM, group, b);
    const shown = entry().item;
    expect(shown?.after?.entry).toMatchObject({ id: (b as { id: string }).id });
    release();
    await late;
    expect(entry().selected?.change).toBe(b);
    expect(entry().item).toBe(shown);
  });

  it("고른 해결의 결과가 오기 전에는 수락하지 않는다", async () => {
    await review().open(CLUB, KIM);
    const conflict = entry().view!.conflicts[0];
    let release: () => void = () => undefined;
    const real = mock.review.bind(mock);
    vi.spyOn(mock, "review").mockImplementationOnce(async (...a) => {
      await new Promise<void>((r) => (release = r));
      return real(...a);
    });
    const accept = vi.spyOn(mock, "acceptProposal");
    const choosing = review().choose(CLUB, KIM, conflict, "other");
    expect(entry().choosing).toBe(true);
    await review().accept(CLUB, KIM);
    expect(accept).not.toHaveBeenCalled();
    release();
    await choosing;
    expect(entry().choosing).toBe(false);
    expect(entry().view!.conflicts[0].resolution).toBe("other");
    await review().accept(CLUB, KIM);
    expect(accept).toHaveBeenCalledTimes(1);
    expect(accept.mock.calls[0][4]).toEqual([{ target: conflict.target, id: conflict.id, field: conflict.field, extra: conflict.extra, resolution: "other" }]);
  });

  it("해결을 보내지 못하면 고르기 전으로 돌린다", async () => {
    await review().open(CLUB, KIM);
    const conflict = entry().view!.conflicts[0];
    mock.failNext("review", { code: "network" });
    await review().choose(CLUB, KIM, conflict, "other");
    expect(entry().choices).toEqual([]);
    expect(entry().choosing).toBe(false);
    expect(entry().view!.conflicts[0].resolution).toBe("keep_both");
    expect(useUi.getState().flash).toBe("인터넷에 연결할 수 없습니다");
  });

  it("여는 중에 읽은 받은 제안 목록에 없어도, 검토를 열었으면 닫힌 것이 아니다", async () => {
    useInbox.setState({ byRepo: {} });
    const list = await mock.inbox(CLUB);
    vi.spyOn(mock, "inbox").mockResolvedValue(list.filter((i) => i.number !== KIM));
    await review().open(CLUB, KIM);
    expect(entry().view?.number).toBe(KIM);
    expect(entry().closed).toBe(false);
    expect(entry().notice).toBeNull();
  });

  it("proposal_closed면 닫힌 것으로 두고 단추를 끈다", async () => {
    await review().open(CLUB, KIM);
    await mock.declineProposal(CLUB, KIM, "");
    const accept = vi.spyOn(mock, "acceptProposal");
    await review().accept(CLUB, KIM);
    expect(entry().closed).toBe(true);
    expect(entry().notice).toBe("이미 처리된 제안입니다.");
    // 닫힌 뒤에는 수락도 거절도 보내지 않는다
    await review().accept(CLUB, KIM);
    const decline = vi.spyOn(mock, "declineProposal");
    await review().decline(CLUB, KIM);
    expect(accept).toHaveBeenCalledTimes(1);
    expect(decline).not.toHaveBeenCalled();
  });

  it("open이 proposal_closed를 받으면 받은 제안 목록과 저장소 목록을 다시 읽는다", async () => {
    await mock.declineProposal(CLUB, KIM, "");
    const inbox = vi.spyOn(useInbox.getState(), "load");
    const repos = vi.spyOn(mock, "repos");
    await review().open(CLUB, KIM);
    expect(entry().closed).toBe(true);
    expect(inbox).toHaveBeenCalledWith(CLUB);
    expect(repos).toHaveBeenCalled();
  });

  it("accept가 proposal_closed를 받으면 받은 제안 목록과 저장소 목록을 다시 읽는다", async () => {
    await review().open(CLUB, KIM);
    await mock.declineProposal(CLUB, KIM, "");
    const inbox = vi.spyOn(useInbox.getState(), "load");
    const repos = vi.spyOn(mock, "repos");
    await review().accept(CLUB, KIM);
    expect(entry().closed).toBe(true);
    expect(inbox).toHaveBeenCalledWith(CLUB);
    expect(repos).toHaveBeenCalled();
  });

  it("decline이 proposal_closed를 받으면 받은 제안 목록과 저장소 목록을 다시 읽는다", async () => {
    await review().open(CLUB, KIM);
    await mock.declineProposal(CLUB, KIM, "");
    const inbox = vi.spyOn(useInbox.getState(), "load");
    const repos = vi.spyOn(mock, "repos");
    await review().decline(CLUB, KIM);
    expect(entry().closed).toBe(true);
    expect(entry().notice).toBe("이미 처리된 제안입니다.");
    expect(inbox).toHaveBeenCalledWith(CLUB);
    expect(repos).toHaveBeenCalled();
  });

  it("저장소의 version이 바뀌면 열린 검토를 지금의 선택으로 다시 계산한다", async () => {
    await review().open(CLUB, KIM);
    const conflict = entry().view!.conflicts[0];
    await review().choose(CLUB, KIM, conflict, "other");
    const fresh = { ...entry().view!, conflicts: [] };
    const reviewCall = vi.spyOn(mock, "review").mockResolvedValue(fresh);
    await useLibrary.getState().changed(CLUB);
    await vi.waitFor(() => expect(entry().view!.conflicts).toEqual([]));
    expect(reviewCall).toHaveBeenCalledWith(CLUB, KIM, entry().choices);
    expect(entry().choices).toHaveLength(1);
  });

  it("수락이나 거절하는 중인 검토는 다시 계산하지 않는다", async () => {
    await review().open(CLUB, KIM);
    useReview.setState((r) => ({ byId: { ...r.byId, [KEY]: { ...r.byId[KEY]!, busy: "accept" } } }));
    const reviewCall = vi.spyOn(mock, "review");
    await useLibrary.getState().changed(CLUB);
    await Promise.resolve();
    expect(reviewCall).not.toHaveBeenCalled();
  });

  it("다시 계산한 답이 탭을 닫은 뒤에 오면 버린다", async () => {
    await review().open(CLUB, KIM);
    const view = entry().view!;
    let release!: (v: typeof view) => void;
    vi.spyOn(mock, "review").mockReturnValue(new Promise((r) => (release = r)));
    await useLibrary.getState().changed(CLUB);
    useTabs.getState().close(tabIdOf(reviewTab(CLUB, KIM)));
    release({ ...view, conflicts: [] });
    await new Promise((r) => setTimeout(r, 0));
    expect(useReview.getState().byId[KEY]).toBeUndefined();
  });

  it("수락하는 동안 두 번째 수락은 무시한다", async () => {
    await review().open(CLUB, KIM);
    const accept = vi.spyOn(mock, "acceptProposal");
    const first = review().accept(CLUB, KIM);
    expect(entry().busy).toBe("accept");
    const second = review().accept(CLUB, KIM);
    const decline = review().decline(CLUB, KIM);
    await Promise.all([first, second, decline]);
    expect(accept).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(useInbox.getState().byRepo[CLUB]?.some((i) => i.number === KIM)).toBe(false));
  });

  it("push_declined면 이유를 남기고 닫지 않는다", async () => {
    await review().open(CLUB, KIM);
    mock.failNext("acceptProposal", { code: "push_declined", reason: "규칙: 검토 필요" });
    await review().accept(CLUB, KIM);
    expect(entry().failure).toEqual({ code: "push_declined", reason: "규칙: 검토 필요" });
    expect(entry().closed).toBe(false);
    expect(useTabs.getState().tabs).toHaveLength(1);
  });

  it("받은 제안 목록에서 빠진 제안의 검토 탭은 닫힌 것으로 바뀐다", async () => {
    await review().open(CLUB, KIM);
    expect(entry().closed).toBe(false);
    await mock.declineProposal(CLUB, KIM, "");
    await useInbox.getState().load(CLUB);
    expect(entry().closed).toBe(true);
  });

  it("거절은 답변과 함께 보내고 탭을 닫는다", async () => {
    await review().open(CLUB, KIM);
    review().setReply(CLUB, KIM, "다음에요");
    const decline = vi.spyOn(mock, "declineProposal");
    await review().decline(CLUB, KIM);
    expect(decline).toHaveBeenCalledWith(CLUB, KIM, "다음에요");
    expect(useTabs.getState().tabs).toEqual([]);
    expect(useUi.getState().flash).toBe("제안을 거절했습니다");
  });

  it("거절은 됐지만 답변을 남기지 못했으면 그렇게 알린다", async () => {
    await review().open(CLUB, KIM);
    review().setReply(CLUB, KIM, "다음에요");
    const real = mock.declineProposal.bind(mock);
    vi.spyOn(mock, "declineProposal").mockImplementationOnce(async (k, n, r) => ({ ...(await real(k, n, r)), replyFailed: true }));
    await review().decline(CLUB, KIM);
    expect(useTabs.getState().tabs).toEqual([]);
    expect(useUi.getState().flash).toBe("제안을 거절했습니다. 답변은 남기지 못했습니다");
  });

  it("앞서 시작한 무리 읽기는 선택을 바꾼 뒤 끝나면 버린다", async () => {
    await review().open(CLUB, KIM);
    const group = entry().view!.groups.find((g) => g.title === "인사")!.id;
    let release: () => void = () => undefined;
    const real = mock.reviewChanges.bind(mock);
    vi.spyOn(mock, "reviewChanges").mockImplementationOnce(async () => {
      await new Promise<void>((r) => (release = r));
      return [];
    }).mockImplementation(real);
    const late = review().expand(CLUB, KIM, group);
    await review().choose(CLUB, KIM, entry().view!.conflicts[0], "other");
    release();
    await late;
    expect(entry().groups[group]?.length).toBeGreaterThan(0);
  });

  it("읽는 사이 접은 무리는 늦게 온 답으로 다시 펼치지 않는다", async () => {
    await review().open(CLUB, KIM);
    const group = entry().view!.groups.find((g) => g.title === "인사")!.id;
    let release: () => void = () => undefined;
    const real = mock.reviewChanges.bind(mock);
    vi.spyOn(mock, "reviewChanges").mockImplementationOnce(async (...a) => {
      await new Promise<void>((r) => (release = r));
      return real(...a);
    });
    const late = review().expand(CLUB, KIM, group);
    review().collapse(CLUB, KIM, group);
    release();
    await late;
    expect(entry().groups[group]).toBeUndefined();
  });

  it("서랍이 바뀌면 비우고, 그 뒤에 끝난 읽기는 버린다", async () => {
    let release: () => void = () => undefined;
    const real = mock.reviewOpen.bind(mock);
    vi.spyOn(mock, "reviewOpen").mockImplementationOnce(async (...a) => {
      await new Promise<void>((r) => (release = r));
      return real(...a);
    });
    const p = review().open(CLUB, KIM);
    drawerChanged();
    expect(useReview.getState().byId).toEqual({});
    release();
    await p;
    expect(useReview.getState().byId).toEqual({});
  });

  it("탭을 닫으면 그 검토를 버린다", async () => {
    await review().open(CLUB, KIM);
    useTabs.getState().close(useTabs.getState().tabs[0].id);
    expect(useReview.getState().byId[KEY]).toBeUndefined();
  });
});
