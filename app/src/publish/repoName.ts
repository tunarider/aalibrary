/** 저장소 이름 규칙: 영문자, 숫자, `-`, `_`, `.`로 1~100자. `.`, `..`, `.git`으로 끝나는 것은 안 된다 */
export function isValidRepoName(name: string): boolean {
  return /^[A-Za-z0-9._-]{1,100}$/.test(name) && name !== "." && name !== ".." && !name.toLowerCase().endsWith(".git");
}
