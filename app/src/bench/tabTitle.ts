import type { Children, RepoInfo } from "../api";
import { t } from "../i18n";
import { belongsToRepo } from "../nav/treeModel";
import type { Tab } from "../state/tabs";

export interface TitleSources {
  repos: RepoInfo[];
  bundles: Record<string, { info: { title: string }; folders?: { name: string }[] }>;
  /** 읽어 둔 받은 제안(검토 탭의 제목과 보낸 사람) */
  incoming?(repoKey: string, number: number): { title: string; author: string } | undefined;
  /** 트리가 읽어 둔 폴더와 저장소의 자식 */
  children: Map<string, Children>;
}

export interface TabLook {
  title: string;
  /** 같은 이름의 묶음 탭이 둘 이상일 때만: 위 폴더 이름(맨 위면 저장소 이름). 위 폴더를 아직 모르면 null */
  hint: string | null;
  tooltip: string;
}

const lastOf = <T,>(xs: T[]): T | undefined => xs[xs.length - 1];

/** 이미 읽어 둔 것에서만 찾는다. 모르면 자리 표시. `tabs`는 지금 열린 탭 전부(같은 이름을 가려내는 데 쓴다) */
export function tabTitle(tab: Tab, src: TitleSources, tabs: Tab[] = [tab]): TabLook {
  const { kind, repoKey, id } = tab.target;
  const repo = src.repos.find((r) => r.key === repoKey)?.title ?? repoKey;
  const place = (name: string): string => `${repo} › ${name}`;
  if (kind === "review") {
    const n = Number(id);
    const known = tab.title ?? src.incoming?.(repoKey, n)?.title ?? null;
    const sender = src.incoming?.(repoKey, n)?.author;
    return {
      title: known ? t("review.tabName", { n: id, title: known }) : t("review.tabNameBare", { n: id }),
      hint: null,
      tooltip: [repo, ...(sender ? [sender] : []), `#${id}`].join(" · "),
    };
  }
  // 저장 지점 탭과 이전 모습 탭의 이름은 그 탭이 읽어서 붙인다
  if (kind === "point" || kind === "versions") {
    const title = tab.title || t("tabs.placeholder");
    return { title, hint: null, tooltip: place(title) };
  }
  const view = src.bundles[`${repoKey}:${id}`];
  const title = tab.title || view?.info.title || nameInTree(src.children, repoKey, "bundle", id) || t("tabs.placeholder");
  const chain = view?.folders?.map((f) => f.name);
  const tooltip = [repo, ...(chain ?? []), title].join(" › ");
  const twin = tabs.some((o) => o.id !== tab.id && o.target.kind === "bundle" && bundleName(o, src) === title);
  // 위 폴더를 아직 모르면(읽지 않은 탭) 덧붙이지 않는다: 저장소 이름으로 짐작하면 안쪽 묶음에는 틀린 말이다
  const hint = twin && chain !== undefined ? (lastOf(chain) ?? repo) : null;
  return { title, hint, tooltip };
}

function bundleName(tab: Tab, src: TitleSources): string {
  const { repoKey, id } = tab.target;
  return tab.title || src.bundles[`${repoKey}:${id}`]?.info.title || nameInTree(src.children, repoKey, "bundle", id) || t("tabs.placeholder");
}

/** 트리가 읽어 둔 자식에서 폴더나 묶음의 이름을 찾는다. 모르면 null */
export function nameInTree(children: Map<string, Children>, repoKey: string, kind: "folder" | "bundle", id: string): string | null {
  for (const [node, kids] of children) {
    if (!belongsToRepo(node, repoKey)) continue;
    const hit = kind === "folder" ? kids.folders.find((f) => f.id === id)?.name : kids.bundles.find((b) => b.id === id)?.title;
    if (hit) return hit;
  }
  return null;
}
