import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMock, setApiForTests, type MockApi } from "../api";
import { DialogHost } from "../actions/DialogHost";
import { Bench } from "../bench/Bench";
import { OptionsBar } from "../shell/OptionsBar";
import { useEdits } from "../state/edits";
import { useSession } from "../state/session";
import { useLibrary } from "../state/library";
import { useTabs } from "../state/tabs";
import { useUi } from "../state/ui";
import { useHistory } from "../state/history";
import { Tree } from "../nav/Tree";
import { useTreeData } from "../nav/useTreeData";
import { accountWorld, signedIn } from "../test/worlds";
import { ME } from "./fixture";

const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const tabs0 = useTabs.getState();
const edits0 = useEdits.getState();
const session0 = useSession.getState();
const hist0 = useHistory.getState();
const tree0 = useTreeData.getState();
const LOCAL = "@local/sample00001";
let mock: MockApi;

beforeEach(async () => {
  mock = createMock(accountWorld());
  setApiForTests(mock);
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  useTabs.setState(tabs0, true);
  useEdits.setState(edits0, true);
  useSession.setState(session0, true);
  useHistory.setState(hist0, true);
  useTreeData.setState(tree0, true);
  await useLibrary.getState().load();
  await useEdits.getState().load();
});

const open = async () => {
  act(() => useUi.getState().openDialog({ kind: "firstPublish", repoKey: LOCAL }));
  render(<DialogHost />);
  await vi.waitFor(() => expect(screen.getByLabelText("저장소 이름")).toHaveValue("AA"));
};
const nameInput = () => screen.getByLabelText("저장소 이름");
/** 로그인해 계정(me, 번호 1)의 서랍으로 바꾸고 목록과 편집 상태를 읽는다 */
async function login(): Promise<void> {
  await signedIn(mock, ME);
  await useLibrary.getState().load();
  await useEdits.getState().load();
}
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

describe("처음 게시 창", () => {
  it("이름의 기본값과 안내, 주소 미리보기를 보여 준다", async () => {
    await login();
    await open();
    expect(nameInput()).toHaveFocus();
    expect(screen.getByText("github.com/me/AA")).toBeInTheDocument();
    expect(screen.getByText("누구나 볼 수 있는 공개 저장소가 만들어집니다.")).toBeInTheDocument();
    // 저장 지점이 없고 바뀐 것도 없으면 그 안내와 메모는 없다
    expect(screen.queryByText(/저장 지점 .*개도 이력으로/)).toBeNull();
    expect(screen.queryByPlaceholderText("메모 (선택)")).toBeNull();
  });

  it("저장 지점이 있으면 알리고, 바뀐 것이 있으면 메모를 받는다", async () => {
    const bundle = (await mock.children(LOCAL, (await mock.children(LOCAL, null)).folders[0].id)).bundles[0].id;
    await mock.edit(LOCAL, { op: "add_aa", bundle, after: null, title: null, body: "하나" });
    await mock.savePoint(LOCAL, "하나 더함");
    await mock.edit(LOCAL, { op: "add_aa", bundle, after: null, title: null, body: "둘" });
    await useEdits.getState().load();
    await open();
    expect(screen.getByText("지금까지의 저장 지점 1개도 이력으로 함께 올라갑니다.")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("메모 (선택)")).toBeInTheDocument();
  });

  it("로그인하지 않았으면 주소 미리보기는 없다", async () => {
    await open();
    expect(screen.queryByText(/^github\.com\//)).toBeNull();
  });

  it("쓸 수 없는 이름이면 이유가 보이고 단추가 꺼진다", async () => {
    await open();
    expect(screen.queryByText("영문자, 숫자, -, _, . 만 쓸 수 있습니다")).toBeNull();
    await userEvent.clear(nameInput());
    await userEvent.type(nameInput(), "내 모음");
    expect(screen.getByText("영문자, 숫자, -, _, . 만 쓸 수 있습니다")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "게시" })).toBeDisabled();
    await userEvent.clear(nameInput());
    await userEvent.type(nameInput(), "ok-name");
    expect(screen.getByRole("button", { name: "게시" })).toBeEnabled();
  });

  it("게시하면 열린 묶음 탭이 새 키로 이어지고 '없어짐'이 되지 않는다", async () => {
    await login();
    const folder = (await mock.children(LOCAL, null)).folders[0];
    const bundle = (await mock.children(LOCAL, folder.id)).bundles[0];
    act(() => {
      useTabs.getState().pin({ kind: "bundle", repoKey: LOCAL, id: bundle.id });
      useUi.getState().select({ repoKey: LOCAL, kind: "bundle", id: bundle.id });
    });
    render(<Bench />);
    await settle();
    await open();
    await userEvent.click(screen.getByRole("button", { name: "게시" }));
    await vi.waitFor(() => expect(useUi.getState().dialog).toBeNull());
    await settle();
    expect(useTabs.getState().tabs.map((t) => t.target)).toEqual([{ kind: "bundle", repoKey: "me/aa", id: bundle.id }]);
    expect(useUi.getState().selection?.repoKey).toBe("me/aa");
    expect(screen.getByRole("list", { name: bundle.title })).toBeInTheDocument();
    expect(screen.queryByText("이 묶음은 원본에서 지워졌습니다")).toBeNull();
    expect(useUi.getState().flash).toBe("me/AA(으)로 게시했습니다");
  });

  it("게시하면 그 저장소의 저장 지점 탭은 닫힌다", async () => {
    await login();
    const bundle = (await mock.children(LOCAL, (await mock.children(LOCAL, null)).folders[0].id)).bundles[0].id;
    await mock.edit(LOCAL, { op: "add_aa", bundle, after: null, title: null, body: "하나" });
    await mock.savePoint(LOCAL, "하나 더함");
    const point = (await mock.history(LOCAL, null)).points[0].id;
    act(() => {
      useTabs.getState().pin({ kind: "bundle", repoKey: LOCAL, id: bundle });
      useTabs.getState().pin({ kind: "point", repoKey: LOCAL, id: point });
    });
    await open();
    await userEvent.click(screen.getByRole("button", { name: "게시" }));
    await vi.waitFor(() => expect(useUi.getState().dialog).toBeNull());
    expect(useTabs.getState().tabs.map((t) => t.target.kind)).toEqual(["bundle"]);
    expect(useTabs.getState().activeId).toBe(`bundle:me/aa:${bundle}`);
  });

  it("name_taken은 입력란 아래에 보이고 입력란에 포커스가 간다", async () => {
    await login();
    mock.failNext("firstPublish", { code: "name_taken" });
    await open();
    await userEvent.click(screen.getByRole("button", { name: "게시" }));
    expect(await screen.findByText("그 이름의 저장소가 이미 있습니다. 다른 이름을 골라 주세요")).toBeInTheDocument();
    expect(nameInput()).toHaveFocus();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("already_added도 이름 쪽에 보인다", async () => {
    await login();
    await mock.subscribe("me/aa");
    await useLibrary.getState().load();
    await open();
    await userEvent.click(screen.getByRole("button", { name: "게시" }));
    expect(await screen.findByText("이미 추가한 저장소입니다")).toBeInTheDocument();
    expect(nameInput()).toHaveFocus();
  });

  it("다른 오류는 창 안에 보이고 창은 남는다", async () => {
    await login();
    mock.failNext("firstPublish", { code: "network" });
    await open();
    await userEvent.click(screen.getByRole("button", { name: "게시" }));
    expect(await screen.findByText("인터넷에 연결할 수 없습니다")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(useLibrary.getState().repos.some((r) => r.key === LOCAL)).toBe(true);
  });

  it("게시 뒤 옵션 띠의 단추가 '게시'로 바뀌고 트리의 저장소 줄이 새 키로 바뀐다", async () => {
    await login();
    const folder = (await mock.children(LOCAL, null)).folders[0];
    const bundle = (await mock.children(LOCAL, folder.id)).bundles[0];
    act(() => {
      useTabs.getState().pin({ kind: "bundle", repoKey: LOCAL, id: bundle.id });
      useTreeData.getState().expand([`repo:${LOCAL}`]);
    });
    render(<><OptionsBar tabKind="bundle" /><Tree onOpen={() => undefined} /></>);
    expect(screen.getByRole("button", { name: "저장 지점 만들기" })).toBeInTheDocument();
    await open();
    await userEvent.click(screen.getByRole("button", { name: "게시" }));
    await vi.waitFor(() => expect(useUi.getState().dialog).toBeNull());
    await settle();
    expect(screen.queryByRole("button", { name: "저장 지점 만들기" })).toBeNull();
    expect(screen.getAllByRole("button", { name: "게시" }).length).toBeGreaterThan(0);
    expect(document.querySelector('[data-node-id="repo:me/aa"]')).not.toBeNull();
    expect(useLibrary.getState().repos.find((r) => r.key === "me/aa")).toMatchObject({ linked: true, owned: true });
    // 펼쳐 둔 저장소 줄이 새 키로 이어져 그 안이 다시 읽힌다
    expect(useTreeData.getState().expanded.has("repo:me/aa")).toBe(true);
  });
});
