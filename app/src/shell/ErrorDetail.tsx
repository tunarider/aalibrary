import { t } from "../i18n";
import styles from "../nav/AddRepoDialog.module.css";

/** 오류 문구 아래에 접어 두는 "자세히". 글이 없으면 아무것도 그리지 않는다 */
export function ErrorDetail({ detail }: { detail: string | null }) {
  if (!detail) return null;
  return (
    <details className={styles.detail}>
      <summary>{t("error.detail")}</summary>
      <p>{detail}</p>
    </details>
  );
}
