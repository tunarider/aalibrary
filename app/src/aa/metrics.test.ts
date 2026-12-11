import { describe, expect, it } from "vitest";
import { displayColumns, lineCount } from "./metrics";

describe("lineCount", () => {
  it("빈 본문은 1줄, 끝의 빈 줄도 센다", () => {
    expect(lineCount("")).toBe(1);
    expect(lineCount("a\nb")).toBe(2);
    expect(lineCount("a\n")).toBe(2);
  });
});

describe("displayColumns", () => {
  it("반각은 1칸", () => {
    expect(displayColumns("abc")).toBe(3);
    expect(displayColumns("ｱｲｳ")).toBe(3);
  });
  it("전각은 2칸", () => {
    expect(displayColumns("　　＿＿＿")).toBe(10);
  });
  it("가장 긴 줄을 센다", () => {
    expect(displayColumns("가나ab\nx")).toBe(6);
    expect(displayColumns("")).toBe(0);
  });
  it("줄 끝의 CR은 세지 않는다", () => {
    expect(displayColumns("abc\r\nde\r\n")).toBe(3);
  });
  it("코드 포인트 단위로 센다", () => {
    expect(displayColumns("😀")).toBe(1);
  });
});
