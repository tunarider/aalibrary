import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { fontSetById, scaled, type FontSet, type Zoom } from "../aa/fontSets";
import { displayColumns, lineCount } from "../aa/metrics";
import { contextFor, runAction } from "../actions/registry";
import { repoErrorMessage } from "../api/errors";
import { t } from "../i18n";
import { nameInTree } from "../bench/tabTitle";
import { useTreeData } from "../nav/useTreeData";
import { isEditable, useEdits } from "../state/edits";
import { useLibrary } from "../state/library";
import { useTabs } from "../state/tabs";
import { useUi } from "../state/ui";
import { refreshedText } from "../util/refreshedText";
import { ReviewSide } from "../review/ReviewSide";
import { describeSelection } from "./describeSelection";
import { widestLinePx } from "./widestLinePx";
import styles from "./Properties.module.css";

/** 읽기 전용 입력란. 잠긴 모양이지만 고르고 복사할 수 있다 */
function Field({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  const id = useId();
  return (
    <>
      <label htmlFor={id} className={styles.label}>{label}</label>
      <input id={id} readOnly value={value} className={`${styles.field} ${mono ? styles.mono : ""}`} />
    </>
  );
}

interface TitleProps {
  label: string;
  /** 지금 저장된 값. 입력란이 더럽지 않으면 이 값을 그대로 보인다(실행 취소 같은 밖의 변화가 반영된다) */
  value: string;
  editable: boolean;
  /** 처음 그려질 때 초점을 두고 글자를 고른다 */
  autoFocus?: boolean;
  /** 반영이 실패했을 때 친 값을 남길지. 아니면 저장된 값으로 되돌린다 */
  keepOnFail?: boolean;
  /** 실패하면 던진다 */
  onCommit(value: string): Promise<void>;
  /** 주면 Enter와 Tab으로 반영한 뒤 이웃으로 넘어간다 */
  onMove?(dir: 1 | -1): void;
  /** 그 쪽에 이웃이 있는지. 없으면 Tab을 막지 않아 초점이 입력란을 벗어난다 */
  hasNeighbour?(dir: 1 | -1): boolean;
  /** 보내기 전에 값을 저장되는 모양으로 바꾼다. 저장된 값과 같으면 보내지 않는다 */
  normalize?(value: string): string;
}

/** 제목 입력란. Enter와 Tab은 반영, Esc는 버림, 초점을 잃으면 반영. 고칠 수 없으면 잠긴 입력란 */
function TitleField({ label, value, editable, autoFocus, keepOnFail, onCommit, onMove, hasNeighbour, normalize }: TitleProps) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const busy = useRef(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!autoFocus) return;
    ref.current?.focus();
    ref.current?.select();
  }, [autoFocus]);

  if (!editable) return <Field label={label} value={value} />;

  /** 반영한다. 보낼 것이 없거나 보냈으면 true, 실패했으면 false */
  const commit = async (): Promise<boolean> => {
    if (busy.current) return false;
    if (draft === null || (normalize ? normalize(draft) : draft) === value) {
      setDraft(null);
      return true;
    }
    busy.current = true;
    try {
      await onCommit(draft);
      setDraft(null);
      return true;
    } catch {
      if (!keepOnFail) setDraft(null);
      return false;
    } finally {
      busy.current = false;
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    e.stopPropagation();
    // 한글과 일본어 입력기의 조합 중에 누른 Enter, Tab, Esc는 조합을 끝내는 키다
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
    if (e.key === "Escape") {
      e.preventDefault();
      setDraft(null);
    } else if (e.key === "Enter" || (e.key === "Tab" && onMove)) {
      const dir = e.key === "Tab" && e.shiftKey ? -1 : 1;
      // 이웃이 없는 Tab은 기본 동작(초점 이동)에 맡긴다. 초점을 잃으면 반영된다
      if (e.key === "Enter" || hasNeighbour?.(dir) !== false) e.preventDefault();
      else return;
      void commit().then((ok) => {
        if (ok) onMove?.(dir);
      });
    }
  };

  return (
    <>
      <label htmlFor={id} className={styles.label}>{label}</label>
      <input
        ref={ref}
        id={id}
        className={styles.field}
        value={draft ?? value}
        spellCheck={false}
        autoComplete="off"
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={onKeyDown}
        onBlur={() => void commit()}
      />
    </>
  );
}

function Tags({ label, tags }: { label: string; tags: string[] }) {
  return (
    <>
      <span className={styles.label}>{label}</span>
      <div className={styles.tags} role="list" aria-label={label}>
        {tags.map((tag) => <span key={tag} role="listitem" className={styles.chip}>#{tag}</span>)}
      </div>
    </>
  );
}

function Plain({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return (
    <>
      <span id={id} className={styles.label}>{label}</span>
      <div aria-labelledby={id} className={styles.plain}>{children}</div>
    </>
  );
}

/** 화면 밖 canvas로 한 줄의 폭을 재는 함수. canvas를 쓸 수 없으면 null */
function makeMeasure(fontSet: FontSet, zoom: Zoom): ((line: string) => number) | null {
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = document.createElement("canvas").getContext("2d");
  } catch {
    ctx = null;
  }
  if (!ctx) return null;
  const c = ctx;
  c.font = `${scaled(fontSet, zoom).fontSizePx}px ${fontSet.stack}`;
  return (line) => c.measureText(line).width;
}

/** 가장 넓은 줄의 가로 픽셀. 글꼴이 로드되면 다시 잰다. 잴 수 없으면 null */
function useWidthPx(body: string | null, fontSet: FontSet, zoom: Zoom): number | null {
  const [px, setPx] = useState<number | null>(null);
  useEffect(() => {
    if (body === null) return;
    let alive = true;
    const measure = (): void => {
      const m = makeMeasure(fontSet, zoom);
      if (alive) setPx(m ? widestLinePx(body, m) : null);
    };
    measure();
    void document.fonts?.ready.then(measure);
    return () => {
      alive = false;
    };
  }, [body, fontSet, zoom]);
  return px;
}

/** 같은 묶음에서 dir 쪽의 이웃 AA(구획은 건너뛴다) */
function neighbour(view: { entries: { kind: string; id: string }[] }, id: string, dir: 1 | -1) {
  const aas = view.entries.filter((e) => e.kind === "aa");
  return aas[aas.findIndex((e) => e.id === id) + dir];
}

/** 오른쪽 패널의 속성. 고칠 수 있는 저장소에서는 제목을 고칠 수 있다 */
export function Properties() {
  const selection = useUi((s) => s.selection);
  const fontSetId = useUi((s) => s.fontSetId);
  const zoom = useUi((s) => s.zoom);
  const activeTab = useTabs((s) => s.tabs.find((tab) => tab.id === s.activeId) ?? null);
  const bundles = useLibrary((s) => s.bundles);
  const repos = useLibrary((s) => s.repos);
  const children = useTreeData((s) => s.children);
  const d = describeSelection({ selection, activeTab, bundles });
  const apply = useEdits((s) => s.apply);
  const editable = isEditable(repos.find((r) => r.key === (d.kind === "none" ? "" : d.repoKey)));
  /** 다음 AA로 넘어간 뒤 그 AA의 제목 입력란이 초점을 받게 한다 */
  const focusTitleFor = useRef<string | null>(null);
  useEffect(() => {
    focusTitleFor.current = null;
  });
  const fontSet = fontSetById(fontSetId);
  const widthPx = useWidthPx(d.kind === "aa" ? d.entry.body : null, fontSet, zoom);
  // 받은 제안의 검토 탭이 활성이면 속성 대신 그 제안의 메시지와 답변, 수락과 거절을 보인다
  if (activeTab?.target.kind === "review") {
    return <ReviewSide key={activeTab.id} repoKey={activeTab.target.repoKey} number={Number(activeTab.target.id)} />;
  }

  let body: ReactNode;
  if (d.kind === "aa") {
    const { entry } = d;
    const target = { repoKey: d.repoKey, kind: "aa" as const, id: entry.id, bundleId: d.bundleId };
    body = (
      <>
        <dl className={styles.grid}>
          <TitleField
            key={entry.id}
            label={t("props.title")}
            value={entry.title ?? ""}
            editable={editable}
            autoFocus={focusTitleFor.current === entry.id}
            keepOnFail
            normalize={(v) => (v.trim() === "" ? "" : v)}
            hasNeighbour={(dir) => neighbour(d.view, entry.id, dir) !== undefined}
            onCommit={async (v) => {
              await apply(d.repoKey, { op: "set_entry_title", bundle: d.bundleId, id: entry.id, title: v.trim() === "" ? null : v });
            }}
            onMove={(dir) => {
              const next = neighbour(d.view, entry.id, dir);
              if (!next) return;
              focusTitleFor.current = next.id;
              useUi.getState().select({ repoKey: d.repoKey, kind: "aa", id: next.id, bundleId: d.bundleId });
            }}
          />
          <Tags label={t("props.tags")} tags={entry.tags} />
          <Plain label={t("props.size")}>
            <span className={styles.num}>{t("plate.size", { cols: displayColumns(entry.body), lines: lineCount(entry.body) })}</span>
          </Plain>
          <Plain label={t("props.widthPx")}>
            <span className={styles.num}>{widthPx === null ? t("props.noValue") : t("props.px", { n: widthPx })}</span>
          </Plain>
          <Field label={t("props.id")} value={entry.id} mono />
        </dl>
        <div className={styles.actions}>
          <button type="button" className={styles.act} onClick={() => void runAction("aa.versions", contextFor(target))}>
            {t("action.aa.versions")}
          </button>
        </div>
      </>
    );
  } else if (d.kind === "bundle") {
    if (!d.view) {
      body = <div className={styles.empty}>{t("bench.loading")}</div>;
    } else {
      const repoTitle = repos.find((r) => r.key === d.repoKey)?.title ?? d.repoKey;
      const path = [repoTitle, ...d.view.folders.map((f) => f.name), d.view.info.title].join(" › ");
      body = (
        <dl className={styles.grid}>
          <TitleField
            key={`${d.repoKey}:${d.bundleId}`}
            label={t("props.title")}
            value={d.view.info.title}
            editable={editable}
            onCommit={async (v) => {
              await apply(d.repoKey, { op: "rename_bundle", id: d.bundleId, title: v });
            }}
          />
          <Tags label={t("props.tags")} tags={d.view.info.tags} />
          <Field label={t("props.source")} value={d.view.info.source ?? ""} />
          <Plain label={t("props.count")}>
            <span className={styles.num}>{t("status.aaCount", { n: d.view.info.aaCount })}</span>
          </Plain>
          <Field label={t("props.path")} value={path} />
        </dl>
      );
    }
  } else if (d.kind === "folder") {
    body = (
      <dl className={styles.grid}>
        <TitleField
          key={`${d.repoKey}:${d.id}`}
          label={t("props.title")}
          value={nameInTree(children, d.repoKey, "folder", d.id) ?? t("tabs.placeholder")}
          editable={editable}
          onCommit={async (v) => {
            await apply(d.repoKey, { op: "rename_folder", id: d.id, name: v });
          }}
        />
      </dl>
    );
  } else if (d.kind === "repo") {
    const repo = repos.find((r) => r.key === d.repoKey);
    body = repo ? (
      <>
        <dl className={styles.grid}>
          <TitleField
            key={d.repoKey}
            label={t("props.title")}
            value={repo.title}
            editable={editable}
            onCommit={async (v) => {
              await apply(d.repoKey, { op: "set_repo_title", title: v });
            }}
          />
          {repo.linked ? (
            <>
              <Field label={t("props.address")} value={`${repo.owner}/${repo.name}`} />
              <Plain label={t("props.refreshed")}>{refreshedText(repo)}</Plain>
            </>
          ) : null}
        </dl>
        {/* 이 컴퓨터의 저장소: 주소와 새로고침은 뜻이 없다 */}
        {!repo.linked && <div className={styles.note}>{t("list.localOnly")}</div>}
        {repo.lastError && <div className={styles.err} role="status">{repoErrorMessage(repo)}</div>}
      </>
    ) : null;
  } else {
    body = <div className={styles.empty}>{t("props.none")}</div>;
  }

  return (
    <section className={styles.panel} aria-label={t("props.head")}>
      <div className={styles.head}>{t("props.head")}</div>
      {body}
    </section>
  );
}
