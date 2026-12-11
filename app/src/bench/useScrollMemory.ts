import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { useTabs } from "../state/tabs";

/** 스크롤이 멈춘 뒤 이만큼 지나면 탭에 적어 둔다(앱을 닫을 때도 남게) */
const SAVE_DELAY_MS = 250;

/**
 * 탭마다 스크롤 위치를 기억한다. ready가 처음 참이 될 때(내용을 그린 뒤) 탭에 적힌 자리로 가고,
 * 탭을 떠날 때(요소가 떼어질 때) 지금 자리를 적는다. skip()이 참이면(고른 AA로 가라는 요청) 되돌리지 않는다.
 * 기억한 자리로 갔으면 onRestored()를 부른다(고른 AA로 다시 굴리지 않게). 스크롤 요소의 onScroll에 줄 함수를 돌려준다
 */
export function useScrollMemory(
  ref: RefObject<HTMLElement | null>,
  tabId: string,
  ready: boolean,
  skip: () => boolean,
  onRestored: () => void,
): () => void {
  const last = useRef(0);
  const restored = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cb = useRef({ skip, onRestored });
  useLayoutEffect(() => {
    cb.current = { skip, onRestored };
  });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!ready || restored.current || !el) return;
    restored.current = true;
    const top = useTabs.getState().tabs.find((t) => t.id === tabId)?.scrollTop ?? 0;
    if (top > 0 && !cb.current.skip()) {
      el.scrollTop = top;
      cb.current.onRestored();
    }
    last.current = el.scrollTop;
  }, [ready, ref, tabId]);

  useEffect(
    () => () => {
      clearTimeout(timer.current);
      if (restored.current) useTabs.getState().setScroll(tabId, last.current);
    },
    [tabId],
  );

  return () => {
    const el = ref.current;
    if (!el || !restored.current) return;
    last.current = el.scrollTop;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => useTabs.getState().setScroll(tabId, last.current), SAVE_DELAY_MS);
  };
}
