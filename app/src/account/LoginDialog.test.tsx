import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMock, setApiForTests, type MockApi, type SessionView } from "../api";
import { DialogHost } from "../actions/DialogHost";
import { useLibrary } from "../state/library";
import { account, useSession } from "../state/session";
import { useTabs } from "../state/tabs";
import { useUi } from "../state/ui";
import { AccountBadge } from "./AccountBadge";
import { requireLogin } from "./requireLogin";

const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const tabs0 = useTabs.getState();
const session0 = useSession.getState();
const TUNA = { login: "tuna", id: 1 };
let mock: MockApi;

/** 승인을 붙잡아 두는 loginWait. 돌려준 함수를 부르면 가짜의 진짜 로그인으로 승인한다 */
function heldApproval(): () => Promise<void> {
  const real = mock.loginWait.bind(mock);
  let approve: (s: SessionView) => void = () => undefined;
  vi.spyOn(mock, "loginWait").mockImplementation(() => new Promise((ok) => { approve = ok; }));
  return async () => approve(await real());
}

/** 승인을 기다리는 채로 두는 loginWait. loginCancel이 오면 login_denied로 끝난다 */
function holdLogin(): void {
  let reject: (e: unknown) => void = () => undefined;
  vi.spyOn(mock, "loginWait").mockImplementation(() => new Promise((_ok, no) => { reject = no; }));
  const cancel = mock.loginCancel.bind(mock);
  vi.spyOn(mock, "loginCancel").mockImplementation(async () => {
    reject({ code: "login_denied" });
    await cancel();
  });
}

beforeEach(async () => {
  mock = createMock();
  setApiForTests(mock);
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  useTabs.setState(tabs0, true);
  useSession.setState(session0, true);
  await useSession.getState().load();
  await useLibrary.getState().load();
  // 로그인 안 함 서랍을 비워 두어 로그인 뒤에 옮기기 창이 뜨지 않게 한다(옮기기는 MoveReposDialog.test)
  await useLibrary.getState().unsubscribe("someone/샘플");
});

const openLogin = (): void => act(() => useUi.getState().openDialog({ kind: "login" }));

describe("로그인 창", () => {
  it("코드를 보여 주고 승인되면 세션을 넣고 닫힌다", async () => {
    const approve = heldApproval();
    render(<DialogHost />);
    openLogin();
    expect(await screen.findByText("WDJB-MJHT")).toBeInTheDocument();
    expect(screen.getByText("브라우저에서 GitHub를 열어 이 코드를 입력해 주세요")).toBeInTheDocument();
    expect(screen.getByText("승인을 기다리는 중…")).toBeInTheDocument();
    await act(async () => approve());
    await vi.waitFor(() => expect(useUi.getState().dialog).toBeNull());
    expect(account()).toEqual(TUNA);
    expect(useSession.getState().session?.profile).toBe("u1");
    expect(useUi.getState().flash).toBe("tuna 계정으로 로그인했습니다");
  });

  it("코드 복사는 클립보드에 코드를 넣고 복사했다고 알린다", async () => {
    holdLogin();
    render(<DialogHost />);
    openLogin();
    await screen.findByText("WDJB-MJHT");
    await userEvent.click(screen.getByRole("button", { name: "코드 복사" }));
    expect(mock.lastCopied).toBe("WDJB-MJHT");
    expect(await screen.findByRole("button", { name: "복사했습니다" })).toBeInTheDocument();
  });

  it("브라우저에서 열기는 verificationUri를 연다", async () => {
    holdLogin();
    render(<DialogHost />);
    openLogin();
    await screen.findByText("WDJB-MJHT");
    await userEvent.click(screen.getByRole("button", { name: "브라우저에서 열기" }));
    expect(mock.opened).toEqual(["https://github.com/login/device"]);
  });

  it("취소하면 loginCancel을 부르고 계정이 없다", async () => {
    holdLogin();
    const cancel = vi.spyOn(mock, "loginCancel");
    render(<DialogHost />);
    openLogin();
    await screen.findByText("WDJB-MJHT");
    await userEvent.click(screen.getByRole("button", { name: "취소" }));
    expect(useUi.getState().dialog).toBeNull();
    expect(cancel).toHaveBeenCalledOnce();
    expect(account()).toBeNull();
  });

  it("Esc로 닫아도 loginCancel을 부른다", async () => {
    holdLogin();
    const cancel = vi.spyOn(mock, "loginCancel");
    render(<DialogHost />);
    openLogin();
    await screen.findByText("WDJB-MJHT");
    await userEvent.keyboard("{Escape}");
    expect(useUi.getState().dialog).toBeNull();
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("코드를 받기 전에 닫으면 기다리지 않으므로 loginCancel을 부르지 않는다", async () => {
    const cancel = vi.spyOn(mock, "loginCancel");
    const { unmount } = render(<DialogHost />);
    openLogin();
    unmount();
    await Promise.resolve();
    expect(cancel).not.toHaveBeenCalled();
  });

  it("코드가 만료되면 다시 시도로 새 코드를 받는다", async () => {
    mock.setLogin("timeout");
    render(<DialogHost />);
    openLogin();
    expect(await screen.findByText("코드가 만료되었습니다. 다시 시도해 주세요")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "코드 복사" })).toBeNull();
    mock.setLogin("approve");
    await userEvent.click(screen.getByRole("button", { name: "다시 시도" }));
    await vi.waitFor(() => expect(account()).toEqual(TUNA));
  });

  it("다시 시도하면 새 코드가 보인다", async () => {
    mock.setLogin("timeout");
    render(<DialogHost />);
    openLogin();
    await screen.findByRole("button", { name: "다시 시도" });
    holdLogin();
    await userEvent.click(screen.getByRole("button", { name: "다시 시도" }));
    expect(await screen.findByText("WDJB-MJHT")).toBeInTheDocument();
  });

  it("로그인할 수 없는 빌드면 문구와 닫기만 보인다", async () => {
    mock.failNext("loginStart", { code: "login_unavailable" });
    render(<DialogHost />);
    openLogin();
    expect(await screen.findByText("이 빌드에서는 로그인할 수 없습니다")).toBeInTheDocument();
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["닫기"]);
    await userEvent.click(screen.getByRole("button", { name: "닫기" }));
    expect(useUi.getState().dialog).toBeNull();
  });

  it("로그인하면 계정의 서랍으로 바뀌어 그 서랍의 저장소가 보인다", async () => {
    useTabs.getState().pin({ kind: "bundle", repoKey: "x", id: "b" });
    render(<DialogHost />);
    openLogin();
    await vi.waitFor(() => expect(useUi.getState().dialog).toBeNull());
    expect(useLibrary.getState().repos.map((r) => r.key)).toContain("tuna/특수효과");
    expect(useTabs.getState().tabs).toEqual([]);
  });

  it("포커스는 창이 뜨면 코드 복사 단추에, 닫히면 연 곳으로 돌아간다", async () => {
    holdLogin();
    render(<><button>열기</button><DialogHost /></>);
    const opener = screen.getByRole("button", { name: "열기" });
    opener.focus();
    openLogin();
    expect(screen.getByRole("button", { name: "코드 복사" })).toHaveFocus();
    await screen.findByText("WDJB-MJHT");
    expect(screen.getByRole("button", { name: "코드 복사" })).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "취소" }));
    expect(opener).toHaveFocus();
  });
});

describe("늦게 끝난 호출", () => {
  it("닫은 뒤에 승인이 도착해도 계정과 알림이 생기지 않는다", async () => {
    let approve: (s: SessionView) => void = () => undefined;
    vi.spyOn(mock, "loginWait").mockImplementation(() => new Promise((ok) => { approve = ok; }));
    render(<DialogHost />);
    openLogin();
    await screen.findByText("WDJB-MJHT");
    await userEvent.click(screen.getByRole("button", { name: "취소" }));
    await act(async () => approve({ account: TUNA, profile: "u1", login: "tuna", expired: false, anonRepos: 0, epoch: 9 }));
    expect(account()).toBeNull();
    expect(useUi.getState().flash).toBeNull();
  });

  it("목록을 다시 읽는 중에 닫고 다른 창을 열면 그 창은 닫히지 않고 알림도 없다", async () => {
    const approve = heldApproval();
    let release: () => void = () => undefined;
    const load = useLibrary.getState().load;
    render(<DialogHost />);
    openLogin();
    await screen.findByText("WDJB-MJHT");
    useLibrary.setState({ load: () => new Promise<void>((ok) => { release = ok; }) });
    await act(async () => approve());
    // 목록을 읽는 중: 승인된 세션은 이미 넣었다
    expect(account()).toEqual(TUNA);
    await userEvent.click(screen.getByRole("button", { name: "취소" }));
    act(() => useUi.getState().openDialog({ kind: "addRepo" }));
    await act(async () => release());
    useLibrary.setState({ load });
    expect(useUi.getState().dialog).toEqual({ kind: "addRepo" });
    expect(useUi.getState().flash).toBeNull();
    expect(account()).toEqual(TUNA);
  });

  it("만료 뒤 다시 시도하면 두 번째 시도의 코드와 결과만 쓰인다", async () => {
    const wait = vi.spyOn(mock, "loginWait");
    const real = mock.loginWait.bind(mock);
    wait.mockImplementationOnce(() => Promise.reject({ code: "login_timeout" }));
    let approve: (s: SessionView) => void = () => undefined;
    wait.mockImplementationOnce(() => new Promise((ok) => { approve = ok; }));
    vi.spyOn(mock, "loginStart")
      .mockResolvedValueOnce({ userCode: "AAAA-1111", verificationUri: "https://github.com/login/device", expiresIn: 900 })
      .mockResolvedValueOnce({ userCode: "BBBB-2222", verificationUri: "https://github.com/login/device", expiresIn: 900 });
    render(<DialogHost />);
    openLogin();
    await userEvent.click(await screen.findByRole("button", { name: "다시 시도" }));
    expect(await screen.findByText("BBBB-2222")).toBeInTheDocument();
    expect(screen.queryByText("AAAA-1111")).toBeNull();
    expect(account()).toBeNull();
    await act(async () => approve(await real()));
    await vi.waitFor(() => expect(useUi.getState().dialog).toBeNull());
    expect(account()).toEqual(TUNA);
  });
});

describe("requireLogin", () => {
  it("동시에 두 번 부르면 창은 하나이고 둘 다 같은 결과를 한 번씩 받는다", async () => {
    holdLogin();
    render(<DialogHost />);
    const got: unknown[] = [];
    const run = vi.fn();
    act(() => {
      void requireLogin(null, run).then((ok) => got.push(ok));
      void requireLogin(null, run).then((ok) => got.push(ok));
    });
    await screen.findByText("WDJB-MJHT");
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "취소" }));
    await vi.waitFor(() => expect(got).toEqual([false, false]));
    expect(run).not.toHaveBeenCalled();
  });

  it("로그인해 있으면 창을 띄우지 않고 바로 동작한다", async () => {
    await useSession.getState().apply(await mock.loginWait());
    const run = vi.fn();
    expect(await requireLogin(null, run)).toBe(true);
    expect(run).toHaveBeenCalledOnce();
    expect(useUi.getState().dialog).toBeNull();
  });

  it("로그인하고 끝나면 동작을 이어 간다", async () => {
    render(<DialogHost />);
    const run = vi.fn();
    let result: unknown = "pending";
    void act(() => { void requireLogin(null, run).then((ok) => { result = ok; }); });
    await vi.waitFor(() => expect(result).toBe(true));
    expect(run).toHaveBeenCalledOnce();
    expect(account()).toEqual(TUNA);
  });

  it("취소하면 false이고 동작하지 않는다", async () => {
    holdLogin();
    render(<DialogHost />);
    const run = vi.fn();
    let result: unknown = "pending";
    act(() => { void requireLogin(null, run).then((ok) => { result = ok; }); });
    await screen.findByText("WDJB-MJHT");
    expect(result).toBe("pending");
    await userEvent.click(screen.getByRole("button", { name: "취소" }));
    await vi.waitFor(() => expect(result).toBe(false));
    expect(run).not.toHaveBeenCalled();
  });

  it("back을 주면 그 창 위에 띄우고, 로그인하면 그 창으로 돌아가 동작한다", async () => {
    render(<DialogHost />);
    const run = vi.fn();
    let result: unknown = "pending";
    act(() => useUi.getState().openDialog({ kind: "addRepo" }));
    act(() => { void requireLogin(null, run, { kind: "addRepo" }).then((ok) => { result = ok; }); });
    await vi.waitFor(() => expect(result).toBe(true));
    expect(useUi.getState().dialog).toEqual({ kind: "addRepo" });
    expect(run).toHaveBeenCalledOnce();
  });
});

describe("로그아웃 동작", () => {
  it("로그인과 로그아웃 동작은 상태에 따라 한쪽만 켜진다", async () => {
    const { actionById, currentContext } = await import("../actions/registry");
    const on = (id: "account.login" | "account.logout"): boolean => actionById(id).enabled(currentContext());
    expect([on("account.login"), on("account.logout")]).toEqual([true, false]);
    await act(async () => useSession.getState().apply(await mock.loginWait()));
    expect([on("account.login"), on("account.logout")]).toEqual([false, true]);
  });
});

describe("계정 표시", () => {
  it("세션을 읽기 전에는 아무것도 보이지 않는다", () => {
    useSession.setState(session0, true);
    render(<AccountBadge />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("로그아웃 상태에서는 로그인, 누르면 로그인 창", async () => {
    holdLogin();
    render(<><AccountBadge /><DialogHost /></>);
    await userEvent.click(screen.getByRole("button", { name: "로그인" }));
    expect(useUi.getState().dialog).toEqual({ kind: "login" });
    await screen.findByText("WDJB-MJHT");
  });

  it("로그인하면 로그인명이 보이고 누르면 로그아웃 메뉴가 열린다", async () => {
    await useSession.getState().apply(await mock.loginWait());
    render(<><AccountBadge /><DialogHost /></>);
    await userEvent.click(screen.getByRole("button", { name: "tuna" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "로그아웃" }));
    await vi.waitFor(() => expect(useUi.getState().dialog?.kind).toBe("logout"));
    expect(screen.getByRole("dialog", { name: "로그아웃" })).toBeInTheDocument();
  });

  it("로그인이 만료되면 다시 로그인해 달라고 보이고, 서랍의 저장소는 그대로 보인다", async () => {
    await useSession.getState().apply(await mock.loginWait());
    const repos = useLibrary.getState().repos;
    const s = useSession.getState().session!;
    await act(async () => useSession.getState().apply({ ...s, account: null, expired: true }));
    holdLogin();
    render(<><AccountBadge /><DialogHost /></>);
    expect(useLibrary.getState().repos).toBe(repos);
    await userEvent.click(screen.getByRole("button", { name: "다시 로그인해 주세요" }));
    expect(useUi.getState().dialog).toEqual({ kind: "login" });
  });
});

describe("로그인 창의 시작과 취소", () => {
  it("시작이 곧바로 login_denied로 거절되면 한 번 더 시작한다", async () => {
    holdLogin();
    const start = vi.spyOn(mock, "loginStart");
    mock.failNext("loginStart", { code: "login_denied" });
    render(<DialogHost />);
    openLogin();
    expect(await screen.findByText("WDJB-MJHT")).toBeInTheDocument();
    expect(start).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("로그인을 취소했습니다")).toBeNull();
  });

  it("두 번 다 거절되면 더 시작하지 않고 오류를 보인다", async () => {
    const start = vi.spyOn(mock, "loginStart").mockRejectedValue({ code: "login_denied" });
    render(<DialogHost />);
    openLogin();
    expect(await screen.findByText("로그인을 취소했습니다")).toBeInTheDocument();
    expect(start).toHaveBeenCalledTimes(2);
  });

  it("인터넷 오류로 기다림이 끝나면 다시 시도 단추가 나온다", async () => {
    vi.spyOn(mock, "loginWait").mockRejectedValue({ code: "network" });
    render(<DialogHost />);
    openLogin();
    expect(await screen.findByRole("button", { name: "다시 시도" })).toBeInTheDocument();
  });

  it("기다리다 닫으면 계정을 다시 읽어 그 사이 저장된 승인을 보인다", async () => {
    holdLogin();
    render(<DialogHost />);
    openLogin();
    await screen.findByText("WDJB-MJHT");
    mock.signIn(TUNA);
    await userEvent.click(screen.getByRole("button", { name: "취소" }));
    await vi.waitFor(() => expect(account()).toEqual(TUNA));
  });
});
