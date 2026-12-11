let macOverride: boolean | null = null;

/** 시험에서 운영체제를 바꿔 끼운다. null이면 되돌린다 */
export function setMacForTests(value: boolean | null): void {
  macOverride = value;
}

export function isMac(): boolean {
  return macOverride ?? /Macintosh|Mac OS X/.test(navigator.userAgent);
}

export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** 시스템 메뉴를 쓰는가: macOS의 Tauri 안에서만 */
export function usesNativeMenu(): boolean {
  return isMac() && isTauri();
}
