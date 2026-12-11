import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMock, setApiForTests, type MockApi, type SentProposal } from "../api";
import { signedIn } from "../test/worlds";
import { drawerChanged } from "./drawer";
import { useLibrary } from "./library";
import { useSent } from "./sent";
import { useSession } from "./session";
import { useUi } from "./ui";
import { useAutoRefresh } from "./useAutoRefresh";
import { applyRefreshEffects } from "./refreshEffects";
import { useEdits } from "./edits";

const CLUB = "club/공용-1관";
const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const sent0 = useSent.getState();
const session0 = useSession.getState();
let mock: MockApi;

beforeEach(async () => {
  mock = createMock();
  setApiForTests(mock);
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  useSent.setState(sent0, true);
  useSession.setState(session0, true);
  await signedIn(mock);
  await useLibrary.getState().load();
  await useSent.getState().load();
});
afterEach(() => vi.restoreAllMocks());

const settled = (over: Partial<SentProposal>): SentProposal => ({
  key: CLUB, branch: "오타-정리", number: 12, title: "오타 정리", sentAt: 1, targetOwner: "club", targetName: "공용-1관",
  state: "accepted", url: "https://github.com/club/공용-1관/pull/12", reply: null, ...over,
});

describe("보낸 제안의 결과 알림", () => {
  it("새로 나온 결과마다 알림을 한 번만 띄운다", async () => {
    mock.settleSent(CLUB, "오타-정리", "declined", "표기를 맞춰 주세요");
    await useSent.getState().check();
    expect(useUi.getState().flash).toBe("제안이 받아들여지지 않았습니다: 오타 정리 · 답변: 표기를 맞춰 주세요");
    expect(useSent.getState().list.find((s) => s.branch === "오타-정리")).toMatchObject({ state: "declined", reply: "표기를 맞춰 주세요" });

    // 다시 알아봐도 새 결과가 없으면 알리지 않는다
    useUi.getState().setFlash("다른 알림");
    await useSent.getState().check();
    expect(useUi.getState().flash).toBe("다른 알림");

    // 같은 결과가 두 번 돌아와도(새로고침과 시작이 겹친 경우) 한 번만 알린다
    vi.spyOn(mock, "checkSent").mockResolvedValue([settled({ state: "declined", reply: "표기를 맞춰 주세요" })]);
    await useSent.getState().check();
    expect(useUi.getState().flash).toBe("다른 알림");
  });

  it("여럿이 한꺼번에 나오면 하나씩 모두 적고, 거둔 것은 알리지 않는다", async () => {
    vi.spyOn(mock, "checkSent").mockResolvedValue([
      settled({ title: "첫째" }),
      settled({ branch: "둘", number: 13, title: "둘째", state: "declined" }),
      settled({ branch: "셋", number: 14, title: "셋째", state: "withdrawn" }),
    ]);
    await useSent.getState().check();
    expect(useUi.getState().flash).toBe("제안이 받아들여졌습니다: 첫째 / 제안이 받아들여지지 않았습니다: 둘째");
  });

  it("새로고침이 정리한 결과를 알리고 목록을 다시 읽는다", async () => {
    // 앞의 시험이 같은 결과를 이미 알린 것으로 적어 두었다: 서랍을 바꿔 그 기록을 비운다
    drawerChanged();
    await useSent.getState().load();
    const off = applyRefreshEffects(useLibrary, useEdits, useUi);
    try {
      mock.settleSent(CLUB, "오타-정리", "accepted", "고맙습니다");
      await useLibrary.getState().refresh(CLUB, true);
      await vi.waitFor(() => expect(useUi.getState().flash).toBe("제안이 받아들여졌습니다: 오타 정리 · 답변: 고맙습니다"));
      expect(useSent.getState().list.find((s) => s.branch === "오타-정리")).toMatchObject({ state: "accepted", reply: "고맙습니다" });
    } finally {
      off();
    }
  });

  it("로그인하지 않았으면 알아보지 않는다", async () => {
    useSession.setState({ session: { ...useSession.getState().session!, account: null } });
    const check = vi.spyOn(mock, "checkSent");
    await useSent.getState().check();
    expect(check).not.toHaveBeenCalled();
  });
});

describe("보낸 제안과 서랍", () => {
  it("서랍이 바뀌면 보낸 제안 목록을 비운다(목록은 서랍마다 다르다)", () => {
    expect(useSent.getState().list).toHaveLength(1);
    drawerChanged();
    expect(useSent.getState().list).toEqual([]);
  });

  it("서랍이 바뀌면 비우고 다시 읽는다", async () => {
    const check = vi.spyOn(mock, "checkSent");
    mock.settleSent(CLUB, "오타-정리", "accepted");
    // 로그아웃하면 로그인 안 함 서랍의 목록(비어 있음)을 읽고, 결과는 알아보지 않는다
    await useSession.getState().apply(await mock.logout(false));
    expect(useSent.getState().list).toEqual([]);
    expect(check).not.toHaveBeenCalled();
    // 다시 로그인하면 계정 서랍의 목록을 읽고 결과를 한 번 알아본다
    await useSession.getState().apply(await mock.loginWait());
    await vi.waitFor(() => expect(check).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(useSent.getState().list.map((s) => [s.branch, s.state])).toEqual([["오타-정리", "accepted"]]));
    expect(useUi.getState().flash).toBe("제안이 받아들여졌습니다: 오타 정리");
  });

  it("서랍이 바뀐 뒤 끝난 거두기는 새 서랍의 목록을 건드리지 않는다", async () => {
    let release = (): void => undefined;
    const real = mock.withdrawProposal.bind(mock);
    vi.spyOn(mock, "withdrawProposal").mockImplementation((k, b) => new Promise((ok) => { release = () => ok(real(k, b)); }));
    const load = vi.spyOn(mock, "sentProposals");
    const pending = useSent.getState().withdraw(CLUB, "오타-정리");
    drawerChanged();
    release();
    await expect(pending).resolves.toBeUndefined();
    expect(load).not.toHaveBeenCalled();
    expect(useSent.getState().list).toEqual([]);
  });
});

describe("제안 보내기의 뒷일", () => {
  const SPECIAL = "tuna/특수효과";
  beforeEach(async () => {
    await mock.switchBranch(SPECIAL, "주제");
    await useLibrary.getState().load();
  });

  it("보낸 뒤 다시 읽기가 실패해도 보내기는 성공이다", async () => {
    mock.failNext("repos", { code: "network" });
    await expect(useSent.getState().send(SPECIAL, "주제", "x", false)).resolves.toMatchObject({ state: "open", branch: "주제" });
    expect(useSent.getState().list[0]).toMatchObject({ key: SPECIAL, branch: "주제", state: "open" });
  });

  it("보내는 중인 저장소는 자동 새로고침이 건너뛴다", async () => {
    const refreshAll = vi.spyOn(useLibrary.getState(), "refreshAll").mockResolvedValue();
    renderHook(() => useAutoRefresh(true));
    await vi.waitFor(() => expect(refreshAll).toHaveBeenCalled());
    const skip = refreshAll.mock.calls[0][0]!.skip as (key: string) => boolean;
    expect(skip(SPECIAL)).toBe(false);
    let release = (): void => undefined;
    vi.spyOn(mock, "sendProposal").mockImplementation(() => new Promise((_, no) => { release = () => no({ code: "network" }); }));
    const sending = useSent.getState().send(SPECIAL, "주제", "x", false).catch(() => undefined);
    expect(skip(SPECIAL)).toBe(true);
    release();
    await sending;
    expect(skip(SPECIAL)).toBe(false);
  });
});
