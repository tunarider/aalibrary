import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMock, setApiForTests, type BranchInfo, type MockApi } from "../api";
import { finishLoginFlow } from "../account/requireLogin";
import { useBranches } from "../state/branches";
import { useLibrary } from "../state/library";
import { useSession } from "../state/session";
import { useUi } from "../state/ui";
import { accountWorld, signedIn } from "../test/worlds";
import { BranchButton } from "./BranchButton";
import { BranchMenu, BranchMenuHost, canDeleteBranch, useBranchMenu } from "./BranchMenu";
import { askDeleteBranch, ConfirmDeleteBranchDialog } from "./confirmDialogs";
import { switchBranch } from "./switchBranch";

vi.mock("./switchBranch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./switchBranch")>()),
  switchBranch: vi.fn(async () => true),
}));

const KEY = "club/공용-1관";
const ui0 = useUi.getState();
const session0 = useSession.getState();
const lib0 = useLibrary.getState();
let mock: MockApi;
const switched = vi.mocked(switchBranch);

const row = (over: Partial<BranchInfo>): BranchInfo => ({
  name: "x", isDefault: false, mine: false, editable: false, place: "fork", published: true, gone: false,
  replaced: false, pending: 0, behind: 0, proposal: null, ...over,
});
const LIST: BranchInfo[] = [
  row({ name: "main", isDefault: true }),
  row({ name: "오타-정리", mine: true, editable: true, pending: 1, proposal: { number: 12, state: "open", url: "u", reply: null } }),
  row({ name: "새-캐릭터", mine: true, editable: true, published: false }),
  row({ name: "지워진", mine: true, editable: true, published: false, gone: true }),
  row({ name: "v2-정리", behind: 3 }),
  row({ name: "바뀐", mine: true, replaced: true }),
];

beforeEach(async () => {
  mock = createMock(accountWorld());
  setApiForTests(mock);
  useUi.setState(ui0, true);
  useSession.setState(session0, true);
  useLibrary.setState(lib0, true);
  useBranches.setState({ byRepo: {} });
  useBranchMenu.setState({ open: null });
  switched.mockReset();
  switched.mockResolvedValue(true);
  vi.spyOn(mock, "branches").mockResolvedValue(LIST);
  await useLibrary.getState().load();
});

const onClose = vi.fn();
async function openMenu() {
  onClose.mockReset();
  render(<BranchMenu repoKey={KEY} x={10} y={10} onClose={onClose} />);
  await screen.findByRole("menuitemradio", { name: /^main/ });
}
const item = (name: string) => screen.getByRole("menuitemradio", { name: new RegExp(`^${name}`) });

describe("BranchMenu", () => {
  it("기본, 읽기만 됨, 이 컴퓨터에만 있음, 뒤처짐, 제안의 상태를 줄마다 보여 준다", async () => {
    await openMenu();
    expect(screen.getByRole("menu", { name: "브랜치" })).toBeInTheDocument();
    expect(item("main")).toHaveAttribute("aria-checked", "true");
    expect(within(item("main")).getByText("기본")).toBeInTheDocument();
    expect(within(item("main")).getByText("읽기만 됨")).toBeInTheDocument();
    expect(within(item("오타-정리")).getByText("변경 1건")).toBeInTheDocument();
    expect(within(item("오타-정리")).getByText("제안 기다리는 중")).toBeInTheDocument();
    expect(within(item("오타-정리")).queryByText("읽기만 됨")).toBeNull();
    expect(item("오타-정리")).toHaveAttribute("aria-checked", "false");
    expect(within(item("새-캐릭터")).getByText("이 컴퓨터에만 있음")).toBeInTheDocument();
    expect(within(item("지워진")).getByText("원격 저장소에서 지워짐")).toBeInTheDocument();
    expect(within(item("지워진")).queryByText("이 컴퓨터에만 있음")).toBeNull();
    expect(within(item("v2-정리")).getByText("기본 브랜치보다 3번 뒤처짐")).toBeInTheDocument();
    expect(within(item("v2-정리")).getByText("읽기만 됨")).toBeInTheDocument();
    expect(within(item("바뀐")).getByText("원본이 통째로 바뀌었습니다")).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "새 브랜치…" })).toBeInTheDocument();
    // 메뉴를 열 때 목록을 읽는다
    expect(mock.branches).toHaveBeenCalledWith(KEY);
  });

  it("브랜치를 고르면 switchBranch를 부르고 닫힌다", async () => {
    await openMenu();
    await userEvent.click(item("새-캐릭터"));
    expect(switched).toHaveBeenCalledWith(KEY, "새-캐릭터");
    expect(onClose).toHaveBeenCalled();
  });

  it("지금 브랜치를 고르면 아무것도 하지 않고 닫힌다", async () => {
    await openMenu();
    await userEvent.click(item("main"));
    expect(switched).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it("화살표와 Enter로 고를 수 있고 Esc로 닫힌다", async () => {
    await openMenu();
    // 열리면 지금 브랜치에 초점이 있다
    expect(item("main")).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    expect(item("오타-정리")).toHaveFocus();
    await userEvent.keyboard("{ArrowUp}{ArrowUp}");
    // 맨 위에서 위로 가면 맨 아래(새 브랜치…)
    expect(screen.getByRole("menuitem", { name: "새 브랜치…" })).toHaveFocus();
    await userEvent.keyboard("{Home}{ArrowDown}{ArrowDown}{Enter}");
    expect(switched).toHaveBeenCalledWith(KEY, "새-캐릭터");
    onClose.mockReset();
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalled();
  });

  it("Esc로 닫으면 아무것도 바꾸지 않는다", async () => {
    await openMenu();
    await userEvent.keyboard("{ArrowDown}{Escape}");
    expect(onClose).toHaveBeenCalled();
    expect(switched).not.toHaveBeenCalled();
  });

  it("새 브랜치…는 새 브랜치 창을 연다", async () => {
    await openMenu();
    await userEvent.click(screen.getByRole("menuitem", { name: "새 브랜치…" }));
    expect(useUi.getState().dialog).toEqual({ kind: "newBranch", repoKey: KEY, moveChanges: false });
    expect(onClose).toHaveBeenCalled();
  });

  it("이 컴퓨터에만 있는 다른 브랜치는 지울 수 있다. 변경이 있으면 확인을 받는다", async () => {
    await openMenu();
    expect(screen.queryByRole("button", { name: "브랜치 지우기: main" })).toBeNull();
    expect(screen.queryByRole("button", { name: "브랜치 지우기: v2-정리" })).toBeNull();
    const del = vi.spyOn(mock, "deleteBranch").mockResolvedValue();
    await userEvent.click(screen.getByRole("button", { name: "브랜치 지우기: 새-캐릭터" }));
    await vi.waitFor(() => expect(del).toHaveBeenCalledWith(KEY, "새-캐릭터"));
    expect(switched).not.toHaveBeenCalled();
  });

  it("올라간 내 브랜치도 지우기를 보이고, 남의 브랜치와 기본, 지금 브랜치에는 보이지 않는다", async () => {
    await openMenu();
    expect(screen.getByRole("button", { name: "브랜치 지우기: 오타-정리" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "브랜치 지우기: v2-정리" })).toBeNull();
    expect(screen.queryByRole("button", { name: "브랜치 지우기: main" })).toBeNull();
    const mine = row({ name: "내", mine: true });
    expect(canDeleteBranch(mine, "main")).toBe(true);
    expect(canDeleteBranch(mine, "내")).toBe(false);
    expect(canDeleteBranch(row({ name: "main", isDefault: true }), "x")).toBe(false);
  });

  it("올라간 브랜치는 변경도 제안도 없어도 확인을 받고, 지우기 전에는 지우지 않는다", async () => {
    await openMenu();
    const del = vi.spyOn(mock, "deleteBranch").mockResolvedValue();
    await userEvent.click(screen.getByRole("button", { name: "브랜치 지우기: 오타-정리" }));
    expect(useUi.getState().dialog).toEqual({
      kind: "confirmDeleteBranch", repoKey: KEY, name: "오타-정리", pending: 1, published: true, proposal: true,
    });
    expect(del).not.toHaveBeenCalled();
  });

  it("올라간 브랜치를 변경이 없고 제안도 없어도 확인 창으로 묻는다", () => {
    askDeleteBranch(KEY, row({ name: "깨끗", mine: true }));
    expect(useUi.getState().dialog).toEqual({ kind: "confirmDeleteBranch", repoKey: KEY, name: "깨끗", pending: 0, published: true, proposal: false });
  });

  it("목록을 읽지 못하면 오류를 보이고 새 브랜치…는 남는다", async () => {
    vi.mocked(mock.branches).mockRejectedValueOnce({ code: "network" });
    render(<BranchMenu repoKey={KEY} x={10} y={10} onClose={onClose} />);
    expect(await screen.findByText("인터넷에 연결할 수 없습니다")).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "새 브랜치…" })).toBeInTheDocument();
  });
});

describe("올라간 브랜치 지우기 확인", () => {
  const dialog = (over: Partial<{ pending: number; proposal: boolean }> = {}) =>
    render(<ConfirmDeleteBranchDialog repoKey={KEY} name="오타-정리" pending={over.pending ?? 0} proposal={over.proposal ?? false} published onClose={vi.fn()} />);

  it("GitHub에서도 지워진다는 것, 사라지는 변경 수, 닫히는 제안을 적는다", () => {
    dialog({ pending: 2, proposal: true });
    const d = screen.getByRole("dialog", { name: "브랜치 지우기" });
    expect(d).toHaveTextContent("브랜치 '오타-정리'를 원격 저장소와 이 컴퓨터에서 모두 지웁니다. 되돌릴 수 없습니다");
    expect(d).toHaveTextContent("게시하지 않은 변경 2건이 사라집니다");
    expect(d).toHaveTextContent("이 브랜치로 보낸 제안이 닫힙니다");
    expect(screen.getByRole("button", { name: "원격 저장소에서도 지우기" })).toBeInTheDocument();
  });

  it("변경도 제안도 없으면 그 줄은 적지 않는다", () => {
    dialog();
    expect(screen.getByRole("dialog")).not.toHaveTextContent("사라집니다");
    expect(screen.getByRole("dialog")).not.toHaveTextContent("제안이 닫힙니다");
  });

  it("로그인해 있으면 확인하고 지운다", async () => {
    await signedIn(mock);
    const del = vi.spyOn(mock, "deleteBranch").mockResolvedValue();
    dialog();
    await userEvent.click(screen.getByRole("button", { name: "원격 저장소에서도 지우기" }));
    await vi.waitFor(() => expect(del).toHaveBeenCalledWith(KEY, "오타-정리"));
  });

  it("로그인하지 않았으면 로그인을 먼저 묻고 지우지 않는다", async () => {
    const del = vi.spyOn(mock, "deleteBranch").mockResolvedValue();
    dialog();
    await userEvent.click(screen.getByRole("button", { name: "원격 저장소에서도 지우기" }));
    await vi.waitFor(() => expect(useUi.getState().dialog?.kind).toBe("login"));
    expect(useUi.getState().dialog).toMatchObject({ back: { kind: "confirmDeleteBranch", name: "오타-정리", published: true } });
    expect(del).not.toHaveBeenCalled();
  });

  it("로그인하는 사이 브랜치가 바뀌었으면 지우지 않고 알린다", async () => {
    const del = vi.spyOn(mock, "deleteBranch").mockResolvedValue();
    dialog({ pending: 1, proposal: true });
    await userEvent.click(screen.getByRole("button", { name: "원격 저장소에서도 지우기" }));
    await vi.waitFor(() => expect(useUi.getState().dialog?.kind).toBe("login"));
    // 로그인 창이 끝난 것으로 한다: 로그인하는 사이 그 브랜치의 변경이 늘었다
    vi.spyOn(mock, "branches").mockResolvedValue(LIST.map((b) => (b.name === "오타-정리" ? { ...b, pending: 5 } : b)));
    await signedIn(mock);
    finishLoginFlow(true);
    act(() => useUi.getState().closeDialog());
    await vi.waitFor(() => expect(useUi.getState().flash).toContain("그 사이 브랜치가 바뀌어 지우지 않았습니다"), { timeout: 4000 });
    expect(del).not.toHaveBeenCalled();
  });
});

describe("BranchButton", () => {
  it("지금 브랜치 이름을 보이고, 누르면 그 저장소의 브랜치 메뉴가 열린다", async () => {
    render(<><BranchButton repoKey={KEY} /><BranchMenuHost /></>);
    const button = screen.getByRole("button", { name: "브랜치: main" });
    expect(button).toHaveTextContent("main");
    expect(button).toHaveAttribute("aria-haspopup", "menu");
    await userEvent.click(button);
    expect(await screen.findByRole("menu", { name: "브랜치" })).toBeInTheDocument();
    expect(useBranchMenu.getState().open?.repoKey).toBe(KEY);
    act(() => useBranchMenu.getState().close());
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
