import { act as rtlAct, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useBranches } from "../state/branches";
import { DialogHost } from "./DialogHost";
import { createMock, setApiForTests, type MockApi, type RepoInfo } from "../api";
import { t } from "../i18n";
import { ko } from "../i18n/ko";
import { useTreeData } from "../nav/useTreeData";
import { folderNodeId, repoNodeId } from "../nav/treeModel";
import { useClipboard } from "../state/clipboard";
import { useEdits } from "../state/edits";
import { useLibrary } from "../state/library";
import { currentRepoKey } from "../state/currentRepo";
import { useTabs } from "../state/tabs";
import { useUi, type Selection } from "../state/ui";
import { toView } from "../state/persist";
import { accountWorld } from "../test/worlds";
import { DEFAULT_ACCOUNT } from "../api/mockDrawers";
import { subscribeActionState } from "./useActionState";
import { ACTIONS, actionLabel, contextFor, contextMenuFor, currentContext, runAction, type ActionContext, type ActionId } from "./registry";
import { revertTo } from "../branch/confirmDialogs";

const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const tabs0 = useTabs.getState();
const edits0 = useEdits.getState();
const tree0 = useTreeData.getState();
const clip0 = useClipboard.getState();
const KEY = "someone/샘플";
let mock: MockApi;

const act = (id: ActionId) => ACTIONS.find((a) => a.id === id)!;
const aaSel: Selection = { repoKey: KEY, kind: "aa", id: "x", bundleId: "b" };
const LOCAL_INFO = { linked: false, editable: true, empty: false, needsAppUpdate: false } as RepoInfo;
const SUB_INFO = { linked: true, editable: false, empty: false, needsAppUpdate: false } as RepoInfo;
const ctx = (over: Partial<ActionContext>): ActionContext => ({ target: null, aaBody: null, activeTabId: null, ...over });

beforeEach(async () => {
  mock = createMock(accountWorld());
  setApiForTests(mock);
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  useTabs.setState(tabs0, true);
  useEdits.setState(edits0, true);
  useTreeData.setState(tree0, true);
  useClipboard.setState(clip0, true);
  await useLibrary.getState().load();
});

describe("ACTIONS", () => {
  it("id와 단축키가 겹치지 않고 문구가 모두 있다", () => {
    const ids = ACTIONS.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    // 같은 키는 저장 지점, 게시, 제안 보내기만 나눠 쓴다(저장소의 종류가 가른다)
    const keys = ACTIONS.flatMap((a) => (a.shortcut && a.id !== "repo.publish" && a.id !== "proposal.send" ? [a.shortcut] : []));
    expect(new Set(keys).size).toBe(keys.length);
    expect(act("repo.publish").shortcut).toBe(act("repo.savePoint").shortcut);
    expect(act("proposal.send").shortcut).toBe(act("repo.savePoint").shortcut);
    for (const a of ACTIONS) expect(ko).toHaveProperty(a.labelKey);
  });

  it("aa.copyBody는 대상이 AA이고 본문을 알 때만 쓸 수 있다", () => {
    expect(act("aa.copyBody").enabled(ctx({ target: aaSel, aaBody: null }))).toBe(false);
    expect(act("aa.copyBody").enabled(ctx({ target: aaSel, aaBody: "본문" }))).toBe(true);
    expect(act("aa.copyBody").enabled(ctx({ target: { ...aaSel, kind: "bundle" }, aaBody: "본문" }))).toBe(false);
  });

  it("aa.copyBody를 돌리면 그 본문을 복사한다", async () => {
    await act("aa.copyBody").run(ctx({ target: aaSel, aaBody: "본문" }));
    expect(mock.lastCopied).toBe("본문");
    expect(useUi.getState().flash).toBe("본문을 복사했습니다");
  });

  it("tab.close는 활성 탭이 없으면 쓸 수 없고, 돌리면 그 탭을 닫는다", () => {
    expect(act("tab.close").enabled(ctx({}))).toBe(false);
    useTabs.getState().pin({ kind: "bundle", repoKey: KEY, id: "b" });
    const c = currentContext();
    expect(act("tab.close").enabled(c)).toBe(true);
    void act("tab.close").run(c);
    expect(useTabs.getState().tabs).toHaveLength(0);
  });

  it("repo.refreshAll은 저장소가 있어야 쓸 수 있다", () => {
    expect(act("repo.refreshAll").enabled(ctx({}))).toBe(true);
    useLibrary.setState({ repos: [] });
    expect(act("repo.refreshAll").enabled(ctx({}))).toBe(false);
  });

  it("repo.refresh는 대상 저장소가 새로고침 중이면 쓸 수 없다", () => {
    const target: Selection = { repoKey: KEY, kind: "bundle", id: "b" };
    expect(act("repo.refresh").enabled(ctx({ target }))).toBe(true);
    expect(act("repo.refresh").enabled(ctx({}))).toBe(false);
    useLibrary.setState({ refreshing: { [KEY]: "running" } });
    expect(act("repo.refresh").enabled(ctx({ target }))).toBe(false);
  });

  it("repo.unsubscribe는 대상의 저장소로 확인 대화상자를 연다", () => {
    void act("repo.unsubscribe").run(ctx({ target: { repoKey: KEY, kind: "folder", id: "f" } }));
    expect(useUi.getState().dialog).toEqual({ kind: "confirmUnsubscribe", repoKey: KEY });
  });

  it("repo.add는 주소 등록 대화상자를 연다", () => {
    void act("repo.add").run(ctx({}));
    expect(useUi.getState().dialog).toEqual({ kind: "addRepo" });
  });

  it("item.open: 묶음은 고정 탭으로, AA는 그 묶음을 고정 탭으로 연다", () => {
    void act("item.open").run(ctx({ target: { repoKey: KEY, kind: "bundle", id: "b1" } }));
    expect(useTabs.getState().tabs[0]).toMatchObject({ pinned: true, target: { kind: "bundle", id: "b1" } });
    void act("item.open").run(ctx({ target: aaSel }));
    expect(useTabs.getState().activeId).toBe(`bundle:${KEY}:b`);
    expect(useTabs.getState().tabs.every((t) => t.pinned)).toBe(true);
  });

  it("item.open은 묶음과 AA에만 켜진다. 저장소와 폴더는 탭을 만들지 않는다", () => {
    expect(act("item.open").enabled(ctx({ target: { repoKey: KEY, kind: "bundle", id: "b1" } }))).toBe(true);
    expect(act("item.open").enabled(ctx({ target: aaSel }))).toBe(true);
    expect(act("item.open").enabled(ctx({ target: { repoKey: KEY, kind: "folder", id: "f" } }))).toBe(false);
    expect(act("item.open").enabled(ctx({ target: { repoKey: KEY, kind: "repo", id: KEY } }))).toBe(false);
  });

  it("find.open은 찾기 모드로 바꾸고 접힌 패널을 열고 초점을 요청한다", () => {
    useUi.setState({ navOpen: false });
    const before = useUi.getState().searchFocus;
    void act("find.open").run(ctx({}));
    const s = useUi.getState();
    expect(s).toMatchObject({ navMode: "search", navOpen: true });
    expect(s.searchFocus).toBe(before + 1);
  });

  it("배율과 패널 동작은 체크 상태를 가진다", () => {
    void act("view.zoom150").run(ctx({}));
    expect(useUi.getState().zoom).toBe(150);
    expect(act("view.zoom150").checked?.()).toBe(true);
    expect(act("view.zoom100").checked?.()).toBe(false);
    expect(act("view.toggleNav").checked?.()).toBe(true);
    void act("view.toggleNav").run(ctx({}));
    expect(act("view.toggleNav").checked?.()).toBe(false);
    void act("view.toggleSide").run(ctx({}));
    expect(useUi.getState().sideOpen).toBe(false);
  });
});

describe("편집 동작의 쓸 수 있음", () => {
  const LOCAL = "@local/sample00001";
  const on = (id: ActionId, target: Selection) => act(id).enabled(ctx({ target }));

  it("구독 저장소의 폴더가 대상이면 새 폴더, 이름 바꾸기, 삭제가 꺼져 있다", () => {
    const target: Selection = { repoKey: KEY, kind: "folder", id: "f" };
    for (const id of ["folder.new", "bundle.new", "item.rename", "item.delete"] as const) expect(on(id, target)).toBe(false);
  });

  it("로컬 저장소의 AA는 삭제만 쓸 수 있다", () => {
    const target: Selection = { repoKey: LOCAL, kind: "aa", id: "a", bundleId: "b" };
    expect(on("item.delete", target)).toBe(true);
    expect(on("item.rename", target)).toBe(false);
    expect(on("folder.new", target)).toBe(false);
  });

  it("로컬 저장소의 저장소, 폴더, 묶음은 만들기와 이름 바꾸기를 쓸 수 있고 저장소 줄은 삭제할 수 없다", () => {
    for (const kind of ["repo", "folder", "bundle"] as const) {
      const target: Selection = { repoKey: LOCAL, kind, id: "x" };
      expect(on("folder.new", target)).toBe(true);
      expect(on("bundle.new", target)).toBe(true);
      expect(on("item.rename", target)).toBe(true);
      expect(on("item.delete", target)).toBe(kind !== "repo");
    }
  });

  it("앱이 읽을 수 없는 새 형식의 저장소는 고칠 수 없다", () => {
    useLibrary.setState((s) => ({ repos: s.repos.map((r) => (r.key === LOCAL ? { ...r, needsAppUpdate: true } : r)) }));
    expect(on("folder.new", { repoKey: LOCAL, kind: "repo", id: LOCAL })).toBe(false);
  });

  it("repo.new는 언제나, repo.delete는 로컬 저장소에서만 쓸 수 있고 확인 창을 연다", () => {
    expect(act("repo.new").enabled(ctx({}))).toBe(true);
    void act("repo.new").run(ctx({}));
    expect(useUi.getState().dialog).toEqual({ kind: "newRepo" });
    expect(on("repo.delete", { repoKey: KEY, kind: "repo", id: KEY })).toBe(false);
    const local: Selection = { repoKey: LOCAL, kind: "repo", id: LOCAL };
    expect(on("repo.delete", local)).toBe(true);
    void act("repo.delete").run(ctx({ target: local }));
    expect(useUi.getState().dialog).toEqual({ kind: "confirmDeleteRepo", repoKey: LOCAL });
  });

  it("repo.unsubscribe는 로컬 저장소에서는 쓸 수 없다", () => {
    expect(on("repo.unsubscribe", { repoKey: LOCAL, kind: "repo", id: LOCAL })).toBe(false);
  });

  describe("게시한 저장소", () => {
    let mine = "";
    beforeEach(async () => {
      // 로그인하면 내 저장소(tuna/특수효과, 기본 브랜치를 고칠 수 있다)가 보인다
      mock.signIn(DEFAULT_ACCOUNT);
      mine = "tuna/특수효과";
      await useLibrary.getState().load();
      await useEdits.getState().load();
    });
    const sel = (key: string): Selection => ({ repoKey: key, kind: "repo", id: key });

    it("구독 해제는 구독에서만, 이 컴퓨터에서 빼기는 게시한 저장소에서만 켜진다", () => {
      expect(on("repo.unsubscribe", sel(mine))).toBe(false);
      expect(on("repo.remove", sel(mine))).toBe(true);
      expect(on("repo.remove", sel(KEY))).toBe(false);
      expect(on("repo.unsubscribe", sel(KEY))).toBe(true);
      void act("repo.remove").run(ctx({ target: sel(mine) }));
      expect(useUi.getState().dialog).toEqual({ kind: "confirmRemove", repoKey: mine });
    });

    it("GitHub에 게시는 이 컴퓨터의 저장소에서만 켜지고 처음 게시 창을 연다", () => {
      expect(on("repo.firstPublish", sel(mine))).toBe(false);
      expect(on("repo.firstPublish", sel(KEY))).toBe(false);
      expect(on("repo.firstPublish", sel(LOCAL))).toBe(true);
      void act("repo.firstPublish").run(ctx({ target: sel(LOCAL) }));
      expect(useUi.getState().dialog).toEqual({ kind: "firstPublish", repoKey: LOCAL });
    });

    it("Mod+Shift+P는 이 컴퓨터의 저장소에서 저장 지점, 게시한 저장소에서 게시", async () => {
      expect(act("repo.savePoint").shortcut).toBe("Mod+Shift+P");
      expect(act("repo.publish").shortcut).toBe("Mod+Shift+P");
      // 바뀐 것이 없으면 둘 다 꺼져 있다
      useUi.getState().select(sel(mine));
      expect(act("repo.publish").enabled(currentContext())).toBe(false);
      await mock.edit(mine, { op: "set_repo_title", title: "바뀜" });
      await useLibrary.getState().load();
      expect(act("repo.publish").enabled(currentContext())).toBe(true);
      expect(act("repo.savePoint").enabled(currentContext())).toBe(false);
      void act("repo.publish").run(currentContext());
      expect(useUi.getState().dialog).toEqual({ kind: "publish", repoKey: mine });
      // 이 컴퓨터의 저장소에서는 반대다
      await mock.edit(LOCAL, { op: "set_repo_title", title: "바뀜" });
      await useLibrary.getState().load();
      useUi.getState().select(sel(LOCAL));
      expect(act("repo.savePoint").enabled(currentContext())).toBe(true);
      expect(act("repo.publish").enabled(currentContext())).toBe(false);
    });
  });

  it("삭제와 이름 바꾸기의 단축키는 F2, Delete(macOS는 Backspace도)다", () => {
    expect(act("item.rename").shortcut).toBe("F2");
    expect(act("item.delete").shortcut).toBe("Delete");
    expect(act("item.delete").macShortcut).toBe("Backspace");
  });

  it("메뉴: 파일에 새 저장소, 새 폴더, 새 묶음. 편집에 이름 바꾸기, 삭제", () => {
    const in_ = (menu: string) => ACTIONS.filter((a) => a.menu === menu).map((a) => a.id);
    expect(in_("file").slice(0, 3)).toEqual(["repo.new", "folder.new", "bundle.new"]);
    expect(in_("edit")).toEqual(expect.arrayContaining(["item.rename", "item.delete"]));
  });
});

describe("contextMenuFor", () => {
  it("종류별 항목과 순서", () => {
    const grow = ["folder.new", "bundle.new", "mlt.importFiles", "mlt.importFolder", "mlt.export", "item.rename"];
    const edit = ["item.paste", ...grow];
    const clip = ["item.copy", "item.cut", "item.paste"];
    const place = ["item.placeInto", "item.moveTo"];
    expect(contextMenuFor("aa")).toEqual(["item.open", "aa.versions", "aa.copyBody", ...clip, ...place, "item.delete"]);
    expect(contextMenuFor("bundle")).toEqual(["item.open", ...clip, ...place, ...grow, "item.delete"]);
    expect(contextMenuFor("folder")).toEqual([...clip, ...place, ...grow, "item.delete"]);
    const branch = ["branch.pick", "branch.new", "branch.moveChanges", "branch.bring"];
    const repo = (over: Partial<RepoInfo>) => ({ linked: true, canPush: false, ...over }) as RepoInfo;
    expect(contextMenuFor("repo", repo({}))).toEqual([...edit, ...branch, "repo.discardChanges", "repo.refresh", "repo.unsubscribe"]);
    expect(contextMenuFor("repo", repo({ linked: false }))).toEqual([...edit, ...branch, "repo.firstPublish", "repo.delete"]);
    expect(contextMenuFor("repo", repo({ canPush: true }))).toEqual([...edit, ...branch, "proposal.inbox", "repo.discardChanges", "repo.startEmpty", "repo.refresh", "repo.remove"]);
    expect(contextMenuFor("repo")).toEqual([...edit, ...branch, "repo.discardChanges", "repo.refresh", "repo.unsubscribe"]);
  });
});

describe("aa.versions", () => {
  it("AA를 골랐을 때만 켜지고 편집 메뉴에 있다", () => {
    expect(act("aa.versions").menu).toBe("edit");
    expect(ko[act("aa.versions").labelKey]).toBe("이전 모습 보기…");
    expect(act("aa.versions").enabled(ctx({ target: aaSel }))).toBe(true);
    expect(act("aa.versions").enabled(ctx({ target: { ...aaSel, bundleId: undefined } }))).toBe(true);
    expect(act("aa.versions").enabled(ctx({ target: { repoKey: KEY, kind: "bundle", id: "b" } }))).toBe(false);
    expect(act("aa.versions").enabled(ctx({}))).toBe(false);
  });

  it("돌리면 그 AA의 versions 탭을 연다. 탭은 다시 켤 때 복원하지 않는다", async () => {
    await runAction("aa.versions", ctx({ target: aaSel }));
    expect(useTabs.getState().tabs).toHaveLength(1);
    expect(useTabs.getState().tabs[0].target).toEqual({ kind: "versions", repoKey: KEY, id: "x" });
    expect(useTabs.getState().activeId).toBe(`versions:${KEY}:x`);
    expect(toView().pinned).toEqual([]);
  });

  it("읽어 둔 AA면 탭 이름이 \"이전 모습: <AA 이름>\"", async () => {
    const top = await mock.children(KEY, null);
    const sub = (await mock.children(KEY, top.folders.find((f) => f.name === "やる夫系")!.id)).folders[0];
    const b = (await mock.children(KEY, sub.id)).bundles[0];
    const view = await mock.bundle(KEY, b.id);
    useLibrary.getState().setBundle(KEY, view);
    const e = view.entries.find((x) => x.kind === "aa")!;
    await runAction("aa.versions", ctx({ target: { repoKey: KEY, kind: "aa", id: e.id, bundleId: b.id } }));
    expect(useTabs.getState().tabs[0].title).toBe(`이전 모습: ${e.title}`);
  });

  it("AA 줄의 우클릭 메뉴에 있다: 로컬은 본문 편집 뒤, 구독은 열기 뒤", () => {
    const local = contextMenuFor("aa", LOCAL_INFO);
    expect(local.slice(0, 3)).toEqual(["item.open", "aa.editBody", "aa.versions"]);
    const sub = contextMenuFor("aa", SUB_INFO);
    expect(sub.slice(0, 2)).toEqual(["item.open", "aa.versions"]);
    for (const kind of ["bundle", "folder", "repo"] as const) expect(contextMenuFor(kind)).not.toContain("aa.versions");
  });
});

describe("context", () => {
  it("currentContext는 고른 것과 읽어 둔 묶음의 본문과 활성 탭을 모은다", async () => {
    const top = await mock.children(KEY, null);
    const sub = (await mock.children(KEY, top.folders.find((f) => f.name === "やる夫系")!.id)).folders[0];
    const b = (await mock.children(KEY, sub.id)).bundles[0];
    const view = await mock.bundle(KEY, b.id);
    const first = view.entries.find((e) => e.kind === "aa")!;
    expect(contextFor({ repoKey: KEY, kind: "aa", id: first.id, bundleId: b.id }).aaBody).toBeNull();
    useLibrary.getState().setBundle(KEY, view);
    useUi.getState().select({ repoKey: KEY, kind: "aa", id: first.id, bundleId: b.id });
    useTabs.getState().pin({ kind: "bundle", repoKey: KEY, id: b.id });
    const c = currentContext();
    expect(c.aaBody).toBe(first.kind === "aa" ? first.body : null);
    expect(c.activeTabId).toBe(`bundle:${KEY}:${b.id}`);
    expect(c.target?.id).toBe(first.id);
  });
});

describe("runAction", () => {
  it("실패하면 오류 문구를 알림으로 보인다", async () => {
    mock.failNext("copyText", { code: "network" });
    await runAction("aa.copyBody", ctx({ target: aaSel, aaBody: "x" }));
    expect(useUi.getState().flash).toBe("인터넷에 연결할 수 없습니다");
  });
  it("쓸 수 없는 동작은 돌리지 않는다", async () => {
    await runAction("aa.copyBody", ctx({ target: aaSel, aaBody: null }));
    expect(mock.lastCopied).toBeNull();
  });
});

describe("실행 취소와 저장 지점", () => {
  const LOCAL = "@local/sample00001";
  const bundleId = async () => {
    const folder = (await mock.children(LOCAL, null)).folders[0];
    return (await mock.children(LOCAL, folder.id)).bundles[0].id;
  };
  const addAa = async (bundle: string) => {
    await useEdits.getState().apply(LOCAL, { op: "add_aa", bundle, after: null, title: null, body: "x" });
  };

  it("edit.undo는 되돌릴 것이 있을 때만 쓸 수 있고, 돌리면 되돌리고 edit.redo가 켜진다", async () => {
    const bundle = await bundleId();
    useTabs.getState().pin({ kind: "bundle", repoKey: LOCAL, id: bundle });
    await useEdits.getState().load();
    expect(act("edit.undo").enabled(currentContext())).toBe(false);
    expect(act("edit.redo").enabled(currentContext())).toBe(false);
    await addAa(bundle);
    expect(act("edit.undo").enabled(currentContext())).toBe(true);
    await runAction("edit.undo");
    expect(useEdits.getState().pending[LOCAL].changes).toHaveLength(0);
    expect(act("edit.undo").enabled(currentContext())).toBe(false);
    expect(act("edit.redo").enabled(currentContext())).toBe(true);
    await runAction("edit.redo");
    expect(useEdits.getState().pending[LOCAL].changes).toHaveLength(1);
  });

  it("글자 칸에 초점이 있으면 edit.undo와 edit.redo는 쓸 수 없고 돌려도 아무 일 없다. 초점이 나가면 다시 쓸 수 있다", async () => {
    const bundle = await bundleId();
    useTabs.getState().pin({ kind: "bundle", repoKey: LOCAL, id: bundle });
    await useEdits.getState().load();
    await addAa(bundle);
    const calls: number[] = [];
    const stop = subscribeActionState(() => calls.push(1));
    const box = document.createElement("textarea");
    document.body.appendChild(box);
    box.focus();
    expect(calls.length).toBeGreaterThan(0);
    expect(act("edit.undo").enabled(currentContext())).toBe(false);
    await runAction("edit.undo");
    expect(useEdits.getState().pending[LOCAL].changes).toHaveLength(1);
    box.blur();
    expect(act("edit.undo").enabled(currentContext())).toBe(true);
    await runAction("edit.undo");
    expect(useEdits.getState().pending[LOCAL].changes).toHaveLength(0);
    stop();
    box.remove();
  });

  it("편집 직후 곧바로 돌린 edit.undo는 그 편집이 끝난 뒤 되돌린다", async () => {
    const bundle = await bundleId();
    useTabs.getState().pin({ kind: "bundle", repoKey: LOCAL, id: bundle });
    await useEdits.getState().load();
    const added = addAa(bundle);
    await runAction("edit.undo");
    await added;
    expect(useEdits.getState().pending[LOCAL].changes).toHaveLength(0);
  });

  it("탭이 없으면 고른 것의 저장소를 쓴다", async () => {
    const bundle = await bundleId();
    await addAa(bundle);
    expect(act("edit.undo").enabled(currentContext())).toBe(false);
    useUi.getState().select({ repoKey: LOCAL, kind: "repo", id: LOCAL });
    expect(act("edit.undo").enabled(currentContext())).toBe(true);
  });

  it("repo.savePoint는 지금 저장소가 구독이거나 바뀐 것이 없으면 쓸 수 없다", async () => {
    useUi.getState().select({ repoKey: LOCAL, kind: "repo", id: LOCAL });
    expect(act("repo.savePoint").enabled(currentContext())).toBe(false);
    await addAa(await bundleId());
    expect(act("repo.savePoint").enabled(currentContext())).toBe(true);
    void act("repo.savePoint").run(currentContext());
    expect(useUi.getState().dialog).toEqual({ kind: "savePoint", repoKey: LOCAL });
    useUi.getState().select({ repoKey: KEY, kind: "repo", id: KEY });
    expect(act("repo.savePoint").enabled(currentContext())).toBe(false);
  });

  it("단축키와 메뉴 자리", () => {
    expect(act("edit.undo").shortcut).toBe("Mod+Z");
    expect(act("edit.redo").shortcut).toBe("Mod+Shift+Z");
    expect(act("repo.savePoint").shortcut).toBe("Mod+Shift+P");
    expect(ACTIONS.filter((a) => a.menu === "edit").slice(0, 2).map((a) => a.id)).toEqual(["edit.undo", "edit.redo"]);
  });
});

describe("복사, 잘라내기, 붙여넣기, 위아래로 옮기기", () => {
  const LOCAL = "@local/sample00001";
  const sel = (repoKey: string, kind: Selection["kind"], id: string, bundleId?: string): Selection => ({ repoKey, kind, id, ...(bundleId ? { bundleId } : {}) });
  const run = (id: ActionId, target: Selection) => runAction(id, contextFor(target));
  const enabled = (id: ActionId, target: Selection | null) => act(id).enabled(contextFor(target));

  /** 로컬 저장소의 첫 폴더와 그 안의 묶음. 읽은 묶음을 라이브러리에 둔다 */
  async function local() {
    const folder = (await mock.children(LOCAL, null)).folders[0];
    const bundle = (await mock.children(LOCAL, folder.id)).bundles[0];
    const view = await mock.bundle(LOCAL, bundle.id);
    useLibrary.getState().setBundle(LOCAL, view);
    return { folder, bundle, ids: view.entries.map((e) => e.id) };
  }
  /** 구독 저장소의 묶음 하나 */
  async function sub() {
    const top = await mock.children(KEY, null);
    const yaruo = top.folders.find((f) => f.name === "やる夫系")!;
    const folder = (await mock.children(KEY, yaruo.id)).folders[0];
    return { yaruo, folder, bundle: (await mock.children(KEY, folder.id)).bundles[0] };
  }
  /** 저장소와 그 첫 폴더를 펼친 트리를 둔다 */
  async function showTree(repoKey: string, folderId: string) {
    const top = await mock.children(repoKey, null);
    useTreeData.setState({
      expanded: new Set([repoNodeId(repoKey), folderNodeId(repoKey, folderId)]),
      children: new Map([[repoNodeId(repoKey), top], [folderNodeId(repoKey, folderId), await mock.children(repoKey, folderId)]]),
    });
  }
  const entries = async (bundleId: string) => (await mock.bundle(LOCAL, bundleId)).entries;

  it("item.copy: 구독 저장소의 묶음은 쓸 수 있고 저장소 줄은 쓸 수 없다", async () => {
    const { bundle } = await sub();
    expect(enabled("item.copy", sel(KEY, "bundle", bundle.id))).toBe(true);
    expect(enabled("item.copy", sel(KEY, "repo", KEY))).toBe(false);
    expect(enabled("item.copy", null)).toBe(false);
    await run("item.copy", sel(KEY, "bundle", bundle.id));
    expect(useClipboard.getState().clip).toEqual({ carry: { repoKey: KEY, kind: "bundle", id: bundle.id }, cut: false });
    expect(useUi.getState().flash).toBe("복사했습니다. 붙여 넣을 곳을 골라 주세요");
  });

  it("item.cut: 구독 저장소의 묶음은 쓸 수 없고 로컬은 쓸 수 있다", async () => {
    const { bundle } = await sub();
    expect(enabled("item.cut", sel(KEY, "bundle", bundle.id))).toBe(false);
    const l = await local();
    expect(enabled("item.cut", sel(LOCAL, "bundle", l.bundle.id))).toBe(true);
    await run("item.cut", sel(LOCAL, "folder", l.folder.id));
    expect(useClipboard.getState().clip).toEqual({ carry: { repoKey: LOCAL, kind: "folder", id: l.folder.id }, cut: true });
  });

  it("item.paste: 담아 둔 것이 없으면 꺼져 있다. 묶음은 로컬의 폴더에 붙고 구독의 폴더와 AA 줄에는 안 붙는다", async () => {
    const l = await local();
    const s = await sub();
    await showTree(LOCAL, l.folder.id);
    expect(enabled("item.paste", sel(LOCAL, "folder", l.folder.id))).toBe(false);
    useClipboard.getState().copy({ repoKey: LOCAL, kind: "bundle", id: l.bundle.id });
    expect(enabled("item.paste", sel(LOCAL, "folder", l.folder.id))).toBe(true);
    await showTree(KEY, s.yaruo.id);
    expect(enabled("item.paste", sel(KEY, "folder", s.yaruo.id))).toBe(false);
    expect(enabled("item.paste", sel(LOCAL, "aa", l.ids[0], l.bundle.id))).toBe(false);
  });

  it("item.paste: AA는 묶음 줄에 붙고 폴더 줄에는 안 붙는다", async () => {
    const l = await local();
    await showTree(LOCAL, l.folder.id);
    useClipboard.getState().copy({ repoKey: LOCAL, kind: "entries", bundleId: l.bundle.id, ids: [l.ids[0]] });
    expect(enabled("item.paste", sel(LOCAL, "bundle", l.bundle.id))).toBe(true);
    expect(enabled("item.paste", sel(LOCAL, "folder", l.folder.id))).toBe(false);
  });

  it("구독의 묶음을 복사해 로컬 저장소 줄에 붙이면 출처가 구독의 주소이고, 한 번 더 붙이면 '사본'이 붙는다", async () => {
    const s = await sub();
    await run("item.copy", sel(KEY, "bundle", s.bundle.id));
    await run("item.paste", sel(LOCAL, "repo", LOCAL));
    let top = (await mock.children(LOCAL, null)).bundles;
    expect(top.map((b) => b.title)).toEqual([s.bundle.title]);
    expect(top[0].source).toBe("https://github.com/someone/샘플");
    await run("item.paste", sel(LOCAL, "repo", LOCAL));
    top = (await mock.children(LOCAL, null)).bundles;
    expect(top.map((b) => b.title).sort()).toEqual([s.bundle.title, `${s.bundle.title} 사본`].sort());
    expect(useClipboard.getState().clip).not.toBeNull();
  });

  it("로컬의 AA를 잘라내 같은 묶음의 다른 AA 줄에 붙이면 그 AA 바로 뒤로 옮겨지고 ID가 같다. 담아 둔 것은 비워진다", async () => {
    const l = await local();
    const [a1, sec, a2, a3] = l.ids;
    await run("item.cut", sel(LOCAL, "aa", a1, l.bundle.id));
    expect(enabled("item.paste", sel(LOCAL, "aa", a2, l.bundle.id))).toBe(true);
    await run("item.paste", sel(LOCAL, "aa", a2, l.bundle.id));
    expect((await entries(l.bundle.id)).map((e) => e.id)).toEqual([sec, a2, a1, a3]);
    expect(useClipboard.getState().clip).toBeNull();
    expect(enabled("item.paste", sel(LOCAL, "aa", a2, l.bundle.id))).toBe(false);
  });

  it("AA를 복사해 같은 AA 줄에 붙이면 바로 뒤에 같은 본문의 새 AA가 생긴다", async () => {
    const l = await local();
    const before = await entries(l.bundle.id);
    await run("item.copy", sel(LOCAL, "aa", l.ids[0], l.bundle.id));
    await run("item.paste", sel(LOCAL, "aa", l.ids[0], l.bundle.id));
    const after = await entries(l.bundle.id);
    expect(after).toHaveLength(before.length + 1);
    const [first, made] = after;
    expect(first.id).toBe(l.ids[0]);
    expect(made.id).not.toBe(first.id);
    expect(made.kind === "aa" && first.kind === "aa" && made.body === first.body).toBe(true);
    expect(useClipboard.getState().clip).not.toBeNull();
  });

  it("복사한 뒤 원본 묶음을 지우고 붙여넣으면 안내가 뜨고 담아 둔 것이 비워진다", async () => {
    const l = await local();
    await run("item.copy", sel(LOCAL, "bundle", l.bundle.id));
    await useEdits.getState().apply(LOCAL, { op: "delete_bundle", id: l.bundle.id });
    await run("item.paste", sel(LOCAL, "repo", LOCAL));
    expect(useUi.getState().flash).toBe(ko["error.unknown_bundle"]);
    expect(useClipboard.getState().clip).toBeNull();
  });

  it("item.paste: 놓을 곳이 사라졌으면 안내만 뜨고 담아 둔 것은 그대로다", async () => {
    const l = await local();
    await run("item.cut", sel(LOCAL, "aa", l.ids[0], l.bundle.id));
    const view = await mock.bundle(LOCAL, l.bundle.id);
    useLibrary.getState().setBundle(LOCAL, { ...view, info: { ...view.info, id: "ghost" } });
    await run("item.paste", sel(LOCAL, "bundle", "ghost"));
    expect(useUi.getState().flash).toBe(ko["error.unknown_bundle"]);
    expect(useClipboard.getState().clip).not.toBeNull();
  });

  it("entry.moveUp: [a,b,c]에서 b는 앞으로 가고 그대로 고른 것이다. 첫 항목은 쓸 수 없다. entry.moveDown도 같다", async () => {
    const l = await local();
    const [a1, sec, a2, a3] = l.ids;
    const at = (id: string) => sel(LOCAL, "aa", id, l.bundle.id);
    expect(enabled("entry.moveUp", at(a1))).toBe(false);
    expect(enabled("entry.moveDown", at(a3))).toBe(false);
    expect(enabled("entry.moveUp", at(a2))).toBe(true);
    await run("entry.moveUp", at(a2));
    expect((await entries(l.bundle.id)).map((e) => e.id)).toEqual([a1, a2, sec, a3]);
    expect(useUi.getState().selection).toEqual(at(a2));
    expect(useUi.getState().focusAa).toEqual({ repoKey: LOCAL, id: a2 });
    useLibrary.getState().setBundle(LOCAL, await mock.bundle(LOCAL, l.bundle.id));
    await run("entry.moveDown", at(a2));
    expect((await entries(l.bundle.id)).map((e) => e.id)).toEqual([a1, sec, a2, a3]);
    useLibrary.getState().setBundle(LOCAL, await mock.bundle(LOCAL, l.bundle.id));
    await run("entry.moveDown", at(a1));
    expect((await entries(l.bundle.id)).map((e) => e.id)).toEqual([sec, a1, a2, a3]);
  });

  it("entry.moveUp과 moveDown은 구독 저장소의 AA와 AA가 아닌 줄에서는 쓸 수 없다", async () => {
    const s = await sub();
    const view = await mock.bundle(KEY, s.bundle.id);
    useLibrary.getState().setBundle(KEY, view);
    expect(enabled("entry.moveDown", sel(KEY, "aa", view.entries[0].id, s.bundle.id))).toBe(false);
    expect(enabled("entry.moveUp", sel(KEY, "bundle", s.bundle.id))).toBe(false);
  });

  it("단축키와 메뉴 자리", () => {
    expect(act("item.copy").shortcut).toBe("Mod+C");
    expect(act("item.cut").shortcut).toBe("Mod+X");
    expect(act("item.paste").shortcut).toBe("Mod+V");
    expect(act("entry.moveUp").shortcut).toBe("Alt+ArrowUp");
    expect(act("entry.moveDown").shortcut).toBe("Alt+ArrowDown");
    const edit = ACTIONS.filter((a) => a.menu === "edit").map((a) => a.id);
    for (const id of ["item.copy", "item.cut", "item.paste", "entry.moveUp", "entry.moveDown"] as const) expect(edit).toContain(id);
  });

  it("item.placeInto: 로컬 저장소가 하나도 없으면 꺼져 있고, 있으면 폴더, 묶음, AA에서 켜져 있다. 저장소 줄에서는 꺼져 있다", async () => {
    const { bundle } = await sub();
    expect(enabled("item.placeInto", sel(KEY, "bundle", bundle.id))).toBe(true);
    expect(enabled("item.placeInto", sel(KEY, "aa", "x", bundle.id))).toBe(true);
    expect(enabled("item.placeInto", sel(KEY, "repo", KEY))).toBe(false);
    expect(enabled("item.placeInto", null)).toBe(false);
    useLibrary.setState({ repos: useLibrary.getState().repos.filter((r) => r.linked) });
    expect(enabled("item.placeInto", sel(KEY, "bundle", bundle.id))).toBe(false);
  });

  it("item.moveTo: 구독 저장소의 묶음이면 꺼져 있고, 로컬의 폴더, 묶음, AA에서는 켜져 있다", async () => {
    const s = await sub();
    const l = await local();
    expect(enabled("item.moveTo", sel(KEY, "bundle", s.bundle.id))).toBe(false);
    expect(enabled("item.moveTo", sel(LOCAL, "bundle", l.bundle.id))).toBe(true);
    expect(enabled("item.moveTo", sel(LOCAL, "folder", l.folder.id))).toBe(true);
    expect(enabled("item.moveTo", sel(LOCAL, "aa", l.ids[0], l.bundle.id))).toBe(true);
    expect(enabled("item.moveTo", sel(LOCAL, "repo", LOCAL))).toBe(false);
  });

  it("item.placeInto를 돌리면 이름표와 함께 담기 대화상자가 열리고, item.moveTo는 옮기기로 열린다", async () => {
    const l = await local();
    await run("item.placeInto", sel(LOCAL, "bundle", l.bundle.id));
    expect(useUi.getState().dialog).toEqual({ kind: "place", carry: { repoKey: LOCAL, kind: "bundle", id: l.bundle.id }, label: l.bundle.title, mode: "copy" });
    await run("item.moveTo", sel(LOCAL, "folder", l.folder.id));
    expect(useUi.getState().dialog).toEqual({ kind: "place", carry: { repoKey: LOCAL, kind: "folder", id: l.folder.id }, label: l.folder.name, mode: "move" });
    await run("item.moveTo", sel(LOCAL, "aa", l.ids[0], l.bundle.id));
    const first = (await entries(l.bundle.id))[0];
    expect(useUi.getState().dialog).toMatchObject({ kind: "place", mode: "move", label: first.kind === "aa" ? first.title : "" });
  });

  it("AA의 이름표는 제목이 없으면 본문의 첫 줄이다", async () => {
    const l = await local();
    const untitled = (await entries(l.bundle.id)).find((e) => e.kind === "aa" && e.title === null)!;
    await run("item.placeInto", sel(LOCAL, "aa", untitled.id, l.bundle.id));
    const first = untitled.kind === "aa" ? untitled.body.split("\n").map((x) => x.trim()).find((x) => x !== "") : "";
    expect(useUi.getState().dialog).toMatchObject({ kind: "place", label: first });
  });

  it("단축키 없이 편집 메뉴에 있다", () => {
    for (const id of ["item.placeInto", "item.moveTo"] as const) {
      expect(act(id).shortcut).toBeUndefined();
      expect(act(id).menu).toBe("edit");
    }
  });

  it("contextMenuFor('aa', 로컬)은 aa.copyBody 뒤에 복사, 잘라내기, 붙여넣기가 이 순서로 있다", () => {
    const local = useLibrary.getState().repos.find((r) => r.key === LOCAL);
    const ids = contextMenuFor("aa", local);
    const at = ids.indexOf("aa.copyBody");
    expect(ids.slice(at + 1, at + 4)).toEqual(["item.copy", "item.cut", "item.paste"]);
  });

  it("복사해 두면 메뉴 상태 구독자가 알림을 받는다", () => {
    const calls: number[] = [];
    const stop = subscribeActionState(() => calls.push(1));
    useClipboard.getState().copy({ repoKey: KEY, kind: "bundle", id: "b" });
    expect(calls.length).toBeGreaterThan(0);
    stop();
  });
});

describe("MLT 동작", () => {
  const LOCAL_KEY = "@local/sample00001";
  let practice = "";
  let memo = "";
  let sel: Record<"repo" | "folder" | "bundle" | "aa" | "sub", Selection>;

  beforeEach(async () => {
    practice = (await mock.children(LOCAL_KEY, null)).folders[0].id;
    memo = (await mock.children(LOCAL_KEY, practice)).bundles[0].id;
    sel = {
      repo: { repoKey: LOCAL_KEY, kind: "repo", id: LOCAL_KEY },
      folder: { repoKey: LOCAL_KEY, kind: "folder", id: practice },
      bundle: { repoKey: LOCAL_KEY, kind: "bundle", id: memo },
      aa: { repoKey: LOCAL_KEY, kind: "aa", id: "x", bundleId: memo },
      sub: { repoKey: KEY, kind: "repo", id: KEY },
    };
  });

  it("세 동작이 파일 메뉴에 있고 문구가 있다", () => {
    for (const id of ["mlt.importFiles", "mlt.importFolder", "mlt.export"] as const) {
      expect(act(id).menu).toBe("file");
      expect(ko[act(id).labelKey]).toMatch(/MLT/);
    }
  });

  it("가져오기는 고칠 수 있는 저장소의 저장소, 폴더, 묶음, AA에서 쓸 수 있다", () => {
    for (const id of ["mlt.importFiles", "mlt.importFolder"] as const) {
      for (const k of ["repo", "folder", "bundle", "aa"] as const) expect(act(id).enabled(ctx({ target: sel[k] }))).toBe(true);
      expect(act(id).enabled(ctx({ target: null }))).toBe(false);
    }
  });

  it("구독에서는 가져오기가 꺼지고 내보내기는 켜진다", () => {
    expect(act("mlt.importFiles").enabled(ctx({ target: sel.sub }))).toBe(false);
    expect(act("mlt.importFolder").enabled(ctx({ target: sel.sub }))).toBe(false);
    expect(act("mlt.export").enabled(ctx({ target: sel.sub }))).toBe(true);
    expect(act("mlt.export").enabled(ctx({ target: null }))).toBe(false);
  });

  it("묶음 없는 AA(bundleId 없음)는 내보낼 수 없다", () => {
    expect(act("mlt.export").enabled(ctx({ target: { ...sel.aa, bundleId: undefined } }))).toBe(false);
  });

  it("가져오기는 고르기 뒤에 대화상자를 연다. 받는 자리: 저장소는 최상위, 폴더는 그 폴더, 묶음과 AA는 묶음이 있는 폴더", async () => {
    const want: [keyof typeof sel, string | null][] = [["repo", null], ["folder", practice], ["bundle", practice], ["aa", practice]];
    for (const [k, parent] of want) {
      useUi.getState().closeDialog();
      await runAction("mlt.importFiles", ctx({ target: sel[k] }));
      expect(useUi.getState().dialog).toEqual({
        kind: "importMlt", repoKey: LOCAL_KEY, parent, paths: ["/가짜/MLT/やる夫/基本.mlt", "/가짜/MLT/기타/불확실.mlt"],
      });
    }
  });

  it("폴더 가져오기는 고른 폴더 하나를 경로로 연다", async () => {
    await runAction("mlt.importFolder", ctx({ target: sel.folder }));
    expect(useUi.getState().dialog).toEqual({ kind: "importMlt", repoKey: LOCAL_KEY, parent: practice, paths: ["/가짜/MLT"] });
  });

  it("고르기를 취소하면 대화상자가 열리지 않는다", async () => {
    mock.setPicked("files", null);
    mock.setPicked("folder", null);
    await runAction("mlt.importFiles", ctx({ target: sel.repo }));
    await runAction("mlt.importFolder", ctx({ target: sel.repo }));
    expect(useUi.getState().dialog).toBeNull();
    expect(useUi.getState().flash).toBeNull();
  });

  it("내보내기는 대상에 맞는 원본과 이름으로 대화상자를 연다. AA는 그 묶음", async () => {
    const want: [keyof typeof sel, unknown, string][] = [
      ["repo", { kind: "repo" }, "내 AA"],
      ["folder", { kind: "folder", id: practice }, "연습"],
      ["bundle", { kind: "bundle", id: memo }, "메모"],
      ["aa", { kind: "bundle", id: memo }, "메모"],
    ];
    for (const [k, source, name] of want) {
      useUi.getState().closeDialog();
      await runAction("mlt.export", ctx({ target: sel[k] }));
      expect(useUi.getState().dialog).toEqual({ kind: "exportMlt", repoKey: LOCAL_KEY, source, name });
    }
  });

  it("우클릭 메뉴는 저장소, 폴더, 묶음 줄에서 새 묶음 뒤에 세 항목이 있다", () => {
    const three = ["mlt.importFiles", "mlt.importFolder", "mlt.export"];
    for (const kind of ["repo", "folder", "bundle"] as const) {
      const ids = contextMenuFor(kind, LOCAL_INFO);
      const at = ids.indexOf("bundle.new");
      expect(ids.slice(at + 1, at + 4)).toEqual(three);
      expect(ids[at + 4]).toBe("item.rename");
    }
    expect(contextMenuFor("aa")).not.toContain("mlt.export");
  });
});

describe("고른 것이 사라진 뒤의 지금 저장소", () => {
  const LOCAL = "@local/sample00001";

  it("다른 저장소의 탭을 보며 고른 폴더가 마지막 저장 지점으로 되돌려 사라져도 그 저장소를 다루고 실행 취소할 수 있다", async () => {
    await useEdits.getState().load();
    const other = (await mock.children(KEY, null)).bundles[0] ?? (await mock.children(KEY, (await mock.children(KEY, null)).folders[0].id)).bundles[0];
    useTabs.getState().pin({ kind: "bundle", repoKey: KEY, id: other.id });
    const made = await useEdits.getState().apply(LOCAL, { op: "create_folder", parent: null, name: "새 폴더" });
    await useLibrary.getState().load();
    useUi.getState().select({ repoKey: LOCAL, kind: "folder", id: made.created! });
    expect(currentRepoKey()).toBe(LOCAL);
    const out = await useEdits.getState().restore(LOCAL, { kind: "point", point: null });
    expect(out.changed).toBe(true);
    expect(useUi.getState().selection).toEqual({ repoKey: LOCAL, kind: "repo", id: LOCAL });
    expect(currentRepoKey()).toBe(LOCAL);
    expect(act("edit.undo").enabled(currentContext())).toBe(true);
  });

  it("고른 AA를 지우면 그 묶음을 고르고, 지금 저장소와 실행 취소는 그대로다", async () => {
    await useEdits.getState().load();
    const other = (await mock.children(KEY, null)).bundles[0] ?? (await mock.children(KEY, (await mock.children(KEY, null)).folders[0].id)).bundles[0];
    useTabs.getState().pin({ kind: "bundle", repoKey: KEY, id: other.id });
    const folder = (await mock.children(LOCAL, null)).folders[0].id;
    const bundleId = (await mock.children(LOCAL, folder)).bundles[0].id;
    const aa = (await mock.bundle(LOCAL, bundleId)).entries.find((e) => e.kind === "aa")!.id;
    useUi.getState().select({ repoKey: LOCAL, kind: "aa", id: aa, bundleId });
    await useEdits.getState().apply(LOCAL, { op: "delete_entries", bundle: bundleId, ids: [aa] });
    expect(useUi.getState().selection).toEqual({ repoKey: LOCAL, kind: "bundle", id: bundleId });
    expect(currentRepoKey()).toBe(LOCAL);
    expect(act("edit.undo").enabled(currentContext())).toBe(true);
  });
});

describe("브랜치 동작과 게시된 모습으로 되돌리기", () => {
  const LOCAL = "@local/sample00001";
  const CLUB = "club/공용-1관";
  const MINE = "tuna/특수효과";
  const sel = (key: string): Selection => ({ repoKey: key, kind: "repo", id: key });
  const on = (id: ActionId, key: string, branch?: string) => act(id).enabled(ctx({ target: sel(key), branch }));
  const titleEdit = async (key: string) => {
    await useEdits.getState().apply(key, { op: "set_repo_title", title: "바뀜" });
    await useLibrary.getState().load();
  };

  beforeEach(async () => {
    mock.signIn(DEFAULT_ACCOUNT);
    // 공용 1관은 내 브랜치 오타-정리를 보고 있게 한다
    await mock.switchBranch(CLUB, "오타-정리");
    await useLibrary.getState().load();
    await useEdits.getState().load();
    useBranches.setState({ byRepo: {} });
  });

  it("제안 시작과 그만두기는 없다", () => {
    const ids: string[] = ACTIONS.map((a) => a.id);
    expect(ids).not.toContain("proposal.start");
    expect(ids).not.toContain("proposal.discard");
  });

  it("repo.discardChanges는 변경이 있을 때만 켜지고(연동 여부와 무관), 그 수로 확인을 받고, 이름은 저장소에 따라 다르다", async () => {
    expect(on("repo.discardChanges", MINE)).toBe(false);
    expect(on("repo.discardChanges", LOCAL)).toBe(false);
    await titleEdit(MINE);
    expect(on("repo.discardChanges", MINE)).toBe(true);
    expect(actionLabel(act("repo.discardChanges"), ctx({ target: sel(MINE) }))).toBe(t("revert.all.published"));
    await act("repo.discardChanges").run(ctx({ target: sel(MINE) }));
    expect(useUi.getState().dialog).toEqual({ kind: "confirmRevert", repoKey: MINE, point: null, pending: 1 });
    await titleEdit(LOCAL);
    expect(on("repo.discardChanges", LOCAL)).toBe(true);
    expect(actionLabel(act("repo.discardChanges"), ctx({ target: sel(LOCAL) }))).toBe(t("revert.all.local"));
  });

  it("통째로 바뀐 읽기 전용 브랜치는 실행 취소가 안 되는 변경 버리기를 그대로 쓴다", async () => {
    await titleEdit(MINE);
    useLibrary.setState((s) => ({ repos: s.repos.map((r) => (r.key === MINE ? { ...r, editable: false } : r)) }));
    expect(on("repo.discardChanges", MINE)).toBe(true);
    expect(actionLabel(act("repo.discardChanges"), ctx({ target: sel(MINE) }))).toBe(t("action.repo.discardChanges"));
    await act("repo.discardChanges").run(ctx({ target: sel(MINE) }));
    expect(useUi.getState().dialog).toEqual({ kind: "confirmDiscard", repoKey: MINE, pending: 1 });
  });

  it("연동되지 않은 저장소는 고칠 수 없으면 변경이 있어도 변경 버리기로 가지 않는다", async () => {
    await titleEdit(LOCAL);
    useLibrary.setState((s) => ({ repos: s.repos.map((r) => (r.key === LOCAL ? { ...r, editable: false } : r)) }));
    expect(useLibrary.getState().repos.find((r) => r.key === LOCAL)!.pending).toBe(1);
    expect(on("repo.discardChanges", LOCAL)).toBe(false);
    useUi.setState({ dialog: null });
    await revertTo(LOCAL, null);
    expect(useUi.getState().dialog).toBeNull();
  });

  it("확인 창에서 변경 버리기를 누르면 discardChanges를 부르고 변경이 사라진다", async () => {
    await titleEdit(MINE);
    const spy = vi.spyOn(mock, "discardChanges");
    render(<DialogHost />);
    rtlAct(() => useUi.getState().openDialog({ kind: "confirmDiscard", repoKey: MINE, pending: 1 }));
    expect(screen.getByText("게시하지 않은 변경 1건이 사라집니다")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "변경 버리기" }));
    await vi.waitFor(() => expect(useUi.getState().dialog).toBeNull());
    expect(spy).toHaveBeenCalledWith(MINE);
    expect(useLibrary.getState().repos.find((r) => r.key === MINE)!.pending).toBe(0);
    expect(useEdits.getState().pending[MINE].changes).toEqual([]);
  });

  it("branch.moveChanges는 변경이 있을 때 켜지고 옮기기가 켜진 새 브랜치 창을 연다. branch.new는 꺼진 채로 연다", async () => {
    expect(on("branch.moveChanges", MINE)).toBe(false);
    await titleEdit(MINE);
    expect(on("branch.moveChanges", MINE)).toBe(true);
    await act("branch.moveChanges").run(ctx({ target: sel(MINE) }));
    expect(useUi.getState().dialog).toEqual({ kind: "newBranch", repoKey: MINE, moveChanges: true });
    await act("branch.new").run(ctx({ target: sel(KEY) }));
    expect(useUi.getState().dialog).toEqual({ kind: "newBranch", repoKey: KEY, moveChanges: false });
  });

  it("branch.bring은 기본이 아닌 고칠 수 있는 브랜치에서만 켜지고, 가져온 결과를 알린다", async () => {
    expect(on("branch.bring", MINE)).toBe(false);
    expect(on("branch.bring", KEY)).toBe(false);
    expect(on("branch.bring", CLUB)).toBe(true);
    vi.spyOn(mock, "bringDefault").mockResolvedValueOnce({ changed: false, conflicts: [] });
    await act("branch.bring").run(ctx({ target: sel(CLUB) }));
    expect(useUi.getState().flash).toBe("가져올 변경이 없습니다");
    vi.spyOn(mock, "bringDefault").mockResolvedValueOnce({ changed: true, conflicts: [] });
    await act("branch.bring").run(ctx({ target: sel(CLUB) }));
    expect(useUi.getState().flash).toBe("기본 브랜치의 변경을 가져왔습니다");
  });

  it("branch.bring이 겹친 항목을 기본값으로 합쳤으면 건수를 알리고, 단추로 그 목록을 연다", async () => {
    const conflicts = [{ target: "item" as const, id: "x", label: "웃음", field: "body", resolution: "keep_both" as const }];
    vi.spyOn(mock, "bringDefault").mockResolvedValueOnce({ changed: true, conflicts });
    await act("branch.bring").run(ctx({ target: sel(CLUB) }));
    expect(useUi.getState().flash).toBe("기본 브랜치의 변경을 가져왔습니다. 겹친 항목 1건은 기본값으로 합쳤습니다");
    expect(useUi.getState().flashAction?.label).toBe("겹친 항목 보기");
    useUi.getState().flashAction!.run();
    expect(useUi.getState().dialog).toEqual({ kind: "bringConflicts", conflicts });
  });

  it("branch.delete는 보고 있지 않은 내 브랜치에서만 켜진다(올라간 것도). 변경이 있으면 확인을 받는다", async () => {
    await mock.createBranch(LOCAL, "갈래", false);
    await useEdits.getState().apply(LOCAL, { op: "set_repo_title", title: "갈래에서" });
    await mock.switchBranch(LOCAL, "main");
    await useLibrary.getState().load();
    await useBranches.getState().load(LOCAL);
    expect(on("branch.delete", LOCAL, "main")).toBe(false);
    expect(on("branch.delete", LOCAL, "갈래")).toBe(true);
    await act("branch.delete").run(ctx({ target: sel(LOCAL), branch: "갈래" }));
    expect(useUi.getState().dialog).toEqual({ kind: "confirmDeleteBranch", repoKey: LOCAL, name: "갈래", pending: 1 });
    // 올라간 내 브랜치도 켜지고, 열려 있는 제안이 있으면 확인 창이 그것을 적는다
    expect(on("branch.delete", CLUB, "오타-정리")).toBe(false);
    await mock.switchBranch(CLUB, "main");
    await useLibrary.getState().load();
    await useBranches.getState().load(CLUB);
    expect(on("branch.delete", CLUB, "오타-정리")).toBe(true);
    await act("branch.delete").run(ctx({ target: sel(CLUB), branch: "오타-정리" }));
    expect(useUi.getState().dialog).toMatchObject({ kind: "confirmDeleteBranch", repoKey: CLUB, name: "오타-정리", published: true, proposal: true });
  });

  it("남의 브랜치를 지우려 하면 내 브랜치가 아니라고 알린다", async () => {
    await mock.createBranch(LOCAL, "갈래", false);
    await mock.switchBranch(LOCAL, "main");
    await useLibrary.getState().load();
    mock.failNext("deleteBranch", { code: "branch_published" });
    await act("branch.delete").run(ctx({ target: sel(LOCAL), branch: "갈래" }));
    // 목록을 읽어 두지 않았으면 켜지지 않으므로 읽어 둔 뒤 다시
    await useBranches.getState().load(LOCAL);
    await act("branch.delete").run(ctx({ target: sel(LOCAL), branch: "갈래" }));
    await vi.waitFor(() => expect(useUi.getState().flash).toBe("내 브랜치가 아니어서 지울 수 없습니다"));
  });

  it("Mod+Shift+P: 내 브랜치에서 게시할 것이 없으면 제안 보내기가 켜진다", async () => {
    useUi.getState().select(sel(CLUB));
    await useBranches.getState().load(CLUB);
    expect(act("repo.savePoint").enabled(currentContext())).toBe(false);
    expect(act("proposal.send").enabled(currentContext())).toBe(true);
    useUi.getState().select(sel(KEY));
    expect(act("proposal.send").enabled(currentContext())).toBe(false);
    expect(act("repo.publish").enabled(currentContext())).toBe(false);
  });
});

describe("브랜치 목록이 늦게 와도 동작 상태가 맞는다", () => {
  it("새로 만든 깨끗한 브랜치의 게시는 목록이 온 뒤 켜지고 메뉴 상태 구독자가 알림을 받는다", async () => {
    const MINE = "tuna/특수효과";
    mock.signIn(DEFAULT_ACCOUNT);
    await mock.createBranch(MINE, "새것", false);
    await useLibrary.getState().load();
    await useEdits.getState().load();
    useBranches.setState({ byRepo: {} });
    useUi.getState().select({ repoKey: MINE, kind: "repo", id: MINE });
    expect(act("repo.publish").enabled(currentContext())).toBe(false);
    let calls = 0;
    const off = subscribeActionState(() => calls++);
    await useBranches.getState().load(MINE);
    off();
    expect(calls).toBeGreaterThan(0);
    expect(act("repo.publish").enabled(currentContext())).toBe(true);
  });
});
