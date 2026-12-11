import { create } from "zustand";
import type { Carry } from "../transfer/plan";
import type { useLibrary } from "./library";

export interface Clip { carry: Carry; cut: boolean }
export interface ClipboardState {
  /** 앱 안에서만 담아 두는 것. 운영체제 클립보드는 건드리지 않는다 */
  clip: Clip | null;
  copy(c: Carry): void;
  cut(c: Carry): void;
  clear(): void;
}

/** 시험마다 새 저장소를 만들 수 있도록 공장으로 둔다 */
export function createClipboardStore() {
  return create<ClipboardState>()((set) => ({
    clip: null,
    copy: (carry) => set({ clip: { carry, cut: false } }),
    cut: (carry) => set({ clip: { carry, cut: true } }),
    clear: () => set({ clip: null }),
  }));
}

export const useClipboard = createClipboardStore();

/** 저장소가 목록에서 사라지면 그 저장소의 담아 둔 것을 비운다. 해제하는 함수를 돌려준다 */
export function clearClipOfRemovedRepos(clipboard: typeof useClipboard, library: typeof useLibrary): () => void {
  return library.subscribe((s) => {
    const clip = clipboard.getState().clip;
    if (clip && !s.repos.some((r) => r.key === clip.carry.repoKey)) clipboard.getState().clear();
  });
}
