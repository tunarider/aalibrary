// 서랍이 바뀐 횟수와 바뀔 때 비울 것. 다른 모듈을 가져오지 않는다: 스토어들이 순환 없이 이것을 쓴다.
// 화면 쪽은 session.ts가 다시 내보내는 이름을 쓴다.

import type { Account } from "../api";

/** 서랍이 바뀔 때마다 1 는다 */
let generation = 0;
const resets = new Set<() => void>();

/** 지금 서랍의 번호. 비교에만 쓴다 */
export const currentDrawer = (): number => generation;

/** 부른 때의 서랍이 끝난 때의 서랍과 같을 때만 결과를 돌려준다. 다르면 undefined(실패도 버린다) */
export async function inDrawer<T>(p: Promise<T>): Promise<T | undefined> {
  const mine = generation;
  try {
    const v = await p;
    return mine === generation ? v : undefined;
  } catch (e) {
    if (mine !== generation) return undefined;
    throw e;
  }
}

/** 서랍이 바뀔 때 비울 것을 등록한다(스토어마다 한 번). 해제하는 함수를 돌려준다 */
export function onDrawerChange(reset: () => void): () => void {
  resets.add(reset);
  return () => void resets.delete(reset);
}

/** 서랍이 바뀌었다: 번호를 올리고 등록된 것을 모두 비운다. session.ts만 부른다 */
export function drawerChanged(): void {
  generation++;
  for (const reset of [...resets]) reset();
}

/** 로그인한 계정을 읽는 곳. session.ts가 자기 스토어를 넣는다(스토어들이 session을 가져오지 않고 계정을 보게) */
let accountSource: () => Account | null = () => null;

/** 로그인한 계정. 로그인하지 않았거나 만료됐으면 null */
export const signedInAccount = (): Account | null => accountSource();

/** session.ts만 부른다 */
export function provideAccount(source: () => Account | null): void {
  accountSource = source;
}
