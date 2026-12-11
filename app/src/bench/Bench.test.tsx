import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { createMock, setApiForTests, type MockApi } from "../api";
import { accountWorld } from "../test/worlds";
import { useLibrary } from "../state/library";
import { useTabs } from "../state/tabs";
import { useUi } from "../state/ui";
import { Bench } from "./Bench";

const lib0 = useLibrary.getState();
const tabs0 = useTabs.getState();
const ui0 = useUi.getState();
const KEY = "someone/샘플";
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

let mock: MockApi;

beforeEach(async () => {
  mock = createMock(accountWorld());
  setApiForTests(mock);
  useLibrary.setState(lib0, true);
  useTabs.setState(tabs0, true);
  useUi.setState(ui0, true);
  await useLibrary.getState().load();
});

describe("Bench", () => {
  it("열린 탭이 없으면 안내만 보인다", () => {
    render(<Bench />);
    expect(screen.getByText("왼쪽에서 묶음을 골라 주세요")).toBeInTheDocument();
    expect(screen.queryByRole("tablist")).toBeNull();
  });

  it("지금 다루는 저장소가 비어 있으면 안내와 시작 단추를 보인다", () => {
    useLibrary.setState((s) => ({ repos: s.repos.map((r) => (r.key === KEY ? { ...r, empty: true, linked: true, canPush: true } : r)) }));
    act(() => useUi.getState().select({ repoKey: KEY, kind: "repo", id: KEY }));
    render(<Bench />);
    expect(screen.getByText("아직 내용이 없습니다")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "여기서 시작하기" })).toBeInTheDocument();
  });

  it("비어 있어도 쓸 수 없는 저장소는 안내만, 비어 있지 않으면 지금의 빈 화면", () => {
    useLibrary.setState((s) => ({ repos: s.repos.map((r) => (r.key === KEY ? { ...r, empty: true, canPush: false } : r)) }));
    act(() => useUi.getState().select({ repoKey: KEY, kind: "repo", id: KEY }));
    const { unmount } = render(<Bench />);
    expect(screen.getByText("아직 내용이 없습니다")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "여기서 시작하기" })).toBeNull();
    unmount();
    useLibrary.setState((s) => ({ repos: s.repos.map((r) => (r.key === KEY ? { ...r, empty: false } : r)) }));
    render(<Bench />);
    expect(screen.getByText("왼쪽에서 묶음을 골라 주세요")).toBeInTheDocument();
  });

  it("활성 탭의 내용만 그린다", async () => {
    const top = await mock.children(KEY, null);
    const first = top.bundles[0];
    const yaruo = top.folders.find((f) => f.name === "やる夫系")!;
    const second = (await mock.children(KEY, yaruo.id)).bundles[0];
    act(() => useTabs.getState().pin({ kind: "bundle", repoKey: KEY, id: first.id }));
    render(<Bench />);
    await settle();
    expect(screen.getByRole("list", { name: first.title })).toBeInTheDocument();
    act(() => useTabs.getState().pin({ kind: "bundle", repoKey: KEY, id: second.id }));
    await settle();
    expect(screen.queryByRole("list", { name: first.title })).toBeNull();
    expect(screen.getByRole("list", { name: second.title })).toBeInTheDocument();
  });
});
