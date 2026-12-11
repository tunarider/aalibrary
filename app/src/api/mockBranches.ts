// 가짜 백엔드의 브랜치. 규칙은 crates/aa-app의 refs.rs(clean_branch_name), branch.rs와 같다.
import { cmpCodePoint, copyContent, sameContent, type Content } from "./mockEdit";
import type { HistoryState } from "./mockHistory";
import type { AppError, BranchInfo } from "./types";

/** 브랜치 이름의 최대 글자 수 */
export const MAX_BRANCH_CHARS = 100;
/** 옮겨 오며 이름이 겹친 브랜치에 붙이는 꼬리 */
export const ADOPTED_SUFFIX = "-로그인전";

/** 브랜치 하나. 지금 보는 브랜치도 같은 모양이다 */
export interface MockBranch {
  name: string;
  /** 저장된 모습(내 브랜치는 마지막으로 게시하거나 저장한 것, 남의 브랜치는 원격의 것) */
  saved: Content;
  /** 게시하지 않은 변경. 없으면 null */
  draft: Content | null;
  /** 이 서랍이 고칠 수 있는 브랜치(`refs/heads/<b>`)다. 기본 브랜치는 저장소가 정한다 */
  mine: boolean;
  /** 원격(게시하면 올라가는 곳)에 있다 */
  published: boolean;
  undo: Content[];
  redo: Content[];
  history: HistoryState;
  /** 갈라지거나 마지막으로 가져온 때의 기본 브랜치 모습(합칠 때의 공통 조상) */
  forkBase: Content;
  /** 그때 기본 브랜치의 게시 번호. 뒤처진 수를 센다 */
  forkSeq: number;
  /** 기본 브랜치의 변경을 가져와 아직 게시하지 않았다 */
  brought: boolean;
}

/** 브랜치의 지금 모습: 게시하지 않은 변경이 있으면 그것, 없으면 저장된 모습 */
export const tipOf = (b: MockBranch): Content => b.draft ?? b.saved;

/** 지금 모습을 `c`로 바꾼다. 저장된 모습과 같아지면 게시하지 않은 변경이 없어진다 */
export function setTip(b: MockBranch, c: Content): void {
  b.draft = sameContent(b.saved, c) ? null : c;
}

/** `from`의 지금 모습에서 갈라진 새 브랜치. 이력은 함께 가져간다 */
export function forkBranch(from: MockBranch, name: string, forkBase: Content, forkSeq: number): MockBranch {
  return {
    name,
    saved: copyContent(from.saved),
    draft: from.draft && copyContent(from.draft),
    mine: true,
    published: false,
    undo: [],
    redo: [],
    history: { points: from.history.points.map((p) => ({ ...p })), unreadable: new Set(from.history.unreadable) },
    forkBase: copyContent(forkBase),
    forkSeq,
    brought: from.brought,
  };
}

const invalid = (): AppError => ({ code: "invalid_branch_name" });

/** 앞뒤 공백을 떼고 NFC로 맞춘 이름. git이 받지 않는 이름, `-`로 시작하는 이름, 100자보다 긴 이름은 `invalid_branch_name` */
export function cleanBranchName(input: string): string {
  const name = input.trim().normalize("NFC");
  if (name === "" || Array.from(name).length > MAX_BRANCH_CHARS || name.startsWith("-") || !validRefName(name)) throw invalid();
  return name;
}

/** git check-ref-format의 규칙(`refs/heads/<name>`으로 쓸 수 있는가) */
function validRefName(name: string): boolean {
  if (name === "@" || name.startsWith("/") || name.endsWith("/") || name.endsWith(".")) return false;
  if (name.includes("//") || name.includes("..") || name.includes("@{")) return false;
  if (/[\u0000- \u007f~^:?*[\\]/.test(name)) return false;
  return name.split("/").every((part) => !part.startsWith(".") && !part.endsWith(".lock"));
}

/** 견주기용 이름: NFC로 맞추고 소문자로 */
export const foldName = (name: string): string => name.normalize("NFC").toLowerCase();

/** 대소문자를 무시하고 같거나 한쪽이 다른 쪽의 `/` 앞머리인가 */
export function clashes(existing: string, name: string): boolean {
  const old = foldName(existing);
  const neu = foldName(name);
  return old === neu || old.startsWith(`${neu}/`) || neu.startsWith(`${old}/`);
}

/** 이미 있는 이름과 겹치면 `branch_exists` */
export function checkNewName(taken: string[], name: string): void {
  if (taken.some((t) => clashes(t, name))) throw { code: "branch_exists" } satisfies AppError;
}

/** 겹치지 않는 이름: 그대로, `-로그인전`, `-로그인전2`, … */
export function freeName(taken: string[], name: string): string {
  for (let n = 0; ; n++) {
    const candidate = n === 0 ? name : n === 1 ? `${name}${ADOPTED_SUFFIX}` : `${name}${ADOPTED_SUFFIX}${n}`;
    if (!taken.some((t) => clashes(t, candidate))) return candidate;
  }
}

/** 기본 브랜치가 맨 앞, 그 뒤로 고칠 수 있는 것, 읽기만 되는 것 순. 각각 이름순 */
export function sortBranches(list: BranchInfo[]): BranchInfo[] {
  const rank = (b: BranchInfo) => (b.isDefault ? 0 : b.editable ? 1 : 2);
  return [...list].sort((a, b) => rank(a) - rank(b) || cmpCodePoint(a.name, b.name));
}
