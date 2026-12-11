import { useEffect } from "react";
import { onDrawerChange } from "./drawer";
import { useLibrary } from "./library";
import { isSending } from "./sent";
import { useUi } from "./ui";

const INTERVAL_MS = 30 * 60_000;

/**
 * 켜지면(enabled) 바로 한 번 새로고침하고, 그 뒤로는 마지막 전체 새로고침이 끝난 때부터 30분마다 한다.
 * 직접 한 것도 기준이 된다. 창이 보이지 않는 동안은 건너뛰고, 다시 보일 때 30분이 지났으면 한 번 한다.
 * 서랍이 바뀌면(로그인, 로그아웃) 새 서랍의 목록을 다 읽은 뒤 바로 한 번 하고 거기서 다시 30분을 센다
 * (로그인 직후의 권한 확인과 받은 제안 확인)
 */
export function useAutoRefresh(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const lastAt = (): number | null => useLibrary.getState().lastRefreshAllAt;
    // 본문을 고치는 중이거나 제안을 보내는 중인 저장소는 건너뛴다: 받아 온 변경이 쓰는 글자와 보내는 내용 아래에서 바뀌지 않게
    const editing = (key: string): boolean => useUi.getState().editingBody?.repoKey === key || isSending(key);
    const run = (): void => void useLibrary.getState().refreshAll({ skip: editing });
    const arm = (): void => {
      clearTimeout(timer);
      const last = lastAt();
      if (last === null) return;
      timer = setTimeout(onTimer, Math.max(0, last + INTERVAL_MS - Date.now()));
    };
    function onTimer(): void {
      timer = undefined;
      if (!document.hidden) run();
    }
    const onVisible = (): void => {
      if (document.hidden) return;
      const last = lastAt();
      if (last !== null && Date.now() - last >= INTERVAL_MS) run();
    };

    // 서랍이 바뀌면 옛 서랍의 시각으로 잡은 때를 버리고, 새 서랍의 목록이 읽히기를 기다린다
    let afterDrawer = false;
    const offDrawer = onDrawerChange(() => {
      clearTimeout(timer);
      timer = undefined;
      afterDrawer = true;
    });
    // 듣기를 먼저 시작해야 첫 새로고침이 끝난 시각도 놓치지 않는다
    const off = useLibrary.subscribe((s, prev) => {
      if (s.lastRefreshAllAt !== prev.lastRefreshAllAt) arm();
      if (afterDrawer && s.loaded && !prev.loaded) {
        afterDrawer = false;
        run();
      }
    });
    run();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(timer);
      off();
      offDrawer();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [enabled]);
}
