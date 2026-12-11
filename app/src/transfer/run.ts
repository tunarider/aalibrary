import { api as defaultApi } from "../api";
import { errorMessage } from "../api/errors";
import type { Api, CopyDest, CopyOutcome } from "../api";
import { t } from "../i18n";
import type { TreeDataState } from "../nav/useTreeData";
import { useTreeData } from "../nav/useTreeData";
import { useEdits } from "../state/edits";
import { useLibrary } from "../state/library";
import { useTabs } from "../state/tabs";
import { useUi, type Selection } from "../state/ui";
import { copyName, type Plan } from "./plan";

interface Deps {
  api: Api;
  edits: typeof useEdits;
  tabs: typeof useTabs;
  ui: typeof useUi;
  tree: { getState(): Pick<TreeDataState, "reveal"> };
  /** 저장소 순서 바꾸기에 쓴다. 주지 않으면 전역 값 */
  library?: { getState(): Pick<ReturnType<typeof useLibrary.getState>, "moveRepo"> };
}

/** 시험에서 가짜 백엔드와 새 저장소를 끼울 수 있도록 공장으로 둔다 */
export function createTransferRunner(deps: Deps) {
  const { api, edits, tabs, ui, tree } = deps;

  /** 겹치는 이름이 있으면 사본 이름을 정해 dest.name에 넣는다 */
  async function named(plan: Extract<Plan, { effect: "copy" }>): Promise<CopyDest> {
    const { source, dest } = plan;
    if (source.kind === "entries" || dest.kind !== "folder") return dest;
    const siblings = await api.children(plan.to, dest.parent);
    const [own, taken] = source.kind === "folder"
      ? [(await api.folder(plan.from, source.id)).slice(-1)[0]?.name, siblings.folders.map((f) => f.name)]
      : [(await api.bundle(plan.from, source.id)).info.title, siblings.bundles.map((b) => b.title)];
    if (own === undefined) return dest;
    const name = copyName(own, taken, t("transfer.copySuffix"));
    return name === own ? dest : { ...dest, name };
  }

  /** 놓인 것을 고르고 탐색 패널에서 드러낸다. 편집은 이미 끝났으니 여기서 난 오류는 삼킨다 */
  async function show(repoKey: string, placed: { kind: "folder"; id: string } | { kind: "bundle"; id: string } | { kind: "entry"; bundleId: string; id: string }): Promise<void> {
    try {
      if (placed.kind === "folder") {
        const chain = await api.folder(repoKey, placed.id);
        tree.getState().reveal(repoKey, chain.slice(0, -1));
        ui.getState().select({ repoKey, kind: "folder", id: placed.id });
      } else if (placed.kind === "bundle") {
        const view = await api.bundle(repoKey, placed.id);
        tree.getState().reveal(repoKey, view.folders);
        ui.getState().select({ repoKey, kind: "bundle", id: placed.id });
      } else {
        const view = await api.bundle(repoKey, placed.bundleId);
        tree.getState().reveal(repoKey, view.folders, placed.bundleId);
        // 구획은 고를 수 없다. AA일 때만 고른다
        if (view.entries.some((e) => e.id === placed.id && e.kind === "aa")) {
          const sel: Selection = { repoKey, kind: "aa", id: placed.id, bundleId: placed.bundleId };
          ui.getState().select(sel);
        }
      }
    } catch {
      // 드러내지 못해도 놓기는 끝났다
    }
  }

  async function runCopy(plan: Extract<Plan, { effect: "copy" }>): Promise<void> {
    let dest: CopyDest;
    try {
      // 원본과 놓을 저장소에 보낸 편집이 끝난 뒤의 모습을 읽고 복사한다
      await Promise.all([edits.getState().idle(plan.from), edits.getState().idle(plan.to)]);
      dest = await named(plan);
    } catch (e) {
      ui.getState().setFlash(errorMessage(e));
      throw e;
    }
    const out: CopyOutcome = await edits.getState().copy(plan.from, plan.source, plan.to, dest);
    if (!out.changed) return;

    let moved = plan.thenDelete !== null;
    if (plan.thenDelete) {
      // 지우면 apply가 원본 묶음의 탭을 닫으니, 그 전에 탭이 새 묶음을 따라가게 한다
      for (const pair of out.bundles) {
        tabs.getState().retarget(
          { kind: "bundle", repoKey: plan.from, id: pair.from },
          { kind: "bundle", repoKey: plan.to, id: pair.to },
        );
      }
      try {
        await edits.getState().apply(plan.from, plan.thenDelete);
      } catch {
        moved = false;
        ui.getState().setFlash(t("transfer.deleteFailed"));
      }
    }

    const first = out.created[0];
    if (first !== undefined) {
      await show(
        plan.to,
        plan.source.kind === "entries" && dest.kind === "bundle"
          ? { kind: "entry", bundleId: dest.bundle, id: first }
          : plan.source.kind === "folder" ? { kind: "folder", id: first } : { kind: "bundle", id: first },
      );
    }
    if (plan.thenDelete === null || moved) ui.getState().setFlash(t(moved ? "transfer.moved" : "transfer.copied"));
  }

  async function runMove(plan: Extract<Plan, { effect: "move" }>): Promise<void> {
    const { op, repoKey } = plan;
    const out = await edits.getState().apply(repoKey, op);
    if (!out.changed) return;
    if (op.op === "move_folder") await show(repoKey, { kind: "folder", id: op.id });
    else if (op.op === "move_bundle") await show(repoKey, { kind: "bundle", id: op.id });
    else if (op.op === "move_entries" && op.ids[0] !== undefined) {
      await show(repoKey, { kind: "entry", bundleId: op.to, id: op.ids[0] });
    }
    ui.getState().setFlash(t("transfer.moved"));
  }

  async function runReorder(plan: Extract<Plan, { effect: "reorder" }>): Promise<void> {
    try {
      await (deps.library ?? useLibrary).getState().moveRepo(plan.key, plan.before);
    } catch (e) {
      ui.getState().setFlash(errorMessage(e));
      throw e;
    }
  }

  return (plan: Plan): Promise<void> =>
    plan.effect === "move" ? runMove(plan) : plan.effect === "reorder" ? runReorder(plan) : runCopy(plan);
}

/** Plan을 돌린다. 복사본의 이름을 정하고, 끝나면 놓인 것을 탐색 패널에서 드러내 고른다. 실패는 flash로 알리고 다시 던진다 */
export const runTransfer = (plan: Plan): Promise<void> =>
  createTransferRunner({ api: defaultApi, edits: useEdits, tabs: useTabs, ui: useUi, tree: useTreeData })(plan);
