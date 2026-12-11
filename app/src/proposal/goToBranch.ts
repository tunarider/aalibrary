import type { SentProposal } from "../api";
import { switchBranch } from "../branch/switchBranch";
import { t } from "../i18n";
import { useBranches } from "../state/branches";
import { useLibrary } from "../state/library";
import { useUi } from "../state/ui";

/**
 * 제안을 보낸 저장소의 그 브랜치로 간다. 저장소가 이 컴퓨터에 없거나 브랜치가 없어졌으면 가지 않고 그 까닭을 돌려준다.
 * 갔으면(바꾸기가 실패하면 바꾸기가 알린다) null
 */
export async function goToBranch(s: Pick<SentProposal, "key" | "branch">): Promise<string | null> {
  if (!useLibrary.getState().repos.some((r) => r.key === s.key)) return t("sent.repoGone", { repo: s.key });
  try {
    await useBranches.getState().load(s.key);
  } catch {
    // 목록을 읽지 못하면 바꾸기에 맡긴다
  }
  const list = useBranches.getState().byRepo[s.key];
  if (list && !list.some((b) => b.name === s.branch)) return t("sent.branchGone", { name: s.branch });
  // 브랜치를 바꾸면 그 저장소의 고른 것이 비워지므로, 바꾼 뒤에 저장소를 고른다
  void switchBranch(s.key, s.branch).then((ok) => {
    if (ok) useUi.getState().select({ repoKey: s.key, kind: "repo", id: s.key });
  });
  return null;
}
