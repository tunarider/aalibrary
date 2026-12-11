import { describe, expect, it } from "vitest";
import { FONT_SETS, ZOOMS, fontSetById, scaled } from "./fontSets";

describe("fontSets", () => {
  it("참치어장 묶음이 첫째다", () => {
    expect(FONT_SETS[0]).toMatchObject({ id: "chamchi", fontSizePx: 15, lineHeightPx: 16 });
    expect(ZOOMS).toEqual([100, 150, 200]);
  });
  it("canvas용 글꼴 목록은 --aa 변수와 같은 순서다", () => {
    expect(FONT_SETS[0].stack).toBe('"AAFont", "MS PGothic", "IPAMonaPGothic", "Mona", sans-serif');
  });
  it("모르는 id면 첫 묶음", () => {
    expect(fontSetById("없음")).toBe(FONT_SETS[0]);
    expect(fontSetById("chamchi")).toBe(FONT_SETS[0]);
  });
  it("배율을 곱한다", () => {
    expect(scaled(FONT_SETS[0], 100)).toEqual({ fontSizePx: 15, lineHeightPx: 16 });
    expect(scaled(FONT_SETS[0], 150)).toEqual({ fontSizePx: 22.5, lineHeightPx: 24 });
    expect(scaled(FONT_SETS[0], 200)).toEqual({ fontSizePx: 30, lineHeightPx: 32 });
  });
});
