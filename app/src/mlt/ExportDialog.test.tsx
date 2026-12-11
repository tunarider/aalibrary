import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DialogHost } from "../actions/DialogHost";
import { createMock, setApiForTests, type ExportSource, type MockApi } from "../api";
import { useEdits } from "../state/edits";
import { accountWorld } from "../test/worlds";
import { useLibrary } from "../state/library";
import { useTabs } from "../state/tabs";
import { useUi } from "../state/ui";

const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const tabs0 = useTabs.getState();
const edits0 = useEdits.getState();
const LOCAL = "@local/sample00001";
let mock: MockApi;
let practice = "";
let memo = "";

const open = (source: ExportSource, name: string) =>
  act(() => useUi.getState().openDialog({ kind: "exportMlt", repoKey: LOCAL, source, name }));
const closed = () => vi.waitFor(() => expect(useUi.getState().dialog).toBeNull());

beforeEach(async () => {
  mock = createMock(accountWorld());
  setApiForTests(mock);
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  useTabs.setState(tabs0, true);
  useEdits.setState(edits0, true);
  await useLibrary.getState().load();
  practice = (await mock.children(LOCAL, null)).folders[0].id;
  memo = (await mock.children(LOCAL, practice)).bundles[0].id;
});

describe("MLT 내보내기 대화상자", () => {
  it("묶음 수와 AA 수가 보이고 기본 인코딩은 UTF-8이다", async () => {
    await open({ kind: "repo" }, "내 AA");
    render(<DialogHost />);
    expect(screen.getByRole("dialog", { name: "MLT로 내보내기" })).toBeInTheDocument();
    await screen.findByText(/묶음 1개, AA 3개/);
    expect(screen.getByRole("combobox", { name: "인코딩" })).toHaveValue("utf8");
    expect(screen.queryByText(/적을 수 없는 글자/)).toBeNull();
  });

  it("Shift_JIS를 고르면 경고와 묶음 목록이 보이고 UTF-8로 돌아오면 사라진다", async () => {
    await act(async () => {
      await useEdits.getState().apply(LOCAL, { op: "add_aa", bundle: memo, after: null, title: null, body: "한글 세 자" });
    });
    await open({ kind: "repo" }, "내 AA");
    render(<DialogHost />);
    await screen.findByText(/묶음 1개, AA 4개/);
    const select = screen.getByRole("combobox", { name: "인코딩" });
    await userEvent.selectOptions(select, "shift_jis");
    await screen.findByText(/Shift_JIS로 적을 수 없는 글자가 6개 있습니다\. &#숫자;로 적힙니다/);
    expect(screen.getByText(/메모/, { selector: "li" })).toBeInTheDocument();
    await userEvent.selectOptions(select, "utf8");
    await vi.waitFor(() => expect(screen.queryByText(/적을 수 없는 글자/)).toBeNull());
    expect(screen.queryByRole("listitem")).toBeNull();
  });

  it("목록은 처음 20개까지만 보인다", async () => {
    for (let i = 0; i < 25; i++) {
      await act(async () => {
        const out = await useEdits.getState().apply(LOCAL, { op: "create_bundle", parent: practice, title: `묶음${i}` });
        await useEdits.getState().apply(LOCAL, { op: "add_aa", bundle: out.created!, after: null, title: null, body: "한글" });
      });
    }
    await open({ kind: "repo" }, "내 AA");
    render(<DialogHost />);
    await userEvent.selectOptions(await screen.findByRole("combobox", { name: "인코딩" }), "shift_jis");
    await screen.findByText(/적을 수 없는 글자가/);
    expect(screen.getAllByRole("listitem")).toHaveLength(20);
    expect(screen.getByText("…외 6개 묶음")).toBeInTheDocument();
  });

  it("묶음은 저장 창을 부르고 파일 이름을 제안한다. 내보내면 닫히고 알림이 뜬다", async () => {
    const pick = vi.spyOn(mock, "pickSaveFile");
    const pickDir = vi.spyOn(mock, "pickFolder");
    await open({ kind: "bundle", id: memo }, "메모");
    render(<DialogHost />);
    await screen.findByText(/묶음 1개/);
    await userEvent.click(screen.getByRole("button", { name: "내보내기" }));
    await closed();
    expect(pick).toHaveBeenCalledWith("메모.mlt");
    expect(pickDir).not.toHaveBeenCalled();
    expect(Object.keys(mock.exported)).toEqual(["/가짜/내보냄/메모.mlt"]);
    expect(useUi.getState().flash).toBe("파일 1개를 내보냈습니다");
  });

  it("폴더와 저장소는 폴더 고르기를 부른다", async () => {
    const pick = vi.spyOn(mock, "pickSaveFile");
    const pickDir = vi.spyOn(mock, "pickFolder");
    await open({ kind: "folder", id: practice }, "연습");
    render(<DialogHost />);
    await screen.findByText(/묶음 1개/);
    await userEvent.click(screen.getByRole("button", { name: "내보내기" }));
    await closed();
    expect(pickDir).toHaveBeenCalled();
    expect(pick).not.toHaveBeenCalled();
    expect(Object.keys(mock.exported).some((p) => p.endsWith("/연습/메모.mlt"))).toBe(true);
  });

  it("고르기를 취소하면 대화상자는 그대로다", async () => {
    mock.setPicked("save", null);
    await open({ kind: "bundle", id: memo }, "메모");
    render(<DialogHost />);
    await screen.findByText(/묶음 1개/);
    await userEvent.click(screen.getByRole("button", { name: "내보내기" }));
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(useUi.getState().dialog).not.toBeNull();
    expect(screen.getByRole("button", { name: "내보내기" })).toBeEnabled();
    expect(mock.exported).toEqual({});
  });

  it("내보내기가 실패하면 오류 문구가 보이고 닫히지 않는다", async () => {
    await open({ kind: "bundle", id: memo }, "메모");
    render(<DialogHost />);
    await screen.findByText(/묶음 1개/);
    mock.failNext("exportMlt", { code: "io", path: "/가짜/내보냄/메모.mlt" });
    await userEvent.click(screen.getByRole("button", { name: "내보내기" }));
    await screen.findByText("파일을 읽거나 쓸 수 없습니다: /가짜/내보냄/메모.mlt");
    expect(useUi.getState().dialog).not.toBeNull();
    expect(screen.getByRole("button", { name: "내보내기" })).toBeEnabled();
  });

  it("고른 인코딩이 내보낼 때 쓰이고 다음에 열 때 기억돼 있다", async () => {
    await act(async () => {
      await useEdits.getState().apply(LOCAL, { op: "add_aa", bundle: memo, after: null, title: null, body: "한" });
    });
    await open({ kind: "bundle", id: memo }, "메모");
    const view = render(<DialogHost />);
    await userEvent.selectOptions(await screen.findByRole("combobox", { name: "인코딩" }), "shift_jis");
    await screen.findByText(/적을 수 없는 글자가 3개/);
    await userEvent.click(screen.getByRole("button", { name: "내보내기" }));
    await closed();
    expect(mock.exported["/가짜/내보냄/메모.mlt"]).toContain("&#54620;");
    view.unmount();
    await open({ kind: "bundle", id: memo }, "메모");
    render(<DialogHost />);
    expect(screen.getByRole("combobox", { name: "인코딩" })).toHaveValue("shift_jis");
    expect(useUi.getState().mltExportEncoding).toBe("shift_jis");
  });

  it("Esc로 닫는다", async () => {
    await open({ kind: "bundle", id: memo }, "메모");
    render(<DialogHost />);
    await screen.findByText(/묶음 1개/);
    await userEvent.keyboard("{Escape}");
    expect(useUi.getState().dialog).toBeNull();
  });

  it("내보내는 동안에는 Esc가 닫지 않고, 두 번 눌러도 한 번만 내보낸다", async () => {
    let release: () => void = () => {};
    const real = mock.exportMlt.bind(mock);
    const spy = vi.spyOn(mock, "exportMlt").mockImplementation(async (...args) => {
      await new Promise<void>((r) => { release = r; });
      return real(...args);
    });
    await open({ kind: "bundle", id: memo }, "메모");
    render(<DialogHost />);
    await screen.findByText(/묶음 1개/);
    const go = screen.getByRole("button", { name: "내보내기" });
    await userEvent.dblClick(go);
    await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(useUi.getState().dialog).not.toBeNull();
    expect(screen.getByRole("button", { name: "취소" })).toBeDisabled();
    await act(async () => { release(); });
    await closed();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("내보낼 묶음이 없으면 단추가 꺼져 있고 안내가 보인다", async () => {
    await act(async () => { await useEdits.getState().apply(LOCAL, { op: "delete_bundle", id: memo }); });
    await open({ kind: "repo" }, "내 AA");
    render(<DialogHost />);
    await screen.findByText("내보낼 묶음이 없습니다");
    expect(screen.getByRole("button", { name: "내보내기" })).toBeDisabled();
  });

  it("내보내기가 실패하면 초점이 내보내기 단추로 돌아온다", async () => {
    await open({ kind: "bundle", id: memo }, "메모");
    render(<DialogHost />);
    await screen.findByText(/묶음 1개/);
    mock.failNext("exportMlt", { code: "io", path: "/x" });
    await userEvent.click(screen.getByRole("button", { name: "내보내기" }));
    await screen.findByText(/\/x/);
    expect(screen.getByRole("button", { name: "내보내기" })).toHaveFocus();
  });
});
