// 가짜 백엔드의 계정과 게시. 규칙은 crates/aa-app의 account, publish와 같다.
import { applyEdit, copyContent, type Content } from "./mockEdit";
import type { EditOp, LoginPrompt } from "./types";

export const LOGIN_PROMPT: LoginPrompt = { userCode: "WDJB-MJHT", verificationUri: "https://github.com/login/device", expiresIn: 900 };
export const GITHUB_PREFIX = "https://github.com/";

/** ASCII 대소문자를 무시하고 같은가(GitHub 로그인명의 비교) */
export const sameLogin = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

export { isValidRepoName } from "../publish/repoName";

/** 제목에서 만든 저장소 이름 제안. "My AA 모음" → "My-AA" */
export function suggestName(title: string): string {
  const name = title
    .replace(/\s+/g, "-")
    .replace(/[^A-Za-z0-9._-]/g, "")
    .replace(/-{2,}/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "");
  return name === "" ? "aa-library" : name;
}

/**
 * 원격 편집을 차례로 각 `bases`에 적용한다. 적용되지 않는 것은 그 내용에서만 건너뛴다.
 * 같은 편집이 여러 내용에서 새로 만드는 ID는 같다(저장된 상태와 내 초안에 같은 것이 생긴다).
 */
export function applyRemoteOps(key: string, bases: Content[], ops: EditOp[], nextId: () => string): { content: Content; applied: number }[] {
  const out = bases.map((content) => ({ content, applied: 0 }));
  for (const op of ops) {
    const ids = Array.from({ length: 4 }, nextId);
    for (const o of out) {
      let k = 0;
      const work = copyContent(o.content);
      try {
        applyEdit(key, work, op, () => ids[k++] ?? nextId());
      } catch {
        continue;
      }
      o.content = work;
      o.applied++;
    }
  }
  return out;
}
