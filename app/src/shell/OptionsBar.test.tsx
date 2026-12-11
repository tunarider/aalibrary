import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DialogHost } from "../actions/DialogHost";
import { useSent } from "../state/sent";
import { useSession } from "../state/session";
import { createMock, setApiForTests, type RepoInfo } from "../api";
import type { ActionId } from "../actions/registry";
import { accountWorld, signedIn } from "../test/worlds";
import { useLibrary } from "../state/library";
import { useTabs } from "../state/tabs";
import { useUi } from "../state/ui";
import { useEdits } from "../state/edits";
import { DEFAULT_ACCOUNT } from "../api/mockDrawers";
import { OptionsBar, toolbarActions } from "./OptionsBar";

const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const tabs0 = useTabs.getState();
const edits0 = useEdits.getState();
const sent0 = useSent.getState();
const session0 = useSession.getState();

beforeEach(async () => {
  setApiForTests(createMock(accountWorld()));
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  useTabs.setState(tabs0, true);
  useEdits.setState(edits0, true);
  await useLibrary.getState().load();
});

const show = (repoKey: string) => {
  act(() => useTabs.getState().pin({ kind: "bundle", repoKey, id: "b1" }));
  render(<OptionsBar tabKind="bundle" />);
};

describe("OptionsBar의 고치기 단추", () => {
  it("고칠 수 있는 묶음 탭에서는 AA 추가와 구획 추가가 보인다", () => {
    show("@local/sample00001");
    expect(screen.getByRole("button", { name: "AA 추가" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "구획 추가" })).toBeInTheDocument();
  });

  it("구독 저장소의 묶음 탭에서는 자리를 지킨 채 꺼져 있다", () => {
    show("someone/샘플");
    expect(screen.getByRole("button", { name: "AA 추가" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "구획 추가" })).toBeDisabled();
  });
});

describe("도구 모음의 아이콘 단추", () => {
  const LOCAL = "@local/sample00001";
  const names = () => within(screen.getByRole("toolbar", { name: "도구 모음" })).getAllByRole("button").map((b) => b.getAttribute("aria-label")!.replace(/ \(.*\)$/, ""));

  it("무엇을 고르든 같은 단추가 같은 차례로 있다", () => {
    render(<OptionsBar />);
    const before = names();
    expect(before).toEqual([
      "실행 취소", "다시 실행", "새 저장소 만들기", "저장소 주소 등록", "이 저장소 새로고침", "새 폴더", "새 묶음", "AA 추가", "구획 추가",
      "복사", "잘라내기", "붙여넣기", "이름 바꾸기", "삭제", "MLT 가져오기", "MLT로 내보내기",
    ]);
    act(() => useUi.getState().select({ repoKey: LOCAL, kind: "repo", id: LOCAL }));
    expect(names()).toEqual(before);
  });

  it("고른 것이 없으면 새 폴더가 꺼져 있고, 내 저장소를 고르면 켜진다. 마우스를 올리면 이름이 보인다",  () => {
    render(<OptionsBar />);
    const btn = () => screen.getByRole("button", { name: /^새 폴더/ });
    expect(btn()).toBeDisabled();
    act(() => useUi.getState().select({ repoKey: LOCAL, kind: "repo", id: LOCAL }));
    expect(btn()).toBeEnabled();
    expect(btn().getAttribute("title")).toBe(btn().getAttribute("aria-label"));
  });

  it("MLT 가져오기는 파일과 폴더를 고르는 메뉴를 연다", async () => {
    const { useContextMenu } = await import("../actions/contextMenuStore");
    act(() => useUi.getState().select({ repoKey: LOCAL, kind: "repo", id: LOCAL }));
    render(<OptionsBar />);
    await userEvent.click(screen.getByRole("button", { name: "MLT 가져오기" }));
    expect(useContextMenu.getState().open).toBe(true);
    expect(useContextMenu.getState().ids).toEqual(["mlt.importFiles", "mlt.importFolder"]);
    act(() => useContextMenu.getState().close());
  });

  it("이 저장소 새로고침은 저장소를 골라야 켜지고, 주소 등록은 늘 켜져 있다", () => {
    render(<OptionsBar />);
    expect(screen.getByRole("button", { name: "저장소 주소 등록" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "이 저장소 새로고침" })).toBeDisabled();
    act(() => useUi.getState().select({ repoKey: "someone/샘플", kind: "repo", id: "someone/샘플" }));
    expect(screen.getByRole("button", { name: "이 저장소 새로고침" })).toBeEnabled();
  });

  it("새 저장소 만들기는 고른 것이 없어도 켜져 있고, 누르면 만드는 창이 열린다", async () => {
    render(<OptionsBar />);
    await userEvent.click(screen.getByRole("button", { name: "새 저장소 만들기" }));
    expect(useUi.getState().dialog?.kind).toBe("newRepo");
  });
});

describe("OptionsBar의 저장 지점 만들기", () => {
  const LOCAL = "@local/sample00001";
  const editTwice = async () => {
    const mock = createMock(accountWorld());
    setApiForTests(mock);
    const folder = (await mock.children(LOCAL, null)).folders[0];
    const bundle = (await mock.children(LOCAL, folder.id)).bundles[0].id;
    act(() => useTabs.getState().pin({ kind: "bundle", repoKey: LOCAL, id: bundle }));
    for (const body of ["하나", "둘"]) {
      await act(async () => { await useEdits.getState().apply(LOCAL, { op: "add_aa", bundle, after: null, title: null, body }); });
    }
  };

  it("바뀐 것이 없으면 단추가 꺼져 있고 건수 표시가 없다", () => {
    show(LOCAL);
    expect(screen.getByRole("button", { name: "저장 지점 만들기" })).toBeDisabled();
    expect(screen.queryByText(/저장 지점 이후 변경/)).toBeNull();
  });

  it("편집 뒤에는 건수와 켜진 단추가 보이고, 누르면 대화상자가 열린다", async () => {
    await editTwice();
    render(<OptionsBar tabKind="bundle" />);
    expect(screen.getByTitle("저장 지점 이후 변경 2건")).toBeInTheDocument();
    const button = screen.getByRole("button", { name: "저장 지점 만들기" });
    expect(button).toBeEnabled();
    act(() => button.click());
    expect(useUi.getState().dialog).toEqual({ kind: "savePoint", repoKey: LOCAL });
  });

  it("연동된 저장소에서는 단추가 없다", () => {
    show("someone/샘플");
    expect(screen.queryByRole("button", { name: "저장 지점 만들기" })).toBeNull();
  });
});

describe("OptionsBar의 게시", () => {
  it("내 저장소의 기본 브랜치에서는 '게시하지 않은 변경 N건'과 '게시'가 보이고, 누르면 게시 창이 열린다", async () => {
    const mock = createMock(accountWorld());
    setApiForTests(mock);
    mock.signIn(DEFAULT_ACCOUNT);
    const key = "tuna/특수효과";
    await useLibrary.getState().load();
    await useEdits.getState().load();
    act(() => useUi.getState().select({ repoKey: key, kind: "repo", id: key }));
    const { rerender } = render(<OptionsBar tabKind={null} />);
    // 바뀐 것이 없으면 단추가 꺼져 있고 건수가 없다
    expect(screen.getByRole("button", { name: "게시" })).toBeDisabled();
    expect(screen.queryByText(/게시하지 않은 변경/)).toBeNull();
    expect(screen.queryByRole("button", { name: "저장 지점 만들기" })).toBeNull();
    await act(async () => { await useEdits.getState().apply(key, { op: "set_repo_title", title: "바뀜" }); });
    rerender(<OptionsBar tabKind={null} />);
    expect(screen.getByTitle("게시하지 않은 변경 1건")).toBeInTheDocument();
    const button = screen.getByRole("button", { name: "게시" });
    expect(button).toBeEnabled();
    act(() => button.click());
    expect(useUi.getState().dialog).toEqual({ kind: "publish", repoKey: key });
  });
});

describe("도구 막대의 단추는 저장소와 브랜치가 가른다", () => {
  const base: RepoInfo = {
    key: "k", owner: "tuna", name: "n", title: "t", empty: false, needsAppUpdate: false, linked: true, owned: true,
    canPush: true, defaultBranch: "main", branch: "main", editable: true, dirty: false, pending: 0, inbox: 0,
    refreshedAt: null, lastError: null,
  };
  const cases: [string, Partial<RepoInfo>, ActionId[]][] = [
    ["연동되지 않음", { linked: false, owned: false, canPush: false }, ["branch.new", "repo.savePoint", "repo.firstPublish"]],
    ["내 저장소의 기본 브랜치", {}, ["branch.new", "repo.publish"]],
    ["내 브랜치", { owned: false, canPush: false, branch: "오타-정리" }, ["branch.new", "repo.publish", "proposal.send"]],
    ["읽기만 되는 브랜치", { owned: false, canPush: false, editable: false }, ["branch.new"]],
  ];
  it.each(cases)("%s", (_name, over, ids) => {
    expect(toolbarActions({ ...base, ...over })).toEqual(ids);
  });

  it("읽기만 되는 브랜치에서는 새 브랜치 단추가 보이고, 누르면 새 브랜치 창이 열린다", async () => {
    const mock = createMock(accountWorld());
    setApiForTests(mock);
    await useLibrary.getState().load();
    const key = "someone/샘플";
    act(() => useUi.getState().select({ repoKey: key, kind: "repo", id: key }));
    render(<OptionsBar tabKind={null} />);
    expect(screen.queryByRole("button", { name: "게시" })).toBeNull();
    act(() => screen.getByRole("button", { name: "새 브랜치…" }).click());
    expect(useUi.getState().dialog).toEqual({ kind: "newBranch", repoKey: key, moveChanges: false });
  });
});

describe("도구 막대의 제안 상태", () => {
  const CLUB = "club/공용-1관";
  /** 로그인해 club의 내 브랜치 '오타-정리'(기다리는 제안 #12)를 연다 */
  async function onTypoBranch() {
    const mock = createMock();
    setApiForTests(mock);
    useSent.setState(sent0, true);
    useSession.setState(session0, true);
    await signedIn(mock);
    await mock.switchBranch(CLUB, "오타-정리");
    await useLibrary.getState().load();
    await useSent.getState().load();
    act(() => useUi.getState().select({ repoKey: CLUB, kind: "repo", id: CLUB }));
    render(<><OptionsBar tabKind={null} /><DialogHost /></>);
    return mock;
  }

  it("기다리는 제안이 있으면 제안 보내기 대신 상태를 보여 준다", async () => {
    const mock = await onTypoBranch();
    expect(screen.queryByRole("button", { name: "제안 보내기" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "제안 기다리는 중" }));
    const menu = screen.getByRole("menu", { name: "제안" });
    await userEvent.click(within(menu).getByRole("menuitem", { name: "GitHub에서 보기" }));
    expect(mock.opened).toEqual(["https://github.com/club/공용-1관/pull/12"]);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("메뉴에서 화살표로 옮긴 초점은 도구 막대가 다시 그려져도 그대로다", async () => {
    await onTypoBranch();
    await userEvent.click(screen.getByRole("button", { name: "제안 기다리는 중" }));
    const items = within(screen.getByRole("menu")).getAllByRole("menuitem");
    expect(items[0]).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    expect(items[1]).toHaveFocus();
    // 다른 곳의 상태가 바뀌어 도구 막대가 다시 그려진다
    act(() => useSent.setState({ list: [...useSent.getState().list] }));
    act(() => useUi.getState().setFlash("다른 알림"));
    expect(within(screen.getByRole("menu")).getByRole("menuitem", { name: "제안 거두기…" })).toHaveFocus();
  });

  it("제안을 거두면 확인 뒤 거둠으로 바뀌고 제안 보내기가 다시 보인다", async () => {
    const mock = await onTypoBranch();
    const withdraw = vi.spyOn(mock, "withdrawProposal");
    await userEvent.click(screen.getByRole("button", { name: "제안 기다리는 중" }));
    await userEvent.click(within(screen.getByRole("menu")).getByRole("menuitem", { name: "제안 거두기…" }));
    const dlg = screen.getByRole("dialog", { name: "제안 거두기" });
    expect(dlg).toHaveTextContent("제안을 거둡니다. 브랜치와 그 내용은 남습니다.");
    await userEvent.click(within(dlg).getByRole("button", { name: "제안 거두기" }));
    await vi.waitFor(() => expect(useUi.getState().dialog).toBeNull());
    expect(withdraw).toHaveBeenCalledWith(CLUB, "오타-정리");
    expect(useUi.getState().flash).toBe("제안을 거뒀습니다");
    expect(await screen.findByRole("button", { name: "제안 거둠" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "제안 보내기" })).toBeInTheDocument();
  });

  it("받아들여지지 않은 제안은 제안 보내기 옆에 결과를 보이고, 메뉴에 답변이 있다", async () => {
    const mock = createMock();
    mock.signIn(DEFAULT_ACCOUNT);
    mock.settleSent(CLUB, "오타-정리", "declined", "표기를 맞춰 주세요");
    await onTypoBranchWith(mock);
    expect(screen.getByRole("button", { name: "제안 보내기" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "제안 받아들여지지 않음" }));
    expect(screen.getByRole("menu")).toHaveTextContent("답변: 표기를 맞춰 주세요");
    expect(within(screen.getByRole("menu")).queryByRole("menuitem", { name: "제안 거두기…" })).toBeNull();
  });

  /** 미리 꾸민 가짜 backend로 '오타-정리'를 열고 결과를 알아본다 */
  async function onTypoBranchWith(mock: ReturnType<typeof createMock>) {
    setApiForTests(mock);
    useSent.setState(sent0, true);
    useSession.setState(session0, true);
    await signedIn(mock);
    await mock.switchBranch(CLUB, "오타-정리");
    await useLibrary.getState().load();
    await useSent.getState().check();
    act(() => useUi.getState().select({ repoKey: CLUB, kind: "repo", id: CLUB }));
    render(<><OptionsBar tabKind={null} /><DialogHost /></>);
  }
});
