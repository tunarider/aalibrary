import { create } from "zustand";
import { ZOOMS, type Zoom } from "../aa/fontSets";
import type { ConflictView, DrawerSummary, ExportSource } from "../api";
import type { Carry, Spot } from "../transfer/plan";
import { onDrawerChange } from "./drawer";

export type NavMode = "tree" | "search" | "history" | "proposals";
export interface Selection {
  repoKey: string;
  kind: "repo" | "folder" | "bundle" | "aa";
  id: string;
  bundleId?: string;
}

/** 묶음 화면에서 본문이나 구획 이름을 고치고 있는 줄 */
export interface EditTarget { repoKey: string; bundleId: string; id: string }

export const NAV_WIDTH = { min: 160, max: 480, initial: 240 } as const;
export const SIDE_WIDTH = { min: 200, max: 480, initial: 260 } as const;
export type Dialog =
  | { kind: "addRepo" }
  | { kind: "newRepo" }
  | { kind: "confirmUnsubscribe"; repoKey: string }
  /** 폴더나 묶음을 지우기 전의 확인. folders는 안에 든 폴더 수(자기 자신은 빼고), name은 지울 것의 이름 */
  | { kind: "confirmDelete"; target: Selection; name: string; folders: number; bundles: number; aas: number }
  | { kind: "confirmDeleteRepo"; repoKey: string }
  | { kind: "savePoint"; repoKey: string }
  /** 게시한 저장소의 변경을 올리는 창 */
  | { kind: "publish"; repoKey: string }
  /** 이 컴퓨터의 저장소를 GitHub에 처음 게시하는 창 */
  | { kind: "firstPublish"; repoKey: string }
  | { kind: "confirmRemove"; repoKey: string }
  /** 새 브랜치 만들기. moveChanges면 "게시하지 않은 변경을 새 브랜치로 옮기기"가 켜진 채로 연다 */
  | { kind: "newBranch"; repoKey: string; moveChanges: boolean }
  /** 이 컴퓨터에만 있는 브랜치를 지우기 전의 확인. pending은 함께 사라질 변경의 수 */
  | { kind: "confirmDeleteBranch"; repoKey: string; name: string; pending: number; published?: boolean; proposal?: boolean }
  /** 게시된 모습으로 되돌리기 전의 확인. pending은 사라질 변경의 수 */
  | { kind: "confirmDiscard"; repoKey: string; pending: number }
  /** 저장 지점(null이면 마지막 저장 지점, 게시한 저장소는 게시된 모습)으로 되돌아가기 전의 확인. pending은 사라질 변경의 수 */
  | { kind: "confirmRevert"; repoKey: string; point: string | null; pending: number }
  /** 브랜치를 바꾸기 전에 고치던 본문을 저장할지 버릴지 묻는다(branch/switchBranch가 답을 기다린다) */
  | { kind: "keepBody"; back?: Dialog }
  /** 제안 보내기 창 */
  | { kind: "sendProposal"; repoKey: string }
  /** 열린 제안을 거두기 전의 확인. back을 주면 닫힐 때 그 창으로 돌아간다 */
  | { kind: "withdrawProposal"; repoKey: string; branch: string; back?: Dialog }
  /** 기본 브랜치의 변경을 가져오며 겹친 항목 */
  | { kind: "bringConflicts"; conflicts: ConflictView[] }
  /** GitHub 로그인 창(기기 코드). 끝나면 세션은 useSession에 있다. forKey는 로그인을 부른 동작의 저장소 */
  | { kind: "login"; back?: Dialog; forKey?: string }
  /** 로그아웃 창: 이 계정의 서랍을 남겨 둘지 지울지 고른다. summary는 지우면 잃는 것(읽지 못했으면 null) */
  | { kind: "logout"; summary: DrawerSummary | null }
  /** 로그인한 뒤 로그인 안 함 서랍의 저장소(count개)를 옮길지 묻는 창. forKey는 꼭 옮겨야 하는 저장소(동작에서 시작한 로그인) */
  | { kind: "moveRepos"; count: number; forKey: string | null; back?: Dialog }
  /** 담거나 옮길 곳을 고르는 창. label은 든 것의 이름, mode는 copy(내 저장소에 담기)나 move(옮기기) */
  | { kind: "place"; carry: Carry; label: string; mode: "copy" | "move" }
  /** MLT 파일을 훑어 parent 아래에 가져오는 창. paths는 고른 파일들이나 폴더 하나 */
  | { kind: "importMlt"; repoKey: string; parent: string | null; paths: string[] }
  /** MLT로 내보내는 창. name은 내보낼 것의 이름(저장소 제목, 폴더 이름, 묶음 제목) */
  | { kind: "exportMlt"; repoKey: string; source: ExportSource; name: string };

/** 알림에 다는 단추 */
export interface FlashAction { label: string; run(): void }

/** MLT로 내보낼 때 고를 수 있는 인코딩 */
export type MltExportEncoding = "utf8" | "shift_jis";
const FLASH_MS = 3000;
/** 단추가 달린 알림은 누를 시간을 준다 */
const FLASH_ACTION_MS = 8000;

export interface UiState {
  navMode: NavMode;
  navWidth: number;
  sideWidth: number;
  navOpen: boolean;
  sideOpen: boolean;
  fontSetId: string;
  zoom: Zoom;
  selection: Selection | null;
  /** 상태 막대 왼쪽에 잠깐 보이는 알림 */
  flash: string | null;
  /** 알림 옆의 단추(예: "새 브랜치"). 알림이 사라지면 함께 사라진다 */
  flashAction: FlashAction | null;
  /** 탐색 패널에서 이름을 고치고 있는 줄 */
  renaming: Selection | null;
  /** 묶음 화면에서 본문을 고치고 있는 AA. 한 번에 하나 */
  editingBody: EditTarget | null;
  /** 묶음 화면에서 이름을 고치고 있는 구획 */
  editingSection: EditTarget | null;
  /** 묶음 화면이 이 AA의 판으로 초점을 옮기게 한다(지운 뒤 다음 판으로 등) */
  focusAa: { repoKey: string; id: string } | null;
  /** 앱 맨 위에 하나만 뜨는 대화상자 */
  dialog: Dialog | null;
  /** 담기와 옮기기에서 마지막으로 고른 곳. 이번 실행 동안만 기억한다 */
  lastPlace: Spot | null;
  /** MLT로 내보낼 때 마지막에 고른 인코딩. 설정 파일에 기억한다 */
  mltExportEncoding: MltExportEncoding;
  /** 1씩 늘어난다. 찾기 패널이 이것을 보고 입력란에 초점을 옮기고 글자를 고른다 */
  searchFocus: number;
  startBodyEdit(t: EditTarget): void;
  stopBodyEdit(): void;
  startSectionEdit(t: EditTarget): void;
  stopSectionEdit(): void;
  requestAaFocus(f: { repoKey: string; id: string } | null): void;
  startRename(s: Selection): void;
  stopRename(): void;
  openDialog(d: Dialog): void;
  closeDialog(): void;
  requestSearchFocus(): void;
  setLastPlace(s: Spot): void;
  setMltExportEncoding(e: MltExportEncoding): void;
  setNavMode(m: NavMode): void;
  setNavWidth(px: number): void;
  setSideWidth(px: number): void;
  toggleNav(): void;
  toggleSide(): void;
  setFontSet(id: string): void;
  setZoom(z: Zoom): void;
  select(s: Selection | null): void;
  /** action을 주면 알림 옆에 단추를 달고 조금 더 오래 보인다 */
  setFlash(text: string, action?: FlashAction): void;
  /** 서랍이 바뀌었다: 고른 것, 알림, 고치는 중인 줄, 마지막으로 고른 곳을 비운다 */
  clearDrawer(): void;
  /** 저장소의 키가 바뀌었다(처음 게시): 고른 것과 고치는 중인 줄이 새 키를 가리키게 한다 */
  rekey(from: string, to: string): void;
}

const clamp = (px: number, r: { min: number; max: number }): number =>
  Math.min(r.max, Math.max(r.min, Math.round(px)));

/** 시험마다 새 저장소를 만들 수 있도록 공장으로 둔다 */
export function createUiStore() {
  let flashTimer: ReturnType<typeof setTimeout> | undefined;
  return create<UiState>()((set) => ({
    navMode: "tree",
    navWidth: NAV_WIDTH.initial,
    sideWidth: SIDE_WIDTH.initial,
    navOpen: true,
    sideOpen: true,
    fontSetId: "chamchi",
    zoom: ZOOMS[0],
    selection: null,
    flash: null,
    flashAction: null,
    renaming: null,
    editingBody: null,
    editingSection: null,
    focusAa: null,
    dialog: null,
    lastPlace: null,
    mltExportEncoding: "utf8",
    searchFocus: 0,
    startBodyEdit: (editingBody) => set({ editingBody }),
    stopBodyEdit: () => set({ editingBody: null }),
    startSectionEdit: (editingSection) => set({ editingSection }),
    stopSectionEdit: () => set({ editingSection: null }),
    requestAaFocus: (focusAa) => set({ focusAa }),
    startRename: (renaming) => set({ renaming }),
    stopRename: () => set({ renaming: null }),
    openDialog: (dialog) => set({ dialog }),
    closeDialog: () => set({ dialog: null }),
    setLastPlace: (lastPlace) => set({ lastPlace }),
    setMltExportEncoding: (mltExportEncoding) => set({ mltExportEncoding }),
    requestSearchFocus: () => set((s) => ({ searchFocus: s.searchFocus + 1 })),
    setNavMode: (navMode) => set({ navMode }),
    setNavWidth: (px) => set({ navWidth: clamp(px, NAV_WIDTH) }),
    setSideWidth: (px) => set({ sideWidth: clamp(px, SIDE_WIDTH) }),
    toggleNav: () => set((s) => ({ navOpen: !s.navOpen })),
    toggleSide: () => set((s) => ({ sideOpen: !s.sideOpen })),
    setFontSet: (fontSetId) => set({ fontSetId }),
    setZoom: (zoom) => set({ zoom }),
    select: (selection) => set({ selection }),
    rekey: (from, to) =>
      set((s) => {
        const sel = <T extends { repoKey: string }>(x: T | null): T | null => (x?.repoKey === from ? { ...x, repoKey: to } : x);
        const selection = s.selection?.repoKey === from
          ? { ...s.selection, repoKey: to, ...(s.selection.kind === "repo" ? { id: to } : {}) }
          : s.selection;
        const renaming = s.renaming?.repoKey === from
          ? { ...s.renaming, repoKey: to, ...(s.renaming.kind === "repo" ? { id: to } : {}) }
          : s.renaming;
        return {
          selection,
          renaming,
          editingBody: sel(s.editingBody),
          editingSection: sel(s.editingSection),
          focusAa: sel(s.focusAa),
          lastPlace: sel(s.lastPlace),
        };
      }),
    setFlash: (text, action) => {
      clearTimeout(flashTimer);
      set({ flash: text, flashAction: action ?? null });
      flashTimer = setTimeout(() => set({ flash: null, flashAction: null }), action ? FLASH_ACTION_MS : FLASH_MS);
    },
    clearDrawer: () => {
      clearTimeout(flashTimer);
      set({ selection: null, flash: null, flashAction: null, renaming: null, editingBody: null, editingSection: null, focusAa: null, lastPlace: null });
    },
  }));
}

export const useUi = createUiStore();
onDrawerChange(() => useUi.getState().clearDrawer());

/** 왼쪽 패널을 제안 목록으로 연다(받은 제안과 보낸 제안이 한곳에 있다) */
export function showProposals(): void {
  const ui = useUi.getState();
  ui.setNavMode("proposals");
  if (!ui.navOpen) ui.toggleNav();
}
