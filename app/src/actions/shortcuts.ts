/** "Mod+Shift+C" 형식의 단축키를 다룬다. Mod는 macOS에서 Cmd, 그 밖에서 Ctrl이다 */

const ARROWS: Record<string, string> = { ArrowUp: "↑", ArrowDown: "↓" };

interface Parsed { mod: boolean; shift: boolean; alt: boolean; key: string }

function parse(shortcut: string): Parsed {
  const parts = shortcut.split("+");
  const key = (parts.pop() ?? "").toLowerCase();
  return { mod: parts.includes("Mod"), shift: parts.includes("Shift"), alt: parts.includes("Alt"), key };
}

/** 눌린 보조 키가 정확히 같고 글쇠가 같을 때만 참이다 */
export function matches(shortcut: string, e: KeyboardEvent, isMac: boolean): boolean {
  const p = parse(shortcut);
  const meta = !!e.metaKey;
  const ctrl = !!e.ctrlKey;
  if (p.mod !== (isMac ? meta : ctrl)) return false;
  if (isMac ? ctrl : meta) return false;
  if (p.shift !== !!e.shiftKey || p.alt !== !!e.altKey) return false;
  return (e.key ?? "").toLowerCase() === p.key;
}

/** 복사, 잘라내기, 붙여넣기(Mod+C, X, V)나 위아래로 옮기기(Alt+위, 아래)의 키인가. 트리와 판이 초점이 있는 줄을 먼저 고르는 데 쓴다 */
export function isTransferKey(e: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">, isMac: boolean): boolean {
  if (e.shiftKey) return false;
  const key = (e.key ?? "").toLowerCase();
  if (e.altKey) return !e.metaKey && !e.ctrlKey && (key === "arrowup" || key === "arrowdown");
  return (isMac ? !!e.metaKey && !e.ctrlKey : !!e.ctrlKey && !e.metaKey) && (key === "c" || key === "x" || key === "v");
}

/** macOS는 "⇧⌘C", 그 밖은 "Ctrl+Shift+C" */
export function formatShortcut(shortcut: string, isMac: boolean): string {
  const p = parse(shortcut);
  const raw = shortcut.split("+").pop()!;
  const key = p.key.length === 1 ? p.key.toUpperCase() : (ARROWS[raw] ?? raw);
  if (isMac) return `${p.alt ? "⌥" : ""}${p.shift ? "⇧" : ""}${p.mod ? "⌘" : ""}${key}`;
  return [p.mod ? "Ctrl" : "", p.alt ? "Alt" : "", p.shift ? "Shift" : "", key].filter(Boolean).join("+");
}
