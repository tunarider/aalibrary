# AA 서고 M1-5 MLT와 이력 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 가지고 있던 MLT 파일과 폴더를 내 저장소로 가져오고 MLT로 내보내며, 저장 지점의 이력을 보고 AA 하나를 이전 모습으로 되돌리거나 지운 것을 되살릴 수 있게 한다. 인터넷은 쓰지 않는다.

**Architecture:** MLT의 글자 처리(인코딩 판별, 나누기, 잇기)는 파일도 Git도 모르는 새 크레이트 `aa-mlt`에 둔다. 가져오기는 고른 파일 전부를 받는 저장소의 초안에 커밋 하나로 넣어 실행 취소 한 단계가 된다. 이력은 따로 기록하지 않고 `main`의 커밋을 첫 부모만 따라 읽어, 저장 지점 사이의 차이를 M1-3의 `pending`과 같은 방법(바뀐 묶음만 읽어 `aa_merge::diff`)으로 계산한다. 되돌리기와 되살리기는 "어느 시점의 무엇을 지금 상태에 되놓는다"는 백엔드 동작 하나(`Library::restore`)이고, 초안에 커밋 하나로 들어간다.

**Tech Stack:** 새 의존성 `encoding_rs`(`aa-mlt`), `tauri-plugin-dialog`와 `@tauri-apps/plugin-dialog`(파일과 폴더 고르기). 나머지는 기존 그대로다.

**Spec:** `docs/superpowers/specs/2026-12-09-aa-library-design.md` (7.4절 이력, 7.8절 MLT, 8.4절의 메뉴 항목, 8.5절의 이력 패널과 도구 띠). 앞 계획이 남긴 것: `docs/superpowers/plans/2026-12-10-m1-4-move-and-copy.md`의 "실행하며 바뀐 것".

## 이 계획의 범위

M1의 계획 여덟 가운데 다섯째다(1 형식·병합·색인, 2 구독해서 보기, 3 이 컴퓨터의 저장소와 편집, 4 옮기기와 복사, **5 MLT와 이력**, 6 로그인과 게시, 7 관리하는 저장소·제안·검토, 8 배포).

MLT(Task 1~5)와 이력(Task 6~10)은 서로 기대지 않는다. 한 계획에 둔 것은 둘 다 "이 컴퓨터의 저장소만으로 끝나는 마지막 일"이고, 끝나면 로그인 없이 쓸 수 있는 기능이 모두 갖춰지기 때문이다.

이 계획에서 만들지 않는 것: mltx, 파일을 창에 끌어다 놓아 가져오기, 가져오는 도중 취소, 가져올 때 구획 되살리기, 저장 지점 한 건 전체 되돌리기, 폴더 구조 되돌리기(지운 폴더 하나를 되살리는 것은 한다), 이름 붙인 버전, 얕게 받은 구독과 "이력 받아오기"(지금 구독은 모두 전체 이력을 받는다), 작성자 표시, 게시.

## 이 계획에서 정한 것

설계가 "제안"으로 남겼거나 말하지 않은 것이다. 검토할 때 이 목록을 먼저 본다.

MLT:

1. **파일은 Rust가 읽고 쓴다.** 화면은 운영체제의 고르기 창으로 경로만 얻어 넘긴다. 파일 내용이 화면을 거치지 않으므로 수천 개도 다룰 수 있다.
2. **가져오기는 두 걸음이다.** 먼저 훑어서(파일마다 인코딩 판별, AA 수) 보여 주고, 사람이 "가져오기"를 누르면 넣는다. 인코딩이 불확실한 파일만 목록으로 보여 고르게 한다. 불확실한 것이 없으면 요약만 보인다.
3. **인코딩 판별.** UTF-8로 읽히면 UTF-8이다. 아니면 Shift_JIS와 CP949로 각각 읽어 본다. 하나만 오류 없이 읽히면 그것으로 확정, 둘 다 읽히면 Shift_JIS로 두고 불확실, 둘 다 안 읽히면 Shift_JIS로 두고 불확실(읽을 수 없는 글자는 대체 문자가 된다).
4. **나누는 줄.** 앞뒤 공백을 뺀 내용이 `[SPLIT]`인 줄이다. BOM을 떼고 CRLF와 CR을 LF로 바꾼다. 각 조각은 끝의 빈 줄만 떼고 앞의 빈 줄과 줄 앞 공백은 둔다. 공백뿐인 조각은 버린다.
5. **가져온 묶음.** 제목은 파일 이름에서 확장자를 뺀 것이다. AA에는 제목을 달지 않는다. 출처는 적지 않는다. 구획은 만들지 않는다(내보낸 MLT를 다시 가져오면 구획 제목은 AA 하나가 된다).
6. **폴더째 가져오기.** 고른 폴더의 이름으로 폴더 하나를 만들고 그 아래에 하위 구조를 그대로 만든다. MLT가 하나도 없는 폴더는 만들지 않는다. 확장자는 `.mlt`만 본다(대소문자 무시). 파일을 직접 고를 때는 `.mlt`와 `.txt`를 고를 수 있다. 숨김 파일(`.`으로 시작)과 심볼릭 링크는 건너뛴다.
7. **같은 이름이 있어도 그대로 넣는다.** 가져온 폴더와 묶음에 "사본"을 붙이지 않는다. 가져온 것은 복사본이 아니다.
8. **가져오기 한 번이 실행 취소 한 단계다.** 파일이 몇 개든 초안의 커밋 하나다.
9. **일부 실패.** 읽지 못한 파일, 16 MiB를 넘는 파일, AA가 하나도 없는 파일은 건너뛰고 끝난 뒤 목록으로 알린다. 나머지는 들어간다.
10. **내보내기의 줄바꿈은 CRLF다.** UTF-8에는 BOM을 붙이지 않는다. 조각 사이는 `[SPLIT]` 한 줄이고 파일은 줄바꿈으로 끝난다. 구획은 제목만 있는 조각이다.
11. **Shift_JIS로 적을 수 없는 글자는 `&#숫자;`로 적는다.** 게시판 AA의 관례다. 내보내기 전에 그런 글자가 든 묶음과 개수를 보여 주고, 그대로 내보낼지 UTF-8로 바꿀지 고르게 한다.
12. **내보낸 파일 이름.** 묶음 제목에서 `\ / : * ? " < > |`와 제어 문자를 `_`로 바꾸고 끝의 점과 공백을 뗀다. 비면 `묶음`, Windows 예약 이름(`CON`, `NUL` 등)이면 앞에 `_`를 붙인다. 같은 폴더에 같은 이름이 생기면 ` (2)`, ` (3)`을 붙인다. 이미 있는 파일은 덮어쓰지 않는다(묶음 하나를 내보낼 때는 저장 창이 덮어쓸지 묻는다).
13. **내보내는 것은 지금 모습이다.** 저장 지점을 만들지 않은 변경도 들어간다. 구독한 저장소에서도 내보낼 수 있다.
14. **진행 표시는 "N / 전체"다.** 취소는 없다.

이력:

15. **이력 한 줄은 저장 지점 하나다.** `main`의 첫 부모만 따라간다. 줄에는 시각, 저장 지점에 적은 글, 요약("AA 3개 추가, 1개 수정")이 보인다. 부모가 없는 첫 커밋은 "저장소를 만듦"으로 보인다. 30줄씩 읽고 "더 보기"로 잇는다.
16. **도구 띠에 "이력"을 더한다.** 누르면 탐색 패널 자리에 지금 저장소의 이력이 나온다. 줄을 누르면 작업대에 그 저장 지점의 탭이 열린다.
17. **저장 지점 탭.** 그때 바뀐 것의 목록이고, AA 줄을 누르면 전과 후를 나란한 판 둘로 보여 준다. 더해진 것은 후만, 지워진 것은 전만 보인다.
18. **AA의 이전 모습은 작업대의 탭이다.** 오른쪽 패널은 AA를 보기에 좁다. AA를 고르고 "이전 모습 보기…"를 누르면 그 AA가 바뀐 저장 지점마다의 모습이 최근 것부터 판으로 쌓여 나온다. 판마다 "이 모습으로 되돌리기"가 있다. 최근 저장 지점 200개까지만 훑는다.
19. **되돌리기는 내용만 바꾼다.** AA를 이전 모습으로 되돌리면 제목, 태그, 본문, 모르는 키가 그때 것이 되고, 지금 있는 자리(묶음과 순서)는 그대로다.
20. **지운 AA 되살리기.** 그때 있던 묶음이 지금도 있어야 한다. 그때 순서에서 앞에 있던 것 가운데 지금도 그 묶음에 있는 가장 가까운 것 뒤에 들어가고, 없으면 맨 앞이다. ID는 그때 것 그대로다. 묶음이 없으면 거절하고 묶음을 되살리라고 알린다.
21. **지운 묶음 되살리기.** 메타와 항목을 그때 것 그대로, 같은 ID로 되살린다. 그때의 폴더가 지금 없으면 최상위에 놓는다. 그 사이 다른 묶음으로 옮겨져 지금도 살아 있는 항목은 빼고 되살린다(ID가 둘이 되지 않게).
22. **"저장된 모습으로 되돌리기"는 변경 한 줄 단위다.** "저장 지점 이후 변경"의 줄마다 단추가 있다. 줄의 종류에 따라 하는 일은 Task 7에 적었다. 폴더를 더한 변경은 그 폴더가 비어 있을 때만 되돌린다.
23. **되돌리기와 되살리기는 모두 실행 취소 한 단계다.** 새 편집으로 취급되어 "저장 지점 이후 변경"에 나타난다.
24. **구독한 저장소의 이력은 읽기만 한다.** 되돌리기와 되살리기 단추가 없다.
25. **이력에는 초안이 없다.** 저장 지점을 만들지 않은 변경은 이력이 아니라 "저장 지점 이후 변경"에 있다.

## Global Constraints

- 커밋 작성자: `tunarider <tunarider@tunaground.net>`. 개인 이메일은 커밋, 코드, 문서, 시험 데이터 어디에도 넣지 않는다.
- 응답과 문서는 한국어로 쓴다. 코드의 식별자는 영어, 주석은 한국어로 쓴다.
- 화면에 Git 용어가 드러나지 않는다. 문구 파일에 commit, branch, fork, PR, merge, push, pull, clone, ref, 커밋, 브랜치, 포크, 머지, 푸시, 클론을 쓰지 않는다. 화면이 받는 커밋 ID는 "저장 지점의 ID"로만 다루고 보여 주지 않는다.
- 화면에 보이는 문구는 `app/src/i18n/ko.ts`에서 키로 가져온다. 이름 뒤의 조사는 `i18n/josa.ts`를 쓴다. 날짜와 수는 `Intl`로 만든다. 색 값은 `app/src/theme/tokens.css`에만 적는다.
- 색의 뜻: 파랑은 선택과 놓을 자리, 노랑은 저장 지점 이후에 바뀐 것, 빨강은 삭제와 오류. 새 뜻을 만들지 않는다. AA 글꼴은 판 안에서만 쓴다.
- Rust에서 만드는 오류와 결과는 문구가 아니라 코드와 값을 담는다. 화면에 넘기는 값은 `aa-app`의 전용 타입이고 JSON 키는 camelCase다.
- 자동 테스트는 네트워크를 쓰지 않는다. 파일을 쓰는 시험은 임시 폴더만 쓴다.
- 가짜 백엔드(`app/src/api/mock*.ts`)는 실제 백엔드와 같은 결과를 내야 한다. 화면에 보이는 차이는 결함이다.
- 동작은 `actions/registry.ts` 한 곳에 정의하고 메뉴, 우클릭 메뉴, 단축키가 같은 정의를 쓴다. 도우미는 옆 파일에 둘 수 있다.
- 조합 중(IME, `isComposing`)의 키는 동작으로 처리하지 않는다. 새 대화상자는 `shell/useModal.ts`를 쓴다.
- ID는 저장소 안에서 하나뿐이다. 되돌리기와 되살리기가 같은 ID를 둘 만들지 않는다.
- 태그, `meta_*`, 앱이 모르는 키는 되돌리기와 되살리기에서 그때 것 그대로 돌아온다.
- 고칠 수 없는 저장소(구독, 앱보다 새 형식)에는 가져오기, 되돌리기, 되살리기를 하지 않는다(`read_only`, `needs_app_update`).
- 사용자의 파일을 지우지 않는다. 내보내기는 새 파일만 만든다. 저장 창에서 사람이 덮어쓰기를 고른 파일 하나만 예외다.

## Review Focus

설계가 암시하지만 작업의 기본 시험만으로는 빠지기 쉬운 것이다. 각 줄의 시험은 괄호 안의 작업에 넣었다.

1. **인코딩이 섞인 폴더.** UTF-8, Shift_JIS, CP949, 깨진 파일이 섞인 폴더를 가져오면, 확정된 것은 묻지 않고, 불확실한 것만 목록에 나오며, 깨진 파일 하나가 전체를 멈추지 않는다. 한글 MLT가 일본어로 잘못 읽힌 채 조용히 들어가지 않는다. (Task 1, Task 2, Task 5)
2. **큰 폴더를 통째로 가져온다.** 파일 1,000개에 AA 100,000개를 가져와도 10초 안에 끝나고, 진행이 보이며, 실행 취소 한 번으로 전부 사라진다. (Task 2의 `#[ignore]` 규모 시험, Task 5)
3. **내보낼 파일 이름.** 제목에 `/`나 `?`가 있거나, 같은 제목의 묶음이 둘이거나, 그 자리에 같은 이름의 파일이 이미 있어도 내보내기가 끝나고 아무것도 덮어쓰지 않는다. (Task 3)
4. **되살릴 자리가 달라졌다.** 지운 AA의 묶음이 없어졌거나, 지운 묶음의 폴더가 없어졌거나, 되살릴 묶음의 AA 일부가 다른 묶음에 살아 있어도, 같은 ID가 둘이 되지 않고 거절할 때는 이유를 말한다. (Task 7)
5. **길고 큰 이력.** 저장 지점이 수백 개여도 이력 목록이 30줄씩 바로 뜨고, 변경이 수천 건인 저장 지점(폴더째 가져온 것)의 탭이 열린다. (Task 6의 `#[ignore]` 규모 시험, Task 9)

---

## File Structure

```
crates/aa-mlt/                      새 크레이트: 판별, 읽기, 쓰기 (파일과 Git을 모른다)   (Task 1)
crates/aa-app/src/
  import.rs     scan_mlt, import_mlt                                                  (Task 2)
  export.rs     check_export, export_mlt, 파일 이름                                    (Task 3)
  history.rs    history, history_entry, history_item, aa_versions                     (Task 6)
  restore.rs    RestoreOp, Library::restore                                           (Task 7)
  error.rs      + Io, UnknownPoint, NotEmpty, AlreadyExists                           (Task 2, 6, 7)
crates/aa-git/src/snapshot.rs       + Store::first_parents                            (Task 6)
app/src-tauri/                      명령, tauri-plugin-dialog, 권한                    (Task 4, 8)
app/src/
  api/{types,tauri,mock}.ts, api/mockMlt.ts, api/mockHistory.ts                       (Task 4, 8)
  mlt/ImportDialog.tsx, mlt/ExportDialog.tsx, actions/mltActions.ts                   (Task 5)
  history/HistoryPanel.tsx, history/PointTab.tsx, state/history.ts                    (Task 9)
  history/VersionsTab.tsx, side/PendingPanel.tsx                                      (Task 10)
```

---

### Task 1: MLT 글자 처리 (`aa-mlt`)

**Files:**
- Create: `crates/aa-mlt/Cargo.toml`, `crates/aa-mlt/src/lib.rs`
- Modify: 작업 공간 `Cargo.toml`(멤버는 `crates/*`라 자동이면 건드리지 않는다)
- Test: `crates/aa-mlt/src/lib.rs`의 단위 시험

**Interfaces:**
- Produces:

```rust
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Encoding { Utf8, ShiftJis, Cp949 }

pub struct Detected { pub encoding: Encoding, pub sure: bool }
pub fn detect(bytes: &[u8]) -> Detected;                       // 정한 것 3
/// 대체 문자가 들어갔으면 lossy가 true다.
pub fn decode(bytes: &[u8], encoding: Encoding) -> (String, bool);
/// 정한 것 4. AA 본문들.
pub fn split(text: &str) -> Vec<String>;
/// 정한 것 10. 조각들을 MLT 글 하나로 잇는다(줄바꿈 CRLF).
pub fn join(blocks: &[&str]) -> String;
pub struct Encoded { pub bytes: Vec<u8>, pub unmappable: usize }
/// Utf8과 ShiftJis만 받는다. ShiftJis로 적을 수 없는 글자는 `&#숫자;`로 적고 센다(정한 것 11).
pub fn encode(text: &str, encoding: Encoding) -> Result<Encoded, UnsupportedEncoding>;
```

`encoding_rs`의 `SHIFT_JIS`, `EUC_KR`(CP949를 포함한다), `UTF_8`을 쓴다.

- [ ] **Step 1: 실패하는 시험을 쓴다.**

```rust
// detect_ascii_is_utf8_sure, detect_utf8_with_bom_is_sure
// detect_sjis_only (CP949로는 오류가 나는 Shift_JIS 바이트) → ShiftJis, sure
// detect_cp949_only ("안녕하세요 테스트"를 EUC_KR로 인코딩; Shift_JIS로 오류가 나는지 시험 안에서 확인) → Cp949, sure
// detect_both_valid → ShiftJis, !sure      detect_neither → ShiftJis, !sure
// decode_strips_nothing_but_reports_lossy (깨진 바이트 → lossy true)
// split_basic: "a\n[SPLIT]\nb\n" → ["a", "b"]
// split_crlf_and_bom, split_marker_with_spaces ("  [SPLIT]  "), split_keeps_leading_blank_lines_and_indent
// split_drops_blank_blocks ("[SPLIT]\n\n[SPLIT]\na" → ["a"]), split_marker_inside_line_is_text ("x[SPLIT]")
// split_no_marker → 한 조각, split_empty → 빈 벡터
// join_uses_crlf_and_ends_with_newline: join(["a\nb","c"]) == "a\r\nb\r\n[SPLIT]\r\nc\r\n"
// roundtrip: split(join(xs)) == xs (끝에 빈 줄이 없는 xs)
// encode_utf8_no_bom, encode_sjis_roundtrip (일본어 AA 글자)
// encode_sjis_unmappable: "a\u{1F600}한" → bytes에 "&#128512;"와 "&#54620;", unmappable == 2
// encode_cp949_is_unsupported
```

- [ ] **Step 2: 실패를 확인한다.** `cargo test -p aa-mlt` → 컴파일 오류.
- [ ] **Step 3: 구현한다.**
- [ ] **Step 4: 통과를 확인한다.** `cargo test --workspace`, `cargo clippy --workspace -- -D warnings`, `cargo fmt --check`.
- [ ] **Step 5: 커밋한다.** `feat(aa-mlt): MLT의 인코딩 판별, 나누기, 잇기`

---

### Task 2: 가져오기 (`aa-app`)

**Files:**
- Create: `crates/aa-app/src/import.rs`
- Modify: `crates/aa-app/src/{lib,error,edit}.rs`, `crates/aa-app/Cargo.toml`
- Test: `crates/aa-app/tests/import.rs`, `crates/aa-app/tests/scale.rs`(`#[ignore]`)

**Interfaces:**
- Consumes: Task 1; M1-3의 편집 흐름(`edit_lock`, `working_commit`, `ensure_synced`, `read_working_with`, `file_changes`, `commit_changes`, `set_draft`, `push_history`, `outcome`), `clean_name`, M1-4 `copy.rs`의 새 ID 만드는 방식.
- Produces:

```rust
#[derive(Clone, Copy, Serialize)] #[serde(rename_all = "camelCase")]
pub struct Progress { pub done: usize, pub total: usize }

#[derive(Serialize)] #[serde(rename_all = "snake_case")]
pub enum SkipReason { Read, TooLarge, Empty }

#[derive(Serialize)] #[serde(rename_all = "camelCase")]
pub struct ScannedFile {
    pub path: String,            // 절대 경로
    pub folders: Vec<String>,    // 만들 폴더 이름들(위에서 아래로). 파일을 직접 골랐으면 비어 있다
    pub title: String,           // 묶음 제목
    pub encoding: aa_mlt::Encoding,
    pub sure: bool,
    pub aa_count: usize,
    pub preview: String,         // 첫 AA의 앞 20줄
}
#[derive(Serialize)] #[serde(rename_all = "camelCase")]
pub struct Skipped { pub path: String, pub reason: SkipReason }
#[derive(Serialize)] #[serde(rename_all = "camelCase")]
pub struct ScanResult { pub files: Vec<ScannedFile>, pub skipped: Vec<Skipped> }

#[derive(Deserialize)] #[serde(rename_all = "camelCase")]
pub struct ImportFile { pub path: String, pub folders: Vec<String>, pub title: String, pub encoding: aa_mlt::Encoding }

#[derive(Serialize)] #[serde(rename_all = "camelCase")]
pub struct ImportOutcome {
    pub folders: usize, pub bundles: usize, pub aas: usize,
    pub skipped: Vec<Skipped>,
    pub first: Option<String>,   // 처음 만든 묶음의 ID (화면이 고른다)
    pub changed: bool, pub dirty: bool, pub can_undo: bool, pub can_redo: bool,
}

pub const MAX_MLT_BYTES: u64 = 16 * 1024 * 1024;

impl Library {
    /// 경로는 파일들이거나 폴더 하나다. 저장소를 건드리지 않는다.
    pub fn scan_mlt(&self, paths: &[PathBuf], progress: &dyn Fn(Progress)) -> Result<ScanResult, AppError>;
    /// 한 파일을 다른 인코딩으로 다시 읽는다(불확실한 파일의 미리보기).
    pub fn rescan_mlt(&self, path: &Path, encoding: aa_mlt::Encoding) -> Result<ScannedFile, AppError>;
    pub fn import_mlt(&self, key: &str, parent: Option<&str>, files: &[ImportFile], progress: &dyn Fn(Progress))
        -> Result<ImportOutcome, AppError>;
}
// AppError에 더한다: Io { path: String }  (code "io") — 고른 경로 자체를 읽을 수 없을 때
```

정해 둔 동작:

- `scan_mlt`: 폴더면 정한 것 6대로 훑는다. `folders`의 첫 이름은 고른 폴더의 이름이다. 결과는 경로순(폴더 먼저가 아니라 전체 경로의 코드 포인트순)이다. 파일마다 정한 것 9의 이유로 건너뛴다. 폴더 자체를 읽을 수 없으면 `Io`. `progress`는 파일 하나를 볼 때마다 부른다(`total`은 찾은 파일 수).
- `rescan_mlt`: `folders`는 비우고 `sure`는 true로 돌려준다. `title`은 파일 이름에서 온다.
- `import_mlt`: 받는 저장소는 로컬이어야 한다(`ReadOnly`, `NeedsAppUpdate`). `parent`가 있으면 있는 폴더여야 한다(`UnknownFolder`). 파일을 다시 읽어 넘겨받은 인코딩으로 푼다. 같은 `folders` 경로는 폴더 하나를 함께 쓴다. `title`과 폴더 이름은 `clean_name`을 거친다(실패하면 그 파일은 `Read`로 건너뛴다). 들어간 것이 하나도 없으면 커밋을 만들지 않고 `changed: false`다. 들어간 것이 있으면 커밋 하나, 실행 취소 한 단계다. 본문에 대체 문자가 들어가도 넣는다(사람이 인코딩을 골랐다).
- 묶음 안의 AA는 파일 안의 순서, 묶음과 폴더의 ID는 새 무작위 ID다.

- [ ] **Step 1: 실패하는 시험을 쓴다.** 임시 폴더에 파일을 만들어 쓴다. 도우미는 `tests/edit.rs`의 `lib_with_local()`.

```rust
// scan_single_file: title은 확장자를 뺀 이름, aa_count, preview, folders 비어 있음
// scan_folder_builds_folder_names: root/a/x.mlt, root/b/c/y.MLT → folders ["root","a"], ["root","b","c"]; 경로순
// scan_folder_ignores_other_extensions_hidden_and_symlinks (심볼릭 링크는 unix에서만)
// scan_skips_empty_and_too_large (too_large는 MAX_MLT_BYTES+1 바이트의 성긴 파일) → skipped의 이유
// scan_reports_unsure (Task 1의 둘 다 읽히는 바이트) / scan_missing_folder_is_io
// scan_progress_reaches_total
// rescan_changes_decoding: CP949 파일을 ShiftJis로 훑은 뒤 Cp949로 다시 → preview에 한글
// import_files_into_folder: 폴더 f에 파일 둘 → children(f)에 묶음 둘, AA 순서, outcome 수치, first
// import_folder_tree: 위 scan 결과를 그대로 넘기면 폴더 root/a, root/b/c와 묶음들. 폴더는 한 번씩만
// import_is_one_undo_step: 파일 셋을 가져온 뒤 undo 한 번 → 전부 사라지고 dirty false
// import_skips_unreadable_but_keeps_rest: 훑은 뒤 파일 하나를 지우고 가져오기 → skipped 1, 나머지는 들어감
// import_nothing_makes_no_commit: 모두 건너뛰면 changed false, can_undo 그대로
// import_into_subscription_is_read_only / import_unknown_parent
// import_keeps_duplicate_names: 같은 제목의 묶음이 이미 있어도 그대로 들어감(둘이 됨)
// import_pending_summary: pending().summary가 folders_added, bundles_added, aa_added를 말한다
// (scale, #[ignore]) import_large_folder: 파일 1,000개 × AA 100개 → scan과 import 각각 10초 안, undo 1초 안
```

- [ ] **Step 2: 실패를 확인한다.** `cargo test -p aa-app --test import` → 컴파일 오류.
- [ ] **Step 3: 구현한다.** 받는 쪽은 `Working`에 폴더와 묶음을 더해 `file_changes`로 쓴다.
- [ ] **Step 4: 통과를 확인한다.** `cargo test --workspace`, clippy, 그리고 규모 시험을 한 번 돌려 세 수치를 보고에 적는다.
- [ ] **Step 5: 커밋한다.** `feat(aa-app): MLT 파일과 폴더 가져오기`

---

### Task 3: 내보내기 (`aa-app`)

**Files:**
- Create: `crates/aa-app/src/export.rs`
- Modify: `crates/aa-app/src/lib.rs`
- Test: `crates/aa-app/tests/export.rs`

**Interfaces:**
- Consumes: Task 1; `working_commit`, `Store::read_bundle_blob`, `read_folders`, `bundle_blobs`.
- Produces:

```rust
#[derive(Deserialize)] #[serde(tag = "kind", rename_all = "snake_case")]
pub enum ExportSource { Bundle { id: String }, Folder { id: String }, Repo }

#[derive(Serialize)] #[serde(rename_all = "camelCase")]
pub struct Unmappable { pub bundle_id: String, pub title: String, pub count: usize }
#[derive(Serialize)] #[serde(rename_all = "camelCase")]
pub struct ExportCheck { pub bundles: usize, pub aas: usize, pub unmappable: Vec<Unmappable> }
#[derive(Serialize)] #[serde(rename_all = "camelCase")]
pub struct ExportOutcome { pub files: usize, pub root: String }   // root: 만든 파일 또는 폴더의 경로

/// 제목을 파일 이름으로 바꾼다(확장자 없이). 정한 것 12.
pub fn file_stem(title: &str) -> String;

impl Library {
    /// 아무것도 쓰지 않는다. encoding이 ShiftJis일 때만 unmappable을 채운다.
    pub fn check_export(&self, key: &str, source: &ExportSource, encoding: aa_mlt::Encoding) -> Result<ExportCheck, AppError>;
    /// Bundle이면 dest는 만들 파일의 경로(저장 창이 준 것, 있으면 덮어쓴다), Folder와 Repo면 dest는 있는 폴더다.
    pub fn export_mlt(&self, key: &str, source: &ExportSource, dest: &Path, encoding: aa_mlt::Encoding, progress: &dyn Fn(Progress))
        -> Result<ExportOutcome, AppError>;
}
```

정해 둔 동작:

- 읽는 것은 지금 모습(`working_commit`)이다. 구독한 저장소도 된다. 앱보다 새 형식의 저장소도 읽을 수 있으면 내보낸다.
- 묶음 하나의 글: AA는 본문, 구획은 제목을 조각으로 삼아 `aa_mlt::join`, 그리고 `encode`. 빈 묶음은 빈 파일이다.
- `Folder`: `dest` 아래에 그 폴더 이름(`file_stem`)의 폴더를 새로 만들고 하위 구조를 그대로 만든다. 그 이름이 이미 있으면 ` (2)`, ` (3)`…을 붙인 새 폴더를 만든다. `Repo`: 저장소 제목으로 같은 일을 한다. 빈 폴더도 만든다.
- 같은 폴더 안의 같은 이름(대소문자를 무시하고 비교)은 정한 것 12대로 번호를 붙인다. 파일과 폴더는 같은 이름 공간이다.
- `Folder`와 `Repo`는 새로 만든 폴더 안에만 쓰므로 덮어쓰는 일이 없다. 쓰다가 실패하면 `Io { path }`로 멈춘다(이미 쓴 것은 둔다).
- `Cp949`로는 내보내지 않는다. 화면이 고르지 못하게 하고, 백엔드는 `Internal { detail: "encoding" }`으로 거절한다.
- `progress`는 묶음 하나를 쓸 때마다 부른다.

- [ ] **Step 1: 실패하는 시험을 쓴다.**

```rust
// file_stem_replaces_forbidden ("a/b:c?" → "a_b_c_"), file_stem_trims_dots_and_spaces ("x. " → "x")
// file_stem_empty_is_default ("" 과 "..." → "묶음"), file_stem_reserved ("con" → "_con", "NUL" → "_NUL")
// export_bundle_writes_blocks: AA 둘과 구획 하나 → 파일 내용이 "a\r\n[SPLIT]\r\n구획제목\r\n[SPLIT]\r\nb\r\n"
// export_bundle_sjis_bytes: Shift_JIS로 내보낸 파일을 aa_mlt::decode로 읽으면 같은 글
// export_then_import_roundtrip: 내보낸 파일을 scan+import → 본문이 같다(구획은 AA가 된다)
// export_folder_keeps_structure: 폴더 f(묶음 x, 하위 폴더 g(묶음 y), 빈 하위 폴더 h) → dest/f/x.mlt, dest/f/g/y.mlt, dest/f/h/
// export_folder_dedups_names: 제목이 같은 묶음 둘, 제목이 "A"와 "a"인 묶음 → "t.mlt", "t (2).mlt", "A.mlt", "a (2).mlt"
// export_folder_never_overwrites: dest에 "f"가 이미 있으면 "f (2)"를 만들고 원래 것은 그대로
// export_repo_uses_title / export_uses_draft_state (저장 지점 없이 고친 본문이 나온다)
// export_from_subscription_works
// check_export_counts_unmappable: 한글이 든 묶음 → unmappable에 그 묶음과 글자 수, Utf8이면 비어 있음
// export_unknown_bundle_and_folder / export_missing_dest_is_io
```

- [ ] **Step 2~4:** 실패 확인, 구현, `cargo test --workspace`와 clippy.
- [ ] **Step 5: 커밋한다.** `feat(aa-app): MLT로 내보내기`

---

### Task 4: MLT 명령, 고르기 창, 가짜 백엔드

**Files:**
- Modify: `app/src-tauri/{Cargo.toml,src/lib.rs,capabilities/default.json}`, `app/package.json`, `app/src/api/{types,tauri,mock,errors}.ts`, `app/src/i18n/ko.ts`
- Create: `app/src/api/mockMlt.ts`
- Test: `app/src-tauri/src/lib.rs`의 시험, `app/src/api/mock.test.ts`

**Interfaces:**
- Consumes: Task 2, Task 3.
- Produces (`app/src/api/types.ts`):

```ts
export type MltEncoding = "utf8" | "shift_jis" | "cp949";
export interface Progress { done: number; total: number }
export type SkipReason = "read" | "too_large" | "empty";
export interface ScannedFile { path: string; folders: string[]; title: string; encoding: MltEncoding; sure: boolean; aaCount: number; preview: string }
export interface Skipped { path: string; reason: SkipReason }
export interface ScanResult { files: ScannedFile[]; skipped: Skipped[] }
export interface ImportFile { path: string; folders: string[]; title: string; encoding: MltEncoding }
export interface ImportOutcome { folders: number; bundles: number; aas: number; skipped: Skipped[]; first: string | null; changed: boolean; dirty: boolean; canUndo: boolean; canRedo: boolean }
export type ExportSource = { kind: "bundle"; id: string } | { kind: "folder"; id: string } | { kind: "repo" };
export interface ExportCheck { bundles: number; aas: number; unmappable: { bundleId: string; title: string; count: number }[] }
export interface ExportOutcome { files: number; root: string }
// AppError에 더한다: { code: "io"; path: string }
// Api에 더한다:
//   pickMltFiles(): Promise<string[] | null>;            // 취소하면 null
//   pickFolder(): Promise<string | null>;
//   pickSaveFile(defaultName: string): Promise<string | null>;
//   scanMlt(paths: string[], onProgress?: (p: Progress) => void): Promise<ScanResult>;
//   rescanMlt(path: string, encoding: MltEncoding): Promise<ScannedFile>;
//   importMlt(key: string, parent: string | null, files: ImportFile[], onProgress?: (p: Progress) => void): Promise<ImportOutcome>;
//   checkExport(key: string, source: ExportSource, encoding: MltEncoding): Promise<ExportCheck>;
//   exportMlt(key: string, source: ExportSource, dest: string, encoding: MltEncoding, onProgress?: (p: Progress) => void): Promise<ExportOutcome>;
```

Tauri: 명령 `scan_mlt`, `rescan_mlt`, `import_mlt`, `check_export`, `export_mlt`. 진행은 `tauri::ipc::Channel<Progress>` 인자(`onProgress`)로 보낸다. 고르기 창은 `tauri-plugin-dialog`의 `open`(파일 여럿: 확장자 `mlt`, `txt` / 폴더 하나)과 `save`(확장자 `mlt`)를 `tauri.ts`에서 부른다. 권한은 `dialog:allow-open`, `dialog:allow-save`만 더한다. 파일 시스템 플러그인은 넣지 않는다.

오류 문구: `io` "파일을 읽거나 쓸 수 없습니다: {path}".

가짜 백엔드(`mockMlt.ts`): 기억 속의 가짜 파일 나무를 둔다. 기본 내용은 `/가짜/MLT/やる夫/基本.mlt`(UTF-8, AA 3), `/가짜/MLT/やる夫/表情.mlt`(Shift_JIS 확정, AA 2), `/가짜/MLT/기타/불확실.mlt`(불확실, AA 1; `cp949`로 다시 읽으면 한글), `/가짜/MLT/빈.mlt`(AA 0), `/가짜/MLT/메모.txt`다. `pickMltFiles`는 `基本.mlt`와 `불확실.mlt`를, `pickFolder`는 `/가짜/MLT`를, `pickSaveFile`은 `/가짜/내보냄/<이름>`을 돌려준다. 시험이 바꿀 수 있게 `MockApi`에 `setPicked(kind, value)`와 `exported: Record<string, string>`(경로 → 글)을 둔다. 훑기, 가져오기, 내보내기의 동작은 Task 2와 3의 "정해 둔 동작"을 따른다. 진행은 파일마다 부른다.

- [ ] **Step 1: 실패하는 시험을 쓴다.** `mock.test.ts`에 Task 2와 3의 시험 가운데 다음을 같은 이름으로 옮긴다.

```ts
// scan_folder_builds_folder_names, scan_skips_empty, scan_reports_unsure, rescan_changes_decoding, scan_progress_reaches_total
// import_files_into_folder, import_folder_tree, import_is_one_undo_step, import_nothing_makes_no_commit
// import_into_subscription_is_read_only, import_unknown_parent, import_keeps_duplicate_names, import_pending_summary
// export_bundle_writes_blocks(exported의 글), export_folder_keeps_structure, export_folder_dedups_names
// check_export_counts_unmappable, export_uses_draft_state
// pick*이 setPicked(…, null) 뒤에 null을 돌려준다
```

`lib.rs`: `import_mlt`가 위 JSON 모양(`files[].encoding: "shift_jis"`)을 받는지, `export_mlt`의 `source: {"kind":"repo"}`가 풀리는지, 받는 쪽이 구독이면 `{"code":"read_only",…}`인지 본다.

- [ ] **Step 2~4:** 실패 확인, 구현, `npm --prefix app test`, `npm --prefix app run build`, `cargo test --workspace`.
- [ ] **Step 5: 커밋한다.** `feat(app): MLT 명령, 파일 고르기, 가짜 백엔드`

---

### Task 5: 가져오기와 내보내기 화면

**Files:**
- Create: `app/src/mlt/{ImportDialog,ExportDialog}.tsx`와 `.module.css`, `app/src/actions/mltActions.ts`
- Modify: `app/src/actions/{registry,DialogHost}.tsx`, `app/src/state/{ui,edits}.ts`, `app/src/i18n/ko.ts`
- Test: `app/src/mlt/{ImportDialog,ExportDialog}.test.tsx`, `app/src/actions/registry.test.ts`

**Interfaces:**
- Consumes: Task 4의 `Api`; `useModal`; `useEdits`(저장소마다 차례로 보내기).
- Produces:
  - `useEdits`에 `importMlt(repoKey, parent, files, onProgress)`: 다른 편집처럼 그 저장소의 차례에 넣고, 끝나면 보기와 변경 목록을 새로 읽는다.
  - `Dialog`에 `{ kind: "importMlt"; repoKey: string; parent: string | null; paths: string[] }`, `{ kind: "exportMlt"; repoKey: string; source: ExportSource; name: string }`.
  - 동작:

| ID | 이름 | 메뉴 | 쓸 수 있을 때 |
|---|---|---|---|
| `mlt.importFiles` | MLT 파일 가져오기… | 파일 | 고른 것이 고칠 수 있는 저장소의 저장소·폴더·묶음·AA |
| `mlt.importFolder` | MLT 폴더 가져오기… | 파일 | 위와 같다 |
| `mlt.export` | MLT로 내보내기… | 파일 | 고른 것이 저장소·폴더·묶음(AA면 그 묶음) |

  받는 자리: 저장소를 골랐으면 최상위, 폴더면 그 폴더, 묶음이나 AA면 그 묶음이 있는 폴더다. 우클릭 메뉴(저장소, 폴더, 묶음 줄)에는 "새 묶음" 뒤에 세 항목을 둔다.

가져오기 대화상자:

1. 동작이 고르기 창을 띄우고, 경로를 얻으면 대화상자를 연다. 취소하면 아무 일도 없다.
2. 훑는 동안 "파일을 살펴보는 중… N / 전체".
3. 훑은 뒤: "묶음 N개, AA M개를 '받는 자리 이름'에 가져옵니다". 건너뛴 파일이 있으면 "가져올 수 없는 파일 K개"와 이유별 목록(접을 수 있다). 불확실한 파일이 있으면 "글자가 맞는지 확인해 주세요" 아래에 파일마다 줄: 이름, 인코딩 고르기(UTF-8, Shift_JIS, 한국어(CP949)), 미리보기(AA 글꼴의 판). 인코딩을 바꾸면 `rescanMlt`로 미리보기와 AA 수가 바뀐다. 한꺼번에 바꾸는 "모두 이 인코딩으로"가 있다.
4. "가져오기"는 가져올 파일이 하나라도 있을 때 켜진다. 누르면 "가져오는 중… N / 전체", 끝나면 닫고 알림 "묶음 N개를 가져왔습니다"(건너뛴 것이 있으면 "(K개는 가져오지 못했습니다)"와 함께 대화상자를 닫지 않고 목록을 보여 준다). `first`의 묶음을 고르고 받는 폴더를 펼친다.
5. 일하는 동안 Esc와 닫기는 막힌다. 실패하면 대화상자에 오류 문구를 보이고 닫지 않는다.

내보내기 대화상자: 인코딩 고르기(UTF-8, Shift_JIS; 기본은 UTF-8, 마지막에 고른 것을 설정 `mltExportEncoding`에 기억). 열 때와 인코딩을 바꿀 때 `checkExport`를 불러 "묶음 N개, AA M개"와, Shift_JIS에서 적을 수 없는 글자가 있으면 "Shift_JIS로 적을 수 없는 글자가 K개 있습니다. `&#숫자;`로 적힙니다"와 묶음 목록(처음 20개)을 보인다. "내보내기"를 누르면 묶음 하나는 `pickSaveFile(<파일 이름>.mlt)`, 폴더와 저장소는 `pickFolder()`로 자리를 얻어 `exportMlt`. 끝나면 닫고 알림 "파일 N개를 내보냈습니다".

- [ ] **Step 1: 실패하는 시험을 쓴다.**

```ts
// registry: 세 동작의 쓸 수 있는 조건(구독에서는 가져오기 꺼짐, 내보내기 켜짐), 받는 자리 계산, 우클릭 메뉴의 순서
// registry: 고르기를 취소하면 대화상자가 열리지 않는다
// ImportDialog: 훑는 동안 진행 문구 → 훑은 뒤 요약 문구(묶음 수, AA 수, 받는 자리 이름과 조사)
// ImportDialog: 불확실한 파일만 줄로 나온다. 인코딩을 cp949로 바꾸면 미리보기가 한글이 된다
// ImportDialog: "모두 이 인코딩으로"가 불확실한 줄 전부를 바꾼다
// ImportDialog: 건너뛴 파일의 수와 이유가 보인다. 가져올 것이 없으면 단추가 꺼져 있다
// ImportDialog: 가져오면 받는 폴더에 묶음이 생기고, first가 골라지고, 알림이 뜨고, 되돌리기 한 번으로 사라진다
// ImportDialog: 가져오기가 실패하면(failNext) 오류 문구가 보이고 닫히지 않는다. 일하는 동안 Esc가 닫지 않는다
// ImportDialog: 조합 중의 Enter는 가져오지 않는다
// ExportDialog: 수치가 보인다. Shift_JIS를 고르면 경고와 묶음 목록, UTF-8로 돌아오면 사라진다
// ExportDialog: 묶음은 pickSaveFile, 폴더는 pickFolder를 부른다. 고르기를 취소하면 대화상자는 그대로다
// ExportDialog: 내보낸 뒤 알림, mock.exported에 파일이 있다. 고른 인코딩이 다음에 열 때 기억돼 있다
```

- [ ] **Step 2~4:** 실패 확인, 구현, `npm --prefix app test`와 `npm --prefix app run build`.
- [ ] **Step 5: 커밋한다.** `feat(app): MLT 가져오기와 내보내기 화면`

---

### Task 6: 이력 읽기 (`aa-git`, `aa-app`)

**Files:**
- Create: `crates/aa-app/src/history.rs`
- Modify: `crates/aa-git/src/snapshot.rs`, `crates/aa-app/src/{lib,error,pending,view}.rs`
- Test: `crates/aa-git`의 시험, `crates/aa-app/tests/history.rs`, `crates/aa-app/tests/scale.rs`(`#[ignore]`)

**Interfaces:**
- Consumes: `pending.rs`의 `partial_snapshots`와 `describe`(둘을 `pub(crate)`로 열어 쓴다), `aa_merge::{diff, summarize}`, `Store::{tip, parents, message, time, head_ref}`.
- Produces:

```rust
// aa-git
impl Store {
    /// from에서 첫 부모만 따라 limit개까지. from을 포함한다.
    pub fn first_parents(&self, from: Oid, limit: usize) -> Result<Vec<Oid>, GitError>;
}

// aa-app (모두 Serialize, camelCase)
pub struct PointInfo { pub id: String, pub time: i64, pub message: String, pub first: bool, pub summary: SummaryView }
pub struct HistoryPage { pub points: Vec<PointInfo>, pub next: Option<String> }   // next: 이어 읽을 저장 지점의 ID
pub struct PointDetail { pub point: PointInfo, pub parent: Option<String>, pub changes: Vec<ChangeView> }
pub struct Located { pub bundle_id: String, pub bundle_title: String, pub entry: EntryView }
pub struct ItemAt { pub before: Option<Located>, pub after: Option<Located> }
pub struct AaVersion { pub point: PointInfo, pub at: Option<Located> }   // at이 None이면 그때 지워졌다
pub struct Versions { pub versions: Vec<AaVersion>, pub truncated: bool }

pub const HISTORY_PAGE: usize = 30;
pub const VERSION_SCAN: usize = 200;

impl Library {
    pub fn history(&self, key: &str, from: Option<&str>) -> Result<HistoryPage, AppError>;
    pub fn history_point(&self, key: &str, point: &str) -> Result<PointDetail, AppError>;
    pub fn history_item(&self, key: &str, point: &str, id: &str) -> Result<ItemAt, AppError>;
    pub fn aa_versions(&self, key: &str, id: &str) -> Result<Versions, AppError>;
}
// AppError에 더한다: UnknownPoint { key: String, point: String }  (code "unknown_point")
```

정해 둔 동작:

- 시작은 저장된 모습의 끝이다: 로컬은 `MAIN_REF`, 구독은 HEAD가 가리키는 것. 초안은 이력에 없다(정한 것 25).
- `history`: `from`이 없으면 끝에서, 있으면 그 저장 지점부터 `HISTORY_PAGE`개. 최근 것이 먼저다. `summary`는 부모와의 차이다. 부모가 없으면 `first: true`이고 요약은 빈 저장소와의 차이다. `from`이 그 이력 위에 없거나 ID 모양이 아니면 `UnknownPoint`.
- `history_point`: 부모와의 차이를 `describe`로 낸 것이다(`pending`과 같은 줄 모양, 같은 순서).
- `history_item`: 그 저장 지점에서 `id`의 전(부모에서의 모습)과 후다. 묶음을 옮긴 항목이면 두 `bundle_id`가 다르다. 바뀐 묶음 안에서만 찾는다. 어느 쪽에도 없으면 `UnknownEntry`.
- `aa_versions`: 끝에서 `VERSION_SCAN`개까지 훑어, 그 AA가 생겼거나 내용(제목, 태그, 본문, 모르는 키)이 바뀌었거나 지워진 저장 지점만 모은다. 묶음만 옮겨진 것은 넣지 않는다. 최근 것이 먼저다. 이력이 더 남았으면 `truncated: true`. 하나도 없으면 빈 목록이다(오류가 아니다).
- 저장 지점 하나를 볼 때 읽는 것은 부모와 blob이 다른 묶음뿐이다.

- [ ] **Step 1: 실패하는 시험을 쓴다.** 도우미: 로컬 저장소에 편집과 `save_point`를 번갈아 하는 것.

```rust
// first_parents_follows_first_parent_only (aa-git: 부모 둘인 커밋을 만들어 둘째 부모 쪽이 빠지는지), first_parents_limit
// history_lists_points_newest_first: 저장 지점 둘 → [둘째, 첫째, 만듦]; 만듦은 first true; message와 time
// history_summary_per_point: 첫째에서 AA 2 추가, 둘째에서 1 수정 → 각 summary
// history_ignores_draft: 저장 지점 없이 고친 것은 목록에 없다
// history_pages: 저장 지점 35개 → 첫 쪽 30개와 next, next로 부르면 나머지와 next None
// history_unknown_from / history_of_subscription (file:// 원격의 커밋 둘) / history_unknown_repo
// point_changes_match_pending: 저장 지점을 만들기 직전의 pending().changes == 만든 뒤 history_point(끝).changes
// point_of_first_commit_has_no_parent
// item_modified_before_after / item_added_has_no_before / item_removed_has_no_after
// item_moved_between_bundles: before.bundle_id != after.bundle_id
// item_unknown_in_point
// versions_lists_only_content_changes: 만듦, 본문 고침, 다른 AA 고침, 묶음 옮김, 제목 고침 → 3개(제목, 본문, 만듦)
// versions_shows_deletion: 지운 저장 지점이 at None으로 맨 앞
// versions_follow_across_bundles: 옮긴 뒤 고친 것도 같은 ID로 잡힌다
// versions_unknown_id_is_empty
// (scale, #[ignore]) history_of_long_repo: 묶음 1,000개 저장소에 저장 지점 300개(매번 묶음 하나 고침)
//    → history 첫 쪽 1초 안, aa_versions 2초 안; 변경 100,000건인 저장 지점의 history_point 2초 안
```

- [ ] **Step 2~4:** 실패 확인, 구현, `cargo test --workspace`와 clippy, 규모 시험 한 번(수치를 보고에 적는다).
- [ ] **Step 5: 커밋한다.** `feat(aa-app): 저장 지점의 이력 읽기`

---

### Task 7: 되돌리기와 되살리기 (`aa-app`)

**Files:**
- Create: `crates/aa-app/src/restore.rs`
- Modify: `crates/aa-app/src/{lib,error,edit}.rs`
- Test: `crates/aa-app/tests/restore.rs`

**Interfaces:**
- Consumes: Task 6의 저장 지점 찾기; M1-3의 편집 흐름과 `Working`.
- Produces:

```rust
#[derive(Deserialize)] #[serde(tag = "kind", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub enum RestoreOp {
    /// AA(또는 구획) 하나를 그 저장 지점의 모습으로. 지금 없으면 되살린다.
    Item { point: String, id: String },
    /// 지금 없는 묶음을 그 저장 지점의 모습으로 되살린다.
    Bundle { point: String, id: String },
    /// "저장 지점 이후 변경"의 한 줄을 저장된 모습으로.
    Saved { target: SavedTarget },
}
#[derive(Deserialize)] #[serde(tag = "kind", rename_all = "snake_case")]
pub enum SavedTarget { Repo, Folder { id: String }, Bundle { id: String }, BundleOrder { id: String }, Item { id: String } }

impl Library {
    pub fn restore(&self, key: &str, op: RestoreOp) -> Result<EditOutcome, AppError>;
}
// AppError에 더한다: NotEmpty (code "not_empty"), AlreadyExists (code "already_exists")
```

정해 둔 동작. "그때"는 `point`의 모습, `Saved`에서는 저장된 모습(`main`)이다. "지금"은 초안을 포함한 지금 모습이다.

- 공통: 로컬 저장소만(`ReadOnly`, `NeedsAppUpdate`). `point`가 이력에 없으면 `UnknownPoint`. 바뀐 것이 없으면 커밋 없이 `changed: false`. 바뀌면 커밋 하나, 실행 취소 한 단계. `created`는 되살린 것의 ID다.
- `Item`:
  - 그때 그 ID가 없으면 `UnknownEntry`.
  - 지금 있으면: 제목, 태그, 본문, 모르는 키를 그때 것으로 바꾼다. 자리는 그대로다(정한 것 19).
  - 지금 없으면: 그때 있던 묶음이 지금 있어야 한다(없으면 `UnknownBundle`). 정한 것 20의 자리에 그때 모습으로 넣는다.
- `Bundle`:
  - 그때 그 묶음이 없으면 `UnknownBundle`. 지금 있으면 `AlreadyExists`.
  - 메타와 항목을 그때 것 그대로 되살린다. 폴더가 지금 없으면 최상위. 지금 다른 묶음에 살아 있는 ID의 항목은 뺀다(정한 것 21).
- `Saved`:

| target | 저장된 모습과 지금 | 하는 일 |
|---|---|---|
| `Repo` | | 매니페스트를 저장된 것으로 |
| `Item` | 양쪽에 있고 같은 묶음 | 내용을 저장된 것으로(자리는 그대로) |
| `Item` | 양쪽에 있고 다른 묶음 | 저장된 묶음으로 되옮기고(자리는 정한 것 20의 규칙) 내용도 저장된 것으로. 그 묶음이 지금 없으면 `UnknownBundle` |
| `Item` | 지금만 있다 | 지운다 |
| `Item` | 저장된 쪽만 있다 | `Item`의 되살리기와 같다 |
| `Bundle` | 양쪽에 있다 | 제목, 태그, 출처, 모르는 키, 폴더를 저장된 것으로. 저장된 폴더가 지금 없으면 폴더는 그대로 둔다. 항목은 건드리지 않는다 |
| `Bundle` | 지금만 있다 | 묶음을 지운다 |
| `Bundle` | 저장된 쪽만 있다 | `Bundle`의 되살리기와 같다 |
| `BundleOrder` | 양쪽에 있다 | 양쪽에 다 있는 항목들을, 지금 그 항목들이 차지한 자리들 안에서 저장된 순서로 다시 놓는다. 지금만 있는 항목은 제자리다 |
| `Folder` | 양쪽에 있다 | 이름과 위치를 저장된 것으로. 저장된 위 폴더가 지금 없거나 되돌리면 자기 아래로 들어가게 되면 `BadDestination` |
| `Folder` | 지금만 있다 | 안에 폴더도 묶음도 없으면 지운다. 있으면 `NotEmpty` |
| `Folder` | 저장된 쪽만 있다 | 그 폴더 하나를 되살린다(안의 것은 되살리지 않는다). 위 폴더가 지금 없으면 최상위 |

  어느 쪽에도 없는 ID면 `UnknownFolder`, `UnknownBundle`, `UnknownEntry`다.

- [ ] **Step 1: 실패하는 시험을 쓴다.** 되돌린 뒤에는 `bundle`, `children`, `pending`으로 읽고, 매번 `aa_format::check`가 문제를 내지 않는지 본다(도우미 `assert_sound(lib, key)`).

```rust
// item_to_earlier_version_keeps_place: 본문을 두 번 고쳐 저장 지점 둘 → 첫 저장 지점으로 → 본문과 제목이 그때 것, 순서는 지금 것
// item_restore_brings_back_tags_and_extra (meta_x와 모르는 키가 든 AA를 commit_raw_files로 심어 둔다)
// item_restore_same_content_is_no_change (changed false, can_undo 그대로)
// item_restore_deleted_goes_after_nearest_survivor: [a,b,c,d]에서 c를 지우고 b도 지운 뒤 c 되살리기 → [a,c,d]
// item_restore_deleted_first_goes_to_front
// item_restore_deleted_when_bundle_gone_is_unknown_bundle
// item_restore_moved_item_stays_where_it_is_now: 옮긴 AA를 옛 모습으로 → 지금 묶음에 그대로, 내용만 바뀜
// item_restore_section (구획도 된다)
// item_unknown_in_point / unknown_point / restore_in_subscription_is_read_only
// bundle_restore_brings_back_everything: 메타(태그, 출처), 항목 순서, ID가 그때와 같다
// bundle_restore_when_folder_gone_goes_to_top
// bundle_restore_skips_items_alive_elsewhere: 묶음 B의 AA x를 A로 옮기고 B를 지운 뒤 B 되살리기(옮기기 전 저장 지점) → B에 x 없음, check 통과
// bundle_restore_existing_is_already_exists / bundle_unknown_in_point
// restore_is_one_undo_step: 되살린 뒤 undo → 다시 없음
// saved_item_modified / saved_item_added_is_deleted / saved_item_removed_comes_back
// saved_item_moved_goes_back_with_content: 다른 묶음으로 옮기고 고친 AA → 원래 묶음, 원래 내용
// saved_item_moved_back_when_bundle_deleted_is_unknown_bundle
// saved_bundle_meta / saved_bundle_added_is_deleted / saved_bundle_removed_comes_back
// saved_bundle_moved_folder_gone_keeps_folder
// saved_bundle_order: 저장 [a,b,c] → 지금 [c,n,a,b] (n은 새 AA) → 되돌리면 [a,n,b,c]
// saved_folder_renamed_and_moved / saved_folder_parent_gone_is_bad_destination
// saved_folder_added_empty_is_deleted / saved_folder_added_with_bundle_is_not_empty
// saved_folder_removed_comes_back_alone
// saved_repo_title
// saved_each_change_row_clears_it: 여러 종류를 고친 뒤 pending().changes의 줄마다 맞는 target으로 restore를 부르면
//    (NotEmpty와 BadDestination이 난 줄은 빼고) 끝에 pending이 비고 dirty false다
```

- [ ] **Step 2~4:** 실패 확인, 구현, `cargo test --workspace`와 clippy.
- [ ] **Step 5: 커밋한다.** `feat(aa-app): 이전 모습으로 되돌리기와 지운 것 되살리기`

---

### Task 8: 이력 명령과 가짜 백엔드

**Files:**
- Modify: `app/src-tauri/src/lib.rs`, `app/src/api/{types,tauri,mock,mockEdit,errors}.ts`, `app/src/i18n/ko.ts`
- Create: `app/src/api/mockHistory.ts`
- Test: `app/src-tauri/src/lib.rs`의 시험, `app/src/api/mock.test.ts`

**Interfaces:**
- Consumes: Task 6, Task 7.
- Produces (`app/src/api/types.ts`):

```ts
export interface PointInfo { id: string; time: number; message: string; first: boolean; summary: Summary }
export interface HistoryPage { points: PointInfo[]; next: string | null }
export interface PointDetail { point: PointInfo; parent: string | null; changes: ChangeView[] }
export interface Located { bundleId: string; bundleTitle: string; entry: EntryView }
export interface ItemAt { before: Located | null; after: Located | null }
export interface AaVersion { point: PointInfo; at: Located | null }
export interface Versions { versions: AaVersion[]; truncated: boolean }
export type SavedTarget = { kind: "repo" } | { kind: "folder"; id: string } | { kind: "bundle"; id: string } | { kind: "bundle_order"; id: string } | { kind: "item"; id: string };
export type RestoreOp = { kind: "item"; point: string; id: string } | { kind: "bundle"; point: string; id: string } | { kind: "saved"; target: SavedTarget };
// AppError에 더한다: { code: "unknown_point"; key: string; point: string } | { code: "not_empty" } | { code: "already_exists" }
// Api에 더한다:
//   history(key: string, from: string | null): Promise<HistoryPage>;
//   historyPoint(key: string, point: string): Promise<PointDetail>;
//   historyItem(key: string, point: string, id: string): Promise<ItemAt>;
//   aaVersions(key: string, id: string): Promise<Versions>;
//   restore(key: string, op: RestoreOp): Promise<EditOutcome>;
```

오류 문구: `unknown_point` "그 저장 지점을 찾을 수 없습니다", `not_empty` "폴더 안에 든 것이 있어 되돌릴 수 없습니다. 안의 것을 먼저 되돌려 주세요", `already_exists` "이미 있습니다".

가짜 백엔드: 로컬 저장소마다 저장 지점의 목록(`points: { id; time; message; content }[]`, 처음은 "만듦")을 둔다. `savePoint`가 하나씩 더한다. 구독 샘플 저장소에는 저장 지점 셋을 심어 둔다(둘째가 AA 하나를 고치고 셋째가 묶음 하나를 더한 것). 이력과 되돌리기의 동작은 Task 6과 7의 "정해 둔 동작"을 그대로 따른다. `describePending`을 두 내용 사이의 차이로 일반화해 함께 쓴다. 시각은 시험이 넣을 수 있게 한다(`createMock`의 `now`).

- [ ] **Step 1: 실패하는 시험을 쓴다.** `mock.test.ts`에 Task 6과 7의 시험 가운데 다음을 같은 이름으로 옮긴다.

```ts
// history_lists_points_newest_first, history_summary_per_point, history_ignores_draft, history_pages, history_unknown_from, history_of_subscription
// point_changes_match_pending, item_modified_before_after, item_added_has_no_before, item_removed_has_no_after, item_moved_between_bundles
// versions_lists_only_content_changes, versions_shows_deletion, versions_unknown_id_is_empty
// item_to_earlier_version_keeps_place, item_restore_deleted_goes_after_nearest_survivor, item_restore_deleted_when_bundle_gone_is_unknown_bundle
// bundle_restore_brings_back_everything, bundle_restore_skips_items_alive_elsewhere, bundle_restore_existing_is_already_exists
// restore_is_one_undo_step, restore_in_subscription_is_read_only
// saved_item_moved_goes_back_with_content, saved_bundle_order, saved_folder_added_with_bundle_is_not_empty, saved_folder_removed_comes_back_alone
// saved_each_change_row_clears_it
```

`lib.rs`: `restore`가 `{"kind":"saved","target":{"kind":"bundle_order","id":"…"}}`와 `{"kind":"item","point":"…","id":"…"}`를 받는지, `history`의 결과 키가 camelCase인지 본다.

- [ ] **Step 2~4:** 실패 확인, 구현, `npm --prefix app test`, `npm --prefix app run build`, `cargo test --workspace`.
- [ ] **Step 5: 커밋한다.** `feat(app): 이력과 되돌리기의 명령과 가짜 백엔드`

---

### Task 9: 이력 패널과 저장 지점 탭

**Files:**
- Create: `app/src/state/history.ts`, `app/src/history/{HistoryPanel,PointTab}.tsx`와 `.module.css`
- Modify: `app/src/state/{ui,tabs,edits,persist}.ts`, `app/src/shell/ToolStrip.tsx`, `app/src/App.tsx`, `app/src/bench/Bench.tsx`, `app/src/actions/registry.ts`, `app/src/i18n/ko.ts`
- Test: `app/src/state/history.test.ts`, `app/src/history/{HistoryPanel,PointTab}.test.tsx`, `app/src/shell/ToolStrip.test.tsx`

**Interfaces:**
- Consumes: Task 8의 `Api`; `useCurrentRepoKey`; `summaryText`; `PendingRows`(줄 모양을 함께 쓴다); `AaPlate`(읽기 전용으로).
- Produces:
  - `NavMode`에 `"history"`. 도구 띠에 "이력" 단추(찾기 다음). 동작 `history.open` "이력"(보기 메뉴).
  - `OpenTarget`에 `{ kind: "point"; repoKey: string; id: string }`. 탭 이름은 저장 지점의 글(없으면 날짜)이다. 다시 켤 때 복원하지 않는다(고정해도 저장하지 않는다).
  - `state/history.ts`: `useHistory` — `pages: Record<repoKey, { points: PointInfo[]; next: string | null; loading: boolean; error: AppError | null }>`, `load(repoKey)`, `more(repoKey)`, `invalidate(repoKey)`. `useEdits.savePoint`가 끝나면, 그리고 새로고침으로 저장소가 바뀌면 `invalidate`를 부른다.
  - `useEdits`에 `restore(repoKey, op)`: 다른 편집처럼 차례에 넣는다.

이력 패널(탐색 패널 자리):

- 머리에 지금 저장소의 이름. 지금 저장소가 없으면 "저장소를 골라 주세요".
- 줄마다: 날짜와 시각(`Intl.DateTimeFormat`, 오늘이면 시각만), 저장 지점의 글, 요약(`summaryText`). `first`인 줄은 글 자리에 "저장소를 만듦". 줄은 단추이고 위아래 화살표로 옮겨 다닌다.
- 누르면 미리보기 탭으로, 두 번 누르거나 Enter면 고정 탭으로 연다.
- 끝에 `next`가 있으면 "더 보기". 읽는 중과 오류(다시 시도 단추)를 보인다. 저장 지점이 "만듦"뿐이면 그 아래에 "아직 저장 지점이 없습니다".
- 로컬 저장소에 저장 지점 이후 변경이 있으면 맨 위에 "저장 지점 이후 변경 N건" 줄을 노란 표시로 보이고, 누르면 저장 지점 만들기 대화상자를 연다.

저장 지점 탭(작업대):

- 머리: 글, 날짜와 시각, 요약.
- 왼쪽에 변경 목록(`PendingRows`와 같은 문구, 200줄까지 보이고 넘으면 "외 N건"), 오른쪽에 고른 줄의 전후.
- AA 줄을 고르면 `historyItem`을 불러 "전"과 "후" 두 판을 나란히 보인다(정한 것 17). 묶음이 달라졌으면 판 위에 묶음 이름을 적는다. 구획, 묶음, 폴더, 저장소 줄을 고르면 판 자리에 그 줄의 문구만 보인다.
- 처음에는 첫 AA 줄이 골라져 있다.
- 로컬 저장소에서: 지워진 AA 줄과 지워진 묶음 줄에 "되살리기" 단추가 있다. `restore({kind:"item"|"bundle", point: detail.parent, id})`를 부르고, 되면 알림 "되살렸습니다"와 함께 그 묶음을 열어 고른다. 지금 이미 있으면(`already_exists`, 또는 AA가 지금 있어 바뀐 것이 없으면) 단추 자리에 "지금 있습니다"를 보인다(단추를 누른 결과로 안다). 고쳐진 AA의 "전" 판에는 "이 모습으로 되돌리기"가 있다(`point: detail.parent`).
- 저장 지점을 찾을 수 없으면(`unknown_point`) "이 저장 지점은 더 볼 수 없습니다"를 보인다.

- [ ] **Step 1: 실패하는 시험을 쓴다.**

```ts
// history store: load가 첫 쪽을 채운다, more가 잇는다, 겹쳐 부른 load는 한 번만 읽는다, invalidate 뒤 load가 다시 읽는다, 오류가 담긴다
// ToolStrip: "이력"을 누르면 navMode가 history, 다시 "탐색"을 누르면 tree
// HistoryPanel: 저장 지점 둘을 만든 뒤 줄 셋(최근 것이 위), 글과 요약 문구, 만듦 줄의 문구
// HistoryPanel: 저장 지점을 새로 만들면 목록 맨 위에 줄이 생긴다(invalidate)
// HistoryPanel: 저장 지점 35개에서 "더 보기"가 나머지를 붙인다
// HistoryPanel: 줄을 누르면 point 탭이 미리보기로, 두 번 누르면 고정으로 열린다. 화살표와 Enter
// HistoryPanel: 저장 지점 이후 변경이 있으면 맨 위 줄이 보이고 누르면 savePoint 대화상자
// HistoryPanel: 구독한 저장소의 이력이 보인다. 지금 저장소가 없으면 안내
// PointTab: 변경 목록이 pending과 같은 문구로 보인다. 첫 AA 줄이 골라져 전후 판이 보인다
// PointTab: 더해진 AA는 후만, 지워진 AA는 전만. 묶음을 옮긴 AA는 두 묶음 이름
// PointTab: 지워진 AA의 "되살리기" → 묶음에 다시 있고, 알림, 되돌리기 한 번으로 사라진다
// PointTab: 지워진 묶음의 "되살리기" → 트리에 다시 있다. 한 번 더 누르면 "지금 있습니다"
// PointTab: 고쳐진 AA의 "이 모습으로 되돌리기" → 본문이 전의 것
// PointTab: 구독한 저장소에서는 되살리기와 되돌리기 단추가 없다
// PointTab: 변경 250건이면 200줄과 "외 50건"
// PointTab: 없는 저장 지점이면 안내 문구
// tabs: point 탭은 persist에 저장되지 않는다
```

- [ ] **Step 2~4:** 실패 확인, 구현, `npm --prefix app test`와 `npm --prefix app run build`.
- [ ] **Step 5: 커밋한다.** `feat(app): 이력 패널과 저장 지점 탭`

---

### Task 10: AA의 이전 모습, 변경 한 줄 되돌리기, 문서

**Files:**
- Create: `app/src/history/VersionsTab.tsx`와 `.module.css`
- Modify: `app/src/side/{PendingPanel,Properties}.tsx`, `app/src/state/tabs.ts`, `app/src/bench/Bench.tsx`, `app/src/actions/registry.ts`, `app/src/i18n/ko.ts`, `docs/poc-findings.md`
- Test: `app/src/history/VersionsTab.test.tsx`, `app/src/side/PendingPanel.test.tsx`, `app/src/actions/registry.test.ts`, `app/src/App.test.tsx`

**Interfaces:**
- Consumes: Task 8의 `Api`, Task 9의 `useEdits.restore`와 탭 틀.
- Produces:
  - `OpenTarget`에 `{ kind: "versions"; repoKey: string; id: string }`(id는 AA의 ID). 탭 이름은 "이전 모습: <AA 이름>"(`aaLabel`). 다시 켤 때 복원하지 않는다.
  - 동작 `aa.versions` "이전 모습 보기…"(편집 메뉴, AA 줄의 우클릭 메뉴에서 "수정" 뒤). AA를 골랐을 때 켜진다. 속성 패널의 AA 속성 아래에 같은 일을 하는 단추를 둔다.
  - `changeTarget(c: ChangeView): SavedTarget`(`side/PendingPanel.tsx`에서 내보낸다): `repo_modified` → repo, `folder_*` → folder, `bundle_added|removed|modified` → bundle, `bundle_reordered` → bundle_order, `item_*` → item.

이전 모습 탭: `aaVersions`의 결과를 최근 것부터 판으로 쌓는다. 판 위에 날짜와 시각, 저장 지점의 글, 그때의 묶음 이름. 지워진 저장 지점은 판 대신 "이때 지워졌습니다" 한 줄이다. 로컬 저장소에서는 판마다 "이 모습으로 되돌리기"(`restore({kind:"item", point: v.point.id, id})`)가 있고, 되면 알림 "되돌렸습니다"(AA가 지금 없었으면 "되살렸습니다")와 함께 그 묶음 탭으로 가서 AA를 고른다. 지금 모습과 같은 판(맨 위이고 저장 지점 이후 고친 것이 없을 때)에는 단추 대신 "지금 모습"을 적는다. 목록이 비면 "저장 지점에 담긴 적이 없습니다". `truncated`면 끝에 "더 오래된 것은 보여 주지 않습니다". 저장 지점을 만들거나 그 AA가 바뀌면 다시 읽는다.

변경 한 줄 되돌리기: "저장 지점 이후 변경" 패널의 줄마다 오른쪽에 "되돌리기" 단추(줄에 마우스를 올리거나 초점이 가면 보인다, 이름은 "저장된 모습으로 되돌리기"). `restore({kind:"saved", target: changeTarget(c)})`. 되면 알림 "되돌렸습니다". `not_empty`, `bad_destination`, `unknown_bundle`은 오류 문구를 알림으로 보인다. 저장 지점 만들기 대화상자의 목록에는 단추가 없다.

문서: `docs/poc-findings.md`에 "M1-5에서 잰 것"을 더해 Task 2와 Task 6의 규모 시험 수치를 적는다.

- [ ] **Step 1: 실패하는 시험을 쓴다.**

```ts
// registry: aa.versions는 AA를 골랐을 때만 켜지고 versions 탭을 연다. AA 줄의 우클릭 메뉴에 있다
// VersionsTab: 본문을 두 번 고쳐 저장 지점 둘 → 판 셋, 최근 것이 위, 날짜와 글
// VersionsTab: 맨 위 판은 "지금 모습". 저장 지점 없이 한 번 더 고치면 맨 위 판에도 단추가 생긴다
// VersionsTab: 둘째 판의 "이 모습으로 되돌리기" → 묶음 탭으로 가고 본문이 그때 것, 알림, 되돌리기 한 번으로 돌아온다
// VersionsTab: 지워진 AA(트리에서 지우고 저장 지점) → 맨 위에 "이때 지워졌습니다", 아래 판의 단추가 되살린다
// VersionsTab: 구독한 저장소에서는 단추가 없다. 담긴 적 없는 AA는 안내 문구
// changeTarget: 종류마다의 대응
// PendingPanel: 줄마다 되돌리기 단추. 고친 AA 줄을 되돌리면 줄이 사라지고 본문이 저장된 것
// PendingPanel: 더한 묶음이 든 새 폴더의 줄을 되돌리면 not_empty 문구가 알림으로 뜨고 줄은 남는다
// PendingPanel: 구독한 저장소와 SavePointDialog에는 단추가 없다
// App (끝에서 끝까지): 가짜 백엔드로
//   MLT 폴더 가져오기(불확실한 파일을 cp949로) → 묶음들이 트리에 보인다 → 저장 지점 만들기
//   → AA 하나의 본문을 고치고 저장 지점 → 그 AA를 지우고 저장 지점
//   → 이력 패널에 줄 넷 → 셋째 저장 지점 탭에서 지운 AA 되살리기 → 이전 모습 탭에서 첫 모습으로 되돌리기
//   → "저장 지점 이후 변경"의 줄을 모두 되돌리면 노란 표시가 사라진다
//   → 묶음 하나를 MLT로 내보내면 mock.exported에 글이 있다
```

- [ ] **Step 2~4:** 실패 확인, 구현, `npm --prefix app test`, `npm --prefix app run build`, `cargo test --workspace`, `cargo clippy --workspace -- -D warnings`.
- [ ] **Step 5: 커밋한다.** `feat(app): AA의 이전 모습과 변경 한 줄 되돌리기`

---

## 끝난 뒤

1. **화면 확인(브라우저).** `npm --prefix app run dev`로 띄워 가짜 백엔드에서 위 App 시험의 순서를 손으로 해 본다. 가져오기 대화상자의 미리보기 판, 저장 지점 탭의 전후 판, 이전 모습 탭이 200% 배율에서도 어긋나지 않는지 본다.
2. **실제 앱 확인.** `npm --prefix app run tauri dev`로 켜서 다음을 본다. 자동 시험이 닿지 못하는 부분이다.
   - 실제 MLT 파일 몇 개(Shift_JIS로 된 것, 한글이 든 것)를 가져온다. 고르기 창이 뜨고, 글자가 깨지지 않고, 불확실한 파일만 묻는다.
   - MLT가 수백 개 든 폴더를 가져온다. 진행이 보이고 창이 멈추지 않는다. 되돌리기 한 번으로 사라진다.
   - 묶음 하나와 폴더 하나를 Shift_JIS로 내보내, 평소 쓰던 AA 편집기에서 연다. 같은 이름의 파일이 있는 자리에 폴더를 내보내도 덮어쓰지 않는다.
   - 저장 지점을 몇 개 만들고 이력 패널에서 날짜와 요약을 본다. 구독한 저장소의 이력도 본다.
   - 지운 AA와 지운 묶음을 저장 지점 탭에서 되살린다. AA를 이전 모습으로 되돌린다.
   - macOS의 파일 메뉴에 세 MLT 항목이 있고 고르기 창이 앱 창에 붙어 뜬다.
3. **넘길 것.** 이 계획을 실행하며 계획과 다르게 정한 것을 이 문서 끝에 "실행하며 바뀐 것"으로 적는다.

---

## 실행하며 바뀐 것

커밋 `8f4492f..1ede935`(18개). 끝의 수치: Rust 시험 552, 프런트 시험 960, 빌드·clippy·fmt 통과.

1. 나누기의 "공백"은 ASCII 공백과 탭뿐이다. 전각 공백(U+3000)만 있는 줄과 조각은 AA의 내용으로 남는다. `[SPLIT]` 앞뒤에 전각 공백이 붙은 줄은 나누는 줄이 아니라 글이다.
2. 저장소 내보내기는 아무것도 빼지 않는다. 부모 폴더가 없는 묶음과 폴더는 내보낸 폴더의 맨 위에 쓴다. 서로 물린 폴더는 ID가 가장 작은 것에서 끊어 맨 위에 둔다.
3. 내보내는 나무 안의 파일과 폴더는 "새로 만들기"로만 쓴다. 이미 있으면 다음 번호로 간다. 한글의 NFC와 NFD처럼 파일 시스템이 같은 이름으로 보는 제목도 서로 덮어쓰지 않는다.
4. 묶음 하나를 내보낼 때는 같은 폴더의 임시 파일에 쓴 뒤 이름을 바꾼다. 실패하면 임시 파일을 지운다.
5. 파일 이름은 100자이면서 UTF-8 200바이트까지다. 예약 이름은 첫 점 앞을 본다(`NUL.txt` → `_NUL.txt`).
6. `PointInfo`에 `unreadable`, `Versions`에 `unreadable`(건너뛴 수)과 `current`(AA의 지금 자리와 모습, 없으면 null)가 있다. 읽을 수 없는 저장 지점은 이력에서 그 줄만 "내용을 읽을 수 없는 저장 지점"으로 나오고, 이전 모습을 찾을 때는 건너뛴다. 저장 지점 탭은 그 오류 문구와 "다시 시도"를 보인다.
7. `RestoreOp::Item`에 `onlyMissing`이 있다. 저장 지점 탭의 "되살리기"가 쓴다. 그 AA가 지금 있으면 `already_exists`로 거절하고 단추 자리에 "지금 있습니다"를 보인다. 이전 모습 탭의 "이 모습으로 되돌리기"는 쓰지 않는다.
8. 되돌리기의 거절 문구가 따로 있다. 묶음이 없으면 "그 AA가 있던 묶음이 지금 없습니다. 묶음을 먼저 되살려 주세요", 위 폴더가 없으면 "위 폴더가 지금 없어 되돌릴 수 없습니다. 위 폴더를 먼저 되돌려 주세요".
9. 저장소를 만든 저장 지점의 글은 진짜도 가짜도 "init"이다. 화면은 그 글을 쓰지 않고 "저장소를 만듦"을 보인다.
10. 저장 지점 탭의 넘친 줄 문구는 "그 밖에 N건"이다(변경 패널과 같은 문구).
11. 가져오기 창은 불확실한 파일을 50줄까지만 보인다("…외 N개"). "모두 이 인코딩으로"는 6개씩 다시 읽고 "글자를 다시 읽는 중… N / 전체"를 보인다. 건너뛴 파일도 이유마다 50개까지다. 하위 폴더의 파일은 이름 옆에 폴더 길을 적는다.
12. 훑을 때 건너뛴 파일은 가져온 뒤의 알림에 세지 않는다. 가져올 때 건너뛴 것만 세고, 그때만 창이 남는다.
13. 가져온 뒤 첫 묶음은 고르기만 하지 않고 미리보기 탭으로도 연다(브라우저 확인에서 속성 패널이 "불러오는 중"에 머무는 것을 보고 고쳤다).
14. `mltExportEncoding`은 ui 저장소와 `persist.ts`에 있다. 내보낼 묶음이 0개면 단추가 꺼지고 "내보낼 묶음이 없습니다"가 보인다.
15. `shell/useModal.ts`의 Tab 가두기가 `select`와 `summary`도 돈다.
16. 변경 한 줄을 되돌리는 동안 다른 줄의 단추는 `aria-disabled`다. 이전 모습 탭에서 아래 판이 지금 모습과 같으면 단추를 눌렀을 때 "지금 모습과 같습니다"가 뜬다(`versions.same`).
17. 이력 패널이 켜진 탭이 저장 지점이면 옵션 띠에 "저장 지점"이, 이전 모습이면 "이전 모습"이 보인다. "이 모습으로 되돌리기"가 되면 "되돌렸습니다" 알림이 뜬다.
18. 계획의 파일 목록 밖에서 고친 것: `nav/Tree.tsx`(`OpenTarget`을 나눔), `aa/AaPlate`(`readOnly`), `side/PendingPanel`(`always`, `options`, `textId`), `bench/{ListTab,tabTitle}`, `shell/OptionsBar`, `history/{pointText,showRevived}.ts`, `api/guard.ts`, `copy.rs`의 `Ids`(`pub(crate)`).

### 알고 남겨 둔 것

1. 새로 만든 묶음의 줄을 "저장된 모습으로 되돌리기"하면 그 안으로 옮겨 온 AA도 함께 사라진다. 그 AA는 "지워짐" 줄로 남아 되살릴 수 있고 실행 취소도 된다. 누르기 전에 묻지는 않는다.
2. 읽을 수 없는 저장 지점이 어떤 AA에 한 변경은 이전 모습 목록에서 빠진다(수로만 알린다).
3. 저장 지점을 찾을 때마다 이력의 끝에서 첫 부모를 걷는다(커밋 머리만 읽는다). 얕은 복제는 다루지 않았다.
4. 없는 ID로 되돌리기나 이전 모습을 부르면 모든 묶음을 한 번 읽는다. 화면의 줄에서는 나오지 않는 길이다.
5. 가짜 백엔드의 Shift_JIS 판별은 허용 목록의 근사다(JIS 밖의 한자, 그리스·키릴 글자 몇을 적을 수 있다고 본다). `markUnreadable`은 그 저장 지점만 표시한다(진짜는 그 다음 저장 지점도). 로컬 샘플의 첫 저장 지점에는 내용이 있어 첫 줄에 요약이 보인다.
6. 가짜 백엔드의 파일 이름·나누기 규칙은 Rust의 것을 손으로 옮긴 것이다. 둘을 잇는 공용 시험 자료는 없다.
7. 폴더·저장소 내보내기는 묶음을 모두 메모리에 든다. 중간에 실패하면 그때까지 쓴 파일은 남고, 몇 개를 썼는지는 알리지 않는다.
8. 가져오기의 진행 콜백은 편집 잠금 안에서 불린다. 1,000개 파일을 가져오는 약 1초 동안 그 저장소의 다른 편집은 기다린다.
9. 시험이 없는 것: 가져오기 중의 진행(Rust), 인코딩이 섞인 폴더 하나를 통째로 가져오기(Rust), 정한 것 20의 가운데 자리와 구획 이웃, 깨진 첫 저장 지점.
10. 화면의 작은 것: 저장 지점 탭이 켜져 있으면 속성 패널이 저장소를 보인다. 저장 지점 탭의 판 읽기가 실패하면 "다시 시도"가 없다. 되살리기 단추마다 Tab 정지가 있다. 내보내기에서 고르기를 취소하면 포커스가 돌아오지 않는다. 고르기 창의 필터 이름 "MLT"는 `ko.ts` 밖에 있다.
11. 실제 웹뷰에서 확인하지 못한 것: 고르기 창(열기, 저장, 덮어쓰기 물음), 진행 채널이 실제로 오는지, Windows의 경로와 예약 이름, 줄에 마우스를 올리면 나오는 "되돌리기" 단추의 초점 동작. "끝난 뒤" 2의 손 확인에 넣는다.

### 잰 것

릴리스 빌드, macOS. `docs/poc-findings.md`의 "M1-5에서 잰 것"에 있다.

- MLT 가져오기(파일 1,000개 × AA 100개, 폴더 21개): 훑기 35 ms, 가져오기 999 ms, 되돌리기 105 ms.
- 이력(묶음 1,000개, 저장 지점 300개): 첫 쪽 35 ms, AA의 이전 모습 208 ms, 변경 101,100건인 저장 지점 179 ms.
