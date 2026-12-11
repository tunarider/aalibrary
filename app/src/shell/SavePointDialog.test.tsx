import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMock, setApiForTests, type MockApi } from "../api";
import { accountWorld } from "../test/worlds";
import { DialogHost } from "../actions/DialogHost";
import { useEdits } from "../state/edits";
import { useLibrary } from "../state/library";
import { useTabs } from "../state/tabs";
import { useUi } from "../state/ui";

const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const tabs0 = useTabs.getState();
const edits0 = useEdits.getState();
const LOCAL = "@local/sample00001";
let mock: MockApi;
let bundle = "";

beforeEach(async () => {
  mock = createMock(accountWorld());
  setApiForTests(mock);
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  useTabs.setState(tabs0, true);
  useEdits.setState(edits0, true);
  await useLibrary.getState().load();
  const folder = (await mock.children(LOCAL, null)).folders[0];
  bundle = (await mock.children(LOCAL, folder.id)).bundles[0].id;
  for (const body of ["하나", "둘"]) {
    await act(async () => { await useEdits.getState().apply(LOCAL, { op: "add_aa", bundle, after: null, title: null, body }); });
  }
  act(() => useUi.getState().openDialog({ kind: "savePoint", repoKey: LOCAL }));
});

describe("저장 지점 만들기 대화상자", () => {
  it("변경 요약과 변경 줄들이 보이고 메모 입력란에 초점이 있다", () => {
    render(<DialogHost />);
    const dlg = screen.getByRole("dialog", { name: "저장 지점 만들기" });
    expect(dlg).toHaveTextContent("AA 2개 추가");
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByPlaceholderText("메모 (선택)")).toHaveFocus();
  });

  it("메모 없이 만들면 요약을 설명으로 넘기고, 닫고, 알리고, 건수 표시가 사라진다", async () => {
    const save = vi.spyOn(mock, "savePoint");
    render(<DialogHost />);
    await userEvent.click(screen.getByRole("button", { name: "만들기" }));
    await vi.waitFor(() => expect(useUi.getState().dialog).toBeNull());
    expect(save).toHaveBeenCalledWith(LOCAL, "AA 2개 추가");
    expect(useUi.getState().flash).toBe("저장 지점을 만들었습니다");
    expect(useEdits.getState().pending[LOCAL].changes).toHaveLength(0);
  });

  it("메모를 적으면 메모를 설명으로 넘기고 Enter로 만든다", async () => {
    const save = vi.spyOn(mock, "savePoint");
    render(<DialogHost />);
    await userEvent.type(screen.getByPlaceholderText("메모 (선택)"), "표정 정리{Enter}");
    await vi.waitFor(() => expect(save).toHaveBeenCalledWith(LOCAL, "표정 정리"));
  });

  it("조합 중의 Enter는 만들지 않는다", async () => {
    const save = vi.spyOn(mock, "savePoint");
    render(<DialogHost />);
    const input = screen.getByPlaceholderText("메모 (선택)");
    expect(fireEvent.keyDown(input, { key: "Enter", keyCode: 229 })).toBe(false);
    await new Promise((r) => setTimeout(r, 0));
    expect(save).not.toHaveBeenCalled();
  });

  it("취소하면 저장 지점을 만들지 않는다", async () => {
    const save = vi.spyOn(mock, "savePoint");
    render(<DialogHost />);
    await userEvent.click(screen.getByRole("button", { name: "취소" }));
    expect(useUi.getState().dialog).toBeNull();
    expect(save).not.toHaveBeenCalled();
  });

  it("실패하면 닫지 않고 오류를 보인다", async () => {
    mock.failNext("savePoint", { code: "network" });
    render(<DialogHost />);
    await userEvent.click(screen.getByRole("button", { name: "만들기" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("인터넷에 연결할 수 없습니다");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});

describe("바뀐 것이 없을 때", () => {
  it("만들기 단추가 꺼져 있고 설명을 보내지 않는다", async () => {
    const save = vi.spyOn(mock, "savePoint");
    await act(async () => { await useEdits.getState().savePoint(LOCAL, "먼저"); });
    save.mockClear();
    render(<DialogHost />);
    const go = screen.getByRole("button", { name: "만들기" });
    expect(go).toBeDisabled();
    fireEvent.submit(go.closest("form")!);
    expect(save).not.toHaveBeenCalled();
  });
});
