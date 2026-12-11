import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMock, setApiForTests, type Incoming, type MockApi } from "../api";
import { DialogHost } from "../actions/DialogHost";
import { runAction } from "../actions/registry";
import { ReviewSide } from "../review/ReviewSide";
import { ReviewTab } from "../review/ReviewTab";
import { StatusBar } from "../shell/StatusBar";
import { ToolStrip } from "../shell/ToolStrip";
import { useBranches } from "../state/branches";
import { useEdits } from "../state/edits";
import { useInbox } from "../state/inbox";
import { useLibrary } from "../state/library";
import { useReview } from "../state/review";
import { useSent } from "../state/sent";
import { useSession } from "../state/session";
import { useTabs } from "../state/tabs";
import { useTalk } from "../state/talk";
import { useUi } from "../state/ui";
import { signedIn } from "../test/worlds";
import { ProposalsPanel } from "./ProposalsPanel";

const CLUB = "club/공용-1관";
const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const tabs0 = useTabs.getState();
const edits0 = useEdits.getState();
const sent0 = useSent.getState();
const session0 = useSession.getState();
const branches0 = useBranches.getState();
let mock: MockApi;

beforeEach(async () => {
  mock = createMock();
  setApiForTests(mock);
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  useTabs.setState(tabs0, true);
  useEdits.setState(edits0, true);
  useSent.setState(sent0, true);
  useSession.setState(session0, true);
  useBranches.setState(branches0, true);
  useInbox.setState({ byRepo: {} });
  useReview.setState({ byId: {} });
  useTalk.setState({ latest: {}, seen: {} });
  localStorage.clear();
  await signedIn(mock);
  await useLibrary.getState().load();
  await useSent.getState().load();
});
afterEach(() => vi.restoreAllMocks());

const section = (name: RegExp) => screen.getByRole("region", { name });
const mount = async () => {
  render(<><ProposalsPanel /><DialogHost /></>);
  await screen.findByRole("button", { name: /#11 인사 표정 더하기/ });
};

/** 쓸 권한이 없어 받은 제안을 볼 수 없는 저장소에 보낸 제안 12를 연다(보낸 쪽 화면) */
const openSentOnly = async () => {
  mock.setAccess(CLUB, "read");
  await act(() => useLibrary.getState().load());
  render(<><ProposalsPanel /><ReviewTabHost /><DialogHost /><StatusBar left="" /></>);
  await userEvent.click(await screen.findByRole("button", { name: /#12 오타 정리/ }));
  return screen.findByRole("region", { name: "제안" });
};
function ReviewTabHost() {
  const active = useTabs((s) => s.tabs.find((x) => x.id === s.activeId)?.target ?? null);
  if (active?.kind !== "review") return null;
  return <><ReviewTab repoKey={active.repoKey} number={Number(active.id)} /><ReviewSide repoKey={active.repoKey} number={Number(active.id)} /></>;
}

describe("제안 목록", () => {
  it("받은 제안과 보낸 제안을 한곳에 보인다: 번호, 제목, 저장소, 보낸 사람이나 상태", async () => {
    await mount();
    const received = section(/^받은 제안 \(2\)$/);
    expect(within(received).getByRole("button", { name: /#11 인사 표정 더하기/ })).toHaveTextContent("공용 1관 · kim");
    expect(within(received).getByRole("button", { name: /#12 오타 정리/ })).toHaveTextContent("공용 1관 · 내가 보낸 제안");
    const sent = section(/^보낸 제안 \(1\)$/);
    expect(within(sent).getByRole("button", { name: /#12 오타 정리/ })).toHaveTextContent("공용 1관 · 기다리는 중");
    expect(screen.queryByRole("region", { name: /끝난 제안/ })).toBeNull();
  });

  it("줄을 누르면 그 제안의 탭이 고정 탭으로 열리고 그 줄이 지금 것으로 표시된다", async () => {
    await mount();
    const row = within(section(/^받은 제안/)).getByRole("button", { name: /#11 인사 표정 더하기/ });
    await userEvent.click(row);
    expect(useTabs.getState().tabs).toEqual([
      expect.objectContaining({ target: { kind: "review", repoKey: CLUB, id: "11" }, pinned: true, title: "인사 표정 더하기" }),
    ]);
    expect(row).toHaveAttribute("aria-current", "true");
  });

  it("앱에서 검토할 수 없는 제안은 GitHub로만 열린다", async () => {
    const list = await mock.inbox(CLUB);
    const odd: Incoming = { ...list[0], number: 30, title: "이상한 제안", unreadable: true, url: "https://github.com/club/공용-1관/pull/30" };
    vi.spyOn(mock, "inbox").mockResolvedValue([...list, odd]);
    await mount();
    const row = screen.getByRole("button", { name: /#30 이상한 제안/ });
    expect(row).toHaveTextContent("앱에서 검토할 수 없는 제안");
    await userEvent.click(row);
    expect(mock.opened).toEqual(["https://github.com/club/공용-1관/pull/30"]);
    expect(useTabs.getState().tabs).toEqual([]);
  });

  it("끝난 제안은 접혀 있고 펼치면 상태와 함께 보인다", async () => {
    mock.settleSent(CLUB, "오타-정리", "declined", "표기를 맞춰 주세요");
    await useSent.getState().check();
    await mount();
    expect(within(section(/^보낸 제안 \(0\)$/)).getByText("없습니다")).toBeInTheDocument();
    const fold = screen.getByRole("button", { name: /끝난 제안 \(1\)/ });
    expect(fold).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(fold);
    expect(within(section(/^끝난 제안/)).getByRole("button", { name: /#12 오타 정리/ })).toHaveTextContent("받아들여지지 않음");
  });

  it("새 댓글이 달린 제안의 줄에 표시한다", async () => {
    mock.remoteComment(CLUB, 11, "kim", "봐 주세요");
    await useTalk.getState().load();
    await mount();
    expect(within(section(/^받은 제안/)).getByRole("button", { name: /#11/ })).toHaveTextContent("새 댓글");
    expect(within(section(/^받은 제안/)).getByRole("button", { name: /#12/ })).not.toHaveTextContent("새 댓글");
  });

  it("받거나 보낸 제안이 없으면 안내를 보인다", async () => {
    vi.spyOn(mock, "inbox").mockResolvedValue([]);
    useLibrary.setState({ repos: useLibrary.getState().repos.map((r) => ({ ...r, inbox: 0 })) });
    useSent.setState({ list: [], load: async () => undefined });
    render(<ProposalsPanel />);
    expect(screen.getByText(/받거나 보낸 제안이 없습니다/)).toBeInTheDocument();
  });
});

describe("제안 목록으로 가는 길", () => {
  it("왼쪽 띠의 제안 단추가 살펴볼 수를 보이고 목록을 연다", async () => {
    render(<ToolStrip />);
    const btn = screen.getByRole("button", { name: "제안 (살펴볼 것 2건)" });
    await userEvent.click(btn);
    expect(useUi.getState().navMode).toBe("proposals");
    expect(btn).toHaveAttribute("aria-pressed", "true");
  });

  it("상태 막대의 보낸 제안 건수와 메뉴의 보낸 제안, 받은 제안이 목록을 연다", async () => {
    render(<StatusBar left="" />);
    await userEvent.click(screen.getByRole("button", { name: "보낸 제안 1건" }));
    expect(useUi.getState().navMode).toBe("proposals");
    act(() => useUi.getState().setNavMode("tree"));
    await act(async () => { await runAction("proposal.sent"); });
    expect(useUi.getState().navMode).toBe("proposals");
    act(() => useUi.getState().setNavMode("tree"));
    useUi.setState({ selection: { repoKey: CLUB, kind: "repo", id: CLUB } });
    await act(async () => { await runAction("proposal.inbox"); });
    expect(useUi.getState().navMode).toBe("proposals");
    expect(useUi.getState().dialog).toBeNull();
  });

  it("저장소를 이 컴퓨터에서 빼면 상태 막대의 건수가 줄어든다", async () => {
    render(<><DialogHost /><StatusBar left="" /></>);
    expect(screen.getByRole("button", { name: "보낸 제안 1건" })).toBeInTheDocument();
    act(() => useUi.getState().openDialog({ kind: "confirmRemove", repoKey: CLUB }));
    await userEvent.click(await screen.findByRole("button", { name: "빼기" }));
    await vi.waitFor(() => expect(screen.queryByRole("button", { name: /^보낸 제안 \d+건$/ })).toBeNull());
  });
});

describe("내가 보낸 제안을 열면", () => {
  it("받은 쪽과 같은 비교가 보이고, 오른쪽에는 상태와 다음 할 일, 대화가 있다. 수락과 거절은 없다", async () => {
    const side = await openSentOnly();
    expect(await screen.findByRole("heading", { name: "오타 정리" })).toBeInTheDocument();
    expect(screen.getByText(/내가 공용 1관에 .*보낸 제안 · 기다리는 중/)).toBeInTheDocument();
    expect(screen.getByText(/^변경 \d+건$/)).toBeInTheDocument();
    expect(side).toHaveTextContent("기다리는 중");
    expect(side).toHaveTextContent("다음 할 일: 게시해서 내용 고치기, 또는 제안 거두기");
    expect(within(side).getByRole("textbox", { name: "댓글" })).toBeInTheDocument();
    expect(within(side).queryByRole("button", { name: "수락" })).toBeNull();
    expect(within(side).queryByRole("button", { name: "거절" })).toBeNull();
    await userEvent.click(within(side).getByRole("button", { name: "GitHub에서 보기" }));
    expect(mock.opened).toEqual(["https://github.com/club/공용-1관/pull/12"]);
  });

  it("이 브랜치로 가기를 누르면 그 저장소의 그 브랜치로 간다", async () => {
    const side = await openSentOnly();
    await userEvent.click(within(side).getByRole("button", { name: "이 브랜치로 가기" }));
    await vi.waitFor(() => expect(useLibrary.getState().repos.find((r) => r.key === CLUB)?.branch).toBe("오타-정리"));
    expect(useUi.getState().selection).toEqual({ repoKey: CLUB, kind: "repo", id: CLUB });
  });

  it("브랜치가 지워졌으면 가지 않고 그렇게 적는다", async () => {
    const side = await openSentOnly();
    vi.spyOn(mock, "branches").mockResolvedValue([]);
    const switching = vi.spyOn(mock, "switchBranch");
    await userEvent.click(within(side).getByRole("button", { name: "이 브랜치로 가기" }));
    expect(await within(side).findByRole("alert")).toHaveTextContent("'오타-정리' 브랜치가 없습니다. 지워졌을 수 있습니다");
    expect(switching).not.toHaveBeenCalled();
  });

  it("제안을 거두면 상태가 거둠으로 바뀌고 거두기 단추와 상태 막대의 건수가 사라진다. 대화는 남는다", async () => {
    const side = await openSentOnly();
    await userEvent.click(within(side).getByRole("button", { name: "제안 거두기…" }));
    const confirm = screen.getByRole("dialog", { name: "제안 거두기" });
    await userEvent.click(within(confirm).getByRole("button", { name: "제안 거두기" }));
    await vi.waitFor(() => expect(side).toHaveTextContent("거둠"));
    expect(side).toHaveTextContent("다음 할 일: 고쳐서 다시 제안 보내기");
    expect(within(side).queryByRole("button", { name: "제안 거두기…" })).toBeNull();
    expect(within(side).getByRole("textbox", { name: "댓글" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^보낸 제안 \d+건$/ })).toBeNull();
    expect(within(section(/^끝난 제안/)).getByRole("button")).toBeInTheDocument();
  });

  it("받아들여지지 않은 제안은 답변을 보이고, 끝난 뒤에도 비교와 대화를 볼 수 있다", async () => {
    mock.settleSent(CLUB, "오타-정리", "declined", "표기를 맞춰 주세요");
    await useSent.getState().check();
    mock.setAccess(CLUB, "read");
    await act(() => useLibrary.getState().load());
    render(<><ProposalsPanel /><ReviewTabHost /></>);
    await userEvent.click(await screen.findByRole("button", { name: /끝난 제안/ }));
    await userEvent.click(screen.getByRole("button", { name: /#12 오타 정리/ }));
    const side = await screen.findByRole("region", { name: "제안" });
    expect(side).toHaveTextContent("받아들여지지 않음");
    expect(side).toHaveTextContent("답변: 표기를 맞춰 주세요");
    expect(await screen.findByText(/^변경 \d+건$/)).toBeInTheDocument();
  });
});
