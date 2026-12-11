import { create } from "zustand";
import { api as defaultApi, isAppError } from "../api";
import { isEditable, keepsDraft } from "../api/editable";
import { errorMessage } from "../api/errors";
import type { Api, CopyDest, PublishOutcome, CopyOutcome, CopySource, EditOp, EditOutcome, ImportFile, ImportOutcome, PendingView, Progress, RepoInfo, RestoreOp, Summary } from "../api";
import { t, type MessageKey } from "../i18n";
import { currentDrawer, onDrawerChange } from "./drawer";
import { useHistory } from "./history";
import { useLibrary } from "./library";
import { tabIdOf, useTabs } from "./tabs";
import { useUi } from "./ui";

export { isEditable };

export interface EditsState {
  /** 저장소 키별. 로컬 저장소만 든다 */
  pending: Record<string, PendingView>;
  /** 편집을 보내고, 바뀌었으면 그 저장소의 화면을 다시 읽게 한다. 실패하면 flash로 알리고 오류를 다시 던진다 */
  apply(repoKey: string, op: EditOp): Promise<EditOutcome>;
  /** `fromKey`의 것을 `toKey`에 복사한다. 받는 저장소의 차례 줄에 들어가고, 바뀌었으면 그 저장소의 화면과 pending을 다시 읽는다. 실패하면 flash로 알리고 다시 던진다 */
  copy(fromKey: string, source: CopySource, toKey: string, dest: CopyDest): Promise<CopyOutcome>;
  /** 훑은 MLT 파일들을 `parent` 아래에 가져온다. 그 저장소의 차례 줄에 들어가고, 바뀌었으면 화면과 pending을 다시 읽는다. 실패하면 flash로 알리고 다시 던진다 */
  importMlt(repoKey: string, parent: string | null, files: ImportFile[], onProgress?: (p: Progress) => void): Promise<ImportOutcome>;
  undo(repoKey: string): Promise<void>;
  redo(repoKey: string): Promise<void>;
  /** 저장 지점을 만든다. 끝나면 그 저장소의 이력을 다시 읽게 한다 */
  savePoint(repoKey: string, message: string): Promise<void>;
  /** 이전 모습으로 되돌리거나 지운 것을 되살린다. 다른 편집처럼 차례 줄에 들어가고, 바뀌었으면 화면과 pending을 다시 읽는다.
   *  실패하면 flash로 알리고(이미 있다는 오류는 부른 쪽이 보이므로 알리지 않는다) 다시 던진다.
   *  묶음이나 위 폴더가 지금 없어 거절되면 무엇을 먼저 되살릴지 알린다 */
  restore(repoKey: string, op: RestoreOp): Promise<EditOutcome>;
  /** 그 저장소에 이미 보낸 편집, 실행 취소, 저장 지점이 모두 끝나면 풀리는 약속 */
  idle(repoKey: string): Promise<void>;
  /** 변경을 게시한다. 끝나면 그 저장소의 화면과 이력을 다시 읽게 한다(다른 곳의 변경과 합쳤으면 열린 탭도 맞춘다). 오류는 flash 없이 다시 던진다: 부른 창이 보인다 */
  /** branch는 화면이 보여 준 브랜치(다르면 `branch_changed`) */
  publish(repoKey: string, branch: string, message: string, allowCopy?: boolean): Promise<PublishOutcome>;
  /** 이 컴퓨터의 저장소를 처음 게시한다. 앞서 보낸 편집이 끝난 뒤에 간다. 키가 바뀌므로 화면 잇기는 부른 쪽이 rekey로 한다. 오류는 flash 없이 다시 던진다 */
  firstPublish(repoKey: string, name: string, pendingMessage: string): Promise<RepoInfo>;
  /** 새로고침으로 초안과 실행 취소 줄이 바뀌었다: pending을 다시 읽고 열린 탭, 고른 것을 맞춘다 */
  reload(repoKey: string): Promise<void>;
  /** 그 저장소의 브랜치가 바뀌었다: 읽어 둔 pending을 버리고(읽는 중이던 답도) 새 브랜치의 것을 읽는다. 읽지 못하면 알린다 */
  branchChanged(repoKey: string): Promise<void>;
  /** 저장소의 키가 바뀌었다: 읽어 둔 pending을 새 키로 옮기고 아직 끝나지 않은 읽기는 버린다 */
  rekey(from: string, to: string): void;
  createLocal(title: string): Promise<RepoInfo>;
  deleteLocal(repoKey: string): Promise<void>;
  /** 로컬 저장소 전부의 pending을 읽는다. 앱을 켤 때와 저장소 목록이 바뀔 때 부른다 */
  load(): Promise<void>;
  /** 서랍이 바뀌었다: 읽은 pending을 비우고 아직 끝나지 않은 읽기는 버린다. 차례 줄은 새로 시작한다 */
  reset(): void;
}

const VERB: Record<"added" | "modified" | "removed" | "moved" | "changed", MessageKey> = {
  added: "summary.verb.added", modified: "summary.verb.modified", removed: "summary.verb.removed",
  moved: "summary.verb.moved", changed: "summary.verb.changed",
};
const NOUN: Record<"aa" | "section" | "bundle" | "folder", MessageKey> = {
  aa: "summary.noun.aa", section: "summary.noun.section", bundle: "summary.noun.bundle", folder: "summary.noun.folder",
};

/** 변경 요약을 문구로: "AA 3개 추가, 1개 수정". 바뀐 것이 없으면 "" */
export function summaryText(s: Summary): string {
  const groups: [keyof typeof NOUN, [keyof typeof VERB, number][]][] = [
    ["aa", [["added", s.aaAdded], ["modified", s.aaModified], ["removed", s.aaRemoved], ["moved", s.aaMoved]]],
    ["section", [["changed", s.sectionsChanged]]],
    ["bundle", [["added", s.bundlesAdded], ["modified", s.bundlesModified], ["removed", s.bundlesRemoved]]],
    ["folder", [["added", s.foldersAdded], ["modified", s.foldersModified], ["removed", s.foldersRemoved]]],
  ];
  const parts: string[] = [];
  for (const [noun, verbs] of groups) {
    let first = true;
    for (const [verb, n] of verbs) {
      if (n <= 0) continue;
      const v = t(VERB[verb]);
      parts.push(
        first
          ? t("summary.first", { noun: t(NOUN[noun]), n, verb: v })
          : t("summary.next", { n, verb: v }),
      );
      first = false;
    }
  }
  if (s.manifestModified) parts.push(t("summary.manifest"));
  return parts.join(", ");
}

/** 묶음 안을 고치는 편집이 가리키는 묶음. 아니면 null */
const bundleEdited = (op: EditOp): string | null => {
  switch (op.op) {
    case "add_aa": case "add_section": case "set_entry_title": case "set_body": case "delete_entries":
      return op.bundle;
    case "move_entries":
      return op.from;
    default:
      return null;
  }
};

interface Deps { library: typeof useLibrary; tabs: typeof useTabs; ui: typeof useUi; history: typeof useHistory }

/** 시험마다 새 저장소를 만들 수 있도록 공장으로 둔다. api와 deps를 주지 않으면 전역 값을 쓴다 */
export function createEditsStore(injected?: Api, deps?: Partial<Deps>) {
  const a = (): Api => injected ?? defaultApi;
  const library = deps?.library ?? useLibrary;
  const tabs = deps?.tabs ?? useTabs;
  const ui = deps?.ui ?? useUi;
  const history = deps?.history ?? useHistory;

  return create<EditsState>()((set) => {
    const fail = (e: unknown): void => {
      // 읽기만 되는 브랜치를 고치려 했으면 새 브랜치에서 고칠 수 있다고 알린다
      const r = isAppError(e) && e.code === "read_only" ? library.getState().repos.find((x) => x.key === e.key) : undefined;
      if (r && r.linked && !r.editable && !r.empty && !r.needsAppUpdate) {
        ui.getState().setFlash(t("edit.readOnlyHint"), {
          label: t("edit.readOnlyHint.action"),
          run: () => ui.getState().openDialog({ kind: "newBranch", repoKey: r.key, moveChanges: false }),
        });
        return;
      }
      ui.getState().setFlash(errorMessage(e));
    };

    /** 저장소별 차례 줄. 편집, 실행 취소, 다시 실행, 저장 지점이 부른 순서대로 백엔드에 닿게 한다. 앞의 것이 실패해도 뒤의 것은 간다 */
    const tails = new Map<string, Promise<unknown>>();
    /** 저장소마다 지금 도는 차례가 줄에 들어온 때의 서랍. 같은 저장소의 차례는 하나씩 돌므로 하나만 적으면 된다 */
    const queuedIn = new Map<string, number>();
    const enqueue = <T,>(repoKey: string, job: () => Promise<T>): Promise<T> => {
      const drawer = currentDrawer();
      const run = (tails.get(repoKey) ?? Promise.resolve()).then(async () => {
        queuedIn.set(repoKey, drawer);
        try {
          return await job();
        } finally {
          queuedIn.delete(repoKey);
        }
      });
      const tail = run.catch(() => undefined);
      tails.set(repoKey, tail);
      void tail.then(() => {
        if (tails.get(repoKey) === tail) tails.delete(repoKey);
      });
      return run;
    };

    /** 저장소별 읽기 순번. 가장 나중에 시작한 읽기만 반영한다(늦게 끝난 앞의 읽기가 새 값을 덮지 않게) */
    const readSeq = new Map<string, number>();
    const startRead = (repoKey: string): number => {
      const n = (readSeq.get(repoKey) ?? 0) + 1;
      readSeq.set(repoKey, n);
      return n;
    };

    const loadPending = async (repoKey: string): Promise<void> => {
      const mine = startRead(repoKey);
      const view = await a().pending(repoKey);
      if (readSeq.get(repoKey) !== mine) return;
      set((s) => ({ pending: { ...s.pending, [repoKey]: view } }));
    };

    /**
     * 바뀐 뒤: 화면을 다시 읽게 하고 pending을 읽는다. 여기서 난 오류는 flash로만 알린다(편집은 이미 끝났다).
     * 줄에 들어온 뒤 서랍이 바뀌었으면 그 저장소는 새 서랍의 것이 아니므로 읽지도 알리지도 않는다
     */
    const afterChange = async (repoKey: string): Promise<void> => {
      const queued = queuedIn.get(repoKey);
      const stale = (): boolean => queued !== undefined && queued !== currentDrawer();
      if (stale()) return;
      try {
        await library.getState().changed(repoKey);
      } catch (e) {
        if (!stale()) fail(e);
      }
      if (stale()) return;
      try {
        await loadPending(repoKey);
      } catch (e) {
        if (!stale()) fail(e);
      }
    };

    /** 열린 묶음 탭이 들고 있는 이름을 저장된 이름으로 맞춘다(이름 바꾸기, 실행 취소, 다시 실행 뒤). 읽지 못한 탭은 그대로 둔다 */
    const refreshTabTitles = async (repoKey: string): Promise<void> => {
      const open = tabs.getState().tabs.filter((x) => x.target.repoKey === repoKey && x.title !== null && x.target.kind === "bundle");
      await Promise.all(
        open.map(async (x) => {
          try {
            const name = (await a().bundle(repoKey, x.target.id)).info.title;
            if (name) tabs.getState().setTitle(x.id, name);
          } catch {
            // 사라졌거나 읽지 못했다: 낡은 이름이라도 그대로 둔다
          }
        }),
      );
    };

    const closeBundleTabs = (repoKey: string, ids: string[]): void => {
      for (const id of ids) tabs.getState().close(tabIdOf({ kind: "bundle", repoKey, id }));
    };

    /** 폴더 안(자손)의 폴더와 묶음. 읽지 못하면 아는 만큼만 */
    const descendants = async (repoKey: string, folder: string): Promise<{ folders: string[]; bundles: string[] }> => {
      const folders: string[] = [];
      const bundles: string[] = [];
      const walk = async (id: string): Promise<void> => {
        const c = await a().children(repoKey, id);
        bundles.push(...c.bundles.map((b) => b.id));
        for (const f of c.folders) {
          folders.push(f.id);
          await walk(f.id);
        }
      };
      try {
        await walk(folder);
      } catch {
        // 아는 만큼만 닫는다
      }
      return { folders, bundles };
    };

    /**
     * 고른 것이 없어졌으면 옮긴다: 묶음이 살아 있는 AA면 그 묶음으로(AA를 지울 때마다 트리가 저장소 줄로 뛰지 않게),
     * 그 밖에는 그 저장소 줄로. 비우면 지금 다루는 저장소가 활성 탭의 저장소로 뛰어, 방금 바꾼 저장소의 실행 취소가 꺼진다
     */
    const leaveGoneSelection = (
      repoKey: string,
      gone: (sel: NonNullable<ReturnType<typeof ui.getState>["selection"]>) => boolean,
      bundleLives = false,
    ): void => {
      const sel = ui.getState().selection;
      if (!sel || sel.repoKey !== repoKey || sel.kind === "repo" || !gone(sel)) return;
      if (bundleLives && sel.kind === "aa" && sel.bundleId) ui.getState().select({ repoKey, kind: "bundle", id: sel.bundleId });
      else ui.getState().select({ repoKey, kind: "repo", id: repoKey });
    };

    /** 실행 취소·다시 실행·되돌리기 뒤: 고른 AA가 없으면 그 묶음으로, 묶음이나 폴더가 없으면 그 저장소 줄로 옮긴다 */
    const validateSelection = async (repoKey: string): Promise<void> => {
      const sel = ui.getState().selection;
      if (!sel || sel.repoKey !== repoKey) return;
      if (sel.kind === "folder") {
        try {
          if (!(await a().folder(repoKey, sel.id)).some((f) => f.id === sel.id)) leaveGoneSelection(repoKey, (x) => x === sel);
        } catch {
          // 읽지 못했다: 그대로 둔다
        }
        return;
      }
      const bundleId = sel.kind === "aa" ? sel.bundleId : sel.kind === "bundle" ? sel.id : undefined;
      if (!bundleId) return;
      try {
        const view = await a().bundle(repoKey, bundleId);
        if (sel.kind === "aa" && !view.entries.some((e) => e.id === sel.id)) leaveGoneSelection(repoKey, (x) => x === sel, true);
      } catch (e) {
        if (isAppError(e) && e.code === "unknown_bundle") leaveGoneSelection(repoKey, (x) => x === sel);
      }
    };

    /** 실행 취소·다시 실행 뒤: 대상이 없어진 묶음 탭을 닫는다. 읽지 못한 탭은 그대로 둔다 */
    const closeGoneTabs = async (repoKey: string): Promise<void> => {
      const open = tabs.getState().tabs.filter((x) => x.target.repoKey === repoKey && x.target.kind === "bundle");
      await Promise.all(
        open.map(async (x) => {
          try {
            await a().bundle(repoKey, x.target.id);
          } catch (e) {
            if (isAppError(e) && e.code === "unknown_bundle") tabs.getState().close(x.id);
          }
        }),
      );
    };

    /** 되돌리기가 거절된 까닭과 다음에 할 일. 이미 있다는 오류는 부른 쪽이 보이므로 알리지 않는다 */
    const failRestore = (op: RestoreOp, retry: (op: RestoreOp) => Promise<unknown>) => (e: unknown): void => {
      if (!isAppError(e)) return fail(e);
      switch (e.code) {
        case "already_exists":
          return;
        case "unknown_bundle": {
          // AA를 되살리다 막혔으면 같은 지점으로 그 묶음을 되살리는 단추를 붙인다
          if (op.kind !== "item") return ui.getState().setFlash(t("restore.bundleGone"));
          const bundle = e.bundle;
          return ui.getState().setFlash(t("restore.bundleGone"), {
            label: t("restore.bundleGone.action"),
            run: () => void retry({ kind: "bundle", point: op.point, id: bundle }).catch(() => undefined),
          });
        }
        case "bad_destination":
          return ui.getState().setFlash(t("restore.parentGone"));
        default:
          return fail(e);
      }
    };

    /** 무엇이 바뀌었는지 모를 때: 탭 이름, 고른 것, 탭을 모두 맞춘다 */
    const settleViews = async (repoKey: string): Promise<void> => {
      await refreshTabTitles(repoKey);
      await validateSelection(repoKey);
      await closeGoneTabs(repoKey);
    };

    /** 실행 취소, 다시 실행, 되돌리기: 무엇이 바뀌었는지 모르므로 탭 이름, 고른 것, 탭을 모두 맞춘다 */
    const step = async (repoKey: string, run: () => Promise<EditOutcome>, report: (e: unknown) => void = fail): Promise<EditOutcome> => {
      let out: EditOutcome;
      try {
        out = await run();
      } catch (e) {
        report(e);
        throw e;
      }
      if (!out.changed) return out;
      await afterChange(repoKey);
      await settleViews(repoKey);
      return out;
    };

    const restore = (repoKey: string, op: RestoreOp): Promise<EditOutcome> =>
      enqueue(repoKey, () => step(repoKey, () => a().restore(repoKey, op), failRestore(op, (next) => restore(repoKey, next))));

    return {
      pending: {},
      idle: async (repoKey) => {
        await tails.get(repoKey);
      },
      apply: (repoKey, op) => enqueue(repoKey, async () => {
        const near = op.op === "delete_folder" ? await descendants(repoKey, op.id) : null;
        let out: EditOutcome;
        try {
          out = await a().edit(repoKey, op);
        } catch (e) {
          fail(e);
          throw e;
        }
        const edited = bundleEdited(op);
        if (edited) {
          const id = tabIdOf({ kind: "bundle", repoKey, id: edited });
          if (tabs.getState().tabs.some((x) => x.id === id)) tabs.getState().pin({ kind: "bundle", repoKey, id: edited });
        }
        if (!out.changed) return out;
        switch (op.op) {
          case "delete_bundle":
            closeBundleTabs(repoKey, [op.id]);
            leaveGoneSelection(repoKey, (x) => (x.kind === "bundle" && x.id === op.id) || (x.kind === "aa" && x.bundleId === op.id));
            break;
          case "delete_folder": {
            const bundles = [...(near?.bundles ?? [])];
            const folders = [op.id, ...(near?.folders ?? [])];
            closeBundleTabs(repoKey, bundles);
            leaveGoneSelection(
              repoKey,
              (x) =>
                (x.kind === "folder" && folders.includes(x.id)) ||
                (x.kind === "bundle" && bundles.includes(x.id)) ||
                (x.kind === "aa" && !!x.bundleId && bundles.includes(x.bundleId)),
            );
            break;
          }
          case "delete_entries":
            leaveGoneSelection(repoKey, (x) => x.kind === "aa" && x.bundleId === op.bundle && op.ids.includes(x.id), true);
            break;
          default:
        }
        await afterChange(repoKey);
        if (op.op === "rename_folder" || op.op === "rename_bundle") await refreshTabTitles(repoKey);
        return out;
      }),
      copy: (fromKey, source, toKey, dest) => enqueue(toKey, async () => {
        let out: CopyOutcome;
        try {
          out = await a().copy(fromKey, source, toKey, dest);
        } catch (e) {
          fail(e);
          throw e;
        }
        if (out.changed) await afterChange(toKey);
        return out;
      }),
      importMlt: (repoKey, parent, files, onProgress) => enqueue(repoKey, async () => {
        let out: ImportOutcome;
        try {
          out = await a().importMlt(repoKey, parent, files, onProgress);
        } catch (e) {
          fail(e);
          throw e;
        }
        if (out.changed) await afterChange(repoKey);
        return out;
      }),
      undo: (repoKey) => enqueue(repoKey, async () => void (await step(repoKey, () => a().undo(repoKey)))),
      redo: (repoKey) => enqueue(repoKey, async () => void (await step(repoKey, () => a().redo(repoKey)))),
      restore: (repoKey, op) => restore(repoKey, op),
      savePoint: (repoKey, message) => enqueue(repoKey, async () => {
        try {
          await a().savePoint(repoKey, message);
        } catch (e) {
          fail(e);
          throw e;
        }
        await afterChange(repoKey);
        history.getState().invalidate(repoKey);
      }),
      publish: (repoKey, branch, message, allowCopy = false) => enqueue(repoKey, async () => {
        let out: PublishOutcome;
        try {
          out = await a().publish(repoKey, branch, message, allowCopy);
        } catch (e) {
          // 올린 뒤의 뒷단계에서 실패했을 수 있다: 화면이 백엔드가 지금 가진 것을 보이게 다시 읽고 오류를 다시 던진다
          await afterChange(repoKey);
          history.getState().invalidate(repoKey);
          throw e;
        }
        await afterChange(repoKey);
        history.getState().invalidate(repoKey);
        if (out.merged) await settleViews(repoKey);
        return out;
      }),
      firstPublish: (repoKey, name, pendingMessage) =>
        enqueue(repoKey, async () => {
          try {
            return await a().firstPublish(repoKey, name, pendingMessage);
          } catch (e) {
            // 키가 바뀐 채 실패했을 수 있어 옛 키로 읽는 것은 실패해도 flash만 한다
            await afterChange(repoKey);
            history.getState().invalidate(repoKey);
            throw e;
          }
        }),
      reload: (repoKey) => enqueue(repoKey, async () => {
        try {
          await loadPending(repoKey);
        } catch (e) {
          fail(e);
        }
        await settleViews(repoKey);
      }),
      branchChanged: async (repoKey) => {
        startRead(repoKey);
        set((s) => {
          if (!(repoKey in s.pending)) return s;
          const { [repoKey]: _gone, ...pending } = s.pending;
          return { pending };
        });
        const repo = library.getState().repos.find((r) => r.key === repoKey);
        if (!repo || !keepsDraft(repo)) return;
        try {
          await loadPending(repoKey);
        } catch (e) {
          fail(e);
        }
      },
      rekey: (from, to) => {
        startRead(from);
        startRead(to);
        set((s) => {
          const { [from]: moved, ...rest } = s.pending;
          return moved ? { pending: { ...rest, [to]: moved } } : s;
        });
      },
      createLocal: async (title) => {
        let info: RepoInfo;
        try {
          info = await a().createLocal(title);
        } catch (e) {
          fail(e);
          throw e;
        }
        await afterChange(info.key);
        return info;
      },
      deleteLocal: async (repoKey) => {
        try {
          await a().deleteLocal(repoKey);
        } catch (e) {
          fail(e);
          throw e;
        }
        startRead(repoKey); // 아직 끝나지 않은 읽기가 지운 저장소의 값을 되살리지 못하게 한다
        tabs.getState().dropRepo(repoKey);
        if (ui.getState().selection?.repoKey === repoKey) ui.getState().select(null);
        library.getState().forget(repoKey);
        set((s) => {
          const { [repoKey]: _gone, ...pending } = s.pending;
          return { pending };
        });
      },
      reset: () => {
        for (const key of [...readSeq.keys()]) startRead(key);
        tails.clear();
        set({ pending: {} });
      },
      load: async () => {
        const keys = library.getState().repos.filter(keepsDraft).map((r) => r.key);
        // 읽지 못한 저장소는 이전 값을 그대로 둔다
        await Promise.all(keys.map((k) => loadPending(k).catch(() => undefined)));
        const local = new Set(library.getState().repos.filter(keepsDraft).map((r) => r.key));
        set((s) => {
          const gone = Object.keys(s.pending).filter((k) => !local.has(k));
          if (gone.length === 0) return s;
          return { pending: Object.fromEntries(Object.entries(s.pending).filter(([k]) => local.has(k))) };
        });
      },
    };
  });
}

export const useEdits = createEditsStore();
onDrawerChange(() => useEdits.getState().reset());
