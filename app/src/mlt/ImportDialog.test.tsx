import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DialogHost } from "../actions/DialogHost";
import { createMock, setApiForTests, type Api, type MltEncoding, type MockApi, type ScannedFile } from "../api";
import { useEdits } from "../state/edits";
import { accountWorld } from "../test/worlds";
import { useLibrary } from "../state/library";
import { useTabs } from "../state/tabs";
import { folderNodeId } from "../nav/treeModel";
import { useTreeData } from "../nav/useTreeData";
import { useUi } from "../state/ui";

const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const tabs0 = useTabs.getState();
const edits0 = useEdits.getState();
const tree0 = useTreeData.getState();
const LOCAL = "@local/sample00001";
const BASIC = "/가짜/MLT/やる夫/基本.mlt";
const UNSURE = "/가짜/MLT/기타/불확실.mlt";
const EMPTY = "/가짜/MLT/빈.mlt";
let mock: MockApi;
let practice = "";

const open = (paths: string[], parent: string | null = null) =>
  act(() => useUi.getState().openDialog({ kind: "importMlt", repoKey: LOCAL, parent, paths }));
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const titlesIn = async (parent: string | null) => (await mock.children(LOCAL, parent)).bundles.map((b) => b.title);

beforeEach(async () => {
  mock = createMock(accountWorld());
  setApiForTests(mock);
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  useTabs.setState(tabs0, true);
  useEdits.setState(edits0, true);
  useTreeData.setState(tree0, true);
  await useLibrary.getState().load();
  practice = (await mock.children(LOCAL, null)).folders[0].id;
});

describe("MLT 가져오기 대화상자", () => {
  it("훑는 동안 진행 문구를 보이고, 훑은 뒤 묶음 수와 AA 수와 받는 자리를 보인다", async () => {
    await open([BASIC, UNSURE]);
    render(<DialogHost />);
    expect(screen.getByRole("dialog", { name: "MLT 가져오기" })).toBeInTheDocument();
    expect(screen.getByText("파일을 살펴보는 중… 0 / 2")).toBeInTheDocument();
    await screen.findByText("묶음 2개, AA 4개를 '내 AA'에 가져옵니다");
    expect(screen.queryByText(/살펴보는 중/)).toBeNull();
    expect(screen.getByRole("button", { name: "가져오기" })).toBeEnabled();
  });

  it("받는 자리가 폴더면 그 폴더 이름을 쓴다", async () => {
    await open([BASIC], practice);
    render(<DialogHost />);
    await screen.findByText("묶음 1개, AA 3개를 '연습'에 가져옵니다");
  });

  it("불확실한 파일만 줄로 나오고, 인코딩을 cp949로 바꾸면 미리보기가 한글이 된다", async () => {
    await open([BASIC, UNSURE]);
    render(<DialogHost />);
    await screen.findByText("글자가 맞는지 확인해 주세요");
    expect(screen.getAllByRole("combobox", { name: /의 인코딩$/ })).toHaveLength(1);
    const select = screen.getByRole("combobox", { name: "불확실의 인코딩" });
    expect(select).toHaveValue("shift_jis");
    expect(screen.getByLabelText("불확실 미리보기")).toHaveTextContent("ｾﾈｳ逾ﾏｼｼｿ茨");
    await userEvent.selectOptions(select, "cp949");
    await screen.findByText("안녕하세요 반갑습니다");
    expect(screen.getByLabelText("불확실 미리보기")).not.toHaveTextContent("ｾﾈｳ");
    expect(select).toHaveValue("cp949");
  });

  it("인코딩 고르기에 세 가지가 있고 미리보기는 AA 글꼴 판이다", async () => {
    await open([UNSURE]);
    render(<DialogHost />);
    const select = await screen.findByRole("combobox", { name: "불확실의 인코딩" });
    expect(within(select).getAllByRole("option").map((o) => o.textContent)).toEqual(["UTF-8", "Shift_JIS", "한국어(CP949)"]);
    expect(screen.getByLabelText("불확실 미리보기").style.fontFamily).toBe("var(--aa)");
  });

  it('"모두 이 인코딩으로"가 불확실한 줄 전부를 바꾼다', async () => {
    mock.mltFiles["/가짜/MLT/기타/불확실2.mlt"] = {
      sure: false, encoding: "shift_jis", textBy: { shift_jis: "ｱｲｳ", cp949: "둘째 한글" },
    };
    await open([BASIC, UNSURE, "/가짜/MLT/기타/불확실2.mlt"]);
    render(<DialogHost />);
    await screen.findByText("글자가 맞는지 확인해 주세요");
    expect(screen.getAllByRole("combobox", { name: /의 인코딩$/ })).toHaveLength(2);
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "모두 이 인코딩으로" }), "cp949");
    await screen.findByText("둘째 한글");
    expect(screen.getByText("안녕하세요 반갑습니다")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "불확실의 인코딩" })).toHaveValue("cp949");
    expect(screen.getByRole("combobox", { name: "불확실2의 인코딩" })).toHaveValue("cp949");
  });

  it("인코딩을 연달아 바꾸면 마지막으로 고른 것이 이긴다", async () => {
    await open([UNSURE]);
    render(<DialogHost />);
    const select = await screen.findByRole("combobox", { name: "불확실의 인코딩" });
    fireEvent.change(select, { target: { value: "cp949" } });
    fireEvent.change(select, { target: { value: "utf8" } });
    await settle();
    expect(select).toHaveValue("utf8");
    expect(screen.queryByText("안녕하세요 반갑습니다")).toBeNull();
  });

  it("건너뛴 파일의 수와 이유가 보이고, 가져올 것이 없으면 단추가 꺼져 있다", async () => {
    await open([EMPTY, "/가짜/MLT/없는.mlt"]);
    render(<DialogHost />);
    await screen.findByText("가져올 수 없는 파일 2개");
    expect(screen.getByText(/AA가 없는 파일/)).toBeInTheDocument();
    expect(screen.getByText(/읽을 수 없는 파일/)).toBeInTheDocument();
    expect(screen.getByText("빈.mlt")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "가져오기" })).toBeDisabled();
  });

  it("가져오면 받는 폴더에 묶음이 생기고 첫 묶음이 골라지고 알림이 뜨고 되돌리기 한 번으로 사라진다", async () => {
    await open([BASIC, UNSURE], practice);
    render(<DialogHost />);
    await screen.findByText(/묶음 2개/);
    await userEvent.click(screen.getByRole("button", { name: "가져오기" }));
    await vi_waitDialogClosed();
    expect(await titlesIn(practice)).toEqual(expect.arrayContaining(["基本", "불확실"]));
    const first = (await mock.children(LOCAL, practice)).bundles.find((b) => b.title === "基本")!;
    expect(useUi.getState().selection).toEqual({ repoKey: LOCAL, kind: "bundle", id: first.id });
    // 고른 묶음이 미리보기 탭으로도 열린다(속성 패널이 그 탭의 묶음을 읽는다)
    const active = useTabs.getState().tabs.find((x) => x.id === useTabs.getState().activeId);
    expect(active?.target).toEqual({ kind: "bundle", repoKey: LOCAL, id: first.id });
    expect(useUi.getState().flash).toBe("묶음 2개를 가져왔습니다");
    expect(useTreeData.getState().expanded.has(folderNodeId(LOCAL, practice))).toBe(true);
    expect(useEdits.getState().pending[LOCAL].changes.length).toBeGreaterThan(0);
    await act(async () => { await useEdits.getState().undo(LOCAL); });
    expect(await titlesIn(practice)).not.toContain("基本");
  });

  it("고른 인코딩으로 가져온다", async () => {
    await open([UNSURE]);
    render(<DialogHost />);
    await userEvent.selectOptions(await screen.findByRole("combobox", { name: "불확실의 인코딩" }), "cp949");
    await screen.findByText("안녕하세요 반갑습니다");
    await userEvent.click(screen.getByRole("button", { name: "가져오기" }));
    await vi_waitDialogClosed();
    const b = (await mock.children(LOCAL, null)).bundles.find((x) => x.title === "불확실")!;
    const view = await mock.bundle(LOCAL, b.id);
    expect(view.entries[0]).toMatchObject({ kind: "aa", body: "안녕하세요 반갑습니다" });
  });

  it("가져오기가 실패하면 오류 문구가 보이고 닫히지 않고 단추가 다시 켜진다", async () => {
    await open([BASIC]);
    render(<DialogHost />);
    await screen.findByText(/묶음 1개/);
    mock.failNext("importMlt", { code: "read_only", key: LOCAL });
    await userEvent.click(screen.getByRole("button", { name: "가져오기" }));
    await screen.findByText("이 저장소는 고칠 수 없습니다");
    expect(useUi.getState().dialog).not.toBeNull();
    expect(screen.getByRole("button", { name: "가져오기" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "취소" })).toBeEnabled();
    // 다시 시도하면 가져온다
    await userEvent.click(screen.getByRole("button", { name: "가져오기" }));
    await vi_waitDialogClosed();
    expect(await titlesIn(null)).toContain("基本");
  });

  it("일하는 동안 Esc와 취소가 닫지 않는다", async () => {
    await open([BASIC]);
    render(<DialogHost />);
    await screen.findByText(/묶음 1개/);
    fireEvent.click(screen.getByRole("button", { name: "가져오기" }));
    expect(screen.getByRole("button", { name: /가져오는 중/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: "취소" })).toBeDisabled();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(useUi.getState().dialog).not.toBeNull();
    await vi_waitDialogClosed();
  });

  it("훑는 동안과 훑은 뒤에는 Esc로 닫는다", async () => {
    await open([BASIC]);
    render(<DialogHost />);
    await screen.findByText(/묶음 1개/);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(useUi.getState().dialog).toBeNull();
  });

  it("닫은 뒤에 끝난 훑기 결과는 아무 것도 바꾸지 않는다", async () => {
    await open([BASIC]);
    render(<DialogHost />);
    fireEvent.keyDown(document.body, { key: "Escape" });
    await settle();
    expect(useUi.getState().dialog).toBeNull();
    expect(useUi.getState().flash).toBeNull();
  });

  it("조합 중의 Enter는 가져오지 않고, 그 밖의 Enter는 가져온다", async () => {
    await open([BASIC]);
    render(<DialogHost />);
    await screen.findByText(/묶음 1개/);
    const dlg = screen.getByRole("dialog");
    fireEvent.keyDown(dlg, { key: "Enter", isComposing: true });
    fireEvent.keyDown(dlg, { key: "Enter", keyCode: 229 });
    await settle();
    expect(await titlesIn(null)).not.toContain("基本");
    expect(useUi.getState().dialog).not.toBeNull();
    fireEvent.keyDown(dlg, { key: "Enter" });
    await vi_waitDialogClosed();
    expect(await titlesIn(null)).toContain("基本");
  });

  it("가져오지 못한 파일이 있으면 알림에 수를 적고 대화상자를 닫지 않고 목록을 보인다", async () => {
    await open([BASIC, UNSURE]);
    render(<DialogHost />);
    await screen.findByText(/묶음 2개/);
    // 훑은 뒤 파일이 사라진 경우
    delete mock.mltFiles[UNSURE];
    await userEvent.click(screen.getByRole("button", { name: "가져오기" }));
    await screen.findByText("가져올 수 없는 파일 1개");
    expect(useUi.getState().flash).toBe("묶음 1개를 가져왔습니다 (1개는 가져오지 못했습니다)");
    expect(useUi.getState().dialog).not.toBeNull();
    expect(screen.queryByRole("button", { name: "가져오기" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "닫기" }));
    expect(useUi.getState().dialog).toBeNull();
  });

  it("훑기가 실패하면 오류 문구를 보이고 가져오기는 꺼져 있다", async () => {
    mock.failNext("scanMlt", { code: "io", path: "/가짜" });
    await open(["/가짜"]);
    render(<DialogHost />);
    await screen.findByText("파일을 읽거나 쓸 수 없습니다: /가짜");
    expect(screen.getByRole("button", { name: "가져오기" })).toBeDisabled();
  });

  it("초점은 열릴 때 대화상자 안에 있다", async () => {
    await open([BASIC]);
    render(<DialogHost />);
    expect(screen.getByRole("dialog")).toContainElement(document.activeElement as HTMLElement);
  });
});

async function vi_waitDialogClosed(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 50 && useUi.getState().dialog !== null; i++) await new Promise((r) => setTimeout(r, 5));
  });
  expect(useUi.getState().dialog).toBeNull();
}

describe("하위 폴더", () => {
  it("이름이 같은 불확실한 파일은 하위 폴더 경로로 구분되고, 인코딩 고르기의 이름에도 들어간다", async () => {
    for (const sub of ["가", "나/다"]) {
      mock.mltFiles[`/가짜/MLT/같음/${sub}/같은.mlt`] = { sure: false, encoding: "shift_jis", textBy: { shift_jis: "ｱ", cp949: "한", utf8: "유" } };
    }
    await open(["/가짜/MLT/같음"]);
    render(<DialogHost />);
    await screen.findByText("글자가 맞는지 확인해 주세요");
    const selects = screen.getAllByRole("combobox", { name: /의 인코딩$/ });
    expect(selects.map((s) => s.getAttribute("aria-label"))).toEqual(["같은 (가)의 인코딩", "같은 (나/다)의 인코딩"]);
    expect(screen.getByText("가")).toBeInTheDocument();
    expect(screen.getByText("나/다")).toBeInTheDocument();
    expect(screen.getByLabelText("같은 (나/다) 미리보기")).toBeInTheDocument();
  });
});

describe("많은 파일", () => {
  const N = 120;
  const paths = Array.from({ length: N }, (_, i) => `/가짜/MLT/많음/f${String(i).padStart(3, "0")}.mlt`);
  interface Call { path: string; encoding: MltEncoding; resolve(): void }
  let calls: Call[];
  let inFlight: number;
  let maxInFlight: number;
  let wrappedApi: Api;

  /** rescanMlt를 손으로 풀 수 있게 감싼 api */
  const hold = (): void => {
    for (const [i, p] of paths.entries()) {
      mock.mltFiles[p] = { sure: false, encoding: "shift_jis", textBy: { shift_jis: `ｱ${i}`, cp949: `한글${i}`, utf8: `유${i}` } };
    }
    const real = mock.rescanMlt.bind(mock);
    wrappedApi = {
      ...mock,
      rescanMlt: (path, encoding) => new Promise<ScannedFile>((resolve, reject) => {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        calls.push({
          path, encoding,
          resolve: () => { inFlight--; real(path, encoding).then(resolve, reject); },
        });
      }),
    };
    setApiForTests(wrappedApi);
  };
  /** 지금 걸려 있는 호출을 모두 풀고, 새로 걸리는 것도 더 없을 때까지 푼다 */
  const drain = async (): Promise<void> => {
    for (let i = 0; i < 200; i++) {
      const pending = calls.splice(0);
      if (pending.length === 0) { await settle(); if (calls.length === 0) return; continue; }
      await act(async () => { pending.forEach((c) => c.resolve()); await new Promise((r) => setTimeout(r, 0)); });
    }
  };

  beforeEach(() => {
    calls = [];
    inFlight = 0;
    maxInFlight = 0;
    hold();
  });

  it("확인할 줄은 50개까지만 그리고 나머지는 개수로 센다", async () => {
    await open(paths);
    render(<DialogHost />);
    await screen.findByText("글자가 맞는지 확인해 주세요");
    expect(screen.getAllByRole("combobox", { name: /의 인코딩$/ })).toHaveLength(50);
    expect(screen.getByText("…외 70개")).toBeInTheDocument();
  });

  it("모두 이 인코딩으로는 120개를 모두 읽되 동시에 6개를 넘지 않고, 가져올 때 전부 고른 인코딩으로 보낸다", async () => {
    await open(paths);
    render(<DialogHost />);
    await screen.findByText("글자가 맞는지 확인해 주세요");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "모두 이 인코딩으로" }), "cp949");
    expect(await screen.findByText(/글자를 다시 읽는 중… 0 \/ 120/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "가져오기" })).toBeDisabled();
    expect(calls).toHaveLength(6);
    await drain();
    expect(maxInFlight).toBe(6);
    await vi.waitFor(() => expect(screen.getByRole("button", { name: "가져오기" })).toBeEnabled());
    expect(screen.queryByText(/글자를 다시 읽는 중/)).toBeNull();
    // 모든 파일이 한 번씩 읽혔다
    expect(screen.getByText("한글0")).toBeInTheDocument();
    const send = vi.spyOn(wrappedApi, "importMlt");
    await userEvent.click(screen.getByRole("button", { name: "가져오기" }));
    await vi_waitDialogClosed();
    const files = send.mock.calls[0][2];
    expect(files).toHaveLength(N);
    expect(files.every((f) => f.encoding === "cp949")).toBe(true);
  });

  it("줄 하나를 따로 바꾸면 그 줄이 이기고, 새 일괄 선택은 앞의 늦은 답을 덮지 않는다", async () => {
    await open(paths);
    render(<DialogHost />);
    await screen.findByText("글자가 맞는지 확인해 주세요");
    const bulk = screen.getByRole("combobox", { name: "모두 이 인코딩으로" });
    await userEvent.selectOptions(bulk, "cp949");
    const firstRun = calls.splice(0);
    expect(firstRun).toHaveLength(6);
    // 두 번째 일괄 선택
    await userEvent.selectOptions(bulk, "utf8");
    // 첫 번째 일괄 선택의 늦은 답이 이제야 온다: 반영되지 않는다
    await act(async () => { firstRun.forEach((c) => c.resolve()); await new Promise((r) => setTimeout(r, 0)); });
    expect(screen.queryByText("한글0")).toBeNull();
    // 그 사이 한 줄만 따로 바꾼다. 대기 중인 일괄 읽기는 그 줄을 건너뛴다
    const row = screen.getByRole("combobox", { name: "f010의 인코딩" });
    fireEvent.change(row, { target: { value: "shift_jis" } });
    await drain();
    await vi.waitFor(() => expect(screen.queryByText(/글자를 다시 읽는 중/)).toBeNull());
    expect(screen.getByRole("combobox", { name: "f010의 인코딩" })).toHaveValue("shift_jis");
    expect(screen.getByRole("combobox", { name: "f011의 인코딩" })).toHaveValue("utf8");
    expect(screen.getByLabelText("f011 미리보기")).toHaveTextContent("유11");
    expect(screen.getByLabelText("f010 미리보기")).toHaveTextContent("ｱ10");
    expect(screen.getByLabelText("f000 미리보기")).toHaveTextContent("유0");
  });

  it("건너뛴 파일 이름은 이유마다 50개까지만 그린다", async () => {
    const gone = Array.from({ length: 80 }, (_, i) => `/가짜/MLT/없음/g${i}.mlt`);
    await open([BASIC, ...gone]);
    render(<DialogHost />);
    await screen.findByText("가져올 수 없는 파일 80개");
    expect(screen.getByText("…외 30개")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem").length).toBeLessThan(60);
  });
});

describe("실패 뒤 초점", () => {
  it("가져오기가 실패하면 초점이 가져오기 단추로 돌아온다", async () => {
    await open([BASIC]);
    render(<DialogHost />);
    await screen.findByText(/묶음 1개/);
    mock.failNext("importMlt", { code: "read_only", key: LOCAL });
    await userEvent.click(screen.getByRole("button", { name: "가져오기" }));
    await screen.findByText("이 저장소는 고칠 수 없습니다");
    expect(screen.getByRole("button", { name: "가져오기" })).toHaveFocus();
  });
});
