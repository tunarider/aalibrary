import { errorMessage } from "../api/errors";
import type { AppError } from "../api";
import { t } from "../i18n";
import styles from "./StartupError.module.css";

/**
 * 서고를 열지 못했을 때 창 전체에 보이는 화면.
 * error가 null이면 부를 백엔드가 없는 것(배포판을 앱 밖에서 열었다)이라 안내만 하고 다시 시도는 없다
 */
export function StartupError({ error, onRetry }: { error: AppError | null; onRetry?(): void }) {
  return (
    <div className={styles.screen} role="alert">
      <h1>{t("start.failed")}</h1>
      <p>{error ? errorMessage(error) : t("start.noBackend")}</p>
      {error?.code === "internal" && (
        <pre className={styles.detail} aria-label={t("start.detail")} data-testid="startup-detail">{error.detail}</pre>
      )}
      {error && onRetry && <button type="button" className={styles.retry} onClick={onRetry}>{t("common.retry")}</button>}
    </div>
  );
}
