import { describe, expect, it } from "vitest";
import { createMock, defaultSeed, type MockApi } from "./mock";
import type { Choice, ChoiceKey, ReviewConflict } from "./types";

/** 지금 그 저장소가 보고 있는 브랜치(게시와 보내기에 보여 준 브랜치로 넘긴다) */
const on = async (m: { repos(): Promise<{ key: string; branch: string }[]> }, key: string): Promise<string> =>
  (await m.repos()).find((r) => r.key === key)?.branch ?? "";

const SPECIAL = "tuna/특수효과";
const CLUB = "club/공용-1관";
const SAMPLE = "someone/샘플";
const code = async (p: Promise<unknown>): Promise<unknown> => p.then(() => null, (e: unknown) => e);
const info = async (m: MockApi, key: string) => (await m.repos()).find((r) => r.key === key)!;
const keyOf = ({ target, id, field, extra }: ReviewConflict): ChoiceKey => ({ target, id, field, extra });
const choose = (c: ReviewConflict, resolution: Choice["resolution"]): Choice => ({ ...keyOf(c), resolution });

async function signedIn() {
  const m = createMock();
  await m.loginWait();
  return m;
}

/** 공용 1관에 kim이 보낸 제안(#11)을 연다 */
async function opened(m: MockApi) {
  const incoming = (await m.inbox(CLUB)).find((i) => !i.mine)!;
  const view = await m.reviewOpen(CLUB, incoming.number);
  return { incoming, view };
}

describe("보낸 제안", () => {
  it("보낸 시각이 같으면 나중에 보낸 것이 먼저다", async () => {
    const m = createMock(undefined, { now: () => 5_000_000_000 });
    await m.loginWait();
    await m.switchBranch(SPECIAL, "주제");
    const first = await m.sendProposal(SPECIAL, await on(m, SPECIAL), "먼저", false);
    await m.createBranch(SAMPLE, "갈래", false);
    await m.edit(SAMPLE, { op: "set_repo_title", title: "x" });
    const second = await m.sendProposal(SAMPLE, await on(m, SAMPLE), "나중", true);
    expect(first.sentAt).toBe(second.sentAt);
    const order = (await m.sentProposals()).map((p) => p.title);
    expect(order.indexOf("나중")).toBeLessThan(order.indexOf("먼저"));
  });

  it("보여 준 브랜치가 지금 브랜치가 아니면 게시도 보내기도 하지 않는다(branch_changed)", async () => {
    const m = await signedIn();
    await m.switchBranch(SPECIAL, "주제");
    await m.edit(SPECIAL, { op: "set_repo_title", title: "주제에서 고침" });
    expect(await code(m.publish(SPECIAL, "main", "게시", false))).toEqual({ code: "branch_changed" });
    expect(await code(m.sendProposal(SPECIAL, "다른", "보냄", false))).toEqual({ code: "branch_changed" });
    expect((await m.publishPreview(SPECIAL)).publishes).toBe(true);
    expect((await m.sentProposals()).filter((p) => p.key === SPECIAL)).toEqual([]);
  });

  it("제안을 보내면 브랜치에 기다리는 중으로 보인다", async () => {
    const m = await signedIn();
    expect(await code(m.sendProposal(SPECIAL, await on(m, SPECIAL), "기본 브랜치", false))).toEqual({ code: "read_only", key: SPECIAL });
    await m.switchBranch(SPECIAL, "주제");
    const preview = await m.proposalPreview(SPECIAL);
    expect(preview).toMatchObject({ place: "origin", publish: null, behind: 0, open: null });
    expect(preview.diff.bundlesAdded).toBe(1);
    const sent = await m.sendProposal(SPECIAL, await on(m, SPECIAL), "  주제를 보냅니다\n자세한 설명", false);
    expect(sent).toMatchObject({
      key: SPECIAL, branch: "주제", title: "주제를 보냅니다", targetOwner: "tuna", targetName: "특수효과", state: "open", reply: null,
    });
    expect(sent.url).toBe(`https://github.com/tuna/특수효과/pull/${sent.number}`);
    const branch = (await m.branches(SPECIAL)).find((b) => b.name === "주제")!;
    expect(branch.proposal).toEqual({ number: sent.number, state: "open", url: sent.url, reply: null });
    expect((await m.proposalPreview(SPECIAL)).open).toEqual(branch.proposal);
    expect((await m.sentProposals()).find((p) => p.key === SPECIAL)).toEqual(sent);
    // 주인이 나인 저장소라 내 제안이 받은 제안에도 보인다
    expect((await m.inbox(SPECIAL)).map((i) => [i.number, i.mine])).toEqual([[sent.number, true]]);
    expect((await info(m, SPECIAL)).inbox).toBe(1);
  });

  it("보낼 변경이 없거나 로그인하지 않았으면 보내지 않는다", async () => {
    const m = await signedIn();
    await m.createBranch(SPECIAL, "빈-갈래", false);
    expect(await code(m.sendProposal(SPECIAL, await on(m, SPECIAL), "빈 제안", false))).toEqual({ code: "nothing_to_send" });
    await m.logout(false);
    await m.createBranch(SAMPLE, "갈래", false);
    await m.edit(SAMPLE, { op: "set_repo_title", title: "x" });
    expect(await code(m.sendProposal(SAMPLE, await on(m, SAMPLE), "제안", true))).toEqual({ code: "login_required" });
  });

  it("거둔 제안은 다시 보낼 수 있다", async () => {
    const m = await signedIn();
    const before = (await m.branches(CLUB)).find((b) => b.name === "오타-정리")!.proposal!;
    expect(before.state).toBe("open");
    const withdrawn = await m.withdrawProposal(CLUB, "오타-정리");
    expect(withdrawn).toMatchObject({ branch: "오타-정리", number: before.number, state: "withdrawn" });
    expect((await m.branches(CLUB)).find((b) => b.name === "오타-정리")!.proposal).toMatchObject({ state: "withdrawn" });
    expect((await m.inbox(CLUB)).some((i) => i.number === before.number)).toBe(false);
    expect(await code(m.withdrawProposal(CLUB, "오타-정리"))).toEqual({ code: "proposal_closed" });
    await m.switchBranch(CLUB, "오타-정리");
    const again = await m.sendProposal(CLUB, await on(m, CLUB), "다시 보냅니다", false);
    expect(again).toMatchObject({ branch: "오타-정리", state: "open", targetOwner: "club", targetName: "공용-1관" });
    expect(again.number).not.toBe(before.number);
    expect((await m.branches(CLUB)).find((b) => b.name === "오타-정리")!.proposal).toMatchObject({ number: again.number, state: "open" });
  });

  it("결과를 확인하면 바뀐 것만 돌려준다", async () => {
    const m = await signedIn();
    expect(await m.checkSent()).toEqual([]);
    m.settleSent(CLUB, "오타-정리", "declined", "이미 고쳤습니다");
    const settled = await m.checkSent(CLUB);
    expect(settled).toMatchObject([{ branch: "오타-정리", state: "declined", reply: "이미 고쳤습니다" }]);
    expect(await m.checkSent()).toEqual([]);
    expect((await m.branches(CLUB)).find((b) => b.name === "오타-정리")!.proposal).toMatchObject({ state: "declined", reply: "이미 고쳤습니다" });
  });

  it("기다리는 제안이 기본 브랜치와 겹치는 것", async () => {
    const m = await signedIn();
    expect(await m.sentOverlap(CLUB, "오타-정리")).toEqual([]);
    expect(await code(m.sentOverlap(CLUB, "없음"))).toEqual({ code: "unknown_branch", key: CLUB, branch: "없음" });
  });
});

describe("받은 제안", () => {
  it("받은 제안은 두 건이고 하나는 내가 보낸 것이다", async () => {
    const m = await signedIn();
    const list = await m.inbox(CLUB);
    expect(list.map((i) => [i.author, i.mine])).toEqual([["kim", false], ["tuna", true]]);
    expect((await info(m, CLUB)).inbox).toBe(2);
    expect(await m.inbox(SAMPLE)).toEqual([]);
    expect(await code(m.reviewOpen(SAMPLE, 1))).toEqual({ code: "no_permission" });
  });

  it("검토는 전과 후를 보여 주고 선택이 후를 바꾼다", async () => {
    const m = await signedIn();
    const { incoming, view } = await opened(m);
    expect(view).toMatchObject({ number: incoming.number, head: incoming.headSha });
    expect(view.conflicts).toHaveLength(1);
    const [conflict] = view.conflicts;
    expect(conflict).toMatchObject({ target: "item", field: "body", extra: null, resolution: "keep_both", options: ["keep_both", "published", "other"] });
    expect(view.total).toBe(view.groups.reduce((n, g) => n + g.count, 0));
    const group = view.groups.find((g) => g.title === "인사")!;
    expect(group.path).toEqual(["모임"]);
    const changes = await m.reviewChanges(CLUB, incoming.number, [], group.id);
    expect(changes).toHaveLength(group.count);
    const id = conflict.id!;
    const kept = await m.reviewItem(CLUB, incoming.number, [], group.id, id);
    expect(kept.before?.entry).toMatchObject({ kind: "aa", body: "안녕하세요(고침)" });
    expect(kept.after?.entry).toMatchObject({ kind: "aa", body: "안녕하세요(고침)" });
    // 둘 다 남기면 제안의 것이 사본으로 하나 더 생긴다
    expect(view.summary.aaAdded).toBe(2);
    const other = [choose(conflict, "other")];
    const changed = await m.review(CLUB, incoming.number, other);
    expect(changed.conflicts[0].resolution).toBe("other");
    expect(changed.summary.aaAdded).toBe(1);
    const took = await m.reviewItem(CLUB, incoming.number, other, group.id, id);
    expect(took.after?.entry).toMatchObject({ kind: "aa", body: "안녕하세요!!" });
    expect(await code(m.reviewItem(CLUB, incoming.number, [], group.id, "zzzzzzzzzz"))).toMatchObject({ code: "unknown_entry" });
  });

  it("수락하면 기본 브랜치에 들어가고 받은 제안에서 빠진다", async () => {
    const m = await signedIn();
    const { incoming, view } = await opened(m);
    const [conflict] = view.conflicts;
    const result = await m.acceptProposal(CLUB, incoming.number, view.head, view.conflicts.map(keyOf), [choose(conflict, "other")], "고맙습니다");
    expect(result).toEqual({ conflicts: 1, replyFailed: false });
    expect((await m.inbox(CLUB)).map((i) => i.number)).not.toContain(incoming.number);
    expect((await info(m, CLUB)).inbox).toBe(1);
    const group = view.groups.find((g) => g.title === "인사")!;
    const entry = (await m.bundle(CLUB, group.id)).entries.find((e) => e.id === conflict.id);
    expect(entry).toMatchObject({ body: "안녕하세요!!" });
    expect(await code(m.reviewOpen(CLUB, incoming.number))).toEqual({ code: "proposal_closed" });
  });

  it("accept_drops_pulls_github_still_reports_open", async () => {
    // kim의 제안(#11)과 같은 커밋을 보낸 #21, 다른 커밋의 #22가 함께 와 있다
    const seed = defaultSeed();
    const club = seed.drawers!.u1.find((r) => r.info.key === CLUB)!;
    const kim = club.inbox!.find((i) => !i.mine)!;
    club.inbox!.push({ ...kim, number: 21, headSha: "a".repeat(40) }, { ...kim, number: 22 });
    kim.headSha = "a".repeat(40);
    const m = createMock(seed);
    await m.loginWait();
    const before = (await m.inbox(CLUB)).map((i) => i.number);
    expect(before).toEqual(expect.arrayContaining([kim.number, 21, 22]));
    const view = await m.reviewOpen(CLUB, kim.number);
    await m.acceptProposal(CLUB, kim.number, view.head, view.conflicts.map(keyOf), [], "");
    // 수락한 것과 같은 커밋의 제안은 이미 기본 브랜치에 들어가 빠지고, 다른 커밋의 것은 남는다
    const after = (await m.inbox(CLUB)).map((i) => i.number);
    expect(after).toEqual(before.filter((n) => n !== kim.number && n !== 21));
    expect((await info(m, CLUB)).inbox).toBe(after.length);
  });

  it("내가 보낸 제안을 수락하면 그 브랜치의 제안이 수락됨이 된다", async () => {
    const m = await signedIn();
    const mine = (await m.inbox(CLUB)).find((i) => i.mine)!;
    const view = await m.reviewOpen(CLUB, mine.number);
    expect(view.conflicts).toEqual([]);
    await m.acceptProposal(CLUB, mine.number, view.head, [], [], "");
    expect((await m.branches(CLUB)).find((b) => b.name === "오타-정리")!.proposal).toMatchObject({ number: mine.number, state: "accepted" });
    expect((await m.sentProposals()).find((p) => p.branch === "오타-정리")).toMatchObject({ state: "accepted" });
  });

  it("내가 보낸 제안을 수락하거나 거절하면 남긴 답변이 보낸 기록에 적힌다", async () => {
    const m = await signedIn();
    const mine = (await m.inbox(CLUB)).find((i) => i.mine)!;
    const view = await m.reviewOpen(CLUB, mine.number);
    await m.acceptProposal(CLUB, mine.number, view.head, [], [], "  고맙습니다 ");
    expect((await m.sentProposals()).find((p) => p.branch === "오타-정리")).toMatchObject({ state: "accepted", reply: "고맙습니다" });
    expect((await m.branches(CLUB)).find((b) => b.name === "오타-정리")!.proposal).toMatchObject({ reply: "고맙습니다" });

    const other = await signedIn();
    const again = (await other.inbox(CLUB)).find((i) => i.mine)!;
    await other.declineProposal(CLUB, again.number, "다음에요");
    expect((await other.sentProposals()).find((p) => p.branch === "오타-정리")).toMatchObject({ state: "declined", reply: "다음에요" });

    // 빈 답변은 남기지 않는다
    const blank = await signedIn();
    const third = (await blank.inbox(CLUB)).find((i) => i.mine)!;
    await blank.declineProposal(CLUB, third.number, "   ");
    expect((await blank.sentProposals()).find((p) => p.branch === "오타-정리")).toMatchObject({ state: "declined", reply: null });
  });

  it("검토한 것과 head가 다르면 proposal_changed", async () => {
    const m = await signedIn();
    const { incoming, view } = await opened(m);
    const seen = view.conflicts.map(keyOf);
    expect(await code(m.acceptProposal(CLUB, incoming.number, "0".repeat(40), seen, [], ""))).toEqual({ code: "proposal_changed" });
    expect((await m.inbox(CLUB)).map((i) => i.number)).toContain(incoming.number);
  });

  it("본 적 없는 겹침이 있으면 review_changed", async () => {
    const m = await signedIn();
    const { incoming, view } = await opened(m);
    expect(await code(m.acceptProposal(CLUB, incoming.number, view.head, [], [], ""))).toEqual({ code: "review_changed" });
    expect((await m.inbox(CLUB)).map((i) => i.number)).toContain(incoming.number);
  });

  it("거절하면 받은 제안에서 빠진다", async () => {
    const m = await signedIn();
    const { incoming } = await opened(m);
    await m.declineProposal(CLUB, incoming.number, "다음에요");
    expect((await m.inbox(CLUB)).map((i) => i.number)).not.toContain(incoming.number);
    expect(await code(m.declineProposal(CLUB, incoming.number, ""))).toEqual({ code: "proposal_closed" });
  });
});
