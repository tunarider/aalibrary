const HANGUL_START = 0xac00;
const HANGUL_END = 0xd7a3;

/** 마지막 글자가 한글 음절이면 받침 유무, 아니면 null */
function hasFinal(word: string): boolean | null {
  const code = word.trimEnd().codePointAt(word.trimEnd().length - 1);
  if (code === undefined || code < HANGUL_START || code > HANGUL_END) return null;
  return (code - HANGUL_START) % 28 !== 0;
}

/**
 * 낱말 뒤에 붙는 조사를 마지막 한글 음절의 받침으로 고른다. pair는 "받침 있음/받침 없음" 순서: "을/를", "과/와", "이/가", "은/는".
 * 한글로 끝나지 않는 낱말은 "(을)를"처럼 둘 다 적는다. 조사만 돌려주고 낱말은 붙이지 않는다
 */
export function josa(word: string, pair: "을/를" | "과/와" | "이/가" | "은/는" | "으로/로"): string {
  const [withFinal, without] = pair.split("/");
  const final = hasFinal(word);
  if (pair === "으로/로" && final === null) return "(으)로";
  // "으로/로"는 ㄹ 받침도 "로"를 쓴다
  if (pair === "으로/로" && final) {
    const code = word.trimEnd().codePointAt(word.trimEnd().length - 1)!;
    if ((code - HANGUL_START) % 28 === 8) return without;
  }
  if (final === null) return `(${withFinal})${without}`;
  return final ? withFinal : without;
}
