import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

function cssFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? cssFiles(p) : p.endsWith(".css") ? [p] : [];
  });
}

describe("색 값", () => {
  it("tokens.css 밖의 CSS에는 색 리터럴이 없다", () => {
    const files = cssFiles(join(__dirname, ".."));
    expect(files.some((f) => f.endsWith("tokens.css"))).toBe(true);
    for (const f of files.filter((f) => !f.endsWith("tokens.css"))) {
      expect(readFileSync(f, "utf8"), f).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
    }
  });
});

describe("꺼진 단추", () => {
  it("대화상자의 꺼진 단추는 파란 바탕(주 단추)이어도 바탕과 글자색을 바꿔 꺼진 것으로 보인다", () => {
    const css = readFileSync(join(__dirname, "../nav/AddRepoDialog.module.css"), "utf8");
    const rule = /\.btn:disabled\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    // .btn:disabled는 .go, .danger보다 구체적이라 그 바탕을 덮는다
    expect(rule).toMatch(/background:\s*var\(--panel-hi\)/);
    expect(rule).toMatch(/color:\s*var\(--faint\)/);
    expect(rule).toMatch(/border-color:\s*var\(--edge\)/);
  });
});
