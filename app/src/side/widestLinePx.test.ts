import { describe, expect, it } from "vitest";
import { widestLinePx } from "./widestLinePx";

describe("widestLinePx", () => {
  it("가장 긴 줄의 잰 값을 올림한다", () => {
    expect(widestLinePx("ab\nabcde\nabc", (s) => s.length * 7)).toBe(35);
    expect(widestLinePx("abc", (s) => s.length * 6.2)).toBe(19);
  });
  it("빈 본문은 0", () => {
    expect(widestLinePx("", (s) => s.length * 7)).toBe(0);
  });
  it("줄 끝의 CR은 재지 않는다", () => {
    expect(widestLinePx("ab\r\nabc", (s) => s.length)).toBe(3);
  });
});
