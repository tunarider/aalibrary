// 브랜치를 지우거나 게시하지 않은 변경을 모두 버리기 전의 확인 창과 그 실행
import { useState } from "react";
import { requireLogin } from "../account/requireLogin";
import { api } from "../api";
import type { BranchInfo } from "../api";
import { errorMessage } from "../api/errors";
import { t } from "../i18n";
import { josa } from "../i18n/josa";
import { ConfirmDialog } from "../shell/ConfirmDialog";
import { useBranches } from "../state/branches";
import { inDrawer } from "../state/drawer";
import { isEditable, useEdits } from "../state/edits";
import { useLibrary } from "../state/library";
import { useSent } from "../state/sent";
import { account } from "../state/session";
import { useUi } from "../state/ui";

/** 이 컴퓨터에만 있는 브랜치를 지운다. 실패하면 던진다(부른 쪽이 보인다) */
export async function removeBranch(key: string, name: string): Promise<void> {
  await api.deleteBranch(key, name);
  useBranches.getState().drop(key);
  useUi.getState().setFlash(t("branch.deleted", { name, obj: josa(name, "을/를") }));
  void useBranches.getState().load(key).catch(() => undefined);
}

/** 게시된 모습으로 되돌리기: 지금 브랜치의 게시하지 않은 변경을 모두 버리고 화면을 다시 읽는다. 실패하면 던진다 */
export async function discardAll(key: string): Promise<void> {
  await useEdits.getState().idle(key);
  if ((await inDrawer(api.discardChanges(key).then(() => true))) === undefined) return;
  useBranches.getState().drop(key);
  await useLibrary.getState().changed(key);
  await useEdits.getState().reload(key);
  useUi.getState().setFlash(t("discard.done"));
}

/**
 * 지금 브랜치를 `point`(null이면 마지막 저장 지점, 게시한 저장소는 게시된 모습)의 모습으로 되돌린다. 실행 취소 한 단계다.
 * 같은 모습이면 알리기만 한다. 실패는 useEdits가 알림으로 보였으므로 삼킨다
 */
export async function doRevert(key: string, point: string | null): Promise<void> {
  try {
    const out = await useEdits.getState().restore(key, { kind: "point", point });
    useUi.getState().setFlash(t(out.changed ? "revert.done" : "revert.same"));
  } catch {
    // useEdits.restore가 이미 알렸다
  }
}

/**
 * 되돌아가기의 들머리. 고칠 수 없는 연동된 브랜치에 변경이 남았으면(통째로 바뀐 브랜치) 실행 취소가 안 되는 변경 버리기로 가고,
 * 그 밖의 고칠 수 없는 브랜치는 안내만 한다. 담지 않은 변경이 있으면 수를 보이고 확인을 받고, 없으면 바로 한다
 */
export async function revertTo(key: string, point: string | null): Promise<void> {
  const repo = useLibrary.getState().repos.find((r) => r.key === key);
  if (!repo) return;
  if (!isEditable(repo)) {
    if (repo.pending > 0 && repo.linked) useUi.getState().openDialog({ kind: "confirmDiscard", repoKey: key, pending: repo.pending });
    else useUi.getState().setFlash(t("revert.readOnly"));
    return;
  }
  if (repo.pending > 0) {
    useUi.getState().openDialog({ kind: "confirmRevert", repoKey: key, point, pending: repo.pending });
    return;
  }
  await doRevert(key, point);
}

export function ConfirmRevertDialog({ repoKey, point, pending, onClose }: { repoKey: string; point: string | null; pending: number; onClose(): void }) {
  const published = useLibrary((s) => s.repos.find((r) => r.key === repoKey)?.linked === true);
  return (
    <ConfirmDialog
      title={t("revert.confirm.title")}
      message={t(published ? "revert.confirm.body.published" : "revert.confirm.body.local", { n: pending })}
      confirmLabel={t("revert.confirm.ok")}
      pendingLabel={t("discard.running")}
      cancelLabel={t("delete.cancel")}
      danger
      run={() => doRevert(repoKey, point)}
      onClose={onClose}
    />
  );
}

/** 확인 창이 보여 준 것: 지우는 브랜치에서 사라지는 것 */
interface Shown { pending: number; proposal: boolean }

/**
 * GitHub에 올라간 내 브랜치를 GitHub와 이 컴퓨터에서 지운다. 로그인해 있어야 하고, 안 했으면 로그인을 먼저 묻는다.
 * 로그인하는 사이 브랜치가 바뀌었으면(지워졌거나, 변경이나 제안이 달라졌거나, 지금 보는 브랜치가 되었으면) 지우지 않고 알린다.
 * 로그인을 취소했으면 아무것도 하지 않는다. 실패하면 던진다
 */
export async function removePublishedBranch(key: string, name: string, shown: Shown): Promise<void> {
  const needsLogin = !account();
  await requireLogin(key, async () => {
    if (needsLogin) {
      const fresh = (await api.branches(key)).find((x) => x.name === name);
      const current = useLibrary.getState().repos.find((r) => r.key === key)?.branch;
      const same = !!fresh && fresh.mine && fresh.published && !fresh.isDefault && fresh.name !== current
        && fresh.pending === shown.pending && (fresh.proposal?.state === "open") === shown.proposal;
      if (!same) {
        useBranches.getState().drop(key);
        void useBranches.getState().load(key).catch(() => undefined);
        useUi.getState().setFlash(t("deleteBranch.changed"));
        return;
      }
    }
    await removeBranch(key, name);
    void useSent.getState().load();
  }, { kind: "confirmDeleteBranch", repoKey: key, name, pending: shown.pending, published: true, proposal: shown.proposal });
}

export function ConfirmDeleteBranchDialog({ repoKey, name, pending, published = false, proposal = false, onClose }: {
  repoKey: string;
  name: string;
  pending: number;
  /** GitHub에 올라가 있다: GitHub에서도 지우고, 로그인이 필요하다 */
  published?: boolean;
  /** 이 브랜치로 보낸 제안이 열려 있다 */
  proposal?: boolean;
  onClose(): void;
}) {
  const notes = [
    ...(pending > 0 ? [t("deleteBranch.pending", { n: pending })] : []),
    ...(published && proposal ? [t("deleteBranch.proposal")] : []),
  ];
  return (
    <ConfirmDialog
      title={t(published ? "deleteBranch.title.published" : "deleteBranch.title")}
      message={t(published ? "deleteBranch.body.published" : "deleteBranch.body", { name, obj: josa(name, "을/를") })}
      note={notes.length > 0 ? notes : undefined}
      confirmLabel={t(published ? "deleteBranch.confirm.published" : "deleteBranch.confirm")}
      pendingLabel={t("delete.pending")}
      cancelLabel={t("delete.cancel")}
      danger
      run={() => (published ? removePublishedBranch(repoKey, name, { pending, proposal }) : removeBranch(repoKey, name))}
      onClose={onClose}
    />
  );
}

export function ConfirmDiscardDialog({ repoKey, pending, onClose }: { repoKey: string; pending: number; onClose(): void }) {
  const [branch] = useState(() => useLibrary.getState().repos.find((r) => r.key === repoKey)?.branch ?? "");
  return (
    <ConfirmDialog
      title={t("discard.title")}
      message={t("discard.body", { name: branch })}
      note={t("discard.pending", { n: pending })}
      confirmLabel={t("discard.confirm")}
      pendingLabel={t("discard.running")}
      cancelLabel={t("delete.cancel")}
      danger
      run={() => discardAll(repoKey)}
      onClose={onClose}
    />
  );
}

/**
 * 브랜치를 지운다. GitHub에 올라간 브랜치는 항상 확인을 받는다(변경도 제안도 없어도). 이 컴퓨터에만 있는 브랜치는
 * 게시하지 않은 변경이 있을 때만 그 수를 보이고 확인을 받는다. 실패는 알림으로 보인다
 */
export function askDeleteBranch(key: string, b: Pick<BranchInfo, "name" | "pending" | "published" | "proposal">): void {
  if (b.published) {
    useUi.getState().openDialog({
      kind: "confirmDeleteBranch", repoKey: key, name: b.name, pending: b.pending, published: true, proposal: b.proposal?.state === "open",
    });
    return;
  }
  if (b.pending > 0) {
    useUi.getState().openDialog({ kind: "confirmDeleteBranch", repoKey: key, name: b.name, pending: b.pending });
    return;
  }
  void removeBranch(key, b.name).catch((e: unknown) => useUi.getState().setFlash(errorMessage(e)));
}
