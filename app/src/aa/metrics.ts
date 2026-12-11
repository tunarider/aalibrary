// 판의 세로 구성. 높이 계산(plateHeightPx)과 CSS가 같은 값을 쓰도록 여기 한 곳에서 정한다.
export const PLATE_LABEL_PX = 19; // 이름표 줄 높이
export const PLATE_PAD_TOP_PX = 14;
export const PLATE_PAD_BOTTOM_PX = 16;
export const PLATE_PAD_LEFT_PX = 16;
export const PLATE_PAD_RIGHT_PX = 22;
export const PLATE_GAP_PX = 26; // 판과 다음 판 사이
export const SECTION_ROW_PX = 34; // 구획 제목 줄(묶음 화면의 가상 스크롤이 쓴다)

/** 줄 수. 끝의 빈 줄도 세고, 빈 본문은 1. */
export function lineCount(body: string): number {
  return body.split("\n").length;
}

// 칸 수 2인 전각 범위(코드 포인트, 양끝 포함)
const WIDE: ReadonlyArray<readonly [number, number]> = [
  [0x1100, 0x115f],
  [0x2e80, 0xa4cf],
  [0xac00, 0xd7a3],
  [0xf900, 0xfaff],
  [0xfe30, 0xfe4f],
  [0xff00, 0xff60],
  [0xffe0, 0xffe6],
];

function columnsOf(cp: number): number {
  return WIDE.some(([lo, hi]) => cp >= lo && cp <= hi) ? 2 : 1;
}

/** 가장 긴 줄의 칸 수. 코드 포인트 단위로 센다. */
export function displayColumns(body: string): number {
  let max = 0;
  for (const line of body.split("\n")) {
    let n = 0;
    for (const ch of line.replace(/\r$/, "")) n += columnsOf(ch.codePointAt(0)!);
    if (n > max) max = n;
  }
  return max;
}
