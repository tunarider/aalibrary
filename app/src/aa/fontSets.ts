import type { MessageKey } from "../i18n";

// 글꼴 묶음은 이 목록 한 곳에 정의한다.
export interface FontSet {
  id: string;
  nameKey: MessageKey;
  family: string;
  /** `family`가 가리키는 글꼴 목록(--aa)을 그대로 적은 것. canvas는 var()를 풀지 못해 이것으로 잰다 */
  stack: string;
  fontSizePx: number;
  lineHeightPx: number;
}

export const FONT_SETS: FontSet[] = [
  { id: "chamchi", nameKey: "fontSet.chamchi", family: "var(--aa)", stack: '"AAFont", "MS PGothic", "IPAMonaPGothic", "Mona", sans-serif', fontSizePx: 15, lineHeightPx: 16 },
];

export const ZOOMS = [100, 150, 200] as const;
export type Zoom = (typeof ZOOMS)[number];

/** 모르는 id면 첫 묶음. */
export function fontSetById(id: string): FontSet {
  return FONT_SETS.find((s) => s.id === id) ?? FONT_SETS[0];
}

export function scaled(set: FontSet, zoom: Zoom): { fontSizePx: number; lineHeightPx: number } {
  const k = zoom / 100;
  return { fontSizePx: set.fontSizePx * k, lineHeightPx: set.lineHeightPx * k };
}
