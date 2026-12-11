import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import styles from "./RenameInput.module.css";

interface Props {
  initial: string;
  /** 실패하면(던지면) 입력란이 열려 있고 친 값도 그대로다 */
  onCommit(value: string): Promise<void>;
  onCancel(): void;
  ariaLabel: string;
}

/** 줄 안에서 이름을 고치는 입력란. Enter는 반영, Esc와 바깥 누르기는 버린다 */
export function RenameInput({ initial, onCommit, onCancel, ariaLabel }: Props) {
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  const busy = useRef(false);

  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);

  const commit = async (): Promise<void> => {
    if (busy.current) return;
    busy.current = true;
    try {
      await onCommit(value);
    } catch {
      // 열어 둔다. 알림은 부른 쪽이 낸다
    } finally {
      busy.current = false;
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    // 줄과 트리의 키 처리(화살표, Enter로 열기)가 이 입력란의 키를 가로채지 않게 한다
    e.stopPropagation();
    // 한글과 일본어 입력기의 조합 중에 누른 Enter와 Esc는 조합을 끝내는 키다
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
    if (e.key === "Enter") {
      e.preventDefault();
      void commit();
    } else if (e.key === "Escape") {
      e.preventDefault();
      onCancel();
    }
  };

  const keep = (e: MouseEvent): void => e.stopPropagation();

  return (
    <input
      ref={ref}
      className={styles.input}
      value={value}
      aria-label={ariaLabel}
      spellCheck={false}
      autoComplete="off"
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={onKeyDown}
      // 반영하는 동안 초점을 잃어도 버리지 않는다
      // 창이 초점을 잃어서 생긴 blur는 입력을 버릴 까닭이 아니다
      onBlur={() => {
        if (busy.current || !document.hasFocus()) return;
        onCancel();
      }}
      onClick={keep}
      onDoubleClick={keep}
      onContextMenu={keep}
    />
  );
}
