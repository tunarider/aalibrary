import { useRef } from "react";
import { api } from "../api";
import type { RepoInfo } from "../api";
import { t } from "../i18n";
import { ConfirmDialog } from "../shell/ConfirmDialog";
import { useLibrary } from "../state/library";

/**
 * 매니페스트가 없는 저장소(`can_start`)를 AA 저장소로 시작할지 묻는다.
 * 취소하면 onCancel(주소 창으로 돌아간다), 시작해서 등록하면 onDone
 */
export function StartHereDialog({ address, onCancel, onDone }: { address: string; onCancel(): void; onDone(repo: RepoInfo): void }) {
  const made = useRef<RepoInfo | null>(null);
  return (
    <ConfirmDialog
      title={t("startHere.title")}
      message={t("startHere.body")}
      confirmLabel={t("startHere.confirm")}
      pendingLabel={t("startHere.pending")}
      cancelLabel={t("startHere.cancel")}
      danger={false}
      run={async () => {
        const repo = await api.startHere(address);
        made.current = repo;
        await useLibrary.getState().changed(repo.key).catch(() => undefined);
      }}
      onCancel={onCancel}
      onClose={() => (made.current ? onDone(made.current) : onCancel())}
    />
  );
}
