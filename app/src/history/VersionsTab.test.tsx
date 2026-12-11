import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMock, setApiForTests, type EditOp, type MockApi, type Versions } from "../api";
import { accountWorld } from "../test/worlds";
import type { MockBundle } from "../api/mockEdit";
import { Bench } from "../bench/Bench";
import { t } from "../i18n";
import { useEdits } from "../state/edits";
import { useHistory } from "../state/history";
import { useLibrary } from "../state/library";
import { tabIdOf, useTabs } from "../state/tabs";
import { useUi } from "../state/ui";
import { VersionsTab } from "./VersionsTab";

const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const tabs0 = useTabs.getState();
const edits0 = useEdits.getState();
const history0 = useHistory.getState();
const LOCAL = "@local/sample00001";
let mock: MockApi;
let clock = 1_765_000_000;

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const list = () => screen.getByRole("group", { name: t("versions.list") });
/** 판(또는 "이때 지워졌습니다" 줄) 하나하나. 최근 것이 먼저 */
const versions = () => within(list()).getAllByRole("region");
const restoreIn = (el: HTMLElement) => within(el).queryByRole("button", { name: t("point.revert") });
const bodyOf = async (bundle: string, id: string) => {
  const e = (await mock.bundle(LOCAL, bundle)).entries.find((x) => x.id === id);
  return e?.kind === "aa" ? e.body : null;
};

beforeEach(async () => {
  clock = 1_765_000_000;
  mock = createMock(accountWorld(), { now: () => clock });
  setApiForTests(mock);
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  useTabs.setState(tabs0, true);
  useEdits.setState(edits0, true);
  useHistory.setState(history0, true);
  await useLibrary.getState().load();
});

const edit = async (op: EditOp) => (await mock.edit(LOCAL, op)).created;
const save = async (message: string) => {
  clock += 3600;
  await mock.savePoint(LOCAL, message);
};

/** 묶음 "표정"에 AA "기본"(본문 a)을 더해 저장, 본문을 b로 고쳐 저장, c로 고쳐 저장 */
async function fixture() {
  const face = (await edit({ op: "create_bundle", parent: null, title: "표정" }))!;
  const aa = (await edit({ op: "add_aa", bundle: face, after: null, title: "기본", body: "a" }))!;
  await save("더함");
  await edit({ op: "set_body", bundle: face, id: aa, body: "b" });
  await save("첫 고침");
  await edit({ op: "set_body", bundle: face, id: aa, body: "c" });
  await save("둘째 고침");
  await useEdits.getState().load();
  return { face, aa };
}

async function mount(repoKey: string, id: string) {
  act(() => useTabs.getState().pin({ kind: "versions", repoKey, id }));
  const view = render(<VersionsTab repoKey={repoKey} aaId={id} />);
  await settle();
  return view;
}

describe("VersionsTab", () => {
  it("본문을 두 번 고쳐 저장 지점 둘 → 판 셋, 최근 것이 위, 날짜와 글, 그때의 묶음 이름", async () => {
    const f = await fixture();
    await mount(LOCAL, f.aa);
    const v = versions();
    expect(v).toHaveLength(3);
    expect(within(v[0]).getByText("c")).toBeInTheDocument();
    expect(within(v[1]).getByText("b")).toBeInTheDocument();
    expect(within(v[2]).getByText("a")).toBeInTheDocument();
    expect(v[0]).toHaveTextContent("둘째 고침");
    expect(v[1]).toHaveTextContent("첫 고침");
    expect(v[2]).toHaveTextContent("더함");
    for (const x of v) {
      expect(x.textContent).toMatch(/오전|오후/);
      expect(x).toHaveTextContent("표정");
    }
    expect(useTabs.getState().tabs[0].title).toBe(t("versions.tab", { name: "기본" }));
  });

  it("맨 위 판은 \"지금 모습\". 저장 지점 없이 한 번 더 고치면 맨 위 판에도 단추가 생긴다", async () => {
    const f = await fixture();
    await mount(LOCAL, f.aa);
    expect(within(versions()[0]).getByText(t("versions.current"))).toBeInTheDocument();
    expect(restoreIn(versions()[0])).toBeNull();
    expect(restoreIn(versions()[1])).not.toBeNull();
    expect(restoreIn(versions()[2])).not.toBeNull();
    await act(async () => { await useEdits.getState().apply(LOCAL, { op: "set_body", bundle: f.face, id: f.aa, body: "d" }); });
    await settle();
    expect(within(versions()[0]).queryByText(t("versions.current"))).toBeNull();
    expect(restoreIn(versions()[0])).not.toBeNull();
  });

  it("둘째 판의 \"이 모습으로 되돌리기\" → 묶음 탭으로 가고 본문이 그때 것, 알림, 되돌리기 한 번으로 돌아온다", async () => {
    const f = await fixture();
    await mount(LOCAL, f.aa);
    await act(async () => { fireEvent.click(restoreIn(versions()[1])!); });
    await settle();
    expect(await bodyOf(f.face, f.aa)).toBe("b");
    expect(useUi.getState().flash).toBe(t("point.reverted"));
    expect(useTabs.getState().activeId).toBe(tabIdOf({ kind: "bundle", repoKey: LOCAL, id: f.face }));
    expect(useUi.getState().selection).toEqual({ repoKey: LOCAL, kind: "aa", id: f.aa, bundleId: f.face });
    await act(async () => { await useEdits.getState().undo(LOCAL); });
    expect(await bodyOf(f.face, f.aa)).toBe("c");
  });

  it("단추를 두 번 눌러도 한 번만 되돌린다", async () => {
    const f = await fixture();
    const spy = vi.spyOn(mock, "restore");
    await mount(LOCAL, f.aa);
    const button = restoreIn(versions()[2])!;
    await act(async () => {
      fireEvent.click(button);
      fireEvent.click(button);
    });
    await settle();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("지워진 AA(트리에서 지우고 저장 지점) → 맨 위에 \"이때 지워졌습니다\", 아래 판의 단추가 되살린다", async () => {
    const f = await fixture();
    await edit({ op: "delete_entries", bundle: f.face, ids: [f.aa] });
    await save("지움");
    await useEdits.getState().load();
    await mount(LOCAL, f.aa);
    const v = versions();
    expect(v).toHaveLength(4);
    expect(v[0]).toHaveTextContent(t("versions.removed"));
    expect(v[0]).toHaveTextContent("지움");
    expect(restoreIn(v[0])).toBeNull();
    expect(within(v[1]).queryByText(t("versions.current"))).toBeNull();
    await act(async () => { fireEvent.click(restoreIn(versions()[1])!); });
    await settle();
    expect(await bodyOf(f.face, f.aa)).toBe("c");
    expect(useUi.getState().flash).toBe(t("point.revived"));
    expect(useTabs.getState().activeId).toBe(tabIdOf({ kind: "bundle", repoKey: LOCAL, id: f.face }));
    expect(useUi.getState().selection).toEqual({ repoKey: LOCAL, kind: "aa", id: f.aa, bundleId: f.face });
  });

  it("저장 지점을 만들면 다시 읽는다", async () => {
    const f = await fixture();
    await mount(LOCAL, f.aa);
    await act(async () => { await useEdits.getState().apply(LOCAL, { op: "set_body", bundle: f.face, id: f.aa, body: "d" }); });
    clock += 3600;
    await act(async () => { await useEdits.getState().savePoint(LOCAL, "셋째 고침"); });
    await settle();
    expect(versions()).toHaveLength(4);
    expect(versions()[0]).toHaveTextContent("셋째 고침");
    expect(within(versions()[0]).getByText(t("versions.current"))).toBeInTheDocument();
  });

  it("만든 지점의 판은 \"저장소를 만듦\"이고 \"init\"은 보이지 않는다", async () => {
    const memo = (await mock.children(LOCAL, (await mock.children(LOCAL, null)).folders[0].id)).bundles[0];
    const first = (await mock.bundle(LOCAL, memo.id)).entries[0];
    await mount(LOCAL, first.id);
    expect(versions()).toHaveLength(1);
    expect(versions()[0]).toHaveTextContent(t("history.first"));
    expect(screen.queryByText("init")).toBeNull();
  });

  it("구독한 저장소에서는 단추가 없다", async () => {
    const bundle = (title: string, body: string): MockBundle => ({
      info: { id: "bkeep00001", title, parentId: null, tags: [], source: null, aaCount: 1 },
      entries: [{ kind: "aa", id: "aaone00001", title: "하나", tags: [], body }],
    });
    mock = createMock({
      repos: [{
        info: {
          key: "o/sub", title: "남의 서고", refreshedAt: null, lastError: null,
        },
        folders: [], bundles: [bundle("남은 것", "2")],
        points: [
          { time: 1, message: "처음", content: { title: "남의 서고", folders: [], bundles: [bundle("남은 것", "1")] } },
          { time: 2, message: "고침", content: { title: "남의 서고", folders: [], bundles: [bundle("남은 것", "2")] } },
        ],
      }],
    });
    setApiForTests(mock);
    useLibrary.setState(lib0, true);
    await useLibrary.getState().load();
    await mount("o/sub", "aaone00001");
    expect(versions()).toHaveLength(2);
    expect(screen.queryByRole("button", { name: t("point.revert") })).toBeNull();
  });

  it("담긴 적 없는 AA는 안내 문구", async () => {
    const face = (await edit({ op: "create_bundle", parent: null, title: "표정" }))!;
    const aa = (await edit({ op: "add_aa", bundle: face, after: null, title: "새것", body: "n" }))!;
    await mount(LOCAL, aa);
    expect(screen.getByText(t("versions.none"))).toBeInTheDocument();
    expect(t("versions.none")).toBe("저장 지점에 담긴 적이 없습니다");
  });

  it("truncated면 끝에 안내, unreadable이 있으면 건너뛴 수를 적는다", async () => {
    const f = await fixture();
    const real = await mock.aaVersions(LOCAL, f.aa);
    vi.spyOn(mock, "aaVersions").mockResolvedValue({ ...real, truncated: true, unreadable: 2 } satisfies Versions);
    await mount(LOCAL, f.aa);
    expect(screen.getByText(t("versions.truncated"))).toBeInTheDocument();
    expect(t("versions.truncated")).toBe("더 오래된 것은 보여 주지 않습니다");
    expect(screen.getByText("읽을 수 없는 저장 지점 2개는 건너뛰었습니다")).toBeInTheDocument();
  });

  it("오류면 그 문구와 다시 시도", async () => {
    const f = await fixture();
    mock.failNext("aaVersions", { code: "network" });
    await mount(LOCAL, f.aa);
    expect(screen.getByRole("alert")).toHaveTextContent(t("error.network"));
    fireEvent.click(screen.getByRole("button", { name: t("common.retry") }));
    await settle();
    expect(versions()).toHaveLength(3);
  });

  it("다시 읽는 사이 늦게 온 앞의 답은 버린다", async () => {
    const f = await fixture();
    const real = mock.aaVersions.bind(mock);
    let release: (() => void) | null = null;
    let calls = 0;
    vi.spyOn(mock, "aaVersions").mockImplementation(async (key, id) => {
      const out = await real(key, id);
      if (++calls === 1) await new Promise<void>((r) => { release = r; });
      return out;
    });
    await mount(LOCAL, f.aa);
    // 첫 읽기가 매달린 사이 고치고 저장 지점을 만든다
    await act(async () => { await useEdits.getState().apply(LOCAL, { op: "set_body", bundle: f.face, id: f.aa, body: "d" }); });
    clock += 3600;
    await act(async () => { await useEdits.getState().savePoint(LOCAL, "셋째 고침"); });
    await settle();
    expect(versions()).toHaveLength(4);
    await act(async () => { release?.(); });
    await settle();
    expect(versions()).toHaveLength(4);
  });

  it("저장 지점에서 다른 묶음으로 옮긴 AA: 맨 위 \"지금 모습\", 초안에서 고치면 단추, 앞 판으로 되돌리면 새 묶음으로 간다", async () => {
    const f = await fixture();
    const other = (await edit({ op: "create_bundle", parent: null, title: "옛것" }))!;
    await edit({ op: "move_entries", from: f.face, ids: [f.aa], to: other, before: null });
    await save("옮김");
    await useEdits.getState().load();
    await mount(LOCAL, f.aa);
    expect(versions()).toHaveLength(3);
    expect(within(versions()[0]).getByText(t("versions.current"))).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2 }).parentElement).toHaveTextContent("옛것");
    await act(async () => { await useEdits.getState().apply(LOCAL, { op: "set_body", bundle: other, id: f.aa, body: "d" }); });
    await settle();
    expect(restoreIn(versions()[0])).not.toBeNull();
    await act(async () => { fireEvent.click(restoreIn(versions()[1])!); });
    await settle();
    expect(await bodyOf(other, f.aa)).toBe("b");
    expect(useUi.getState().flash).toBe(t("point.reverted"));
    expect(useTabs.getState().activeId).toBe(tabIdOf({ kind: "bundle", repoKey: LOCAL, id: other }));
    expect(useUi.getState().selection).toEqual({ repoKey: LOCAL, kind: "aa", id: f.aa, bundleId: other });
  });

  it("맨 위가 아닌 판이 지금 모습과 같으면 되돌려도 바뀌지 않고 \"지금 모습과 같습니다\"", async () => {
    const f = await fixture();
    await act(async () => { await useEdits.getState().apply(LOCAL, { op: "set_body", bundle: f.face, id: f.aa, body: "b" }); });
    await mount(LOCAL, f.aa);
    expect(restoreIn(versions()[0])).not.toBeNull();
    await act(async () => { fireEvent.click(restoreIn(versions()[1])!); });
    await settle();
    expect(useUi.getState().flash).toBe(t("versions.same"));
    expect(useTabs.getState().activeId).toBe(tabIdOf({ kind: "versions", repoKey: LOCAL, id: f.aa }));
  });

  it("다른 저장소가 지금 저장소여도 탭은 제 저장소를 읽는다", async () => {
    const f = await fixture();
    act(() => useUi.getState().select({ repoKey: "someone/샘플", kind: "repo", id: "someone/샘플" }));
    await mount(LOCAL, f.aa);
    expect(versions()).toHaveLength(3);
  });

  it("저장 지점 없이 다른 묶음으로 옮긴 AA도 \"지금 모습\"이다", async () => {
    const f = await fixture();
    const other = (await edit({ op: "create_bundle", parent: null, title: "옛것" }))!;
    await mount(LOCAL, f.aa);
    await act(async () => { await useEdits.getState().apply(LOCAL, { op: "move_entries", from: f.face, ids: [f.aa], to: other, before: null }); });
    await settle();
    expect(within(versions()[0]).getByText(t("versions.current"))).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2 }).parentElement).toHaveTextContent("옛것");
  });

  it("작업대가 versions 탭을 이 화면으로 그린다", async () => {
    const f = await fixture();
    act(() => useTabs.getState().pin({ kind: "versions", repoKey: LOCAL, id: f.aa }));
    render(<Bench />);
    await settle();
    expect(versions()).toHaveLength(3);
    expect(screen.getByRole("tab", { name: `${t("tabs.kind.versions")} ${t("versions.tab", { name: "기본" })}` })).toBeInTheDocument();
  });
});
