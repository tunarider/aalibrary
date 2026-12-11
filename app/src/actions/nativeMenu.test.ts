import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMock, setApiForTests } from "../api";
import { useLibrary } from "../state/library";
import { useTabs } from "../state/tabs";
import { useUi } from "../state/ui";
import { ACTIONS } from "./registry";

interface Made { kind: string; opts: Record<string, unknown>; setEnabled: ReturnType<typeof vi.fn>; setChecked: ReturnType<typeof vi.fn> }
const made: Made[] = [];
const setAsAppMenu = vi.fn(async () => null);

vi.mock("@tauri-apps/api/menu", () => {
  const make = (kind: string) => ({
    new: vi.fn(async (opts: Record<string, unknown>) => {
      const m: Made = { kind, opts, setEnabled: vi.fn(async () => {}), setChecked: vi.fn(async () => {}) };
      made.push(m);
      return Object.assign(m, { setAsAppMenu });
    }),
  });
  return { Menu: make("menu"), Submenu: make("submenu"), MenuItem: make("item"), CheckMenuItem: make("check"), PredefinedMenuItem: make("predefined") };
});

const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const tabs0 = useTabs.getState();

beforeEach(async () => {
  made.length = 0;
  setAsAppMenu.mockClear();
  setApiForTests(createMock());
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  useTabs.setState(tabs0, true);
  await useLibrary.getState().load();
});

describe("nativeMenu", () => {
  it("ACTIONS에서 만들고 앱 메뉴로 올리며, 단축키는 붙이지 않는다", async () => {
    const { installNativeMenu } = await import("./nativeMenu");
    const off = await installNativeMenu();
    expect(setAsAppMenu).toHaveBeenCalledOnce();
    const items = made.filter((m) => m.kind === "item" || m.kind === "check");
    const inMenu = ACTIONS.filter((a) => a.menu);
    expect(items).toHaveLength(inMenu.length);
    for (const m of items) expect(m.opts.accelerator).toBeUndefined();
    const subs = made.filter((m) => m.kind === "submenu").map((m) => m.opts.text);
    expect(subs).toEqual(expect.arrayContaining(["파일", "편집", "보기", "저장소"]));
    expect(made.filter((m) => m.kind === "check")).toHaveLength(inMenu.filter((a) => a.checked).length);
    off();
  });

  it("편집 메뉴: 앱의 실행 취소가 맨 위, 입력란용 기본 실행 취소와 다시 실행이 잘라내기 위에 있다", async () => {
    const { installNativeMenu } = await import("./nativeMenu");
    const off = await installNativeMenu();
    const edit = made.find((m) => m.kind === "submenu" && m.opts.text === "편집")!;
    const items = edit.opts.items as Made[];
    expect(items[0].opts.id).toBe("edit.undo");
    expect(items[1].opts.id).toBe("edit.redo");
    const pre = items.filter((m) => m.kind === "predefined").map((m) => [m.opts.item, m.opts.text]);
    expect(pre.filter(([i]) => i === "Undo" || i === "Redo")).toEqual([["Undo", "입력 실행 취소"], ["Redo", "입력 다시 실행"]]);
    const names = pre.map(([i]) => i);
    expect(names.indexOf("Redo")).toBeLessThan(names.indexOf("Cut"));
    // 글자용 기본 항목은 앱의 복사, 잘라내기, 붙여넣기와 이름이 다르다
    expect(pre.filter(([i]) => i === "Cut" || i === "Copy" || i === "Paste")).toEqual([
      ["Cut", "글자 잘라내기"], ["Copy", "글자 복사"], ["Paste", "글자 붙여넣기"],
    ]);
    const ids = items.map((m) => m.opts.id);
    for (const id of ["item.copy", "item.cut", "item.paste", "entry.moveUp", "entry.moveDown"]) expect(ids).toContain(id);
    off();
  });

  it("항목을 누르면 그 동작을 돌린다", async () => {
    const { installNativeMenu } = await import("./nativeMenu");
    const off = await installNativeMenu();
    const zoom = made.find((m) => m.opts.id === "view.zoom200")!;
    (zoom.opts.action as (id: string) => void)("view.zoom200");
    expect(useUi.getState().zoom).toBe(200);
    off();
  });

  it("스토어가 바뀌면 상태를 갱신한다", async () => {
    vi.useFakeTimers();
    const { installNativeMenu } = await import("./nativeMenu");
    const off = await installNativeMenu();
    const close = made.find((m) => m.opts.id === "tab.close")!;
    const zoom150 = made.find((m) => m.opts.id === "view.zoom150")!;
    useTabs.getState().pin({ kind: "bundle", repoKey: "a/b", id: "b" });
    useUi.getState().setZoom(150);
    await vi.advanceTimersByTimeAsync(100);
    expect(close.setEnabled).toHaveBeenLastCalledWith(true);
    expect(zoom150.setChecked).toHaveBeenLastCalledWith(true);
    off();
    vi.useRealTimers();
  });

  it("누른 뒤에는 상태가 그대로여도 체크와 사용 여부를 다시 맞춘다", async () => {
    const { installNativeMenu } = await import("./nativeMenu");
    const off = await installNativeMenu();
    const zoom100 = made.find((m) => m.opts.id === "view.zoom100")!;
    zoom100.setChecked.mockClear();
    (zoom100.opts.action as (id: string) => void)("view.zoom100");
    await vi.waitFor(() => expect(zoom100.setChecked).toHaveBeenLastCalledWith(true));
    off();
  });

  it("창이 열려 있으면 메뉴 동작을 무시하고, 사용 여부도 따라간다", async () => {
    vi.useFakeTimers();
    const { installNativeMenu } = await import("./nativeMenu");
    const off = await installNativeMenu();
    const zoom = made.find((m) => m.opts.id === "view.zoom200")!;
    useUi.getState().openDialog({ kind: "logout", summary: null });
    (zoom.opts.action as (id: string) => void)("view.zoom200");
    expect(useUi.getState().zoom).not.toBe(200);
    expect(useUi.getState().dialog).toEqual({ kind: "logout", summary: null });
    await vi.advanceTimersByTimeAsync(100);
    expect(zoom.setEnabled).toHaveBeenLastCalledWith(false);
    useUi.getState().closeDialog();
    await vi.advanceTimersByTimeAsync(100);
    expect(zoom.setEnabled).toHaveBeenLastCalledWith(true);
    off();
    vi.useRealTimers();
  });

  it("저장소 메뉴에 게시와 제안 항목이 모두 있다", async () => {
    const { installNativeMenu } = await import("./nativeMenu");
    const off = await installNativeMenu();
    const repo = made.find((m) => m.kind === "submenu" && m.opts.text === "저장소")!;
    const ids = (repo.opts.items as Made[]).map((m) => m.opts.id);
    for (const id of ["repo.publish", "repo.firstPublish", "repo.remove", "branch.pick", "branch.new", "branch.moveChanges", "branch.bring", "repo.discardChanges", "proposal.send", "proposal.sent", "repo.startEmpty"]) {
      expect(ids).toContain(id);
    }
    off();
  });
});
