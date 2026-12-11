import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMock, setApiForTests, type ConflictView, type MockApi } from "../api";
import { defaultSeed } from "../api/mock";
import { DialogHost } from "../actions/DialogHost";
import { useBranches } from "../state/branches";
import { useEdits } from "../state/edits";
import { useLibrary } from "../state/library";
import { useSession } from "../state/session";
import { useTabs } from "../state/tabs";
import { useUi } from "../state/ui";
import { noChanges, signedIn } from "../test/worlds";

const SPECIAL = "tuna/특수효과";
const CLUB = "club/공용-1관";
const SAMPLE = "someone/샘플";
const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const tabs0 = useTabs.getState();
const edits0 = useEdits.getState();
const session0 = useSession.getState();
const branches0 = useBranches.getState();
let mock: MockApi;
let key = SPECIAL;

const conflict = (over: Partial<ConflictView> = {}): ConflictView => ({
  target: "item", id: "x", label: "우는 얼굴", field: "body", resolution: "keep_both", ...over,
});
const retitle = async (k: string, title = "바뀐 제목") => {
  await mock.edit(k, { op: "set_repo_title", title });
  await useLibrary.getState().load();
  await useEdits.getState().load();
};

beforeEach(async () => {
  mock = createMock();
  setApiForTests(mock);
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  useTabs.setState(tabs0, true);
  useEdits.setState(edits0, true);
  useSession.setState(session0, true);
  useBranches.setState(branches0, true);
  await signedIn(mock);
  key = SPECIAL;
  await retitle(key);
});
afterEach(() => vi.restoreAllMocks());

const open = async (name = "'main' 브랜치 게시") => {
  act(() => useUi.getState().openDialog({ kind: "publish", repoKey: key }));
  render(<DialogHost />);
  await screen.findByText("올라갈 변경");
  return screen.getByRole("dialog", { name });
};
/** 승인을 기다리는 채로 두는 loginWait. 돌려준 함수가 승인한다(가짜 backend의 기본 계정) */
function holdLogin(): () => void {
  let approve = (): void => undefined;
  const real = mock.loginWait.bind(mock);
  vi.spyOn(mock, "loginWait").mockImplementation(() => new Promise((ok) => { approve = () => ok(real()); }));
  return () => approve();
}
/** 화면에서만 로그인이 만료된 것으로 만든다(같은 서랍) */
const expire = () => useSession.setState({ session: { ...useSession.getState().session!, account: null, expired: true } });
const loginDialog = () => screen.findByRole("dialog", { name: "GitHub 로그인" });
const moveDialog = () => screen.findByRole("dialog", { name: "저장소 옮기기" });
const firstMessage = async () => (await mock.history(key, null)).points[0].message;
/** 남의 저장소에 내 브랜치를 만들고 고친다. 사본이 없으면 게시가 사본을 요구한다 */
async function myBranchOn(k: string, name: string): Promise<void> {
  await mock.createBranch(k, name, false);
  key = k;
  await retitle(k, "브랜치에서 고침");
}

describe("게시 창의 제목과 올라갈 곳", () => {
  it("내 저장소의 기본 브랜치는 이 저장소에 게시한다고 적는다", async () => {
    const dlg = await open();
    expect(within(dlg).getByText("이 저장소에 게시")).toBeInTheDocument();
  });

  it("내 브랜치는 올라갈 곳을 내 사본으로 적는다", async () => {
    await mock.switchBranch(CLUB, "오타-정리");
    key = CLUB;
    await retitle(CLUB);
    const dlg = await open("'오타-정리' 브랜치 게시");
    expect(within(dlg).getByText("내 사본에 게시")).toBeInTheDocument();
    expect(within(dlg).queryByText("이 저장소에 게시")).toBeNull();
  });

  it("게시하면 올라갈 것이 없을 때 게시 단추가 꺼지고 그렇게 적는다", async () => {
    vi.spyOn(mock, "publishPreview").mockResolvedValue({
      outgoing: noChanges(), incoming: null, conflicts: [], cleanups: 0, publishes: false,
    });
    const dlg = await open();
    expect(within(dlg).getByRole("button", { name: "게시" })).toBeDisabled();
    expect(within(dlg).getByText("게시할 변경이 없습니다")).toBeInTheDocument();
  });
});

describe("사본 만들기 동의", () => {
  it("copy_needed면 동의를 받고 allowCopy로 다시 게시한다", async () => {
    await myBranchOn(SAMPLE, "새-갈래");
    const publish = vi.spyOn(mock, "publish");
    const dlg = await open("'새-갈래' 브랜치 게시");
    await userEvent.type(within(dlg).getByPlaceholderText("메모 (선택)"), "다듬음");
    await userEvent.click(within(dlg).getByRole("button", { name: "게시" }));
    expect(await within(dlg).findByText("내 계정에 이 저장소의 사본이 공개로 만들어집니다.")).toBeInTheDocument();
    expect(publish.mock.calls).toEqual([[SAMPLE, "새-갈래", "다듬음", false]]);
    // 숨은 게시 단추 대신 동의 단계의 단추에 초점이 간다
    expect(within(dlg).getByRole("button", { name: "사본 만들고 게시" })).toHaveFocus();
    await userEvent.click(within(dlg).getByRole("button", { name: "사본 만들고 게시" }));
    await vi.waitFor(() => expect(useUi.getState().dialog).toBeNull());
    expect(publish.mock.calls).toEqual([[SAMPLE, "새-갈래", "다듬음", false], [SAMPLE, "새-갈래", "다듬음", true]]);
    expect(useUi.getState().flash).toBe("게시했습니다");
  });

  it("동의하지 않으면 다시 부르지 않고 메모 그대로 게시 창으로 돌아온다", async () => {
    await myBranchOn(SAMPLE, "새-갈래");
    const publish = vi.spyOn(mock, "publish");
    const dlg = await open("'새-갈래' 브랜치 게시");
    await userEvent.type(within(dlg).getByPlaceholderText("메모 (선택)"), "다듬음");
    await userEvent.click(within(dlg).getByRole("button", { name: "게시" }));
    await within(dlg).findByText("내 계정에 이 저장소의 사본이 공개로 만들어집니다.");
    await userEvent.click(within(dlg).getByRole("button", { name: "만들지 않기" }));
    expect(within(dlg).getByPlaceholderText("메모 (선택)")).toHaveValue("다듬음");
    expect(within(dlg).getByPlaceholderText("메모 (선택)")).toHaveFocus();
    expect(within(dlg).getByRole("button", { name: "게시" })).toBeEnabled();
    expect(publish).toHaveBeenCalledTimes(1);
    expect(useUi.getState().dialog).toEqual({ kind: "publish", repoKey: SAMPLE });
  });

  it("같은 이름의 저장소가 있어 사본을 만들 수 없으면 무엇을 하면 되는지 알린다", async () => {
    await myBranchOn(SAMPLE, "새-갈래");
    mock.failNext("publish", { code: "copy_name_taken" });
    const dlg = await open("'새-갈래' 브랜치 게시");
    await userEvent.click(within(dlg).getByRole("button", { name: "게시" }));
    expect(await within(dlg).findByRole("alert")).toHaveTextContent(
      "내 계정에 이름이 같은 저장소가 이미 있는데, 이 저장소의 사본이 아닙니다. GitHub에서 그 저장소의 이름을 바꾸거나 지운 뒤 다시 해 주세요.",
    );
  });

  it("사본을 준비하는 중이면 잠시 뒤 다시 게시하라고 알린다", async () => {
    mock.failNext("publish", { code: "copy_not_ready" });
    const dlg = await open();
    await userEvent.click(within(dlg).getByRole("button", { name: "게시" }));
    expect(await within(dlg).findByRole("alert")).toHaveTextContent("사본을 준비하는 중입니다. 잠시 뒤 다시 게시해 주세요.");
    expect(within(dlg).getByRole("button", { name: "게시" })).toBeEnabled();
  });
});

describe("원격 저장소가 받지 않은 게시", () => {
  it("push_declined의 이유를 보여 주고 기본 브랜치면 옮기기를 권한다", async () => {
    mock.failNext("publish", { code: "push_declined", reason: "protected branch" });
    const dlg = await open();
    await userEvent.click(within(dlg).getByRole("button", { name: "게시" }));
    expect(await within(dlg).findByRole("alert")).toHaveTextContent(/^원격 저장소가 받지 않았습니다\.$/);
    expect(within(dlg).getByText("원격 저장소가 준 이유: protected branch")).toBeVisible();
    await userEvent.click(within(dlg).getByRole("button", { name: "변경을 새 브랜치로 옮기기" }));
    expect(useUi.getState().dialog).toEqual({ kind: "newBranch", repoKey: SPECIAL, moveChanges: true });
  });

  it("기본 브랜치가 아니면 옮기기를 권하지 않는다", async () => {
    await mock.switchBranch(CLUB, "오타-정리");
    key = CLUB;
    await retitle(CLUB);
    mock.failNext("publish", { code: "push_declined", reason: "rule" });
    const dlg = await open("'오타-정리' 브랜치 게시");
    await userEvent.click(within(dlg).getByRole("button", { name: "게시" }));
    expect(await within(dlg).findByText("원격 저장소가 준 이유: rule")).toBeInTheDocument();
    expect(within(dlg).queryByRole("button", { name: "변경을 새 브랜치로 옮기기" })).toBeNull();
  });
});

describe("게시 창", () => {
  it("올라갈 변경의 요약을 보여 주고 게시하면 변경이 0건이 된다", async () => {
    await open();
    expect(screen.getByText("저장소 정보 변경")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "게시" }));
    await vi.waitFor(() => expect(useUi.getState().dialog).toBeNull());
    expect(useUi.getState().flash).toBe("게시했습니다");
    expect(useEdits.getState().pending[key].changes).toHaveLength(0);
    expect(useLibrary.getState().repos.find((r) => r.key === key)?.dirty).toBe(false);
  });

  it("메모를 비우면 요약이 설명이 된다", async () => {
    await open();
    await userEvent.click(screen.getByRole("button", { name: "게시" }));
    await vi.waitFor(() => expect(useUi.getState().dialog).toBeNull());
    expect(await firstMessage()).toBe("저장소 정보 변경");
  });

  it("메모를 적으면 메모가 된다", async () => {
    await open();
    await userEvent.type(screen.getByPlaceholderText("메모 (선택)"), "제목 정리{Enter}");
    await vi.waitFor(() => expect(useUi.getState().dialog).toBeNull());
    expect(await firstMessage()).toBe("제목 정리");
  });

  it("원격이 앞서 있으면 받아 합칠 변경을 보여 주고, 게시 뒤 알림이 '합쳐 게시했습니다'다", async () => {
    const root = await mock.children(key, null);
    const bundle = (await mock.children(key, root.folders[0].id)).bundles[0].id;
    mock.remoteEdit(key, { op: "add_aa", bundle, after: null, title: "원격 AA", body: "x" });
    await open();
    expect(screen.getByText("먼저 받아 합칠 변경")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "게시" }));
    await vi.waitFor(() => expect(useUi.getState().dialog).toBeNull());
    expect(useUi.getState().flash).toBe("다른 곳의 변경과 합쳐 게시했습니다");
  });

  it("겹친 것을 한 줄씩 보여 주고, 합쳐 게시하면 건수를 알린다", async () => {
    mock.setConflicts(key, [conflict(), conflict({ id: "y", label: null, target: "manifest", field: "title", resolution: "published" })]);
    await open();
    expect(screen.getByText("겹쳐서 이렇게 합칩니다")).toBeInTheDocument();
    expect(screen.getByText("우는 얼굴 · 본문: 둘 다 남김")).toBeInTheDocument();
    expect(screen.getByText("저장소 정보 · 제목: 게시된 쪽")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "게시" }));
    await vi.waitFor(() => expect(useUi.getState().flash).toBe("겹친 것 2건을 합쳐 게시했습니다"));
  });

  it("같은 변경이 이미 게시되어 있으면 그렇게 알린다", async () => {
    mock.publishAlreadyThere(key);
    await open();
    await userEvent.click(screen.getByRole("button", { name: "게시" }));
    await vi.waitFor(() => expect(useUi.getState().dialog).toBeNull());
    expect(useUi.getState().flash).toBe("같은 변경이 이미 게시되어 있어 받아 왔습니다");
  });

  it("미리보기를 읽지 못하면 게시 단추가 꺼지고 다시 시도로 다시 읽는다", async () => {
    mock.failNext("publishPreview", { code: "network" });
    act(() => useUi.getState().openDialog({ kind: "publish", repoKey: key }));
    render(<DialogHost />);
    expect(await screen.findByText("인터넷에 연결할 수 없습니다")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "게시" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "다시 시도" }));
    await screen.findByText("올라갈 변경");
    expect(screen.getByRole("button", { name: "게시" })).toBeEnabled();
  });

  it("실패하면 문구가 창 안에 보이고 변경은 그대로다", async () => {
    mock.failNext("publish", { code: "network" });
    await open();
    await userEvent.click(screen.getByRole("button", { name: "게시" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("인터넷에 연결할 수 없습니다");
    expect(screen.getByRole("button", { name: "게시" })).toBeEnabled();
    expect(useEdits.getState().pending[key].changes).toHaveLength(1);
  });

  it("게시하는 동안 단추가 꺼진다", async () => {
    let release = (): void => undefined;
    const real = mock.publish.bind(mock);
    vi.spyOn(mock, "publish").mockImplementation((k, b, m, c) => new Promise((res) => { release = () => res(real(k, b, m, c)); }));
    await open();
    await userEvent.click(screen.getByRole("button", { name: "게시" }));
    expect(await screen.findByRole("button", { name: "게시하는 중…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "취소" })).toBeDisabled();
    await act(async () => release());
    await vi.waitFor(() => expect(useUi.getState().dialog).toBeNull());
  });
});

describe("게시와 로그인", () => {
  it("로그인이 만료됐으면 로그인 창을 거치고, 이어진 옮기기 창이 닫힌 뒤에 게시한다", async () => {
    expire();
    const approve = holdLogin();
    const publish = vi.spyOn(mock, "publish");
    await open();
    await userEvent.click(screen.getByRole("button", { name: "게시" }));
    // 게시 창은 아래에 남고 로그인 창이 위에 뜬다
    await loginDialog();
    expect(screen.getByRole("dialog", { name: "'main' 브랜치 게시", hidden: true })).toBeInTheDocument();
    await act(async () => approve());
    // 로그인 안 함 서랍에 저장소가 있어 옮기기를 묻는다. 그동안 게시하지 않는다
    const move = await moveDialog();
    expect(publish).not.toHaveBeenCalled();
    await userEvent.click(within(move).getByRole("button", { name: "옮기지 않기" }));
    await vi.waitFor(() => expect(useUi.getState().flash).toBe("게시했습니다"));
    expect(publish).toHaveBeenCalledTimes(1);
    expect(useUi.getState().dialog).toBeNull();
  });

  it("로그인을 취소하면 게시하지 않고 쓰던 메모 그대로 게시 창으로 돌아온다", async () => {
    expire();
    holdLogin();
    const publish = vi.spyOn(mock, "publish");
    await open();
    await userEvent.type(screen.getByPlaceholderText("메모 (선택)"), "메모");
    await userEvent.click(screen.getByRole("button", { name: "게시" }));
    await userEvent.click(within(await loginDialog()).getByRole("button", { name: "취소" }));
    await vi.waitFor(() => expect(useUi.getState().dialog).toEqual({ kind: "publish", repoKey: key }));
    expect(publish).not.toHaveBeenCalled();
    expect(screen.getByPlaceholderText("메모 (선택)")).toHaveValue("메모");
    expect(screen.getByRole("button", { name: "게시" })).toBeEnabled();
  });

  it("login_expired면 다시 로그인 단추가 나오고, 옮기기 창까지 닫힌 뒤에야 단추가 사라진다", async () => {
    mock.failNext("publish", { code: "login_expired" });
    const approve = holdLogin();
    await open();
    await userEvent.click(screen.getByRole("button", { name: "게시" }));
    expect(await screen.findByText(/로그인이 만료되었습니다/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "다시 로그인" }));
    await loginDialog();
    await act(async () => approve());
    const move = await moveDialog();
    expect(screen.getByRole("button", { name: "다시 로그인", hidden: true })).toBeInTheDocument();
    await userEvent.click(within(move).getByRole("button", { name: "옮기지 않기" }));
    await vi.waitFor(() => expect(screen.queryByRole("button", { name: "다시 로그인" })).toBeNull());
    await userEvent.click(screen.getByRole("button", { name: "게시" }));
    await vi.waitFor(() => expect(useUi.getState().flash).toBe("게시했습니다"));
  });

  it("로그인하는 사이 지금 브랜치가 바뀌었으면 게시하지 않고 바뀐 브랜치로 다시 읽는다", async () => {
    expire();
    const approve = holdLogin();
    const publish = vi.spyOn(mock, "publish");
    await open();
    await userEvent.click(screen.getByRole("button", { name: "게시" }));
    await loginDialog();
    await mock.createBranch(key, "다른", false);
    await act(async () => approve());
    await userEvent.click(within(await moveDialog()).getByRole("button", { name: "옮기지 않기" }));
    expect(await screen.findByText(/그 사이 지금 보는 브랜치가 바뀌어 게시하지 않았습니다/)).toBeInTheDocument();
    expect(publish).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "'다른' 브랜치 게시" })).toBeInTheDocument();
    expect(useUi.getState().dialog).toEqual({ kind: "publish", repoKey: key });
  });

  it("다시 로그인해 다른 계정이 되면 창을 닫는다", async () => {
    mock.failNext("publish", { code: "login_expired" });
    await open();
    await userEvent.click(screen.getByRole("button", { name: "게시" }));
    mock.setLogin("approve", { login: "kim", id: 2 });
    await userEvent.click(await screen.findByRole("button", { name: "다시 로그인" }));
    // 로그인 안 함 서랍의 저장소를 옮길지 묻는다: 옮기지 않는다
    await userEvent.click(within(await moveDialog()).getByRole("button", { name: "옮기지 않기" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog", { name: "'main' 브랜치 게시" })).toBeNull());
    expect(useUi.getState().dialog).toBeNull();
  });

  it("만료된 계정 대신 다른 계정으로 로그인하면, 같은 저장소와 같은 브랜치가 있어도 게시하지 않고 창을 닫고 알린다", async () => {
    // 다른 계정(kim)의 서랍에도 같은 키의 저장소가 같은 브랜치('main')로 있다
    const seed = defaultSeed();
    seed.drawers = { ...seed.drawers, u2: structuredClone(seed.drawers!.u1) };
    mock = createMock(seed);
    setApiForTests(mock);
    await signedIn(mock);
    await retitle(key);
    expire();
    const publish = vi.spyOn(mock, "publish");
    await open();
    mock.setLogin("approve", { login: "kim", id: 2 });
    await userEvent.click(screen.getByRole("button", { name: "게시" }));
    await userEvent.click(within(await moveDialog()).getByRole("button", { name: "옮기지 않기" }));
    await vi.waitFor(() => expect(useUi.getState().dialog).toBeNull());
    expect(screen.queryByRole("dialog", { name: "'main' 브랜치 게시" })).toBeNull();
    expect(publish).not.toHaveBeenCalled();
    expect(useUi.getState().flash).toBe("다른 계정으로 로그인해 하려던 일을 하지 않았습니다. 지금 계정의 저장소를 확인한 뒤 다시 해 주세요");
  });

  it("다른 계정의 저장소(wrong_account)여도 다시 로그인 단추가 나오고 메모가 남는다", async () => {
    mock.failNext("publish", { code: "wrong_account", owner: "kim" });
    await open();
    await userEvent.type(screen.getByPlaceholderText("메모 (선택)"), "메모");
    await userEvent.click(screen.getByRole("button", { name: "게시" }));
    expect(await screen.findByText(/계정의 것입니다/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "다시 로그인" })).toBeInTheDocument();
    expect(screen.getByPlaceholderText("메모 (선택)")).toHaveValue("메모");
  });
});
