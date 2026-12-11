import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { createMock, setApiForTests, type MockApi } from "../api";
import { accountWorld } from "../test/worlds";
import { t } from "../i18n";
import { summaryText, useEdits } from "../state/edits";
import { useHistory } from "../state/history";
import { useLibrary } from "../state/library";
import { useTabs } from "../state/tabs";
import { useUi } from "../state/ui";
import { publishedRepo } from "../publish/fixture";
import { HistoryPanel } from "./HistoryPanel";

const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const tabs0 = useTabs.getState();
const edits0 = useEdits.getState();
const history0 = useHistory.getState();
const LOCAL = "@local/sample00001";
const SUB = "someone/샘플";
/** 시험의 "지금": 2025년 12월 6일 낮 12시(이 컴퓨터의 시간대) */
const NOW = new Date(2025, 11, 6, 12, 0, 0).getTime();
let clock = Math.floor(NOW / 1000) - 3600;
let mock: MockApi;

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const list = () => screen.getByRole("list", { name: t("history.label") });
const rows = () => within(list()).getAllByRole("button");
const pick = (repoKey: string) => act(() => useUi.getState().select({ repoKey, kind: "repo", id: repoKey }));

async function mount() {
  const view = render(<HistoryPanel now={() => NOW} />);
  await settle();
  return view;
}

/** 로컬 저장소에 AA 하나씩 더하며 저장 지점을 n개 만든다 */
async function makePoints(n: number, first = 0) {
  const bundle = (await mock.edit(LOCAL, { op: "create_bundle", parent: null, title: "묶음" })).created!;
  for (let i = first; i < first + n; i++) {
    await mock.edit(LOCAL, { op: "add_aa", bundle, after: null, title: `AA ${i}`, body: `${i}` });
    clock += 60;
    await mock.savePoint(LOCAL, `저장 ${i}`);
  }
}

beforeEach(async () => {
  clock = Math.floor(NOW / 1000) - 3600;
  mock = createMock(accountWorld(), { now: () => clock });
  setApiForTests(mock);
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  useTabs.setState(tabs0, true);
  useEdits.setState(edits0, true);
  useHistory.setState(history0, true);
  await useLibrary.getState().load();
});

describe("HistoryPanel", () => {
  it("저장 지점 둘을 만든 뒤 줄 셋(최근 것이 위), 글과 요약 문구, 만듦 줄의 문구", async () => {
    await makePoints(2);
    pick(LOCAL);
    await mount();
    const page = await mock.history(LOCAL, null);
    expect(screen.getByText("내 AA")).toBeInTheDocument();
    const r = rows();
    expect(r).toHaveLength(3);
    expect(r[0]).toHaveTextContent("저장 1");
    expect(r[0]).toHaveTextContent(summaryText(page.points[0].summary));
    expect(r[1]).toHaveTextContent("저장 0");
    expect(r[1]).toHaveTextContent(summaryText(page.points[1].summary));
    expect(summaryText(page.points[1].summary)).toBe("AA 1개 추가, 묶음 1개 추가");
    expect(r[2]).toHaveTextContent(t("history.first"));
    expect(r[2]).not.toHaveTextContent("init");
    expect(screen.queryByText(t("history.none"))).toBeNull();
  });

  it("날짜와 시각: 오늘이면 시각만, 아니면 날짜도", async () => {
    clock = Math.floor(NOW / 1000) - 3 * 86400;
    await makePoints(1);
    clock = Math.floor(NOW / 1000) - 600;
    await makePoints(1, 1);
    pick(LOCAL);
    await mount();
    const [today, older] = rows();
    expect(today).toHaveTextContent("저장 1");
    expect(today.textContent).not.toContain("2025.");
    expect(today.textContent).toMatch(/오전|오후/);
    expect(older).toHaveTextContent("저장 0");
    expect(older.textContent).toContain("2025.");
  });

  it("저장 지점을 새로 만들면 목록 맨 위에 줄이 생긴다", async () => {
    await makePoints(1);
    pick(LOCAL);
    await mount();
    expect(rows()).toHaveLength(2);
    const bundle = (await mock.children(LOCAL, null)).bundles.find((b) => b.title === "묶음")!.id;
    await act(async () => {
      await useEdits.getState().apply(LOCAL, { op: "add_aa", bundle, after: null, title: "새 AA", body: "n" });
      await useEdits.getState().savePoint(LOCAL, "새로 저장");
    });
    await settle();
    expect(rows()).toHaveLength(3);
    expect(rows()[0]).toHaveTextContent("새로 저장");
  });

  it("저장 지점 35개에서 \"더 보기\"가 나머지를 붙인다", async () => {
    await makePoints(35);
    pick(LOCAL);
    await mount();
    expect(rows()).toHaveLength(30);
    fireEvent.click(screen.getByRole("button", { name: t("history.more") }));
    await settle();
    expect(rows()).toHaveLength(36);
    expect(rows()[35]).toHaveTextContent(t("history.first"));
    expect(screen.queryByRole("button", { name: t("history.more") })).toBeNull();
  });

  it("줄을 누르면 point 탭이 미리보기로, 두 번 누르면 고정으로 열린다", async () => {
    await makePoints(2);
    pick(LOCAL);
    await mount();
    const page = await mock.history(LOCAL, null);
    fireEvent.click(rows()[0]);
    let s = useTabs.getState();
    expect(s.tabs).toHaveLength(1);
    expect(s.tabs[0]).toMatchObject({ target: { kind: "point", repoKey: LOCAL, id: page.points[0].id }, pinned: false, title: "저장 1" });
    expect(s.activeId).toBe(`point:${LOCAL}:${page.points[0].id}`);
    expect(rows()[0]).toHaveAttribute("aria-current", "true");
    fireEvent.click(rows()[1]);
    s = useTabs.getState();
    expect(s.tabs).toHaveLength(1);
    expect(s.tabs[0].target.id).toBe(page.points[1].id);
    fireEvent.doubleClick(rows()[1]);
    s = useTabs.getState();
    expect(s.tabs).toHaveLength(1);
    expect(s.tabs[0].pinned).toBe(true);
  });

  it("위아래 화살표로 줄을 옮겨 다니고 Enter면 고정 탭으로 연다", async () => {
    await makePoints(2);
    pick(LOCAL);
    await mount();
    const page = await mock.history(LOCAL, null);
    const r = rows();
    expect(r[0]).toHaveAttribute("tabindex", "0");
    expect(r[1]).toHaveAttribute("tabindex", "-1");
    act(() => r[0].focus());
    fireEvent.keyDown(r[0], { key: "ArrowDown" });
    expect(document.activeElement).toBe(rows()[1]);
    fireEvent.keyDown(rows()[1], { key: "End" });
    expect(document.activeElement).toBe(rows()[2]);
    fireEvent.keyDown(rows()[2], { key: "ArrowUp" });
    expect(document.activeElement).toBe(rows()[1]);
    expect(rows()[1]).toHaveAttribute("tabindex", "0");
    fireEvent.keyDown(rows()[1], { key: "Enter" });
    expect(useTabs.getState().tabs[0]).toMatchObject({ target: { kind: "point", id: page.points[1].id }, pinned: true });
    fireEvent.keyDown(rows()[1], { key: "Home" });
    expect(document.activeElement).toBe(rows()[0]);
  });

  it("로빙 tabIndex는 초점이 있는 줄을 따른다: 넷째 줄을 연 뒤 화살표로 둘째 줄에 가면 둘째 줄이 tabIndex 0", async () => {
    await makePoints(3);
    pick(LOCAL);
    await mount();
    fireEvent.click(rows()[3]);
    expect(rows()[3]).toHaveAttribute("aria-current", "true");
    expect(rows()[3]).toHaveAttribute("tabindex", "0");
    act(() => rows()[3].focus());
    fireEvent.keyDown(rows()[3], { key: "ArrowUp" });
    fireEvent.keyDown(rows()[2], { key: "ArrowUp" });
    expect(document.activeElement).toBe(rows()[1]);
    expect(rows()[1]).toHaveAttribute("tabindex", "0");
    expect(rows()[3]).toHaveAttribute("tabindex", "-1");
    // 목록 밖으로 초점이 나가면 열린 줄로 돌아간다
    act(() => rows()[1].blur());
    expect(rows()[3]).toHaveAttribute("tabindex", "0");
  });

  it("저장 지점 이후 변경이 있으면 맨 위 줄이 보이고 누르면 savePoint 대화상자", async () => {
    pick(LOCAL);
    await mount();
    expect(screen.queryByRole("button", { name: /저장 지점 이후 변경/ })).toBeNull();
    const folder = (await mock.children(LOCAL, null)).folders[0].id;
    await act(async () => {
      await useEdits.getState().apply(LOCAL, { op: "create_bundle", parent: folder, title: "새것" });
    });
    await settle();
    const top = screen.getByRole("button", { name: t("savePoint.count", { n: 1 }) });
    // 노란 표시는 앱의 다른 곳과 같은 점이다
    expect(top.querySelector("[data-unsaved]")).not.toBeNull();
    fireEvent.click(top);
    expect(useUi.getState().dialog).toEqual({ kind: "savePoint", repoKey: LOCAL });
  });

  it("저장 지점이 \"만듦\"뿐이면 그 아래에 안내", async () => {
    pick(LOCAL);
    await mount();
    expect(rows()).toHaveLength(1);
    expect(screen.getByText(t("history.none"))).toBeInTheDocument();
  });

  it("구독한 저장소의 이력이 보인다. 변경 줄은 없다", async () => {
    pick(SUB);
    await mount();
    expect(screen.getByText("샘플 서고")).toBeInTheDocument();
    const r = rows();
    expect(r).toHaveLength(3);
    expect(r[0]).toHaveTextContent("미분류 묶음 더함");
    expect(r[1]).toHaveTextContent("웃는 얼굴 고침");
    expect(r[2]).toHaveTextContent(t("history.first"));
    expect(screen.queryByText(/저장 지점 이후 변경/)).toBeNull();
  });

  it("지금 저장소가 없으면 안내", async () => {
    await mount();
    expect(screen.getByText(t("history.noRepo"))).toBeInTheDocument();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("지금 저장소가 바뀌면 그 저장소의 이력을 보인다", async () => {
    pick(LOCAL);
    render(<HistoryPanel now={() => NOW} />);
    pick(SUB);
    await settle();
    expect(rows()).toHaveLength(3);
    expect(rows()[0]).toHaveTextContent("미분류 묶음 더함");
    pick(LOCAL);
    await settle();
    expect(rows()).toHaveLength(1);
  });

  it("읽는 중과 오류를 보이고, 다시 시도하면 읽는다", async () => {
    pick(SUB);
    mock.failNext("history", { code: "network" });
    render(<HistoryPanel now={() => NOW} />);
    expect(screen.getByRole("status")).toHaveTextContent(t("history.loading"));
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent(t("error.network"));
    fireEvent.click(screen.getByRole("button", { name: t("common.retry") }));
    await settle();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(rows()).toHaveLength(3);
  });

  it("읽을 수 없는 저장 지점의 줄은 요약 대신 안내를 보이고 누를 수 있다", async () => {
    await makePoints(1);
    const page = await mock.history(LOCAL, null);
    mock.markUnreadable(LOCAL, page.points[0].id);
    pick(LOCAL);
    await mount();
    const r = rows()[0];
    expect(r).toHaveTextContent("저장 0");
    expect(r).toHaveTextContent(t("history.unreadable"));
    expect(t("history.unreadable")).toBe("내용을 읽을 수 없는 저장 지점");
    fireEvent.click(r);
    expect(useTabs.getState().tabs[0].target).toEqual({ kind: "point", repoKey: LOCAL, id: page.points[0].id });
  });
});

describe("HistoryPanel의 게시한 저장소", () => {
  it("위쪽 줄이 '게시하지 않은 변경 N건'이고 누르면 게시 창이 열린다", async () => {
    const key = await publishedRepo(mock, { dirty: true });
    await act(async () => { await useEdits.getState().load(); });
    pick(key);
    await mount();
    const row = screen.getByRole("button", { name: "게시하지 않은 변경 1건" });
    expect(screen.queryByText(/저장 지점 이후 변경/)).toBeNull();
    fireEvent.click(row);
    expect(useUi.getState().dialog).toEqual({ kind: "publish", repoKey: key });
  });
});
