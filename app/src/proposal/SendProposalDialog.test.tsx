import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMock, setApiForTests, type MockApi } from "../api";
import { defaultSeed } from "../api/mock";
import { DialogHost } from "../actions/DialogHost";
import { OptionsBar } from "../shell/OptionsBar";
import { useBranches } from "../state/branches";
import { useEdits } from "../state/edits";
import { useLibrary } from "../state/library";
import { useSent } from "../state/sent";
import { useSession } from "../state/session";
import { useTabs } from "../state/tabs";
import { useUi } from "../state/ui";
import { signedIn } from "../test/worlds";

const SPECIAL = "tuna/특수효과";
const SAMPLE = "someone/샘플";
const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const tabs0 = useTabs.getState();
const edits0 = useEdits.getState();
const sent0 = useSent.getState();
const session0 = useSession.getState();
const branches0 = useBranches.getState();
let mock: MockApi;
let key = SPECIAL;

const reread = async () => {
  await useLibrary.getState().load();
  await useEdits.getState().load();
  await useSent.getState().load();
};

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
  await signedIn(mock);
  key = SPECIAL;
  // 내 저장소의 내 브랜치 '주제': 게시돼 있고 기본 브랜치에 없는 묶음 하나를 더했다
  await mock.switchBranch(SPECIAL, "주제");
  await reread();
});
afterEach(() => vi.restoreAllMocks());

const open = async () => {
  act(() => useUi.getState().openDialog({ kind: "sendProposal", repoKey: key }));
  render(<DialogHost />);
  await screen.findByText("기본 브랜치와의 차이");
  return screen.getByRole("dialog", { name: "제안 보내기" });
};
const memo = () => screen.getByLabelText("제안 메시지 (선택)");
/** 기본 브랜치를 한 번 앞서 가게 한다(게시) */
async function advanceDefault(): Promise<void> {
  await mock.switchBranch(SPECIAL, "main");
  await mock.edit(SPECIAL, { op: "set_repo_title", title: "기본에서 고침" });
  await mock.publish(SPECIAL, "main", "기본 고침", false);
  await mock.switchBranch(SPECIAL, "주제");
  await reread();
}

describe("제안 보내기 창의 미리보기", () => {
  it("먼저 게시할 변경과 기본 브랜치와의 차이를 따로 보여 준다", async () => {
    await mock.edit(SPECIAL, { op: "set_repo_title", title: "브랜치에서 고침" });
    await reread();
    const dlg = await open();
    const publish = within(dlg).getByText("먼저 게시할 변경").parentElement!;
    expect(publish).toHaveTextContent("저장소 정보 변경");
    expect(publish).not.toHaveTextContent("묶음 1개 추가");
    const diff = within(dlg).getByText("기본 브랜치와의 차이").parentElement!;
    expect(diff).toHaveTextContent("묶음 1개 추가");
    expect(diff).toHaveTextContent("저장소 정보 변경");
    expect(within(dlg).getByText("'주제' 브랜치를 기본 브랜치 'main'에 넣어 달라고 제안합니다.")).toBeInTheDocument();
  });

  it("게시할 변경이 없으면 그 칸이 없다", async () => {
    const dlg = await open();
    expect(within(dlg).queryByText("먼저 게시할 변경")).toBeNull();
    expect(within(dlg).getByRole("button", { name: "보내기" })).toBeEnabled();
  });

  it("차이가 없으면 보낼 수 없다", async () => {
    // 기본 브랜치에서 갈라져 아무것도 고치지 않은 브랜치
    await mock.switchBranch(SPECIAL, "main");
    await mock.createBranch(SPECIAL, "빈-갈래", false);
    await reread();
    const dlg = await open();
    expect(within(dlg).getByText("기본 브랜치와 차이가 없습니다")).toBeInTheDocument();
    expect(within(dlg).getByRole("button", { name: "보내기" })).toBeDisabled();
  });

  it("뒤처져 있으면 가져오기를 권한다", async () => {
    await advanceDefault();
    const dlg = await open();
    expect(within(dlg).getByText("기본 브랜치보다 1번 뒤처져 있습니다")).toBeInTheDocument();
    await userEvent.click(within(dlg).getByRole("button", { name: "기본 브랜치의 변경 가져오기" }));
    await vi.waitFor(() => expect(within(dlg).queryByText(/뒤처져 있습니다/)).toBeNull());
    expect(useUi.getState().flash).toBe("기본 브랜치의 변경을 가져왔습니다");
    // 가져온 것은 게시하지 않은 변경으로 남아, 보낼 때 먼저 게시된다
    expect(await within(dlg).findByText("먼저 게시할 변경")).toBeInTheDocument();
  });

  it("받아들여진 브랜치에서 다시 보낼 때 뒤처져 있으면 가져오기를 먼저 권한다", async () => {
    await advanceDefault();
    // 가짜 backend에는 받아들여진 기록을 바로 만드는 길이 없어 화면의 목록에 넣는다
    useSent.setState({ list: [{
      key: SPECIAL, branch: "주제", number: 3, title: "주제 묶음", sentAt: 1, targetOwner: "tuna", targetName: "특수효과",
      state: "accepted", url: "https://github.com/tuna/특수효과/pull/3", reply: null,
    }] });
    const dlg = await open();
    expect(within(dlg).getByText("지난 제안이 받아들여진 뒤 기본 브랜치가 앞서 갔습니다. 먼저 가져오면 이미 받아들여진 변경이 차이에서 빠집니다.")).toBeInTheDocument();
  });

  it("미리보기를 읽지 못하면 다시 시도할 수 있다", async () => {
    mock.failNext("proposalPreview", { code: "network" });
    act(() => useUi.getState().openDialog({ kind: "sendProposal", repoKey: key }));
    render(<DialogHost />);
    expect(await screen.findByText("인터넷에 연결할 수 없습니다")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "보내기" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "다시 시도" }));
    await screen.findByText("기본 브랜치와의 차이");
    expect(screen.getByRole("button", { name: "보내기" })).toBeEnabled();
  });
});

describe("제안 보내기", () => {
  it("보낸 뒤 브랜치에 기다리는 중이 보인다", async () => {
    act(() => useUi.getState().select({ repoKey: key, kind: "repo", id: key }));
    render(<OptionsBar tabKind={null} />);
    expect(screen.getByRole("button", { name: "제안 보내기" })).toBeEnabled();
    const dlg = await open();
    await userEvent.type(memo(), "주제 묶음 더하기{Enter}설명입니다");
    await userEvent.click(within(dlg).getByRole("button", { name: "보내기" }));
    await vi.waitFor(() => expect(useUi.getState().dialog).toBeNull());
    expect(useUi.getState().flash).toBe("제안을 보냈습니다. 결과가 나오면 알려 드립니다.");
    expect(useSent.getState().list[0]).toMatchObject({ key, branch: "주제", state: "open", title: "주제 묶음 더하기" });
    expect(await screen.findByRole("button", { name: "제안 기다리는 중" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "제안 보내기" })).toBeNull();
  });

  it("메시지를 비우면 기본 브랜치와의 차이의 요약을 제목으로 보낸다", async () => {
    const send = vi.spyOn(mock, "sendProposal");
    const dlg = await open();
    await userEvent.click(within(dlg).getByRole("button", { name: "보내기" }));
    await vi.waitFor(() => expect(useUi.getState().dialog).toBeNull());
    expect(send.mock.calls[0]).toEqual([key, "주제", "AA 1개 추가, 묶음 1개 추가", false]);
  });

  it("copy_needed면 같은 창에서 동의를 받고 allowCopy로 다시 보낸다", async () => {
    await mock.createBranch(SAMPLE, "새-갈래", false);
    await mock.edit(SAMPLE, { op: "set_repo_title", title: "샘플 고침" });
    key = SAMPLE;
    await reread();
    const send = vi.spyOn(mock, "sendProposal");
    const dlg = await open();
    await userEvent.type(memo(), "샘플 제목");
    await userEvent.click(within(dlg).getByRole("button", { name: "보내기" }));
    expect(await within(dlg).findByText("내 계정에 이 저장소의 사본이 공개로 만들어집니다.")).toBeInTheDocument();
    expect(within(dlg).getByRole("button", { name: "사본 만들고 보내기" })).toHaveFocus();
    await userEvent.click(within(dlg).getByRole("button", { name: "사본 만들고 보내기" }));
    await vi.waitFor(() => expect(useUi.getState().dialog).toBeNull());
    expect(send.mock.calls).toEqual([[SAMPLE, "새-갈래", "샘플 제목", false], [SAMPLE, "새-갈래", "샘플 제목", true]]);
  });

  it("사본을 준비하는 중이면 창을 닫지 않고 잠시 뒤 다시 보내라고 알린다", async () => {
    mock.failNext("sendProposal", { code: "copy_not_ready" });
    const dlg = await open();
    await userEvent.type(memo(), "메모");
    await userEvent.click(within(dlg).getByRole("button", { name: "보내기" }));
    expect(await within(dlg).findByRole("alert")).toHaveTextContent("사본을 준비하는 중입니다. 잠시 뒤 다시 보내 주세요.");
    expect(memo()).toHaveValue("메모");
    expect(within(dlg).getByRole("button", { name: "보내기" })).toBeEnabled();
  });

  it("로그인이 만료됐으면 로그인과 옮기기 창이 모두 닫힌 뒤에 보낸다", async () => {
    useSession.setState({ session: { ...useSession.getState().session!, account: null, expired: true } });
    let approve = (): void => undefined;
    const real = mock.loginWait.bind(mock);
    vi.spyOn(mock, "loginWait").mockImplementation(() => new Promise((ok) => { approve = () => ok(real()); }));
    const send = vi.spyOn(mock, "sendProposal");
    const dlg = await open();
    await userEvent.type(memo(), "메모");
    await userEvent.click(within(dlg).getByRole("button", { name: "보내기" }));
    await screen.findByRole("dialog", { name: "GitHub 로그인" });
    await act(async () => approve());
    const move = await screen.findByRole("dialog", { name: "저장소 옮기기" });
    expect(send).not.toHaveBeenCalled();
    await userEvent.click(within(move).getByRole("button", { name: "옮기지 않기" }));
    await vi.waitFor(() => expect(useUi.getState().flash).toBe("제안을 보냈습니다. 결과가 나오면 알려 드립니다."));
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("로그인하는 사이 지금 브랜치가 바뀌었으면 보내지 않고 바뀐 브랜치로 다시 읽는다", async () => {
    useSession.setState({ session: { ...useSession.getState().session!, account: null, expired: true } });
    let approve = (): void => undefined;
    const real = mock.loginWait.bind(mock);
    vi.spyOn(mock, "loginWait").mockImplementation(() => new Promise((ok) => { approve = () => ok(real()); }));
    const send = vi.spyOn(mock, "sendProposal");
    const dlg = await open();
    await userEvent.click(within(dlg).getByRole("button", { name: "보내기" }));
    await screen.findByRole("dialog", { name: "GitHub 로그인" });
    await mock.createBranch(SPECIAL, "다른", false);
    await mock.edit(SPECIAL, { op: "set_repo_title", title: "다른에서 고침" });
    await act(async () => approve());
    await userEvent.click(within(await screen.findByRole("dialog", { name: "저장소 옮기기" })).getByRole("button", { name: "옮기지 않기" }));
    expect(await screen.findByText(/그 사이 지금 보는 브랜치가 바뀌어 보내지 않았습니다/)).toBeInTheDocument();
    expect(send).not.toHaveBeenCalled();
    expect(await screen.findByText("'다른' 브랜치를 기본 브랜치 'main'에 넣어 달라고 제안합니다.")).toBeInTheDocument();
    expect(useUi.getState().dialog).toEqual({ kind: "sendProposal", repoKey: key });
  });

  it("다시 로그인해 다른 계정이 되면 창을 닫는다", async () => {
    mock.failNext("sendProposal", { code: "login_expired" });
    const dlg = await open();
    await userEvent.click(within(dlg).getByRole("button", { name: "보내기" }));
    mock.setLogin("approve", { login: "kim", id: 2 });
    await userEvent.click(await screen.findByRole("button", { name: "다시 로그인" }));
    // 로그인 안 함 서랍의 저장소를 옮길지 묻는다: 옮기지 않는다
    await userEvent.click(within(await screen.findByRole("dialog", { name: "저장소 옮기기" })).getByRole("button", { name: "옮기지 않기" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog", { name: "제안 보내기" })).toBeNull());
    expect(useUi.getState().dialog).toBeNull();
  });

  it("만료된 계정 대신 다른 계정으로 로그인하면, 같은 저장소와 같은 브랜치가 있어도 보내지 않고 창을 닫고 알린다", async () => {
    // 다른 계정(kim)의 서랍에도 같은 키의 저장소가 있고 같은 브랜치 '주제'를 보고 있다
    const seed = defaultSeed();
    seed.drawers = { ...seed.drawers, u2: structuredClone(seed.drawers!.u1) };
    mock = createMock(seed);
    setApiForTests(mock);
    mock.signIn({ login: "kim", id: 2 });
    await mock.switchBranch(SPECIAL, "주제");
    await signedIn(mock);
    await mock.switchBranch(SPECIAL, "주제");
    await reread();
    useSession.setState({ session: { ...useSession.getState().session!, account: null, expired: true } });
    const send = vi.spyOn(mock, "sendProposal");
    const dlg = await open();
    mock.setLogin("approve", { login: "kim", id: 2 });
    await userEvent.click(within(dlg).getByRole("button", { name: "보내기" }));
    await userEvent.click(within(await screen.findByRole("dialog", { name: "저장소 옮기기" })).getByRole("button", { name: "옮기지 않기" }));
    await vi.waitFor(() => expect(useUi.getState().dialog).toBeNull());
    expect(screen.queryByRole("dialog", { name: "제안 보내기" })).toBeNull();
    expect(send).not.toHaveBeenCalled();
    expect(useUi.getState().flash).toBe("다른 계정으로 로그인해 하려던 일을 하지 않았습니다. 지금 계정의 저장소를 확인한 뒤 다시 해 주세요");
  });

  it("보내다 실패하면 기록과 저장소, 편집 상태를 다시 읽는다", async () => {
    const repos = vi.spyOn(mock, "repos");
    const pending = vi.spyOn(mock, "pending");
    mock.failNext("sendProposal", { code: "network" });
    await expect(useSent.getState().send(key, "주제", "x", false)).rejects.toEqual({ code: "network" });
    expect(repos).toHaveBeenCalled();
    expect(pending).toHaveBeenCalled();
  });
});
