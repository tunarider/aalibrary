import { describe, expect, it } from "vitest";
import { josa } from "./josa";

describe("josa", () => {
  it("받침이 있으면 앞의 조사", () => {
    expect(josa("묶음", "을/를")).toBe("을");
    expect(josa("서울", "으로/로")).toBe("로");
    expect(josa("집", "으로/로")).toBe("으로");
    expect(josa("AA", "으로/로")).toBe("(으)로");
    expect(josa("책", "과/와")).toBe("과");
    expect(josa("내 AA집", "이/가")).toBe("이");
    expect(josa("문", "은/는")).toBe("은");
  });
  it("받침이 없으면 뒤의 조사", () => {
    expect(josa("메모", "과/와")).toBe("와");
    expect(josa("내 AA", "을/를")).toBe("(을)를");
    expect(josa("저장소", "이/가")).toBe("가");
    expect(josa("나", "은/는")).toBe("는");
  });
  it("ㄹ 받침도 받침이다", () => {
    expect(josa("달", "을/를")).toBe("을");
    expect(josa("달", "과/와")).toBe("과");
  });
  it("한글로 끝나지 않으면 둘 다 적는다", () => {
    expect(josa("AA", "을/를")).toBe("(을)를");
    expect(josa("v2", "과/와")).toBe("(과)와");
    expect(josa("", "이/가")).toBe("(이)가");
  });
});
