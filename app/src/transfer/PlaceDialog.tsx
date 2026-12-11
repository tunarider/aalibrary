import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { api } from "../api";
import type { Children } from "../api";
import { errorMessage } from "../api/errors";
import { t } from "../i18n";
import { josa } from "../i18n/josa";
import { isEditable } from "../api/editable";
import styles from "../nav/AddRepoDialog.module.css";
import { bundleNodeId, folderNodeId, repoNodeId } from "../nav/treeModel";
import { useModal } from "../shell/useModal";
import { useLibrary } from "../state/library";
import { useUi } from "../state/ui";
import place from "./PlaceDialog.module.css";
import { isPlan, planTransfer, type Carry, type Spot } from "./plan";
import { runTransfer } from "./run";

interface PlaceRow {
  id: string;
  depth: number;
  kind: "repo" | "folder" | "bundle";
  label: string;
  spot: Spot;
  expandable: boolean;
  expanded: boolean;
  /** 한 줄 위의 줄(왼쪽 화살표로 가는 곳). 저장소 줄은 null */
  parentId: string | null;
}

const spotNodeId = (s: Spot): string =>
  s.kind === "repo" ? repoNodeId(s.repoKey)
  : s.kind === "folder" ? folderNodeId(s.repoKey, s.id)
  : s.kind === "bundle" ? bundleNodeId(s.repoKey, s.id)
  : "";

/** 놓을 곳을 고르는 모달 대화상자. 든 것(carry)을 복사해 담거나(copy) 옮긴다(move). 트리는 이 창만의 상태다 */
export function PlaceDialog(props: { carry: Carry; label: string; mode: "copy" | "move"; onClose(): void }) {
  const { carry, label, mode, onClose } = props;
  const repos = useLibrary((s) => s.repos);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [kids, setKids] = useState<Map<string, Children>>(new Map());
  const [selected, setSelected] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleId = useId();
  const hintId = useId();
  const idPrefix = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const loading = useRef(new Set<string>());

  useModal(dialogRef, treeRef, !pending, onClose);

  // 담기는 고칠 수 있는 저장소 전부, 옮기기는 든 것이 있는 저장소 하나
  const offered = useMemo(
    () => repos.filter((r) => isEditable(r) && (mode === "copy" || r.key === carry.repoKey)),
    [repos, mode, carry.repoKey],
  );

  /** 그 줄의 자식을 한 번만 읽는다. 읽지 못하면 던진다 */
  const load = async (node: string, repoKey: string, parent: string | null): Promise<void> => {
    if (loading.current.has(node)) return;
    loading.current.add(node);
    try {
      const c = await api.children(repoKey, parent);
      setKids((prev) => new Map(prev).set(node, c));
    } catch (e) {
      loading.current.delete(node);
      throw e;
    }
  };

  // 열릴 때 마지막으로 놓은 곳이 아직 놓을 수 있는 곳이면 그 줄까지 펼쳐 고른 채로 연다
  useEffect(() => {
    const last = useUi.getState().lastPlace;
    if (!last || !offered.some((r) => r.key === last.repoKey)) return;
    if (!isPlan(planTransfer(carry, last, mode === "move" ? "cut" : "copy", repos))) return;
    const ancestors = last.kind === "folder" ? last.path.slice(0, -1) : last.kind === "bundle" ? last.path : [];
    const nodes: [string, string | null][] = [
      [repoNodeId(last.repoKey), null],
      ...ancestors.map((id): [string, string | null] => [folderNodeId(last.repoKey, id), id]),
    ];
    setExpanded(new Set(nodes.map(([n]) => n)));
    setSelected(spotNodeId(last));
    // 지워진 곳이면 읽지 못해 고른 줄이 보이지 않는다. 조용히 둔다
    void Promise.all(nodes.map(([n, parent]) => load(n, last.repoKey, parent))).catch(() => undefined);
    // 한 번만 돈다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rows = useMemo((): PlaceRow[] => {
    const out: PlaceRow[] = [];
    const withBundles = carry.kind === "entries";
    const walk = (repoKey: string, node: string, depth: number, path: string[], parentId: string): void => {
      const c = kids.get(node);
      if (!c) return;
      for (const f of c.folders) {
        const id = folderNodeId(repoKey, f.id);
        const open = expanded.has(id);
        const p = [...path, f.id];
        out.push({ id, depth, kind: "folder", label: f.name, spot: { repoKey, kind: "folder", id: f.id, path: p }, expandable: true, expanded: open, parentId });
        if (open) walk(repoKey, id, depth + 1, p, id);
      }
      if (!withBundles) return;
      for (const b of c.bundles) {
        out.push({
          id: bundleNodeId(repoKey, b.id), depth, kind: "bundle", label: b.title,
          spot: { repoKey, kind: "bundle", id: b.id, parentId: path[path.length - 1] ?? null, path },
          expandable: false, expanded: false, parentId,
        });
      }
    };
    for (const r of offered) {
      const id = repoNodeId(r.key);
      const open = expanded.has(id);
      out.push({ id, depth: 0, kind: "repo", label: r.title, spot: { repoKey: r.key, kind: "repo" }, expandable: true, expanded: open, parentId: null });
      if (open) walk(r.key, id, 1, [], id);
    }
    return out;
  }, [offered, expanded, kids, carry.kind]);

  const current = rows.find((r) => r.id === selected) ?? null;
  const plan = current ? planTransfer(carry, current.spot, mode === "move" ? "cut" : "copy", repos) : null;
  const ok = plan !== null && isPlan(plan);
  const refusal = plan !== null && !isPlan(plan) ? plan : null;
  const hint = error ?? (refusal === "wrong_place" ? t("place.wrongPlace") : refusal === "into_itself" ? t("place.intoItself") : "");

  // 고른 줄이 바뀌면 지난 줄의 읽기 오류는 거둔다
  useEffect(() => setError(null), [selected]);

  useEffect(() => {
    if (selected) document.getElementById(idPrefix + selected)?.scrollIntoView?.({ block: "nearest" });
  }, [selected, idPrefix]);

  const open = (row: PlaceRow): void => {
    setExpanded((prev) => new Set(prev).add(row.id));
    if (kids.has(row.id)) return;
    const parent = row.spot.kind === "folder" ? row.spot.id : null;
    load(row.id, row.spot.repoKey, parent).catch((e) => {
      // 읽지 못했으니 접힌 채로 둬 다시 펼칠 수 있게 한다
      setExpanded((prev) => {
        const next = new Set(prev);
        next.delete(row.id);
        return next;
      });
      setError(errorMessage(e));
    });
  };
  const close = (row: PlaceRow): void =>
    setExpanded((prev) => {
      const next = new Set(prev);
      next.delete(row.id);
      return next;
    });
  const toggle = (row: PlaceRow): void => (row.expanded ? close(row) : open(row));

  const submit = async (): Promise<void> => {
    if (pending || !current || !ok) return;
    setPending(true);
    setError(null);
    try {
      await runTransfer(plan);
    } catch {
      // 안내는 runTransfer가 상태 막대에 띄웠다. 창은 열어 둔다
      setPending(false);
      return;
    }
    useUi.getState().setLastPlace(current.spot);
    onClose();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    // 조합 중의 키는 동작이 아니다
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
    const at = rows.findIndex((r) => r.id === selected);
    const go = (i: number): void => {
      const row = rows[i];
      if (row) setSelected(row.id);
    };
    switch (e.key) {
      case "ArrowDown": go(at < 0 ? 0 : Math.min(rows.length - 1, at + 1)); break;
      case "ArrowUp": go(at < 0 ? rows.length - 1 : Math.max(0, at - 1)); break;
      case "ArrowRight":
        if (!current?.expandable) return;
        if (!current.expanded) open(current);
        else if (rows[at + 1]?.parentId === current.id) go(at + 1);
        break;
      case "ArrowLeft":
        if (!current) return;
        if (current.expanded) close(current);
        else if (current.parentId) setSelected(current.parentId);
        break;
      case "Enter": void submit(); break;
      default: return;
    }
    e.preventDefault();
  };

  const titleKey = mode === "move" ? "place.titleMove" : "place.titleCopy";
  return createPortal(
    <div className={styles.veil}>
      <div ref={dialogRef} className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId} className={styles.head}>{t(titleKey, { label, obj: josa(label, "을/를") })}</h2>
        <div className={styles.body}>
          <div
            ref={treeRef}
            className={place.tree}
            role="tree"
            tabIndex={0}
            aria-label={t("place.tree")}
            aria-describedby={hintId}
            aria-activedescendant={current ? idPrefix + current.id : undefined}
            onKeyDown={onKeyDown}
          >
            {rows.map((row) => (
              <div
                key={row.id}
                id={idPrefix + row.id}
                role="treeitem"
                aria-level={row.depth + 1}
                aria-selected={row.id === selected}
                aria-expanded={row.expandable ? row.expanded : undefined}
                className={`${place.row} ${row.kind === "repo" ? place.repo : ""}`}
                style={{ paddingLeft: 6 + row.depth * 14 }}
                onClick={() => {
                  setSelected(row.id);
                  treeRef.current?.focus();
                }}
              >
                <span
                  className={place.tw}
                  aria-hidden="true"
                  onClick={row.expandable ? (e) => { e.stopPropagation(); setSelected(row.id); treeRef.current?.focus(); toggle(row); } : undefined}
                >
                  {row.expandable ? (row.expanded ? "▼" : "▶") : ""}
                </span>
                <span className={place.nm}>{row.label}</span>
              </div>
            ))}
          </div>
          <p id={hintId} className={`${place.hint} ${error ? styles.error : ""}`} role="status">{hint}</p>
        </div>
        <div className={styles.foot}>
          <button type="button" className={styles.btn} disabled={pending} onClick={onClose}>{t("place.cancel")}</button>
          <button type="button" className={`${styles.btn} ${styles.go}`} disabled={pending || !ok} onClick={() => void submit()}>
            {t(mode === "move" ? "place.move" : "place.copy")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
