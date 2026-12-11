import { Fragment, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { errorMessage } from "../api/errors";
import { t } from "../i18n";
import { josa } from "../i18n/josa";
import { LoginDialog } from "../account/LoginDialog";
import { LogoutDialog } from "../account/LogoutDialog";
import { MoveReposDialog } from "../account/MoveReposDialog";
import { KeepBodyDialog } from "../branch/KeepBodyDialog";
import { NewBranchDialog } from "../branch/NewBranchDialog";
import { ConfirmDeleteBranchDialog, ConfirmDiscardDialog, ConfirmRevertDialog } from "../branch/confirmDialogs";
import { AddRepoDialog } from "../nav/AddRepoDialog";
import { NewRepoDialog } from "../nav/NewRepoDialog";
import styles from "../nav/AddRepoDialog.module.css";
import { ConfirmDialog } from "../shell/ConfirmDialog";
import { SavePointDialog } from "../shell/SavePointDialog";
import { useModal } from "../shell/useModal";
import { useEdits } from "../state/edits";
import { useLibrary } from "../state/library";
import { useSent } from "../state/sent";
import { useTabs } from "../state/tabs";
import { useUi, type Dialog } from "../state/ui";
import { ExportDialog } from "../mlt/ExportDialog";
import { ImportDialog } from "../mlt/ImportDialog";
import { FirstPublishDialog } from "../publish/FirstPublishDialog";
import { PublishDialog } from "../publish/PublishDialog";
import { SendProposalDialog } from "../proposal/SendProposalDialog";
import { WithdrawProposalDialog } from "../proposal/ProposalChip";
import { BringConflictsDialog } from "../branch/bring";
import { PlaceDialog } from "../transfer/PlaceDialog";

/** 구독을 해제하기 전의 확인. 기본 초점은 취소에 둔다 */
function ConfirmUnsubscribeDialog({ repoKey, onClose }: { repoKey: string; onClose(): void }) {
  // 해제하면 목록에서 사라지므로 제목은 처음 한 번만 읽는다
  const [title] = useState(() => useLibrary.getState().repos.find((r) => r.key === repoKey)?.title ?? repoKey);
  // 게시하지 않은 변경이 있으면 그 변경도 지워진다
  const [lost] = useState(() => useEdits.getState().pending[repoKey]?.changes.length ?? 0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleId = useId();
  const errorId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  useModal(dialogRef, cancelRef, !pending, onClose);

  const confirm = async (): Promise<void> => {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      await useLibrary.getState().unsubscribe(repoKey);
      void useSent.getState().load();
    } catch (e) {
      setError(errorMessage(e));
      setPending(false);
      return;
    }
    useTabs.getState().dropRepo(repoKey);
    if (useUi.getState().selection?.repoKey === repoKey) useUi.getState().select(null);
    onClose();
  };

  return createPortal(
    <div className={styles.veil}>
      <div ref={dialogRef} className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId} className={styles.head}>{t("unsub.title")}</h2>
        <div className={styles.body}>
          <strong>{title}</strong>
          <p>{t("unsub.body")}</p>
          {lost > 0 && <p>{t("remove.pending", { n: lost })}</p>}
          <p id={errorId} className={styles.error} role="alert">{error}</p>
        </div>
        <div className={styles.foot}>
          <button ref={cancelRef} type="button" className={styles.btn} disabled={pending} onClick={onClose}>{t("unsub.cancel")}</button>
          <button type="button" className={styles.btn} disabled={pending} aria-describedby={errorId} onClick={() => void confirm()}>
            {pending ? t("unsub.pending") : t("unsub.confirm")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function ConfirmDeleteDialog({ dialog, onClose }: { dialog: Extract<Dialog, { kind: "confirmDelete" }>; onClose(): void }) {
  const { target, name, bundles, aas } = dialog;
  const run = async (): Promise<void> => {
    await useEdits.getState().apply(
      target.repoKey,
      target.kind === "folder" ? { op: "delete_folder", id: target.id } : { op: "delete_bundle", id: target.id },
    );
  };
  return (
    <ConfirmDialog
      title={t("delete.title")}
      message={target.kind === "folder" ? t("delete.folder", { name, and: josa(name, "과/와"), bundles, aas }) : t("delete.bundle", { name, and: josa(name, "과/와"), aas })}
      note={t("delete.undoable")}
      confirmLabel={t("delete.confirm")}
      pendingLabel={t("delete.pending")}
      cancelLabel={t("delete.cancel")}
      danger={false}
      run={run}
      onClose={onClose}
    />
  );
}

function ConfirmDeleteRepoDialog({ repoKey, onClose }: { repoKey: string; onClose(): void }) {
  // 지우면 목록에서 사라지므로 제목은 처음 한 번만 읽는다
  const [title] = useState(() => useLibrary.getState().repos.find((r) => r.key === repoKey)?.title ?? repoKey);
  return (
    <ConfirmDialog
      title={t("deleteRepo.title")}
      message={t("deleteRepo.body", { title, obj: josa(title, "을/를") })}
      confirmLabel={t("deleteRepo.confirm")}
      pendingLabel={t("delete.pending")}
      cancelLabel={t("delete.cancel")}
      danger
      run={() => useEdits.getState().deleteLocal(repoKey)}
      onClose={onClose}
    />
  );
}

/** 게시한 저장소를 이 컴퓨터에서 뺀다. GitHub의 저장소는 그대로 남고, 게시하지 않은 변경은 사라진다 */
function ConfirmRemoveDialog({ repoKey, onClose }: { repoKey: string; onClose(): void }) {
  // 빼면 목록에서 사라지므로 제목과 변경 수는 처음 한 번만 읽는다
  const [title] = useState(() => useLibrary.getState().repos.find((r) => r.key === repoKey)?.title ?? repoKey);
  const [changes] = useState(() => useEdits.getState().pending[repoKey]?.changes.length ?? 0);
  return (
    <ConfirmDialog
      title={t("remove.title")}
      message={t("remove.body", { title, obj: josa(title, "을/를") })}
      note={changes > 0 ? t("remove.pending", { n: changes }) : undefined}
      confirmLabel={t("remove.confirm")}
      pendingLabel={t("remove.running")}
      cancelLabel={t("delete.cancel")}
      danger
      run={async () => {
        await useLibrary.getState().unsubscribe(repoKey);
        void useSent.getState().load();
        useTabs.getState().dropRepo(repoKey);
        if (useUi.getState().selection?.repoKey === repoKey) useUi.getState().select(null);
      }}
      onClose={onClose}
    />
  );
}

function renderDialog(dialog: Dialog, close: () => void): ReactNode {
  switch (dialog.kind) {
    case "addRepo": return <AddRepoDialog onClose={close} />;
    case "newRepo": return <NewRepoDialog onClose={close} />;
    case "confirmDelete": return <ConfirmDeleteDialog dialog={dialog} onClose={close} />;
    case "confirmDeleteRepo": return <ConfirmDeleteRepoDialog repoKey={dialog.repoKey} onClose={close} />;
    case "savePoint": return <SavePointDialog repoKey={dialog.repoKey} onClose={close} />;
    case "publish": return <PublishDialog repoKey={dialog.repoKey} onClose={close} />;
    case "firstPublish": return <FirstPublishDialog repoKey={dialog.repoKey} onClose={close} />;
    case "confirmRemove": return <ConfirmRemoveDialog repoKey={dialog.repoKey} onClose={close} />;
    case "newBranch": return <NewBranchDialog repoKey={dialog.repoKey} moveChanges={dialog.moveChanges} onClose={close} />;
    case "confirmDeleteBranch": return <ConfirmDeleteBranchDialog repoKey={dialog.repoKey} name={dialog.name} pending={dialog.pending} published={dialog.published} proposal={dialog.proposal} onClose={close} />;
    case "confirmDiscard": return <ConfirmDiscardDialog repoKey={dialog.repoKey} pending={dialog.pending} onClose={close} />;
    case "confirmRevert": return <ConfirmRevertDialog repoKey={dialog.repoKey} point={dialog.point} pending={dialog.pending} onClose={close} />;
    case "keepBody": return <KeepBodyDialog />;
    case "sendProposal": return <SendProposalDialog repoKey={dialog.repoKey} onClose={close} />;
    case "withdrawProposal": {
      const back = dialog.back;
      return <WithdrawProposalDialog repoKey={dialog.repoKey} branch={dialog.branch} onClose={back ? () => useUi.getState().openDialog(back) : close} />;
    }
    case "bringConflicts": return <BringConflictsDialog conflicts={dialog.conflicts} onClose={close} />;
    case "place": return <PlaceDialog carry={dialog.carry} label={dialog.label} mode={dialog.mode} onClose={close} />;
    case "importMlt": return <ImportDialog repoKey={dialog.repoKey} parent={dialog.parent} paths={dialog.paths} onClose={close} />;
    case "exportMlt": return <ExportDialog repoKey={dialog.repoKey} source={dialog.source} name={dialog.name} onClose={close} />;
    case "login": return <LoginDialog forKey={dialog.forKey} onClose={close} />;
    case "logout": return <LogoutDialog summary={dialog.summary} onClose={close} />;
    case "moveRepos": return <MoveReposDialog count={dialog.count} forKey={dialog.forKey} onClose={close} />;
    case "confirmUnsubscribe": return <ConfirmUnsubscribeDialog repoKey={dialog.repoKey} onClose={close} />;
  }
}

type Overlay = Extract<Dialog, { kind: "login" | "moveRepos" | "keepBody" }>;
const isOverlay = (d: Dialog): d is Overlay => d.kind === "login" || d.kind === "moveRepos" || d.kind === "keepBody";

/** back 위에 띄우는 창(로그인 흐름의 로그인과 옮기기, 고치던 본문 묻기). 닫히면 back으로 돌아간다 */
function renderOverlay(dialog: Overlay, back: Dialog, open: (d: Dialog) => void): ReactNode {
  switch (dialog.kind) {
    case "login": return <LoginDialog forKey={dialog.forKey} back={back} onClose={() => open(back)} />;
    case "moveRepos": return <MoveReposDialog count={dialog.count} forKey={dialog.forKey} onClose={() => open(back)} />;
    case "keepBody": return <KeepBodyDialog />;
  }
}

/** 앱 맨 위에 하나만 둔다. 메뉴와 버튼과 빈 화면이 모두 같은 대화상자를 연다.
 *  로그인 창(과 이어지는 옮기기 창)이 back을 들고 있으면 그 창을 아래에 그대로 둔 채(상태를 잃지 않게) 위에 띄운다 */
export function DialogHost() {
  const dialog = useUi((s) => s.dialog);
  const close = useUi((s) => s.closeDialog);
  const open = useUi((s) => s.openDialog);
  if (!dialog) return null;
  const back = isOverlay(dialog) ? dialog.back : undefined;
  return (
    <>
      <Fragment key="main">{renderDialog(back ?? dialog, close)}</Fragment>
      {back && isOverlay(dialog) && (
        <Fragment key={dialog.kind}>{renderOverlay(dialog, back, open)}</Fragment>
      )}
    </>
  );
}
