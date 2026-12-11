import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { fontSetById } from "../aa/fontSets";
import { api } from "../api";
import type { ImportOutcome, MltEncoding, Progress, ScannedFile, SkipReason, Skipped } from "../api";
import { errorMessage } from "../api/errors";
import { t } from "../i18n";
import styles from "../nav/AddRepoDialog.module.css";
import { useTreeData } from "../nav/useTreeData";
import { useTabs } from "../state/tabs";
import { useModal } from "../shell/useModal";
import { useEdits } from "../state/edits";
import { useLibrary } from "../state/library";
import { useUi } from "../state/ui";
import mlt from "./mlt.module.css";

const ENCODINGS: MltEncoding[] = ["utf8", "shift_jis", "cp949"];
const REASONS: SkipReason[] = ["read", "too_large", "empty"];
/** 확인할 파일 줄과 건너뛴 이름은 이만큼까지만 그린다. 나머지는 "…외 N개"로 센다 */
const LIST_LIMIT = 50;
/** 한꺼번에 다시 읽을 때 동시에 보내는 수 */
const RESCAN_CONCURRENCY = 6;

/** 경로의 마지막 이름 */
const baseName = (path: string): string => path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);

/** 건너뛴 파일을 이유별로 묶어 보이는 접을 수 있는 목록 */
function SkippedList({ skipped }: { skipped: Skipped[] }) {
  // 한 번에 이유별로 묶는다
  const groups = new Map<SkipReason, Skipped[]>();
  for (const sk of skipped) {
    const list = groups.get(sk.reason);
    if (list) list.push(sk);
    else groups.set(sk.reason, [sk]);
  }
  return (
    <details className={mlt.skipBox} open>
      <summary>{t("mlt.import.skipped", { n: skipped.length })}</summary>
      {REASONS.map((reason) => {
        const those = groups.get(reason);
        if (!those) return null;
        return (
          <div key={reason}>
            <p className={mlt.reason}>{t("mlt.skip.group", { reason: t(`mlt.skip.${reason}`), n: those.length })}</p>
            <ul className={mlt.names}>
              {those.slice(0, LIST_LIMIT).map((sk) => <li key={sk.path} title={sk.path}>{baseName(sk.path)}</li>)}
              {those.length > LIST_LIMIT && <li>{t("mlt.import.more", { n: those.length - LIST_LIMIT })}</li>}
            </ul>
          </div>
        );
      })}
    </details>
  );
}

function EncodingOptions() {
  return <>{ENCODINGS.map((e) => <option key={e} value={e}>{t(`mlt.enc.${e}`)}</option>)}</>;
}

/** 받는 자리를 보여 줄 이름: 저장소 제목, 폴더면 폴더 이름. 읽는 동안은 null */
function useDestName(repoKey: string, parent: string | null): string | null {
  const repoTitle = useLibrary((s) => s.repos.find((r) => r.key === repoKey)?.title ?? repoKey);
  const [folderName, setFolderName] = useState<string | null>(null);
  useEffect(() => {
    if (parent === null) return;
    let live = true;
    api.folder(repoKey, parent).then(
      (chain) => live && setFolderName(chain.slice(-1)[0]?.name ?? repoTitle),
      () => live && setFolderName(repoTitle),
    );
    return () => { live = false; };
  }, [repoKey, parent, repoTitle]);
  return parent === null ? repoTitle : folderName;
}

/** 훑은 파일의 받는 자리를 고르고 인코딩을 확인한 뒤 가져오는 모달 대화상자 */
export function ImportDialog(props: { repoKey: string; parent: string | null; paths: string[]; onClose(): void }) {
  const { repoKey, parent, paths, onClose } = props;
  const [phase, setPhase] = useState<"scan" | "ready" | "import" | "done">("scan");
  const [progress, setProgress] = useState<Progress>({ done: 0, total: paths.length });
  const [files, setFiles] = useState<ScannedFile[]>([]);
  const [skipped, setSkipped] = useState<Skipped[]>([]);
  /** 훑을 때 인코딩이 확실하지 않았던 파일. 확인하는 동안 줄이 사라지지 않도록 처음 값을 둔다 */
  const [unsure, setUnsure] = useState<string[]>([]);
  const [rescanning, setRescanning] = useState(0);
  /** 한꺼번에 다시 읽는 중이면 끝난 수와 전체 */
  const [bulk, setBulk] = useState<Progress | null>(null);
  const [refocus, setRefocus] = useState(0);
  const [result, setResult] = useState<ImportOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fontSet = fontSetById(useUi((s) => s.fontSetId));
  const destName = useDestName(repoKey, parent);
  const titleId = useId();
  const errorId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  /** 한꺼번에 다시 읽기의 번호. 새로 시작하면 앞의 것은 아직 시작하지 않은 파일을 더 보내지 않는다 */
  const bulkRun = useRef(0);
  /** 파일마다 마지막으로 보낸 다시 읽기의 번호. 늦게 끝난 앞의 읽기가 나중에 고른 인코딩을 덮지 않게 한다 */
  const seq = useRef(new Map<string, number>());
  /** 파일마다 마지막으로 받아들인 읽기 결과. 다시 읽기가 실패하면 이것으로 되돌린다 */
  const accepted = useRef(new Map<string, ScannedFile>());
  const alive = useRef(true);
  useModal(dialogRef, cancelRef, phase !== "import", onClose);

  // 실패한 뒤에는 초점을 가져오기 단추로 돌려준다(일하는 동안 꺼졌던 단추라 초점을 잃는다)
  useEffect(() => {
    if (refocus > 0) submitRef.current?.focus();
  }, [refocus]);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  useEffect(() => {
    let live = true;
    api.scanMlt(paths, (p) => live && setProgress(p)).then(
      (r) => {
        if (!live) return;
        for (const f of r.files) accepted.current.set(f.path, f);
        setFiles(r.files);
        setSkipped(r.skipped);
        setUnsure(r.files.filter((f) => !f.sure).map((f) => f.path));
        setPhase("ready");
      },
      (e) => {
        if (!live) return;
        setError(errorMessage(e));
        setPhase("ready");
      },
    );
    return () => { live = false; };
  }, [paths]);

  const importable = useMemo(() => files.filter((f) => f.aaCount > 0), [files]);
  const aaTotal = importable.reduce((n, f) => n + f.aaCount, 0);
  const byPath = useMemo(() => new Map(files.map((f) => [f.path, f])), [files]);
  const canSubmit = phase === "ready" && importable.length > 0 && rescanning === 0 && bulk === null;

  /** 한 파일을 다시 읽어 결과를 반영한다. mine이 그 파일의 마지막 번호일 때만 반영한다 */
  const rescanOne = (path: string, encoding: MltEncoding, mine: number): Promise<void> => {
    const latest = (): boolean => alive.current && seq.current.get(path) === mine;
    return api.rescanMlt(path, encoding).then(
      (r) => {
        if (!latest()) return;
        accepted.current.set(path, r);
        // 다시 읽기는 폴더 이름을 모르므로 훑을 때의 것을 그대로 둔다
        setFiles((fs) => fs.map((f) => (f.path === path ? { ...r, folders: f.folders, title: f.title } : f)));
      },
      (e) => {
        if (!latest()) return;
        const before = accepted.current.get(path);
        if (before) setFiles((fs) => fs.map((f) => (f.path === path ? before : f)));
        setError(errorMessage(e));
      },
    );
  };

  const reencode = (path: string, encoding: MltEncoding): void => {
    const mine = (seq.current.get(path) ?? 0) + 1;
    seq.current.set(path, mine);
    setError(null);
    setRescanning((n) => n + 1);
    // 고른 값을 곧바로 보이고, 미리보기는 읽은 뒤에 바꾼다
    setFiles((fs) => fs.map((f) => (f.path === path ? { ...f, encoding } : f)));
    void rescanOne(path, encoding, mine).finally(() => {
      if (alive.current) setRescanning((n) => n - 1);
    });
  };

  /** 확인할 파일 전부를 한 인코딩으로 다시 읽는다. 동시에 RESCAN_CONCURRENCY개씩 보낸다 */
  const reencodeAll = (encoding: MltEncoding): void => {
    const run = ++bulkRun.current;
    const targets = unsure.slice();
    const started = new Map<string, number>();
    for (const path of targets) {
      const mine = (seq.current.get(path) ?? 0) + 1;
      seq.current.set(path, mine);
      started.set(path, mine);
    }
    const chosen = new Set(targets);
    setError(null);
    setFiles((fs) => fs.map((f) => (chosen.has(f.path) ? { ...f, encoding } : f)));
    setBulk({ done: 0, total: targets.length });
    let next = 0;
    let done = 0;
    const worker = async (): Promise<void> => {
      for (;;) {
        // 새로 시작한 한꺼번에 다시 읽기가 이어받았으면 멈춘다
        if (!alive.current || bulkRun.current !== run || next >= targets.length) return;
        const path = targets[next++];
        const mine = started.get(path)!;
        // 그 사이 그 줄만 따로 바꿨으면 그 선택이 이긴다
        if (seq.current.get(path) === mine) await rescanOne(path, encoding, mine);
        done++;
        if (alive.current && bulkRun.current === run) setBulk({ done, total: targets.length });
      }
    };
    void Promise.all(Array.from({ length: Math.min(RESCAN_CONCURRENCY, targets.length) }, worker)).then(() => {
      if (alive.current && bulkRun.current === run) setBulk(null);
    });
  };

  const submit = async (): Promise<void> => {
    if (!canSubmit) return;
    setPhase("import");
    setError(null);
    setProgress({ done: 0, total: importable.length });
    let out: ImportOutcome;
    try {
      out = await useEdits.getState().importMlt(
        repoKey,
        parent,
        importable.map((f) => ({ path: f.path, folders: f.folders, title: f.title, encoding: f.encoding })),
        setProgress,
      );
    } catch (e) {
      setError(errorMessage(e));
      setPhase("ready");
      setRefocus((n) => n + 1);
      return;
    }
    // 처음 만든 묶음을 고르고 받은 폴더를 펼친다. 가져오기는 끝났으니 여기서 난 오류는 삼킨다.
    // 트리에서 누른 것처럼 미리보기 탭으로도 연다: 탭이 없으면 속성 패널이 묶음을 읽지 못한다
    if (out.first !== null) {
      try {
        const view = await api.bundle(repoKey, out.first);
        useTreeData.getState().reveal(repoKey, view.folders);
        useUi.getState().select({ repoKey, kind: "bundle", id: out.first });
        useTabs.getState().openPreview({ kind: "bundle", repoKey, id: out.first });
      } catch {
        // 드러내지 못해도 가져오기는 끝났다
      }
    }
    if (out.skipped.length > 0) {
      useUi.getState().setFlash(t("mlt.import.doneSkipped", { n: out.bundles, skipped: out.skipped.length }));
      setResult(out);
      setPhase("done");
    } else {
      useUi.getState().setFlash(t("mlt.import.done", { n: out.bundles }));
      onClose();
    }
  };

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== "Enter") return;
    // 조합 중(또는 조합을 끝내는) Enter는 동작이 아니다
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) {
      e.preventDefault();
      return;
    }
    // 단추, 고르기, 접기 위의 Enter는 그 자신의 일을 한다
    if (e.target instanceof Element && e.target.closest("button, select, summary, a")) return;
    void submit();
  };

  const unsureFiles = unsure.flatMap((p) => byPath.get(p) ?? []);
  const status = bulk !== null
    ? t("mlt.import.rereading", { done: bulk.done, total: bulk.total })
    : phase === "scan"
    ? t("mlt.import.scanning", { done: progress.done, total: progress.total })
    : phase === "import" ? t("mlt.import.pending", { done: progress.done, total: progress.total }) : "";

  return createPortal(
    <div className={styles.veil}>
      <div
        ref={dialogRef}
        className={`${styles.dialog} ${mlt.wide}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={onKeyDown}
      >
        <h2 id={titleId} className={styles.head}>{t("mlt.import.title")}</h2>
        <div className={styles.body}>
          <p className={mlt.status} aria-live="polite">{status}</p>
          {phase !== "scan" && phase !== "done" && importable.length > 0 && destName !== null && (
            <p className={mlt.summary}>{t("mlt.import.summary", { bundles: importable.length, aas: aaTotal, name: destName })}</p>
          )}
          {phase === "ready" && importable.length === 0 && error === null && <p>{t("mlt.import.nothing")}</p>}
          {phase === "done" && result && <SkippedList skipped={result.skipped} />}
          {(phase === "ready" || phase === "import") && skipped.length > 0 && <SkippedList skipped={skipped} />}
          {(phase === "ready" || phase === "import") && unsureFiles.length > 0 && (
            <div className={mlt.section}>
              <div className={mlt.bulk}>
                <strong>{t("mlt.import.verify")}</strong>
                {unsureFiles.length >= 2 && (
                  <select
                    className={mlt.select}
                    aria-label={t("mlt.import.allAs")}
                    value=""
                    disabled={phase === "import"}
                    onChange={(e) => reencodeAll(e.target.value as MltEncoding)}
                  >
                    <option value="">{t("mlt.import.allAs")}</option>
                    <EncodingOptions />
                  </select>
                )}
              </div>
              <ul className={mlt.files}>
                {unsureFiles.slice(0, LIST_LIMIT).map((f) => {
                  // 폴더를 가져올 때 같은 이름의 파일을 가르는 하위 폴더 경로(맨 위 폴더 아래)
                  const dir = f.folders.slice(1).join("/");
                  const name = dir ? t("mlt.import.fileIn", { name: f.title, dir }) : f.title;
                  return (
                    <li key={f.path} className={mlt.file}>
                      <div className={mlt.fileHead}>
                        <span className={mlt.fileName} title={f.path}>
                          {f.title}
                          {dir && <span className={mlt.fileDir}>{dir}</span>}
                        </span>
                        <span>{t("mlt.import.fileAas", { n: f.aaCount })}</span>
                        <select
                          className={mlt.select}
                          aria-label={t("mlt.import.encodingOf", { name })}
                          value={f.encoding}
                          disabled={phase === "import"}
                          onChange={(e) => reencode(f.path, e.target.value as MltEncoding)}
                        >
                          <EncodingOptions />
                        </select>
                      </div>
                      <pre
                        role="group"
                        className={mlt.preview}
                        aria-label={t("mlt.import.previewOf", { name })}
                        style={{ fontFamily: fontSet.family, fontSize: fontSet.fontSizePx, lineHeight: `${fontSet.lineHeightPx}px` }}
                      >{f.preview}</pre>
                    </li>
                  );
                })}
                {unsureFiles.length > LIST_LIMIT && <li>{t("mlt.import.more", { n: unsureFiles.length - LIST_LIMIT })}</li>}
              </ul>
            </div>
          )}
          <p id={errorId} className={styles.error} role="alert">{error}</p>
        </div>
        <div className={styles.foot}>
          <button ref={cancelRef} type="button" className={styles.btn} disabled={phase === "import"} onClick={onClose}>
            {phase === "done" ? t("mlt.import.close") : t("mlt.import.cancel")}
          </button>
          {phase !== "done" && (
            <button
              type="button"
              className={`${styles.btn} ${styles.go}`}
              ref={submitRef}
              disabled={!canSubmit}
              aria-describedby={errorId}
              onClick={() => void submit()}
            >
              {phase === "import" ? t("mlt.import.working") : t("mlt.import.submit")}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
