import { useEffect, useRef, useState } from "react";
import { ContextMenu } from "./actions/ContextMenu";
import { DialogHost } from "./actions/DialogHost";
import { BranchMenuHost } from "./branch/BranchMenu";
import { usesNativeMenu } from "./actions/platform";
import { useShortcuts } from "./actions/useShortcuts";
import { hasBackend } from "./api";
import { keepsDraft } from "./api/editable";
import { MenuBar } from "./shell/MenuBar";
import { NavPanel } from "./nav/NavPanel";
import { SearchPanel } from "./nav/SearchPanel";
import { useTreeData } from "./nav/useTreeData";
import { HistoryPanel } from "./history/HistoryPanel";
import { Bench } from "./bench/Bench";
import type { OpenTarget } from "./nav/Tree";
import { StartupError } from "./shell/StartupError";
import { RepoStrip } from "./side/RepoStrip";
import { Window } from "./shell/Window";
import { PendingPanel } from "./side/PendingPanel";
import { Properties } from "./side/Properties";
import { StatusSummary } from "./side/StatusSummary";
import { clearClipOfRemovedRepos, useClipboard } from "./state/clipboard";
import { useEdits } from "./state/edits";
import { applyRefreshEffects } from "./state/refreshEffects";
import { invalidateOnRefresh, useHistory } from "./state/history";
import { useLibrary } from "./state/library";
import { startPersisting } from "./state/persist";
import { selectionFollowsActiveTab } from "./state/followActiveTab";
import { ProposalsPanel } from "./proposal/ProposalsPanel";
import { useSent } from "./state/sent";
import { useTalk } from "./state/talk";
import { account } from "./state/session";
import { startUp } from "./state/startup";
import {
  selectRepoOfClosedBundles, closeTabsOfRemovedRepos, evictClosedBundles, evictStaleBundles, useTabs,
} from "./state/tabs";
import { useAutoRefresh } from "./state/useAutoRefresh";
import { useUi } from "./state/ui";

/** 트리에서 노드를 열 때의 동작 */
const openFromTree = (target: OpenTarget, how: "preview" | "pin"): void => {
  if (how === "pin") useTabs.getState().pin(target);
  else useTabs.getState().openPreview(target);
};

export default function App() {
  const navMode = useUi((s) => s.navMode);
  const loadError = useLibrary((s) => s.loadError);
  const [phase, setPhase] = useState<"starting" | "ready" | "failed">("starting");
  const [attempt, setAttempt] = useState(0);

  // 시작은 시도마다 한 번만 한다. StrictMode의 두 번째 효과 실행은 건너뛴다
  const ranFor = useRef(-1);
  const backend = useState(hasBackend)[0];
  useEffect(() => {
    if (!backend || ranFor.current === attempt) return;
    ranFor.current = attempt;
    setPhase("starting");
    void startUp().then((ok) => setPhase(ok ? "ready" : "failed"));
  }, [attempt, backend]);

  useEffect(() => closeTabsOfRemovedRepos(useTabs, useLibrary), []);
  useEffect(() => evictClosedBundles(useTabs, useLibrary), []);
  useEffect(() => evictStaleBundles(useTabs, useLibrary), []);
  useEffect(() => selectRepoOfClosedBundles(useTabs, useUi, useLibrary), []);
  useEffect(() => selectionFollowsActiveTab(useTabs, useUi, useTreeData, useLibrary), []);
  useEffect(() => clearClipOfRemovedRepos(useClipboard, useLibrary), []);
  useEffect(() => invalidateOnRefresh(useHistory, useLibrary), []);
  useEffect(() => applyRefreshEffects(useLibrary, useEdits, useUi), []);
  // 시작이 끝난 뒤: 저장을 켜고, 그 다음 첫 새로고침
  useEffect(() => (phase === "ready" ? startPersisting() : undefined), [phase]);
  useAutoRefresh(phase === "ready");
  useEffect(() => {
    if (phase !== "ready") return;
    // 로그인해 있으면 보낸 제안이 받아들여졌는지 알아본다(세션은 시작할 때 읽었다)
    if (account()) void useSent.getState().check();
    void useTalk.getState().load();
  }, [phase]);
  // 고칠 수 있는 저장소(이 컴퓨터의 것, 내 것)의 저장된 상태 이후 변경: 켤 때와 저장소 목록이 바뀔 때(만들기, 지우기) 읽는다
  const repoKeys = useLibrary((s) => s.repos.filter(keepsDraft).map((r) => r.key).join("\n"));
  useEffect(() => {
    if (phase === "ready") void useEdits.getState().load();
  }, [phase, repoKeys]);
  useShortcuts();

  // macOS의 Tauri 안에서는 시스템 메뉴를 쓴다. Tauri 모듈은 그때만 불러온다
  const native = useState(usesNativeMenu)[0];
  const [nativeFailed, setNativeFailed] = useState(false);
  useEffect(() => {
    if (!native) return;
    let off: (() => void) | undefined;
    let stopped = false;
    void import("./actions/nativeMenu")
      .then(async (m) => {
        const stop = await m.installNativeMenu();
        if (stopped) stop();
        else off = stop;
      })
      // 시스템 메뉴를 만들지 못하면 창 안의 메뉴 막대로 대신한다
      .catch(() => {
        if (!stopped) setNativeFailed(true);
      });
    return () => {
      stopped = true;
      off?.();
    };
  }, [native]);

  const tabKind = useTabs((s) => s.tabs.find((tab) => tab.id === s.activeId)?.target.kind ?? null);
  if (!backend) return <StartupError error={null} />;
  if (phase === "failed" && loadError) return <StartupError error={loadError} onRetry={() => setAttempt((n) => n + 1)} />;
  const nav = navMode === "tree" ? <NavPanel onOpen={openFromTree} /> : navMode === "search" ? <SearchPanel /> : navMode === "proposals" ? <ProposalsPanel /> : <HistoryPanel />;
  return (
    <>
      <Window menu={native && !nativeFailed ? null : <MenuBar />} nav={nav} bench={<Bench />} sideTop={<RepoStrip />} side={<Properties />} sideExtra={<PendingPanel />} statusLeft={<StatusSummary />} tabKind={tabKind} />
      <ContextMenu />
      <BranchMenuHost />
      <DialogHost />
    </>
  );
}
