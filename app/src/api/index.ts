import { createMock } from "./mock";
import { tauriApi } from "./tauri";
import type { Api, AppError } from "./types";

export { isAppError } from "./guard";
export { createMock } from "./mock";
export type { MockApi } from "./mock";
export type * from "./types";

export type Backend = "tauri" | "mock" | "none";

/** Tauri 안이면 실제 백엔드, 밖이면 개발 중(dev 서버, 시험)일 때만 가짜 백엔드 */
export function pickBackend(inTauri: boolean, dev: boolean): Backend {
  if (inTauri) return "tauri";
  return dev ? "mock" : "none";
}

const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
const backend = pickBackend(inTauri, import.meta.env.DEV || import.meta.env.MODE === "test");

/** 백엔드가 없을 때: 모든 호출이 실패한다. 화면은 hasBackend()를 보고 안내 화면을 띄운다 */
const noBackend = new Proxy({} as Api, {
  get: () => () => Promise.reject({ code: "internal", detail: "no backend" } satisfies AppError),
});

let available = backend !== "none";

/** 처음 불러올 때 한 번 고른다 */
export let api: Api = backend === "tauri" ? tauriApi : backend === "mock" ? createMock() : noBackend;

/** 부를 백엔드가 있는가. 배포판을 Tauri 밖에서 열었으면 false */
export function hasBackend(): boolean {
  return available;
}

/** 시험에서 구현을 바꿔 끼운다. null이면 백엔드가 없는 상태 */
export function setApiForTests(next: Api | null): void {
  api = next ?? noBackend;
  available = next !== null;
}
