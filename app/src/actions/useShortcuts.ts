import { useEffect } from "react";
import { isMac } from "./platform";
import { ACTIONS, actionById, currentContext, runAction, type ActionId } from "./registry";
import { matches } from "./shortcuts";
import { useUi } from "../state/ui";
import { useContextMenu } from "./contextMenuStore";

/** 입력란에 초점이 있어도 처리하는 동작. 나머지는 글자에 대한 보통의 동작에 맡긴다 */
const IN_FIELD: ActionId[] = ["find.open", "tab.close", "repo.refreshAll"];
/** 웹뷰의 기본 새로고침. 앱의 새로고침이 아니라 화면 전체를 다시 불러오므로 막는다 */
const RELOAD = [{ key: "F5", mod: false }, { key: "r", mod: true }];

/** 키보드로는 이 안에 초점이 있을 때만 하는 동작: 탐색 트리와 묶음 화면의 판들. 아무 데도 초점이 없을 때(body)도 한다 */
const SCOPE = '[role="tree"], [data-aa-id]';
const SCOPED: Partial<Record<ActionId, string>> = {
  "item.delete": SCOPE, "item.copy": SCOPE, "item.cut": SCOPE, "item.paste": SCOPE, "entry.moveUp": SCOPE, "entry.moveDown": SCOPE,
};

/** 앱 안의 복사, 잘라내기, 붙여넣기. 입력란에서는 글자 동작이고, 쓸 수 없으면 운영체제에 맡긴다 */
const CLIP_EVENT: Record<string, ActionId> = { copy: "item.copy", cut: "item.cut", paste: "item.paste" };
const CLIP_IDS = Object.values(CLIP_EVENT);
/** 고른 글자가 있으면 복사와 잘라내기는 그 글자에 대한 동작이다(규칙 9) */
const TEXT_IDS: ActionId[] = ["item.copy", "item.cut"];
/** 같은 키 한 번이 keydown과 clipboard 이벤트로 모두 올 때 뒤의 것을 버리는 시간(ms) */
export const DEDUP_MS = 100;

const textSelected = (): boolean => {
  const s = window.getSelection();
  return s !== null && !s.isCollapsed;
};

const inScope = (id: ActionId, target: EventTarget | null): boolean => {
  const scope = SCOPED[id];
  if (!scope) return true;
  const el = target instanceof Element ? target : document.activeElement;
  return el === null || el === document.body || el === document.documentElement || el.closest(scope) !== null;
};

export const inField = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && target.closest("input, textarea, [contenteditable]:not([contenteditable='false'])") !== null;

/** 앱 맨 위에서 한 번 쓴다: 단축키 하나의 keydown과 기본 우클릭 메뉴 막기 */
export function useShortcuts(): void {
  useEffect(() => {
    const mac = isMac();
    /** 마지막으로 처리한 복사, 잘라내기, 붙여넣기. 어느 길(keydown, 이벤트)로 왔는지 */
    let last: { id: ActionId; at: number; via: "key" | "event" } | null = null;
    const pairedRecently = (id: ActionId, via: "key" | "event"): boolean =>
      last !== null && last.id === id && last.via !== via && Date.now() - last.at < DEDUP_MS;
    /** 지금 이 동작을 앱이 처리할 수 있는가: 고른 글자가 없고 쓸 수 있다 */
    const clipReady = (id: ActionId): boolean =>
      !(TEXT_IDS.includes(id) && textSelected()) && actionById(id).enabled(currentContext());

    const onKeyDown = (e: KeyboardEvent): void => {
      const mod = mac ? e.metaKey : e.ctrlKey;
      if (RELOAD.some((r) => e.key.toLowerCase() === r.key.toLowerCase() && r.mod === mod && !e.altKey && !e.shiftKey)) {
        e.preventDefault();
      }
      // 키를 누르고 있어서 되풀이되는 것과 글자 조합(IME) 중의 키는 처리하지 않는다
      if (e.repeat || e.isComposing || e.keyCode === 229) return;
      // 대화상자와 우클릭 메뉴는 자기 키를 스스로 처리한다
      if (useUi.getState().dialog || useContextMenu.getState().open) return;
      const keyed = ACTIONS.filter(
        (a) => (a.shortcut && matches(a.shortcut, e, mac)) || (mac && a.macShortcut && matches(a.macShortcut, e, mac)),
      );
      // 같은 키를 나눠 쓰는 동작(저장 지점과 게시)은 지금 쓸 수 있는 쪽이 받는다
      const action = keyed.length > 1 ? keyed.find((a) => a.enabled(currentContext())) ?? keyed[0] : keyed[0];
      if (!action) return;
      if (inField(e.target) && !IN_FIELD.includes(action.id)) return;
      if (!inScope(action.id, e.target)) return;
      if (CLIP_IDS.includes(action.id)) {
        if (!clipReady(action.id)) return;
        e.preventDefault();
        // 같은 키가 이미 이벤트로 처리됐으면 한 번만 돈다
        if (pairedRecently(action.id, "key")) return;
        last = { id: action.id, at: Date.now(), via: "key" };
      } else {
        e.preventDefault();
      }
      void runAction(action.id, currentContext());
    };

    // macOS의 시스템 메뉴가 Cmd+C, X, V를 먼저 받으면 keydown 없이 이 이벤트만 온다
    const onClipboard = (e: ClipboardEvent): void => {
      const id = CLIP_EVENT[e.type];
      if (!id || useUi.getState().dialog || useContextMenu.getState().open) return;
      const el = e.target instanceof Element ? e.target : document.activeElement;
      if (inField(el) || !inScope(id, el) || !clipReady(id)) return;
      e.preventDefault();
      if (pairedRecently(id, "event")) return;
      last = { id, at: Date.now(), via: "event" };
      void runAction(id, currentContext());
    };

    const onContextMenu = (e: MouseEvent): void => {
      if (!inField(e.target)) e.preventDefault();
    };

    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("contextmenu", onContextMenu);
    const clipTypes = Object.keys(CLIP_EVENT);
    for (const type of clipTypes) document.addEventListener(type, onClipboard as EventListener);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("contextmenu", onContextMenu);
      for (const type of clipTypes) document.removeEventListener(type, onClipboard as EventListener);
    };
  }, []);
}
