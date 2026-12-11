// 브랜치에서 보낸 제안의 상태 표시(도구 막대)와 그 메뉴, 제안 거두기 확인 창
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { api } from "../api";
import type { BranchProposal } from "../api";
import { errorMessage } from "../api/errors";
import menu from "../actions/ContextMenu.module.css";
import { bringDefault } from "../branch/bring";
import branchStyles from "../branch/branch.module.css";
import { t, type MessageKey } from "../i18n";
import { ConfirmDialog } from "../shell/ConfirmDialog";
import { useBranches } from "../state/branches";
import { useSent } from "../state/sent";
import { useUi, type Dialog } from "../state/ui";
import local from "./proposal.module.css";

const MARGIN = 4;
const LABEL: Record<BranchProposal["state"], MessageKey> = {
  open: "branch.proposal.open",
  accepted: "branch.proposal.accepted",
  declined: "branch.proposal.declined",
  withdrawn: "branch.proposal.withdrawn",
};

/** 웹뷰가 링크를 열지 못하므로 앱이 기본 브라우저로 연다. 실패하면 알린다 */
export function openProposal(url: string): void {
  api.openExternal(url).catch((e: unknown) => useUi.getState().setFlash(errorMessage(e)));
}

/** 제안 거두기를 묻는 창을 연다. back을 주면 닫힐 때 그 창으로 돌아간다 */
export function askWithdraw(repoKey: string, branch: string, back?: Dialog): void {
  useUi.getState().openDialog({ kind: "withdrawProposal", repoKey, branch, ...(back ? { back } : {}) });
}

/**
 * 브랜치에서 보낸 가장 최근 제안의 상태("제안 기다리는 중" 등). 누르면 그 제안의 메뉴가 열린다:
 * 답변(있으면), GitHub에서 보기, 기다리는 중이면 제안 거두기, 받아들여졌는데 뒤처졌으면 기본 브랜치의 변경 가져오기
 */
export function ProposalChip({ proposal, repoKey, branch }: { proposal: BranchProposal; repoKey: string; branch: string }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const behind = useBranches((s) => s.byRepo[repoKey]?.find((b) => b.name === branch)?.behind ?? 0);

  const open = (): void => {
    const r = button.current?.getBoundingClientRect();
    setAt({ x: r?.left ?? 0, y: r?.bottom ?? 0 });
    // 뒤처진 수는 브랜치 목록에 있다
    if (proposal.state === "accepted") void useBranches.getState().load(repoKey).catch(() => undefined);
  };
  const close = (): void => {
    setAt(null);
    button.current?.focus();
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        className={`${local.chip} ${proposal.state === "open" ? local.waiting : ""}`}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        onClick={() => (at ? close() : open())}
      >
        {t(LABEL[proposal.state])}
      </button>
      {at && (
        <ChipMenu at={at} onClose={close}>
          {proposal.reply && <div className={branchStyles.note}>{t("sent.replyInline", { reply: proposal.reply })}</div>}
          <MenuItem onPick={() => { close(); openProposal(proposal.url); }}>{t("sent.view")}</MenuItem>
          {proposal.state === "open" && (
            <MenuItem onPick={() => { close(); askWithdraw(repoKey, branch); }}>{t("proposalChip.withdraw")}</MenuItem>
          )}
          {proposal.state === "accepted" && behind > 0 && (
            <MenuItem onPick={() => { close(); void bringDefault(repoKey).catch((e: unknown) => useUi.getState().setFlash(errorMessage(e))); }}>
              {t("action.branch.bring")}
            </MenuItem>
          )}
        </ChipMenu>
      )}
    </>
  );
}

function MenuItem({ onPick, children }: { onPick(): void; children: string }) {
  return (
    <div role="menuitem" tabIndex={-1} className={menu.item} onClick={onPick} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && onPick()}>
      <span>{children}</span>
    </div>
  );
}

/** 단추 아래에 뜨는 작은 메뉴(우클릭 메뉴와 같은 틀). 바깥 누르기, 스크롤, Esc, Tab으로 닫는다 */
function ChipMenu({ at, onClose, children }: { at: { x: number; y: number }; onClose(): void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: at.x, top: at.y });
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    setPos({
      left: Math.max(MARGIN, Math.min(at.x, window.innerWidth - (r?.width ?? 0) - MARGIN)),
      top: Math.max(MARGIN, Math.min(at.y, window.innerHeight - (r?.height ?? 0) - MARGIN)),
    });
  }, [at]);
  const items = (): HTMLElement[] => Array.from(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
  // 부모는 초점이 옮겨 다닐 때마다 다시 그려지고 onClose도 그때마다 새로 온다: 최신 것을 ref로 들고,
  // 첫 초점과 닫기 듣기는 열릴 때 한 번만 둔다(다시 두면 화살표로 옮긴 초점이 첫 줄로 돌아간다)
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    items()[0]?.focus();
    const close = (): void => closeRef.current();
    const onDown = (e: MouseEvent): void => {
      if (!(e.target instanceof Node && ref.current?.contains(e.target))) close();
    };
    document.addEventListener("mousedown", onDown, true);
    document.addEventListener("scroll", close, true);
    window.addEventListener("blur", close);
    return () => {
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("scroll", close, true);
      window.removeEventListener("blur", close);
    };
  }, []);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    const list = items();
    const i = list.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown") list[(i + 1) % list.length]?.focus();
    else if (e.key === "ArrowUp") list[(i - 1 + list.length) % list.length]?.focus();
    else if (e.key === "Escape" || e.key === "Tab") onClose();
    else return;
    e.preventDefault();
  };
  return createPortal(
    <div ref={ref} className={menu.menu} role="menu" aria-label={t("proposalChip.menu")} style={{ left: pos.left, top: pos.top }} onKeyDown={onKeyDown}>
      {children}
    </div>,
    document.body,
  );
}

/** 제안 거두기 전의 확인. 거두면 알린다. 실패하면 창 안에 보인다 */
export function WithdrawProposalDialog({ repoKey, branch, onClose }: { repoKey: string; branch: string; onClose(): void }) {
  return (
    <ConfirmDialog
      title={t("withdraw.title")}
      message={t("withdraw.body")}
      confirmLabel={t("withdraw.confirm")}
      pendingLabel={t("withdraw.pending")}
      cancelLabel={t("withdraw.cancel")}
      danger={false}
      run={async () => {
        if (await useSent.getState().withdraw(repoKey, branch)) useUi.getState().setFlash(t("withdraw.done"));
      }}
      onClose={onClose}
    />
  );
}
