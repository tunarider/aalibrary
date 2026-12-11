import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { createMock, setApiForTests } from "../api";
import { BranchMenuHost, useBranchMenu } from "../branch/BranchMenu";
import { t } from "../i18n";
import { useLibrary } from "../state/library";
import { useTabs } from "../state/tabs";
import { useUi } from "../state/ui";
import { accountWorld } from "../test/worlds";
import { RepoStrip } from "./RepoStrip";

const ui0 = useUi.getState();
const lib0 = useLibrary.getState();
const tabs0 = useTabs.getState();
const KEY = "club/공용-1관";

beforeEach(async () => {
  setApiForTests(createMock(accountWorld()));
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  useTabs.setState(tabs0, true);
  useBranchMenu.setState({ open: null });
  await useLibrary.getState().load();
});

const strip = () => screen.queryByRole("region", { name: t("side.repoStrip") });

describe("RepoStrip", () => {
  it("저장소가 없으면 아무것도 그리지 않는다", () => {
    render(<RepoStrip />);
    expect(strip()).toBeNull();
  });

  it("트리에서 고른 저장소의 이름과 브랜치 단추를 보이고, 묶음이나 AA를 골라도 남는다", () => {
    const title = useLibrary.getState().repos.find((r) => r.key === KEY)!.title;
    render(<RepoStrip />);
    act(() => useUi.getState().select({ repoKey: KEY, kind: "repo", id: KEY }));
    const el = strip()!;
    expect(within(el).getByText(title)).toBeInTheDocument();
    expect(within(el).getByRole("button", { name: "브랜치: main" })).toBeInTheDocument();
    act(() => useUi.getState().select({ repoKey: KEY, kind: "bundle", id: "b1" }));
    expect(strip()).not.toBeNull();
    act(() => useUi.getState().select({ repoKey: KEY, kind: "aa", id: "a1", bundleId: "b1" }));
    expect(strip()).not.toBeNull();
  });

  it("고른 것이 없으면 지금 보는 탭의 저장소를 따른다", () => {
    act(() => useTabs.getState().pin({ kind: "bundle", repoKey: KEY, id: "b1" }));
    render(<RepoStrip />);
    expect(within(strip()!).getByRole("button", { name: "브랜치: main" })).toBeInTheDocument();
  });

  it("제안 검토 탭을 볼 때는 숨긴다", () => {
    act(() => {
      useUi.getState().select({ repoKey: KEY, kind: "repo", id: KEY });
      useTabs.getState().pin({ kind: "review", repoKey: KEY, id: "7" });
    });
    render(<RepoStrip />);
    expect(strip()).toBeNull();
  });

  it("브랜치 단추를 누르면 메뉴가 그 단추 아래에서 열린다", async () => {
    act(() => useUi.getState().select({ repoKey: KEY, kind: "repo", id: KEY }));
    render(<><RepoStrip /><BranchMenuHost /></>);
    const button = within(strip()!).getByRole("button", { name: "브랜치: main" });
    await userEvent.click(button);
    expect(await screen.findByRole("menu", { name: "브랜치" })).toBeInTheDocument();
    expect(useBranchMenu.getState().open?.repoKey).toBe(KEY);
  });
});
