import { api } from "../api";
import { applySaved, restoreView } from "./persist";
import { useLibrary } from "./library";
import { useSent } from "./sent";
import { useSession } from "./session";

/**
 * 시작 순서의 앞 절반: 설정을 읽어 적용하고, 지금 서랍(세션)을 읽고, 그 서랍의 저장소 목록을 읽고, 고정했던 탭을 되살린다.
 * 서고를 열지 못했으면 false(오류는 useLibrary.loadError에 있다)
 */
export async function startUp(): Promise<boolean> {
  let raw: unknown = {};
  try {
    raw = await api.getSettings();
  } catch {
    // 설정을 못 읽어도 기본값으로 시작한다. 저장은 바뀐 키만 파일 위에 합쳐 쓰므로(startPersisting)
    // 파일에 있던 값을 기본값으로 덮지 않는다
  }
  applySaved(raw);
  // 세션을 먼저 읽는다: 로그인한 계정과 서랍이 어긋나 있으면 백엔드가 계정의 서랍으로 맞춘다
  await useSession.getState().load();
  await useLibrary.getState().load();
  const { loadError, repos } = useLibrary.getState();
  if (loadError) return false;
  let view: unknown = null;
  try {
    view = await api.getView();
  } catch {
    // 읽지 못하면 탭 없이 시작한다
  }
  restoreView(view, repos.map((r) => r.key));
  await useSent.getState().load();
  return true;
}
