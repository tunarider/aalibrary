import type { RepoInfo } from "../api";
import { t } from "../i18n";

const when = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short" });

/** 저장소의 마지막 새로고침 시각 문구. 한 번도 안 했으면 그 안내 */
export function refreshedText(repo: Pick<RepoInfo, "refreshedAt">): string {
  return repo.refreshedAt === null
    ? t("list.neverRefreshed")
    : t("list.refreshedAt", { time: when.format(new Date(repo.refreshedAt * 1000)) });
}
