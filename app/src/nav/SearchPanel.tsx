import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { SearchHit } from "../api";
import { errorMessage } from "../api/errors";
import { t } from "../i18n";
import { useLibrary } from "../state/library";
import { useTabs } from "../state/tabs";
import { useUi } from "../state/ui";
import styles from "./SearchPanel.module.css";
import { SEARCH_LIMIT, stampOf, useSearch } from "./searchStore";
import type { OpenTarget } from "./Tree";
import { useTreeData } from "./useTreeData";

const SEP = " › ";

/** 이 결과가 열 탭. 폴더는 탭을 만들지 않고, 묶음 없는 AA 결과는 열 곳이 없다 */
function targetOf(hit: SearchHit): OpenTarget | null {
  if (hit.kind === "folder") return null;
  if (hit.kind === "bundle") return { kind: "bundle", repoKey: hit.repoKey, id: hit.id };
  return hit.bundleId ? { kind: "bundle", repoKey: hit.repoKey, id: hit.bundleId } : null;
}

function open(hit: SearchHit, how: "preview" | "pin"): void {
  const ui = useUi.getState();
  // 폴더: 트리에서 그 폴더까지 펼치고 고른 뒤, 고른 폴더가 보이게 탐색 패널을 트리로 돌린다
  if (hit.kind === "folder") {
    useTreeData.getState().reveal(hit.repoKey, hit.folders);
    ui.select({ repoKey: hit.repoKey, kind: "folder", id: hit.id });
    ui.setNavMode("tree");
    return;
  }
  const target = targetOf(hit);
  if (!target) return;
  if (hit.kind === "aa") ui.select({ repoKey: hit.repoKey, kind: "aa", id: hit.id, bundleId: target.id });
  else ui.select({ repoKey: hit.repoKey, kind: hit.kind, id: hit.id });
  // 트리로 돌아갔을 때 그 자리가 보이게 한다
  useTreeData.getState().reveal(hit.repoKey, hit.folders, hit.kind === "aa" ? target.id : undefined);
  if (how === "pin") useTabs.getState().pin(target);
  else useTabs.getState().openPreview(target);
}

/** "저장소 제목 › 폴더들 › 묶음 제목". 폴더 결과의 folders에는 그 폴더 자신이 없다(상위만) */
function placeOf(hit: SearchHit): string {
  const folders = hit.folders.map((f) => f.name);
  return [hit.repoTitle, ...folders, ...(hit.kind === "aa" && hit.bundleTitle ? [hit.bundleTitle] : [])].join(SEP);
}

/** 탐색 패널(찾기 모드): 입력란과 결과 목록. 입력과 결과는 searchStore에 있어 모드를 바꿔도 남는다 */
export function SearchPanel() {
  const query = useSearch((s) => s.query);
  const hits = useSearch((s) => s.hits);
  const status = useSearch((s) => s.status);
  const error = useSearch((s) => s.error);
  const stamp = useLibrary(stampOf);
  const [active, setActive] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const focusTick = useUi((s) => s.searchFocus);
  const listRef = useRef<HTMLDivElement>(null);

  // 저장소의 내용이 바뀌었거나(떠나 있던 동안 포함) 목록이 달라졌으면 다시 찾는다
  useEffect(() => {
    const s = useSearch.getState();
    if (s.query.trim() !== "" && s.ranWith !== stamp) s.run();
  }, [stamp]);

  // 찾기 동작(Mod+F)이 부르면 입력란에 초점을 주고 글자를 고른다
  // 보이기만 다시 한 것(번호 그대로)과 구분하려고 처음 본 번호를 기억한다
  const seenTick = useRef(focusTick);
  useEffect(() => {
    if (focusTick === seenTick.current) return;
    seenTick.current = focusTick;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [focusTick]);

  const rows = (): HTMLElement[] => Array.from(listRef.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? []);
  const focusRow = (i: number): void => rows()[i]?.focus();

  const onInputKey = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === "ArrowDown" && hits.length > 0) {
      e.preventDefault();
      focusRow(0);
    }
  };

  const onListKey = (e: KeyboardEvent<HTMLDivElement>): void => {
    const at = active;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      focusRow(Math.min(at + 1, hits.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (at <= 0) inputRef.current?.focus();
      else focusRow(at - 1);
    } else if (e.key === "Home") {
      e.preventDefault();
      focusRow(0);
    } else if (e.key === "End") {
      e.preventDefault();
      focusRow(hits.length - 1);
    } else if (e.key === "Enter" && hits[at]) {
      e.preventDefault();
      open(hits[at], "preview");
    }
  };

  const blank = query.trim() === "";
  return (
    <div className={styles.panel}>
      <div className={styles.head}>
        <input
          ref={inputRef}
          type="search"
          className={styles.input}
          aria-label={t("search.input")}
          placeholder={t("search.placeholder")}
          value={query}
          onChange={(e) => useSearch.getState().setQuery(e.target.value)}
          onKeyDown={onInputKey}
          spellCheck={false}
          autoFocus
        />
      </div>
      <div className={styles.body}>
        {blank ? (
          <p className={styles.note}>{t("search.hint")}</p>
        ) : status === "error" ? (
          <p className={`${styles.note} ${styles.err}`} role="alert">{errorMessage(error)}</p>
        ) : hits.length > 0 ? (
          <>
            <div ref={listRef} className={styles.list} role="listbox" aria-label={t("search.results")} onKeyDown={onListKey}>
              {hits.map((hit, i) => (
                <div
                  key={`${hit.kind}:${hit.repoKey}:${hit.bundleId ?? ""}:${hit.id}`}
                  className={styles.row}
                  role="option"
                  tabIndex={-1}
                  aria-selected={i === active}
                  onFocus={() => setActive(i)}
                  onClick={() => open(hit, "preview")}
                  onDoubleClick={() => open(hit, "pin")}
                >
                  <div className={styles.line}>
                    <span className={styles.kind}>{t(`search.kind.${hit.kind}`)}</span>
                    <span className={styles.title}>{hit.title.trim() || t("tree.untitled")}</span>
                    {hit.tags.map((tag) => <span key={tag} className={styles.tag}>#{tag}</span>)}
                  </div>
                  <div className={styles.place}>{placeOf(hit)}</div>
                </div>
              ))}
            </div>
            {hits.length >= SEARCH_LIMIT && <p className={styles.note}>{t("search.capped", { n: SEARCH_LIMIT })}</p>}
          </>
        ) : status === "done" ? (
          <p className={styles.note}>{t("search.none")}</p>
        ) : status === "loading" ? (
          <p className={styles.note}>{t("search.loading")}</p>
        ) : null}
      </div>
    </div>
  );
}
