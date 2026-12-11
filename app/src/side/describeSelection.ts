import type { BundleView, EntryView } from "../api";
import type { Tab } from "../state/tabs";
import type { Selection } from "../state/ui";

export type AaEntry = Extract<EntryView, { kind: "aa" }>;

export type Described =
  | { kind: "aa"; repoKey: string; bundleId: string; view: BundleView; entry: AaEntry; no: number }
  | { kind: "bundle"; repoKey: string; bundleId: string; view: BundleView | null }
  | { kind: "folder"; repoKey: string; id: string }
  | { kind: "repo"; repoKey: string }
  | { kind: "none" };

export interface DescribeInput {
  selection: Selection | null;
  activeTab: Tab | null;
  /** `${repoKey}:${bundleId}` → 읽어 둔 묶음 */
  bundles: Record<string, BundleView>;
}

/** 속성 패널과 상태 막대가 무엇을 보일지 정한다 */
export function describeSelection({ selection, activeTab, bundles }: DescribeInput): Described {
  const tab = activeTab?.target ?? null;

  if (selection?.kind === "aa" && selection.bundleId) {
    const view = bundles[`${selection.repoKey}:${selection.bundleId}`];
    const aas = view?.entries.filter((e): e is AaEntry => e.kind === "aa") ?? [];
    const at = aas.findIndex((e) => e.id === selection.id);
    if (view && at >= 0) {
      return { kind: "aa", repoKey: selection.repoKey, bundleId: selection.bundleId, view, entry: aas[at], no: at + 1 };
    }
  }

  const bundleOf = (repoKey: string, bundleId: string): Described => ({
    kind: "bundle", repoKey, bundleId, view: bundles[`${repoKey}:${bundleId}`] ?? null,
  });
  // 고른 폴더나 저장소는 열린 묶음 탭보다 앞선다
  if (selection?.kind === "folder") return { kind: "folder", repoKey: selection.repoKey, id: selection.id };
  if (selection?.kind === "repo") return { kind: "repo", repoKey: selection.repoKey };
  // 고른 것이 묶음이거나 없으면 지금 보는 묶음 탭
  if (tab?.kind === "bundle") return bundleOf(tab.repoKey, tab.id);
  if (selection?.kind === "bundle") return bundleOf(selection.repoKey, selection.id);
  // 저장 지점, 이전 모습, 검토 탭은 그 저장소
  if (tab) return { kind: "repo", repoKey: tab.repoKey };
  return { kind: "none" };
}
