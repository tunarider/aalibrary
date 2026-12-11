# AA 서고 M1-2 구독해서 보기 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 켜서 쓸 수 있는 첫 앱을 만든다. 저장소 주소를 등록해 구독하고, 폴더 트리를 탐색하고, AA를 실제 글꼴로 보고, 본문을 복사하고, 등록한 저장소 전체에서 검색한다. 고치는 기능과 로그인은 없다.

**Architecture:** 화면 없는 새 크레이트 `aa-app`이 "서고"(등록한 저장소 목록, 받아 둔 bare 저장소, 색인)를 한 객체 `Library`로 묶고, 화면에 넘길 값(serde 타입)과 오류 코드를 정의한다. Tauri 쪽(`app/src-tauri`)은 `Library`를 부르는 얇은 명령만 둔다. 화면(React)은 명령을 `api` 한 곳으로만 부르고, 같은 인터페이스의 가짜 구현(`mock`)이 있어 브라우저와 시험에서 Tauri 없이 돈다. 화면의 규칙(트리 펼치기, 탭, 동작 정의)은 순수 모듈로 빼서 시험한다.

**Tech Stack:** Rust 1.94와 기존 크레이트(`aa-format`, `aa-git`, `aa-index`), 새로 `serde`/`serde_json`(aa-app), Tauri 2와 `tauri-plugin-clipboard-manager`. 화면은 React 19, TypeScript, Vite, CSS Modules, 새로 `zustand`, `@tanstack/react-virtual`, 시험용 `vitest`, `@testing-library/react`, `jsdom`.

**Spec:** `docs/superpowers/specs/2026-12-09-aa-library-design.md` (6.1절, 6.3절, 7.2절, 7.6.2절의 등록 규칙, 8절). 화면 시안: `design/index.html`, `design/design.css`. PoC 결과와 수치: `docs/poc-findings.md`.

## 이 계획의 범위

M1의 "구독과 내 저장소 화면"은 한 계획으로 쓰기에 너무 커서 둘로 나눴다. M1의 계획은 이제 다섯이다.

1. 형식 보강, 병합 엔진, 색인 (끝남)
2. **구독해서 보기 (이 계획)**
3. 내 저장소: 로컬 저장소, 편집, 저장 지점과 게시, 로그인, 이력과 되돌리기, 담기, 복사·잘라내기·붙여넣기와 끌어 놓기, MLT
4. 관리하는 저장소와 제안, 검토
5. 배포와 자동 업데이트

읽기만 하는 앱을 먼저 끝까지 만드는 이유: 화면의 뼈대(창 구성, 가상 스크롤 트리, 탭, 글꼴, 동작 정의, 문구와 테마의 구조)를 위험이 적은 범위에서 확정하고, 실제 저장소로 직접 써 볼 수 있다. 계획 3은 이 뼈대에 편집을 얹는다.

이 계획에서 만들지 않는 것: 로그인, 내 저장소와 모든 편집, 게시, 이력 화면, 담기, 끌어 놓기, 앱 안 복사·붙여넣기, MLT, 제안, 설정 화면, 얕게 받기 선택(전부 받는다), 자동 업데이트.

## 이 계획에서 정한 것

설계가 "제안"으로 남겼거나 말하지 않은 것, 설계가 만드는 사람에게 맡긴 것을 아래처럼 정했다. 검토할 때 이 목록을 먼저 본다.

1. **등록한 저장소 목록은 `library.json`에 둔다.** 색인(`index.sqlite`)은 언제든 지울 수 있는 캐시이므로 목록을 거기에 두지 않는다. 색인이 없거나 낡았으면 앱을 켤 때 받아 둔 저장소에서 다시 만든다.
2. **저장소의 키는 소문자로 바꾼 `owner/name`이다.** GitHub은 대소문자를 구분하지 않는데 폴더 이름과 색인 키는 구분하기 때문이다. 화면에는 사용자가 넣은 표기를 보여 준다.
3. **구독은 전체 이력을 받는다.** 설계의 전역 기본값("이력 포함") 그대로이고, 얕게 받기를 고르는 화면은 설정 화면과 함께 나중에 만든다.
4. **새로고침은 원본을 그대로 따라간다.** 원본의 이력이 다시 쓰였어도(강제로 덮어썼어도) 받아 둔 것을 원본과 같게 맞춘다. 구독에는 내 변경이 없으므로 합칠 것이 없다.
5. **등록할 때 AA 저장소가 아니면 거절한다.** 기록이 하나도 없는 저장소는 "아직 내용이 없습니다"로 받아들인다(설계 7.6.2절). 로그인이 없으므로 "AA 저장소로 쓰기 시작"은 계획 4에서 만든다.
6. **주소가 틀렸는지 비공개인지는 구분하지 않는다.** GitHub이 로그인 없는 요청에 둘을 같은 응답으로 주기 때문이다. "저장소를 찾을 수 없거나 공개되어 있지 않습니다"로 안내한다.
7. **새로고침 실패는 화면을 막지 않는다.** 실패한 저장소는 탐색 패널에 표시만 하고 받아 둔 내용을 계속 보여 준다. 원본이 손상돼 색인하지 못하면 마지막으로 읽을 수 있었던 상태를 유지한다.
8. **화면에 넘기는 값은 `aa-app`의 전용 타입이다.** 핵심 크레이트의 타입에 serde를 붙이지 않는다(계획 1에서 넘어온 결정).
9. **Rust와 화면 사이의 오류는 `{ "code": "...", 값들 }`이다.** 문구는 화면의 문구 파일에서 만든다.
10. **화면의 상태 관리는 `zustand`, 가상 스크롤은 `@tanstack/react-virtual`을 쓴다.** 다국어는 라이브러리 없이 문구 파일 하나와 `t(키, 값)` 함수로 한다.
11. **AA 글꼴 파일을 앱에 넣는다.** 지금까지의 시안은 글꼴을 인터넷에서 받아 왔는데, 데스크톱 앱은 오프라인에서도 같은 모양이어야 한다. HeadKasen과 Nanum Gothic Coding의 재배포 조건을 Task 7에서 확인하고, 허용이 확인된 것만 넣는다. UI 글꼴(Pretendard)은 넣지 않고 운영체제의 글꼴로 대신한다.
12. **참치어장 글꼴 묶음의 값은 글자 15px, 줄 높이 16px이다.** OpenChamchiJS의 `lib/theme/aa.ts`(1.5rem / 1.6rem, 1rem = 10px)에서 왔다. 배율 150%와 200%는 줄 높이 24px, 32px이고 글자는 22.5px, 30px이다. 줄 높이만 정수이면 줄이 어긋나지 않는다.
13. **AA의 "칸 수"는 반각을 1, 전각을 2로 센 가장 긴 줄의 값이다.** 전각의 범위는 Task 7에 적었다.
14. **메뉴와 우클릭 메뉴에는 이 계획에 있는 동작만 넣는다.** 설계의 전체 목록(복사, 잘라내기, 붙여넣기, 수정, 삭제 등)은 그 동작을 만드는 계획 3에서 채운다. 항목이 하나도 없는 메뉴(제안, 창)는 아직 보이지 않는다.
15. **패널 너비, 배율, 글꼴 묶음, 고정한 탭은 `settings.json`에 저장하고 다시 켤 때 복원한다.** 트리의 펼침 상태는 복원하지 않는다.
16. **앱 이름과 식별자에서 "PoC"를 뗀다.** 이름은 `AA 서고`, 식별자는 `net.tunaground.aalibrary`다. 정식 이름이 정해지면 다시 바꾼다.

계획 3으로 넘기는 것: 로컬 저장소의 키(GitHub 계정 `local`과 겹치지 않게 `@local/<id>`처럼 정할 것), 색인이 건너뛴 중복 항목의 안내, 구독한 저장소의 이력 화면, 프록시 설정.

## Global Constraints

- 커밋 작성자: `tunarider <tunarider@tunaground.net>`. 개인 이메일은 커밋, 코드, 문서, 시험 데이터 어디에도 넣지 않는다.
- 응답과 문서는 한국어로 쓴다. 코드의 식별자는 영어, 주석은 한국어로 쓴다.
- 화면에 Git 용어가 드러나지 않는다. 문구 파일에 commit, branch, fork, PR, merge, push, pull, clone, 커밋, 브랜치, 포크, 머지, 푸시, 클론을 쓰지 않는다. 쓰는 말은 저장소, 구독, 새로고침, 받아 오기다.
- 화면에 보이는 문구는 코드에 직접 적지 않는다. `app/src/i18n/ko.ts`에서 키로 가져온다. 저장소 안의 데이터(제목, 태그, 폴더 이름)는 그대로 보여 준다.
- 색 값은 `app/src/theme/tokens.css`에만 적는다. 다른 CSS와 TSX에는 변수 이름만 쓴다. AA 판은 테마와 상관없이 흰 바탕에 검은 글자다.
- AA 글꼴은 AA 판 안에서만 쓴다. 나머지는 UI 글꼴 12px이다.
- 색의 뜻: 파랑은 선택, 노랑은 아직 게시하지 않은 것, 초록은 추가와 받은 제안, 빨강은 삭제와 거절과 오류. 이 계획은 파랑과 빨강만 쓴다.
- Rust에서 만드는 오류와 결과는 문구가 아니라 코드와 값을 담는다.
- 자동 테스트는 네트워크를 쓰지 않는다. 원격이 필요한 시험은 임시 폴더의 bare 저장소를 `file://` 경로로 쓴다.
- 구독과 새로고침은 로그인 없이 Git 전송만 쓴다. GitHub REST API를 부르지 않는다.
- Tauri 창의 권한(capability)은 쓰는 것만 연다. 콘텐츠 보안 정책에 외부 주소를 더하지 않는다.
- 크레이트와 npm 패키지는 그 시점의 최신 안정판을 받고 잠금 파일(`Cargo.lock`, `package-lock.json`)을 커밋한다. 새 크레이트는 edition 2024.
- Rust를 바꾼 작업은 `cargo test --workspace`, `cargo clippy --workspace --all-targets`(경고 0), `cargo fmt --check`가 통과해야 한다. 화면을 바꾼 작업은 `app/`에서 `npm run build`(타입 검사 포함)와 `npm test`가 통과해야 한다.
- 커밋은 바꾼 경로만 지정해 올린다. `git add -A`를 쓰지 않는다. push하지 않는다.

## Review Focus

1. **없는 주소나 비공개 저장소를 등록한다.** 오류 코드로 끝나고, 디스크에 반쯤 받은 폴더와 목록의 항목이 남지 않는다. (Task 3)
2. **인터넷이 끊긴 채로 앱을 켠다.** 받아 둔 저장소의 트리, 묶음, 검색이 그대로 동작하고, 새로고침은 저장소마다 실패로 표시될 뿐 화면을 막지 않는다. (Task 3, Task 12)
3. **원본에 깨진 줄이 올라왔다.** 새로고침이 파일과 줄 번호를 담은 오류로 끝나고, 화면은 직전 상태를 계속 보여 준다. (Task 3)
4. **AA 1,000개짜리 묶음을 연다.** 판을 전부 그리지 않고 보이는 것만 그린다. 탐색 패널에서 그 묶음을 펼쳐도 같다. (Task 9, Task 10)
5. **보고 있던 묶음이 새로고침으로 지워졌다.** 탭이 닫히지 않고 "이 묶음은 원본에서 지워졌습니다"가 보인다. (Task 10)

## File Structure

```
crates/aa-git/src/remote.rs          받기 오류의 분류, sync_from_remote (수정)
crates/aa-app/                       새 크레이트: 화면 없는 앱 계층
  src/lib.rs                         공개 범위
  src/error.rs                       AppError와 다른 오류에서의 변환
  src/address.rs                     저장소 주소 읽기
  src/registry.rs                    library.json
  src/library.rs                     Library: 열기, 구독, 해제, 새로고침
  src/view.rs                        화면에 넘길 타입과 조회
  src/settings.rs                    settings.json
  tests/library.rs                   file:// 원격으로 하는 흐름 시험
app/src-tauri/src/lib.rs             명령과 시작 (다시 씀)
app/src-tauri/tauri.conf.json, capabilities/default.json, Cargo.toml (수정)
app/src/
  main.tsx, App.tsx
  theme/tokens.css, theme/base.css
  i18n/ko.ts, i18n/index.ts
  api/types.ts, api/index.ts, api/tauri.ts, api/mock.ts, api/errors.ts
  fonts/                             글꼴 파일과 라이선스
  aa/fontSets.ts, aa/metrics.ts, aa/AaPlate.tsx
  state/library.ts, state/tabs.ts, state/ui.ts, state/persist.ts
  shell/Window.tsx, MenuBar.tsx, OptionsBar.tsx, ToolStrip.tsx, StatusBar.tsx, Splitter.tsx
  nav/treeModel.ts, nav/Tree.tsx, nav/AddRepoDialog.tsx, nav/SearchPanel.tsx
  bench/Tabs.tsx, bench/BundleTab.tsx, bench/ListTab.tsx
  side/Properties.tsx
  actions/registry.ts, actions/shortcuts.ts, actions/ContextMenu.tsx, actions/nativeMenu.ts
```

컴포넌트마다 같은 이름의 `.module.css`를 둔다. 시험은 대상 옆에 `*.test.ts(x)`로 둔다.

---

### Task 1: 받기 오류의 분류와 원본 따라가기 (aa-git)

**Files:**
- Modify: `crates/aa-git/src/remote.rs`, `crates/aa-git/src/snapshot.rs`(`GitError`에 변형 추가)

**Interfaces:**
- Produces:
  - `GitError::Network` (원격에 닿지 못함), `GitError::Forbidden` (서버가 403으로 거절)
  - `Store::sync_from_remote(&self, url: &str, depth: Option<u32>, token: Option<&str>) -> Result<Option<Oid>, GitError>`: 원격의 모든 브랜치를 `+refs/heads/*:refs/heads/*`로 받아 로컬을 원격과 같게 하고, HEAD를 원격의 기본 브랜치로 맞춘 뒤 그 끝 커밋을 돌려준다. 원격에 ref가 없으면 `None`이고 로컬을 건드리지 않는다.

- [ ] **Step 1: 실패하는 시험을 쓴다** (`remote.rs`의 시험 모듈)

```rust
// 분류: git2 오류를 직접 만들어 넣는다.
classify(git2::Error::new(ErrorCode::GenericError, ErrorClass::Net, "failed to resolve address"))   // → GitError::Network
classify(git2::Error::new(ErrorCode::GenericError, ErrorClass::Ssl, "handshake"))                   // → GitError::Network
classify(git2::Error::new(ErrorCode::GenericError, ErrorClass::Http, "unexpected http status code: 403")) // → GitError::Forbidden
classify(git2::Error::new(ErrorCode::GenericError, ErrorClass::Http, "unexpected http status code: 500")) // → GitError::Git(_)
classify(git2::Error::new(ErrorCode::NotFound, ErrorClass::Reference, "x"))                          // → GitError::Git(_)
```

`sync_from_remote` 시험 (원격은 임시 폴더의 bare 저장소, URL은 그 경로):

- `sync_follows_new_commits`: 원격에 커밋 A, 로컬 sync → `Some(A)`; 원격에 B를 더하고 sync → `Some(B)`, `tip("HEAD") == Some(B)`.
- `sync_follows_rewritten_history`: 원격의 `refs/heads/main`을 A와 조상이 다른 커밋 C로 바꾼다(`commit_raw_files`는 있는 ref를 덮어쓴다) → sync가 `Some(C)`.
- `sync_uses_remote_default_branch`: 원격의 HEAD가 `refs/heads/trunk` → 로컬 `head_ref() == Some("refs/heads/trunk")`.
- `sync_of_empty_remote_is_none`: 빈 원격 → `None`, 로컬에 ref 없음.

- [ ] **Step 2: 시험이 실패하는지 확인한다.** Run: `cargo test -p aa-git sync_ classify` Expected: 컴파일 오류(`classify`, `sync_from_remote` 없음).

- [ ] **Step 3: 구현한다.** `classify(e: git2::Error) -> GitError`는 `ErrorClass::Net`과 `Ssl`을 `Network`로, `Http`이면서 메시지에 `403`이 있으면 `Forbidden`으로, 나머지는 `Git(e)`로 보낸다. 기존 `map_err`는 인증 포기를 먼저 보고(`Auth`) 그다음 `classify`를 부른다. `push`의 오류 경로도 `map_err`를 지나므로 권한 없는 올리기가 `Forbidden`이 된다(PoC 결과 "M1에서 다뤄야 할 것" 1번). `sync_from_remote`는 `clone_bare`가 쓰는 `probe`로 비었는지와 기본 브랜치를 얻는다.

- [ ] **Step 4: 통과를 확인한다.** Run: `cargo test --workspace`, clippy, fmt.

- [ ] **Step 5: 커밋한다.** `feat(aa-git): 받기 오류를 나누고 원본을 그대로 따라가는 받기를 더한다`

---

### Task 2: 주소 읽기, 오류 타입, 저장소 목록 (aa-app)

**Files:**
- Create: `crates/aa-app/Cargo.toml`, `src/lib.rs`, `src/error.rs`, `src/address.rs`, `src/registry.rs`

**Interfaces:**
- Consumes: `aa_git::GitError`, `aa_index::IndexError`, `aa_format::FormatError`
- Produces:

```rust
// error.rs — 화면으로 그대로 나가는 오류. JSON은 {"code":"bad_address"} 같은 모양.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "code", rename_all = "snake_case")]
pub enum AppError {
    BadAddress,
    AlreadyAdded { key: String },
    UnknownRepo { key: String },
    UnknownBundle { key: String, bundle: String },
    NotFoundOrPrivate,
    Network,
    NotAaRepo,
    Damaged { file: String, line: Option<usize>, reason: DamageReason },
    Busy { key: String },
    Internal { detail: String },
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DamageReason { Json, Missing, Empty, BadId, NotUtf8, IdMismatch }
impl From<GitError> for AppError;   impl From<IndexError> for AppError;

// address.rs
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RepoAddr { pub owner: String, pub name: String }   // 넣은 표기 그대로
impl RepoAddr {
    pub fn key(&self) -> String;   // 소문자 "owner/name"
    pub fn url(&self) -> String;   // "https://github.com/{owner}/{name}.git"
}
pub fn parse_address(input: &str) -> Result<RepoAddr, AppError>;

// registry.rs
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RepoKind { Subscription }
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RepoEntry {
    pub key: String, pub owner: String, pub name: String, pub kind: RepoKind,
    pub added_at: i64,                 // 유닉스 초
    pub refreshed_at: Option<i64>,     // 마지막으로 성공한 새로고침
    pub format: Option<u32>,           // 마지막으로 읽은 매니페스트의 형식 버전. 빈 저장소는 None
    pub last_error: Option<AppError>,  // 마지막 새로고침이 실패했으면 그 오류
}
pub struct Registry { /* 경로와 항목 */ }
impl Registry {
    pub fn load(path: &Path) -> Result<Registry, AppError>;  // 파일이 없으면 빈 목록
    pub fn entries(&self) -> &[RepoEntry];                   // 등록한 순서
    pub fn get(&self, key: &str) -> Option<&RepoEntry>;
    pub fn insert(&mut self, entry: RepoEntry) -> Result<(), AppError>;       // 같은 키면 AlreadyAdded
    pub fn update(&mut self, key: &str, f: impl FnOnce(&mut RepoEntry)) -> Result<(), AppError>;
    pub fn remove(&mut self, key: &str) -> Result<RepoEntry, AppError>;      // 없으면 UnknownRepo
}
```

`insert`, `update`, `remove`는 바꾼 즉시 파일에 쓴다. 파일은 `{"version":1,"repos":[...]}`이고, 같은 폴더의 임시 파일에 쓴 뒤 이름을 바꿔 덮는다.

- [ ] **Step 1: 실패하는 시험을 쓴다**

주소 (`address.rs`):

| 입력 | 결과 |
|---|---|
| `tunarider/aalib-poc-1` | owner `tunarider`, name `aalib-poc-1` |
| `  https://github.com/tunarider/aalib-poc-1  ` | 같음 |
| `https://github.com/tunarider/aalib-poc-1.git` | 같음 |
| `https://github.com/tunarider/aalib-poc-1/` | 같음 |
| `https://github.com/tunarider/aalib-poc-1/tree/main/bundles` | 같음 |
| `http://www.github.com/tunarider/aalib-poc-1` | 같음 |
| `github.com/tunarider/aalib-poc-1` | 같음 |
| `git@github.com:tunarider/aalib-poc-1.git` | 같음 |
| `Tunarider/AAlib.Poc` | owner `Tunarider`, name `AAlib.Poc`, `key()`는 `tunarider/aalib.poc`, `url()`은 `https://github.com/Tunarider/AAlib.Poc.git` |
| 빈 문자열, `tunarider`, `a/b c`, `a//b`, `-a/b`, `a/..`, `https://gitlab.com/a/b`, `https://github.com/a` | `Err(BadAddress)` |

owner는 `[A-Za-z0-9-]` 1~39자이고 `-`로 시작하지 않는다. name은 `[A-Za-z0-9._-]` 1~100자이고 `.`과 `..`이 아니다.

오류 (`error.rs`):

```rust
serde_json::to_value(AppError::Damaged { file: "bundles/x.jsonl".into(), line: Some(3), reason: DamageReason::Json })
    == json!({"code":"damaged","file":"bundles/x.jsonl","line":3,"reason":"json"})
serde_json::to_value(AppError::BadAddress) == json!({"code":"bad_address"})
AppError::from(GitError::Auth)       == AppError::NotFoundOrPrivate   // 구독은 로그인 없이 받는다
AppError::from(GitError::Network)    == AppError::Network
AppError::from(GitError::NotAaRepo)  == AppError::NotAaRepo
AppError::from(GitError::Format(FormatError::BadId { file: "folders.jsonl".into(), line: 2, id: "X".into() }))
    == AppError::Damaged { file: "folders.jsonl".into(), line: Some(2), reason: DamageReason::BadId }
AppError::from(GitError::BundleIdMismatch { file: "bundles/a.jsonl".into(), id: "b".into() })
    == AppError::Damaged { file: "bundles/a.jsonl".into(), line: None, reason: DamageReason::IdMismatch }
AppError::from(IndexError::Git(GitError::Network)) == AppError::Network
// 그 밖(GitError::Git, IndexError::Sqlite, FormatError::TooNew 등)은 Internal { detail: Display 문자열 }
```

목록 (`registry.rs`): `insert` 뒤 `load`로 다시 읽으면 같은 항목이 같은 순서로 나온다. 같은 키의 `insert`는 `AlreadyAdded`. `update`가 파일에 반영된다. `remove` 뒤 다시 읽으면 없다. 없는 파일의 `load`는 빈 목록. `last_error`에 `Damaged`를 넣어도 왕복한다. 깨진 JSON 파일의 `load`는 `Internal`이고 파일을 건드리지 않는다.

- [ ] **Step 2: 실패를 확인한다.** Run: `cargo test -p aa-app` Expected: 컴파일 오류.
- [ ] **Step 3: 구현한다.** `FormatError`의 각 변형을 `DamageReason`에 일대일로 옮긴다(`Json`, `Missing`, `Empty`, `BadId`, `NotUtf8`). `line`이 없는 변형은 `None`.
- [ ] **Step 4: 통과를 확인한다.** `cargo test --workspace`, clippy, fmt.
- [ ] **Step 5: 커밋한다.** `feat(aa-app): 주소 읽기, 오류 코드, 저장소 목록`

---

### Task 3: 서고: 구독, 해제, 새로고침 (aa-app)

**Files:**
- Create: `crates/aa-app/src/library.rs`, `crates/aa-app/tests/library.rs`
- Modify: `crates/aa-app/src/lib.rs`

**Interfaces:**
- Consumes: Task 1의 `sync_from_remote`, Task 2의 타입, `aa_index::Index::{open, sync, remove_repo, indexed_commit}`, `aa_git::Store::{init_bare, open, tip, read_manifest}`
- Produces:

```rust
pub type RemoteResolver = Box<dyn Fn(&RepoAddr) -> String + Send + Sync>;

pub struct Library { /* 데이터 폴더, Mutex<Registry>, Mutex<Index>, 작업 중인 키의 집합, 원격 주소 만드는 함수 */ }
// Library는 Send + Sync다. 명령들이 Arc<Library>를 여러 스레드에서 쓴다.

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RefreshOutcome { pub changed: bool }   // 색인이 바뀌었으면 true

impl Library {
    pub fn open(data_dir: &Path) -> Result<Library, AppError>;                       // 원격 주소는 RepoAddr::url
    pub fn open_with(data_dir: &Path, remote: RemoteResolver) -> Result<Library, AppError>;
    pub fn subscribe(&self, input: &str) -> Result<RepoEntry, AppError>;
    pub fn unsubscribe(&self, key: &str) -> Result<(), AppError>;
    pub fn refresh(&self, key: &str) -> Result<RefreshOutcome, AppError>;
    pub fn entries(&self) -> Vec<RepoEntry>;
}
```

데이터 폴더의 모양(설계 6.1절): `library.json`, `index.sqlite`, `repos/<owner>/<name>.git`(둘 다 키의 소문자 표기).

동작:

- `open`: 폴더를 만들고 목록과 색인을 연다. 등록된 저장소마다 받아 둔 저장소의 HEAD 커밋이 색인의 `indexed_commit`과 다르면 색인을 맞춘다(네트워크 없음). 색인 파일이 지워졌거나 스키마가 바뀐 경우가 여기서 복구된다. 한 저장소의 색인이 실패하면 그 저장소의 `last_error`에 적고 나머지를 계속한다.
- `subscribe`: 주소를 읽는다 → 이미 있으면 `AlreadyAdded` → `repos/<owner>/<name>.git.tmp`에 bare 저장소를 만들고 `sync_from_remote` → 커밋이 있으면 `read_manifest`로 AA 저장소인지 확인한다(없으면 `NotAaRepo`) → 임시 폴더를 제자리로 옮긴다 → 색인을 맞춘다 → 목록에 넣는다. 어느 단계에서 실패해도 임시 폴더와 제자리 폴더, 색인의 행, 목록의 항목이 남지 않는다. 시작할 때 남아 있는 `.tmp` 폴더는 지우고 시작한다.
- 빈 원격: 받아들인다. `format`은 `None`이고 색인에는 넣지 않는다.
- `refresh`: 없는 키면 `UnknownRepo`. 같은 키로 이미 구독이나 새로고침이 돌고 있으면 `Busy`. `sync_from_remote` → 커밋이 있으면 매니페스트 확인 → 색인 맞춤 → `refreshed_at`, `format`을 갱신하고 `last_error`를 비운다. 실패하면 `last_error`에 적고 그 오류를 돌려준다. 색인의 맞춤은 한 트랜잭션이므로 실패하면 색인은 직전 상태로 남는다.
- 네트워크를 쓰는 동안에는 목록과 색인의 잠금을 잡지 않는다. 받는 동안 다른 저장소의 조회가 막히지 않는다.
- `unsubscribe`: 목록에서 빼고, 색인의 행을 지우고, 폴더를 지운다. 작업 중이면 `Busy`.

- [ ] **Step 1: 실패하는 시험을 쓴다** (`tests/library.rs`). 시험용 원격은 임시 폴더 아래 `<owner>/<name>.git` bare 저장소이고, `open_with`에 그 경로를 돌려주는 함수를 넣는다. 스냅샷은 `Store::commit_snapshot`으로 만든다.

- `subscribe_indexes_the_repository`: 폴더 1개, 묶음 1개(AA 2개)를 가진 원격을 구독 → `entries()`가 1개, `format == Some(1)`, `last_error == None`, 데이터 폴더에 `repos/owner/name.git`가 있고 `.tmp`가 없다. 색인의 `repos()`에 그 키가 있다.
- `subscribe_twice_is_already_added`: 대소문자만 다른 주소(`Owner/Name`)로 다시 구독 → `AlreadyAdded`.
- `subscribe_to_missing_remote_leaves_nothing`: 없는 경로 → `Err`, `entries()`가 비고 `repos/` 아래에 폴더가 없다. (Review Focus 1)
- `subscribe_to_non_aa_repository_is_rejected`: `aa-repo.json`이 없고 `README.md`만 있는 원격(`commit_raw_files`) → `NotAaRepo`, 남는 것 없음.
- `subscribe_to_empty_remote_is_accepted`: 빈 원격 → 등록됨, `format == None`.
- `refresh_picks_up_changes`: 원격에 AA를 하나 더한 뒤 `refresh` → `changed == true`, 다시 `refresh` → `changed == false`.
- `refresh_of_empty_remote_that_got_content`: 빈 원격을 구독한 뒤 원격에 첫 커밋 → `refresh`가 `changed == true`, `format == Some(1)`.
- `refresh_offline_keeps_content`: 구독한 뒤 원격 폴더를 지운다 → `refresh`가 `Err`, `entries()[0].last_error`가 `Some`, 색인의 묶음 조회는 그대로다. (Review Focus 2)
- `refresh_with_damaged_bundle_keeps_previous_state`: 원격의 묶음 파일 3번째 줄을 깨진 JSON으로 바꾼 커밋 → `refresh`가 `Damaged { file: "bundles/<id>.jsonl", line: Some(3), reason: Json }`, 색인의 그 묶음 항목 수는 전과 같다. 원격을 고친 커밋 뒤 `refresh` → 성공하고 `last_error == None`. (Review Focus 3)
- `reopen_rebuilds_a_deleted_index`: 구독 → `Library`를 닫고 `index.sqlite`를 지운다 → `open_with` → 색인에 묶음이 다시 있다.
- `unsubscribe_removes_everything`: 폴더, 색인의 행, 목록의 항목이 없다. 없는 키는 `UnknownRepo`.
- `library_is_send_and_sync`: `fn assert<T: Send + Sync>() {}; assert::<Library>();`

- [ ] **Step 2: 실패를 확인한다.** Run: `cargo test -p aa-app --test library`
- [ ] **Step 3: 구현한다.** `Store`는 호출마다 연다(가볍다). 작업 중인 키는 `Mutex<HashSet<String>>`에 넣고, 범위를 벗어날 때 빼는 가드로 다룬다.
- [ ] **Step 4: 통과를 확인한다.** `cargo test --workspace`, clippy, fmt.
- [ ] **Step 5: 커밋한다.** `feat(aa-app): 서고의 구독, 해제, 새로고침`

---

### Task 4: 화면에 넘길 조회와 설정 (aa-app)

**Files:**
- Create: `crates/aa-app/src/view.rs`, `crates/aa-app/src/settings.rs`
- Modify: `crates/aa-app/src/library.rs`, `src/lib.rs`, `tests/library.rs`

**Interfaces:**
- Consumes: `aa_index::Index::{repos, children, bundle, items, folder_path, search}`, `aa_git::Store::read_bundle_at`, `aa_format::bundle_path`
- Produces (모두 `Serialize`, `#[serde(rename_all = "camelCase")]`):

```rust
pub struct RepoInfo {
    pub key: String, pub owner: String, pub name: String, pub kind: RepoKind,
    pub title: String,            // 매니페스트의 제목. 빈 저장소는 name
    pub empty: bool,              // 기록이 하나도 없다
    pub needs_app_update: bool,   // format이 이 앱이 아는 것(aa_format::FORMAT)보다 높다
    pub refreshed_at: Option<i64>,
    pub last_error: Option<AppError>,
}
pub struct FolderInfo { pub id: String, pub name: String, pub parent_id: Option<String> }
pub struct BundleInfo { pub id: String, pub title: String, pub parent_id: Option<String>,
                        pub tags: Vec<String>, pub source: Option<String>, pub aa_count: usize }
pub struct Children { pub folders: Vec<FolderInfo>, pub bundles: Vec<BundleInfo> }
#[serde(rename_all = "snake_case")] pub enum ItemKind { Aa, Section }
pub struct ItemInfo { pub id: String, pub position: usize, pub kind: ItemKind,
                      pub title: Option<String>, pub preview: String, pub tags: Vec<String> }
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum EntryView {
    Aa { id: String, title: Option<String>, tags: Vec<String>, body: String },
    Section { id: String, title: String },
}
pub struct BundleView { pub info: BundleInfo, pub folders: Vec<FolderInfo>,   // folders: 최상위부터 이 묶음이 든 폴더까지
                        pub entries: Vec<EntryView> }
#[serde(rename_all = "snake_case")] pub enum HitKind { Folder, Bundle, Aa }
pub struct SearchHit {
    pub repo_key: String, pub repo_title: String, pub kind: HitKind, pub id: String,
    pub bundle_id: Option<String>,     // AA일 때 든 묶음
    pub bundle_title: Option<String>,
    pub title: String, pub tags: Vec<String>,
    pub folders: Vec<FolderInfo>,      // 최상위부터 이것이 든 폴더까지. 폴더 자신은 넣지 않는다
}

impl Library {
    pub fn repos(&self) -> Result<Vec<RepoInfo>, AppError>;                                   // 등록한 순서
    pub fn children(&self, key: &str, parent: Option<&str>) -> Result<Children, AppError>;
    pub fn items(&self, key: &str, bundle: &str) -> Result<Vec<ItemInfo>, AppError>;
    pub fn bundle(&self, key: &str, bundle: &str) -> Result<BundleView, AppError>;           // 본문은 Git에서 읽는다
    pub fn folder(&self, key: &str, folder: &str) -> Result<Vec<FolderInfo>, AppError>;      // 최상위부터 그 폴더까지
    pub fn search(&self, query: &str, limit: usize) -> Result<Vec<SearchHit>, AppError>;
    pub fn settings(&self) -> Result<serde_json::Value, AppError>;                           // 파일이 없으면 {}
    pub fn set_settings(&self, value: &serde_json::Value) -> Result<(), AppError>;           // 객체가 아니면 Internal
}
```

규칙: 등록되지 않은 `key`는 `UnknownRepo`. `bundle`에서 색인에 없는 묶음은 `UnknownBundle`. `bundle`은 색인의 `blob_oid`로 그 묶음 파일을 읽으므로 색인이 가리키는 상태와 항상 같은 내용을 준다. `settings.json`은 화면이 주는 객체를 그대로 저장한다(임시 파일에 쓴 뒤 이름 바꿈).

- [ ] **Step 1: 실패하는 시험을 쓴다** (`tests/library.rs`에 더한다). 원격: 폴더 `やる夫系` 아래 폴더 `やる夫`, 그 안에 묶음 `基本`(구획 `表情`, 제목 `기본 정면`과 태그 `웃음`인 AA, 제목 없는 AA), 최상위에 묶음 `雑`.

- `repos_reports_title_and_flags`: 제목이 매니페스트의 것이고 `empty == false`, `needs_app_update == false`. 빈 원격을 구독한 것은 `empty == true`이고 `title == name`.
- `children_walks_the_tree`: `children(key, None)`은 폴더 `やる夫系`와 묶음 `雑`, 그 아래로 내려가면 `基本`이 나오고 `aa_count == 2`.
- `bundle_returns_bodies_in_order`: `entries`가 구획, AA, AA 순서이고 본문이 원본과 같다. `folders`의 이름이 `["やる夫系", "やる夫"]`.
- `bundle_view_matches_index_after_failed_refresh`: Task 3의 손상 시나리오 뒤에도 `bundle`이 직전 내용(깨지기 전)을 돌려준다.
- `unknown_bundle_and_repo`: 각각 `UnknownBundle`, `UnknownRepo`.
- `search_adds_context`: `search("웃음", 50)`의 결과가 1건, `kind == Aa`, `bundle_title == Some("基本")`, `folders`의 이름이 `["やる夫系", "やる夫"]`, `repo_title`이 매니페스트의 제목. `search("やる夫", 50)`에는 폴더 `やる夫`가 있고 그 `folders`는 `["やる夫系"]`.
- `settings_round_trip`: 처음에는 `{}`, `{"zoom":150}`을 넣고 `Library`를 다시 열어도 같다. 배열을 넣으면 `Err`.
- `dto_json_shape`: `serde_json::to_value(EntryView::Section { id: "s".into(), title: "t".into() }) == json!({"kind":"section","id":"s","title":"t"})`, `RepoInfo`의 키가 `needsAppUpdate`, `refreshedAt`, `lastError`로 나온다.

- [ ] **Step 2: 실패를 확인한다.**
- [ ] **Step 3: 구현한다.** `search`의 맥락(묶음 제목, 폴더 경로)은 결과마다 색인의 `bundle`과 `folder_path`를 불러 채운다. 결과가 50건 안팎이므로 충분하다.
- [ ] **Step 4: 통과를 확인한다.** `cargo test --workspace`, clippy, fmt.
- [ ] **Step 5: 커밋한다.** `feat(aa-app): 화면에 넘길 조회와 설정 저장`

---

### Task 5: Tauri 명령과 앱 설정

**Files:**
- Modify: `app/src-tauri/src/lib.rs`(다시 씀), `app/src-tauri/Cargo.toml`, `app/src-tauri/tauri.conf.json`, `app/src-tauri/capabilities/default.json`, `.github/workflows/poc-build.yml`

**Interfaces:**
- Consumes: Task 3, 4의 `Library`
- Produces: Tauri 명령. 인자와 결과의 이름은 아래 그대로이고, 실패는 `AppError`의 JSON이다.

| 명령 | 인자 | 결과 |
|---|---|---|
| `repos` | 없음 | `RepoInfo[]` |
| `subscribe` | `address: string` | `RepoInfo` |
| `unsubscribe` | `key: string` | 없음 |
| `refresh` | `key: string` | `{ changed: boolean }` |
| `children` | `key: string, parent: string \| null` | `Children` |
| `items` | `key: string, bundle: string` | `ItemInfo[]` |
| `bundle` | `key: string, bundle: string` | `BundleView` |
| `folder` | `key: string, folder: string` | `FolderInfo[]` |
| `search` | `query: string, limit: number` | `SearchHit[]` |
| `get_settings` | 없음 | 객체 |
| `set_settings` | `value: 객체` | 없음 |

- [ ] **Step 1: 실패하는 시험을 쓴다** (`lib.rs`의 시험 모듈). 명령의 몸통은 `Arc<Library>`를 받는 보통 함수로 두고 그것을 시험한다: 임시 데이터 폴더로 `Library`를 열어 `repos`가 빈 배열을 주고, `subscribe("없는 주소 형식")`이 `{"code":"bad_address"}`로 직렬화되는 오류를 준다.
- [ ] **Step 2: 실패를 확인한다.** Run: `cargo test -p aa-library-app`
- [ ] **Step 3: 구현한다.**
  - 시작할 때 `aa_git::isolate_from_user_config()`를 부르고, `app.path().app_data_dir()`로 `Library::open`한 결과(`Result<Arc<Library>, AppError>`)를 상태로 둔다. 열기에 실패했으면 모든 명령이 그 오류를 돌려준다.
  - 명령은 `async`이고 몸통을 `tauri::async_runtime::spawn_blocking`으로 돌린다. 받기가 오래 걸려도 창이 멈추지 않는다.
  - `self_check`와 그 의존성(`tempfile`, `reqwest`, `tokio`, `aa-github`, `git2`)을 지운다. `aa-app`, `serde_json`, `tauri-plugin-clipboard-manager`를 더한다.
  - `tauri.conf.json`: `productName`과 창 제목 `AA 서고`, `identifier` `net.tunaground.aalibrary`, 창 1280×800, 최소 960×600. CSP는 `default-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src ipc: http://ipc.localhost`.
  - capability: `core:default`, `core:menu:default`, `clipboard-manager:allow-write-text`만 연다.
  - 워크플로: 프런트엔드 빌드 뒤에 `npm test` 단계를 더한다.
- [ ] **Step 4: 통과를 확인한다.** `cargo test --workspace`, clippy, fmt. `app/`에서 `npm run build`(기존 `App.tsx`는 `self_check` 호출을 지워 빈 화면으로 둔다).
- [ ] **Step 5: 커밋한다.** `feat(app): 서고를 부르는 명령과 앱 이름`

---

### Task 6: 화면의 기반: 테마, 문구, API, 가짜 백엔드

**Files:**
- Create: `app/src/theme/tokens.css`, `theme/base.css`, `i18n/ko.ts`, `i18n/index.ts`, `api/types.ts`, `api/index.ts`, `api/tauri.ts`, `api/mock.ts`, `api/errors.ts`, `app/vitest.config.ts`, 각 시험 파일
- Modify: `app/package.json`(의존성, `"test": "vitest run"`), `app/src/main.tsx`

**Interfaces:**
- Produces:

```ts
// api/types.ts — Task 4의 타입을 그대로 옮긴다(camelCase). AppError는 code로 구분되는 합집합.
export type AppError =
  | { code: "bad_address" } | { code: "already_added"; key: string } | { code: "unknown_repo"; key: string }
  | { code: "unknown_bundle"; key: string; bundle: string } | { code: "not_found_or_private" }
  | { code: "network" } | { code: "not_aa_repo" }
  | { code: "damaged"; file: string; line: number | null; reason: DamageReason }
  | { code: "busy"; key: string } | { code: "internal"; detail: string };
export interface Api {
  repos(): Promise<RepoInfo[]>;
  subscribe(address: string): Promise<RepoInfo>;
  unsubscribe(key: string): Promise<void>;
  refresh(key: string): Promise<{ changed: boolean }>;
  children(key: string, parent: string | null): Promise<Children>;
  items(key: string, bundle: string): Promise<ItemInfo[]>;
  bundle(key: string, bundle: string): Promise<BundleView>;
  folder(key: string, folder: string): Promise<FolderInfo[]>;
  search(query: string, limit: number): Promise<SearchHit[]>;
  getSettings(): Promise<Record<string, unknown>>;
  setSettings(value: Record<string, unknown>): Promise<void>;
  copyText(text: string): Promise<void>;     // 운영체제 클립보드
}
// api/index.ts
export const api: Api;                       // Tauri 안이면 tauri.ts, 아니면 mock.ts
export function isAppError(e: unknown): e is AppError;
// api/errors.ts
export function errorMessage(e: unknown): string;   // AppError면 그 코드의 문구, 아니면 일반 오류 문구
// i18n/index.ts
export function t(key: MessageKey, values?: Record<string, string | number>): string;   // "{name}" 자리를 채운다
```

- `tokens.css`: `design/design.css`의 `:root` 변수(틀, 판, 신호색, 글꼴)를 `:root[data-theme="dark"]` 아래로 옮긴다. `main.tsx`가 `<html data-theme="dark">`를 건다. `--ui`에서 Pretendard는 설치돼 있으면 쓰이도록 이름만 남긴다.
- `mock.ts`: 메모리 안의 가짜 서고다. 저장소 3개를 가진다. (1) 폴더가 두 단계이고 묶음이 여럿이며 그 가운데 하나는 AA 1,000개인 저장소, (2) 기록이 없는 저장소(`empty`), (3) `lastError`가 `network`인 저장소. `subscribe`, `unsubscribe`, `refresh`, 설정이 메모리에서 동작하고, `subscribe("x/y")` 같은 특정 주소는 정해 둔 오류를 던진다(문구 확인용). `copyText`는 마지막 값을 기억한다. 시험에서 내용을 바꿀 수 있게 `createMock(seed?)`도 내보낸다.
- Tauri 안인지는 `"__TAURI_INTERNALS__" in window`로 본다.

- [ ] **Step 1: 실패하는 시험을 쓴다**

```ts
// i18n
t("status.aaCount", { n: 3 })               // 문구의 {n}이 3으로 바뀐다
t("없는.키" as MessageKey)                   // 키를 그대로 돌려준다
// 문구 파일에 Git 용어가 없다
for (const text of Object.values(ko)) expect(text).not.toMatch(/commit|branch|fork|\bPR\b|merge|push|pull|clone|커밋|브랜치|포크|머지|푸시|클론/i)
// 오류 문구: AppError의 모든 code에 문구가 있고 서로 다르다
const codes = ["bad_address","already_added","unknown_repo","unknown_bundle","not_found_or_private","network","not_aa_repo","damaged","busy","internal"]
// damaged는 파일과 줄을 문구에 담는다
errorMessage({ code: "damaged", file: "bundles/a.jsonl", line: 3, reason: "json" })   // "bundles/a.jsonl"과 "3"을 포함
// 색 값은 tokens.css에만 있다: src 아래의 다른 .css 파일에 #rgb, #rrggbb, rgb(, rgba(, hsl( 이 없다 (파일을 읽어 검사)
// mock
const m = createMock(); (await m.repos()).length === 3
await m.bundle(key, bigBundleId)             // entries가 1,000개 이상
await expect(m.subscribe("")).rejects.toMatchObject({ code: "bad_address" })
```

- [ ] **Step 2: 실패를 확인한다.** Run: `npm test` (in `app/`)
- [ ] **Step 3: 구현한다.** `vitest`는 `jsdom` 환경, CSS Modules는 클래스 이름을 그대로 돌려주게 설정한다.
- [ ] **Step 4: 통과를 확인한다.** `npm test`, `npm run build`.
- [ ] **Step 5: 커밋한다.** `feat(app): 테마 변수, 문구 파일, API와 가짜 백엔드`

---

### Task 7: 글꼴 묶음과 AA 판

**Files:**
- Create: `app/src/fonts/`(글꼴 파일, `LICENSES.md`), `app/src/aa/fontSets.ts`, `aa/metrics.ts`, `aa/AaPlate.tsx`, `aa/AaPlate.module.css`, 시험 파일
- Modify: `app/src/theme/base.css`(`@font-face`)

**Interfaces:**
- Produces:

```ts
// aa/fontSets.ts — 글꼴 묶음은 이 목록 한 곳에 정의한다(설계 8.2절).
export interface FontSet { id: string; nameKey: MessageKey; family: string; fontSizePx: number; lineHeightPx: number }
export const FONT_SETS: FontSet[];            // 지금은 { id: "chamchi", fontSizePx: 15, lineHeightPx: 16 } 하나
export const ZOOMS = [100, 150, 200] as const;
export type Zoom = (typeof ZOOMS)[number];
export function fontSetById(id: string): FontSet;                       // 모르는 id면 첫 묶음
export function scaled(set: FontSet, zoom: Zoom): { fontSizePx: number; lineHeightPx: number };
// aa/metrics.ts
export function lineCount(body: string): number;        // 끝의 빈 줄도 센다. 빈 본문은 1
export function displayColumns(body: string): number;   // 가장 긴 줄의 칸 수
// aa/AaPlate.tsx
export function AaPlate(props: {
  index: number;                 // 묶음 안에서 몇 번째 AA인지(1부터, 구획은 세지 않는다)
  title: string | null; tags: string[]; body: string;
  fontSet: FontSet; zoom: Zoom; selected: boolean;
  onSelect(): void; onCopyBody(): void;
}): JSX.Element;
export function plateHeightPx(body: string, set: FontSet, zoom: Zoom): number;   // 이름표와 여백을 포함한 판 한 장의 높이
```

- 전각의 범위(칸 수 2): U+1100–115F, U+2E80–A4CF, U+AC00–D7A3, U+F900–FAFF, U+FE30–FE4F, U+FF00–FF60, U+FFE0–FFE6. 그 밖은 1. 코드 포인트 단위로 센다.
- 판의 모양은 `design/index.html`의 묶음 작업 화면을 따른다: 어두운 작업대 위의 흰 판, 위에 이름표(번호, 제목, 태그, `칸×줄`), 고른 판은 파란 테두리, 마우스를 올리면 "본문 복사" 버튼. 본문은 `<pre>`이고 `white-space: pre`, 줄바꿈하지 않는다.

- [ ] **Step 1: 글꼴의 재배포 조건을 확인한다.** HeadKasen(`https://github.com/da1eth/HeadKasen`)과 Nanum Gothic Coding의 라이선스 파일을 읽는다. 앱에 넣어 배포해도 되는 조건(예: SIL OFL)이면 다음으로 간다. 확인되지 않는 글꼴이 있으면 그 글꼴은 넣지 않고 BLOCKED로 보고한다.
- [ ] **Step 2: 글꼴 파일을 넣는다.** `HeadKasen-Web.woff2`(`https://da1eth.github.io/HeadKasen/fonts/web/HeadKasen-Web.woff2`)와 `NanumGothicCoding-Regular.woff`(`https://cdn.jsdelivr.net/font-nanum/1.0/nanumgothiccoding/v2/NanumGothicCoding-Regular.woff`)를 `app/src/fonts/`에 넣고, 각 글꼴의 출처와 라이선스 전문을 `LICENSES.md`에 적는다. `base.css`에 `AAFont`를 정의한다: HeadKasen이 기본이고, Nanum Gothic Coding은 `unicode-range: U+AC00-D7A3, U+3130-318F`로 한글만 맡는다(`design/design.css`와 같다). 주소는 파일을 가리키는 상대 경로다.
- [ ] **Step 3: 실패하는 시험을 쓴다**

```ts
lineCount("") === 1;  lineCount("a\nb") === 2;  lineCount("a\n") === 2
displayColumns("abc") === 3
displayColumns("　　＿＿＿") === 10            // 전각 5자
displayColumns("가나ab\nx") === 6
displayColumns("ｱｲｳ") === 3                    // 반각 가타카나는 1칸
scaled(FONT_SETS[0], 100)  // { fontSizePx: 15, lineHeightPx: 16 }
scaled(FONT_SETS[0], 150)  // { fontSizePx: 22.5, lineHeightPx: 24 }
scaled(FONT_SETS[0], 200)  // { fontSizePx: 30, lineHeightPx: 32 }
plateHeightPx("a\nb\nc", FONT_SETS[0], 100) - plateHeightPx("a", FONT_SETS[0], 100) === 32   // 줄 수만큼만 늘어난다
// AaPlate: 본문이 pre 안에 그대로 있고, 이름표에 "2×1" 같은 크기가 보이고, selected면 aria-selected="true",
// 복사 버튼을 누르면 onCopyBody가 한 번 불린다. 제목이 null이면 제목 자리가 비어 있다.
```

- [ ] **Step 4: 실패를 확인하고 구현한다.**
- [ ] **Step 5: 통과를 확인한다.** `npm test`, `npm run build`. 빌드 결과(`app/dist`)에 글꼴 파일 두 개가 들어 있는지 확인한다.
- [ ] **Step 6: 커밋한다.** `feat(app): 참치어장 글꼴 묶음과 AA 판`

---

### Task 8: 창의 뼈대와 화면 상태

**Files:**
- Create: `app/src/state/ui.ts`, `state/library.ts`, `shell/Window.tsx`, `shell/OptionsBar.tsx`, `shell/ToolStrip.tsx`, `shell/StatusBar.tsx`, `shell/Splitter.tsx`, 각 `.module.css`와 시험
- Modify: `app/src/App.tsx`

**Interfaces:**
- Consumes: Task 6의 `api`, `t`; Task 7의 `FONT_SETS`, `ZOOMS`
- Produces:

```ts
// state/ui.ts (zustand)
export type NavMode = "tree" | "search";
export interface Selection { repoKey: string; kind: "repo" | "folder" | "bundle" | "aa"; id: string; bundleId?: string }
export const useUi: {
  navMode: NavMode; navWidth: number; sideWidth: number; navOpen: boolean; sideOpen: boolean;
  fontSetId: string; zoom: Zoom; selection: Selection | null;
  setNavMode(m: NavMode): void; setNavWidth(px: number): void; setSideWidth(px: number): void;
  toggleNav(): void; toggleSide(): void; setFontSet(id: string): void; setZoom(z: Zoom): void;
  select(s: Selection | null): void;
};
// state/library.ts (zustand)
export type RefreshState = "idle" | "running";
export const useLibrary: {
  repos: RepoInfo[]; loaded: boolean; refreshing: Record<string, RefreshState>;
  version: Record<string, number>;         // 저장소의 내용이 바뀔 때마다 1 늘어난다. 트리와 탭이 이것을 보고 다시 읽는다
  load(): Promise<void>;
  subscribe(address: string): Promise<RepoInfo>;
  unsubscribe(key: string): Promise<void>;
  refresh(key: string): Promise<void>;     // 실패해도 던지지 않는다. repos를 다시 읽어 lastError를 반영한다
  refreshAll(): Promise<void>;             // 한 번에 둘씩
};
```

- 창은 네 줄이다: 메뉴 막대 자리(26px, 내용은 Task 13), 옵션 막대(34px), 본체, 상태 막대(22px). 본체는 왼쪽부터 도구 띠, 탐색 패널, 작업대, 오른쪽 패널이다. 치수와 색은 `design/design.css`의 `.win`, `.options`, `.rail`, `.status`를 따른다.
- 패널 너비: 탐색 240px(160~480), 오른쪽 260px(200~480). 경계를 끌어 바꾸고, 접으면 너비 0이 된다.
- 도구 띠: 탐색, 찾기, 새로고침. 탐색과 찾기는 탐색 패널의 내용을 바꾸고(이미 그 모드에서 다시 누르면 패널을 접는다), 새로고침은 `refreshAll`을 부른다.
- 옵션 막대: 지금 탭의 종류(묶음, 폴더, 저장소) 표시, 글꼴 묶음 셀렉트(`FONT_SETS`), 배율 셀렉트(`ZOOMS`). 묶음이 하나뿐이어도 셀렉트를 보여 준다.
- 상태 막대: 왼쪽에 고른 것의 요약(Task 11이 채운다), 오른쪽에 새로고침 상태. 돌고 있으면 "새로고침 중", 아니면 실패한 저장소 수가 있으면 그 수를, 없으면 아무것도 보이지 않는다.
- 각 영역의 내용은 다음 작업이 채운다. 이 작업은 자리와 `children`을 받는 틀까지다.

- [ ] **Step 1: 실패하는 시험을 쓴다**

```ts
// state/ui: setNavWidth(100) → 160으로, setNavWidth(9999) → 480으로 맞춰진다. setZoom(150) 뒤 zoom === 150.
// state/library (createMock을 주입):
//   load() 뒤 repos.length === 3, loaded === true
//   refresh(key) 도중 refreshing[key] === "running", 끝나면 "idle"
//   mock이 { changed: true }를 주면 version[key]가 1 늘고, false면 그대로
//   refresh가 실패해도 던지지 않고 repos의 그 항목에 lastError가 들어온다
//   subscribe 성공 뒤 repos에 추가되고, unsubscribe 뒤 빠진다
//   refreshAll은 동시에 돌고 있는 것이 2를 넘지 않는다
// Window: 도구 띠의 "찾기"를 누르면 navMode가 "search", 다시 누르면 navOpen이 false
// OptionsBar: 배율 셀렉트를 150으로 바꾸면 useUi의 zoom이 150
```

- [ ] **Step 2: 실패를 확인하고 구현한다.** 저장소가 주입받는 `api`는 기본이 `api/index.ts`의 것이고 시험에서 바꿀 수 있어야 한다.
- [ ] **Step 3: 통과를 확인한다.** `npm test`, `npm run build`.
- [ ] **Step 4: 커밋한다.** `feat(app): 창의 뼈대와 화면 상태`

---

### Task 9: 탐색 패널: 트리와 주소 등록

**Files:**
- Create: `app/src/nav/treeModel.ts`, `nav/Tree.tsx`, `nav/AddRepoDialog.tsx`, 각 `.module.css`와 시험
- Modify: `app/src/shell/Window.tsx`

**Interfaces:**
- Consumes: Task 8의 `useLibrary`, `useUi`; Task 10의 `useTabs`가 아직 없으므로 `Tree`는 `onOpen(target, how)`를 props로 받는다
- Produces:

```ts
// nav/treeModel.ts — 순수 함수
export type NodeId = string;                        // "repo:<key>" | "folder:<key>:<id>" | "bundle:<key>:<id>"
export type Row =
  | { type: "repo"; id: NodeId; depth: 0; repo: RepoInfo; expanded: boolean }
  | { type: "folder"; id: NodeId; depth: number; repoKey: string; folder: FolderInfo; expanded: boolean }
  | { type: "bundle"; id: NodeId; depth: number; repoKey: string; bundle: BundleInfo; expanded: boolean }
  | { type: "aa"; id: NodeId; depth: number; repoKey: string; bundleId: string; item: ItemInfo }
  | { type: "section"; id: NodeId; depth: number; repoKey: string; bundleId: string; item: ItemInfo }
  | { type: "note"; id: NodeId; depth: number; note: "loading" | "empty" | "no_content" | "error"; error?: AppError };
export interface TreeData {
  repos: RepoInfo[];
  expanded: Set<NodeId>;
  children: Map<NodeId, Children>;                  // 읽어 온 폴더와 저장소의 자식
  items: Map<NodeId, ItemInfo[]>;                   // 읽어 온 묶음의 항목
  failed: Map<NodeId, AppError>;
}
export function flatten(data: TreeData): Row[];
export function ancestorsOf(repoKey: string, folders: FolderInfo[]): NodeId[];   // 펼쳐야 할 노드들
// nav/Tree.tsx
export type OpenTarget = { kind: "repo" | "folder" | "bundle"; repoKey: string; id: string };
export function Tree(props: { onOpen(target: OpenTarget, how: "preview" | "pin"): void }): JSX.Element;
```

`flatten`의 규칙:

- 저장소는 `repos`의 순서대로 나온다. 폴더가 먼저, 그다음 묶음이고, 각각 받은 순서 그대로다(색인이 이름순으로 준다).
- 펼친 노드의 자식을 아직 읽지 못했으면 그 아래에 `note: "loading"` 한 줄. 읽기에 실패했으면 `note: "error"`.
- 펼친 폴더나 저장소에 자식이 없으면 `note: "empty"`. `repo.empty`인 저장소는 `note: "no_content"`("아직 내용이 없습니다").
- 펼친 묶음 아래에는 항목이 순서대로 나온다. AA 줄은 제목, 없으면 `preview`를 보여 준다. 구획은 구분선 모양의 줄이다.
- 접힌 노드의 아래는 내지 않는다.

`Tree`의 동작:

- 줄 높이 22px의 가상 스크롤이다. 보이는 줄만 그린다(설계 8.4절).
- 줄 왼쪽의 세모를 누르면 펼치고 접는다. 처음 펼칠 때 `api.children` 또는 `api.items`를 부른다. `useLibrary`의 `version[key]`가 바뀌면 그 저장소에서 읽어 둔 것을 버리고, 펼쳐진 노드만 다시 읽는다.
- 저장소, 폴더, 묶음 줄을 한 번 누르면 `onOpen(target, "preview")`, 두 번 누르면 `"pin"`. AA 줄을 누르면 그 묶음을 `"preview"`로 열고 `useUi.select`로 그 AA를 고른다.
- 저장소 줄: `lastError`가 있으면 빨간 점과 함께 `errorMessage`를 툴팁으로, 새로고침 중이면 도는 표시, `needsAppUpdate`면 "앱을 업데이트하면 이 저장소의 새 내용을 볼 수 있습니다" 표시.
- 키보드: 위아래로 줄 이동, 오른쪽으로 펼치기, 왼쪽으로 접기(이미 접혔으면 부모로), Enter는 한 번 누르기와 같다.
- 패널 머리에 "저장소 주소 등록" 버튼. 등록한 저장소가 하나도 없으면 패널 가운데에 안내와 같은 버튼을 보여 준다(`design/index.html`의 "처음 실행" 화면에서 이 계획에 있는 것만).

`AddRepoDialog`: 주소 입력란 하나와 "구독", "취소". 구독을 누르면 `useLibrary.subscribe`를 부르고, 받는 동안 버튼을 잠그고 "받아 오는 중"을 보여 준다. 실패하면 대화상자를 닫지 않고 입력란 아래에 `errorMessage`를 보여 준다. 성공하면 닫고 그 저장소를 펼친다. Esc로 닫는다.

- [ ] **Step 1: 실패하는 시험을 쓴다**

```ts
// treeModel
// - 아무것도 펼치지 않으면 저장소 줄만 나온다.
// - 저장소를 펼치고 children이 없으면 [repo, note:loading].
// - children이 있으면 폴더가 묶음보다 먼저, depth가 1.
// - 폴더를 펼치면 그 자식이 depth 2로 바로 아래에 이어진다. 접으면 사라진다.
// - 묶음을 펼치면 section과 aa 줄이 position 순서로 나온다.
// - repo.empty인 저장소를 펼치면 [repo, note:no_content]이고 children을 요구하지 않는다.
// - 자식이 없는 폴더는 note:empty. failed가 있으면 note:error와 그 오류.
// - ancestorsOf("o/n", [{id:"f1"}, {id:"f2"}]) === ["repo:o/n", "folder:o/n:f1", "folder:o/n:f2"]
// Tree (createMock):
// - AA 1,000개짜리 묶음을 펼쳐도 그려진 줄(role="treeitem")이 100개를 넘지 않는다. (Review Focus 4)
//   가상 스크롤이 jsdom에서 크기를 알 수 있게 @tanstack/react-virtual의 initialRect를 { width: 240, height: 600 }으로 준다.
// - 묶음 줄을 한 번 누르면 onOpen(…, "preview"), 두 번 누르면 "pin".
// - AA 줄을 누르면 onOpen이 그 묶음으로 불리고 useUi.selection이 그 AA다.
// - version이 바뀌면 펼쳐진 노드의 children을 다시 부른다.
// AddRepoDialog:
// - 빈 주소로 구독 → "주소를 다시 확인해 주세요"에 해당하는 문구가 보이고 대화상자가 남는다.
// - 성공하면 onClose가 불린다. 받는 동안 구독 버튼이 disabled다.
```

- [ ] **Step 2: 실패를 확인하고 구현한다.**
- [ ] **Step 3: 통과를 확인한다.** `npm test`, `npm run build`.
- [ ] **Step 4: 커밋한다.** `feat(app): 탐색 패널의 트리와 주소 등록`

---

### Task 10: 작업대: 탭과 묶음 보기

**Files:**
- Create: `app/src/state/tabs.ts`, `bench/Tabs.tsx`, `bench/BundleTab.tsx`, `bench/ListTab.tsx`, 각 `.module.css`와 시험
- Modify: `app/src/shell/Window.tsx`(트리의 `onOpen`을 탭에 잇는다)

**Interfaces:**
- Consumes: Task 7의 `AaPlate`, `plateHeightPx`; Task 8의 상태; Task 9의 `OpenTarget`
- Produces:

```ts
// state/tabs.ts
export interface Tab { id: string; target: OpenTarget; pinned: boolean }   // id는 `${kind}:${repoKey}:${id}`
export interface TabsState { tabs: Tab[]; activeId: string | null }
export function openPreview(s: TabsState, target: OpenTarget): TabsState;
export function pin(s: TabsState, target: OpenTarget): TabsState;
export function close(s: TabsState, id: string): TabsState;
export function activate(s: TabsState, id: string): TabsState;
export function dropRepo(s: TabsState, repoKey: string): TabsState;         // 구독을 해제한 저장소의 탭을 닫는다
export const useTabs: TabsState & { openPreview(t: OpenTarget): void; pin(t: OpenTarget): void;
                                    close(id: string): void; activate(id: string): void; dropRepo(key: string): void;
                                    restore(pinned: OpenTarget[], activeId: string | null): void };
```

탭의 규칙(설계 8.5절):

1. 미리보기 탭은 많아야 하나다. `openPreview`는 그 탭의 내용을 바꾸고 활성화한다. 없으면 맨 뒤에 만든다.
2. 이미 고정된 탭의 대상을 `openPreview`하면 그 탭을 활성화할 뿐 미리보기 탭을 건드리지 않는다.
3. `pin`은 대상이 미리보기 탭에 있으면 그 탭을 고정으로 바꾸고, 열려 있지 않으면 고정 탭을 새로 만든다. 활성화한다.
4. `close`가 활성 탭을 닫으면 오른쪽 탭, 없으면 왼쪽 탭이 활성이 된다. 마지막 탭을 닫으면 `activeId`는 `null`.
5. 미리보기 탭의 이름은 기울여 보여 준다. 탭을 두 번 누르면 고정된다.

`BundleTab`:

- `api.bundle(repoKey, id)`로 읽어 구획 제목과 AA 판을 순서대로 보여 준다. 가상 스크롤이고, 각 줄의 높이는 `plateHeightPx`(구획 줄은 고정 높이)로 미리 계산한다.
- 위에 경로(저장소 제목 › 폴더들 › 묶음 제목)와 AA 수를 보여 준다.
- 판을 누르면 `useUi.select`로 그 AA를 고른다. `useUi.selection`이 이 묶음의 AA로 바뀌면(트리나 검색에서 고른 경우) 그 판이 보이도록 스크롤한다.
- 글꼴 묶음과 배율은 `useUi`의 값을 쓴다. 바뀌면 높이를 다시 계산한다.
- 판의 "본문 복사"는 `api.copyText(body)`를 부르고 상태 막대에 "본문을 복사했습니다"를 잠깐 보여 준다.
- `useLibrary.version[repoKey]`가 바뀌면 다시 읽는다. 스크롤 위치와 고른 AA는 ID로 유지한다. 다시 읽은 결과가 `unknown_bundle`이면 탭을 닫지 않고 마지막으로 읽은 내용 위에 "이 묶음은 원본에서 지워졌습니다"를 띠로 보여 준다. (Review Focus 5)
- 처음 읽기에 실패하면 `errorMessage`와 "다시 시도"를 보여 준다.

`ListTab`(저장소와 폴더): `api.children`으로 그 아래의 폴더와 묶음을 줄로 보여 준다(이름, 묶음이면 AA 수). 한 번 누르면 미리보기, 두 번 누르면 고정으로 연다. 저장소 탭은 위에 제목, 주소(`owner/name`), 마지막 새로고침 시각(`Intl.DateTimeFormat`), 오류가 있으면 그 문구를 보여 준다.

열린 탭이 없으면 작업대에 "왼쪽에서 묶음을 골라 주세요"를 보여 준다.

- [ ] **Step 1: 실패하는 시험을 쓴다**

```ts
// tabs (순수 함수)
const a = {kind:"bundle",repoKey:"o/n",id:"a"}, b = {...a,id:"b"}, c = {...a,id:"c"}
let s = openPreview({tabs:[],activeId:null}, a)           // tabs 1개, pinned false, 활성
s = openPreview(s, b)                                      // 여전히 1개, 대상이 b
s = pin(s, b); s = openPreview(s, c)                       // 2개: b(고정), c(미리보기), 활성은 c
s = openPreview(s, b)                                      // 2개 그대로, 활성은 b, 미리보기는 여전히 c
s = pin(s, a)                                              // 3개, a가 고정으로 맨 뒤, 활성
close(s, 활성 탭)                                          // 오른쪽이 없으므로 왼쪽 탭이 활성
close({tabs:[탭 하나],activeId:그 id}, 그 id).activeId === null
dropRepo(s, "o/n").tabs.length === 0
// BundleTab (createMock)
// - AA 1,000개짜리 묶음: 그려진 판(role="article")이 100개를 넘지 않는다. initialRect { width: 800, height: 600 }. (Review Focus 4)
// - 판을 누르면 useUi.selection이 그 AA이고 그 판이 aria-selected="true".
// - 복사 버튼 → mock의 마지막 복사 값이 그 본문.
// - mock에서 그 묶음을 지우고 version을 올리면: 안내 띠가 보이고, 전에 보이던 판이 그대로 있다. (Review Focus 5)
// - mock이 처음부터 network 오류를 주면 오류 문구와 "다시 시도" 버튼이 보인다.
// Tabs: 미리보기 탭의 이름은 font-style이 기울임인 클래스를 갖고, 탭을 두 번 누르면 pinned가 된다.
```

- [ ] **Step 2: 실패를 확인하고 구현한다.**
- [ ] **Step 3: 통과를 확인한다.** `npm test`, `npm run build`.
- [ ] **Step 4: 커밋한다.** `feat(app): 작업대의 탭과 묶음 보기`

---

### Task 11: 속성 패널과 상태 막대

**Files:**
- Create: `app/src/side/Properties.tsx`, `.module.css`, 시험
- Modify: `app/src/shell/Window.tsx`, `shell/StatusBar.tsx`

**Interfaces:**
- Consumes: `useUi.selection`, `useTabs`, Task 7의 `lineCount`, `displayColumns`, `scaled`

`Properties`는 고른 것에 따라 내용이 바뀐다. 이 계획에서는 모두 읽기 전용이고, 입력란은 잠긴 모양이다(설계 8.5절 "고칠 수 없는 저장소에서는 입력란을 잠긴 모양으로").

- AA를 골랐을 때: 제목, 태그, 크기(`칸×줄`), 현재 글꼴과 배율에서의 가로 픽셀, ID. 가로 픽셀은 화면 밖 `canvas`의 `measureText`로 가장 넓은 줄을 재고 정수로 올림한다. 글꼴이 아직 로드되지 않았으면 `document.fonts.ready` 뒤에 다시 잰다.
- 묶음을 골랐거나 묶음 탭이 활성이고 AA를 고르지 않았을 때: 제목, 태그, 출처(`source`), AA 수, 경로.
- 폴더, 저장소: 이름(제목), 저장소면 주소와 마지막 새로고침 시각.
- 아무것도 없으면 "고른 것이 없습니다".

상태 막대의 왼쪽: AA를 골랐으면 "묶음 제목 › AA 제목(없으면 번호) · 칸×줄", 묶음 탭이면 "AA n개".

- [ ] **Step 1: 실패하는 시험을 쓴다**

```ts
// AA를 고르면 제목 입력란의 값이 그 제목이고 readOnly다. 크기에 "10×2"처럼 보인다.
// 제목이 없는 AA는 제목 입력란이 비어 있다.
// 묶음만 열려 있으면 묶음 제목과 "AA 2개"에 해당하는 문구가 보인다. source가 있으면 그대로 보인다.
// 선택이 없으면 "고른 것이 없습니다"에 해당하는 문구.
// 가로 픽셀 계산 함수 widestLinePx(body, measure)에 measure = (s) => s.length * 7 을 주면 가장 긴 줄 × 7.
```

- [ ] **Step 2: 실패를 확인하고 구현한다.** 고른 AA의 내용은 `BundleTab`이 이미 읽은 것을 쓴다. 다시 읽지 않도록 묶음 내용을 `repoKey`와 묶음 ID로 찾는 작은 캐시(`state/library.ts`에 더한다)를 둔다. `version`이 바뀌면 비운다.
- [ ] **Step 3: 통과를 확인한다.** `npm test`, `npm run build`.
- [ ] **Step 4: 커밋한다.** `feat(app): 속성 패널과 상태 막대`

---

### Task 12: 찾기, 주기적 새로고침, 설정 복원

**Files:**
- Create: `app/src/nav/SearchPanel.tsx`, `.module.css`, `app/src/state/persist.ts`, 시험
- Modify: `app/src/shell/Window.tsx`, `app/src/App.tsx`

**Interfaces:**
- Consumes: `api.search`, `ancestorsOf`, `useTabs`, `useUi`, `useLibrary`, `api.getSettings/setSettings`
- Produces:

```ts
// state/persist.ts
export interface Saved { navWidth: number; sideWidth: number; navOpen: boolean; sideOpen: boolean;
                         fontSetId: string; zoom: number; pinned: OpenTarget[]; activeId: string | null }
export function toSaved(): Saved;                               // 지금 상태에서 뽑는다
export function applySaved(raw: Record<string, unknown>): void; // 모르는 값, 범위를 벗어난 값은 기본값으로
export function startPersisting(): () => void;                  // 바뀌면 500ms 뒤 한 번만 저장한다. 돌려준 함수로 멈춘다
```

찾기(설계 6.3절, 계획 1의 검색 규칙):

- 탐색 패널이 찾기 모드일 때 입력란과 결과 목록을 보여 준다. 입력이 멈추고 200ms 뒤 `api.search(query, 50)`을 부른다. 늦게 온 이전 요청의 결과는 버린다.
- 결과 한 줄: 종류 표시(폴더, 묶음, AA), 제목, 태그, 그 아래 흐린 글씨로 "저장소 제목 › 폴더들 › 묶음 제목".
- 결과를 한 번 누르면 미리보기로, 두 번 누르면 고정으로 연다. AA면 그 묶음을 열고 그 AA를 고른다. 폴더와 묶음은 그 탭을 연다.
- 빈 입력이면 안내("폴더 이름, 묶음과 AA의 제목과 태그에서 찾습니다. 본문은 찾지 않습니다"), 결과가 없으면 "찾은 것이 없습니다", 50건이 다 찼으면 "처음 50건만 보여 줍니다".

새로고침 시점(설계 7.2절): 앱이 켜지고 목록을 읽은 직후 한 번, 그 뒤 30분마다, 그리고 도구 띠와 F5. 모두 `refreshAll`이다. 창이 보이지 않는 동안(`document.hidden`)에는 주기를 건너뛰고, 다시 보일 때 마지막 새로고침에서 30분이 지났으면 한 번 한다.

시작 순서(`App.tsx`): 설정을 읽어 `applySaved` → `useLibrary.load()` → 고정했던 탭 가운데 지금도 등록된 저장소의 것만 복원 → `startPersisting()` → 첫 `refreshAll`. `load`가 실패하면(서고를 열지 못함) 창 전체에 `errorMessage`와 세부(`detail`)를 보여 준다.

- [ ] **Step 1: 실패하는 시험을 쓴다**

```ts
// SearchPanel (createMock, 가짜 타이머)
// - "やる夫"를 넣고 200ms가 지나면 결과가 보이고, 그 전에는 search가 불리지 않는다.
// - 연달아 두 번 넣었을 때 먼저 보낸 요청이 나중에 끝나도 화면에는 두 번째 결과가 남는다.
// - AA 결과를 누르면 useTabs의 활성 탭이 그 묶음이고 useUi.selection이 그 AA다.
// - 결과가 없으면 "찾은 것이 없습니다"에 해당하는 문구.
// persist
// - applySaved({ zoom: 175, navWidth: -5, fontSetId: "없는것", pinned: "x" }) → zoom 100, navWidth 240(기본), 첫 글꼴 묶음, 탭 없음
// - applySaved(toSaved())를 해도 상태가 그대로다.
// - 상태를 세 번 연달아 바꾸면 500ms 뒤 setSettings가 한 번만 불린다.
// 새로고침 주기 (가짜 타이머): 30분이 지나면 refreshAll이 한 번 더 불린다. document.hidden이면 불리지 않는다.
// 시작: mock의 repos()가 internal 오류를 던지면 오류 화면이 보이고 detail이 화면에 있다. (서고를 열지 못한 경우)
// 시작: 저장된 pinned 가운데 등록되지 않은 저장소의 탭은 복원되지 않는다.
```

- [ ] **Step 2: 실패를 확인하고 구현한다.**
- [ ] **Step 3: 통과를 확인한다.** `npm test`, `npm run build`.
- [ ] **Step 4: 커밋한다.** `feat(app): 찾기, 주기적 새로고침, 설정 복원`

---

### Task 13: 동작 정의, 메뉴 막대, 우클릭 메뉴, 단축키

**Files:**
- Create: `app/src/actions/registry.ts`, `actions/shortcuts.ts`, `actions/ContextMenu.tsx`, `actions/nativeMenu.ts`, `shell/MenuBar.tsx`, 각 `.module.css`와 시험
- Modify: `app/src/shell/Window.tsx`, `nav/Tree.tsx`, `bench/BundleTab.tsx`, `aa/AaPlate.tsx`(우클릭), `app/src/App.tsx`

**Interfaces:**
- Produces:

```ts
// actions/registry.ts — 동작은 여기 한 곳에 정의하고, 메뉴와 버튼과 우클릭 메뉴가 같은 정의를 쓴다(설계 8.5절).
export type ActionId =
  | "repo.add" | "repo.refreshAll" | "repo.refresh" | "repo.unsubscribe"
  | "item.open" | "aa.copyBody" | "find.open" | "tab.close"
  | "view.zoom100" | "view.zoom150" | "view.zoom200" | "view.toggleNav" | "view.toggleSide";
export interface ActionContext {            // 동작이 적용될 대상. 우클릭이면 그 줄, 아니면 지금 고른 것
  target: Selection | null;
  aaBody: string | null;                    // 대상이 AA이고 본문을 알고 있을 때
  activeTabId: string | null;
}
export interface Action {
  id: ActionId; labelKey: MessageKey;
  shortcut?: string;                        // "Mod+Shift+C" 형식. Mod는 macOS에서 Cmd, 그 밖에서 Ctrl
  menu: "file" | "edit" | "view" | "repo";
  enabled(ctx: ActionContext): boolean;
  run(ctx: ActionContext): void | Promise<void>;
}
export const ACTIONS: Action[];
export function contextMenuFor(kind: Selection["kind"]): ActionId[];   // 그 종류의 줄에서 보일 동작, 보일 순서대로
// actions/shortcuts.ts
export function matches(shortcut: string, e: KeyboardEvent, isMac: boolean): boolean;
export function formatShortcut(shortcut: string, isMac: boolean): string;   // "⇧⌘C" 또는 "Ctrl+Shift+C"
```

동작 목록:

| 동작 | 이름 | 단축키 | 메뉴 | 쓸 수 있는 조건 |
|---|---|---|---|---|
| `repo.add` | 저장소 주소 등록… | 없음 | 파일 | 항상 |
| `tab.close` | 탭 닫기 | `Mod+W` | 파일 | 열린 탭이 있다 |
| `aa.copyBody` | AA 본문 복사 | `Mod+Shift+C` | 편집 | 대상이 AA이고 본문을 안다 |
| `find.open` | 찾기 | `Mod+F` | 편집 | 항상 |
| `view.zoom100/150/200` | 배율 100% / 150% / 200% | 없음 | 보기 | 항상 (지금 배율에 체크 표시) |
| `view.toggleNav` | 탐색 패널 | 없음 | 보기 | 항상 |
| `view.toggleSide` | 속성 패널 | 없음 | 보기 | 항상 |
| `repo.refreshAll` | 모두 새로고침 | `F5` | 저장소 | 등록한 저장소가 있다 |
| `repo.refresh` | 이 저장소 새로고침 | 없음 | 저장소 | 대상이 있고 그 저장소가 새로고침 중이 아니다 |
| `repo.unsubscribe` | 구독 해제… | 없음 | 저장소 | 대상이 있다 |
| `item.open` | 열기 | 없음 | (우클릭 메뉴에만) | 대상이 있다 |

- 우클릭 메뉴: AA 줄과 판은 `item.open`, `aa.copyBody`. 묶음과 폴더 줄은 `item.open`, `repo.refresh`. 저장소 줄은 `item.open`, `repo.refresh`, `repo.unsubscribe`. 쓸 수 없는 항목은 꺼진 채로 보인다. 운영체제의 기본 우클릭 메뉴는 입력란 밖에서 막는다.
- `repo.unsubscribe`는 확인 대화상자를 거친다: "이 저장소의 구독을 해제합니다. 이 컴퓨터에 받아 둔 내용이 지워집니다." 해제하면 그 저장소의 탭을 닫고(`dropRepo`) 선택을 비운다.
- 메뉴 막대: macOS에서는 `nativeMenu.ts`가 `@tauri-apps/api/menu`로 시스템 메뉴를 만든다(`ACTIONS`에서 만들고, 쓸 수 있는지가 바뀌면 그 항목의 상태를 갱신한다). 그 밖의 운영체제와 브라우저(가짜 백엔드)에서는 창 안의 `MenuBar`를 보여 준다. 메뉴 이름은 파일, 편집, 보기, 저장소다. macOS인지는 `navigator.userAgent`로 본다.
- 단축키는 `window`의 `keydown` 하나로 처리한다. 초점이 입력란(`input`, `textarea`, `contenteditable`)에 있으면 `Mod+F`, `Mod+W`, `F5`만 처리하고 나머지는 글자에 대한 보통의 동작에 맡긴다. 웹뷰의 기본 새로고침(F5, `Mod+R`)은 막는다.

- [ ] **Step 1: 실패하는 시험을 쓴다**

```ts
// registry
// - ACTIONS의 id가 겹치지 않고, shortcut이 겹치지 않고, 모든 labelKey가 문구 파일에 있다.
// - "aa.copyBody".enabled({ target: AA, aaBody: null, … }) === false, aaBody가 있으면 true.
// - "aa.copyBody".run이 mock의 copyText를 그 본문으로 부른다.
// - "tab.close".enabled는 activeTabId가 null이면 false.
// - contextMenuFor("aa") === ["item.open", "aa.copyBody"], contextMenuFor("repo")에 "repo.unsubscribe"가 있다.
// shortcuts
// - matches("Mod+Shift+C", {key:"c", metaKey:true, shiftKey:true}, true) === true
// - matches("Mod+Shift+C", {key:"c", ctrlKey:true, shiftKey:true}, false) === true
// - matches("Mod+Shift+C", {key:"c", ctrlKey:true, shiftKey:true}, true) === false   // macOS에서 Ctrl은 아니다
// - matches("Mod+W", {key:"w", ctrlKey:true, shiftKey:true}, false) === false       // 더 눌린 보조 키가 있으면 아니다
// - matches("F5", {key:"F5"}, false) === true
// - formatShortcut("Mod+Shift+C", true) === "⇧⌘C",  formatShortcut("Mod+Shift+C", false) === "Ctrl+Shift+C"
// ContextMenu: 저장소 줄에서 우클릭하면 세 항목이 보이고, 새로고침 중인 저장소에서는 "이 저장소 새로고침"이 aria-disabled="true"다. Esc와 바깥 클릭으로 닫힌다.
// 단축키: 입력란에 초점이 있을 때 Mod+Shift+C는 동작을 부르지 않고, Mod+F는 부른다.
// 구독 해제: 확인을 누르면 mock의 repos에서 빠지고 그 저장소의 탭이 닫힌다. 취소하면 그대로다.
// MenuBar: "보기"를 열면 배율 세 항목이 있고 지금 배율에 aria-checked="true".
```

- [ ] **Step 2: 실패를 확인하고 구현한다.** 도구 띠의 버튼, 판의 "본문 복사", 패널의 "저장소 주소 등록" 버튼도 `ACTIONS`의 `run`을 부르도록 바꾼다.
- [ ] **Step 3: 통과를 확인한다.** `npm test`, `npm run build`, `cargo test --workspace`.
- [ ] **Step 4: 커밋한다.** `feat(app): 동작 정의, 메뉴 막대, 우클릭 메뉴, 단축키`

---

## 끝난 뒤

1. **화면 확인(브라우저).** `app/`에서 `npm run dev`로 띄우고 가짜 백엔드로 시안(`design/index.html`의 묶음 작업, 저장소, 처음 실행 화면)과 나란히 본다. 배율 세 단계에서 AA의 줄이 어긋나지 않는지, 1,000개 묶음의 스크롤이 매끄러운지 본다.
2. **실제 저장소 확인(앱).** `npm run tauri dev`로 켜서 아래를 차례로 한다. 자동 테스트가 닿지 못하는 부분이다.
   - `tunarider/aalib-poc-1`을 등록한다. 트리와 묶음이 보이고 본문 복사가 게시판에 붙여 넣어진다.
   - `tunarider/aalib-poc-empty`를 등록한다. "아직 내용이 없습니다"가 보인다.
   - 없는 주소(`tunarider/no-such-repo`)를 등록한다. "찾을 수 없거나 공개되어 있지 않습니다"가 보이고 목록에 남지 않는다.
   - AA 저장소가 아닌 공개 저장소(`tunaground/OpenChamchiJS`)를 등록한다. "AA 저장소가 아닙니다"가 보인다.
   - 인터넷을 끊고 앱을 다시 켠다. 내용이 보이고 새로고침 실패 표시만 나온다. 다시 잇고 F5를 누르면 표시가 사라진다.
   - 앱을 껐다 켠다. 고정한 탭, 패널 너비, 배율이 그대로다.
3. **문서.** `docs/poc-findings.md`의 "M1에서 다뤄야 할 것" 1번(권한 없는 올리기의 오류 구분)에 Task 1에서 한 것을 적는다. 위 2번에서 본 것을 "M1-2에서 확인한 것"으로 적는다. Windows에서는 확인하지 못했다고 적는다.

---

## 실행하며 바뀐 것 (2026-12-09)

계획대로 13개 작업을 마쳤다. 실행 중에 계획과 다르게 정한 것과, 알고도 남겨 둔 것을 적는다.

### 계획과 다르게 정한 것

1. `useUi`에 `flash`와 `setFlash(text)`를 더했다. 상태 막대에 3초 동안 보이는 문구("본문을 복사했습니다")의 자리다.
2. `library.json`의 `key`, `owner`, `name`은 믿지 않고 주소 읽기로 다시 검증해 경로를 만든다. 검증에 실패한 항목의 구독 해제는 디스크를 건드리지 않고 목록과 색인에서만 지운다.
3. AA 판은 `role="listitem"`과 `aria-current`, 묶음 화면의 목록은 `role="list"`다(계획은 `role="article"`과 `aria-selected`). 판은 위아래, Home, End, Enter로 고른다.
4. 읽은 묶음(`BundleView`)은 `useLibrary.bundles`에 둔다. 열린 탭이 없는 묶음은 비우고, 저장소의 내용이 바뀌면 활성 탭의 것만 남긴다.
5. 앱보다 형식이 새로운 저장소: 구독은 `needs_app_update` 오류로 거절하고, 이미 구독한 저장소는 직전 내용을 유지한 채 "앱을 업데이트하면…" 표시를 띄운다. 형식 번호의 비교는 `aa-app`에서 한다(`aa-format`의 `parse_manifest`는 번호를 보지 않는다). 계획 3에서 쓰는 쪽에도 같은 검사가 필요하다.
6. 열 수 없는 `index.sqlite`는 지우고 다시 만든다. 읽었지만 해석할 수 없는 `library.json`과 `settings.json`은 `.broken-<시각>`으로 옮기고 빈 값으로 시작한다.
7. 앱은 한 번만 실행된다(`tauri-plugin-single-instance`). 두 번째 실행은 기존 창을 앞으로 가져온다.
8. 가짜 백엔드는 개발 모드와 시험에서만 쓴다. 배포본을 Tauri 밖에서 열면 안내 화면이 나온다.
9. macOS 시스템 메뉴의 항목에는 단축키 표시가 없다. 단축키는 창의 `keydown` 하나가 처리하고, 시스템 메뉴에 가속키를 주면 두 번 실행되기 때문이다.
10. 범위를 벗어난 패널 너비는 가장 가까운 값이 아니라 기본값으로 되돌린다.
11. "끝난 뒤" 2번은 창을 조작할 수 없어 `crates/aa-app/tests/live.rs`(`#[ignore]`, 실제 GitHub 저장소를 읽기만 함)로 백엔드 경로를 확인했다. 창 안의 확인은 `docs/poc-findings.md`의 "M1-2에서 확인한 것"에 하지 않은 것으로 적었다.

### 알고 남겨 둔 것

- 글꼴의 라이선스 고지(`app/src/fonts/LICENSES.md`)를 배포본에 함께 싣는 일(계획 5).
- `index.sqlite`는 손상이 아닌 오류(권한, 디스크 가득 참)에서도 지우고 다시 만든다. 캐시라서 잃는 것은 없지만, 새 형식으로 넘어간 저장소가 있으면 그 저장소의 내용이 다시 채워지지 않는다.
- `library.json`을 옆으로 옮긴 뒤 `repos/`에 남은 폴더는 같은 주소를 다시 구독할 때에야 정리된다.
- 묶음 화면에서 초점이 있던 판이 스크롤로 화면 밖에 나가면 초점을 잃는다(Tab으로 되찾는다). 판에 초점이 있을 때 보조 키와 함께 누른 화살표, Home, End도 판 이동으로 처리한다. 간격 없이 연달아 들어온 화살표 입력은 일부가 빠진다.
- 탭을 바꾸면 그 탭의 스크롤 위치를 잃는다(설계 8.5절의 "제안").
- 활성이 아닌 묶음 탭의 AA를 고른 채 그 저장소가 새로고침되면, 그 탭을 다시 열 때까지 속성 패널이 "불러오는 중…"이다.
- 트리 안의 구분선과 안내 줄은 ARIA상 `tree`의 자식으로 맞지 않는다. 탭에 `aria-controls`가 없다.
- `internal()` 같은 작은 도우미가 여러 곳에 겹쳐 있다. 가짜 백엔드의 코드가 배포 묶음에 들어간다(실행되지는 않는다).
- 원격에서 지워진 브랜치가 받아 둔 저장소에 남는다. `ssh://` 주소를 받지 않는다.
- 워크플로 파일 이름이 아직 `poc-build.yml`이다. Windows에서는 아무것도 확인하지 않았다.
