import { t } from "../i18n";
import type { AppError, RepoInfo } from "./types";
import { isAppError } from "./guard";

/** AppError면 그 코드의 문구, 아니면 일반 오류 문구. internal의 상세는 문구에 넣지 않는다. */
export function errorMessage(e: unknown): string {
  if (!isAppError(e)) return t("error.generic");
  return messageOf(e);
}

/** 저장소에 남은 오류의 문구 */
export function repoErrorMessage(repo: Pick<RepoInfo, "lastError">): string {
  return repo.lastError ? errorMessage(repo.lastError) : "";
}

/** 오류 문구 아래에 "자세히"로 접어 둘 글(GitHub가 받지 않은 까닭). 없으면 null */
export function errorDetail(e: unknown): string | null {
  return isAppError(e) && e.code === "push_declined" && e.reason !== "" ? e.reason : null;
}

function messageOf(e: AppError): string {
  switch (e.code) {
    case "damaged":
      return e.line === null
        ? t("error.damaged", { file: e.file })
        : t("error.damaged.atLine", { file: e.file, line: e.line });
    case "io":
      return t("error.io", { path: e.path });
    case "wrong_account":
      return t("error.wrong_account", { owner: e.owner });
    case "push_declined":
      return t("error.push_declined");
    case "rate_limited":
      return t("error.rate_limited", { time: waitText(e.retryAt) });
    case "internal":
      return t("error.generic");
    default:
      return t(`error.${e.code}`);
  }
}

/** 다시 시도할 수 있을 때까지의 시간("5분"). 1분보다 짧아도 1분으로 센다 */
function waitText(retryAt: number): string {
  const minutes = Math.max(1, Math.ceil((retryAt - Date.now() / 1000) / 60));
  return new Intl.NumberFormat("ko", { style: "unit", unit: "minute", unitDisplay: "long" }).format(minutes);
}
