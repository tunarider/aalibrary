/** 목록에서 키가 옮겨 갈 줄 번호: 위아래 화살표, Home, End. 그 키가 아니면 null */
export function rovingIndex(key: string, at: number, count: number): number | null {
  if (count === 0) return null;
  switch (key) {
    case "ArrowDown": return Math.min(at + 1, count - 1);
    case "ArrowUp": return Math.max(at - 1, 0);
    case "Home": return 0;
    case "End": return count - 1;
    default: return null;
  }
}
