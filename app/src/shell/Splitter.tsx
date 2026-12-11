import { useRef } from "react";
import type { KeyboardEvent, PointerEvent } from "react";
import styles from "./Splitter.module.css";

const STEP = 16;

interface Props {
  /** 패널이 경계의 어느 쪽에 있는가. 오른쪽 패널은 끄는 방향이 반대다 */
  panel: "left" | "right";
  width: number;
  label: string;
  onChange(px: number): void;
}

export function Splitter({ panel, width, label, onChange }: Props) {
  const drag = useRef<{ x: number; width: number } | null>(null);
  const dir = panel === "left" ? 1 : -1;

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    drag.current = { x: e.clientX, width };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current) onChange(drag.current.width + dir * (e.clientX - drag.current.x));
  };
  const end = () => {
    drag.current = null;
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const toRight = e.key === "ArrowRight" ? 1 : -1;
    onChange(width + dir * toRight * STEP);
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={width}
      tabIndex={0}
      className={`${styles.splitter} ${panel === "left" ? styles.onRight : styles.onLeft}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onKeyDown={onKeyDown}
    />
  );
}
