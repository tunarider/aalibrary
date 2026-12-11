import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMock, setApiForTests, type MockApi, type RefreshNote } from "../api";
import { useBranches } from "./branches";
import { setOpenBody } from "../bench/openBody";
import { useTabs } from "./tabs";
import { DEFAULT_ACCOUNT } from "../api/mockDrawers";
import { useEdits } from "./edits";
import { useLibrary } from "./library";
import { applyRefreshEffects } from "./refreshEffects";
import { useUi } from "./ui";

const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const edits0 = useEdits.getState();
const tabs0 = useTabs.getState();
let mock: MockApi;
let key = "";
let off: () => void;

beforeEach(async () => {
  mock = createMock();
  useTabs.setState(tabs0, true);
  useBranches.setState({ byRepo: {} });
  setApiForTests(mock);
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  useEdits.setState(edits0, true);
  // 내 저장소(주인이 나, 기본 브랜치를 고칠 수 있다)
  mock.signIn(DEFAULT_ACCOUNT);
  key = "tuna/특수효과";
  await useLibrary.getState().load();
  await useEdits.getState().load();
  off?.();
  off = applyRefreshEffects(useLibrary, useEdits, useUi);
});

const bundleOf = async () => (await mock.children(key, (await mock.children(key, null)).folders[0].id)).bundles[0].id;

describe("새로고침 뒤 화면 맞추기", () => {
  it("내 저장소가 새로 받아 와 바뀌면 변경과 실행 취소 표시를 다시 읽는다", async () => {
    const bundle = await bundleOf();
    await useEdits.getState().apply(key, { op: "add_aa", bundle, after: null, title: null, body: "내 것" });
    expect(useEdits.getState().pending[key].canUndo).toBe(true);
    const version = useLibrary.getState().version[key] ?? 0;
    mock.remoteEdit(key, { op: "add_aa", bundle, after: null, title: "원격", body: "x" });
    await useLibrary.getState().refresh(key);
    await vi.waitFor(() => expect(useEdits.getState().pending[key].canUndo).toBe(false));
    // 열린 묶음 화면도 다시 읽는다
    expect(useLibrary.getState().version[key]).toBeGreaterThan(version);
    expect(useEdits.getState().pending[key].changes).toHaveLength(1);
  });

  it("바뀌지 않았으면 다시 읽지 않는다", async () => {
    const pending = vi.spyOn(mock, "pending");
    await useLibrary.getState().refresh(key);
    expect(pending).not.toHaveBeenCalled();
  });

  it("받아 온 변경과 겹친 것을 합쳤으면 알린다", async () => {
    mock.setConflicts(key, [{ target: "item", id: "x", label: "우는 얼굴", field: "body", resolution: "keep_both" }]);
    await useLibrary.getState().refresh(key);
    await vi.waitFor(() => expect(useUi.getState().flash).toBe(`${useLibrary.getState().repos.find((r) => r.key === key)!.title}: 받아 온 변경과 겹친 것 1건을 합쳤습니다`));
  });

  it("겹친 것이 없으면 알리지 않는다", async () => {
    await useLibrary.getState().refresh(key);
    expect(useUi.getState().flash).toBeNull();
  });
});

const withNote = (note: RefreshNote) => {
  const real = mock.refresh.bind(mock);
  vi.spyOn(mock, "refresh").mockImplementationOnce(async (k, manual) => ({ ...(await real(k, manual)), notes: [note] }));
};

describe("새로고침의 알림(notes)", () => {

  it("보던 브랜치가 지워졌다는 알림을 띄우고 탭을 다시 읽는다", async () => {
    const bundle = await bundleOf();
    useTabs.getState().pin({ kind: "bundle", repoKey: key, id: bundle });
    useTabs.getState().pin({ kind: "point", repoKey: key, id: "p".repeat(40) });
    useUi.getState().select({ repoKey: key, kind: "bundle", id: bundle });
    await useBranches.getState().load(key);
    const version = useLibrary.getState().version[key] ?? 0;
    withNote({ kind: "branch_gone", branch: "남의-것" });
    await useLibrary.getState().refresh(key);
    expect(useUi.getState().flash).toBe("보고 있던 브랜치 '남의-것'이 원격 저장소에서 지워져 기본 브랜치로 돌아왔습니다");
    await vi.waitFor(() => expect(useTabs.getState().tabs.map((x) => x.target.kind)).toEqual(["bundle"]));
    expect(useUi.getState().selection).toEqual({ repoKey: key, kind: "repo", id: key });
    await vi.waitFor(() => expect(useLibrary.getState().version[key]).toBeGreaterThan(version));
  });

  it("원본이 통째로 바뀌었으면 알리고, 알림의 단추가 변경을 옮기는 새 브랜치 창을 연다", async () => {
    withNote({ kind: "branch_replaced", branch: "main" });
    await useLibrary.getState().refresh(key);
    expect(useUi.getState().flash).toBe("원본이 통째로 바뀌었습니다. 변경을 새 브랜치로 옮길 수 있습니다");
    expect(useUi.getState().flashAction?.label).toBe("새 브랜치로 옮기기");
    useUi.getState().flashAction!.run();
    expect(useUi.getState().dialog).toEqual({ kind: "newBranch", repoKey: key, moveChanges: true });
  });

  it("다른 컴퓨터의 브랜치를 알아봤으면 알리지 않고 브랜치 목록만 버린다", async () => {
    await useBranches.getState().load(key);
    withNote({ kind: "adopted", branch: "저쪽" });
    await useLibrary.getState().refresh(key);
    expect(useUi.getState().flash).toBeNull();
    expect(useBranches.getState().byRepo[key]).toBeUndefined();
  });
});

describe("보던 브랜치가 지워졌을 때 고치던 본문", () => {
  it("고치던 본문을 기본 브랜치에 저장하지 않고 버리고, 버렸다고 알린다", async () => {
    const bundle = await bundleOf();
    // BodyEditor처럼: 닫힐 때 버리지 않았으면 고친 글을 반영한다
    let discarded = false;
    const body = { changed: () => true, save: vi.fn(async () => true), discard: vi.fn(() => (discarded = true)) };
    setOpenBody(body);
    useUi.getState().startBodyEdit({ repoKey: key, bundleId: bundle, id: "x" });
    const off = useUi.subscribe((s, p) => {
      if (p.editingBody && !s.editingBody && !discarded) void useEdits.getState().apply(key, { op: "set_body", bundle, id: "x", body: "지워진 브랜치에서 친 글" } as never);
    });
    const edit = vi.spyOn(mock, "edit");
    withNote({ kind: "branch_gone", branch: "남의-것" });
    await useLibrary.getState().refresh(key);
    off();
    expect(body.discard).toHaveBeenCalled();
    expect(body.save).not.toHaveBeenCalled();
    expect(useUi.getState().editingBody).toBeNull();
    expect(edit).not.toHaveBeenCalled();
    expect(useUi.getState().flash).toBe("보고 있던 브랜치 '남의-것'이 원격 저장소에서 지워져 기본 브랜치로 돌아왔습니다. 고치던 본문은 남기지 못했습니다");
    setOpenBody(null);
  });
});
