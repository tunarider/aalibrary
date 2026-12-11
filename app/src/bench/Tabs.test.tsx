import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { createMock, setApiForTests } from "../api";
import { accountWorld } from "../test/worlds";
import type { OpenTarget } from "../nav/Tree";
import { useEdits } from "../state/edits";
import { useInbox } from "../state/inbox";
import { useLibrary } from "../state/library";
import { tabIdOf, useTabs } from "../state/tabs";
import { publishedRepo } from "../publish/fixture";
import { Tabs } from "./Tabs";

const lib0 = useLibrary.getState();
const tabs0 = useTabs.getState();
const edits0 = useEdits.getState();
const KEY = "someone/샘플";
const b0: OpenTarget = { kind: "bundle", repoKey: KEY, id: "b0" };
const b1: OpenTarget = { kind: "bundle", repoKey: KEY, id: "b1" };
const b2: OpenTarget = { kind: "bundle", repoKey: KEY, id: "b2" };

beforeEach(async () => {
  setApiForTests(createMock(accountWorld()));
  useLibrary.setState(lib0, true);
  useTabs.setState(tabs0, true);
  useEdits.setState(edits0, true);
  await useLibrary.getState().load();
});

describe("Tabs", () => {
  it("tablist와 tab, aria-selected", () => {
    act(() => { useTabs.getState().pin(b0); useTabs.getState().pin(b1); });
    render(<Tabs />);
    expect(screen.getByRole("tablist")).toBeInTheDocument();
    const tabs = screen.getAllByRole("tab");
    expect(tabs).toHaveLength(2);
    expect(tabs[1]).toHaveAttribute("aria-selected", "true");
    expect(tabs[0]).toHaveAttribute("aria-selected", "false");
  });

  it("모르는 묶음은 자리 표시", () => {
    act(() => { useTabs.getState().pin(b1); });
    render(<Tabs />);
    expect(screen.getByRole("tab", { name: "묶음 …" })).toBeInTheDocument();
  });

  it("읽어 둔 묶음과 탭에 저장된 제목을 보여 준다", () => {
    act(() => {
      useTabs.getState().pin(b1);
      useTabs.getState().pin(b2);
      useTabs.getState().setTitle(tabIdOf(b2), "표정");
      useLibrary.getState().setBundle(KEY, { info: { id: "b1", title: "基本", parentId: null, tags: [], source: null, aaCount: 0 }, folders: [], entries: [] });
    });
    render(<Tabs />);
    expect(screen.getByRole("tab", { name: "묶음 基本" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "묶음 표정" })).toBeInTheDocument();
  });

  it("미리보기 탭의 이름은 기울임 클래스를 갖고, 두 번 누르면 고정된다", () => {
    act(() => { useTabs.getState().pin(b0); useTabs.getState().openPreview(b1); });
    render(<Tabs />);
    const tabs = screen.getAllByRole("tab");
    expect(tabs[1].querySelector(".preview")).not.toBeNull();
    expect(tabs[0].querySelector(".preview")).toBeNull();
    fireEvent.doubleClick(tabs[1]);
    expect(useTabs.getState().tabs[1].pinned).toBe(true);
    expect(screen.getAllByRole("tab")[1].querySelector(".preview")).toBeNull();
  });

  it("누르면 활성, 닫기 단추와 가운데 단추로 닫는다", () => {
    act(() => { useTabs.getState().pin(b0); useTabs.getState().pin(b1); useTabs.getState().pin(b2); });
    render(<Tabs />);
    fireEvent.click(screen.getAllByRole("tab")[0]);
    expect(useTabs.getState().activeId).toBe(tabIdOf(b0));
    fireEvent.click(screen.getAllByRole("button", { name: "탭 닫기" })[0]);
    expect(useTabs.getState().tabs).toHaveLength(2);
    fireEvent(screen.getAllByRole("tab")[0], new MouseEvent("auxclick", { bubbles: true, button: 1 }));
    expect(useTabs.getState().tabs).toHaveLength(1);
  });

  it("방향 키로 탭을 옮긴다", () => {
    act(() => { useTabs.getState().pin(b0); useTabs.getState().pin(b1); });
    render(<Tabs />);
    fireEvent.keyDown(screen.getAllByRole("tab")[1], { key: "ArrowLeft" });
    expect(useTabs.getState().activeId).toBe(tabIdOf(b0));
  });
});

describe("Tabs의 종류 아이콘과 같은 이름 구별", () => {
  it("종류마다 읽어 줄 이름이 있는 아이콘이 있다", () => {
    act(() => {
      useTabs.getState().pin(b0);
      useTabs.getState().pin({ kind: "point", repoKey: KEY, id: "p" });
      useTabs.getState().pin({ kind: "versions", repoKey: KEY, id: "v" });
      useTabs.getState().pin({ kind: "review", repoKey: KEY, id: "6" });
    });
    render(<Tabs />);
    const [bundle, point, versions, review] = screen.getAllByRole("tab");
    expect(bundle.querySelector('[role="img"]')).toHaveAccessibleName("묶음");
    expect(point.querySelector('[role="img"]')).toHaveAccessibleName("저장 지점");
    expect(versions.querySelector('[role="img"]')).toHaveAccessibleName("이전 모습");
    expect(review.querySelector('[role="img"]')).toHaveAccessibleName("제안 검토");
    expect(review).toHaveAccessibleName("제안 검토 #6");
  });

  it("같은 이름의 묶음 탭이 둘일 때만 위 폴더가 보이고, 하나가 닫히면 사라진다", () => {
    act(() => {
      useTabs.getState().pin(b1);
      useTabs.getState().pin(b2);
      useLibrary.getState().setBundle(KEY, { info: { id: "b1", title: "manual", parentId: "f", tags: [], source: null, aaCount: 0 }, folders: [{ id: "f", name: "export_test", parentId: null }], entries: [] });
      useLibrary.getState().setBundle(KEY, { info: { id: "b2", title: "manual", parentId: null, tags: [], source: null, aaCount: 0 }, folders: [], entries: [] });
    });
    const { container } = render(<Tabs />);
    const hints = [...container.querySelectorAll("[data-hint]")].map((e) => e.textContent);
    expect(hints).toEqual(["export_test", "샘플 서고"]);
    expect(screen.getAllByRole("tab")[0]).toHaveAttribute("title", expect.stringContaining("샘플 서고 › export_test › manual"));
    act(() => useTabs.getState().close(tabIdOf(b2)));
    expect(container.querySelector("[data-hint]")).toBeNull();
  });

  it("받은 제안을 나중에 읽으면 검토 탭의 이름과 보낸 사람이 바로 보인다", () => {
    act(() => useTabs.getState().pin({ kind: "review", repoKey: KEY, id: "6" }));
    render(<Tabs />);
    expect(screen.getByRole("tab")).toHaveAccessibleName("제안 검토 #6");
    act(() =>
      useInbox.setState((s) => ({
        byRepo: {
          ...s.byRepo,
          [KEY]: [{ number: 6, title: "받은 제목", author: "alice", createdAt: 0, body: "", headSha: "a", url: "", mine: false, unreadable: false }],
        },
      })),
    );
    expect(screen.getByRole("tab")).toHaveAccessibleName("제안 검토 #6 받은 제목");
    expect(screen.getByRole("tab")).toHaveAttribute("title", expect.stringContaining("alice"));
  });
});

describe("Tabs의 노란 표시", () => {
  const LOCAL = "@local/sample00001";
  it("저장 지점 이후 바뀐 묶음의 탭에만 점이 있고, 저장 지점을 만들면 없어진다", async () => {
    const mock = createMock(accountWorld());
    setApiForTests(mock);
    await useLibrary.getState().load();
    const folder = (await mock.children(LOCAL, null)).folders[0];
    const [changed, other] = [(await mock.children(LOCAL, folder.id)).bundles[0].id, "other"];
    act(() => {
      useTabs.getState().pin({ kind: "bundle", repoKey: LOCAL, id: changed });
      useTabs.getState().pin({ kind: "bundle", repoKey: LOCAL, id: other });
    });
    const { container } = render(<Tabs />);
    expect(container.querySelector("[data-unsaved]")).toBeNull();
    await act(async () => {
      await useEdits.getState().apply(LOCAL, { op: "add_aa", bundle: changed, after: null, title: null, body: "x" });
    });
    expect(container.querySelectorAll("[data-unsaved]")).toHaveLength(1);
    expect(screen.getAllByRole("tab")[0].querySelector("[data-unsaved]")).not.toBeNull();
    expect(screen.getAllByRole("tab")[0]).toHaveAccessibleName(/\(저장 지점 이후 바뀜\)$/);
    expect(screen.getAllByRole("tab")[1]).not.toHaveAccessibleName(/저장 지점 이후 바뀜/);
    await act(async () => { await useEdits.getState().savePoint(LOCAL, "메모"); });
    expect(container.querySelector("[data-unsaved]")).toBeNull();
  });

  it("게시한 저장소의 탭은 게시하지 않은 변경으로 설명한다", async () => {
    const mock = createMock(accountWorld());
    setApiForTests(mock);
    const key = await publishedRepo(mock);
    const folder = (await mock.children(key, null)).folders[0];
    const bundle = (await mock.children(key, folder.id)).bundles[0].id;
    act(() => useTabs.getState().pin({ kind: "bundle", repoKey: key, id: bundle }));
    render(<Tabs />);
    await act(async () => {
      await useEdits.getState().apply(key, { op: "add_aa", bundle, after: null, title: null, body: "x" });
    });
    expect(screen.getAllByRole("tab")[0]).toHaveAccessibleName(/\(게시하지 않은 변경\)$/);
  });
});
