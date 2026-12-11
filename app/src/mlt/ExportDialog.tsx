import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api";
import type { ExportCheck, ExportSource, Progress } from "../api";
import { errorMessage } from "../api/errors";
import { t } from "../i18n";
import styles from "../nav/AddRepoDialog.module.css";
import { useModal } from "../shell/useModal";
import { useUi, type MltExportEncoding } from "../state/ui";
import mlt from "./mlt.module.css";

const ENCODINGS: MltExportEncoding[] = ["utf8", "shift_jis"];
/** 쓸 수 없는 글자가 있는 묶음을 이만큼까지 이름으로 보인다 */
const LIST_LIMIT = 20;

/** 저장 창에 제안할 파일 이름. 경로를 가르는 글자만 바꾼다(나머지는 백엔드가 다룬다) */
const fileNameOf = (name: string): string => `${name.replace(/[\\/:*?"<>|]/g, "_")}.mlt`;

/** 인코딩을 고르고 내보낼 묶음과 쓸 수 없는 글자를 확인한 뒤 내보내는 모달 대화상자 */
export function ExportDialog(props: { repoKey: string; source: ExportSource; name: string; onClose(): void }) {
  const { repoKey, source, name, onClose } = props;
  const encoding = useUi((s) => s.mltExportEncoding);
  const [check, setCheck] = useState<ExportCheck | null>(null);
  const [working, setWorking] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refocus, setRefocus] = useState(0);
  const titleId = useId();
  const encodingId = useId();
  const errorId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  useModal(dialogRef, cancelRef, !working, onClose);

  // 실패한 뒤에는 초점을 내보내기 단추로 돌려준다(일하는 동안 꺼졌던 단추라 초점을 잃는다)
  useEffect(() => {
    if (refocus > 0) submitRef.current?.focus();
  }, [refocus]);

  // 열 때와 인코딩을 바꿀 때 센다. 나중에 시작한 것만 반영한다
  useEffect(() => {
    let live = true;
    setCheck(null);
    setError(null);
    api.checkExport(repoKey, source, encoding).then(
      (c) => live && setCheck(c),
      (e) => live && setError(errorMessage(e)),
    );
    return () => { live = false; };
  }, [repoKey, source, encoding]);

  const empty = check !== null && check.bundles === 0;
  const submit = async (): Promise<void> => {
    if (working || check === null || empty) return;
    setWorking(true);
    setError(null);
    try {
      const dest = source.kind === "bundle" ? await api.pickSaveFile(fileNameOf(name)) : await api.pickFolder();
      // 고르기를 취소하면 그대로 둔다
      if (dest === null) {
        setWorking(false);
        return;
      }
      setProgress({ done: 0, total: check.bundles });
      const out = await api.exportMlt(repoKey, source, dest, encoding, setProgress);
      useUi.getState().setFlash(t("mlt.export.done", { n: out.files }));
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setWorking(false);
      setRefocus((n) => n + 1);
    }
  };

  const bad = check?.unmappable ?? [];
  const badTotal = bad.reduce((n, b) => n + b.count, 0);

  return createPortal(
    <div className={styles.veil}>
      <div ref={dialogRef} className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId} className={styles.head}>{t("mlt.export.title")}</h2>
        <div className={styles.body}>
          <div className={mlt.row}>
            <label htmlFor={encodingId} className={styles.label}>{t("mlt.export.encoding")}</label>
            <select
              id={encodingId}
              className={mlt.select}
              value={encoding}
              disabled={working}
              onChange={(e) => useUi.getState().setMltExportEncoding(e.target.value as MltExportEncoding)}
            >
              {ENCODINGS.map((e) => <option key={e} value={e}>{t(`mlt.enc.${e}`)}</option>)}
            </select>
          </div>
          <div aria-live="polite" className={mlt.section}>
            <p className={mlt.summary}>
              {working && progress
                ? t("mlt.export.pending", { done: progress.done, total: progress.total })
                : empty ? t("mlt.export.empty")
                : check ? t("mlt.export.summary", { bundles: check.bundles, aas: check.aas }) : error === null ? t("mlt.export.checking") : ""}
            </p>
            {bad.length > 0 && <p className={mlt.warn}>{t("mlt.export.unmappable", { n: badTotal })}</p>}
          </div>
          {bad.length > 0 && (
            <div className={mlt.section}>
              <ul className={mlt.list}>
                {bad.slice(0, LIST_LIMIT).map((b) => (
                  <li key={b.bundleId}>{t("mlt.export.unmappableItem", { title: b.title, n: b.count })}</li>
                ))}
              </ul>
              {bad.length > LIST_LIMIT && <p>{t("mlt.export.more", { n: bad.length - LIST_LIMIT })}</p>}
            </div>
          )}
          <p id={errorId} className={styles.error} role="alert">{error}</p>
        </div>
        <div className={styles.foot}>
          <button ref={cancelRef} type="button" className={styles.btn} disabled={working} onClick={onClose}>{t("mlt.export.cancel")}</button>
          <button
            type="button"
            className={`${styles.btn} ${styles.go}`}
            ref={submitRef}
            disabled={working || check === null || empty}
            aria-describedby={errorId}
            onClick={() => void submit()}
          >
            {t("mlt.export.submit")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
