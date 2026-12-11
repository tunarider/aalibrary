/** 가장 넓은 줄의 가로 픽셀(정수로 올림). measure는 한 줄의 폭을 재는 함수 */
export function widestLinePx(body: string, measure: (line: string) => number): number {
  let max = 0;
  for (const line of body.split("\n")) max = Math.max(max, measure(line.replace(/\r$/, "")));
  return Math.ceil(max);
}
