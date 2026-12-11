import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMock, setApiForTests, type DrawerSummary, type MockApi } from "../api";
import { DialogHost } from "../actions/DialogHost";
import { runAction } from "../actions/registry";
import { useLibrary } from "../state/library";
import { account, useSession } from "../state/session";
import { startUp } from "../state/startup";
import { useTabs } from "../state/tabs";
import { useUi } from "../state/ui";

const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const tabs0 = useTabs.getState();
const session0 = useSession.getState();
let mock: MockApi;

const summaryOf = (s: Partial<DrawerSummary>): DrawerSummary => ({ repos: 0, dirtyBranches: 0, unpublishedBranches: 0, unlinkedRepos: 0, ...s });

beforeEach(async () => {
  mock = createMock();
  setApiForTests(mock);
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  useTabs.setState(tabs0, true);
  useSession.setState(session0, true);
  await startUp();
  await useSession.getState().apply(await mock.loginWait());
});
afterEach(() => vi.restoreAllMocks());

/** 로그아웃 동작으로 창을 연다 */
async function openLogout(): Promise<HTMLElement> {
  render(<DialogHost />);
  await act(async () => { await runAction("account.logout"); });
  return screen.getByRole("dialog", { name: "로그아웃" });
}

describe("로그아웃 창", () => {
  it("남겨 두기가 기본이고 logout(false)를 부른다", async () => {
    const logout = vi.spyOn(mock, "logout");
    const dialog = await openLogout();
    expect(within(dialog).getByRole("radio", { name: "이 컴퓨터에 남겨 두기" })).toBeChecked();
    expect(within(dialog).getByRole("radio", { name: "이 컴퓨터에서 지우기" })).not.toBeChecked();
    expect(within(dialog).getByText("tuna 계정으로 다시 로그인하면 그대로 돌아옵니다. 게시하지 않은 변경도 남습니다.")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "로그아웃" }));
    await vi.waitFor(() => expect(useUi.getState().dialog).toBeNull());
    expect(logout).toHaveBeenCalledExactlyOnceWith(false);
    expect(account()).toBeNull();
    expect(useSession.getState().session?.profile).toBe("anon");
    // 화면이 로그인 안 함 서랍으로 바뀌었다
    expect(useLibrary.getState().repos.map((r) => r.key)).toEqual(["someone/샘플"]);
  });

  it("지우기는 사라지는 것을 센 수로 보여 준다", async () => {
    vi.spyOn(mock, "drawerSummary").mockResolvedValue(summaryOf({ repos: 4, dirtyBranches: 2, unpublishedBranches: 1, unlinkedRepos: 1 }));
    const logout = vi.spyOn(mock, "logout");
    const dialog = await openLogout();
    expect(within(dialog).queryByRole("list")).toBeNull();
    await userEvent.click(within(dialog).getByRole("radio", { name: "이 컴퓨터에서 지우기" }));
    expect(within(dialog).getByText("원격 저장소에 올린 것은 남습니다. 이 컴퓨터에서 사라지는 것:")).toBeInTheDocument();
    expect(within(within(dialog).getByRole("list")).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "게시하지 않은 변경이 있는 브랜치 2개",
      "한 번도 게시하지 않은 브랜치 1개",
      "원격 저장소에 올리지 않은 저장소 1개",
    ]);
    // 지우기를 고르면 단추가 하는 일을 그대로 말한다
    expect(within(dialog).queryByRole("button", { name: "로그아웃" })).toBeNull();
    await userEvent.click(within(dialog).getByRole("button", { name: "지우고 로그아웃" }));
    await vi.waitFor(() => expect(useUi.getState().dialog).toBeNull());
    expect(logout).toHaveBeenCalledExactlyOnceWith(true);
    expect(account()).toBeNull();
  });

  it("사라질 것이 없으면 목록을 보여 주지 않는다", async () => {
    vi.spyOn(mock, "drawerSummary").mockResolvedValue(summaryOf({ repos: 2 }));
    const dialog = await openLogout();
    await userEvent.click(within(dialog).getByRole("radio", { name: "이 컴퓨터에서 지우기" }));
    expect(within(dialog).queryByRole("list")).toBeNull();
    expect(within(dialog).queryByText("원격 저장소에 올린 것은 남습니다. 이 컴퓨터에서 사라지는 것:")).toBeNull();
    expect(within(dialog).getByText("원격 저장소에 올린 것은 남습니다. 이 컴퓨터에만 있는 것은 없습니다.")).toBeInTheDocument();
  });

  it("셀 수 없는 것만 보인다: 0인 줄은 빼고 센 줄만", async () => {
    vi.spyOn(mock, "drawerSummary").mockResolvedValue(summaryOf({ repos: 2, unlinkedRepos: 2 }));
    const dialog = await openLogout();
    await userEvent.click(within(dialog).getByRole("radio", { name: "이 컴퓨터에서 지우기" }));
    expect(within(within(dialog).getByRole("list")).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["원격 저장소에 올리지 않은 저장소 2개"]);
  });

  it("drawer_busy면 로그아웃은 된 것으로 두고 알린다", async () => {
    mock.failAfterNext("logout", { code: "drawer_busy" });
    const dialog = await openLogout();
    await userEvent.click(within(dialog).getByRole("radio", { name: "이 컴퓨터에서 지우기" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "지우고 로그아웃" }));
    await vi.waitFor(() => expect(useUi.getState().dialog).toBeNull());
    expect(account()).toBeNull();
    expect(useSession.getState().session?.profile).toBe("anon");
    expect(useUi.getState().flash).toBe(
      "로그아웃했습니다. 이 계정의 자료를 쓰는 중이라 이 컴퓨터에서 지우지는 못했습니다. 지우려면 다시 로그인한 뒤 로그아웃하며 '이 컴퓨터에서 지우기'를 골라 주세요",
    );
  });

  it("로그아웃이 실패하고 아직 로그인 상태이면 오류를 보이고 창을 닫지 않는다", async () => {
    mock.failNext("logout", { code: "internal", detail: "x" });
    const dialog = await openLogout();
    await userEvent.click(within(dialog).getByRole("button", { name: "로그아웃" }));
    expect(await within(dialog).findByRole("alert")).not.toBeEmptyDOMElement();
    expect(useUi.getState().dialog?.kind).toBe("logout");
    expect(account()).toEqual({ login: "tuna", id: 1 });
  });

  it("로그아웃이 오류를 내도 백엔드가 이미 로그아웃했으면 로그아웃된 것으로 닫는다", async () => {
    mock.failAfterNext("logout", { code: "internal", detail: "keychain" });
    const dialog = await openLogout();
    await userEvent.click(within(dialog).getByRole("button", { name: "로그아웃" }));
    await vi.waitFor(() => expect(useUi.getState().dialog).toBeNull());
    expect(account()).toBeNull();
  });

  it("취소하면 로그인한 채로 남는다", async () => {
    const logout = vi.spyOn(mock, "logout");
    const dialog = await openLogout();
    await userEvent.click(within(dialog).getByRole("button", { name: "취소" }));
    expect(useUi.getState().dialog).toBeNull();
    expect(logout).not.toHaveBeenCalled();
    expect(account()).toEqual({ login: "tuna", id: 1 });
  });

  it("요약을 읽지 못했으면 지우기에서 확인하지 못했다고 알린다", async () => {
    mock.failNext("drawerSummary", { code: "internal", detail: "x" });
    const dialog = await openLogout();
    await userEvent.click(within(dialog).getByRole("radio", { name: "이 컴퓨터에서 지우기" }));
    expect(within(dialog).getByText("원격 저장소에 올린 것은 남습니다. 이 컴퓨터에서 사라지는 것을 확인하지 못했습니다.")).toBeInTheDocument();
    expect(within(dialog).queryByRole("list")).toBeNull();
  });

  it("요약을 읽지 못해도 창은 열리고 남겨 두기로 로그아웃할 수 있다", async () => {
    mock.failNext("drawerSummary", { code: "internal", detail: "x" });
    const dialog = await openLogout();
    await userEvent.click(within(dialog).getByRole("button", { name: "로그아웃" }));
    await vi.waitFor(() => expect(useUi.getState().dialog).toBeNull());
    expect(account()).toBeNull();
  });
});
