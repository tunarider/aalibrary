import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { createMock, setApiForTests, type MockApi } from "../api";
import { DialogHost } from "../actions/DialogHost";
import { StatusBar } from "../shell/StatusBar";
import { useLibrary } from "../state/library";
import { useSent } from "../state/sent";
import { useSession } from "../state/session";
import { unreadIds, useTalk } from "../state/talk";
import { useUi } from "../state/ui";
import { signedIn } from "../test/worlds";
import { Talk } from "./Talk";

const CLUB = "club/공용-1관";
const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const sent0 = useSent.getState();
const session0 = useSession.getState();
let mock: MockApi;

beforeEach(async () => {
  mock = createMock();
  setApiForTests(mock);
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  useSent.setState(sent0, true);
  useSession.setState(session0, true);
  useTalk.setState({ latest: {}, seen: {} });
  localStorage.clear();
  await signedIn(mock);
  await useLibrary.getState().load();
  await useSent.getState().load();
});

describe("제안의 대화", () => {
  it("오간 말이 없으면 그렇게 적고, 댓글을 남기면 내 글로 보이고 입력 칸이 비워진다", async () => {
    render(<Talk repoKey={CLUB} number={12} />);
    expect(await screen.findByText("아직 오간 말이 없습니다")).toBeInTheDocument();
    const send = screen.getByRole("button", { name: "댓글 남기기" });
    expect(send).toBeDisabled();
    await userEvent.type(screen.getByLabelText("댓글"), "  제목을 고쳤습니다  ");
    await userEvent.click(send);
    const said = await screen.findByRole("list", { name: "대화" });
    expect(within(said).getByText("제목을 고쳤습니다")).toBeInTheDocument();
    expect(within(said).getByText(/^나/)).toBeInTheDocument();
    expect(screen.getByLabelText("댓글")).toHaveValue("");
    expect(await mock.proposalComments(CLUB, 12)).toMatchObject([{ author: "tuna", body: "제목을 고쳤습니다", mine: true }]);
  });

  it("남기지 못하면 까닭을 알리고 쓴 글을 남겨 둔다", async () => {
    render(<Talk repoKey={CLUB} number={12} />);
    await screen.findByText("아직 오간 말이 없습니다");
    mock.failNext("addProposalComment", { code: "network" });
    await userEvent.type(screen.getByLabelText("댓글"), "안녕하세요");
    await userEvent.click(screen.getByRole("button", { name: "댓글 남기기" }));
    expect(await screen.findByRole("alert")).not.toBeEmptyDOMElement();
    expect(screen.getByLabelText("댓글")).toHaveValue("안녕하세요");
    expect(await mock.proposalComments(CLUB, 12)).toEqual([]);
  });

  it("내가 보내지도 받지도 않은 제안은 읽지도 쓰지도 못한다", async () => {
    await expect(mock.proposalComments(CLUB, 999)).rejects.toMatchObject({ code: "proposal_closed" });
    await expect(mock.addProposalComment(CLUB, 999, "안녕하세요")).rejects.toMatchObject({ code: "proposal_closed" });
    await expect(mock.addProposalComment(CLUB, 12, "   ")).rejects.toMatchObject({ code: "internal" });
  });

  it("새로 읽기를 누르면 그사이 달린 말이 보인다", async () => {
    render(<Talk repoKey={CLUB} number={12} />);
    await screen.findByText("아직 오간 말이 없습니다");
    await mock.addProposalComment(CLUB, 12, "밖에서 쓴 글");
    expect(screen.queryByText("밖에서 쓴 글")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "새로 읽기" }));
    expect(await screen.findByText("밖에서 쓴 글")).toBeInTheDocument();
  });
});

describe("새 댓글 표시", () => {
  it("남이 댓글을 달면 상태 막대에 표시가 뜨고, 대화를 열면 꺼진다. 다시 알아봐도 꺼진 채다", async () => {
    render(<><DialogHost /><StatusBar left="" /></>);
    await useTalk.getState().load();
    expect(screen.queryByRole("button", { name: /새 댓글/ })).toBeNull();
    mock.remoteComment(CLUB, 12, "club", "제목을 고쳐 주세요");
    await act(() => useTalk.getState().load());
    // 상태 막대의 표시를 누르면 왼쪽의 제안 목록이 열린다
    await userEvent.click(screen.getByRole("button", { name: "새 댓글 1건" }));
    expect(useUi.getState().navMode).toBe("proposals");
    const view = render(<Talk repoKey={CLUB} number={12} />);
    expect(await view.findByText("제목을 고쳐 주세요")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /새 댓글/ })).toBeNull();
    await act(() => useTalk.getState().load());
    expect(unreadIds(useTalk.getState())).toEqual([]);
  });

  it("내가 쓴 댓글은 새 댓글로 세지 않고, 읽은 곳은 껐다 켜도 남는다", async () => {
    await mock.addProposalComment(CLUB, 12, "제가 쓴 글");
    await useTalk.getState().load();
    expect(unreadIds(useTalk.getState())).toEqual([]);
    mock.remoteComment(CLUB, 12, "club", "답입니다");
    await useTalk.getState().load();
    expect(unreadIds(useTalk.getState())).toEqual([`${CLUB}#12`]);
    useTalk.getState().markSeen(CLUB, 12, 0);
    // 다시 켠 것처럼 상태를 비우고 다시 알아본다
    useTalk.setState({ latest: {}, seen: {} });
    await useTalk.getState().load();
    expect(unreadIds(useTalk.getState())).toEqual([]);
  });
});
