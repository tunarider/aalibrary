import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMock, setApiForTests, type MockApi } from "../api";
import { accountWorld } from "../test/worlds";
import { useLibrary } from "../state/library";
import { useTabs } from "../state/tabs";
import { useUi } from "../state/ui";
import { useEdits } from "../state/edits";
import { publishedRepo } from "../publish/fixture";
import { DialogHost } from "./DialogHost";

const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const tabs0 = useTabs.getState();
const KEY = "someone/샘플";
let mock: MockApi;

beforeEach(async () => {
  mock = createMock(accountWorld());
  setApiForTests(mock);
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  useTabs.setState(tabs0, true);
  await useLibrary.getState().load();
  useTabs.getState().pin({ kind: "bundle", repoKey: KEY, id: "b" });
  useUi.getState().select({ repoKey: KEY, kind: "repo", id: KEY });
  useUi.getState().openDialog({ kind: "confirmUnsubscribe", repoKey: KEY });
});

describe("구독 해제 확인", () => {
  it("저장소 제목과 안내를 보이고 초점은 취소에 있다", () => {
    render(<DialogHost />);
    const dlg = screen.getByRole("dialog");
    expect(dlg).toHaveTextContent("샘플 서고");
    expect(dlg).toHaveTextContent("이 저장소의 구독을 해제합니다. 이 컴퓨터에 받아 둔 내용이 지워집니다.");
    expect(screen.getByRole("button", { name: "취소" })).toHaveFocus();
  });

  it("해제하면 목록에서 빠지고 그 저장소의 탭이 닫히고 선택이 비워진다", async () => {
    render(<DialogHost />);
    await userEvent.click(screen.getByRole("button", { name: "구독 해제" }));
    await act(async () => {});
    expect((await mock.repos()).some((r) => r.key === KEY)).toBe(false);
    expect(useTabs.getState().tabs).toHaveLength(0);
    expect(useUi.getState().selection).toBeNull();
    expect(useUi.getState().dialog).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("취소하면 그대로다", async () => {
    render(<DialogHost />);
    await userEvent.click(screen.getByRole("button", { name: "취소" }));
    expect((await mock.repos()).some((r) => r.key === KEY)).toBe(true);
    expect(useTabs.getState().tabs).toHaveLength(1);
    expect(useUi.getState().dialog).toBeNull();
  });

  it("Esc로 취소한다", () => {
    render(<DialogHost />);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(useUi.getState().dialog).toBeNull();
  });

  it("실패하면 열려 있고 오류 문구를 보인다", async () => {
    mock.failNext("unsubscribe", { code: "network" });
    render(<DialogHost />);
    await userEvent.click(screen.getByRole("button", { name: "구독 해제" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("인터넷에 연결할 수 없습니다");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(useTabs.getState().tabs).toHaveLength(1);
  });

  it("주소 등록 대화상자도 같은 곳에서 연다", () => {
    useUi.setState({ dialog: { kind: "addRepo" } });
    render(<DialogHost />);
    expect(screen.getByRole("dialog", { name: "저장소 주소 등록" })).toBeInTheDocument();
  });
});

describe("조합 중의 Esc", () => {
  it("조합 중이면 닫지 않고, 아니면 닫는다", () => {
    render(<DialogHost />);
    fireEvent.keyDown(document.body, { key: "Escape", isComposing: true });
    expect(useUi.getState().dialog).not.toBeNull();
    fireEvent.keyDown(document.body, { key: "Escape", keyCode: 229 });
    expect(useUi.getState().dialog).not.toBeNull();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(useUi.getState().dialog).toBeNull();
  });
});

describe("이 컴퓨터에서 빼기 확인", () => {
  it("바뀐 것이 없으면 GitHub에 남는다는 안내만 적고, 빼면 저장소와 탭이 사라진다", async () => {
    const key = await publishedRepo(mock);
    useTabs.getState().pin({ kind: "bundle", repoKey: key, id: "b" });
    useUi.getState().openDialog({ kind: "confirmRemove", repoKey: key });
    render(<DialogHost />);
    expect(screen.getByRole("dialog", { name: "이 컴퓨터에서 빼기" })).toHaveTextContent("원격 저장소는 그대로 남습니다");
    expect(screen.queryByText(/사라집니다/)).toBeNull();
    expect(screen.getByRole("button", { name: "취소" })).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "빼기" }));
    await vi.waitFor(() => expect(useUi.getState().dialog).toBeNull());
    expect(useLibrary.getState().repos.some((r) => r.key === key)).toBe(false);
    expect(useTabs.getState().tabs.some((t) => t.target.repoKey === key)).toBe(false);
  });

  it("게시하지 않은 변경 수를 확인 창에 적는다", async () => {
    const key = await publishedRepo(mock, { dirty: true });
    await act(async () => { await useEdits.getState().load(); });
    useUi.getState().openDialog({ kind: "confirmRemove", repoKey: key });
    render(<DialogHost />);
    expect(screen.getByText("게시하지 않은 변경 1건이 사라집니다")).toBeInTheDocument();
  });
});
