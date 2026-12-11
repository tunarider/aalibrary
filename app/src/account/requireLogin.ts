import { t } from "../i18n";
import { currentDrawer } from "../state/drawer";
import { account, useSession } from "../state/session";
import { useUi, type Dialog } from "../state/ui";

/** 로그인 흐름(로그인 창, 이어지는 옮기기 창)의 결과. 흐름을 시작할 때 false로 두고, 동작을 이어 가도 될 때 창이 true로 적는다 */
let flowDone = false;

/** 로그인 창과 옮기기 창이 흐름의 결과를 적는다: 로그인을 마쳤고 필요한 옮기기도 끝났으면 true, 그만뒀으면 false */
export function finishLoginFlow(ok: boolean): void {
  flowDone = ok;
}

/**
 * 로그인해 있으면 run을 바로 부른다. 아니면 로그인 창을 띄우고, 로그인과 옮기기가 끝나면 run을 이어 부른다.
 * key는 그 동작의 저장소다: 로그인 안 함 서랍의 저장소이면 계정의 서랍으로 옮겨야 하므로, 옮기기를 취소하면 run을 부르지 않는다.
 * back을 주면 그 창을 닫지 않고 로그인 창을 그 위에 띄우고, 흐름이 끝나면 그 창으로 돌아간다.
 * 계정 서랍(만료됨)에서 시작해 다른 계정으로 로그인했으면 서랍이 바뀌어, 보여 준 저장소와 미리보기는 옛 계정의 것이다:
 * 키와 브랜치가 같아도 run을 부르지 않고 창을 닫고 알린다. 로그인 안 함에서 시작한 흐름(옮기기)은 서랍이 바뀌어도 잇는다.
 * run을 불렀으면 true(run의 실패는 그대로 던진다), 취소하거나 실패해서 닫았으면 false
 */
export async function requireLogin(key: string | null, run: () => unknown, back?: Dialog): Promise<boolean> {
  if (!account()) {
    const drawer = currentDrawer();
    const fromAnon = useSession.getState().session?.profile === "anon";
    const ok = await new Promise<boolean>((resolve) => {
      flowDone = false;
      const off = useUi.subscribe((s) => {
        if (s.dialog?.kind === "login" || s.dialog?.kind === "moveRepos") return;
        off();
        resolve(flowDone && account() !== null);
      });
      useUi.getState().openDialog({ kind: "login", ...(back ? { back } : {}), ...(key ? { forKey: key } : {}) });
    });
    if (!ok) return false;
    if (!fromAnon && drawer !== currentDrawer()) {
      useUi.getState().closeDialog();
      useUi.getState().setFlash(t("login.otherAccountStop"));
      return false;
    }
  }
  await run();
  return true;
}
