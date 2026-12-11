import { StrictMode } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { createMock, setApiForTests, type MockApi } from "./api";
import { DEFAULT_ACCOUNT } from "./api/mockDrawers";
import { useBranches } from "./state/branches";
import { useDrag } from "./state/drag";
import { useSearch } from "./nav/searchStore";
import { useTreeData } from "./nav/useTreeData";
import { useEdits } from "./state/edits";
import { useHistory } from "./state/history";
import { useInbox } from "./state/inbox";
import { useLibrary } from "./state/library";
import { useReview } from "./state/review";
import { useSent } from "./state/sent";
import { useSession } from "./state/session";
import { useTabs } from "./state/tabs";
import { useUi } from "./state/ui";
import { accountWorld } from "./test/worlds";

const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const tabs0 = useTabs.getState();
const edits0 = useEdits.getState();
const tree0 = useTreeData.getState();
const search0 = useSearch.getState();
const session0 = useSession.getState();
const sent0 = useSent.getState();
/** 로그인 안 함 서랍의 남의 저장소(읽기만 됨) */
const KEY = "someone/샘플";
const LOCAL = "@local/sample00001";
const CLUB = "club/공용-1관";
let mock: MockApi;

/** 서랍마다의 것까지 모두 처음으로 */
function resetStores(): void {
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  useTabs.setState(tabs0, true);
  useEdits.setState(edits0, true);
  useTreeData.setState(tree0, true);
  useSearch.setState(search0, true);
  useSession.setState(session0, true);
  useSent.setState(sent0, true);
  useBranches.setState({ byRepo: {} });
  useInbox.setState({ byRepo: {} });
  useReview.setState({ byId: {} });
  useHistory.getState().reset();
}

beforeEach(() => {
  mock = createMock();
  setApiForTests(mock);
  resetStores();
});
afterEach(() => vi.restoreAllMocks());

describe("App 시작", () => {
  it("서고를 열지 못하면 오류 화면에 문구와 세부가 보이고, 다시 시도하면 시작한다", async () => {
    mock.failNext("repos", { code: "internal", detail: "disk exploded at 0x1f" });
    render(<App />);
    expect(await screen.findByRole("alert")).toHaveTextContent("문제가 생겼습니다");
    expect(screen.getByText("disk exploded at 0x1f")).toBeInTheDocument();
    expect(screen.queryByRole("tree")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "다시 시도" }));
    expect(await screen.findByRole("tree")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("로그인해 있으면 시작할 때 계정의 서랍을 열고 그 서랍의 저장소를 보인다", async () => {
    mock.signIn(DEFAULT_ACCOUNT);
    render(<App />);
    await screen.findByRole("tree");
    expect(useSession.getState().session).toMatchObject({ profile: "u1", account: DEFAULT_ACCOUNT });
    expect(await screen.findByRole("treeitem", { name: /^특수효과/ })).toBeInTheDocument();
    expect(screen.getByRole("treeitem", { name: /^공용 1관/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "tuna" })).toBeInTheDocument();
    // 로그인 안 함 서랍에만 있는 것은 보이지 않는다
    expect(useLibrary.getState().repos.map((r) => r.key)).toEqual([LOCAL, "tuna/특수효과", CLUB, KEY]);
  });

  it("백엔드가 없으면(배포판을 Tauri 밖에서 열면) 가짜 내용 대신 안내 화면", async () => {
    setApiForTests(null);
    render(<App />);
    expect(await screen.findByRole("alert")).toHaveTextContent("이 화면은 AA 서고 앱 안에서만 열립니다");
    expect(screen.queryByRole("tree")).toBeNull();
    expect(screen.queryByRole("button", { name: "다시 시도" })).toBeNull();
  });

  it("internal이 아닌 오류는 세부 없이 문구만", async () => {
    mock.failNext("repos", { code: "network" });
    render(<App />);
    expect(await screen.findByRole("alert")).toHaveTextContent("인터넷에 연결할 수 없습니다");
    expect(screen.queryByTestId("startup-detail")).toBeNull();
  });

  it("설정을 읽지 못해도 기본값으로 시작한다", async () => {
    mock.failNext("getSettings", { code: "internal", detail: "x" });
    render(<App />);
    expect(await screen.findByRole("tree")).toBeInTheDocument();
  });

  it("저장된 설정과 서랍의 고정 탭을 적용하고, 등록되지 않은 저장소의 탭은 복원하지 않는다", async () => {
    const top = await mock.children(KEY, null);
    const yaruo = top.folders.find((f) => f.name === "やる夫系")!;
    const bundle = (await mock.children(KEY, yaruo.id)).bundles[0];
    await mock.setSettings({ navWidth: 300, zoom: 150, other: "keep" });
    await mock.setView({
      pinned: [
        { kind: "bundle", repoKey: KEY, id: bundle.id },
        { kind: "repo", repoKey: KEY, id: KEY },
        { kind: "bundle", repoKey: "gone/repo", id: "b" },
        { kind: "review", repoKey: KEY, id: "3" },
      ],
      activeId: `bundle:${KEY}:${bundle.id}`,
    });
    render(<App />);
    await waitFor(() => expect(useTabs.getState().tabs).toHaveLength(1));
    expect(useTabs.getState().tabs[0].target).toEqual({ kind: "bundle", repoKey: KEY, id: bundle.id });
    expect(useTabs.getState().tabs[0].pinned).toBe(true);
    expect(useUi.getState()).toMatchObject({ navWidth: 300, zoom: 150 });
    // 되살린 활성 탭의 묶음을 트리에서 고르고 그 위 폴더를 펼친다
    expect(useUi.getState().selection).toEqual({ repoKey: KEY, kind: "bundle", id: bundle.id });
    await waitFor(() => expect(useTreeData.getState().expanded).toContain(`folder:${KEY}:${yaruo.id}`));
  });

  it("시작 뒤 한 번 새로고침한다", async () => {
    render(<App />);
    await waitFor(() => expect(useLibrary.getState().lastRefreshAllAt).not.toBeNull());
  });

  it("StrictMode에서도 시작을 한 번만 한다", async () => {
    const load = vi.fn(useLibrary.getState().load);
    useLibrary.setState({ load });
    render(<StrictMode><App /></StrictMode>);
    expect(await screen.findByRole("tree")).toBeInTheDocument();
    await waitFor(() => expect(useLibrary.getState().lastRefreshAllAt).not.toBeNull());
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("찾기 모드에서는 찾기 패널을 보인다", async () => {
    useUi.setState({ navMode: "search" });
    render(<App />);
    expect(await screen.findByRole("searchbox")).toBeInTheDocument();
  });

  it("브라우저에서는 창 안의 메뉴 막대를 보이고, 메뉴에서 주소 등록 대화상자가 열린다", async () => {
    render(<App />);
    await screen.findByRole("tree");
    expect(screen.getByRole("menubar")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitem", { name: "파일" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /저장소 주소 등록/ }));
    expect(await screen.findByRole("dialog", { name: "저장소 주소 등록" })).toBeInTheDocument();
  });

  it("Ctrl+F는 찾기 패널을 열고 입력란에 초점을 준다", async () => {
    render(<App />);
    await screen.findByRole("tree");
    fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    expect(await screen.findByRole("searchbox")).toHaveFocus();
  });

  it("묶음 탭의 판을 우클릭하면 열기와 본문 복사가 보인다", async () => {
    render(<App />);
    await screen.findByRole("tree");
    const top = await mock.children(KEY, null);
    const sub = (await mock.children(KEY, top.folders.find((f) => f.name === "やる夫系")!.id)).folders[0];
    const b = (await mock.children(KEY, sub.id)).bundles[0];
    useTabs.getState().pin({ kind: "bundle", repoKey: KEY, id: b.id });
    const plates = within(await screen.findByRole("list", { name: b.title })).getAllByRole("listitem");
    fireEvent.contextMenu(plates[1]);
    const menu = within(screen.getByRole("menu"));
    expect(menu.getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["열기", "이전 모습 보기…", "AA 본문 복사Ctrl+Shift+C", "복사Ctrl+C", "잘라내기Ctrl+X", "붙여넣기Ctrl+V", "내 저장소에 담기…", "옮기기…", "삭제Delete"]);
    fireEvent.click(menu.getByRole("menuitem", { name: /AA 본문 복사/ }));
    await waitFor(() => expect(mock.lastCopied).not.toBeNull());
    // 메뉴의 동작 뒤에는 초점이 그 판으로 돌아온다
    expect(within(screen.getByRole("list", { name: b.title })).getAllByRole("listitem")[1]).toHaveFocus();
  });

  it("새 저장소에 묶음과 AA를 만들고 저장 지점을 만든 뒤, 더 고친 것을 실행 취소하면 저장 지점의 모습이다", async () => {
    render(<App />);
    await screen.findByRole("tree");
    // 새 저장소
    fireEvent.click(screen.getByRole("menuitem", { name: "파일" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /새 저장소 만들기/ }));
    const name = await screen.findByRole("textbox");
    fireEvent.change(name, { target: { value: "시험 서고" } });
    fireEvent.click(screen.getByRole("button", { name: "만들기" }));
    await waitFor(() => expect(useUi.getState().selection?.kind).toBe("repo"));
    // 새 묶음(탭으로 열린다). 이름 고치기는 그대로 둔다
    fireEvent.click(screen.getByRole("menuitem", { name: "파일" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /새 묶음/ }));
    await waitFor(() => expect(useTabs.getState().tabs.some((x) => x.target.kind === "bundle")).toBe(true));
    // AA 추가, 본문 입력
    fireEvent.click((await screen.findAllByRole("button", { name: "AA 추가" }))[0]);
    const body = await screen.findByRole("textbox", { name: /본문/ });
    fireEvent.change(body, { target: { value: "처음 본문" } });
    fireEvent.keyDown(body, { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(screen.queryByRole("textbox", { name: /본문/ })).toBeNull());
    expect(await screen.findByText("처음 본문")).toBeInTheDocument();
    // 제목 입력(속성 패널)
    const titleField = await screen.findByLabelText("제목");
    fireEvent.change(titleField, { target: { value: "첫 제목" } });
    fireEvent.keyDown(titleField, { key: "Enter" });
    await waitFor(() => expect(screen.getByLabelText("제목")).toHaveValue("첫 제목"));
    // 저장 지점 만들기
    const save = screen.getByRole("button", { name: "저장 지점 만들기" });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    const dialog = await screen.findByRole("dialog", { name: "저장 지점 만들기" });
    expect(dialog).toHaveTextContent("AA 1개 추가");
    expect(within(dialog).getAllByRole("listitem").some((r) => r.textContent?.includes("첫 제목"))).toBe(true);
    fireEvent.click(within(dialog).getByRole("button", { name: "만들기" }));
    await waitFor(() => expect(useUi.getState().flash).toBe("저장 지점을 만들었습니다"));
    await waitFor(() => expect(screen.getByRole("button", { name: "저장 지점 만들기" })).toBeDisabled());
    expect(screen.queryByTitle(/저장 지점 이후 변경 \d+건/)).toBeNull();
    // 본문 고치기
    const plate = within(screen.getByRole("list", { name: "새 묶음" })).getAllByRole("listitem")[0];
    fireEvent.click(plate);
    fireEvent.keyDown(plate, { key: "Enter" });
    const again = await screen.findByRole("textbox", { name: /본문/ });
    await waitFor(() => expect(again).toHaveFocus());
    fireEvent.change(again, { target: { value: "고친 본문" } });
    fireEvent.keyDown(again, { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(screen.queryByRole("textbox", { name: /본문/ })).toBeNull());
    expect(await screen.findByText("고친 본문")).toBeInTheDocument();
    expect((await screen.findAllByTitle("저장 지점 이후 변경 1건")).length).toBeGreaterThan(0);
    // 실행 취소
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(await screen.findByText("처음 본문")).toBeInTheDocument();
    expect(screen.queryByText("고친 본문")).toBeNull();
    expect(screen.getByLabelText("제목")).toHaveValue("첫 제목");
    await waitFor(() => expect(screen.queryByTitle(/저장 지점 이후 변경 \d+건/)).toBeNull());
  });

  it("남의 저장소의 묶음을 복사해 내 AA에 붙여넣고, AA를 위로 옮기고, 새 폴더로 끌어 넣은 뒤 실행 취소하면 처음과 같다", async () => {
    mock = createMock(accountWorld());
    setApiForTests(mock);
    /** 내 AA의 폴더, 묶음, 항목 전부 */
    const snapshot = async () => {
      const out: unknown[] = [];
      const walk = async (parent: string | null): Promise<void> => {
        const kids = await mock.children(LOCAL, parent);
        for (const f of kids.folders) {
          out.push(f);
          await walk(f.id);
        }
        for (const b of kids.bundles) out.push(await mock.bundle(LOCAL, b.id));
      };
      await walk(null);
      return out;
    };
    const first = await snapshot();
    const row = (name: RegExp) => screen.getAllByRole("treeitem", { name });
    const menu = (on: HTMLElement, item: RegExp) => {
      fireEvent.contextMenu(on);
      fireEvent.click(within(screen.getByRole("menu")).getByRole("menuitem", { name: item }));
    };
    const localBundles = async (parent: string | null) => (await mock.children(LOCAL, parent)).bundles;
    const idle = () => useEdits.getState().idle(LOCAL);

    render(<App />);
    await screen.findByRole("tree");
    // 남의 저장소를 펼치고 그 묶음을 복사해 내 AA에 붙여 넣는다
    fireEvent.click(within(row(/^샘플 서고/)[0]).getByTestId("twisty"));
    fireEvent.click(within(await screen.findByRole("treeitem", { name: /^やる夫系/ })).getByTestId("twisty"));
    fireEvent.click(within(await screen.findByRole("treeitem", { name: /^やる夫$/ })).getByTestId("twisty"));
    const subBundle = await screen.findByRole("treeitem", { name: /^表情/ });
    menu(subBundle, /^복사/);
    menu(row(/^내 AA/)[0], /^붙여넣기/);
    await waitFor(async () => expect((await localBundles(null)).map((b) => b.title)).toContain("表情"));
    const copied = (await localBundles(null)).find((b) => b.title === "表情")!;
    // 붙여 넣은 묶음을 탭으로 열고 둘째 AA를 Alt+위로 옮긴다
    // 내 AA의 최상위 묶음 줄(구독의 것은 더 깊다)
    const localRow = () => row(/^表情/).find((r) => r.getAttribute("aria-level") === "2")!;
    await waitFor(() => expect(localRow()).toBeTruthy());
    fireEvent.doubleClick(localRow());
    const plates = within(await screen.findByRole("list", { name: "表情" })).getAllByRole("listitem");
    const order = (await mock.bundle(LOCAL, copied.id)).entries.map((e) => e.id);
    fireEvent.click(plates[1]);
    plates[1].focus();
    fireEvent.keyDown(plates[1], { key: "ArrowUp", altKey: true });
    await waitFor(async () => expect((await mock.bundle(LOCAL, copied.id)).entries.map((e) => e.id)).not.toEqual(order));
    await idle();
    // 내 AA에 새 폴더를 만들고(이름은 그대로) 묶음을 그 폴더 줄에 끌어 넣는다
    menu(row(/^내 AA/)[0], /^새 폴더/);
    const rename = await within(screen.getByRole("tree")).findByRole("textbox");
    fireEvent.keyDown(rename, { key: "Enter" });
    await waitFor(() => expect(within(screen.getByRole("tree")).queryByRole("textbox")).toBeNull());
    await idle();
    const folder = (await mock.children(LOCAL, null)).folders.find((f) => f.name === "새 폴더")!;
    const target = await screen.findByRole("treeitem", { name: /^새 폴더/ });
    const source = localRow();
    fireEvent.pointerDown(source, { button: 0, clientX: 50, clientY: 50 });
    fireEvent.pointerMove(window, { clientX: 50, clientY: 60, buttons: 1 });
    fireEvent.pointerEnter(target);
    fireEvent.pointerMove(target, { clientX: 50, clientY: 70, buttons: 1 });
    expect(target).toHaveAttribute("data-drop", "into");
    fireEvent.pointerUp(window, { clientX: 50, clientY: 70 });
    await waitFor(async () => expect((await localBundles(folder.id)).map((b) => b.id)).toEqual([copied.id]));
    await idle();
    expect(useDrag.getState().carry).toBeNull();
    expect((await screen.findAllByTitle(/저장 지점 이후 변경 \d+건/)).length).toBeGreaterThan(0);
    // 붙여넣기, 옮기기, 폴더 만들기, 끌어 넣기를 하나씩 되돌린다
    for (let i = 0; i < 4; i++) {
      const before = JSON.stringify(await snapshot());
      fireEvent.keyDown(window, { key: "z", ctrlKey: true });
      await waitFor(async () => expect(JSON.stringify(await snapshot())).not.toBe(before));
      await idle();
    }
    expect(await snapshot()).toEqual(first);
    await waitFor(() => expect(screen.queryByTitle(/저장 지점 이후 변경 \d+건/)).toBeNull());
  });

  it("끝에서 끝까지: MLT 폴더 가져오기 → 저장 지점 → 고치고 지우기 → 이력에서 되살리기 → 이전 모습으로 되돌리기 → 변경 줄 되돌리기 → 내보내기", async () => {
    mock = createMock(accountWorld());
    setApiForTests(mock);
    const row = (name: RegExp) => screen.getAllByRole("treeitem", { name });
    const menu = async (on: HTMLElement, item: RegExp) => {
      fireEvent.contextMenu(on);
      fireEvent.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: item }));
    };
    const idle = () => act(async () => { await useEdits.getState().idle(LOCAL); });
    const bodyIn = async (bundle: string, id: string) => {
      const e = (await mock.bundle(LOCAL, bundle)).entries.find((x) => x.id === id);
      return e?.kind === "aa" ? e.body : null;
    };
    const savePoint = async () => {
      const save = screen.getByRole("button", { name: "저장 지점 만들기" });
      await waitFor(() => expect(save).toBeEnabled());
      fireEvent.click(save);
      const dialog = await screen.findByRole("dialog", { name: "저장 지점 만들기" });
      // 대화상자의 변경 목록에는 되돌리기 단추가 없다
      expect(within(dialog).queryByRole("button", { name: "저장된 모습으로 되돌리기" })).toBeNull();
      fireEvent.click(within(dialog).getByRole("button", { name: "만들기" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await waitFor(() => expect(screen.getByRole("button", { name: "저장 지점 만들기" })).toBeDisabled());
      await idle();
    };
    mock.setPicked("folder", "/가짜/MLT");
    mock.setPicked("save", "/가짜/내보냄/基本.mlt");

    render(<App />);
    await screen.findByRole("tree");

    // MLT 폴더 가져오기: 불확실한 파일을 cp949로 읽는다
    await menu(row(/^내 AA/)[0], /^MLT 폴더 가져오기/);
    const importDialog = await screen.findByRole("dialog", { name: "MLT 가져오기" });
    await within(importDialog).findByText("글자가 맞는지 확인해 주세요");
    fireEvent.change(within(importDialog).getByRole("combobox", { name: "불확실 (기타)의 인코딩" }), { target: { value: "cp949" } });
    await within(importDialog).findByText("안녕하세요 반갑습니다");
    fireEvent.click(within(importDialog).getByRole("button", { name: "가져오기" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "MLT 가져오기" })).toBeNull());
    await idle();
    expect(useUi.getState().flash).toBe("묶음 3개를 가져왔습니다");

    // 가져온 묶음들이 트리에 보인다
    const mltFolder = (await mock.children(LOCAL, null)).folders.find((f) => f.name === "MLT")!;
    const yaruo = (await mock.children(LOCAL, mltFolder.id)).folders.find((f) => f.name === "やる夫")!;
    const etc = (await mock.children(LOCAL, mltFolder.id)).folders.find((f) => f.name === "기타")!;
    const basic = (await mock.children(LOCAL, yaruo.id)).bundles.find((b) => b.title === "基本")!;
    expect((await mock.children(LOCAL, etc.id)).bundles.map((b) => b.title)).toEqual(["불확실"]);
    const unsure = (await mock.bundle(LOCAL, (await mock.children(LOCAL, etc.id)).bundles[0].id)).entries[0];
    expect(unsure.kind === "aa" && unsure.body).toBe("안녕하세요 반갑습니다");
    expect(await screen.findByRole("treeitem", { name: /^MLT/ })).toBeInTheDocument();
    expect(await screen.findByRole("treeitem", { name: /^基本/ })).toBeInTheDocument();
    expect(screen.getByRole("treeitem", { name: /^表情/ })).toBeInTheDocument();
    // 가져오면 첫 묶음(やる夫)이 드러나고, 기타 폴더는 접혀 있다
    expect(screen.queryByRole("treeitem", { name: /^불확실/ })).toBeNull();
    const etcRow = screen.getByRole("treeitem", { name: /^기타/ });
    expect(etcRow).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(within(etcRow).getByTestId("twisty"));
    expect(await screen.findByRole("treeitem", { name: /^불확실/ })).toBeInTheDocument();

    // 저장 지점 1
    await savePoint();

    // AA 하나의 본문을 고치고 저장 지점 2
    fireEvent.doubleClick(screen.getByRole("treeitem", { name: /^基本/ }));
    const plates = () => within(screen.getByRole("list", { name: "基本" })).getAllByRole("listitem");
    await waitFor(() => expect(plates()).toHaveLength(3));
    const target = (await mock.bundle(LOCAL, basic.id)).entries[0];
    const original = target.kind === "aa" ? target.body : "";
    fireEvent.click(plates()[0]);
    fireEvent.keyDown(plates()[0], { key: "Enter" });
    const editor = await screen.findByRole("textbox", { name: /본문/ });
    fireEvent.change(editor, { target: { value: "고친 본문" } });
    fireEvent.keyDown(editor, { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(screen.queryByRole("textbox", { name: /본문/ })).toBeNull());
    await idle();
    expect(await bodyIn(basic.id, target.id)).toBe("고친 본문");
    await savePoint();

    // 그 AA를 지우고 저장 지점 3
    await menu(plates()[0], /^삭제/);
    await idle();
    await waitFor(() => expect(plates()).toHaveLength(2));
    expect(await bodyIn(basic.id, target.id)).toBeNull();
    await savePoint();

    // 이력 패널에 줄 넷: 지움, 고침, 가져오기, 만듦
    fireEvent.click(screen.getByRole("menuitem", { name: "보기" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^이력/ }));
    const historyRows = () => within(screen.getByRole("list", { name: "이력" })).getAllByRole("button");
    await waitFor(() => expect(historyRows()).toHaveLength(4));
    expect(historyRows()[3]).toHaveTextContent("저장소를 만듦");

    // 셋째 저장 지점(지움) 탭에서 지운 AA를 되살린다
    fireEvent.click(historyRows()[0]);
    const changes = await screen.findByRole("list", { name: "변경 목록" });
    const removedRow = within(changes).getByText(/^삭제 · /).closest("[role=listitem]") as HTMLElement;
    fireEvent.click(within(removedRow).getByRole("button", { name: "되살리기" }));
    await waitFor(() => expect(useUi.getState().flash).toBe("되살렸습니다"));
    await idle();
    expect(await bodyIn(basic.id, target.id)).toBe("고친 본문");
    await waitFor(() => expect(useTabs.getState().activeId).toBe(`bundle:${LOCAL}:${basic.id}`));
    expect(useUi.getState().selection).toEqual({ repoKey: LOCAL, kind: "aa", id: target.id, bundleId: basic.id });

    // 이전 모습 탭에서 첫 모습(가져온 때)으로 되돌린다
    await waitFor(() => expect(plates()).toHaveLength(3));
    const revived = plates().find((p) => p.getAttribute("aria-current") === "true")!;
    expect(revived).toHaveTextContent("고친 본문");
    await menu(revived, /^이전 모습 보기/);
    const versionList = await screen.findByRole("group", { name: "이전 모습 목록" });
    await waitFor(() => expect(within(versionList).getAllByRole("region")).toHaveLength(3));
    const vs = within(versionList).getAllByRole("region");
    expect(vs[0]).toHaveTextContent("이때 지워졌습니다");
    expect(vs[1]).toHaveTextContent("고친 본문");
    fireEvent.click(within(vs[2]).getByRole("button", { name: "이 모습으로 되돌리기" }));
    await waitFor(() => expect(useUi.getState().flash).toBe("되돌렸습니다"));
    await idle();
    expect(await bodyIn(basic.id, target.id)).toBe(original);
    await waitFor(() => expect(useTabs.getState().activeId).toBe(`bundle:${LOCAL}:${basic.id}`));

    // "저장 지점 이후 변경"의 줄을 모두 되돌리면 노란 표시(트리의 점, 탭의 점, 건수)가 사라진다
    fireEvent.click(screen.getByRole("button", { name: "탐색" }));
    await waitFor(() => expect(within(screen.getByRole("tree")).getAllByRole("img", { name: /^저장 지점 이후 변경 \d+건$/ }).length).toBeGreaterThan(0));
    const pending = await screen.findByRole("region", { name: "저장 지점 이후 변경" });
    expect(document.querySelectorAll("[data-unsaved]").length).toBeGreaterThan(0);
    expect(screen.getAllByTitle(/^저장 지점 이후 변경 \d+건$/).length).toBeGreaterThan(0);
    let reverted = 0;
    for (let i = 0; i < 10; i++) {
      const buttons = within(pending).queryAllByRole("button", { name: "저장된 모습으로 되돌리기" });
      if (buttons.length === 0) break;
      act(() => useUi.setState({ flash: null }));
      fireEvent.click(buttons[0]);
      await waitFor(() => expect(useUi.getState().flash).toBe("되돌렸습니다"));
      await idle();
      reverted++;
    }
    expect(reverted).toBeGreaterThan(0);
    expect(within(pending).getByText("바뀐 것이 없습니다")).toBeInTheDocument();
    await waitFor(() => expect(document.querySelectorAll("[data-unsaved]")).toHaveLength(0));
    expect(screen.queryAllByTitle(/^저장 지점 이후 변경 \d+건$/)).toHaveLength(0);
    expect(await bodyIn(basic.id, target.id)).toBeNull();

    // 묶음 하나를 MLT로 내보내면 mock.exported에 글이 있다
    await menu(screen.getByRole("treeitem", { name: /^基本/ }), /^MLT로 내보내기/);
    const exportDialog = await screen.findByRole("dialog", { name: "MLT로 내보내기" });
    const go = await within(exportDialog).findByRole("button", { name: "내보내기" });
    await waitFor(() => expect(go).toBeEnabled());
    fireEvent.click(go);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "MLT로 내보내기" })).toBeNull());
    const written = mock.exported["/가짜/내보냄/基本.mlt"];
    expect(written).toBeTruthy();
    expect(written).toContain("[SPLIT]");
  });

  it("끝에서 끝까지: 만들기 → 처음 게시(로그인하고 옮기기) → 고치기 → 다른 곳의 변경과 합쳐 다시 게시 → 로그아웃하면 서랍이 바뀌고 다시 로그인하면 돌아온다", async () => {
    render(<App />);
    await screen.findByRole("tree");
    const menu = (bar: string, item: RegExp) => {
      fireEvent.click(screen.getByRole("menuitem", { name: bar }));
      fireEvent.click(screen.getByRole("menuitem", { name: item }));
    };
    const addAa = async (body: string) => {
      fireEvent.click((await screen.findAllByRole("button", { name: "AA 추가" }))[0]);
      const field = await screen.findByRole("textbox", { name: /본문/ });
      fireEvent.change(field, { target: { value: body } });
      fireEvent.keyDown(field, { key: "Enter", ctrlKey: true });
      await waitFor(() => expect(screen.queryByRole("textbox", { name: /본문/ })).toBeNull());
      expect(await screen.findByText(body)).toBeInTheDocument();
    };
    const plates = (title: string) => within(screen.getByRole("list", { name: title })).getAllByRole("listitem");

    // 1. 로그인하지 않은 채 새 저장소와 묶음과 AA 하나, 저장 지점 "첫 묶음"
    menu("파일", /새 저장소 만들기/);
    fireEvent.change(await screen.findByRole("textbox"), { target: { value: "내 얼굴들" } });
    fireEvent.click(screen.getByRole("button", { name: "만들기" }));
    await waitFor(() => expect(useUi.getState().selection?.kind).toBe("repo"));
    menu("파일", /새 묶음/);
    await waitFor(() => expect(useTabs.getState().tabs.some((x) => x.target.kind === "bundle")).toBe(true));
    await addAa("첫 얼굴");
    const local = (await mock.repos()).find((r) => r.title === "내 얼굴들")!;
    expect(local.linked).toBe(false);
    const save = screen.getByRole("button", { name: "저장 지점 만들기" });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    const saveDialog = await screen.findByRole("dialog", { name: "저장 지점 만들기" });
    fireEvent.change(within(saveDialog).getByPlaceholderText("메모 (선택)"), { target: { value: "첫 묶음" } });
    fireEvent.click(within(saveDialog).getByRole("button", { name: "만들기" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // 2. 저장 지점 없이 AA를 하나 더
    await addAa("둘째 얼굴");
    const bundleId = useTabs.getState().tabs.find((x) => x.target.kind === "bundle")!.target.id;
    const title = (await mock.children(local.key, null)).bundles.find((b) => b.id === bundleId)!.title;
    expect(plates(title)).toHaveLength(2);
    fireEvent.click(plates(title)[0]);
    const pickedId = useUi.getState().selection?.id;
    expect(useUi.getState().selection).toMatchObject({ repoKey: local.key, kind: "aa" });
    await useEdits.getState().idle(local.key);

    // 3. 저장소 메뉴 › 원격 저장소에 게시… → 로그인(바로 승인) → 이 저장소를 계정으로 옮기기 → 기본 이름으로 게시
    const oldKey = local.key;
    const calls: unknown[][] = [];
    for (const k of Object.keys(mock) as (keyof MockApi)[]) {
      const fn = mock[k];
      if (typeof fn !== "function") continue;
      const real = (fn as (...a: unknown[]) => unknown).bind(mock);
      (mock as unknown as Record<string, unknown>)[k] = (...a: unknown[]) => {
        calls.push([k, ...a]);
        return real(...a);
      };
    }
    menu("저장소", /원격 저장소에 게시/);
    const first = await screen.findByRole("dialog", { name: "원격 저장소에 게시" });
    await waitFor(() => expect(within(first).getByRole("button", { name: "게시" })).toBeEnabled());
    expect(within(first).getByText("지금까지의 저장 지점 1개도 이력으로 함께 올라갑니다.")).toBeInTheDocument();
    let sawLogin = false;
    const offLogin = useUi.subscribe((u) => { if (u.dialog?.kind === "login") sawLogin = true; });
    fireEvent.click(within(first).getByRole("button", { name: "게시" }));
    // 로그인 안 함 서랍에 다른 저장소(샘플)도 있으므로, 이 저장소만 옮길지 모두 옮길지 묻는다
    const move = await screen.findByRole("dialog", { name: "저장소 옮기기" });
    expect(move).toHaveTextContent("다른 저장소 1개도 함께 옮길까요?");
    fireEvent.click(within(move).getByRole("button", { name: "이 저장소만 옮기기" }));
    await waitFor(() => expect(useUi.getState().flash).toMatch(/^tuna\/.+\(으\)로 게시했습니다$/));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    offLogin();
    expect(sawLogin).toBe(true);
    expect(useSession.getState().session).toMatchObject({ profile: "u1" });
    const published = (await mock.repos()).find((r) => r.title === "내 얼굴들")!;
    const newKey = published.key;
    expect(newKey).toMatch(/^tuna\//);
    expect(published).toMatchObject({ linked: true, owned: true });
    // 옛 키 검사는 처음 게시 호출 바로 다음 호출부터
    const after = calls.findIndex((c) => c[0] === "firstPublish") + 1;
    expect(after).toBeGreaterThan(0);
    await useEdits.getState().idle(newKey);
    // 로그인으로 계정의 서랍으로 바뀌어 탭과 고른 것은 비었다. 옛 키의 것은 남지 않는다
    expect(useLibrary.getState().repos.some((r) => r.key === oldKey)).toBe(false);
    expect(useTabs.getState().tabs.some((x) => x.target.repoKey === oldKey)).toBe(false);
    expect(useUi.getState().selection?.repoKey).not.toBe(oldKey);
    // 트리에서 새 키의 묶음을 다시 연다. 처음 게시는 AA를 그대로 올렸다
    const treeRow = (await screen.findAllByRole("treeitem", { name: /^내 얼굴들/ })).find((r) => r.getAttribute("aria-level") === "1")!;
    expect(screen.getAllByRole("treeitem", { name: /^내 얼굴들/ })).toHaveLength(1);
    if (treeRow.getAttribute("aria-expanded") !== "true") fireEvent.click(within(treeRow).getByTestId("twisty"));
    fireEvent.doubleClick(await screen.findByRole("treeitem", { name: new RegExp(`^${title}`) }));
    await waitFor(() => expect(plates(title)).toHaveLength(2));
    expect(useTabs.getState().tabs.find((x) => x.target.kind === "bundle")!.target).toEqual({ kind: "bundle", repoKey: newKey, id: bundleId });
    fireEvent.click(plates(title)[0]);
    expect(useUi.getState().selection).toMatchObject({ repoKey: newKey, kind: "aa", id: pickedId });
    // 계정의 서랍에는 원래 있던 저장소도 보인다. 옮기지 않은 샘플은 계정의 서랍에 원래 있던 것 하나뿐이다
    expect(screen.getByRole("treeitem", { name: /^특수효과/ })).toBeInTheDocument();
    expect(useLibrary.getState().repos.filter((r) => r.key === KEY)).toHaveLength(1);
    // 옵션 띠: 게시(꺼짐). 이력에 첫 묶음과 요약 줄
    expect(screen.getByRole("button", { name: "게시" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "저장 지점 만들기" })).toBeNull();
    fireEvent.click(screen.getByRole("menuitem", { name: "보기" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^이력/ }));
    const historyRows = () => within(screen.getByRole("list", { name: "이력" })).getAllByRole("button");
    await waitFor(() => expect(historyRows().length).toBeGreaterThanOrEqual(3));
    expect(historyRows().some((r) => r.textContent?.includes("첫 묶음"))).toBe(true);
    expect(historyRows().some((r) => r.textContent?.includes("AA 1개 추가"))).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "탐색" }));

    // 4. AA의 제목을 고친다
    fireEvent.click(plates(title)[0]);
    const titleField = await screen.findByLabelText("제목");
    fireEvent.change(titleField, { target: { value: "웃는 얼굴" } });
    fireEvent.keyDown(titleField, { key: "Enter" });
    await waitFor(() => expect(screen.getByTitle("게시하지 않은 변경 1건")).toBeInTheDocument());
    await useEdits.getState().idle(newKey);

    // 5. 다른 기기가 같은 묶음에 AA를 더한다
    mock.remoteEdit(newKey, { op: "add_aa", bundle: bundleId, after: null, title: "다른 곳의 얼굴", body: "먼 얼굴" });

    // 6. Mod+Shift+P → 올라갈 변경과 먼저 받아 합칠 변경 → 게시
    fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
    const dialog = await screen.findByRole("dialog", { name: "'main' 브랜치 게시" });
    expect(await within(dialog).findByText("올라갈 변경")).toBeInTheDocument();
    expect(within(dialog).getByText("먼저 받아 합칠 변경")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "게시" }));
    await waitFor(() => expect(useUi.getState().flash).toBe("다른 곳의 변경과 합쳐 게시했습니다"));
    await waitFor(() => expect(plates(title)).toHaveLength(3));
    await waitFor(() => expect(screen.queryByTitle(/게시하지 않은 변경 \d+건/)).toBeNull());
    expect(screen.getByRole("button", { name: "게시" })).toBeDisabled();

    // 7. 로그아웃(남겨 두기): 로그인 안 함 서랍으로 바뀌어 이 저장소는 보이지 않는다
    fireEvent.click(screen.getByRole("button", { name: "tuna" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "로그아웃" }));
    const confirm = await screen.findByRole("dialog", { name: "로그아웃" });
    expect(within(confirm).getByRole("radio", { name: "이 컴퓨터에 남겨 두기" })).toBeChecked();
    fireEvent.click(within(confirm).getByRole("button", { name: "로그아웃" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByRole("button", { name: "로그인" })).toBeInTheDocument();
    await waitFor(() => expect(useLibrary.getState().repos.map((r) => r.key)).toEqual([KEY]));
    expect(screen.queryByRole("treeitem", { name: /^내 얼굴들/ })).toBeNull();
    expect(useTabs.getState().tabs.some((x) => x.target.repoKey === newKey)).toBe(false);

    // 8. 다시 로그인하면 계정의 서랍이 그대로 돌아온다(샘플은 옮기지 않는다)
    fireEvent.click(screen.getByRole("button", { name: "로그인" }));
    const again = await screen.findByRole("dialog", { name: "저장소 옮기기" });
    fireEvent.click(within(again).getByRole("button", { name: "옮기지 않기" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByRole("treeitem", { name: /^내 얼굴들/ })).toBeInTheDocument();
    expect(useLibrary.getState().repos.find((r) => r.key === newKey)).toMatchObject({ linked: true, pending: 0 });

    // 처음 게시 뒤로는 옛 키를 백엔드에 묻지 않았다
    expect(calls.slice(after).filter((c) => JSON.stringify(c).includes(oldKey))).toEqual([]);
    expect(oldKey).toMatch(/^@local\//);
  });

  it("끝에서 끝까지: 브랜치 만들기 → 고치기 → 제안 보내기 → 받은 제안 배지 → 검토 탭 → 답변을 남기고 수락하면 기본 브랜치에 들어가고 보낸 제안이 받아들여짐", async () => {
    mock.signIn(DEFAULT_ACCOUNT);
    render(<App />);
    await screen.findByRole("tree");
    const menu = (bar: string, item: RegExp) => {
      fireEvent.click(screen.getByRole("menuitem", { name: bar }));
      fireEvent.click(screen.getByRole("menuitem", { name: item }));
    };
    const repo = () => useLibrary.getState().repos.find((r) => r.key === CLUB)!;
    const clubRow = () => screen.getAllByRole("treeitem", { name: /^공용 1관/ }).find((r) => r.getAttribute("aria-level") === "1")!;
    fireEvent.click(await screen.findByRole("treeitem", { name: /^공용 1관/ }));
    await waitFor(() => expect(useUi.getState().selection).toEqual({ repoKey: CLUB, kind: "repo", id: CLUB }));

    // 1. 기본 브랜치는 고칠 수 없으니 새 브랜치를 만든다
    expect(repo()).toMatchObject({ branch: "main", editable: false });
    menu("저장소", /^새 브랜치/);
    const make = await screen.findByRole("dialog", { name: "새 브랜치" });
    fireEvent.change(within(make).getByRole("textbox"), { target: { value: "제목-고침" } });
    fireEvent.click(within(make).getByRole("button", { name: "만들고 바꾸기" }));
    await waitFor(() => expect(repo()).toMatchObject({ branch: "제목-고침", editable: true }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // 2. 제목을 고친다
    await act(async () => { await useEdits.getState().apply(CLUB, { op: "set_repo_title", title: "공용 1관(고침)" }); });
    await waitFor(() => expect(repo().pending).toBe(1));

    // 3. 제안 보내기: 메시지의 첫 줄이 제목이 된다
    menu("저장소", /^제안 보내기/);
    const send = await screen.findByRole("dialog", { name: "제안 보내기" });
    await waitFor(() => expect(within(send).getByRole("button", { name: "보내기" })).toBeEnabled());
    fireEvent.change(within(send).getByRole("textbox"), { target: { value: "저장소 이름을 고칩니다\n괄호를 붙였습니다" } });
    fireEvent.click(within(send).getByRole("button", { name: "보내기" }));
    await waitFor(() => expect(useUi.getState().flash).toBe("제안을 보냈습니다. 결과가 나오면 알려 드립니다."));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByRole("button", { name: "제안 기다리는 중" })).toBeInTheDocument();

    // 4. 쓸 수 있는 저장소라 받은 제안에도 들어온다: 트리의 배지를 누르면 왼쪽에 제안 목록이 열린다
    await waitFor(() => expect(repo().inbox).toBe(3));
    fireEvent.click(within(clubRow()).getByRole("button", { name: "받은 제안 3건" }));
    const inbox = await screen.findByRole("region", { name: "받은 제안 (3)" });
    const row = await within(inbox).findByRole("button", { name: /저장소 이름을 고칩니다/ });
    expect(row).toHaveTextContent("내가 보낸 제안");
    fireEvent.click(row);

    // 5. 가운데에 검토 탭, 오른쪽에 제안 메시지와 수락
    const tab = useTabs.getState().tabs.find((x) => x.target.kind === "review")!;
    expect(tab).toMatchObject({ pinned: true, title: "저장소 이름을 고칩니다" });
    expect(useTabs.getState().activeId).toBe(tab.id);
    expect(await screen.findByRole("heading", { name: "저장소 이름을 고칩니다" })).toBeInTheDocument();
    expect(screen.getByText("변경 1건")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "저장소와 폴더 · 변경 1건" }));
    expect(await screen.findByRole("button", { name: "저장소 정보 변경" })).toBeInTheDocument();
    const side = screen.getByRole("region", { name: "제안" });
    expect(within(side).getByText(/괄호를 붙였습니다/)).toBeInTheDocument();
    fireEvent.change(within(side).getByRole("textbox", { name: "답변 (선택)" }), { target: { value: "좋습니다" } });
    fireEvent.click(within(side).getByRole("button", { name: "수락" }));
    await waitFor(() => expect(useUi.getState().flash).toBe("제안을 수락했습니다"));

    // 6. 탭이 닫히고, 받은 제안은 2건, 내가 보낸 제안은 받아들여짐(답변과 함께)
    expect(useTabs.getState().tabs.some((x) => x.target.kind === "review")).toBe(false);
    await waitFor(() => expect(repo().inbox).toBe(2));
    await waitFor(() => expect(useSent.getState().list.find((p) => p.key === CLUB && p.branch === "제목-고침")).toMatchObject({ state: "accepted", reply: "좋습니다" }));
    await mock.switchBranch(CLUB, "main");
    expect((await mock.repos()).find((r) => r.key === CLUB)?.title).toBe("공용 1관(고침)");
  });
});
