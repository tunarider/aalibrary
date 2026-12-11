import { useId, useRef, useState, type ReactNode } from "react";
import { useCurrentRepoKey } from "../state/currentRepo";
import { useLibrary } from "../state/library";
import { isEditable, useEdits } from "../state/edits";
import { useTabs } from "../state/tabs";
import { revertTo } from "../branch/confirmDialogs";
import { useUi } from "../state/ui";
import type { ChangeView, SavedTarget } from "../api";
import { t, type MessageKey } from "../i18n";
import styles from "./PendingPanel.module.css";

/** 가상 스크롤 없이 한 번에 그리는 줄 수 */
export const MAX_ROWS = 200;

function kindOf(c: ChangeView): MessageKey {
  if (c.kind === "item_added" || c.kind === "item_modified" || c.kind === "item_removed" || c.kind === "item_moved") {
    return `pending.kind.${c.section ? "section" : "item"}_${c.kind.slice(5)}` as MessageKey;
  }
  return `pending.kind.${c.kind}` as MessageKey;
}

function nameOf(c: ChangeView): string {
  switch (c.kind) {
    case "repo_modified": return "";
    case "folder_added": case "folder_removed": case "folder_modified": return c.name;
    case "bundle_added": case "bundle_removed": case "bundle_modified": case "bundle_reordered": return c.title;
    default: return c.label;
  }
}

/** 변경 한 줄의 글: `<종류> · <이름>` */
export function changeText(c: ChangeView): string {
  const kind = t(kindOf(c));
  const name = nameOf(c);
  return name === "" ? kind : t("pending.row", { kind, name });
}

/** 변경 한 줄을 저장된 모습으로 되돌릴 때의 대상 */
export function changeTarget(c: ChangeView): SavedTarget {
  switch (c.kind) {
    case "repo_modified": return { kind: "repo" };
    case "folder_added": case "folder_removed": case "folder_modified": return { kind: "folder", id: c.id };
    case "bundle_added": case "bundle_removed": case "bundle_modified": return { kind: "bundle", id: c.id };
    case "bundle_reordered": return { kind: "bundle_order", id: c.id };
    case "item_added": case "item_removed": case "item_modified": case "item_moved": return { kind: "item", id: c.id };
    default: {
      const never: never = c;
      throw new Error(`모르는 변경: ${JSON.stringify(never)}`);
    }
  }
}

const removed = (c: ChangeView): boolean =>
  c.kind === "item_removed" || c.kind === "bundle_removed" || c.kind === "folder_removed";
const toneOf = (c: ChangeView): string => (removed(c) ? styles.removed : styles.changed);

/** 줄마다 덧붙이는 것(저장 지점 탭의 변경 목록) */
export interface RowOptions {
  /** 고른 줄: aria-current와 고른 색 */
  selected?: boolean;
  /** 줄 단추의 tabIndex(로빙 tabIndex를 쓰는 목록) */
  tabIndex?: number;
  /** 줄 오른쪽에 붙는 것(단추나 문구) */
  trail?: ReactNode;
  /** 줄의 글이 든 요소의 id. 붙는 단추가 이 글로 설명된다(aria-describedby) */
  textId?: string;
}

interface RowProps {
  change: ChangeView;
  onOpen?: () => void;
  /** 지운 것과 저장소 정보 줄도 버튼이다 */
  always?: boolean;
  selected?: boolean;
  tabIndex?: number;
  textId?: string;
}

/** 변경 한 줄. onOpen을 주고 지운 것이 아니면(always면 언제나) 버튼이다. 버튼에는 data-row가 붙는다 */
export function PendingRow({ change, onOpen, always, selected, tabIndex, textId }: RowProps) {
  const text = changeText(change);
  const clickable = !!onOpen && (always || (!removed(change) && change.kind !== "repo_modified"));
  return clickable ? (
    <button
      type="button"
      className={`${styles.row} ${styles.button} ${toneOf(change)} ${selected ? styles.on : ""}`}
      aria-current={selected ? "true" : undefined}
      tabIndex={tabIndex}
      data-row=""
      id={textId}
      onClick={onOpen}
    >
      {text}
    </button>
  ) : (
    <div className={`${styles.row} ${toneOf(change)}`} id={textId}>{text}</div>
  );
}

/** 줄을 누르면: AA는 그 묶음을 탭으로 열고 고른다, 묶음은 탭으로 연다, 폴더는 트리에서 고른다 */
function open(repoKey: string, c: ChangeView): void {
  switch (c.kind) {
    case "item_added": case "item_modified": case "item_moved":
      useTabs.getState().pin({ kind: "bundle", repoKey, id: c.bundleId });
      useUi.getState().select(c.section ? { repoKey, kind: "bundle", id: c.bundleId } : { repoKey, kind: "aa", id: c.id, bundleId: c.bundleId });
      break;
    case "bundle_added": case "bundle_modified": case "bundle_reordered":
      useTabs.getState().openPreview({ kind: "bundle", repoKey, id: c.id });
      break;
    case "folder_added": case "folder_modified":
      useUi.getState().select({ repoKey, kind: "folder", id: c.id });
      break;
    default:
  }
}

interface RowsProps {
  changes: ChangeView[];
  onOpen?: (c: ChangeView, i: number) => void;
  /** 지운 것과 저장소 정보 줄도 누를 수 있다 */
  always?: boolean;
  /** 그리는 줄마다 한 번 부른다 */
  options?: (c: ChangeView, i: number) => RowOptions;
}

/** 변경 줄들. 많으면 앞의 MAX_ROWS줄만 그리고 나머지는 건수로 알린다. onOpen이 없으면 누를 수 없는 줄이다 */
export function PendingRows({ changes, onOpen, always, options }: RowsProps) {
  return (
    <>
      {changes.slice(0, MAX_ROWS).map((c, i) => {
        const o = options?.(c, i);
        return (
          <div key={i} role="listitem" className={o?.trail ? styles.withTrail : undefined}>
            <PendingRow change={c} onOpen={onOpen && (() => onOpen(c, i))} always={always} selected={o?.selected} tabIndex={o?.tabIndex} textId={o?.textId} />
            {o?.trail}
          </div>
        );
      })}
      {changes.length > MAX_ROWS && <div className={styles.more}>{t("pending.more", { n: changes.length - MAX_ROWS })}</div>}
    </>
  );
}

/** 줄 하나를 저장된 모습으로 되돌린다. 실패하면 useEdits가 오류 문구를 알림으로 보이고 줄은 남는다 */
async function revert(repoKey: string, c: ChangeView): Promise<void> {
  try {
    const out = await useEdits.getState().restore(repoKey, { kind: "saved", target: changeTarget(c) });
    if (out.changed) useUi.getState().setFlash(t("point.reverted"));
  } catch {
    // useEdits.restore가 이미 알렸다
  }
}

/** 오른쪽 패널 아래쪽의 "저장 지점 이후 변경"(게시한 저장소는 "게시하지 않은 변경"). 지금 저장소가 이 컴퓨터의 것이거나 게시한 것일 때만 그린다 */
export function PendingPanel() {
  const repoKey = useCurrentRepoKey();
  const repo = useLibrary((s) => s.repos.find((r) => r.key === repoKey));
  const published = repo?.linked === true;
  // 읽기만 되는 브랜치라도 남은 변경이 있으면(원본이 통째로 바뀜 등) 보인다
  const shown = !!repo && (!repo.linked || repo.editable || repo.pending > 0);
  const editable = useLibrary((s) => isEditable(s.repos.find((r) => r.key === repoKey)));
  const pending = useEdits((s) => (repoKey ? s.pending[repoKey] : undefined));
  const idBase = useId();
  /** 보내는 동안의 누르기는 버린다(두 번 누르기). 단추를 끄면 초점을 잃으므로 끄지 않는다 */
  const running = useRef(false);
  /** 되돌리는 중인 줄. 그동안 다른 줄의 단추는 aria-disabled(초점은 그대로 받는다) */
  const [busyAt, setBusyAt] = useState<number | null>(null);
  if (!repoKey || !shown) return null;
  const changes = pending?.changes ?? [];
  const head = t(published ? "pending.head.published" : "pending.head");
  const revertText = published ? t("pending.revert.published") : t("pending.revert");
  const revertLabel = published ? t("pending.revert.published") : t("pending.revertLabel");

  const run = async (c: ChangeView, i: number): Promise<void> => {
    if (running.current) return;
    running.current = true;
    setBusyAt(i);
    try {
      await revert(repoKey, c);
    } finally {
      running.current = false;
      setBusyAt(null);
    }
  };

  // 단추는 줄에 마우스를 올리거나 줄 안에 초점이 있을 때 보인다. 보이지 않을 때도 Tab으로 닿는다
  const rowOptions = (c: ChangeView, i: number): RowOptions => {
    const textId = `${idBase}-${i}`;
    return {
      textId,
      trail: (
        <button
          type="button"
          className={styles.revert}
          aria-label={revertLabel}
          aria-describedby={textId}
          aria-disabled={busyAt !== null && busyAt !== i ? true : undefined}
          onClick={() => void run(c, i)}
        >
          {revertText}
        </button>
      ),
    };
  };

  return (
    <section className={styles.panel} aria-label={head}>
      <div className={styles.head}>
        <span>{head}</span>
        {changes.length > 0 && (
          <span className={styles.tail}>
            <span className={styles.count}>{t("pending.count", { n: changes.length })}</span>
            {editable && (
              <button type="button" className={styles.revertAll} onClick={() => void revertTo(repoKey, null)}>
                {t(published ? "revert.all.published" : "revert.all.local")}
              </button>
            )}
          </span>
        )}
      </div>
      {changes.length === 0 ? (
        <div className={styles.empty}>{t("pending.empty")}</div>
      ) : (
        <div className={styles.list} role="list">
          <PendingRows changes={changes} onOpen={(c) => open(repoKey, c)} options={editable ? rowOptions : undefined} />
        </div>
      )}
    </section>
  );
}
