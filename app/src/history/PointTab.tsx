import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { AaPlate } from "../aa/AaPlate";
import { fontSetById } from "../aa/fontSets";
import { api, isAppError } from "../api";
import type { ChangeView, ItemAt, Located, PointDetail, RestoreOp } from "../api";
import { errorMessage } from "../api/errors";
import { t } from "../i18n";
import { josa } from "../i18n/josa";
import { revertTo } from "../branch/confirmDialogs";
import { changeText, MAX_ROWS, PendingRows, type RowOptions } from "../side/PendingPanel";
import { isEditable, summaryText, useEdits } from "../state/edits";
import { useLibrary } from "../state/library";
import { tabIdOf, useTabs } from "../state/tabs";
import { useUi } from "../state/ui";
import { rovingIndex } from "../util/roving";
import styles from "./PointTab.module.css";
import { showRevived } from "./showRevived";
import { pointMessage, pointTitle, pointWhenFull } from "./pointText";

type ItemChange = Extract<ChangeView, { kind: "item_added" | "item_removed" | "item_modified" | "item_moved" }>;

/** AA(구획이 아닌 항목)의 줄인가 */
const isAa = (c: ChangeView): c is ItemChange =>
  (c.kind === "item_added" || c.kind === "item_removed" || c.kind === "item_modified" || c.kind === "item_moved") && !c.section;

/** 처음 고를 줄: 그려지는 줄 가운데 첫 AA 줄, 없으면 첫 줄 */
function firstPick(changes: ChangeView[]): number | null {
  const at = changes.slice(0, MAX_ROWS).findIndex(isAa);
  return at >= 0 ? at : changes.length > 0 ? 0 : null;
}

/** 저장 지점 탭: 머리, 왼쪽에 변경 목록, 오른쪽에 고른 줄의 전후 */
export function PointTab({ repoKey, pointId }: { repoKey: string; pointId: string }) {
  const editable = useLibrary((s) => isEditable(s.repos.find((r) => r.key === repoKey)));
  const published = useLibrary((s) => s.repos.find((r) => r.key === repoKey)?.linked === true);
  const fontSet = fontSetById(useUi((s) => s.fontSetId));
  const zoom = useUi((s) => s.zoom);
  const [detail, setDetail] = useState<PointDetail | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [picked, setPicked] = useState<number | null>(null);
  /** 고른 AA 줄의 전후. 다른 줄의 답이면 쓰지 않는다 */
  const [item, setItem] = useState<{ id: string; at?: ItemAt; error?: unknown } | null>(null);
  /** 눌러 보니 지금 이미 있던 것(`revive:<id>`, `revert:<id>`) */
  const [exists, setExists] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const seq = useRef(0);
  const alive = useRef(true);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const load = useCallback(async (): Promise<void> => {
    const mine = ++seq.current;
    setError(null);
    try {
      const d = await api.historyPoint(repoKey, pointId);
      if (!alive.current || mine !== seq.current) return;
      setDetail(d);
      setPicked(firstPick(d.changes));
      useTabs.getState().setTitle(tabIdOf({ kind: "point", repoKey, id: pointId }), pointTitle(d.point));
    } catch (e) {
      if (!alive.current || mine !== seq.current) return;
      setError(e);
    }
  }, [repoKey, pointId]);

  useEffect(() => {
    void load();
  }, [load]);

  // 그 저장소의 내용이 바뀌면(편집, 되돌리기, 실행 취소, 새로고침) "지금 있습니다"는 낡았으므로 비운다.
  // 되살리기가 끝나기 전에 바로 비우도록 effect가 아니라 구독으로 듣는다
  useEffect(
    () =>
      useLibrary.subscribe((s, prev) => {
        if ((s.version[repoKey] ?? 0) !== (prev.version[repoKey] ?? 0)) setExists(new Set());
      }),
    [repoKey],
  );

  const change = detail && picked !== null ? detail.changes[picked] ?? null : null;
  const aaId = change && isAa(change) ? change.id : null;

  // 고른 AA 줄의 전후를 읽는다. 줄을 바꾸면 앞 줄의 늦은 답은 버린다
  useEffect(() => {
    if (!aaId) return;
    let live = true;
    api.historyItem(repoKey, pointId, aaId).then(
      (at) => live && setItem({ id: aaId, at }),
      (e: unknown) => live && setItem({ id: aaId, error: e }),
    );
    return () => {
      live = false;
    };
  }, [repoKey, pointId, aaId]);

  const parent = detail?.parent ?? null;
  const markExists = (key: string): void => {
    if (alive.current) setExists((s) => new Set(s).add(key));
  };

  /** 되돌리기 하나를 보낸다. 바뀐 것이 없거나 이미 있으면 그 자리에 "지금 있습니다". 바뀌었으면 true */
  const send = async (key: string, op: RestoreOp): Promise<boolean> => {
    if (busy) return false;
    setBusy(key);
    try {
      const out = await useEdits.getState().restore(repoKey, op);
      if (out.changed) return true;
      markExists(key);
    } catch (e) {
      // 다른 오류는 useEdits가 상태 막대에 알렸다
      if (isAppError(e) && e.code === "already_exists") markExists(key);
    } finally {
      if (alive.current) setBusy(null);
    }
    return false;
  };

  /** 지워진 폴더를 되살린다. 탭의 단추는 "지금 있습니다"가 된다 */
  const reviveFolder = async (c: { id: string; name: string }): Promise<void> => {
    if (parent === null) return;
    const key = `revive:${c.id}`;
    if (!(await send(key, { kind: "folder", point: parent, id: c.id }))) return;
    markExists(key);
    useUi.getState().setFlash(t("restore.done.folder", { name: c.name, obj: josa(c.name, "을/를") }));
  };

  const revive = async (c: ChangeView): Promise<void> => {
    if (c.kind === "folder_removed") return reviveFolder(c);
    if (parent === null || (c.kind !== "bundle_removed" && !(isAa(c) && c.kind === "item_removed"))) return;
    const bundle = c.kind === "bundle_removed";
    const key = `revive:${c.id}`;
    // 지금 있는 AA는 고치지 않는다(onlyMissing): 되살린 뒤 고친 것을 옛 모습으로 덮지 않게
    const op: RestoreOp = bundle ? { kind: "bundle", point: parent, id: c.id } : { kind: "item", point: parent, id: c.id, onlyMissing: true };
    if (!(await send(key, op))) return;
    markExists(key);
    useUi.getState().setFlash(t("point.revived"));
    await showRevived(repoKey, bundle ? c.id : (c as ItemChange).bundleId, bundle ? null : c.id);
  };

  const revert = async (id: string): Promise<void> => {
    if (parent === null) return;
    if (await send(`revert:${id}`, { kind: "item", point: parent, id })) useUi.getState().setFlash(t("point.reverted"));
  };

  /** "되살리기" 단추, 또는 눌러 보니 지금 있던 것의 문구 */
  const restoreButton = (key: string, label: string, run: () => void) =>
    exists.has(key) ? (
      <span className={styles.exists}>{t("point.exists")}</span>
    ) : (
      <button type="button" className={styles.act} disabled={busy !== null} onClick={run}>{label}</button>
    );

  const canRevive = (c: ChangeView): boolean =>
    editable && parent !== null && (c.kind === "bundle_removed" || c.kind === "folder_removed" || (isAa(c) && c.kind === "item_removed"));

  const rowOptions = (c: ChangeView, i: number): RowOptions => ({
    selected: i === picked,
    tabIndex: i === (picked ?? 0) ? 0 : -1,
    trail: canRevive(c) && "id" in c ? restoreButton(`revive:${c.id}`, t("point.revive"), () => void revive(c)) : undefined,
  });

  const onListKey = (e: KeyboardEvent<HTMLDivElement>): void => {
    const rows = Array.from(listRef.current?.querySelectorAll<HTMLElement>("[data-row]") ?? []);
    const at = rows.indexOf(e.target as HTMLElement);
    if (at < 0) return;
    const to = rovingIndex(e.key, at, rows.length);
    if (to === null) return;
    e.preventDefault();
    setPicked(to);
    rows[to].focus();
  };

  const copyBody = async (body: string): Promise<void> => {
    try {
      await api.copyText(body);
      useUi.getState().setFlash(t("bench.copied"));
    } catch (e) {
      useUi.getState().setFlash(errorMessage(e));
    }
  };

  const summary = useMemo(() => (detail ? summaryText(detail.point.summary) : ""), [detail]);

  if (error != null) {
    if (isAppError(error) && error.code === "unknown_point") {
      return <div className={styles.state} role="status"><p>{t("point.gone")}</p></div>;
    }
    return (
      <div className={styles.state} role="alert">
        <p>{errorMessage(error)}</p>
        <button type="button" className={styles.retry} onClick={() => void load()}>{t("common.retry")}</button>
      </div>
    );
  }
  if (!detail) return <div className={styles.state} role="status">{t("bench.loading")}</div>;

  /** 전이나 후 한 판. 묶음이 달라졌으면 판 위에 묶음 이름 */
  const side = (which: "before" | "after", at: Located, moved: boolean, c: ItemChange) => (
    <section className={styles.side} aria-label={t(`point.${which}`)}>
      <div className={styles.sideHead}>
        <span className={styles.which}>{t(`point.${which}`)}</span>
        {moved && <span className={styles.bundle}>{at.bundleTitle}</span>}
        {which === "before" && c.kind === "item_modified" && editable && parent !== null &&
          restoreButton(`revert:${c.id}`, t("point.revert"), () => void revert(c.id))}
      </div>
      {at.entry.kind === "aa" ? (
        <AaPlate
          readOnly
          title={at.entry.title}
          tags={at.entry.tags}
          body={at.entry.body}
          fontSet={fontSet}
          zoom={zoom}
          selected={false}
          onSelect={() => undefined}
          onCopyBody={() => void copyBody((at.entry as { body: string }).body)}
        />
      ) : (
        <p className={styles.text}>{at.entry.title}</p>
      )}
    </section>
  );

  const shown = item && aaId && item.id === aaId ? item : null;
  let right = null;
  if (change && isAa(change)) {
    if (!shown) right = <p className={styles.text} role="status">{t("bench.loading")}</p>;
    else if (shown.error !== undefined) right = <p className={`${styles.text} ${styles.err}`} role="alert">{errorMessage(shown.error)}</p>;
    else if (shown.at) {
      const { before, after } = shown.at;
      const moved = !!before && !!after && before.bundleId !== after.bundleId;
      right = (
        <div className={styles.sides}>
          {before && side("before", before, moved, change)}
          {after && side("after", after, moved, change)}
        </div>
      );
    }
  } else if (change) {
    right = <p className={styles.text}>{changeText(change)}</p>;
  }

  return (
    <div className={styles.tab}>
      <div className={styles.head}>
        <h2 className={styles.msg}>{pointMessage(detail.point) || pointWhenFull(detail.point.time)}</h2>
        <span className={styles.when}>{pointWhenFull(detail.point.time)}</span>
        {summary && <span className={styles.sum}>{summary}</span>}
        <button
          type="button"
          className={styles.revertPoint}
          disabled={!editable}
          title={editable ? undefined : t("revert.readOnly")}
          onClick={() => void revertTo(repoKey, pointId)}
        >
          {t(published ? "revert.point.published" : "revert.point.local")}
        </button>
        {!editable && <span className={styles.hint}>{t("revert.readOnly")}</span>}
      </div>
      <div className={styles.split}>
        {detail.changes.length === 0 ? (
          <div className={styles.list}><div className={styles.empty}>{t("pending.empty")}</div></div>
        ) : (
          <div ref={listRef} className={styles.list} role="list" aria-label={t("point.changes")} onKeyDown={onListKey}>
            <PendingRows changes={detail.changes} always onOpen={(_c, i) => setPicked(i)} options={rowOptions} />
          </div>
        )}
        <section className={styles.detail} aria-label={t("point.detail")}>{right}</section>
      </div>
    </div>
  );
}
