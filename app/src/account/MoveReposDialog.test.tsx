import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMock, setApiForTests, type MockApi } from "../api";
import { DialogHost } from "../actions/DialogHost";
import { useLibrary } from "../state/library";
import { account, useSession } from "../state/session";
import { startUp } from "../state/startup";
import { useTabs } from "../state/tabs";
import { useUi } from "../state/ui";
import { currentDrawer } from "../state/drawer";
import { requireLogin } from "./requireLogin";

const SAMPLE = "someone/샘플";
const OTHER = "kim/collection";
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
  await startUp();
});
afterEach(() => vi.restoreAllMocks());

const keys = (): string[] => useLibrary.getState().repos.map((r) => r.key);
const openLogin = (): void => act(() => useUi.getState().openDialog({ kind: "login" }));
const moveDialog = (): Promise<HTMLElement> => screen.findByRole("dialog", { name: "저장소 옮기기" });

describe("로그인 뒤 옮기기", () => {
  it("로그인한 뒤 로그인 안 함 서랍에 저장소가 있으면 묻는다", async () => {
    await useLibrary.getState().subscribe(OTHER);
    const move = vi.spyOn(mock, "moveAnonRepos");
    render(<DialogHost />);
    openLogin();
    const dialog = await moveDialog();
    expect(account()).toEqual({ login: "tuna", id: 1 });
    expect(within(dialog).getByText("로그인하지 않고 쓰던 저장소 2개를 이 계정으로 옮길까요?")).toBeInTheDocument();
    expect(keys()).not.toContain(OTHER);
    await userEvent.click(within(dialog).getByRole("button", { name: "옮기기" }));
    await vi.waitFor(() => expect(useUi.getState().dialog).toBeNull());
    expect(move).toHaveBeenCalledExactlyOnceWith(null);
    // 옮긴 저장소가 계정의 목록에 보이고, 이미 있던 저장소에는 합쳤다고 알린다
    expect(keys()).toContain(OTHER);
    expect(useUi.getState().flash).toBe(`이미 있는 저장소에 브랜치로 합쳤습니다: ${SAMPLE}`);
  });

  it("합치며 이름이 바뀐 브랜치를 알린다", async () => {
    vi.spyOn(mock, "moveAnonRepos").mockResolvedValue({
      moved: [], merged: [{ key: SAMPLE, branches: [{ from: "갈래", to: "갈래-로그인전" }, { from: "v3", to: "v3-로그인전" }] }],
    });
    render(<DialogHost />);
    openLogin();
    await userEvent.click(within(await moveDialog()).getByRole("button", { name: "옮기기" }));
    await vi.waitFor(() => expect(useUi.getState().dialog).toBeNull());
    expect(useUi.getState().flash).toBe(`이미 있는 저장소에 브랜치로 합쳤습니다: ${SAMPLE} (갈래 → 갈래-로그인전, v3 → v3-로그인전)`);
  });

  it("합친 것이 없으면 옮긴 수를 알린다", async () => {
    vi.spyOn(mock, "moveAnonRepos").mockResolvedValue({ moved: [SAMPLE], merged: [] });
    render(<DialogHost />);
    openLogin();
    await userEvent.click(within(await moveDialog()).getByRole("button", { name: "옮기기" }));
    await vi.waitFor(() => expect(useUi.getState().dialog).toBeNull());
    expect(useUi.getState().flash).toBe("저장소 1개를 옮겼습니다");
  });

  it("옮기지 않기를 고르면 옮기지 않고 로그인은 남는다", async () => {
    const move = vi.spyOn(mock, "moveAnonRepos");
    render(<DialogHost />);
    openLogin();
    await userEvent.click(within(await moveDialog()).getByRole("button", { name: "옮기지 않기" }));
    expect(useUi.getState().dialog).toBeNull();
    expect(move).not.toHaveBeenCalled();
    expect(account()).not.toBeNull();
  });

  it("로그인 안 함 서랍이 비어 있으면 묻지 않는다", async () => {
    await useSession.getState().apply(await mock.loginWait());
    await mock.moveAnonRepos(null);
    await useSession.getState().apply(await mock.logout(false));
    expect(keys()).toEqual([]);
    render(<DialogHost />);
    openLogin();
    await vi.waitFor(() => expect(useUi.getState().dialog).toBeNull());
    expect(account()).not.toBeNull();
  });

  it("옮기다 실패하면 창을 닫지 않고 오류를 보인다", async () => {
    mock.failNext("moveAnonRepos", { code: "internal", detail: "x" });
    render(<DialogHost />);
    openLogin();
    const dialog = await moveDialog();
    await userEvent.click(within(dialog).getByRole("button", { name: "옮기기" }));
    expect(await within(dialog).findByRole("alert")).not.toBeEmptyDOMElement();
    expect(useUi.getState().dialog?.kind).toBe("moveRepos");
  });
});

describe("동작에서 시작한 로그인", () => {
  it("동작에서 시작한 로그인은 그 저장소를 옮기고 동작을 이어 간다", async () => {
    await useLibrary.getState().subscribe(OTHER);
    const move = vi.spyOn(mock, "moveAnonRepos");
    const run = vi.fn(async () => {
      // 이어 가는 동작은 옮긴 뒤의 계정 서랍에서 돈다
      expect(account()).toEqual({ login: "tuna", id: 1 });
      expect(keys()).toContain(OTHER);
    });
    render(<DialogHost />);
    // 로그인 안 함 서랍에서 시작한다: 계정 서랍으로 바뀌어도 이것은 옮기기 흐름이라 동작을 잇는다
    expect(useSession.getState().session?.profile).toBe("anon");
    const before = currentDrawer();
    let done: boolean | undefined;
    act(() => void requireLogin(OTHER, run).then((ok) => { done = ok; }));
    const dialog = await moveDialog();
    expect(currentDrawer()).not.toBe(before);
    expect(within(dialog).getByText("이 저장소를 계정으로 옮깁니다. 다른 저장소 1개도 함께 옮길까요?")).toBeInTheDocument();
    expect(run).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole("button", { name: "이 저장소만 옮기기" }));
    await vi.waitFor(() => expect(done).toBe(true));
    expect(move).toHaveBeenCalledExactlyOnceWith([OTHER]);
    expect(run).toHaveBeenCalledOnce();
    // 다른 저장소는 로그인 안 함 서랍에 남았다
    expect((await mock.account()).anonRepos).toBe(1);
  });

  it("그 저장소가 계정에 이미 있어 합쳤으면 동작을 멈추고 그렇게 알린다", async () => {
    // 합친 저장소는 계정 서랍의 지금 브랜치를 그대로 쓴다: 창이 보여 준 브랜치와 다를 수 있다
    const run = vi.fn();
    render(<DialogHost />);
    let done: boolean | undefined;
    act(() => void requireLogin(SAMPLE, run).then((ok) => { done = ok; }));
    await userEvent.click(within(await moveDialog()).getByRole("button", { name: "옮기기" }));
    await vi.waitFor(() => expect(done).toBe(false));
    expect(run).not.toHaveBeenCalled();
    expect(account()).not.toBeNull();
    expect(useUi.getState().flash).toBe(
      `이미 있는 저장소에 브랜치로 합쳤습니다: ${SAMPLE}. 이 계정에 이미 있던 저장소라 하려던 일은 하지 않았습니다. 보고 있는 브랜치를 확인한 뒤 다시 해 주세요`,
    );
  });

  it("모두 옮기기는 전부 옮기고 동작을 이어 간다", async () => {
    await useLibrary.getState().subscribe(OTHER);
    const move = vi.spyOn(mock, "moveAnonRepos");
    const run = vi.fn();
    render(<DialogHost />);
    let done: boolean | undefined;
    act(() => void requireLogin(OTHER, run).then((ok) => { done = ok; }));
    await userEvent.click(within(await moveDialog()).getByRole("button", { name: "모두 옮기기" }));
    await vi.waitFor(() => expect(done).toBe(true));
    expect(move).toHaveBeenCalledExactlyOnceWith(null);
    expect(run).toHaveBeenCalledOnce();
    expect(keys()).toContain(OTHER);
  });

  it("다른 저장소가 없으면 그 저장소만 옮길지 묻는다", async () => {
    const run = vi.fn();
    render(<DialogHost />);
    act(() => void requireLogin(SAMPLE, run));
    const dialog = await moveDialog();
    expect(within(dialog).getByText("이 저장소를 계정으로 옮깁니다.")).toBeInTheDocument();
    expect(within(dialog).getAllByRole("button").map((b) => b.textContent)).toEqual(["취소", "옮기기"]);
  });

  it("취소하면 동작을 하지 않는다", async () => {
    const move = vi.spyOn(mock, "moveAnonRepos");
    const run = vi.fn();
    render(<DialogHost />);
    let done: boolean | undefined;
    act(() => void requireLogin(SAMPLE, run).then((ok) => { done = ok; }));
    await userEvent.click(within(await moveDialog()).getByRole("button", { name: "취소" }));
    await vi.waitFor(() => expect(done).toBe(false));
    expect(run).not.toHaveBeenCalled();
    expect(move).not.toHaveBeenCalled();
    // 로그인은 된 채로 남는다
    expect(account()).not.toBeNull();
  });

  it("로그인 창을 취소하면 동작을 하지 않는다", async () => {
    vi.spyOn(mock, "loginWait").mockImplementation(() => new Promise(() => undefined));
    const run = vi.fn();
    render(<DialogHost />);
    let done: boolean | undefined;
    act(() => void requireLogin(SAMPLE, run).then((ok) => { done = ok; }));
    await screen.findByText("WDJB-MJHT");
    await userEvent.click(screen.getByRole("button", { name: "취소" }));
    await vi.waitFor(() => expect(done).toBe(false));
    expect(run).not.toHaveBeenCalled();
  });

  it("이미 로그인해 있으면 창 없이 동작한다", async () => {
    await useSession.getState().apply(await mock.loginWait());
    const run = vi.fn();
    expect(await requireLogin(SAMPLE, run)).toBe(true);
    expect(run).toHaveBeenCalledOnce();
    expect(useUi.getState().dialog).toBeNull();
  });
});
