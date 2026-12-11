import { useEffect, useRef, type RefObject } from "react";

// tabindex="0"은 목록처럼 단추가 아니어도 Tab으로 닿는 곳(놓을 곳 트리)
const FOCUSABLE =
  'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), summary, [tabindex="0"]';

/** 숨은 것(hidden인 조상 아래, 예: 사본 동의 단계의 숨은 폼)은 Tab으로 닿지 않으므로 처음과 끝으로 치지 않는다 */
const visible = (el: HTMLElement): boolean => el.closest("[hidden]") === null;

/**
 * 모달 대화상자의 초점 처리. 열릴 때 initial로, 닫힐 때 연 곳으로(사라졌으면 트리로) 초점을 옮기고,
 * Esc로 닫고(canClose가 참일 때), Tab이 대화상자 밖으로 나가지 않게 가둔다.
 * 초점이 body에 있어도 키가 닿도록 document에서 듣는다
 */
export function useModal(
  dialog: RefObject<HTMLElement | null>,
  initial: RefObject<HTMLElement | null>,
  canClose: boolean,
  onClose: () => void,
  /** 거짓이면 키를 처리하지 않는다: 이 위에 다른 모달이 떠 있을 때 */
  active = true,
): void {
  const live = useRef({ canClose, onClose, active });
  live.current = { canClose, onClose, active };

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    initial.current?.focus();
    return () => {
      if (opener?.isConnected) opener.focus();
      else document.querySelector<HTMLElement>('[role="tree"]')?.focus();
    };
  }, [initial]);

  useEffect(() => {
    const onKeyDown = (e: globalThis.KeyboardEvent): void => {
      if (!live.current.active) return;
      // 한글과 일본어 입력기의 조합 중에 누른 Esc와 Tab은 동작으로 처리하지 않는다
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Escape") {
        if (live.current.canClose) live.current.onClose();
        return;
      }
      if (e.key !== "Tab") return;
      const items = Array.from(dialog.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []).filter(visible);
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const at = document.activeElement;
      const inside = at instanceof Node && dialog.current?.contains(at);
      if (!inside) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && at === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && at === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [dialog]);
}
