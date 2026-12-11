import { describe, expect, it } from "vitest";
import { formatShortcut, isTransferKey, matches } from "./shortcuts";

const ev = (o: Partial<KeyboardEvent>): KeyboardEvent => o as KeyboardEvent;

describe("matches", () => {
  it("macOS에서 Mod는 Cmd다", () => {
    expect(matches("Mod+Shift+C", ev({ key: "c", metaKey: true, shiftKey: true }), true)).toBe(true);
  });
  it("그 밖에서 Mod는 Ctrl이다", () => {
    expect(matches("Mod+Shift+C", ev({ key: "c", ctrlKey: true, shiftKey: true }), false)).toBe(true);
  });
  it("macOS에서 Ctrl은 Mod가 아니다", () => {
    expect(matches("Mod+Shift+C", ev({ key: "c", ctrlKey: true, shiftKey: true }), true)).toBe(false);
  });
  it("더 눌린 보조 키가 있으면 아니다", () => {
    expect(matches("Mod+W", ev({ key: "w", ctrlKey: true, shiftKey: true }), false)).toBe(false);
    expect(matches("Mod+W", ev({ key: "w", ctrlKey: true, altKey: true }), false)).toBe(false);
    expect(matches("Mod+W", ev({ key: "w", ctrlKey: true, metaKey: true }), false)).toBe(false);
    expect(matches("Mod+W", ev({ key: "w", ctrlKey: true }), false)).toBe(true);
  });
  it("Shift가 눌려 대문자로 와도 글쇠는 같다", () => {
    expect(matches("Mod+Shift+C", ev({ key: "C", ctrlKey: true, shiftKey: true }), false)).toBe(true);
  });
  it("보조 키 없는 글쇠", () => {
    expect(matches("F5", ev({ key: "F5" }), false)).toBe(true);
    expect(matches("F5", ev({ key: "F5", shiftKey: true }), false)).toBe(false);
    expect(matches("F5", ev({ key: "F6" }), false)).toBe(false);
  });
});

describe("formatShortcut", () => {
  it("macOS는 기호, 그 밖은 Ctrl+ 형식", () => {
    expect(formatShortcut("Mod+Shift+C", true)).toBe("⇧⌘C");
    expect(formatShortcut("Mod+Shift+C", false)).toBe("Ctrl+Shift+C");
    expect(formatShortcut("F5", true)).toBe("F5");
    expect(formatShortcut("F5", false)).toBe("F5");
    expect(formatShortcut("Mod+F", true)).toBe("⌘F");
  });
});

describe("위아래 옮기기와 복사 키", () => {
  it("Alt+ArrowUp은 Alt와 방향키가 모두 맞을 때만 맞는다", () => {
    expect(matches("Alt+ArrowUp", ev({ key: "ArrowUp", altKey: true }), false)).toBe(true);
    expect(matches("Alt+ArrowUp", ev({ key: "ArrowUp" }), false)).toBe(false);
  });
  it("화살표는 기호로 보인다", () => {
    expect(formatShortcut("Alt+ArrowDown", false)).toBe("Alt+↓");
    expect(formatShortcut("Alt+ArrowUp", true)).toBe("⌥↑");
  });
  it("isTransferKey는 Mod+C, X, V와 Alt+위아래만 참이다", () => {
    expect(isTransferKey(ev({ key: "c", ctrlKey: true }), false)).toBe(true);
    expect(isTransferKey(ev({ key: "V", metaKey: true }), true)).toBe(true);
    expect(isTransferKey(ev({ key: "c", ctrlKey: true, shiftKey: true }), false)).toBe(false);
    expect(isTransferKey(ev({ key: "c", ctrlKey: true }), true)).toBe(false);
    expect(isTransferKey(ev({ key: "ArrowDown", altKey: true }), false)).toBe(true);
    expect(isTransferKey(ev({ key: "ArrowDown" }), false)).toBe(false);
    expect(isTransferKey(ev({ key: "a", ctrlKey: true }), false)).toBe(false);
  });
});
