import type { ReactNode } from "react";

/** 트리와 탭이 함께 쓰는 그림의 선. 14칸 그림틀에 그린다 */
const GLYPH: Record<"repo" | "folder" | "bundle", string> = {
  repo: "M2 3.5C2 2.4 4.2 1.5 7 1.5S12 2.4 12 3.5V10.5C12 11.6 9.8 12.5 7 12.5S2 11.6 2 10.5ZM2 3.5C2 4.6 4.2 5.5 7 5.5S12 4.6 12 3.5M2 7C2 8.1 4.2 9 7 9S12 8.1 12 7",
  folder: "M1.5 4V11.5H12.5V4.5H7L5.5 3H1.5Z",
  bundle: "M3 1.5H11V12.5H3ZM5 4.5H9M5 7H9",
};

export function Glyph({ kind, className }: { kind: "repo" | "folder" | "bundle"; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 14 14" aria-hidden="true">
      <path d={GLYPH[kind]} />
    </svg>
  );
}

/** 이력의 시계(도구 띠와 저장 지점 탭) */
export const HistoryClock = (): ReactNode => (
  <>
    <circle cx="8" cy="8" r="5.5" />
    <path d="M8 5v3l2 1.5" />
  </>
);

/** 시계와 되감기 화살표(이전 모습) */
const Rewind = (): ReactNode => (
  <>
    <circle cx="9" cy="8" r="4.5" />
    <path d="M9 5.5V8l1.7 1.2M1.5 5.5h3v-3" />
    <path d="M2 8a7 7 0 0 1 0-2.5" />
  </>
);

/** 받은 편지함 */
const Inbox = (): ReactNode => (
  <>
    <path d="M2 9.5l1.7-6h8.6l1.7 6v3.5H2zM2 9.5h3.5l.7 1.5h3.6l.7-1.5H14" />
  </>
);

export type TabKind = "bundle" | "point" | "versions" | "review";

/** 탭 이름 앞의 종류 그림. 읽어 줄 이름은 부른 쪽이 준다 */
export function TabKindIcon({ kind, label, className }: { kind: TabKind; label: string; className?: string }) {
  if (kind === "bundle") {
    return (
      <svg className={className} viewBox="0 0 14 14" role="img" aria-label={label}>
        <path d={GLYPH.bundle} />
      </svg>
    );
  }
  return (
    <svg className={className} viewBox="0 0 16 16" role="img" aria-label={label}>
      {kind === "point" ? <HistoryClock /> : kind === "versions" ? <Rewind /> : <Inbox />}
    </svg>
  );
}
