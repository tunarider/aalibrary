// 가짜 백엔드의 처음 상태: 서랍(로그인 안 함, 계정마다)과 그 안의 저장소, 브랜치, 제안.
import type { Content, MockBundle } from "./mockEdit";
import type { SeedPoint } from "./mockHistory";
import type { Account, AppError, EntryView, FolderInfo, SentProposal } from "./types";

/** 로그인하면 쓰는 계정. 그 서랍은 `u1`이다 */
export const DEFAULT_ACCOUNT: Account = { login: "tuna", id: 1 };
/** 로그인 안 함 서랍의 이름 */
export const ANON = "anon";
export const profileOf = (account: Account): string => `u${account.id}`;

/** 저장소 하나의 처음 상태. 키의 주인이 "@local"이면 연동되지 않은 저장소다 */
export interface MockRepoInfo {
  key: string;
  title: string;
  empty?: boolean;
  needsAppUpdate?: boolean;
  refreshedAt?: number | null;
  lastError?: AppError | null;
  /** 기본값 "main" */
  defaultBranch?: string;
}
/** 기본 브랜치가 아닌 브랜치의 처음 상태 */
export interface MockBranchSeed {
  name: string;
  /** 저장된 모습. 없으면 기본 브랜치의 모습 */
  content?: Content;
  /** 이 서랍이 고칠 수 있는 내 브랜치다 */
  mine?: boolean;
  /** 원격에 있다 */
  published?: boolean;
}
/** 받은 제안의 처음 상태 */
export interface MockIncomingSeed {
  number: number;
  title: string;
  author: string;
  createdAt: number;
  body: string;
  mine: boolean;
  /** 제안이 갈라진 기본 브랜치의 모습 */
  base: Content;
  content: Content;
  /** 제안의 끝 커밋. 없으면 새로 만든다(같은 커밋을 보낸 제안을 만들 때만 준다) */
  headSha?: string;
}
export interface MockRepo {
  info: MockRepoInfo;
  /** 기본 브랜치의 내용 */
  folders: FolderInfo[];
  bundles: MockBundle[];
  /** 기본 브랜치의 저장 지점들(오래된 것이 먼저). 없으면 연동되지 않은 저장소는 "init" 하나, 연동된 저장소는 없다. 마지막 것의 내용이 지금 내용과 같아야 한다 */
  points?: SeedPoint[];
  branches?: MockBranchSeed[];
  /** 지금 보는 브랜치. 없으면 기본 브랜치 */
  current?: string;
  inbox?: MockIncomingSeed[];
  /** 브랜치에서 보낸 제안의 기록 */
  sent?: SentProposal[];
}
export interface MockSeed {
  /** 로그인 안 함 서랍의 저장소 */
  repos: MockRepo[];
  /** 계정의 서랍(`u<계정 번호>` → 저장소). 없는 계정은 빈 서랍으로 시작한다 */
  drawers?: Record<string, MockRepo[]>;
  /** 내가 쓸 수 있는 남의 저장소의 키 */
  writable?: string[];
  /** 내 사본이 이미 있는 저장소의 키 */
  forks?: string[];
}

const ID_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";
let idCounter = 0;
/** 10자 [a-z0-9] ID. 같은 순서면 같은 값이 나오는 결정적 생성 */
export function nextId(): string {
  let n = ++idCounter * 2654435761;
  let s = "";
  for (let i = 0; i < 10; i++) {
    s += ID_CHARS[Math.abs(n) % 36];
    n = Math.floor(n / 36) + (i + 1) * 7919 + idCounter;
  }
  return s;
}

const FACE = [
  "　　　　　 ＿＿＿＿",
  "　　　 ／　　　　　＼",
  "　　 ／　＼　　／　　＼",
  "　　|　　　●　　●　　 |",
  "　　 ＼　　　＿＿　　／",
  "　　　 ＼＿＿＿＿＿／",
];
export const art = (n: number): string => FACE.map((l) => (n % 2 ? l : l.replace("●", "◎"))).join("\n") + `\n　　　（${n}）`;

export function bundle(parentId: string | null, title: string, tags: string[], entries: EntryView[]): MockBundle {
  return {
    info: { id: nextId(), title, parentId, tags, source: null, aaCount: entries.filter((e) => e.kind === "aa").length },
    entries,
  };
}
export const aa = (title: string | null, tags: string[], n: number): EntryView => ({ kind: "aa", id: nextId(), title, tags, body: art(n) });
const say = (title: string, body: string): EntryView => ({ kind: "aa", id: nextId(), title, tags: [], body });
const contentOf = (r: MockRepo): Content => ({ title: r.info.title, folders: r.folders, bundles: r.bundles });
/** `c`의 깊은 복사에 `edit`를 적용한 것 */
function changed(c: Content, edit: (x: Content) => void): Content {
  const out = structuredClone(c);
  edit(out);
  return out;
}
const aaIn = (c: Content, title: string) => {
  const e = c.bundles.flatMap((b) => b.entries).find((x) => x.kind === "aa" && x.title === title);
  if (e?.kind !== "aa") throw new Error(`없는 AA: ${title}`);
  return e;
};

/** 남의 저장소 `someone/샘플`: AA 1,000개 묶음과 저장 지점 셋, 브랜치 `v2` */
function sampleRepo(): MockRepo {
  const yaruo: FolderInfo = { id: nextId(), name: "やる夫系", parentId: null };
  const yaruoSub: FolderInfo = { id: nextId(), name: "やる夫", parentId: yaruo.id };
  const misc: FolderInfo = { id: nextId(), name: "その他", parentId: null };
  const big: EntryView[] = [];
  for (let i = 0; i < 1000; i++) {
    if (i % 100 === 0) big.push({ kind: "section", id: nextId(), title: `구역 ${i / 100 + 1}` });
    big.push(aa(i % 3 === 2 ? null : `やる夫 ${i}`, i % 5 === 0 ? ["やる夫"] : [], i));
  }
  const repo: MockRepo = {
    info: { key: "someone/샘플", title: "샘플 서고", refreshedAt: 1_765_000_000 },
    folders: [yaruo, yaruoSub, misc],
    bundles: [
      bundle(yaruoSub.id, "基本", ["やる夫", "기본"], [aa("やる夫", ["やる夫"], 0), aa("やらない夫", [], 1), aa(null, [], 2)]),
      bundle(yaruoSub.id, "表情", ["표정"], [aa("笑顔", ["표정"], 3), aa("泣き顔", ["표정"], 4)]),
      bundle(yaruo.id, "大量", ["대량"], big),
      bundle(null, "未分類", [], [aa("テスト", [], 5)]),
    ],
  };
  // 저장 지점 셋: 처음 모습 → AA 하나를 고침 → 묶음 하나를 더함(지금 모습)
  const final = contentOf(repo);
  const second: Content = { ...structuredClone(final), bundles: structuredClone(final.bundles.slice(0, -1)) };
  const first = changed(second, (c) => (aaIn(c, "笑顔").body = art(8)));
  repo.points = [
    { time: 1_764_000_000, message: "처음 모음", content: first },
    { time: 1_764_086_400, message: "웃는 얼굴 고침", content: second },
    { time: 1_764_172_800, message: "미분류 묶음 더함", content: structuredClone(final) },
  ];
  const v2 = changed(final, (c) => c.bundles.push(bundle(misc.id, "v2 묶음", [], [aa("새 얼굴", [], 9)])));
  repo.branches = [{ name: "v2", content: v2, published: true }];
  return repo;
}

/** 연동되지 않은 `내 AA` */
function localRepo(): MockRepo {
  const practice: FolderInfo = { id: nextId(), name: "연습", parentId: null };
  return {
    info: { key: "@local/sample00001", title: "내 AA", refreshedAt: null },
    folders: [practice],
    bundles: [
      bundle(practice.id, "메모", [], [aa("첫 AA", [], 0), { kind: "section", id: nextId(), title: "구획" }, aa("둘째 AA", [], 1), aa(null, [], 2)]),
    ],
  };
}

/** 내 저장소 `tuna/특수효과`: 브랜치 `main`, `주제`(게시한 내 브랜치) */
function specialRepo(): MockRepo {
  const effects: FolderInfo = { id: nextId(), name: "효과", parentId: null };
  const repo: MockRepo = {
    info: { key: "tuna/특수효과", title: "특수효과", refreshedAt: 1_765_000_000 },
    folders: [effects],
    bundles: [bundle(effects.id, "빛", ["효과"], [aa("반짝", ["효과"], 10), aa("번쩍", [], 11)])],
  };
  repo.points = [{ time: 1_764_500_000, message: "처음 모음", content: structuredClone(contentOf(repo)) }];
  const topic = changed(contentOf(repo), (c) => c.bundles.push(bundle(effects.id, "주제 묶음", [], [aa("주제 AA", [], 12)])));
  repo.branches = [{ name: "주제", content: topic, mine: true, published: true }];
  return repo;
}

/** 쓸 수 있는 남의 저장소 `club/공용-1관`: 내 브랜치 `오타-정리`에 기다리는 제안, 받은 제안 2건(kim의 것은 겹친 항목 1건) */
function clubRepo(): MockRepo {
  const meet: FolderInfo = { id: nextId(), name: "모임", parentId: null };
  const hello = say("안녕", "안녕하세요");
  const bye = say("잘가", "잘 가요오");
  const first: Content = { title: "공용 1관", folders: [meet], bundles: [bundle(meet.id, "인사", [], [hello, bye])] };
  const now = changed(first, (c) => (aaIn(c, "안녕").body = "안녕하세요(고침)"));
  const repo: MockRepo = {
    info: { key: "club/공용-1관", title: "공용 1관", refreshedAt: 1_765_000_000 },
    folders: now.folders,
    bundles: now.bundles,
    points: [
      { time: 1_764_600_000, message: "처음 모음", content: structuredClone(first) },
      { time: 1_764_700_000, message: "인사 고침", content: structuredClone(now) },
    ],
  };
  const typo = changed(now, (c) => (aaIn(c, "잘가").body = "잘 가요"));
  repo.branches = [{ name: "오타-정리", content: typo, mine: true, published: true }];
  const theirs = changed(first, (c) => {
    aaIn(c, "안녕").body = "안녕하세요!!";
    c.bundles[0].entries.push(say("웃음", "하하"));
    c.bundles[0].info.aaCount = 3;
  });
  repo.inbox = [
    { number: 11, title: "인사 표정 더하기", author: "kim", createdAt: 1_764_800_000, body: "인사를 밝게 바꿨습니다", mine: false, base: first, content: theirs },
    { number: 12, title: "오타 정리", author: "tuna", createdAt: 1_764_900_000, body: "", mine: true, base: structuredClone(now), content: typo },
  ];
  repo.sent = [{
    key: "club/공용-1관", branch: "오타-정리", number: 12, title: "오타 정리", sentAt: 1_764_900_000,
    targetOwner: "club", targetName: "공용-1관", state: "open", url: "https://github.com/club/공용-1관/pull/12", reply: null,
  }];
  return repo;
}

/** 로그인 안 함 서랍: `someone/샘플` 하나. 계정 `tuna`(번호 1)의 서랍: `내 AA`, `tuna/특수효과`, `club/공용-1관`, `someone/샘플` */
export function defaultSeed(): MockSeed {
  const sample = sampleRepo();
  return {
    repos: [structuredClone(sample)],
    drawers: { u1: [localRepo(), specialRepo(), clubRepo(), structuredClone(sample)] },
    writable: ["club/공용-1관"],
    forks: ["club/공용-1관"],
  };
}
