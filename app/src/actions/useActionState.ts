import { useEffect, useState } from "react";
import { useBranches } from "../state/branches";
import { useClipboard } from "../state/clipboard";
import { useEdits } from "../state/edits";
import { useLibrary } from "../state/library";
import { useSent } from "../state/sent";
import { useSession } from "../state/session";
import { useTabs } from "../state/tabs";
import { useUi } from "../state/ui";

/** 동작의 쓸 수 있음과 체크 상태가 달라지는 값들을 듣는다. 메뉴가 열려 있는 동안 다시 그리게 한다 */
export function useActionState(): void {
  useUi((s) => s.selection);
  useUi((s) => s.zoom);
  useUi((s) => s.navOpen);
  useUi((s) => s.sideOpen);
  useLibrary((s) => s.repos);
  useLibrary((s) => s.refreshing);
  useLibrary((s) => s.bundles);
  useTabs((s) => s.activeId);
  useEdits((s) => s.pending);
  // 게시와 브랜치 지우기는 브랜치 목록(올라갔는지)을 본다. 목록은 다른 것보다 늦게 올 수 있다
  useBranches((s) => s.byRepo);
  useClipboard((s) => s.clip);
  // 기다리는 제안이 있는 브랜치에서는 제안 보내기가 꺼진다
  useSent((s) => s.list);
  useSession((s) => s.session?.account ?? null);
  // 글자 칸에 초점이 들고 나면 실행 취소와 다시 실행의 쓸 수 있음이 달라진다
  const [, bump] = useState(0);
  useEffect(() => subscribeFocus(() => bump((n) => n + 1)), []);
}

/** 초점이 문서 안에서 옮겨 다닌 것을 알린다. 해제하는 함수를 돌려준다 */
function subscribeFocus(onChange: () => void): () => void {
  document.addEventListener("focusin", onChange);
  document.addEventListener("focusout", onChange);
  return () => {
    document.removeEventListener("focusin", onChange);
    document.removeEventListener("focusout", onChange);
  };
}

/** 위 값들이 바뀔 때 부른다. 해제하는 함수를 돌려준다 */
export function subscribeActionState(onChange: () => void): () => void {
  const offs = [
    useUi.subscribe((s, p) => {
      if (s.selection !== p.selection || s.zoom !== p.zoom || s.navOpen !== p.navOpen || s.sideOpen !== p.sideOpen || s.dialog !== p.dialog) onChange();
    }),
    useLibrary.subscribe((s, p) => {
      if (s.repos !== p.repos || s.refreshing !== p.refreshing || s.bundles !== p.bundles) onChange();
    }),
    useTabs.subscribe((s, p) => {
      if (s.activeId !== p.activeId) onChange();
    }),
    useEdits.subscribe((s, p) => {
      if (s.pending !== p.pending) onChange();
    }),
    useBranches.subscribe((s, p) => {
      if (s.byRepo !== p.byRepo) onChange();
    }),
    useClipboard.subscribe((s, p) => {
      if (s.clip !== p.clip) onChange();
    }),
    useSent.subscribe((s, p) => {
      if (s.list !== p.list) onChange();
    }),
    useSession.subscribe((s, p) => {
      if (s.session?.account !== p.session?.account) onChange();
    }),
  ];
  offs.push(subscribeFocus(onChange));
  return () => offs.forEach((off) => off());
}
