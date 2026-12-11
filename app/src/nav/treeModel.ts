import type { AppError, BundleInfo, Children, FolderInfo, ItemInfo, RepoInfo } from "../api";

/** "repo:<key>" | "folder:<key>:<id>" | "bundle:<key>:<id>" (AA 줄은 "aa:<key>:<bundleId>:<id>") */
export type NodeId = string;

export type Row =
  | { type: "repo"; id: NodeId; depth: 0; repo: RepoInfo; expanded: boolean }
  /** path: 최상위부터 이 폴더까지의 폴더 ID(자기 자신 포함) */
  | { type: "folder"; id: NodeId; depth: number; repoKey: string; folder: FolderInfo; expanded: boolean; path: string[] }
  /** path: 최상위부터 이 묶음이 든 폴더까지의 폴더 ID. 최상위 묶음은 [] */
  | { type: "bundle"; id: NodeId; depth: number; repoKey: string; bundle: BundleInfo; expanded: boolean; path: string[] }
  | { type: "aa"; id: NodeId; depth: number; repoKey: string; bundleId: string; item: ItemInfo }
  | { type: "section"; id: NodeId; depth: number; repoKey: string; bundleId: string; item: ItemInfo }
  | { type: "note"; id: NodeId; depth: number; note: "loading" | "empty" | "no_content" | "error"; error?: AppError };

export interface TreeData {
  repos: RepoInfo[];
  expanded: Set<NodeId>;
  /** 읽어 온 폴더와 저장소의 자식 */
  children: Map<NodeId, Children>;
  /** 읽어 온 묶음의 항목 */
  items: Map<NodeId, ItemInfo[]>;
  failed: Map<NodeId, AppError>;
}

export const repoNodeId = (key: string): NodeId => `repo:${key}`;
export const folderNodeId = (key: string, id: string): NodeId => `folder:${key}:${id}`;
export const bundleNodeId = (key: string, id: string): NodeId => `bundle:${key}:${id}`;

export interface ParsedNode { kind: "repo" | "folder" | "bundle"; repoKey: string; id: string }

/** 저장소 키와 ID에는 ":"가 없다 */
export function parseNodeId(node: NodeId): ParsedNode | null {
  const [kind, repoKey, id] = node.split(":");
  if (kind === "repo" && repoKey) return { kind, repoKey, id: repoKey };
  if ((kind === "folder" || kind === "bundle") && repoKey && id) return { kind, repoKey, id };
  return null;
}

/** 이 저장소 아래의 노드인가 */
export function belongsToRepo(node: NodeId, repoKey: string): boolean {
  return parseNodeId(node)?.repoKey === repoKey;
}

/** 저장소의 키가 바뀌었을 때의 노드 ID. 다른 저장소의 노드는 그대로 */
export function rekeyNodeId(node: NodeId, from: string, to: string): NodeId {
  const p = parseNodeId(node);
  if (!p || p.repoKey !== from) return node;
  return p.kind === "repo" ? repoNodeId(to) : `${p.kind}:${to}:${p.id}`;
}

/** 저장소와 폴더 사슬 — 어떤 묶음이나 폴더를 드러내려면 펼쳐야 하는 노드들 */
export function ancestorsOf(repoKey: string, folders: FolderInfo[]): NodeId[] {
  return [repoNodeId(repoKey), ...folders.map((f) => folderNodeId(repoKey, f.id))];
}

/** 펼친 노드를 눈에 보이는 줄의 평평한 목록으로 바꾼다 */
export function flatten(data: TreeData): Row[] {
  const out: Row[] = [];
  /** 이미 낸 폴더와 묶음. 옮기는 사이 두 부모의 목록에 함께 있으면 먼저 나온 자리만 남긴다(같은 ID의 줄이 둘이면 화면이 줄을 놓친다) */
  const emitted = new Set<NodeId>();

  const note = (parent: NodeId, depth: number, kind: "loading" | "empty" | "no_content" | "error", error?: AppError): void => {
    out.push({ type: "note", id: `note:${parent}`, depth, note: kind, ...(error ? { error } : {}) });
  };

  const walkChildren = (node: NodeId, repoKey: string, depth: number, path: string[]): void => {
    const err = data.failed.get(node);
    if (err) return note(node, depth, "error", err);
    const kids = data.children.get(node);
    if (!kids) return note(node, depth, "loading");
    if (kids.folders.length === 0 && kids.bundles.length === 0) return note(node, depth, "empty");
    for (const folder of kids.folders) {
      const id = folderNodeId(repoKey, folder.id);
      if (emitted.has(id)) continue;
      emitted.add(id);
      const expanded = data.expanded.has(id);
      const own = [...path, folder.id];
      out.push({ type: "folder", id, depth, repoKey, folder, expanded, path: own });
      if (expanded) walkChildren(id, repoKey, depth + 1, own);
    }
    for (const b of kids.bundles) {
      const id = bundleNodeId(repoKey, b.id);
      if (emitted.has(id)) continue;
      emitted.add(id);
      const expanded = data.expanded.has(id);
      out.push({ type: "bundle", id, depth, repoKey, bundle: b, expanded, path });
      if (expanded) walkItems(id, repoKey, b.id, depth + 1);
    }
  };

  const walkItems = (node: NodeId, repoKey: string, bundleId: string, depth: number): void => {
    const err = data.failed.get(node);
    if (err) return note(node, depth, "error", err);
    const list = data.items.get(node);
    if (!list) return note(node, depth, "loading");
    if (list.length === 0) return note(node, depth, "empty");
    for (const item of list) {
      const type = item.kind === "section" ? "section" : "aa";
      out.push({ type, id: `aa:${repoKey}:${bundleId}:${item.id}`, depth, repoKey, bundleId, item });
    }
  };

  const walkRepo = (repo: RepoInfo): void => {
    const id = repoNodeId(repo.key);
    const expanded = data.expanded.has(id);
    out.push({ type: "repo", id, depth: 0, repo, expanded });
    if (!expanded) return;
    if (repo.empty) note(id, 1, "no_content");
    else walkChildren(id, repo.key, 1, []);
  };

  // 저장소는 목록(repos)이 준 순서 그대로다. 순서는 사용자가 끌어서 바꾼다
  for (const repo of data.repos) walkRepo(repo);
  return out;
}

/** 글의 처음 비지 않은 줄(앞뒤 공백 없이). 없으면 빈 글자 */
export const firstLine = (text: string): string => text.split("\n").map((l) => l.trim()).find((l) => l !== "") ?? "";

/** AA의 표시 이름: 제목, 없으면 본문(또는 미리보기)의 첫 줄, 그것도 없으면 untitled */
export const aaLabel = (title: string | null | undefined, text: string, untitled: string): string =>
  title?.trim() || firstLine(text) || untitled;
