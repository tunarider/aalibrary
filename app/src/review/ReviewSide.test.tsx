import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMock, setApiForTests, type MockApi } from "../api";
import { Properties } from "../side/Properties";
import { useInbox } from "../state/inbox";
import { useLibrary } from "../state/library";
import { reviewKey, reviewTab, useReview } from "../state/review";
import { useSession } from "../state/session";
import { useTabs } from "../state/tabs";
import { useUi } from "../state/ui";
import { signedIn } from "../test/worlds";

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
  await useReview.getState().open(CLUB, KIM);
});
afterEach(() => vi.restoreAllMocks());

/** 검토 탭이 활성이면 속성 패널 자리에 검토의 오른쪽이 온다 */
const mount = () => render(<Properties />);
const entry = () => useReview.getState().byId[reviewKey(CLUB, KIM)];

describe("검토의 오른쪽", () => {
  it("검토 탭이 활성이면 속성 대신 제안 메시지와 답변, 수락과 거절을 보인다", () => {
    mount();
    expect(screen.getByRole("region", { name: "제안" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "속성" })).toBeNull();
    expect(screen.getByText("인사를 밝게 바꿨습니다")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "답변 (선택)" })).toHaveValue("");
    expect(screen.getByRole("button", { name: "수락" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "거절" })).toBeEnabled();
  });

  it("고른 해결의 결과가 오기 전에는 수락 단추를 끈다", async () => {
    mount();
    const conflict = entry()!.view!.conflicts[0];
    let release: () => void = () => undefined;
    const real = mock.review.bind(mock);
    vi.spyOn(mock, "review").mockImplementationOnce(async (...a) => {
      await new Promise<void>((r) => (release = r));
      return real(...a);
    });
    let choosing!: Promise<void>;
    act(() => { choosing = useReview.getState().choose(CLUB, KIM, conflict, "other"); });
    expect(screen.getByRole("button", { name: "수락" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "거절" })).toBeEnabled();
    await act(async () => { release(); await choosing; });
    expect(screen.getByRole("button", { name: "수락" })).toBeEnabled();
  });

  it("둘 다 남기는 항목의 수를 수락 단추 아래에 적는다", async () => {
    mount();
    const note = screen.getByText("둘 다 남기는 항목 1건");
    const accept = screen.getByRole("button", { name: "수락" });
    expect(accept.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // 다른 해결을 고르면 사라진다
    const conflict = entry()!.view!.conflicts[0];
    await act(() => useReview.getState().choose(CLUB, KIM, conflict, "other"));
    expect(screen.queryByText(/둘 다 남기는 항목/)).toBeNull();
  });

  it("push_declined면 막혀 있다는 안내와 GitHub 링크를 보여 준다", async () => {
    mount();
    mock.failNext("acceptProposal", { code: "push_declined", reason: "보호된 브랜치입니다" });
    await userEvent.click(screen.getByRole("button", { name: "수락" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("이 저장소는 직접 올리기가 막혀 있어 앱에서 수락할 수 없습니다.");
    expect(alert).toHaveTextContent("원격 저장소가 준 이유: 보호된 브랜치입니다");
    await userEvent.click(screen.getByRole("button", { name: "GitHub에서 보기" }));
    expect(mock.opened).toEqual(["https://github.com/club/공용-1관/pull/11"]);
    expect(useTabs.getState().tabs).toHaveLength(1);
  });

  it("답변을 적어 거절하면 declineProposal에 넘긴다", async () => {
    mount();
    const decline = vi.spyOn(mock, "declineProposal");
    await userEvent.type(screen.getByRole("textbox", { name: "답변 (선택)" }), "다음에 다시 보내 주세요");
    await userEvent.click(screen.getByRole("button", { name: "거절" }));
    expect(decline).toHaveBeenCalledWith(CLUB, KIM, "다음에 다시 보내 주세요");
    await vi.waitFor(() => expect(useUi.getState().flash).toBe("제안을 거절했습니다"));
    expect(useTabs.getState().tabs).toEqual([]);
  });

  it("수락하면 답변을 넘기고 탭을 닫는다", async () => {
    mount();
    const accept = vi.spyOn(mock, "acceptProposal");
    await userEvent.type(screen.getByRole("textbox", { name: "답변 (선택)" }), "고맙습니다");
    await userEvent.click(screen.getByRole("button", { name: "수락" }));
    await vi.waitFor(() => expect(useUi.getState().flash).toBe("제안을 수락했습니다"));
    expect(accept.mock.calls[0][5]).toBe("고맙습니다");
    expect(useTabs.getState().tabs).toEqual([]);
  });

  it("다시 확인해 달라는 안내를 보인다", async () => {
    mount();
    mock.failNext("acceptProposal", { code: "proposal_changed" });
    await userEvent.click(screen.getByRole("button", { name: "수락" }));
    expect(await screen.findByText("제안의 내용이 바뀌었습니다. 다시 확인해 주세요.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "수락" })).toBeEnabled();
  });

  it("이미 처리된 제안이면 두 단추를 끈다", async () => {
    mount();
    await mock.declineProposal(CLUB, KIM, "");
    await userEvent.click(screen.getByRole("button", { name: "수락" }));
    expect(await screen.findByText("이미 처리된 제안입니다.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "수락" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "거절" })).toBeDisabled();
  });

  it("수락하는 동안 단추는 하는 일을 적고 꺼진다", async () => {
    mount();
    let release: () => void = () => undefined;
    const real = mock.acceptProposal.bind(mock);
    vi.spyOn(mock, "acceptProposal").mockImplementationOnce(async (...a) => {
      await new Promise<void>((r) => (release = r));
      return real(...a);
    });
    await userEvent.click(screen.getByRole("button", { name: "수락" }));
    expect(screen.getByRole("button", { name: "수락하는 중…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "거절" })).toBeDisabled();
    await act(async () => release());
    await vi.waitFor(() => expect(useTabs.getState().tabs).toEqual([]));
  });
});
