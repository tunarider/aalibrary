import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";
import type { BranchInfo } from "../api";
import { errorMessage } from "../api/errors";
import { t, type MessageKey } from "../i18n";
import menu from "../actions/ContextMenu.module.css";
import { useBranches } from "../state/branches";
import { useLibrary } from "../state/library";
import { useUi } from "../state/ui";
import styles from "./branch.module.css";
import { askDeleteBranch } from "./confirmDialogs";
import { switchBranch } from "./switchBranch";

const MARGIN = 4;

interface BranchMenuState {
  /** 열린 메뉴. 닫혀 있으면 null */
  open: { repoKey: string; x: number; y: number; returnTo: HTMLElement | null } | null;
  show(repoKey: string, at: { x: number; y: number }, returnTo: HTMLElement | null): void;
  close(): void;
}

/** 브랜치 메뉴는 앱에 하나만 뜬다. 브랜치 단추와 동작(branch.pick)이 연다 */
export const useBranchMenu = create<BranchMenuState>()((set) => ({
  open: null,
  show: (repoKey, at, returnTo) => set({ open: { repoKey, ...at, returnTo } }),
  close: () => set({ open: null }),
}));

const PROPOSAL: Record<NonNullable<BranchInfo["proposal"]>["state"], MessageKey> = {
  open: "branch.proposal.open",
  accepted: "branch.proposal.accepted",
  declined: "branch.proposal.declined",
  withdrawn: "branch.proposal.withdrawn",
};

/** 브랜치 줄에 붙는 표시들 */
function tagsOf(b: BranchInfo): string[] {
  const tags: string[] = [];
  if (b.isDefault) tags.push(t("branch.tag.default"));
  if (!b.editable) tags.push(t("branch.tag.readOnly"));
  if (b.mine && !b.published && !b.gone) tags.push(t("branch.tag.localOnly"));
  if (b.gone) tags.push(t("branch.tag.gone"));
  if (b.replaced) tags.push(t("branch.tag.replaced"));
  if (b.pending > 0) tags.push(t("branch.tag.pending", { n: b.pending }));
  if (b.behind > 0) tags.push(t("branch.tag.behind", { n: b.behind }));
  if (b.proposal) tags.push(t(PROPOSAL[b.proposal.state]));
  return tags;
}

/** 내 브랜치(올라가 있어도)이고 기본 브랜치도 지금 보고 있는 브랜치도 아니라 지울 수 있다 */
export const canDeleteBranch = (b: BranchInfo, current: string): boolean => b.mine && !b.isDefault && b.name !== current;

/** 저장소 하나의 브랜치 목록 메뉴. 열 때 목록을 읽는다. 고르면 그 브랜치로 바꾼다 */
export function BranchMenu({ repoKey, x, y, onClose }: { repoKey: string; x: number; y: number; onClose(): void }) {
  const list = useBranches((s) => s.byRepo[repoKey]);
  const current = useLibrary((s) => s.repos.find((r) => r.key === repoKey)?.branch ?? "");
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  useEffect(() => {
    let alive = true;
    useBranches.getState().load(repoKey).catch((e: unknown) => {
      if (alive) setError(errorMessage(e));
    });
    return () => {
      alive = false;
    };
  }, [repoKey]);

  // 화면 안에 들어오게 옮긴다
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    setPos({
      left: Math.max(MARGIN, Math.min(x, window.innerWidth - (r?.width ?? 0) - MARGIN)),
      top: Math.max(MARGIN, Math.min(y, window.innerHeight - (r?.height ?? 0) - MARGIN)),
    });
  }, [x, y, list]);

  const items = (): HTMLElement[] =>
    Array.from(ref.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"], [role="menuitem"]') ?? []);

  // 열리면(목록이 오면) 지금 브랜치에, 없으면 첫 줄에 초점을 둔다
  const focused = useRef(false);
  useEffect(() => {
    if (focused.current) return;
    const all = items();
    const on = all.find((el) => el.getAttribute("aria-checked") === "true");
    if (!on && list === undefined && error === null) return;
    focused.current = true;
    (on ?? all[0])?.focus();
  }, [list, error]);

  // 바깥 누르기, 스크롤, 창이 초점을 잃음으로 닫는다
  useEffect(() => {
    const onDown = (e: MouseEvent): void => {
      if (!(e.target instanceof Node && ref.current?.contains(e.target))) onClose();
    };
    const onScroll = (e: Event): void => {
      if (!(e.target instanceof Node && ref.current?.contains(e.target))) onClose();
    };
    document.addEventListener("mousedown", onDown, true);
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("blur", onClose);
    return () => {
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);

  const pick = (name: string): void => {
    onClose();
    if (name !== current) void switchBranch(repoKey, name);
  };
  const newBranch = (): void => {
    onClose();
    useUi.getState().openDialog({ kind: "newBranch", repoKey, moveChanges: false });
  };
  const remove = (b: BranchInfo): void => {
    onClose();
    askDeleteBranch(repoKey, b);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown") all[(at + 1) % all.length]?.focus();
    else if (e.key === "ArrowUp") all[(at - 1 + all.length) % all.length]?.focus();
    else if (e.key === "Home") all[0]?.focus();
    else if (e.key === "End") all[all.length - 1]?.focus();
    else if (e.key === "Escape" || e.key === "Tab") onClose();
    else if (e.key === "Enter" || e.key === " ") {
      if (at >= 0) all[at].click();
    } else if (e.key === "Delete" || e.key === "Backspace") {
      const b = list?.find((x) => x.name === all[at]?.dataset.branch);
      if (!b || !canDeleteBranch(b, current)) return;
      remove(b);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return createPortal(
    <div
      ref={ref}
      className={`${menu.menu} ${styles.menu}`}
      role="menu"
      aria-label={t("branch.menu")}
      style={{ left: pos.left, top: pos.top }}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
    >
      {list === undefined && error === null && <div className={styles.note}>{t("branch.loading")}</div>}
      {error !== null && <div className={`${styles.note} ${styles.err}`} role="alert">{error}</div>}
      {list?.map((b) => {
        const tags = tagsOf(b);
        return (
          <div key={b.name} className={styles.line}>
            <div
              role="menuitemradio"
              aria-checked={b.name === current}
              tabIndex={-1}
              data-branch={b.name}
              className={`${menu.item} ${styles.item}`}
              onClick={() => pick(b.name)}
            >
              <span className={styles.check} aria-hidden="true">{b.name === current ? "✓" : ""}</span>
              <span className={styles.name}>{b.name}</span>
              {tags.length > 0 && (
                <span className={styles.tags}>
                  {tags.map((tag) => <span key={tag}>{tag}</span>)}
                </span>
              )}
            </div>
            {canDeleteBranch(b, current) && (
              <button
                type="button"
                tabIndex={-1}
                className={styles.del}
                aria-label={t("branch.deleteLabel", { name: b.name })}
                title={t("branch.deleteLabel", { name: b.name })}
                onClick={() => remove(b)}
              >
                ✕
              </button>
            )}
          </div>
        );
      })}
      <div className={styles.sep} role="separator" />
      <div role="menuitem" tabIndex={-1} className={menu.item} onClick={newBranch}>
        <span>{t("branch.new")}</span>
      </div>
    </div>,
    document.body,
  );
}

/** 열린 브랜치 메뉴를 그린다. 앱 맨 위에 하나만 둔다 */
export function BranchMenuHost() {
  const open = useBranchMenu((s) => s.open);
  if (!open) return null;
  const close = (): void => {
    const back = useBranchMenu.getState().open?.returnTo;
    useBranchMenu.getState().close();
    if (back?.isConnected) back.focus();
  };
  return <BranchMenu key={open.repoKey} repoKey={open.repoKey} x={open.x} y={open.y} onClose={close} />;
}
