// 가짜 백엔드의 MLT 가져오기와 내보내기. 규칙은 crates/aa-app의 import.rs, export.rs와 crates/aa-mlt와 같다.
// 가짜 파일은 바이트가 아니라 인코딩별로 이미 풀어 둔 글을 들고 있으므로 실제 디코딩은 하지 않는다.
import { cleanName, cmpCodePoint, type Content, type MockBundle } from "./mockEdit";
import type {
  AppError, EntryView, ExportCheck, ExportOutcome, ExportSource, FolderInfo, ImportFile, MltEncoding, Progress,
  ScanResult, ScannedFile, SkipReason, Skipped,
} from "./types";

export interface MockMltFile {
  /** 인코딩을 확신하는가(훑을 때의 `sure`) */
  sure: boolean;
  /** 훑을 때 판별되는 인코딩 */
  encoding: MltEncoding;
  /** 인코딩마다 그렇게 읽었을 때의 글. 없는 인코딩은 판별된 인코딩의 글로 읽는다 */
  textBy: Partial<Record<MltEncoding, string>>;
  /** 크기 한도(16 MiB)를 넘는 파일 */
  tooLarge?: boolean;
}

/** 가짜 파일 시스템. 읽을 파일, 내보낸 파일, 내보내며 만든 폴더 */
export interface MltWorld {
  files: Record<string, MockMltFile>;
  /** 경로 → 글 */
  exported: Record<string, string>;
  exportedDirs: Set<string>;
}

/** 시험 없이도 화면에서 만져 볼 수 있는 기본 파일 나무 */
export function defaultMltFiles(): Record<string, MockMltFile> {
  return {
    "/가짜/MLT/やる夫/基本.mlt": {
      sure: true, encoding: "utf8",
      textBy: { utf8: "　　　∧＿∧\n　　（´・ω・｀）\n[SPLIT]\n　　　∧＿∧\n　　（　´∀｀）\n[SPLIT]\n　　　∧＿∧\n　　（＾ω＾）\n" },
    },
    "/가짜/MLT/やる夫/表情.mlt": {
      sure: true, encoding: "shift_jis",
      textBy: { shift_jis: "　　（　＾ω＾）\n[SPLIT]\n　　（；ω；）\n" },
    },
    "/가짜/MLT/기타/불확실.mlt": {
      sure: false, encoding: "shift_jis",
      textBy: {
        // 한국어 파일을 Shift_JIS로 잘못 읽으면 이런 글이 나온다
        shift_jis: "ｾﾈｳ逾ﾏｼｼｿ茨 ｹﾝｰ｡ｽﾀﾀﾏｴﾙ",
        cp949: "안녕하세요 반갑습니다",
      },
    },
    "/가짜/MLT/빈.mlt": { sure: true, encoding: "utf8", textBy: { utf8: "" } },
    "/가짜/MLT/메모.txt": { sure: true, encoding: "utf8", textBy: { utf8: "메모 AA 하나\n" } },
  };
}

/** 내보내기 저장 창이 기본으로 돌려주는 폴더 */
export const EXPORT_DIR = "/가짜/내보냄";
export const FAKE_ROOT_NAME = "MLT";

const io = (path: string): AppError => ({ code: "io", path });

// ---- crates/aa-mlt의 나누기와 잇기 ----

const MARKER = "[SPLIT]";
const isBlankLine = (line: string): boolean => /^[ \t]*$/.test(line);

/** MLT 글을 AA 글들로 나눈다. 빈 줄은 비었거나 반각 공백, 탭뿐인 줄이고 전각 공백 줄은 본문이다 */
export function splitMlt(text: string): string[] {
  const lines = text.replace(/^﻿/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  const blocks: string[] = [];
  let current: string[] = [];
  const push = () => {
    while (current.length > 0 && isBlankLine(current[current.length - 1])) current.pop();
    if (current.length > 0) blocks.push(current.join("\n"));
    current = [];
  };
  for (const line of lines) {
    if (line.replace(/^[ \t]+|[ \t]+$/g, "") === MARKER) push();
    else current.push(line);
  }
  push();
  return blocks;
}

/** 글들을 MLT 글로 잇는다. 줄바꿈은 CRLF이고 마지막에도 붙는다. 비었으면 빈 글 */
export function joinMlt(blocks: string[]): string {
  let out = "";
  blocks.forEach((block, i) => {
    if (i > 0) out += `${MARKER}\r\n`;
    out += `${block.replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/\n/g, "\r\n")}\r\n`;
  });
  return out;
}

/** 풀어 쓴 쓸 수 있는 글자들(JIS X 0208의 기호 가운데 흔한 것) */
const SJIS_SYMBOLS = new Set(
  Array.from("‐―‘’“”†‡‥…‰′″※℃Å←↑→↓⇒⇔∀∂∃∇∈∋−√∝∞∠∧∨∩∪∫∬∴∵∽≒≠≡≦≧≪≫⊂⊃⊆⊇⊥⌒■□▲△▼▽◆◇○◎●◯★☆♀♂♪♭♯")
    .map((c) => c.codePointAt(0)!),
);
/** [처음, 끝] 닫힌 범위들 */
const SJIS_RANGES: [number, number][] = [
  [0x00, 0x7f], // ASCII
  [0xff61, 0xff9f], // 반각 가타카나
  [0x0391, 0x03c9], // 그리스 글자
  [0x0401, 0x0451], // 키릴 글자
  [0x2500, 0x254b], // 선 그리기
  [0x3000, 0x3003], [0x3005, 0x3015], [0x301d, 0x301d], [0x301f, 0x301f], // 전각 공백, 괄호 등
  [0x3041, 0x3093], [0x309b, 0x309e], // 히라가나
  [0x30a1, 0x30f6], [0x30fb, 0x30fe], // 가타카나
  [0x4e00, 0x9fff], // 한자
  [0xff01, 0xff5e], [0xffe0, 0xffe5], // 전각 형태
];
/** 그 밖에 하나씩 쓸 수 있는 글자(¥ ‾ § ¨ ° ± ´ ¶ × ÷) */
const SJIS_SINGLES = new Set([0xa5, 0x203e, 0xa7, 0xa8, 0xb0, 0xb1, 0xb4, 0xb6, 0xd7, 0xf7]);

/**
 * Shift_JIS로 쓸 수 없는 글자인가. 실제 백엔드는 encoding_rs의 표를 쓰고, 이것은 그 표의 근사다.
 * 쓸 수 있는 글자를 목록으로 정하고 나머지는 모두 쓸 수 없다고 본다. 목록에 오른 글자는 정확하다.
 * 한자는 U+4E00–9FFF 전체를 받아들이므로 JIS 제1, 2수준 밖의 한자는 잘못 쓸 수 있다고 본다.
 */
function unmappable(ch: string): boolean {
  const cp = ch.codePointAt(0)!;
  if (SJIS_SINGLES.has(cp) || SJIS_SYMBOLS.has(cp)) return false;
  return !SJIS_RANGES.some(([lo, hi]) => cp >= lo && cp <= hi);
}

/** 쓸 수 없는 글자를 센다 */
function countUnmappable(text: string, encoding: MltEncoding): number {
  return encoding === "shift_jis" ? Array.from(text).filter(unmappable).length : 0;
}

/** 파일에 쓰는 글. Shift_JIS에서 쓸 수 없는 글자는 실제처럼 십진 숫자 참조(`&#44032;`)가 된다 */
function encodeText(text: string, encoding: MltEncoding): string {
  if (encoding !== "shift_jis") return text;
  return Array.from(text).map((ch) => (unmappable(ch) ? `&#${ch.codePointAt(0)};` : ch)).join("");
}

// ---- 경로 ----

const trimSlash = (p: string): string => (p.length > 1 ? p.replace(/\/+$/, "") : p);
const baseName = (p: string): string => p.slice(p.lastIndexOf("/") + 1);
const joinPath = (dir: string, name: string): string => `${dir.replace(/\/+$/, "")}/${name}`;
/** 확장자를 뗀 파일 이름. `.hidden`처럼 점으로 시작하는 이름은 그대로다 */
function stemOf(path: string): string {
  const name = baseName(path);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}
const isMlt = (name: string): boolean => /\.mlt$/i.test(name);

const allPaths = (w: MltWorld): string[] => [...Object.keys(w.files), ...Object.keys(w.exported), ...w.exportedDirs];

/** 이미 있는 폴더인가 */
function isDir(w: MltWorld, path: string): boolean {
  const p = trimSlash(path);
  return p === "/" || p === EXPORT_DIR || w.exportedDirs.has(p) || allPaths(w).some((x) => x.startsWith(`${p}/`));
}

/** 폴더 바로 아래의 이름들 */
function childNames(w: MltWorld, dir: string): string[] {
  const prefix = `${trimSlash(dir)}/`;
  return [...new Set(allPaths(w).filter((x) => x.startsWith(prefix)).map((x) => x.slice(prefix.length).split("/")[0]))];
}

// ---- 훑기 ----

function readLimited(w: MltWorld, path: string): MockMltFile | SkipReason {
  const f = w.files[path];
  if (!f) return "read";
  return f.tooLarge ? "too_large" : f;
}

function textOf(f: MockMltFile, encoding: MltEncoding): string {
  return f.textBy[encoding] ?? f.textBy[f.encoding] ?? Object.values(f.textBy)[0] ?? "";
}

const PREVIEW_LINES = 20;

/** 파일 하나를 훑은 결과로 만든다. AA가 없으면 null. `forced`가 있으면 그 인코딩으로 확정해 읽는다 */
function scanFile(path: string, folders: string[], f: MockMltFile, forced: MltEncoding | null): ScannedFile | null {
  const encoding = forced ?? f.encoding;
  const blocks = splitMlt(textOf(f, encoding));
  if (blocks.length === 0) return null;
  return {
    path, folders, title: stemOf(path), encoding, sure: forced !== null || f.sure, aaCount: blocks.length,
    preview: blocks[0].split("\n").slice(0, PREVIEW_LINES).join("\n"),
  };
}

export function scanMlt(w: MltWorld, rawPaths: string[], progress: (p: Progress) => void): ScanResult {
  const paths = rawPaths.map(trimSlash);
  const skipped: Skipped[] = [];
  let candidates: { path: string; folders: string[] }[] = [];
  if (paths.length === 1 && !w.files[paths[0]]) {
    const dir = paths[0];
    // 하나뿐인 경로가 폴더가 아니면(없는 파일 포함) 읽을 수 없다
    if (!isDir(w, dir)) throw io(dir);
    const rootName = baseName(dir) || FAKE_ROOT_NAME;
    const prefix = `${dir}/`;
    for (const path of Object.keys(w.files)) {
      if (!path.startsWith(prefix)) continue;
      const parts = path.slice(prefix.length).split("/");
      // 숨김 항목과 .mlt가 아닌 파일은 건너뛴다
      if (parts.some((p) => p.startsWith(".")) || !isMlt(parts[parts.length - 1])) continue;
      candidates.push({ path, folders: [rootName, ...parts.slice(0, -1)] });
    }
  } else {
    candidates = paths.map((path) => ({ path, folders: [] }));
  }
  candidates.sort((a, b) => cmpCodePoint(a.path, b.path));
  const total = candidates.length;
  const files: ScannedFile[] = [];
  candidates.forEach(({ path, folders }, i) => {
    const read = readLimited(w, path);
    if (typeof read === "string") skipped.push({ path, reason: read });
    else {
      const scanned = scanFile(path, folders, read, null);
      if (scanned) files.push(scanned);
      else skipped.push({ path, reason: "empty" });
    }
    progress({ done: i + 1, total });
  });
  files.sort((a, b) => cmpCodePoint(a.path, b.path));
  skipped.sort((a, b) => cmpCodePoint(a.path, b.path));
  return { files, skipped };
}

export function rescanMlt(w: MltWorld, rawPath: string, encoding: MltEncoding): ScannedFile {
  const path = trimSlash(rawPath);
  const read = readLimited(w, path);
  if (typeof read === "string") throw io(path);
  // AA가 하나도 없어도 오류가 아니라 0개로 돌려준다
  return scanFile(path, [], read, encoding)
    ?? { path, folders: [], title: stemOf(path), encoding, sure: true, aaCount: 0, preview: "" };
}

// ---- 가져오기 ----

export interface ImportResult {
  folders: number;
  bundles: number;
  aas: number;
  skipped: Skipped[];
  first: string | null;
}

/** 훑은 파일들을 `parent` 아래에 가져온다. `work`(받는 쪽의 복사본)를 고친다. 실패하면 `work`는 버려야 한다 */
export function importInto(
  key: string, work: Content, parent: string | null, files: ImportFile[], w: MltWorld,
  nextId: () => string, progress: (p: Progress) => void,
): ImportResult {
  if (parent !== null && !work.folders.some((f) => f.id === parent)) throw { code: "unknown_folder", key, folder: parent } satisfies AppError;
  const used = new Set<string>([
    ...work.folders.map((f) => f.id),
    ...work.bundles.flatMap((b) => [b.info.id, ...b.entries.map((e) => e.id)]),
  ]);
  const fresh = (): string => {
    for (;;) {
      const id = nextId();
      if (!used.has(id)) { used.add(id); return id; }
    }
  };
  const skipped: Skipped[] = [];
  // 폴더 이름 사슬마다 만든 폴더. 같은 사슬은 한 번만 만든다(이미 있는 폴더와 이름이 같아도 새로 만든다)
  const made = new Map<string, string>();
  let folderCount = 0;
  let aaCount = 0;
  let bundleCount = 0;
  let first: string | null = null;
  const total = files.length;
  files.forEach((f, i) => {
    progress({ done: i, total });
    let title: string;
    let names: string[];
    try {
      title = cleanName(f.title);
      names = f.folders.map(cleanName);
    } catch {
      skipped.push({ path: f.path, reason: "read" });
      return;
    }
    const read = readLimited(w, f.path);
    if (typeof read === "string") {
      skipped.push({ path: f.path, reason: read });
      return;
    }
    // 사람이 인코딩을 골랐으므로 어떤 글이 나와도 넣는다
    const blocks = splitMlt(textOf(read, f.encoding));
    if (blocks.length === 0) {
      skipped.push({ path: f.path, reason: "empty" });
      return;
    }
    // 폴더 사슬은 받아들이기로 한 파일에서만 만든다
    let at = parent;
    for (let depth = 1; depth <= names.length; depth++) {
      const prefix = JSON.stringify(names.slice(0, depth));
      let id = made.get(prefix);
      if (id === undefined) {
        id = fresh();
        work.folders.push({ id, name: names[depth - 1], parentId: at } satisfies FolderInfo);
        folderCount++;
        made.set(prefix, id);
      }
      at = id;
    }
    const id = fresh();
    const entries: EntryView[] = blocks.map((body) => ({ kind: "aa", id: fresh(), title: null, tags: [], body }));
    work.bundles.push({
      info: { id, title, parentId: at, tags: [], source: null, aaCount: entries.length },
      entries,
    });
    aaCount += entries.length;
    bundleCount++;
    first ??= id;
  });
  progress({ done: total, total });
  return { folders: folderCount, bundles: bundleCount, aas: aaCount, skipped, first };
}

// ---- 내보내기 ----

const DEFAULT_STEM = "묶음";
const MAX_STEM_CHARS = 100;
/** 파일 이름 줄기의 최대 UTF-8 바이트 수. 흔한 리눅스 파일 시스템의 이름 한도(255바이트)에 번호와 확장자 자리를 남긴다 */
const MAX_STEM_BYTES = 200;
const EXTENSION = "mlt";

function isReserved(stem: string): boolean {
  // 윈도우는 첫 `.` 앞만 장치 이름으로 본다(`NUL.txt`도 장치다)
  const up = stem.split(".")[0].replace(/\s+$/, "").toUpperCase();
  return ["CON", "PRN", "AUX", "NUL"].includes(up) || /^(COM|LPT)[1-9]$/.test(up);
}

/** 제목을 파일 이름으로 바꾼다(확장자 없이) */
export function fileStem(title: string): string {
  const encoder = new TextEncoder();
  let replaced = "";
  let size = 0;
  for (const c of Array.from(title)
    // eslint-disable-next-line no-control-regex
    .map((c) => (/[\u0000-\u001f\u007f-\u009f\\/:*?"<>|]/.test(c) ? "_" : c))
    .slice(0, MAX_STEM_CHARS)) {
    // 글자 경계에서 자른다
    const n = encoder.encode(c).length;
    if (size + n > MAX_STEM_BYTES) break;
    replaced += c;
    size += n;
  }
  const trimmed = replaced.replace(/[. ]+$/, "");
  if (trimmed === "") return DEFAULT_STEM;
  return isReserved(trimmed) ? `_${trimmed}` : trimmed;
}

/** 한 폴더 안에서 쓴 이름들. 대소문자를 무시하고 비교한다 */
class Names {
  private used: Set<string>;
  constructor(existing: string[] = []) {
    this.used = new Set(existing.map((n) => n.toLowerCase()));
  }
  /** 비어 있으면 그대로, 아니면 ` (2)`, ` (3)`…을 붙여 돌려준다 */
  take(stem: string, extension: string | null): string {
    for (let n = 1; ; n++) {
      const base = n === 1 ? stem : `${stem} (${n})`;
      const name = extension === null ? base : `${base}.${extension}`;
      if (!this.used.has(name.toLowerCase())) {
        this.used.add(name.toLowerCase());
        return name;
      }
    }
  }
}

const byTitle = (a: MockBundle, b: MockBundle): number =>
  cmpCodePoint(a.info.title, b.info.title) || cmpCodePoint(a.info.id, b.info.id);

function childFolders(c: Content, parent: string | null): FolderInfo[] {
  return c.folders.filter((f) => f.parentId === parent).sort((a, b) => cmpCodePoint(a.name, b.name) || cmpCodePoint(a.id, b.id));
}
const childBundles = (c: Content, parent: string | null): MockBundle[] => c.bundles.filter((b) => b.info.parentId === parent).sort(byTitle);

/** `parent` 아래의 모든 묶음(폴더를 한 번씩만 지난다) */
function bundlesUnder(c: Content, parent: string | null, seen: Set<string>, out: MockBundle[]): void {
  out.push(...childBundles(c, parent));
  for (const f of childFolders(c, parent)) {
    if (!seen.has(f.id)) {
      seen.add(f.id);
      bundlesUnder(c, f.id, seen, out);
    }
  }
}

/** 묶음 하나의 MLT 글(인코딩하기 전) */
function mltText(b: MockBundle): string {
  return joinMlt(b.entries.map((e) => (e.kind === "aa" ? e.body : e.title)));
}
const aaCountOf = (b: MockBundle): number => b.entries.filter((e) => e.kind === "aa").length;

/** 내보낼 수 있는 인코딩만 통과시킨다 */
function checkEncoding(encoding: MltEncoding): void {
  if (encoding === "cp949") throw { code: "internal", detail: "encoding" } satisfies AppError;
}

/**
 * 저장소 전체를 내보낼 때 아무것도 빠지지 않게 한다. 없는 폴더를 부모로 가리키는 폴더와 묶음은 맨 위로 올린다.
 * 부모가 서로를 맴도는 폴더는 모의의 편집으로는 만들 수 없으므로 다루지 않는다.
 */
function attachStray(c: Content): Content {
  const ids = new Set(c.folders.map((f) => f.id));
  const fix = (p: string | null): string | null => (p !== null && !ids.has(p) ? null : p);
  return {
    ...c,
    folders: c.folders.map((f) => ({ ...f, parentId: fix(f.parentId) })),
    bundles: c.bundles.map((b) => ({ ...b, info: { ...b.info, parentId: fix(b.info.parentId) } })),
  };
}

/** 내보낼 것들을 읽는다. 묶음 하나면 그 묶음만 */
function select(key: string, c: Content, source: ExportSource): MockBundle[] {
  if (source.kind === "bundle") {
    const b = c.bundles.find((x) => x.info.id === source.id);
    if (!b) throw { code: "unknown_bundle", key, bundle: source.id } satisfies AppError;
    return [b];
  }
  if (source.kind === "folder" && !c.folders.some((f) => f.id === source.id)) {
    throw { code: "unknown_folder", key, folder: source.id } satisfies AppError;
  }
  const start = source.kind === "folder" ? source.id : null;
  const out: MockBundle[] = [];
  bundlesUnder(c, start, new Set(start === null ? [] : [start]), out);
  return out.sort(byTitle);
}

export function checkExport(key: string, c: Content, source: ExportSource, encoding: MltEncoding): ExportCheck {
  checkEncoding(encoding);
  if (source.kind === "repo") c = attachStray(c);
  const selected = select(key, c, source);
  const bad = encoding === "shift_jis"
    ? selected
      .map((b) => ({ bundleId: b.info.id, title: b.info.title, count: countUnmappable(mltText(b), encoding) }))
      .filter((u) => u.count > 0)
    : [];
  return { bundles: selected.length, aas: selected.reduce((n, b) => n + aaCountOf(b), 0), unmappable: bad };
}

export function exportMlt(
  key: string, c: Content, source: ExportSource, dest: string, encoding: MltEncoding, w: MltWorld,
  progress: (p: Progress) => void,
): ExportOutcome {
  checkEncoding(encoding);
  if (source.kind === "repo") c = attachStray(c);
  const selected = select(key, c, source);
  if (source.kind === "bundle") {
    // 묶음은 `dest`가 만들 파일의 경로다. 있으면 덮어쓰고, 그 폴더는 있어야 한다. 폴더 경로면 쓸 수 없다
    if (isDir(w, dest) || !isDir(w, dest.slice(0, Math.max(dest.lastIndexOf("/"), 1)))) throw io(dest);
    w.exported[dest] = encodeText(mltText(selected[0]), encoding);
    progress({ done: 1, total: 1 });
    return { files: 1, root: dest };
  }
  // 폴더와 저장소는 있는 폴더 안에 새 폴더를 만들어 거기에만 쓴다
  if (!isDir(w, dest)) throw io(dest);
  const start = source.kind === "folder" ? source.id : null;
  const name = source.kind === "folder" ? c.folders.find((f) => f.id === source.id)!.name : c.title;
  const under: MockBundle[] = [];
  bundlesUnder(c, start, new Set(start === null ? [] : [start]), under);
  const total = under.length;
  let done = 0;
  const visited = new Set<string>(start === null ? [] : [start]);
  const writeDir = (dir: string, parent: string | null) => {
    const names = new Names();
    // 폴더가 먼저, 묶음이 다음이고 각각 이름순이다
    for (const f of childFolders(c, parent)) {
      if (visited.has(f.id)) continue;
      visited.add(f.id);
      const path = joinPath(dir, names.take(fileStem(f.name), null));
      w.exportedDirs.add(path);
      writeDir(path, f.id);
    }
    for (const b of childBundles(c, parent)) {
      const path = joinPath(dir, names.take(fileStem(b.info.title), EXTENSION));
      w.exported[path] = encodeText(mltText(b), encoding);
      done++;
      progress({ done, total });
    }
  };
  const root = joinPath(dest, new Names(childNames(w, dest)).take(fileStem(name), null));
  w.exportedDirs.add(root);
  writeDir(root, start);
  return { files: done, root };
}
