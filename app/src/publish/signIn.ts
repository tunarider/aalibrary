import { account } from "../state/session";
import { useUi, type Dialog } from "../state/ui";

/**
 * 이미 로그인해 있어도 로그인 창을 띄운다(로그인이 만료되었을 때). back의 창은 닫지 않고 그 위에 띄우며, 로그인 창과
 * 이어지는 옮기기 창이 모두 닫히면 돌아온다.
 * 새 계정으로 로그인을 마쳤으면 true, 취소하거나 실패해서 닫았으면 false
 */
export function signInAgain(back: Dialog): Promise<boolean> {
  const before = account();
  return new Promise((resolve) => {
    const off = useUi.subscribe((s) => {
      // 로그인 뒤 이어지는 옮기기 창이 닫힐 때까지 기다린다: 그 창 아래에서 다음 동작이 돌지 않게
      if (s.dialog?.kind === "login" || s.dialog?.kind === "moveRepos") return;
      off();
      resolve(account() !== before);
    });
    useUi.getState().openDialog({ kind: "login", back });
  });
}
