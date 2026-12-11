import { fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { describe, expect, it } from "vitest";
import { useModal } from "./useModal";

/** 여러 줄 입력이 맨 앞에 있고, 숨은 폼 안에 단추가 있는 대화상자 */
function Dialog() {
  const dialog = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLTextAreaElement>(null);
  useModal(dialog, first, true, () => undefined);
  return (
    <div ref={dialog} role="dialog">
      <textarea ref={first} aria-label="메시지" />
      <button type="button">가운데</button>
      <form hidden>
        <button type="button">숨은 단추</button>
      </form>
      <button type="button">마지막</button>
    </div>
  );
}

describe("useModal의 Tab 가두기", () => {
  it("여러 줄 입력도 처음으로 치고, 숨은 단추는 건너뛴다", () => {
    render(<Dialog />);
    const textarea = screen.getByLabelText("메시지");
    const last = screen.getByRole("button", { name: "마지막" });
    expect(textarea).toHaveFocus();
    // 처음에서 Shift+Tab이면 마지막으로
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(last).toHaveFocus();
    // 마지막에서 Tab이면 처음(여러 줄 입력)으로
    fireEvent.keyDown(document, { key: "Tab" });
    expect(textarea).toHaveFocus();
  });

  it("숨은 폼 안의 단추가 끝에 있어도 보이는 마지막 단추에서 감싼다", () => {
    function Asking() {
      const dialog = useRef<HTMLDivElement>(null);
      const first = useRef<HTMLButtonElement>(null);
      useModal(dialog, first, true, () => undefined);
      return (
        <div ref={dialog} role="dialog">
          <button ref={first} type="button">동의</button>
          <button type="button">취소</button>
          <form hidden>
            <button type="submit">보내기</button>
          </form>
        </div>
      );
    }
    render(<Asking />);
    screen.getByRole("button", { name: "취소" }).focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(screen.getByRole("button", { name: "동의" })).toHaveFocus();
  });
});
