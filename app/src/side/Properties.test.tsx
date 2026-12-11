import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMock, setApiForTests, type BundleView } from "../api";
import { accountWorld } from "../test/worlds";
import { t } from "../i18n";
import { useLibrary } from "../state/library";
import { evictStaleBundles, useTabs } from "../state/tabs";
import { useUi } from "../state/ui";
import { Properties } from "./Properties";
import { StatusSummary } from "./StatusSummary";

const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const tabs0 = useTabs.getState();
const KEY = "someone/샘플";
const view: BundleView = {
  info: { id: "b1", title: "표정 모음", parentId: null, tags: ["표정"], source: "chamchi", aaCount: 2 },
  folders: [],
  entries: [
    { kind: "aa", id: "a1", title: "우는 얼굴", tags: ["울음", "やる夫"], body: "abcdefghij\nxy" },
    { kind: "section", id: "s", title: "구획" },
    { kind: "aa", id: "a2", title: null, tags: [], body: "z" },
  ],
};

afterEach(() => vi.restoreAllMocks());
beforeEach(async () => {
  // jsdom에는 canvas가 없다: 기본은 getContext가 null
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  setApiForTests(createMock(accountWorld()));
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  useTabs.setState(tabs0, true);
  await useLibrary.getState().load();
  useLibrary.getState().setBundle(KEY, view);
});
const openBundleTab = () => act(() => useTabs.getState().pin({ kind: "bundle", repoKey: KEY, id: "b1" }));
const pick = (id: string) => act(() => useUi.getState().select({ repoKey: KEY, kind: "aa", id, bundleId: "b1" }));
const field = (label: string): HTMLInputElement => screen.getByLabelText(label) as HTMLInputElement;

describe("Properties", () => {
  it("저장소가 바뀌면 활성이 아닌 탭의 낡은 AA 대신 불러오는 중을 보인다", () => {
    const stop = evictStaleBundles(useTabs, useLibrary);
    openBundleTab();
    pick("a1");
    // 다른 묶음 탭이 활성이 된다(아직 읽지 않음)
    act(() => useTabs.getState().pin({ kind: "bundle", repoKey: KEY, id: "b2" }));
    render(<Properties />);
    expect(field("제목").value).toBe("우는 얼굴");
    act(() => useLibrary.setState((s) => ({ version: { ...s.version, [KEY]: 1 } })));
    expect(screen.queryByDisplayValue("우는 얼굴")).toBeNull();
    expect(screen.getByText(t("bench.loading"))).toBeInTheDocument();
    stop();
  });

  it("고른 것이 없으면 안내 문구", () => {
    render(<Properties />);
    expect(screen.getByText(t("props.none"))).toBeInTheDocument();
  });

  it("AA: 제목과 태그와 ID는 잠긴 입력란이고 크기는 칸×줄", async () => {
    await openBundleTab();
    await pick("a1");
    render(<Properties />);
    expect(field(t("props.title")).value).toBe("우는 얼굴");
    expect(field(t("props.title"))).toHaveAttribute("readonly");
    expect(field(t("props.id")).value).toBe("a1");
    expect(field(t("props.id"))).toHaveAttribute("readonly");
    expect(screen.getByText("#울음")).toBeInTheDocument();
    expect(screen.getByText("#やる夫")).toBeInTheDocument();
    expect(screen.getByText("10×2")).toBeInTheDocument();
  });

  it("AA 속성 아래의 \"이전 모습 보기…\" 단추가 그 AA의 이전 모습 탭을 연다", async () => {
    openBundleTab();
    pick("a1");
    render(<Properties />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: t("action.aa.versions") })); });
    expect(useTabs.getState().activeId).toBe(`versions:${KEY}:a1`);
    expect(useTabs.getState().tabs.find((x) => x.id === `versions:${KEY}:a1`)?.title).toBe("이전 모습: 우는 얼굴");
  });

  it("묶음을 고르면 \"이전 모습 보기…\" 단추가 없다", () => {
    openBundleTab();
    act(() => useUi.getState().select({ repoKey: KEY, kind: "bundle", id: "b1" }));
    render(<Properties />);
    expect(screen.queryByRole("button", { name: t("action.aa.versions") })).toBeNull();
  });

  it("제목 없는 AA는 제목 입력란이 비어 있다", async () => {
    await openBundleTab();
    await pick("a2");
    render(<Properties />);
    expect(field(t("props.title")).value).toBe("");
  });

  it("canvas를 쓸 수 없으면(jsdom) 가로 픽셀은 —이고 깨지지 않는다", async () => {
    await openBundleTab();
    await pick("a1");
    render(<Properties />);
    expect(screen.getByLabelText(t("props.widthPx"))).toHaveTextContent("—");
  });

  it("canvas로 가장 넓은 줄을 재어 올림하고, 글꼴 문구는 글꼴 목록과 배율을 쓴다", async () => {
    const ctx = { font: "", measureText: (s: string) => ({ width: s.length * 7.2 }) };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
    await openBundleTab();
    await pick("a1");
    await act(() => useUi.getState().setZoom(150));
    render(<Properties />);
    expect(screen.getByLabelText(t("props.widthPx"))).toHaveTextContent("72px");
    expect(ctx.font).toBe('22.5px "AAFont", "MS PGothic", "IPAMonaPGothic", "Mona", sans-serif');
  });

  it("글꼴이 로드된 뒤(fonts.ready)에 다시 잰다", async () => {
    let width = 5;
    const ctx = { font: "", measureText: () => ({ width }) };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
    let ready!: () => void;
    const fonts = { ready: new Promise<void>((r) => { ready = r; }) };
    Object.defineProperty(document, "fonts", { value: fonts, configurable: true });
    try {
      await openBundleTab();
      await pick("a1");
      render(<Properties />);
      expect(screen.getByLabelText(t("props.widthPx"))).toHaveTextContent("5px");
      width = 9;
      await act(async () => { ready(); await fonts.ready; });
      expect(screen.getByLabelText(t("props.widthPx"))).toHaveTextContent("9px");
    } finally {
      Reflect.deleteProperty(document, "fonts");
    }
  });

  it("묶음 탭만 활성이면 묶음 제목, 출처, AA 수, 경로", async () => {
    await openBundleTab();
    render(<Properties />);
    expect(field(t("props.title")).value).toBe("표정 모음");
    expect(field(t("props.source")).value).toBe("chamchi");
    expect(screen.getByText(t("status.aaCount", { n: 2 }))).toBeInTheDocument();
    expect(screen.getByText("#표정")).toBeInTheDocument();
    expect(field(t("props.path")).value).toContain("표정 모음");
  });

  it("묶음의 내용이 아직 캐시에 없으면 요청 없이 불러오는 중", async () => {
    useLibrary.setState({ bundles: {} });
    await openBundleTab();
    render(<Properties />);
    expect(screen.getByText(t("bench.loading"))).toBeInTheDocument();
  });

  it("저장소: 제목, 주소, 마지막 새로고침", async () => {
    const repo = useLibrary.getState().repos.find((r) => r.key === KEY)!;
    act(() => useUi.getState().select({ repoKey: KEY, kind: "repo", id: KEY }));
    render(<Properties />);
    expect(field(t("props.title")).value).toBe(repo.title);
    expect(field(t("props.address")).value).toBe(`${repo.owner}/${repo.name}`);
    expect(screen.getByLabelText(t("props.refreshed"))).toBeInTheDocument();
  });

  it("이 컴퓨터에만 있는 저장소는 주소 대신 그 안내", () => {
    useLibrary.setState((s) => ({ repos: s.repos.map((r) => ({ ...r, linked: false })) }));
    act(() => useUi.getState().select({ repoKey: KEY, kind: "repo", id: KEY }));
    render(<Properties />);
    expect(screen.getByText(t("list.localOnly"))).toBeInTheDocument();
  });

  it("저장소에 lastError가 있으면 오류 문구", async () => {
    useLibrary.setState((s) => ({ repos: s.repos.map((r) => ({ ...r, lastError: { code: "network" } })) }));
    act(() => useUi.getState().select({ repoKey: KEY, kind: "repo", id: KEY }));
    render(<Properties />);
    expect(screen.getByText(t("error.network"))).toBeInTheDocument();
  });
});

describe("StatusSummary", () => {
  it("AA를 골랐으면 묶음 제목 › AA 제목 · 칸×줄", async () => {
    await openBundleTab();
    await pick("a1");
    render(<StatusSummary />);
    expect(screen.getByText("표정 모음 › 우는 얼굴 · 10×2")).toBeInTheDocument();
  });
  it("제목이 없으면 번호(AA끼리 센 순서)", async () => {
    await openBundleTab();
    await pick("a2");
    render(<StatusSummary />);
    expect(screen.getByText("표정 모음 › 2번 · 1×1")).toBeInTheDocument();
  });
  it("묶음 탭이면 AA n개, 아니면 비어 있다", async () => {
    await openBundleTab();
    const { container, rerender } = render(<StatusSummary />);
    expect(container).toHaveTextContent(t("status.aaCount", { n: 2 }));
    await act(() => useTabs.getState().close("bundle:" + KEY + ":b1"));
    rerender(<StatusSummary />);
    expect(container).toHaveTextContent("");
  });
});
