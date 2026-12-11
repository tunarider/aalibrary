// 시험용 가짜 세계: 로그인하지 않고도 여러 종류의 저장소가 보이게 로그인 안 함 서랍을 채운다.
import type { Account, MockApi, Summary } from "../api";
import { defaultSeed, type MockSeed } from "../api/mock";
import { DEFAULT_ACCOUNT } from "../api/mockDrawers";
import { useSession } from "../state/session";

/** 로그인 안 함 서랍에 계정 서랍(u1)의 저장소를 넣은 세계: 이 컴퓨터의 저장소와 남의 저장소가 함께 있다 */
export function accountWorld(): MockSeed {
  const s = defaultSeed();
  return { ...s, repos: structuredClone(s.drawers!.u1) };
}

/** accountWorld에 오류가 남은 저장소(`someone/offline-lib`)와 빈 저장소(`someone/empty-lib`)를 더한 세계 */
export function mixedWorld(): MockSeed {
  const s = accountWorld();
  const sample = s.repos.find((r) => r.info.key === "someone/샘플")!;
  s.repos.push({ ...structuredClone(sample), info: { ...sample.info, key: "someone/offline-lib", lastError: { code: "network" } } });
  s.repos.push({ info: { key: "someone/empty-lib", title: "빈 서고", empty: true }, folders: [], bundles: [] });
  return s;
}

/** 계정(기본 `tuna`, 번호 1)으로 로그인한 세계로 만든다: 가짜 backend의 서랍을 바꾸고 화면의 세션에도 넣는다(서랍을 비우지 않는다) */
export async function signedIn(mock: MockApi, who: Account = DEFAULT_ACCOUNT): Promise<void> {
  mock.signIn(who);
  useSession.setState({ session: await mock.account() });
}

/** 바뀐 것이 없는 요약 */
export const noChanges = (): Summary => ({
  manifestModified: false, aaAdded: 0, aaModified: 0, aaRemoved: 0, aaMoved: 0, sectionsChanged: 0,
  bundlesAdded: 0, bundlesModified: 0, bundlesRemoved: 0, foldersAdded: 0, foldersModified: 0, foldersRemoved: 0,
});
