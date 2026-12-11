import type { ReactNode } from "react";

export type ToolIcon =
  | "edit.undo" | "edit.redo"
  | "repo.new" | "repo.add" | "repo.refresh"
  | "folder.new" | "bundle.new" | "aa.new" | "section.new"
  | "item.copy" | "item.cut" | "item.paste" | "item.rename" | "item.delete"
  | "import" | "mlt.export";

/** 더하기 표시(오른쪽 아래). 새로 만드는 단추에 붙인다 */
const plus = <path d="M12.5 10v5M10 12.5h5" />;

/** 도구 모음의 그림. 16칸 그림틀에 선으로 그린다 */
export const TOOL_ICONS: Record<ToolIcon, ReactNode> = {
  "edit.undo": <path d="M6 3L2.5 6.5 6 10M2.5 6.5h7a4 4 0 0 1 0 8H7" />,
  "edit.redo": <path d="M10 3l3.5 3.5L10 10M13.5 6.5h-7a4 4 0 0 0 0 8H9" />,
  "repo.new": <><path d="M2 3.5C2 2.4 4 1.5 6.5 1.5S11 2.4 11 3.5V8M2 3.5V10.5C2 11.6 4 12.5 6.5 12.5H8M2 3.5C2 4.6 4 5.5 6.5 5.5S11 4.6 11 3.5" />{plus}</>,
  "repo.add": <path d="M6.5 9.5l3-3M7 4.5l1.2-1.2a2.5 2.5 0 0 1 3.5 3.5L10.5 8M9 11.5l-1.2 1.2a2.5 2.5 0 0 1-3.5-3.5L5.5 8" />,
  "repo.refresh": <path d="M13 8a5 5 0 1 1-1.5-3.5M13 2.5v3h-3" />,
  "folder.new": <><path d="M8 12.5H1.5V3h4L7 4.5h6.5V8" />{plus}</>,
  "bundle.new": <><path d="M8 14H3V1.5h9V8M5.5 5h4M5.5 8h3" />{plus}</>,
  "aa.new": <><path d="M2 11L5.5 2.5 9 11M3.2 8h4.6" />{plus}</>,
  "section.new": <><path d="M1.5 4h13M1.5 8h7" />{plus}</>,
  "item.copy": <><rect x="5.5" y="5.5" width="8" height="9" rx="1" /><path d="M10.5 3V2.5a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1H3.5" /></>,
  "item.cut": <><circle cx="4" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><path d="M5.3 10.5L12 1.5M10.7 10.5L4 1.5" /></>,
  "item.paste": <><path d="M5.5 3h-2a1 1 0 0 0-1 1v9.5a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1V4a1 1 0 0 0-1-1h-2" /><rect x="5.5" y="1.5" width="5" height="3" rx="1" /></>,
  "item.rename": <path d="M2 14h3l8.5-8.5-3-3L2 11zM9 4l3 3" />,
  "item.delete": <path d="M2.5 4.5h11M6 4.5V2.5h4v2M4 4.5l.7 9.5h6.6l.7-9.5M6.7 7v4.5M9.3 7v4.5" />,
  import: <path d="M8 1.5v8M4.5 6.5L8 10l3.5-3.5M2 11.5v3h12v-3" />,
  "mlt.export": <path d="M8 10V2M4.5 5L8 1.5 11.5 5M2 11.5v3h12v-3" />,
};
