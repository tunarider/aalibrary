// 빈 저장소에서 시작하기와 주소 등록의 can_start(옛 proposal/review 시험에서 남는 기능만 옮겼다)
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { actionById, contextFor, runAction } from "../actions/registry";
import { DialogHost } from "../actions/DialogHost";
import { createMock, setApiForTests, type MockApi } from "../api";
import { defaultSeed, type MockSeed } from "../api/mock";
import { AddRepoDialog } from "../nav/AddRepoDialog";
import { useLibrary } from "../state/library";
import { useSession } from "../state/session";
import { useUi } from "../state/ui";
import { mixedWorld, signedIn } from "../test/worlds";
import { StartHereDialog } from "./StartHereDialog";

const EMPTY = "someone/empty-lib";
const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const session0 = useSession.getState();
let mock: MockApi;

/** 계정 서랍(u1)에 내가 쓸 수 있는 빈 저장소를 더한 세계 */
function withEmpty(): MockSeed {
  const s = defaultSeed();
  s.drawers!.u1.push({ info: { key: EMPTY, title: "빈 서고", empty: true }, folders: [], bundles: [] });
  s.writable = [...(s.writable ?? []), EMPTY];
  return s;
}
async function boot(seed: MockSeed, login: boolean): Promise<void> {
  mock = createMock(seed);
  setApiForTests(mock);
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  useSession.setState(session0, true);
  if (login) await signedIn(mock);
  await useLibrary.getState().load();
}
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const info = (key: string) => useLibrary.getState().repos.find((r) => r.key === key)!;
const sel = (key: string) => contextFor({ repoKey: key, kind: "repo", id: key });

beforeEach(() => vi.useRealTimers());
afterEach(() => vi.restoreAllMocks());

describe("빈 저장소", () => {
  it("쓸 수 있는 빈 저장소는 여기서 시작하기 뒤 빈 저장소가 아니고 동작이 꺼진다", async () => {
    await boot(withEmpty(), true);
    expect(actionById("repo.startEmpty").enabled(sel(EMPTY))).toBe(true);
    await runAction("repo.startEmpty", sel(EMPTY));
    await settle();
    expect(info(EMPTY).empty).toBe(false);
    expect(actionById("repo.startEmpty").enabled(sel(EMPTY))).toBe(false);
  });

  it("로그인이 만료됐으면 시작하기는 로그인 창을 열고, 로그인과 옮기기가 끝나면 이어서 시작한다", async () => {
    await boot(withEmpty(), true);
    useSession.setState({ session: { ...useSession.getState().session!, account: null, expired: true } });
    let approve = (): void => undefined;
    const real = mock.loginWait.bind(mock);
    vi.spyOn(mock, "loginWait").mockImplementation(() => new Promise((ok) => { approve = () => ok(real()); }));
    const start = vi.spyOn(mock, "startEmpty");
    render(<DialogHost />);
    const done = runAction("repo.startEmpty", sel(EMPTY));
    expect(await screen.findByRole("dialog", { name: "GitHub 로그인" })).toBeInTheDocument();
    await act(async () => approve());
    const move = await screen.findByRole("dialog", { name: "저장소 옮기기" });
    expect(start).not.toHaveBeenCalled();
    await userEvent.click(within(move).getByRole("button", { name: "옮기지 않기" }));
    await done;
    await settle();
    expect(info(EMPTY).empty).toBe(false);
  });

  it("로그인을 마치지 않으면 시작하지 않는다", async () => {
    await boot(withEmpty(), true);
    useSession.setState({ session: { ...useSession.getState().session!, account: null, expired: true } });
    vi.spyOn(mock, "loginWait").mockImplementation(() => new Promise(() => undefined));
    const start = vi.spyOn(mock, "startEmpty");
    render(<DialogHost />);
    const done = runAction("repo.startEmpty", sel(EMPTY));
    const login = await screen.findByRole("dialog", { name: "GitHub 로그인" });
    await userEvent.click(within(login).getByRole("button", { name: "취소" }));
    await done;
    expect(start).not.toHaveBeenCalled();
    expect(info(EMPTY).empty).toBe(true);
  });

  it("쓸 수 없는 빈 저장소는 동작이 꺼져 있다", async () => {
    await boot(mixedWorld(), false);
    expect(actionById("repo.startEmpty").enabled(sel(EMPTY))).toBe(false);
  });

  it("repo.startEmpty가 거절되면 알림에 GitHub의 이유를 덧붙인다", async () => {
    await boot(withEmpty(), true);
    mock.failNext("startEmpty", { code: "push_declined", reason: "protected branch" });
    expect(actionById("repo.startEmpty").enabled(sel(EMPTY))).toBe(true);
    await runAction("repo.startEmpty", sel(EMPTY));
    expect(useUi.getState().flash).toContain("protected branch");
  });
});

describe("주소 등록의 can_start", () => {
  const submit = async () => {
    render(<AddRepoDialog onClose={() => {}} />);
    await userEvent.type(screen.getByLabelText("저장소 주소"), "x/files{Enter}");
  };

  it("묻고 수락하면 시작해서 등록한다", async () => {
    await boot(defaultSeed(), true);
    mock.setAccess("x/files", "write");
    await submit();
    expect(await screen.findByRole("dialog")).toHaveTextContent(
      "AA 저장소가 아닙니다. 여기서 AA 저장소를 시작할까요? 지금 있는 파일은 그대로 둡니다.",
    );
    await userEvent.click(screen.getByRole("button", { name: "여기서 시작하기" }));
    await settle();
    expect(info("x/files")).toMatchObject({ linked: true, empty: false });
  });

  it("취소하면 등록되지 않고 주소 창으로 돌아온다", async () => {
    await boot(defaultSeed(), true);
    mock.setAccess("x/files", "write");
    await submit();
    await userEvent.click(await screen.findByRole("button", { name: "취소" }));
    await settle();
    expect((await mock.repos()).some((r) => r.key === "x/files")).toBe(false);
    expect(screen.getByLabelText("저장소 주소")).toHaveValue("x/files");
  });

  it("권한이 없으면 묻지 않고 AA 저장소가 아니라고 알린다", async () => {
    await boot(defaultSeed(), false);
    await submit();
    expect(await screen.findByRole("alert")).toHaveTextContent("AA 저장소가 아닙니다");
    expect(screen.queryByRole("button", { name: "여기서 시작하기" })).toBeNull();
  });

  it("시작하기 창이 push_declined의 이유를 자세히로 보인다", async () => {
    await boot(defaultSeed(), true);
    vi.spyOn(mock, "startHere").mockRejectedValue({ code: "push_declined", reason: "protected branch" });
    render(<StartHereDialog address="a/b" onCancel={() => undefined} onDone={() => undefined} />);
    await userEvent.click(screen.getByRole("button", { name: "여기서 시작하기" }));
    await settle();
    expect(screen.getByRole("alert")).not.toBeEmptyDOMElement();
    expect(screen.getByText("protected branch")).toBeInTheDocument();
  });
});
