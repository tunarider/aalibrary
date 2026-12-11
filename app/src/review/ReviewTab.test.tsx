import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMock, setApiForTests, type ChangeView, type MockApi, type ReviewView } from "../api";
import { useInbox } from "../state/inbox";
import { useLibrary } from "../state/library";
import { reviewKey, reviewTab, useReview } from "../state/review";
import { useSession } from "../state/session";
import { useTabs } from "../state/tabs";
import { useUi } from "../state/ui";
import { noChanges, signedIn } from "../test/worlds";
import { ReviewTab } from "./ReviewTab";

const CLUB = "club/공용-1관";
const KIM = 11;
const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const tabs0 = useTabs.getState();
const session0 = useSession.getState();
let mock: MockApi;

beforeEach(async () => {
  mock = createMock();
  setApiForTests(mock);
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  useTabs.setState(tabs0, true);
  useSession.setState(session0, true);
  useInbox.setState({ byRepo: {} });
  useReview.setState({ byId: {} });
  await signedIn(mock);
  await useLibrary.getState().load();
  useTabs.getState().pin(reviewTab(CLUB, KIM));
});
afterEach(() => vi.restoreAllMocks());

const mount = async () => {
  render(<ReviewTab repoKey={CLUB} number={KIM} />);
  return screen.findByRole("list", { name: "변경 목록" });
};
const changeRows = () => document.querySelectorAll("[data-change]");
/** 무리 줄의 단추 */
const groupButton = (title: string) => screen.getByRole("button", { name: new RegExp(`^${title} · 변경 \\d+건$`) });

describe("검토 탭", () => {
  it("머리에 보낸 사람, 날짜, 변경 건수를 보여 준다", async () => {
    await mount();
    const view = useReview.getState().byId[reviewKey(CLUB, KIM)]!.view!;
    const date = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium" }).format(new Date(1_764_800_000 * 1000));
    expect(screen.getByText(`kim님이 ${date}에 보낸 제안`)).toBeInTheDocument();
    expect(screen.getByText(`변경 ${view.total}건`)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "인사 표정 더하기" })).toBeInTheDocument();
  });

  it("변경 수천 건이어도 처음에는 무리의 줄만 그린다", async () => {
    const groups = Array.from({ length: 300 }, (_, i) => ({ id: `b${i}`, title: `묶음${String(i).padStart(3, "0")}`, path: [`폴더${Math.floor(i / 10)}`], count: 10 }));
    const big: ReviewView = { number: KIM, head: "a".repeat(40), base: "b".repeat(40), summary: noChanges(), total: 3000, groups, conflicts: [] };
    vi.spyOn(mock, "reviewOpen").mockResolvedValue(big);
    const changes = vi.spyOn(mock, "reviewChanges");
    const list = await mount();
    expect(screen.getByText("변경 3000건")).toBeInTheDocument();
    expect(changeRows()).toHaveLength(0);
    expect(changes).not.toHaveBeenCalled();
    // 무리 줄도 보이는 것만 그린다
    const drawn = within(list).getAllByRole("button");
    expect(drawn.length).toBeGreaterThan(0);
    expect(drawn.length).toBeLessThan(100);
    expect(groupButton("묶음000")).toHaveAttribute("aria-expanded", "false");
    expect(groupButton("묶음000")).toHaveTextContent("10건");
    expect(within(list).getByText("폴더0")).toBeInTheDocument();

    // 한 무리가 5000건이어도 보이는 줄만 그린다
    const many: ChangeView[] = Array.from({ length: 5000 }, (_, i) => ({ kind: "item_added", bundleId: "b0", id: `i${i}`, label: `항목${i}`, section: false }));
    changes.mockResolvedValueOnce(many);
    await userEvent.click(groupButton("묶음000"));
    await vi.waitFor(() => expect(changeRows().length).toBeGreaterThan(0));
    expect(changes).toHaveBeenCalledTimes(1);
    expect(changes).toHaveBeenCalledWith(CLUB, KIM, [], "b0");
    expect(changeRows().length).toBeLessThan(200);
    expect(groupButton("묶음000")).toHaveAttribute("aria-expanded", "true");
  });

  it("변경을 고르면 전과 후를 나란히 보여 준다", async () => {
    await mount();
    await userEvent.click(screen.getByRole("button", { name: "제안의 것" }));
    await vi.waitFor(() => expect(screen.getByRole("button", { name: "제안의 것" })).toHaveAttribute("aria-pressed", "true"));
    await userEvent.click(groupButton("인사"));
    await userEvent.click(await screen.findByRole("button", { name: "수정 · 안녕" }));
    const before = await screen.findByRole("region", { name: "지금 (기본 브랜치)" });
    const after = screen.getByRole("region", { name: "수락하면" });
    await vi.waitFor(() => expect(before).toHaveTextContent("안녕하세요(고침)"));
    expect(after).toHaveTextContent("안녕하세요!!");
    expect(screen.getByRole("button", { name: "수정 · 안녕" })).toHaveAttribute("aria-current", "true");
  });

  it("더해진 항목은 전이 없음이다", async () => {
    await mount();
    await userEvent.click(groupButton("인사"));
    await userEvent.click(await screen.findByRole("button", { name: "추가 · 웃음" }));
    const before = await screen.findByRole("region", { name: "지금 (기본 브랜치)" });
    await vi.waitFor(() => expect(screen.getByRole("region", { name: "수락하면" })).toHaveTextContent("하하"));
    expect(before).toHaveTextContent("없음");
  });

  it("겹친 것을 따로 모아 보여 주고 기본값이 골라져 있다", async () => {
    await mount();
    const overlaps = screen.getByRole("region", { name: "겹친 것 (1)" });
    const choices = within(overlaps).getByRole("group", { name: "안녕 · 본문" });
    expect(within(choices).getByRole("button", { name: "둘 다 남기기" })).toHaveAttribute("aria-pressed", "true");
    expect(within(choices).getByRole("button", { name: "기본 브랜치의 것" })).toHaveAttribute("aria-pressed", "false");
    expect(within(choices).getByRole("button", { name: "제안의 것" })).toHaveAttribute("aria-pressed", "false");
    // 무리 목록과 따로 있다
    expect(within(screen.getByRole("list", { name: "변경 목록" })).queryByText("안녕 · 본문")).toBeNull();
  });

  it("고른 해결의 결과가 오기 전에는 겹친 것의 단추를 누를 수 없다", async () => {
    await mount();
    const review = mock.review.bind(mock);
    let release = () => {};
    vi.spyOn(mock, "review").mockImplementationOnce((...args) =>
      new Promise((resolve) => { release = () => resolve(review(...args)); }));
    const choices = within(screen.getByRole("region", { name: "겹친 것 (1)" })).getByRole("group", { name: "안녕 · 본문" });
    await userEvent.click(within(choices).getByRole("button", { name: "제안의 것" }));
    for (const b of within(choices).getAllByRole("button")) expect(b).toBeDisabled();
    release();
    await vi.waitFor(() => expect(within(choices).getByRole("button", { name: "기본 브랜치의 것" })).toBeEnabled());
    expect(within(choices).getByRole("button", { name: "제안의 것" })).toHaveAttribute("aria-pressed", "true");
  });

  it("겹친 것이 없으면 그 칸을 두지 않는다", async () => {
    useTabs.getState().pin(reviewTab(CLUB, 12));
    render(<ReviewTab repoKey={CLUB} number={12} />);
    await screen.findByRole("list", { name: "변경 목록" });
    expect(screen.queryByRole("region", { name: /^겹친 것/ })).toBeNull();
  });

  it("앱이 읽을 수 없는 제안이면 안내와 GitHub 링크를 보인다", async () => {
    mock.failNext("reviewOpen", { code: "not_aa_repo" });
    render(<ReviewTab repoKey={CLUB} number={KIM} />);
    expect(await screen.findByText("앱에서 검토할 수 없는 제안")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "GitHub에서 보기" }));
    expect(mock.opened).toEqual(["https://github.com/club/공용-1관/pull/11"]);
  });

  it("탭이 닫혀 검토가 버려진 뒤에는 다시 열지 않는다", async () => {
    const opened = vi.spyOn(mock, "reviewOpen");
    useTabs.getState().close(useTabs.getState().tabs[0].id);
    render(<ReviewTab repoKey={CLUB} number={KIM} />);
    await new Promise((r) => setTimeout(r, 0));
    expect(opened).not.toHaveBeenCalled();
    expect(useReview.getState().byId[reviewKey(CLUB, KIM)]).toBeUndefined();
  });

  it("다른 사람이 처리한 제안이면 닫힌 것으로 보인다", async () => {
    await mock.declineProposal(CLUB, KIM, "");
    render(<ReviewTab repoKey={CLUB} number={KIM} />);
    expect(await screen.findByText("이미 처리된 제안입니다.")).toBeInTheDocument();
  });

  it("다른 탭으로 갔다 돌아와도 펼친 무리와 고른 해결이 남는다", async () => {
    const view = await mount();
    await userEvent.click(within(screen.getByRole("region", { name: "겹친 것 (1)" })).getByRole("button", { name: "제안의 것" }));
    await userEvent.click(groupButton("인사"));
    await within(view).findByRole("button", { name: "수정 · 안녕" });
    const opened = vi.spyOn(mock, "reviewOpen");
    // 활성 탭만 그리므로 다른 탭으로 가면 검토 탭은 내려간다
    cleanup();
    render(<ReviewTab repoKey={CLUB} number={KIM} />);
    expect(await screen.findByRole("button", { name: "수정 · 안녕" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "제안의 것" })).toHaveAttribute("aria-pressed", "true");
    expect(opened).not.toHaveBeenCalled();
  });
});

describe("전과 후의 배치", () => {
  /** review.module.css에서 그 클래스의 규칙 본문 */
  const rule = (name: string): string => {
    const css = readFileSync(join(__dirname, "review.module.css"), "utf8");
    const m = new RegExp(`\\.${name}\\s*\\{([^}]*)\\}`).exec(css);
    if (!m) throw new Error(`.${name} 규칙이 없다`);
    return m[1];
  };

  it("둘이 나란히 들어가지 않으면 제안의 것이 아래로 내려간다(옆으로 밀려 보이지 않게 되지 않는다)", () => {
    const sides = rule("sides");
    expect(sides).toMatch(/flex-wrap:\s*wrap/);
    expect(sides).not.toMatch(/max-content/);
    // 판은 줄어들지 않고 제 너비를 지킨다(AA가 접히지 않는다)
    expect(rule("side")).toMatch(/flex:\s*none/);
  });
});
