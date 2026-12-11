import { useCallback, useEffect, useRef, useState } from "react";
import { AaPlate } from "../aa/AaPlate";
import { fontSetById } from "../aa/fontSets";
import { api } from "../api";
import type { AaVersion, EntryView, Located, Versions } from "../api";
import { errorMessage } from "../api/errors";
import { t } from "../i18n";
import { aaLabel } from "../nav/treeModel";
import { isEditable, useEdits } from "../state/edits";
import { useHistory } from "../state/history";
import { useLibrary } from "../state/library";
import { tabIdOf, useTabs } from "../state/tabs";
import { useUi } from "../state/ui";
import styles from "./VersionsTab.module.css";
import { showRevived } from "./showRevived";
import { pointMessage, pointWhenFull } from "./pointText";

type AaEntry = Extract<EntryView, { kind: "aa" }>;

const sameAa = (a: AaEntry, b: AaEntry): boolean =>
  a.title === b.title && a.body === b.body && a.tags.length === b.tags.length && a.tags.every((x, i) => x === b.tags[i]);

/** 자리의 모습이 AA면 그 AA */
const aaOf = (l: Located | null | undefined): AaEntry | null => (l?.entry.kind === "aa" ? l.entry : null);

const nameOf = (e: AaEntry): string => aaLabel(e.title, e.body, t("tree.untitled"));

/** 이전 모습 탭: 그 AA가 생기거나 바뀌거나 지워진 저장 지점마다 그때의 판. 최근 것이 위 */
export function VersionsTab({ repoKey, aaId }: { repoKey: string; aaId: string }) {
  const editable = useLibrary((s) => isEditable(s.repos.find((r) => r.key === repoKey)));
  // 내용이 바뀌면(편집, 되돌리기, 저장 지점, 새로고침) 다시 읽는다
  const version = useLibrary((s) => s.version[repoKey] ?? 0);
  const fontSet = fontSetById(useUi((s) => s.fontSetId));
  const zoom = useUi((s) => s.zoom);
  const [loaded, setLoaded] = useState<Versions | null>(null);
  const [error, setError] = useState<unknown>(null);
  /** 그 저장소의 이력을 버릴 때(저장 지점을 만들 때) 오른다 */
  const [historyGen, setHistoryGen] = useState(0);
  const seq = useRef(0);
  const alive = useRef(true);
  /** 되돌리는 동안의 누르기는 버린다(두 번 누르기) */
  const running = useRef(false);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(
    () =>
      useHistory.subscribe((s, prev) => {
        if (prev.pages[repoKey] && !s.pages[repoKey]) setHistoryGen((g) => g + 1);
      }),
    [repoKey],
  );

  /** 다시 읽는다. 가장 나중에 시작한 읽기의 답만 쓴다 */
  const load = useCallback(async (): Promise<void> => {
    const mine = ++seq.current;
    setError(null);
    try {
      const data = await api.aaVersions(repoKey, aaId);
      if (!alive.current || mine !== seq.current) return;
      setLoaded(data);
      const known = aaOf(data.current) ?? data.versions.map((v) => aaOf(v.at)).find((e) => e !== null);
      if (known) useTabs.getState().setTitle(tabIdOf({ kind: "versions", repoKey, id: aaId }), t("versions.tab", { name: nameOf(known) }));
    } catch (e) {
      if (!alive.current || mine !== seq.current) return;
      setError(e);
    }
  }, [repoKey, aaId]);

  useEffect(() => {
    void load();
  }, [load, version, historyGen]);

  const restore = async (v: AaVersion): Promise<void> => {
    if (running.current || !v.at) return;
    running.current = true;
    // 지금 없던 AA면 되살린 것이다
    const revived = (loaded?.current ?? null) === null;
    let out;
    try {
      out = await useEdits.getState().restore(repoKey, { kind: "item", point: v.point.id, id: aaId });
    } catch {
      // useEdits.restore가 오류 문구를 알렸다
      return;
    } finally {
      running.current = false;
    }
    if (!out.changed) {
      // 맨 위가 아닌 판이 지금 모습과 같을 때(본문을 손으로 그때 것으로 되돌려 둔 때)
      useUi.getState().setFlash(t("versions.same"));
      return;
    }
    useUi.getState().setFlash(t(revived ? "point.revived" : "point.reverted"));
    // 되돌린 뒤의 자리를 백엔드에 물어 그 묶음으로 간다. 모르면 가지 않는다
    let now: Located | null = null;
    try {
      now = (await api.aaVersions(repoKey, aaId)).current;
    } catch {
      // 되돌리기는 끝났다
    }
    if (now) await showRevived(repoKey, now.bundleId, aaId);
  };

  const copyBody = async (body: string): Promise<void> => {
    try {
      await api.copyText(body);
      useUi.getState().setFlash(t("bench.copied"));
    } catch (e) {
      useUi.getState().setFlash(errorMessage(e));
    }
  };

  if (error != null) {
    return (
      <div className={styles.state} role="alert">
        <p>{errorMessage(error)}</p>
        <button type="button" className={styles.retry} onClick={() => void load()}>{t("common.retry")}</button>
      </div>
    );
  }
  if (!loaded) return <div className={styles.state} role="status">{t("bench.loading")}</div>;

  const data = loaded;
  const current = data.current;
  const currentAa = aaOf(data.current);
  const top = data.versions[0];
  // 맨 위 판이 지금 있는 AA와 제목, 태그, 본문이 같으면 "지금 모습"
  const topAa = aaOf(top?.at);
  const topIsNow = !!topAa && !!currentAa && sameAa(topAa, currentAa);
  const name = currentAa ? nameOf(currentAa) : null;

  const renderVersion = (v: AaVersion, i: number) => {
    const when = pointWhenFull(v.point.time);
    const msg = pointMessage(v.point);
    const entry = v.at?.entry;
    return (
      <section key={v.point.id} className={styles.version} aria-label={msg ? `${when} · ${msg}` : when}>
        <div className={styles.vHead}>
          <span className={styles.when}>{when}</span>
          {msg && <span className={styles.msg}>{msg}</span>}
          {v.at && <span className={styles.bundle}>{v.at.bundleTitle}</span>}
          {v.at && (i === 0 && topIsNow ? (
            <span className={styles.now}>{t("versions.current")}</span>
          ) : editable ? (
            <button type="button" className={styles.act} onClick={() => void restore(v)}>{t("point.revert")}</button>
          ) : null)}
        </div>
        {!entry ? (
          <p className={styles.removed}>{t("versions.removed")}</p>
        ) : entry.kind === "aa" ? (
          <AaPlate
            readOnly
            title={entry.title}
            tags={entry.tags}
            body={entry.body}
            fontSet={fontSet}
            zoom={zoom}
            selected={false}
            onSelect={() => undefined}
            onCopyBody={() => void copyBody(entry.body)}
          />
        ) : (
          <p className={styles.removed}>{entry.title}</p>
        )}
      </section>
    );
  };

  return (
    <div className={styles.tab}>
      <div className={styles.head}>
        <h2 className={styles.name}>{name ?? t("options.kind.versions")}</h2>
        {current && <span className={styles.where}>{current.bundleTitle}</span>}
      </div>
      <div className={styles.body}>
        {data.versions.length > 0 && (
          <div className={styles.list} role="group" aria-label={t("versions.list")}>
            {data.versions.map(renderVersion)}
          </div>
        )}
        {data.versions.length === 0 && <p className={styles.note}>{t("versions.none")}</p>}
        {data.truncated && <p className={styles.note}>{t("versions.truncated")}</p>}
        {data.unreadable > 0 && <p className={styles.note}>{t("versions.unreadable", { n: data.unreadable })}</p>}
      </div>
    </div>
  );
}
