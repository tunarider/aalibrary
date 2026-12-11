import { describe, expect, it } from "vitest";
import { ko, type MessageKey } from "./ko";
import { t } from "./index";

describe("t", () => {
  it("{n} 자리를 값으로 바꾼다", () => {
    expect(t("status.aaCount", { n: 3 })).toContain("3");
    expect(t("status.aaCount", { n: 3 })).not.toContain("{n}");
  });
  it("없는 키는 키를 그대로 돌려준다", () => {
    expect(t("없는.키" as MessageKey)).toBe("없는.키");
  });
  it("문구 파일에 Git 용어가 없다(\"브랜치\"는 쓴다)", () => {
    for (const text of Object.values(ko)) {
      expect(text).not.toMatch(
        /commit|branch|fork|\bPR\b|merge|push|pull|clone|커밋|포크|머지|푸시|클론/i,
      );
    }
  });
});
