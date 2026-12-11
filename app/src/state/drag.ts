import { create, type StoreApi, type UseBoundStore } from "zustand";
import type { RepoInfo } from "../api";
import { isPlan, planDrag, type DragCarry, type Plan, type Refusal, type Spot } from "../transfer/plan";
import { runTransfer } from "../transfer/run";
import { useLibrary } from "./library";

/** 누른 채 이만큼 넘게 움직여야 끌기가 시작된다 */
export const DRAG_THRESHOLD_PX = 4;
/** 접힌 줄 위에 이만큼 머물면 펼친다 */
export const HOVER_EXPAND_MS = 700;
/** 포인터가 목록의 위아래 끝에서 이 안에 있으면 그쪽으로 굴린다 */
export const EDGE_SCROLL_PX = 24;

export interface DragState {
  /** 끌고 있는 것. 끌기 전이면 null */
  carry: DragCarry | null;
  label: string;
  /** 지금 포인터 아래의 놓는 곳과 그 판단. 놓는 곳이 아니면 null */
  over: { spot: Spot; plan: Plan | Refusal } | null;
  /** 포인터의 화면 좌표. 이름표가 따라다닌다 */
  point: { x: number; y: number };
  /** 마지막으로 놓기가 끝난 것(실행이 성공했을 때만). 취소나 실패면 남지 않는다. 끌기를 시작하면 비운다 */
  landed: { carry: DragCarry; spot: Spot } | null;
  start(carry: DragCarry, label: string): void;
  hover(spot: Spot | null): void;
  move(x: number, y: number): void;
  /** over가 Plan이면 runTransfer를 돌린다. 어느 쪽이든 끌기는 끝난다. 실패 알림은 runTransfer가 하므로 오류는 삼킨다 */
  drop(): Promise<void>;
  cancel(): void;
}

interface Deps {
  repos(): RepoInfo[];
  run(plan: Plan): Promise<void>;
}

const sameSpot = (a: Spot, b: Spot): boolean => JSON.stringify(a) === JSON.stringify(b);

/** 시험에서 저장소 목록과 실행기를 끼울 수 있도록 공장으로 둔다 */
export function createDragStore(deps: Deps): UseBoundStore<StoreApi<DragState>> {
  return create<DragState>()((set, get) => ({
    carry: null,
    label: "",
    over: null,
    point: { x: 0, y: 0 },
    landed: null,
    start: (carry, label) => set({ carry, label, over: null, landed: null }),
    hover: (spot) => {
      const { carry, over } = get();
      if (!carry) return;
      if (spot === null) {
        if (over !== null) set({ over: null });
        return;
      }
      // 같은 줄 위에서 움직이는 동안은 다시 그리지 않는다
      if (over && sameSpot(over.spot, spot)) return;
      set({ over: { spot, plan: planDrag(carry, spot, deps.repos()) } });
    },
    move: (x, y) => set({ point: { x, y } }),
    drop: async () => {
      const { carry, over } = get();
      set({ carry: null, over: null });
      if (!carry || !over || !isPlan(over.plan)) return;
      try {
        await deps.run(over.plan);
        set({ landed: { carry, spot: over.spot } });
      } catch {
        // runTransfer가 이미 알렸다
      }
    },
    cancel: () => set({ carry: null, over: null }),
  }));
}

export const useDrag = createDragStore({ repos: () => useLibrary.getState().repos, run: (plan) => runTransfer(plan) });
