# AA 서고 M1-3 이 컴퓨터의 저장소와 편집 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 로그인 없이 이 컴퓨터에 내 저장소를 만들고, 폴더와 묶음과 AA를 만들고 고치고 지우며, 실행 취소와 저장 지점을 쓸 수 있게 한다. 인터넷은 쓰지 않는다.

**Architecture:** 고친 내용은 받아 둔 bare 저장소 안의 로컬 전용 ref(`refs/aalib/draft`)에 커밋 하나로 둔다. 편집 한 번은 "지금 상태를 읽고, 건드린 파일만 바꿔, 새 커밋을 만들고, ref를 옮기고, 색인을 맞추는" 한 동작이다. 실행 취소는 앞선 커밋으로 ref를 되돌리는 것이라 따로 기록할 것이 없다. 화면은 편집을 명령 하나(`edit`)에 값(`EditOp`)을 실어 보내고, 끝나면 그 저장소의 화면을 다시 읽는다.

**Tech Stack:** 기존 크레이트(`aa-format`, `aa-git`, `aa-index`, `aa-merge`, `aa-app`)와 화면(React 19, zustand, `@tanstack/react-virtual`). 새 의존성: `aa-app`에 `aa-merge`. 그 밖에는 없다.

**Spec:** `docs/superpowers/specs/2026-12-09-aa-library-design.md` (5절, 6.1절, 7.1절, 7.3절, 8.2.1절, 8.3절, 8.4절의 메뉴, 8.5절의 탭·제자리 편집·이력 패널 "게시 전"·단축키). 앞 계획이 남긴 것: `docs/superpowers/plans/2026-12-09-m1-2-subscribe-and-view.md`의 "실행하며 바뀐 것".

## 이 계획의 범위

M1-2의 머리말에서 "계획 3"이라 부른 것(내 저장소 전부)은 한 계획으로 쓰기에 너무 커서 셋으로 나눴다. M1의 계획은 이제 일곱이다.

1. 형식 보강, 병합 엔진, 색인 (끝남)
2. 구독해서 보기 (끝남)
3. **이 컴퓨터의 저장소와 편집 (이 계획)**
4. 옮기기와 가져오기: 끌어 놓기, 앱 안 복사·잘라내기·붙여넣기, 담기, MLT 가져오기와 내보내기, 이력 화면과 되돌리기
5. 로그인과 게시: 기기 인증, 첫 게시, 원격이 앞섰을 때 합치기, 내 저장소의 새로고침, 내 저장소와 구독의 분류
6. 관리하는 저장소와 제안, 검토
7. 배포와 자동 업데이트

편집을 인터넷 없는 범위에서 먼저 끝내는 이유: 쓰기 경로(초안 ref, 건드린 파일만 쓰기, 색인 맞추기, 실행 취소)와 편집 화면을 네트워크 오류와 섞지 않고 확정할 수 있고, 끝나면 직접 써 볼 수 있다. 게시(계획 5)는 여기서 만든 저장 지점을 원격에 올리는 일만 더한다.

이 계획에서 만들지 않는 것: 로그인, 게시, 내 저장소의 원격 새로고침, 끌어 놓기, 순서 바꾸기와 옮기기의 화면(백엔드 동작은 만든다), 앱 안 복사·붙여넣기, 담기, MLT, 이력 화면, 변경 하나만 되돌리기, 태그 입력, 설정 화면.

## 이 계획에서 정한 것

설계가 "제안"으로 남겼거나 말하지 않은 것, 만드는 사람에게 맡긴 것이다. 검토할 때 이 목록을 먼저 본다.

1. **로컬 저장소의 키는 `@local/<id>`, 폴더는 `repos/@local/<id>.git`이다.** 설계 6.1절은 `repos/local/<id>.git`이라 적었지만, GitHub 계정 `local`의 저장소와 폴더가 겹칠 수 있다. `@`는 GitHub 계정 이름에 쓸 수 없어 겹치지 않는다. `<id>`는 `aa_format::new_id()`다.
2. **저장된 상태는 `refs/heads/main`, 그 뒤에 고친 것은 `refs/aalib/draft`다.** 초안은 언제나 커밋 하나이고 부모는 `main`의 끝이다. 초안의 내용이 `main`과 같아지면 초안 ref를 지운다. 초안이 없으면 "저장 지점 이후 변경"이 없는 것이다.
3. **저장소를 만들면 매니페스트만 담은 첫 저장 지점이 생긴다.** `main`이 언제나 있게 해서 경우의 수를 줄인다.
4. **편집은 건드린 파일만 다시 쓴다.** 스냅샷 전체를 다시 쓰는 `commit_snapshot`은 편집에 쓰지 않는다. 묶음이 1,000개인 저장소에서 제목 한 글자를 고칠 때 파일 하나만 쓰여야 한다.
5. **실행 취소는 저장소마다 메모리에 둔 초안 커밋의 목록이다.** 최대 100단계. 앱을 끄면 사라진다(고친 내용 자체는 초안 ref에 남는다). 저장 지점을 만들면 그 저장소의 목록을 비운다. 입력란 안에서의 Ctrl+Z는 글자에 대한 보통의 동작이다.
6. **로그인 전의 작성자는 `AA 서고 <local@aalibrary.invalid>`다.** 첫 게시 때 계정 정보로 바꾸는 일은 계획 5가 한다(설계 7.3절).
7. **저장 지점의 설명은 화면이 만들어 넘긴다.** 사용자가 메모를 적었으면 메모, 아니면 변경 요약 문구("AA 3개 추가, 1개 수정")다. Rust는 문구를 만들지 않는다.
8. **태그는 보여 주기만 한다.** 설계 8.3절(MVP는 제목 입력까지)을 따른다. 8.5절의 "태그 입력란"은 태그 입력을 만드는 계획에서 연다.
9. **지우기 전에 묻는 것은 폴더, 묶음, 저장소다.** AA와 구획은 묻지 않고 지운다. 모두 실행 취소로 되살아난다(저장소 삭제는 예외).
10. **폴더를 지우면 그 안의 폴더와 묶음이 함께 지워진다.** 확인 창에 묶음과 AA의 수를 보여 준다.
11. **로컬 저장소를 지우면 폴더를 `trash/<id>-<유닉스 초>.git`으로 옮긴다.** 그 저장소는 세상에 이것 하나뿐이어서다. 휴지통을 비우는 화면은 만들지 않는다.
12. **이름과 제목의 규칙:** 앞뒤 공백을 떼고, 비어 있으면 거절한다(AA의 제목은 비우면 제목 없음이 된다). 줄바꿈과 제어 문자가 있으면 거절한다. 같은 폴더 안의 같은 이름은 허용한다.
13. **본문의 규칙:** CRLF와 CR을 LF로 바꾸는 것 말고는 손대지 않는다. 앞뒤 빈 줄과 줄 끝 공백도 그대로 둔다. 빈 본문을 허용한다.
14. **상태를 부르는 말:** 버튼은 "저장 지점 만들기", 표시는 "저장 지점 이후 변경 N건"이다. 편집은 그때그때 저장되므로 "저장하지 않은 변경"이라고 쓰지 않는다. 계획 5에서 게시한 저장소는 설계의 말("게시", "게시하지 않은 변경 N건")을 쓴다.
15. **탐색 패널은 "내 저장소"와 "구독" 두 묶음으로 나눠 보여 준다.** 비어 있는 묶음의 머리줄은 보이지 않는다.
16. **고칠 수 있는 묶음에서 Enter는 본문 편집을 연다.** 고르기는 위아래 키와 Space다. 고칠 수 없는 묶음에서는 지금처럼 Enter도 고르기다.
17. **형식이 앱보다 새로운 저장소는 고치지 못한다.** 매니페스트나 고치려는 묶음의 `format`이 `aa_format::FORMAT`보다 크면 `needs_app_update`로 거절한다(M1-2에서 넘어온 것).
18. **같은 저장소의 편집은 차례로 처리한다.** 기다리게 할 뿐 `busy` 오류를 내지 않는다.

계획 4로 넘기는 것: 순서 바꾸기와 옮기기의 화면(이 계획의 `MoveFolder`, `MoveBundle`, `MoveEntries`를 쓴다), 변경 하나를 저장된 모습으로 되돌리기, 탭마다 스크롤 위치 기억하기.

## Global Constraints

- 커밋 작성자: `tunarider <tunarider@tunaground.net>`. 개인 이메일은 커밋, 코드, 문서, 시험 데이터 어디에도 넣지 않는다.
- 응답과 문서는 한국어로 쓴다. 코드의 식별자는 영어, 주석은 한국어로 쓴다.
- 화면에 Git 용어가 드러나지 않는다. 문구 파일에 commit, branch, fork, PR, merge, push, pull, clone, ref, 커밋, 브랜치, 포크, 머지, 푸시, 클론을 쓰지 않는다. 쓰는 말은 저장소, 구독, 새로고침, 저장 지점, 실행 취소다.
- 화면에 보이는 문구는 `app/src/i18n/ko.ts`에서 키로 가져온다. 색 값은 `app/src/theme/tokens.css`에만 적는다.
- 색의 뜻: 파랑은 선택, 노랑은 저장 지점 이후에 바뀐 것, 빨강은 삭제와 오류. 이 계획에서 노랑을 처음 쓴다.
- AA 글꼴은 AA 판과 본문 입력란 안에서만 쓴다. 본문 입력란은 판과 같은 글꼴, 글자 크기, 줄 높이, 안쪽 여백이어야 한다(편집을 열고 닫을 때 글자가 움직이지 않는다).
- Rust에서 만드는 오류와 결과는 문구가 아니라 코드와 값을 담는다.
- 화면에 넘기는 값은 `aa-app`의 전용 타입이고 JSON 키는 camelCase다. 핵심 크레이트의 타입에 serde를 붙이지 않는다.
- 자동 테스트는 네트워크를 쓰지 않는다.
- 가짜 백엔드(`app/src/api/mock.ts`)는 실제 백엔드와 같은 결과를 내야 한다. 화면에 보이는 차이는 결함이다.
- 입력란에서 한글·일본어 입력기의 조합 중(`isComposing`)에 누른 Enter, Tab, Esc는 동작으로 처리하지 않는다.

## Review Focus

설계가 암시하지만 작업의 기본 시험만으로는 빠지기 쉬운 것이다. 각 줄의 시험은 괄호 안의 작업에 넣었다.

1. **고치던 중에 앱이 꺼진다.** 다시 켜면 고친 내용이 그대로 보이고, 실행 취소 목록만 비어 있다. (Task 4)
2. **큰 저장소에서의 편집.** 묶음 1,001개에 AA 101,000개인 저장소에서 제목 하나를 고쳐도 다른 묶음의 파일은 다시 쓰이지 않고 1초 안에 끝난다. (Task 3의 blob 비교, Task 4의 `#[ignore]` 규모 시험)
3. **본문의 공백.** 앞뒤 빈 줄, 줄 끝의 전각·반각 공백, 빈 본문, CRLF로 붙여 넣은 본문이 규칙 13대로 저장되고 다시 열었을 때 같다. (Task 3, Task 8)
4. **조합 중의 Enter.** 제목 입력란에서 한글을 조합하다 누른 Enter가 반쯤 쓴 글자로 반영하고 다음 AA로 넘어가지 않는다. (Task 8, Task 9)
5. **입력란이 열린 사이에 대상이 사라진다.** 본문을 고치던 AA가 실행 취소나 삭제로 없어진 뒤 반영하면, 앱이 멈추지 않고 안내가 뜨며 입력하던 글은 입력란에 남는다. 바꾼 것이 없는 채로 입력란을 닫으면 편집이 생기지 않는다(노란 표시가 켜지지 않는다). (Task 3, Task 8, Task 9)

---

## File Structure

```
crates/aa-git/src/snapshot.rs      + commit_changes, force_ref, delete_ref, tree_of        (Task 1)
crates/aa-app/src/
  local.rs      로컬 저장소 만들기와 지우기, 작업 중인 커밋 찾기                          (Task 2)
  edit.rs       EditOp와 그 적용(건드린 파일 목록을 만든다)                                (Task 3)
  draft.rs      초안 ref 옮기기, 실행 취소 목록, 저장 지점                                  (Task 4)
  pending.rs    저장 지점 이후 변경의 계산과 화면용 값                                      (Task 4)
  registry.rs, view.rs, error.rs, library.rs   종류 Local, 새 오류, 새 메서드              (Task 2~4)
app/src-tauri/src/lib.rs           명령 7개                                                 (Task 5)
app/src/
  api/{types,tauri,mock}.ts        새 타입과 명령, 가짜 구현                                 (Task 5)
  state/edits.ts                   편집 보내기, 변경 목록, 실행 취소                         (Task 6)
  nav/{treeModel,Tree,NavPanel}    두 묶음, 줄에서 이름 고치기, NewRepoDialog               (Task 7)
  bench/{BundleTab,BodyEditor}     본문 편집, AA와 구획 더하기, 지우기                       (Task 8)
  side/{Properties,PendingPanel}   제목 입력, 변경 목록                                      (Task 9)
  shell/{OptionsBar,SavePointDialog}, actions/registry.ts, bench/Tabs.tsx                    (Task 10)
```

---

### Task 1: 건드린 파일만 바꾸는 커밋 (`aa-git`)

**Files:**
- Modify: `crates/aa-git/src/snapshot.rs`
- Test: `crates/aa-git/src/snapshot.rs`의 `#[cfg(test)]`

**Interfaces:**
- Produces:

```rust
/// 저장소 형식의 파일 하나에 대한 변경. path는 MANIFEST_PATH, FOLDERS_PATH, bundle_path(id) 중 하나다.
pub enum FileChange { Put { path: String, text: String }, Remove { path: String } }

impl Store {
    /// base의 트리에 changes를 적용한 트리로 커밋 객체를 만든다. ref는 건드리지 않는다.
    /// changes에 없는 파일은 AA 저장소의 것이 아니어도 그대로 남는다.
    /// 허용하지 않는 path면 GitError::Format(FormatError::BadId …)가 아니라 새 변형 GitError::BadPath { path }.
    pub fn commit_changes(&self, base: Oid, parents: &[Oid], changes: &[FileChange],
                          sig: &Signature, message: &str) -> Result<Oid, GitError>;
    /// ref를 target으로 옮긴다(없으면 만든다). 지금 값을 따지지 않는다.
    pub fn force_ref(&self, refname: &str, target: Oid) -> Result<(), GitError>;
    /// ref를 지운다. 없으면 Ok.
    pub fn delete_ref(&self, refname: &str) -> Result<(), GitError>;
    pub fn tree_of(&self, commit: Oid) -> Result<Oid, GitError>;
    /// 커밋의 설명과 만든 시각(유닉스 초).
    pub fn message(&self, commit: Oid) -> Result<String, GitError>;
    pub fn time(&self, commit: Oid) -> Result<i64, GitError>;
}
```

- [ ] **Step 1: 실패하는 시험을 쓴다.**

```rust
// commit_changes_touches_only_named_files
//   base: 매니페스트, 폴더 1개, 묶음 a·b, 그리고 commit_raw_files로 넣은 README.md.
//   changes: Put bundles/a.jsonl(내용 바꿈). → 새 커밋에서 b의 blob ID, folders의 blob ID, README.md의 blob ID가 base와 같다.
//   a의 blob ID만 다르다. bundle_blobs(새 커밋)의 길이는 2.
// commit_changes_adds_and_removes_bundles
//   Put bundles/c.jsonl, Remove bundles/a.jsonl → bundle_blobs의 이름은 ["b","c"].
// commit_changes_creates_bundles_dir_when_missing   (base에 bundles/가 없을 때 Put)
// commit_changes_removing_missing_file_is_ok
// commit_changes_rejects_other_paths                 ("README.md", "bundles/../x", "bundles/a.txt" → BadPath)
// commit_changes_with_no_changes_keeps_tree          (tree_of(새) == tree_of(base))
// commit_changes_does_not_move_refs                  (tip("refs/heads/main") 그대로)
// force_ref_moves_backwards / delete_ref_twice_is_ok / message_and_time_round_trip
```

- [ ] **Step 2: 실패를 확인한다.** `cargo test -p aa-git commit_changes` → 컴파일 오류.
- [ ] **Step 3: 구현한다.** 루트 트리와 `bundles/` 트리를 `treebuilder(Some(old))`로 열어 해당 항목만 넣고 뺀다.
- [ ] **Step 4: 통과를 확인한다.** `cargo test -p aa-git`, `cargo clippy -p aa-git -- -D warnings`.
- [ ] **Step 5: 커밋한다.** `feat(aa-git): 건드린 파일만 바꾸는 커밋과 ref 옮기기`

---

### Task 2: 이 컴퓨터의 저장소 만들기와 지우기 (`aa-app`)

**Files:**
- Create: `crates/aa-app/src/local.rs`
- Modify: `crates/aa-app/src/{registry,view,error,library,lib}.rs`, `crates/aa-app/Cargo.toml`
- Test: `crates/aa-app/tests/local.rs`

**Interfaces:**
- Consumes: Task 1의 `force_ref`.
- Produces:

```rust
pub enum RepoKind { Subscription, Local }                 // JSON: "subscription" | "local"
pub const MAIN_REF: &str = "refs/heads/main";
pub const DRAFT_REF: &str = "refs/aalib/draft";
pub const LOCAL_OWNER: &str = "@local";
pub fn local_signature() -> aa_git::Signature;            // AA 서고 <local@aalibrary.invalid>

impl Library {
    /// 제목은 규칙 12로 다듬는다. 키는 "@local/<id>".
    pub fn create_local(&self, title: &str) -> Result<RepoInfo, AppError>;
    /// 폴더를 trash/<id>-<초>.git으로 옮기고 목록과 색인에서 뺀다. 구독이면 ReadOnly.
    pub fn delete_local(&self, key: &str) -> Result<(), AppError>;
}
// RepoInfo에 더한다: pub dirty: bool   (초안 ref가 있으면 true. 구독은 언제나 false)
// AppError에 더한다: ReadOnly { key }, InvalidName
// crate 안에서 쓰는 것: fn working_commit(store: &Store) -> Result<Option<Oid>, AppError>  (초안이 있으면 초안, 없으면 main)
```

정해 둔 동작:

- `create_local`: `repos/@local/<id>.git`을 `init_bare`로 만들고, `Manifest::new(title)`과 빈 `folders.jsonl`을 담은 커밋을 `MAIN_REF`에 만든다. 설명은 `"init"`이다(이력 화면은 계획 4에서 부모 없는 첫 기록을 "저장소 만듦"으로 보여 준다). HEAD는 `MAIN_REF`. 목록에 `owner = "@local"`, `name = <id>`, `kind = Local`로 넣고 색인을 맞춘다. 도중에 실패하면 폴더와 목록에 아무것도 남기지 않는다.
- `parse_address`는 `@`로 시작하는 주소를 지금처럼 `BadAddress`로 거절한다(로컬 저장소를 주소로 구독할 수 없다). `registry`가 항목을 다시 검증할 때는 `Local`이면 `owner == "@local"`이고 `name`이 `is_valid_id`인지 본다.
- `refresh(local)`: 네트워크를 쓰지 않고 `RefreshOutcome { changed: false }`. `refreshed_at`과 `last_error`를 건드리지 않는다.
- `unsubscribe(local)`: `ReadOnly { key }`를 돌려주고 아무것도 지우지 않는다. 로컬 저장소는 `delete_local`로만 지운다.
- 앱을 열 때의 재색인과 `bundle()`은 `working_commit`을 쓴다. 구독에는 초안이 없으므로 동작이 바뀌지 않는다.
- `repos()`의 순서: 등록한 순서 그대로(묶음 나누기는 화면이 한다).

- [ ] **Step 1: 실패하는 시험을 쓴다.**

```rust
// create_local_makes_an_empty_repo
//   info.kind == Local, info.key가 "@local/"로 시작하고 뒤 10자가 is_valid_id, info.title == "내 AA", !info.dirty, info.empty == false
//   data_dir/repos/@local/<id>.git 이 있다. children(key, None)은 폴더 0, 묶음 0.
// create_local_trims_and_validates_title      ("  내 AA  " → "내 AA";  "" / "   " / "a\nb" → InvalidName, 폴더가 생기지 않는다)
// local_repo_survives_reopen                  (Library를 다시 열면 repos()에 있고 kind가 Local)
// refresh_local_is_a_noop_without_network     (RemoteResolver가 불리면 panic하게 해 둔다)
// unsubscribe_local_is_refused                (ReadOnly, 폴더 그대로)
// delete_local_moves_folder_to_trash          (repos/@local/<id>.git 없음, trash/ 아래에 "<id>-"로 시작하는 폴더 1개, repos()에서 빠짐, 색인 행 없음)
// delete_local_on_subscription_is_read_only
// subscribe_rejects_local_looking_address     ("@local/abcdefghij" → BadAddress)
// tampered_local_entry_is_rejected            (library.json의 name을 "../x"로 고치면 그 항목은 읽을 때 버려진다. M1-2의 검증과 같은 방식)
```

- [ ] **Step 2: 실패를 확인한다.** `cargo test -p aa-app --test local`
- [ ] **Step 3: 구현한다.** `Cargo.toml`에 `aa-merge`를 더한다(Task 4가 쓴다).
- [ ] **Step 4: 통과를 확인한다.** `cargo test -p aa-app`, clippy.
- [ ] **Step 5: 커밋한다.** `feat(aa-app): 이 컴퓨터의 저장소 만들기와 지우기`

---

### Task 3: 편집 동작 (`aa-app`)

**Files:**
- Create: `crates/aa-app/src/edit.rs`
- Modify: `crates/aa-app/src/{error,library,lib}.rs`
- Test: `crates/aa-app/tests/edit.rs`

**Interfaces:**
- Consumes: Task 1의 `FileChange`, `commit_changes`, `force_ref`; Task 2의 `working_commit`, `local_signature`, `DRAFT_REF`.
- Produces:

```rust
#[derive(Deserialize)] #[serde(tag = "op", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub enum EditOp {
    SetRepoTitle   { title: String },
    CreateFolder   { parent: Option<String>, name: String },
    RenameFolder   { id: String, name: String },
    MoveFolder     { id: String, parent: Option<String> },
    DeleteFolder   { id: String },
    CreateBundle   { parent: Option<String>, title: String },
    RenameBundle   { id: String, title: String },
    MoveBundle     { id: String, parent: Option<String> },
    DeleteBundle   { id: String },
    AddAa          { bundle: String, after: Option<String>, title: Option<String>, body: String },
    AddSection     { bundle: String, after: Option<String>, title: String },
    SetEntryTitle  { bundle: String, id: String, title: Option<String> },
    SetBody        { bundle: String, id: String, body: String },
    DeleteEntries  { bundle: String, ids: Vec<String> },
    /// ids를 지금의 순서대로 to의 before 앞(None이면 맨 끝)에 놓는다. from == to면 순서 바꾸기다.
    MoveEntries    { from: String, ids: Vec<String>, to: String, before: Option<String> },
}

#[derive(Serialize)] #[serde(rename_all = "camelCase")]
pub struct EditOutcome {
    /// 새로 만든 폴더, 묶음, 항목의 ID.
    pub created: Option<String>,
    /// 실제로 무언가 바뀌었으면 true. false면 커밋도 실행 취소 단계도 생기지 않았다.
    pub changed: bool,
    pub dirty: bool,
    pub can_undo: bool,
    pub can_redo: bool,
}

impl Library { pub fn edit(&self, key: &str, op: EditOp) -> Result<EditOutcome, AppError>; }

// AppError에 더한다:
//   UnknownFolder { key, folder }, UnknownEntry { key, bundle, entry }, FolderCycle
// (UnknownBundle, ReadOnly, InvalidName, NeedsAppUpdate는 이미 있다)
```

이 작업에서 `can_undo`와 `can_redo`는 언제나 `false`다(Task 4가 채운다). `edit` 안의 흐름은 다음과 같고, Task 4가 3번을 고친다.

1. 저장소가 `Local`이 아니면 `ReadOnly`. 매니페스트의 `format`이 높으면 `NeedsAppUpdate`.
2. 작업 중인 커밋에서 필요한 파일만 읽어 동작을 적용하고 `Vec<FileChange>`를 얻는다. 비어 있으면 `changed: false`로 끝낸다.
3. `commit_changes(작업 커밋, [main의 끝], …)`로 커밋을 만들고 `force_ref(DRAFT_REF, 새 커밋)`.
4. 색인을 새 커밋에 맞춘다. 색인이 실패하면 ref를 3 이전으로 되돌리고 오류를 돌려준다.

동작별 규칙(설계 5절, 8.4절, 이 계획의 규칙 10, 12, 13):

- 새 ID는 `new_id()`다. 그 저장소에 이미 있는 ID면 다시 뽑는다.
- `CreateFolder`, `CreateBundle`, `MoveFolder`, `MoveBundle`의 `parent`가 없는 폴더면 `UnknownFolder`. `MoveFolder`가 자기 자신이나 자기 하위로 가면 `FolderCycle`.
- `CreateBundle`은 `format: FORMAT`, 태그 없음, `source` 없음, 항목 없음인 파일을 만든다.
- `DeleteFolder`는 하위 폴더 전부와 그 안의 묶음 파일 전부를 지운다. `DeleteBundle`은 파일을 지운다.
- `AddAa`, `AddSection`의 `after`가 그 묶음에 없으면 `UnknownEntry`. `None`이면 맨 끝.
- `SetEntryTitle`: AA는 `None`이나 다듬은 뒤 빈 문자열이면 제목을 없앤다. 구획은 비면 `InvalidName`.
- `SetBody`를 구획에 하면 `UnknownEntry`.
- `DeleteEntries`, `MoveEntries`의 `ids` 가운데 하나라도 없으면 아무것도 바꾸지 않고 `UnknownEntry`. 빈 `ids`는 `changed: false`.
- `MoveEntries`에서 `before`가 `ids`에 들어 있으면 `ids`를 뺀 목록에서 그다음 항목 앞이 놓을 자리다. 옮겨도 ID는 그대로다.
- 값이 지금과 같으면(같은 제목으로 이름 바꾸기, 같은 본문) `changed: false`다.
- 묶음의 `extra`, 항목의 `extra`(`meta_*`와 모르는 키), 태그는 어떤 동작에서도 사라지지 않는다.
- 고치려는 묶음의 `format`이 높으면 `NeedsAppUpdate`.

- [ ] **Step 1: 실패하는 시험을 쓴다.** 도우미 `fn lib_with_local() -> (TempDir, Library, String /*key*/)`와, 결과를 읽는 데는 `Library::children`, `items`, `bundle`만 쓴다(화면이 보는 길로 확인한다).

```rust
// 폴더와 묶음
//   create_folder_at_top_and_nested            created가 Some, children에 보인다, info.dirty == true
//   create_folder_under_missing_parent         UnknownFolder, dirty 아님
//   rename_folder / rename_folder_to_same_name_changes_nothing (changed == false, dirty == false)
//   move_folder_into_own_child_is_cycle        FolderCycle
//   delete_folder_removes_everything_under_it  폴더 a 안에 폴더 b, b 안에 묶음 2개 → DeleteFolder(a) 뒤 children(None)이 비고 bundle(key, 묶음)은 UnknownBundle
//   create_bundle_then_rename_then_move_then_delete
//   set_repo_title                              repos()의 title이 바뀐다
// 항목
//   add_aa_at_end_and_after                     순서: [x] → AddAa(after None) → [x, n1] → AddAa(after x) → [x, n2, n1]
//   add_aa_after_missing_entry                  UnknownEntry
//   add_section_and_rename / empty_section_title_is_invalid
//   set_entry_title_none_and_blank_clear_title  Some("  ") → 제목 없음
//   set_body_normalizes_only_line_endings       "\r\n　a  \r\n\r\n" → "\n　a  \n\n" 그대로(앞뒤 빈 줄, 전각 공백, 줄 끝 공백 유지)
//   set_body_empty_is_allowed
//   set_body_same_value_changes_nothing
//   set_body_on_section_is_unknown_entry
//   delete_entries_all_or_nothing               ids 중 하나가 없으면 UnknownEntry이고 나머지도 남아 있다
//   move_entries_reorders_within_bundle         [a,b,c,d]에서 ids [a,c], before d → [b,a,c,d];  ids [b,c], before c → [a,b,c,d](changed == false);  before None → 맨 끝
//   move_entries_to_other_bundle_keeps_ids
// 보존
//   edits_preserve_unknown_keys_and_tags        meta_x, 모르는 키, 태그가 있는 AA의 제목과 본문을 고친 뒤 파일을 직접 읽어 그대로인지 본다
//   edit_touches_only_one_bundle_file           묶음 3개 중 하나의 제목을 고친 뒤 나머지 둘과 folders.jsonl의 blob ID가 같다
// 거절
//   edit_on_subscription_is_read_only           file:// 원격을 구독한 저장소에 AddAa → ReadOnly, 초안 ref가 생기지 않는다
//   edit_on_newer_format_repo_needs_app_update  매니페스트 format을 FORMAT+1로 쓴 로컬 저장소
//   edit_on_newer_format_bundle_needs_app_update
//   invalid_names                               "", "   ", "a\nb", "a\u{0007}b" → InvalidName (폴더, 묶음, 구획, 저장소 제목)
//   failed_edit_leaves_everything_unchanged     UnknownEntry를 낸 뒤 작업 커밋의 Oid가 그대로다
// 직렬화
//   edit_op_json_shape                          {"op":"add_aa","bundle":"b","after":null,"title":null,"body":"x"}가 AddAa로 읽힌다
//                                               {"op":"move_entries","from":"a","ids":["x"],"to":"b","before":null}
```

- [ ] **Step 2: 실패를 확인한다.** `cargo test -p aa-app --test edit`
- [ ] **Step 3: 구현한다.** 동작의 적용은 파일 입출력 없이 시험할 수 있게 `fn apply(op, &mut Working) -> Result<Option<String>, AppError>` 같은 순수 함수로 두고, `Working`은 읽은 폴더 목록과 묶음들, 건드렸다는 표시를 든다.
- [ ] **Step 4: 통과를 확인한다.** `cargo test -p aa-app`, clippy.
- [ ] **Step 5: 커밋한다.** `feat(aa-app): 폴더, 묶음, AA의 편집 동작`

---

### Task 4: 실행 취소, 변경 목록, 저장 지점 (`aa-app`)

**Files:**
- Create: `crates/aa-app/src/draft.rs`, `crates/aa-app/src/pending.rs`
- Modify: `crates/aa-app/src/{library,lib,view}.rs`
- Test: `crates/aa-app/tests/draft.rs`, `crates/aa-app/tests/scale.rs`(`#[ignore]`)

**Interfaces:**
- Consumes: Task 3의 `edit` 흐름, `aa_merge::{diff, summarize, Change}`.
- Produces:

```rust
impl Library {
    pub fn undo(&self, key: &str) -> Result<EditOutcome, AppError>;   // 할 것이 없으면 changed: false
    pub fn redo(&self, key: &str) -> Result<EditOutcome, AppError>;
    pub fn pending(&self, key: &str) -> Result<PendingView, AppError>;
    /// 초안을 main의 새 커밋으로 만든다. message는 다듬은 뒤 비어 있으면 InvalidName.
    /// 바뀐 것이 없으면 아무것도 하지 않고 false.
    pub fn save_point(&self, key: &str, message: &str) -> Result<bool, AppError>;
}

#[derive(Serialize)] #[serde(rename_all = "camelCase")]
pub struct PendingView {
    pub summary: SummaryView,          // aa_merge::Summary의 필드를 camelCase로 그대로
    pub changes: Vec<ChangeView>,
    /// 내용이나 메타가 바뀐 묶음의 ID(새로 만든 것 포함, 지운 것 제외). 탭의 노란 점에 쓴다.
    pub bundles: Vec<String>,
    pub can_undo: bool,
    pub can_redo: bool,
}

#[derive(Serialize)] #[serde(tag = "kind", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub enum ChangeView {
    RepoModified,
    FolderAdded { id: String, name: String },   FolderRemoved { id: String, name: String },   FolderModified { id: String, name: String },
    BundleAdded { id: String, title: String },  BundleRemoved { id: String, title: String },  BundleModified { id: String, title: String },
    BundleReordered { id: String, title: String },
    /// label은 제목, 없으면 본문의 첫 줄(비어 있지 않은 첫 줄). section이면 구획이다.
    ItemAdded    { bundle_id: String, id: String, label: String, section: bool },
    ItemRemoved  { bundle_id: String, id: String, label: String, section: bool },   // bundle_id는 지워지기 전의 묶음
    ItemModified { bundle_id: String, id: String, label: String, section: bool },
    ItemMoved    { bundle_id: String, id: String, label: String, section: bool },   // bundle_id는 옮겨 간 묶음
}
```

정해 둔 동작:

- 실행 취소 목록은 `Library` 안에 저장소 키별로 둔다. 한 단계는 "그때의 초안"(`Option<Oid>`, 초안이 없던 상태는 `None`)이다. `edit`이 `changed: true`로 끝날 때마다 직전 상태를 넣고 다시 실행 목록을 비운다. 100단계를 넘으면 가장 오래된 것을 버린다.
- `undo`는 초안 ref를 직전 상태로 옮기고(`None`이면 지우고) 색인을 맞춘다. `redo`는 그 반대다.
- `edit`과 `undo`, `redo` 모두, 옮긴 뒤 초안의 트리가 `main`의 트리와 같으면 초안 ref를 지운다(`dirty: false`).
- `pending`: `main`과 작업 커밋에서 blob ID가 다른 파일만 읽어 양쪽의 부분 스냅샷을 만들고 `aa_merge::diff`에 넣는다. 바뀌지 않은 묶음은 읽지 않는다. 초안이 없으면 빈 값이다. 순서는 `diff`가 주는 순서 그대로다.
- `save_point`: 작업 커밋의 트리 그대로 `main`의 끝을 부모로 하는 커밋을 만들어 `MAIN_REF`를 옮기고, 초안 ref를 지우고, 그 저장소의 실행 취소 목록을 비운다. 작성자는 `local_signature()`. 색인은 새 커밋으로 `sync`한다(파일이 같아 다시 읽는 묶음이 없다).
- `delete_local`은 그 저장소의 실행 취소 목록도 버린다.
- 구독에 대한 `undo`, `redo`, `save_point`는 `ReadOnly`. `pending`은 빈 값.

- [ ] **Step 1: 실패하는 시험을 쓴다.**

```rust
// undo_redo_walks_through_edits
//   AddAa(x) → AddAa(y) → undo → 항목 [x], can_undo && can_redo → undo → 항목 [], dirty == false, can_undo == false
//   → redo → [x] → SetBody(x) → can_redo == false
// undo_with_nothing_to_undo_changes_nothing
// editing_back_to_saved_state_clears_dirty      제목을 바꿨다가 원래대로 바꾸면 dirty == false이고 pending().changes가 빈다
// undo_limit_is_100                             편집 105번 뒤 undo를 100번까지만 할 수 있다
// pending_lists_changes
//   저장 지점 뒤에: 폴더 1개 만들기, 묶음 1개 만들기, 기존 묶음에 AA 2개 더하기와 1개 고치기와 1개 지우기, 구획 1개 더하기
//   → summary.aaAdded == 2, aaModified == 1, aaRemoved == 1, foldersAdded == 1, bundlesAdded == 1, sectionsChanged == 1
//   → changes에 ItemAdded{label: 제목 없는 AA는 본문 첫 줄}, ItemRemoved{label: 지워지기 전의 제목}
//   → bundles == [기존 묶음, 새 묶음] (ID 오름차순)
// pending_mentions_only_changed_bundles         묶음 50개 중 1개만 고친 뒤 changes와 bundles가 그 1개만 말한다(읽는 양은 규모 시험이 잰다)
// pending_json_shape                            {"kind":"item_added","bundleId":"…","id":"…","label":"…","section":false}
// save_point_moves_main_and_clears_draft
//   편집 2번 → save_point("AA 2개 추가") == true → dirty == false, pending 빔, can_undo == false,
//   store.message(main의 끝) == "AA 2개 추가", parents(main의 끝) == [이전 main], author == local_signature()
// save_point_without_changes_returns_false      main의 끝이 그대로다
// save_point_blank_message_is_invalid
// draft_survives_reopen                         편집 뒤 Library를 버리고 다시 열면 bundle()에 고친 내용이 있고 dirty == true, can_undo == false (Review Focus 1)
// search_finds_draft_content                    AA 제목을 "초안제목"으로 고친 뒤 search("초안제목")이 1건, undo 뒤 0건
// ops_on_subscription_are_read_only
// concurrent_edits_are_serialized               스레드 8개가 같은 묶음에 AddAa를 10번씩 → 항목 80개, 오류 없음 (규칙 18)
//
// tests/scale.rs  #[ignore]
//   edit_in_large_repo: 묶음 1,001개에 AA 101,000개(aa-index/tests/scale.rs의 만들기를 옮겨 쓴다)인 로컬 저장소에서
//   SetEntryTitle 한 번, pending 한 번, undo 한 번, save_point 한 번을 각각 재서 출력하고, 각각 1초 미만인지 본다 (Review Focus 2)
```

- [ ] **Step 2: 실패를 확인한다.** `cargo test -p aa-app --test draft`
- [ ] **Step 3: 구현한다.**
- [ ] **Step 4: 통과를 확인한다.** `cargo test --workspace`, clippy, 그리고 `cargo test -p aa-app --release --test scale -- --ignored --nocapture`를 한 번 돌려 네 수치를 보고에 적는다.
- [ ] **Step 5: 커밋한다.** `feat(aa-app): 실행 취소, 저장 지점 이후 변경, 저장 지점`

---

### Task 5: 명령과 화면 쪽 인터페이스, 가짜 백엔드

**Files:**
- Modify: `app/src-tauri/src/lib.rs`, `app/src/api/{types,tauri,mock,guard,errors}.ts`, `app/src/i18n/ko.ts`
- Test: `app/src-tauri/src/lib.rs`의 시험, `app/src/api/mock.test.ts`, `app/src/api/errors.test.ts`

**Interfaces:**
- Consumes: Task 2~4의 `Library` 메서드.
- Produces (`app/src/api/types.ts`):

```ts
export interface RepoInfo { /* 기존 */ kind: "subscription" | "local"; dirty: boolean }
export type EditOp =
  | { op: "set_repo_title"; title: string }
  | { op: "create_folder"; parent: string | null; name: string }
  | { op: "rename_folder"; id: string; name: string }
  | { op: "move_folder"; id: string; parent: string | null }
  | { op: "delete_folder"; id: string }
  | { op: "create_bundle"; parent: string | null; title: string }
  | { op: "rename_bundle"; id: string; title: string }
  | { op: "move_bundle"; id: string; parent: string | null }
  | { op: "delete_bundle"; id: string }
  | { op: "add_aa"; bundle: string; after: string | null; title: string | null; body: string }
  | { op: "add_section"; bundle: string; after: string | null; title: string }
  | { op: "set_entry_title"; bundle: string; id: string; title: string | null }
  | { op: "set_body"; bundle: string; id: string; body: string }
  | { op: "delete_entries"; bundle: string; ids: string[] }
  | { op: "move_entries"; from: string; ids: string[]; to: string; before: string | null };
export interface EditOutcome { created: string | null; changed: boolean; dirty: boolean; canUndo: boolean; canRedo: boolean }
export interface Summary { manifestModified: boolean; aaAdded: number; aaModified: number; aaRemoved: number; aaMoved: number;
  sectionsChanged: number; bundlesAdded: number; bundlesModified: number; bundlesRemoved: number;
  foldersAdded: number; foldersModified: number; foldersRemoved: number }
export type ChangeView = /* Task 4의 ChangeView를 그대로: kind는 snake_case, 필드는 camelCase */;
export interface PendingView { summary: Summary; changes: ChangeView[]; bundles: string[]; canUndo: boolean; canRedo: boolean }
// AppError에 더한다: read_only{key}, invalid_name, unknown_folder{key,folder}, unknown_entry{key,bundle,entry}, folder_cycle

export interface Api { /* 기존 */
  createLocal(title: string): Promise<RepoInfo>;
  deleteLocal(key: string): Promise<void>;
  edit(key: string, op: EditOp): Promise<EditOutcome>;
  undo(key: string): Promise<EditOutcome>;
  redo(key: string): Promise<EditOutcome>;
  pending(key: string): Promise<PendingView>;
  savePoint(key: string, message: string): Promise<boolean>;
}
```

Tauri 명령 이름은 `create_local`, `delete_local`, `edit`, `undo`, `redo`, `pending`, `save_point`이고 기존 명령처럼 `spawn_blocking`으로 `Library`를 부른다.

오류 문구(`ko.ts`): `read_only` "이 저장소는 고칠 수 없습니다", `invalid_name` "이름을 한 글자 이상 넣어 주세요. 줄바꿈은 쓸 수 없습니다", `unknown_folder` "그 폴더가 없어졌습니다", `unknown_entry` "그 항목이 없어졌습니다", `folder_cycle` "폴더를 자기 안으로 옮길 수 없습니다".

가짜 백엔드: 저장소마다 지금 상태, 저장된 상태, 실행 취소 목록을 메모리에 두고 Task 3과 Task 4의 규칙을 그대로 구현한다. 샘플 데이터에 로컬 저장소 하나(`@local/sample00001`, 제목 "내 AA")를 더한다. `pending`의 `changes`는 폴더, 묶음, 항목 순으로 만들고 항목의 옮김(`item_moved`)까지 구분한다.

- [ ] **Step 1: 실패하는 시험을 쓴다.** `mock.test.ts`는 Task 3과 Task 4의 시험 가운데 화면이 결과를 보는 것들을 같은 이름으로 옮긴다. 적어도 다음이다.

```ts
// create_local_trims_and_validates_title, unsubscribe_local_is_refused, delete_local
// create_folder_under_missing_parent → { code: "unknown_folder" }
// move_folder_into_own_child_is_cycle, delete_folder_removes_everything_under_it
// add_aa_at_end_and_after, set_entry_title_none_and_blank_clear_title
// set_body_normalizes_only_line_endings, set_body_same_value_changes_nothing (changed === false)
// delete_entries_all_or_nothing, move_entries_reorders_within_bundle (세 경우 모두)
// edit_on_subscription_is_read_only
// undo_redo_walks_through_edits, editing_back_to_saved_state_clears_dirty, undo_limit_is_100
// pending_lists_changes (summary의 수와 bundles), save_point_moves_main_and_clears_draft
// search_finds_draft_content
// 기존 시험: repos()의 모든 항목에 kind와 dirty가 있다
```

`lib.rs`: `edit` 명령이 `{"op":"add_aa",…}` JSON을 받아 `EditOutcome`을 돌려주는지, 구독 저장소면 `{"code":"read_only","key":…}`인지 본다.

- [ ] **Step 2: 실패를 확인한다.** `npm --prefix app test -- mock`, `cargo test -p aa-library-app`
- [ ] **Step 3: 구현한다.**
- [ ] **Step 4: 통과를 확인한다.** `npm --prefix app test`, `npm --prefix app run build`, `cargo test --workspace`.
- [ ] **Step 5: 커밋한다.** `feat(app): 편집 명령과 가짜 백엔드`

---

### Task 6: 편집 상태 (`state/edits.ts`)

**Files:**
- Create: `app/src/state/edits.ts`
- Modify: `app/src/state/{library,tabs}.ts`, `app/src/App.tsx`
- Test: `app/src/state/edits.test.ts`, `app/src/state/tabs.test.ts`

**Interfaces:**
- Consumes: Task 5의 `Api`.
- Produces:

```ts
export const isEditable = (repo: RepoInfo | undefined): boolean => repo?.kind === "local" && !repo.needsAppUpdate;
export interface EditsState {
  pending: Record<string, PendingView>;          // 저장소 키별. 로컬 저장소만 든다
  /** 편집을 보내고, 바뀌었으면 그 저장소의 화면을 다시 읽게 한다. 실패하면 flash로 알리고 오류를 다시 던진다. */
  apply(repoKey: string, op: EditOp): Promise<EditOutcome>;
  undo(repoKey: string): Promise<void>;
  redo(repoKey: string): Promise<void>;
  savePoint(repoKey: string, message: string): Promise<void>;
  createLocal(title: string): Promise<RepoInfo>;
  deleteLocal(repoKey: string): Promise<void>;
  /** 로컬 저장소 전부의 pending을 읽는다. 앱을 켤 때와 저장소 목록이 바뀔 때 부른다. */
  load(): Promise<void>;
}
export function createEditsStore(api?: Api): UseBoundStore<StoreApi<EditsState>>;
export const useEdits: ReturnType<typeof createEditsStore>;
/** 변경 요약을 문구로: "AA 3개 추가, 1개 수정". 바뀐 것이 없으면 "". */
export function summaryText(s: Summary): string;
```

정해 둔 동작:

- `apply`가 `changed: true`로 끝나면: `useLibrary`의 그 저장소 `version`을 올리고 저장소 목록을 다시 읽으며(기존 `reread`), `pending`을 다시 읽는다. `changed: false`면 아무것도 다시 읽지 않는다.
- `undo`, `redo`, `savePoint`도 같은 식으로 다시 읽는다.
- `useLibrary.refresh`와 `refreshAll`은 `kind === "local"`인 저장소를 건너뛴다(새로고침 중 표시가 뜨지 않는다).
- 묶음을 고치는 편집(`add_aa`, `add_section`, `set_entry_title`, `set_body`, `delete_entries`, `move_entries`)을 보내면 그 묶음의 탭을 고정한다(설계 8.5절: 고치기 시작하면 고정).
- `delete_bundle`, `delete_folder`가 성공하면 그 묶음이나 폴더를 가리키는 탭을 닫는다. `deleteLocal`은 기존 `dropRepo`를 쓴다. 실행 취소로 되살아나도 탭은 다시 열지 않는다.
- 고른 것(`useUi.selection`)이 편집 뒤 없어졌으면(지운 AA, 지운 묶음) 비운다.
- `summaryText`의 순서와 말: AA 추가·수정·삭제·이동, 구획, 묶음 추가·수정·삭제, 폴더 추가·수정·삭제, 저장소 정보. 0인 것은 뺀다. 예: `{aaAdded:3, aaModified:1}` → "AA 3개 추가, 1개 수정"; `{bundlesAdded:1, foldersRemoved:2}` → "묶음 1개 추가, 폴더 2개 삭제"; `{sectionsChanged:2}` → "구획 2개 변경"; `{manifestModified:true}` → "저장소 정보 변경".

- [ ] **Step 1: 실패하는 시험을 쓴다.**

```ts
// isEditable: local → true, subscription → false, needsAppUpdate인 local → false, undefined → false
// apply: 바뀐 편집 뒤 version[repoKey]가 1 오르고 pending[repoKey].changes.length가 1, repos의 dirty가 true
// apply: changed가 false면 version이 그대로다 (Review Focus 5)
// apply: 실패하면 flash에 오류 문구가 들어가고 promise가 reject된다. version은 그대로다
// apply(set_body): 미리보기 탭이던 그 묶음의 탭이 pinned가 된다
// apply(delete_bundle): 그 묶음의 탭이 닫히고, 그 안의 AA를 고르고 있었으면 selection이 null
// undo: 편집 → undo 뒤 pending[repoKey].changes가 비고 canUndo가 false, canRedo가 true
// savePoint: pending이 비고 repos의 dirty가 false
// refreshAll: 로컬 저장소에 대해 api.refresh를 부르지 않는다
// summaryText: 위의 네 예와, 모두 0이면 ""
```

- [ ] **Step 2~4:** 실패 확인, 구현, `npm --prefix app test`와 `npm --prefix app run build`.
- [ ] **Step 5: 커밋한다.** `feat(app): 편집 상태와 변경 요약`

---

### Task 7: 탐색 패널에서 만들고, 이름 바꾸고, 지우기

**Files:**
- Create: `app/src/nav/NewRepoDialog.tsx`, `app/src/nav/RenameInput.tsx`
- Modify: `app/src/nav/{treeModel,Tree,NavPanel,useTreeData}.ts(x)`, `app/src/actions/{registry,DialogHost}.tsx`, `app/src/state/ui.ts`, `app/src/i18n/ko.ts`
- Test: `app/src/nav/treeModel.test.ts`, `app/src/nav/Tree.test.tsx`, `app/src/actions/registry.test.ts`, `app/src/nav/NewRepoDialog.test.tsx`

**Interfaces:**
- Consumes: Task 6의 `useEdits`, `isEditable`.
- Produces:

```ts
// treeModel.ts: Row에 더한다
//   { kind: "group"; group: "mine" | "subscriptions" }
// flatten은 로컬 저장소를 "mine" 머리줄 아래에, 구독을 "subscriptions" 머리줄 아래에 놓는다. 비어 있는 쪽의 머리줄은 없다.
// state/ui.ts
//   renaming: Selection | null;  startRename(s: Selection): void;  stopRename(): void;
//   Dialog에 더한다: { kind: "newRepo" } | { kind: "confirmDelete"; target: Selection; folders: number; bundles: number; aas: number }
//                    | { kind: "confirmDeleteRepo"; repoKey: string }
// actions/registry.ts: ActionId에 더한다
//   "repo.new", "repo.delete", "folder.new", "bundle.new", "item.rename", "item.delete"
```

동작의 정의(이름, 단축키, 쓸 수 있는 조건):

| ID | 이름 | 단축키 | 쓸 수 있을 때 | 하는 일 |
|---|---|---|---|---|
| `repo.new` | 새 저장소 만들기 | | 언제나 | `newRepo` 대화상자 |
| `folder.new` | 새 폴더 | | 대상이 고칠 수 있는 저장소의 저장소·폴더·묶음 | 그 자리에 "새 폴더"를 만들고 곧바로 이름 고치기 |
| `bundle.new` | 새 묶음 | | 위와 같음 | "새 묶음"을 만들고 이름 고치기, 탭으로 연다 |
| `item.rename` | 이름 바꾸기 | F2 | 대상이 고칠 수 있는 저장소의 저장소·폴더·묶음 | 그 줄을 입력란으로 |
| `item.delete` | 삭제 | Delete (macOS는 Backspace도) | 대상이 고칠 수 있는 저장소의 폴더·묶음·AA | 폴더·묶음은 확인 창, AA는 바로 |
| `repo.delete` | 저장소 삭제 | | 대상이 로컬 저장소 | 확인 창 |

- 놓는 자리: 대상이 저장소면 최상위, 폴더면 그 안, 묶음이면 그 묶음이 있는 폴더다.
- 새로 만든 것의 부모 폴더는 펼친다.
- 우클릭 메뉴: 저장소 줄은 열기, 새 폴더, 새 묶음, 이름 바꾸기, (로컬이면) 저장소 삭제 / (구독이면) 새로고침, 구독 해제. 폴더 줄은 열기, 새 폴더, 새 묶음, 이름 바꾸기, 삭제. 묶음 줄도 같다. AA 줄은 열기, AA 본문 복사, 삭제. 구독 저장소에서는 쓸 수 없는 항목이 꺼진 채로 보인다(설계 8.4절).
- 메뉴 막대: "파일"에 새 저장소 만들기, 새 폴더, 새 묶음. "편집"에 이름 바꾸기, 삭제.
- 이름 고치기 입력란: 지금 이름이 전부 선택된 채로 열린다. Enter는 반영, Esc와 바깥 누르기는 버림(바깥 누르기는 반영이 아니다: 실수로 눌러 이름이 바뀌지 않게). 조합 중의 Enter는 무시한다. 반영이 실패하면 입력란을 닫지 않는다.
- 새 저장소 대화상자: 제목 입력란 하나("저장소 이름"), 안내 한 줄("이 컴퓨터에만 저장됩니다. 나중에 공개할 수 있습니다"), 만들기와 취소. 만들면 그 저장소를 펼치고 고른다.
- 삭제 확인 창의 문구: 폴더 "폴더 '{name}'과 그 안의 묶음 {bundles}개, AA {aas}개를 지웁니다", 묶음 "묶음 '{title}'과 AA {aas}개를 지웁니다". 둘 다 "실행 취소로 되돌릴 수 있습니다"를 덧붙인다. 저장소: "저장소 '{title}'을 이 컴퓨터에서 지웁니다. 되돌릴 수 없습니다"이고 버튼은 빨강이다.
- 폴더 안의 수는 `api.children`을 내려가며 센다(가짜와 실제가 같은 길을 쓴다).
- 저장소가 하나도 없을 때의 첫 화면에 "새 저장소 만들기"와 "저장소 주소 등록" 버튼을 나란히 둔다.

- [ ] **Step 1: 실패하는 시험을 쓴다.**

```ts
// treeModel: 로컬 1개와 구독 2개 → 줄의 순서가 group(mine), repo, group(subscriptions), repo, repo
// treeModel: 구독만 있으면 group(mine) 줄이 없다
// registry: 구독 저장소의 폴더가 대상이면 folder.new, item.rename, item.delete가 enabled === false
// registry: 로컬 저장소의 AA가 대상이면 item.delete는 true, item.rename은 false
// registry: contextMenuFor("repo")에 로컬이면 "repo.delete", 구독이면 "repo.unsubscribe"가 있다 (함수가 저장소 종류를 받게 고친다)
// Tree: 로컬 저장소 줄에서 folder.new를 실행하면 "새 폴더" 줄이 입력란으로 나타나고, "얼굴"을 치고 Enter를 누르면 줄 이름이 "얼굴"이다
// Tree: 이름 고치기에서 Esc를 누르면 이름이 그대로이고 편집이 보내지지 않는다
// Tree: 이름 고치기에서 isComposing인 Enter는 반영하지 않는다
// Tree: 빈 이름으로 Enter → 입력란이 남아 있고 flash에 invalid_name의 문구
// Tree: 묶음 2개가 든 폴더에서 item.delete → 확인 창에 "묶음 2개"가 보이고, 확인을 누르면 줄이 사라진다. 취소면 그대로다
// Tree: AA 줄에서 item.delete → 확인 창 없이 사라진다
// NewRepoDialog: 이름을 넣고 만들기 → 트리에 "내 저장소" 머리줄과 그 저장소가 보이고 고른 상태다
// NewRepoDialog: 빈 이름이면 만들기 버튼이 꺼져 있다
// App: 저장소가 없을 때 두 버튼이 보인다
```

- [ ] **Step 2~4:** 실패 확인, 구현, `npm --prefix app test`와 `npm --prefix app run build`.
- [ ] **Step 5: 커밋한다.** `feat(app): 탐색 패널에서 저장소, 폴더, 묶음 만들기와 이름 바꾸기, 삭제`

---

### Task 8: 묶음 화면에서 고치기

**Files:**
- Create: `app/src/bench/BodyEditor.tsx`, `app/src/bench/BodyEditor.module.css`
- Modify: `app/src/bench/BundleTab.tsx`, `app/src/aa/AaPlate.tsx`, `app/src/actions/registry.ts`, `app/src/shell/OptionsBar.tsx`, `app/src/i18n/ko.ts`
- Test: `app/src/bench/BodyEditor.test.tsx`, `app/src/bench/BundleTab.test.tsx`

**Interfaces:**
- Consumes: Task 6의 `useEdits`, `isEditable`; 기존 `AaPlate`, `aa/metrics`, `aa/fontSets`.
- Produces:

```ts
// BodyEditor: 판과 같은 글꼴·크기·줄 높이·여백의 textarea. 높이는 줄 수에 맞춰 늘어난다(최소 3줄).
export function BodyEditor(props: { initial: string; onCommit(body: string): Promise<void>; onCancel(): void }): JSX.Element;
// state/ui.ts: editingBody: { repoKey: string; bundleId: string; id: string } | null;  startBodyEdit(…): void;  stopBodyEdit(): void;
// ActionId에 더한다: "aa.new", "section.new", "aa.editBody"
```

| ID | 이름 | 단축키 | 쓸 수 있을 때 | 하는 일 |
|---|---|---|---|---|
| `aa.new` | AA 추가 | | 활성 탭이 고칠 수 있는 묶음 | 고른 AA 바로 뒤(없으면 맨 끝)에 빈 AA를 만들고 본문 편집을 연다 |
| `section.new` | 구획 추가 | | 위와 같음 | 고른 것 바로 뒤에 "새 구획"을 만들고 이름 고치기 |
| `aa.editBody` | 본문 편집 | Enter | 대상이 고칠 수 있는 저장소의 AA | 그 판을 입력 상태로 |

정해 둔 동작:

- 판을 두 번 누르거나 Enter를 누르면 그 판이 `BodyEditor`로 바뀐다. 한 번에 하나만 열린다. 다른 판을 열면 앞의 것은 반영한다.
- 반영: Ctrl+Enter(macOS는 Cmd+Enter도), 판 바깥을 누르기. 버림: Esc. (설계 8.5절)
- 반영할 때 본문이 처음과 같으면 편집을 보내지 않는다. 비교는 줄바꿈을 LF로 맞춘 뒤 한다.
- 반영이 실패하면(`unknown_entry` 등) 입력란을 닫지 않고 글을 그대로 둔다. 안내는 `useEdits.apply`가 띄운다.
- 입력란 안에서는 Tab이 탭 문자를 넣지 않고 초점을 옮기는 보통의 동작이다. 입력란 안의 위아래·Home·End·Delete·Ctrl+Z는 글자에 대한 동작이고 목록의 키 처리와 앱의 단축키로 넘어가지 않는다.
- 입력 중인 판은 가상 스크롤에서 내려가지 않는다(화면 밖으로 굴려도 입력하던 글이 사라지지 않는다). 높이가 바뀌면 가상 스크롤의 그 줄 높이를 다시 잰다.
- 구획 줄을 두 번 누르면 이름 고치기(Task 7의 `RenameInput`).
- 묶음 끝에 "AA 추가" 버튼을, 옵션 막대에 "AA 추가"와 "구획 추가"를 둔다. 고칠 수 없는 묶음에서는 보이지 않는다.
- 고칠 수 있는 묶음에서 Enter는 `aa.editBody`, Space는 고르기다. 고칠 수 없는 묶음은 지금 그대로다(규칙 16).
- 고른 AA에서 Delete는 Task 7의 `item.delete`다. 지운 뒤에는 다음 AA를(없으면 앞의 것을) 고른다.
- 판의 이름표와 "본문 복사"는 그대로다. 저장 지점 이후에 더하거나 고친 AA는 판의 왼쪽 가장자리에 노란 띠를 보인다(`pending.changes`의 `item_added`, `item_modified`, `item_moved`).

- [ ] **Step 1: 실패하는 시험을 쓴다.**

```ts
// BodyEditor
//   Ctrl+Enter → onCommit이 입력한 글로 한 번 불린다. Meta+Enter도 같다
//   Esc → onCancel, onCommit은 불리지 않는다
//   조합 중(isComposing)의 Ctrl+Enter와 Esc는 아무것도 하지 않는다 (Review Focus 4)
//   onCommit이 reject하면 textarea가 남아 있고 값이 그대로다 (Review Focus 5)
//   앞뒤 빈 줄과 줄 끝 공백이 든 글을 넣고 반영하면 onCommit이 그 글을 그대로 받는다 (Review Focus 3)
//   textarea의 font-family, font-size, line-height가 같은 fontSet·zoom의 AaPlate 본문과 같다(계산한 스타일 값을 비교)
// BundleTab (가짜 백엔드의 로컬 저장소)
//   판을 두 번 누르면 textarea가 나타나고 그 탭이 고정된다
//   글을 고치고 바깥을 누르면 판의 본문이 바뀌고 그 판에 노란 띠의 표시(data-changed)가 있다
//   글을 고치지 않고 바깥을 누르면 api.edit이 불리지 않는다
//   aa.new → 빈 판이 고른 AA 바로 뒤에 생기고 textarea에 초점이 있다
//   section.new → 구획 줄이 입력란으로 나타난다
//   고른 AA에서 Delete → 그 판이 없어지고 다음 판이 current다. 마지막 것을 지우면 앞의 판
//   textarea에 초점이 있을 때 Delete와 ArrowDown은 판을 지우거나 옮기지 않는다
//   Enter: 로컬 저장소에서는 textarea가 열리고, 구독 저장소에서는 열리지 않는다
//   구독 저장소의 묶음에는 "AA 추가" 버튼이 없고 두 번 눌러도 textarea가 나타나지 않는다
//   본문을 고치는 중에 그 AA를 undo로 없앤 뒤 Ctrl+Enter → textarea가 남고 flash에 unknown_entry의 문구
```

- [ ] **Step 2~4:** 실패 확인, 구현, `npm --prefix app test`와 `npm --prefix app run build`.
- [ ] **Step 5: 커밋한다.** `feat(app): 묶음 화면에서 본문 고치기, AA와 구획 더하기와 지우기`

---

### Task 9: 속성 패널의 제목 입력과 변경 목록

**Files:**
- Create: `app/src/side/PendingPanel.tsx`
- Modify: `app/src/side/Properties.tsx`, `app/src/shell/Window.tsx`(오른쪽 패널에 두 조각을 위아래로), `app/src/i18n/ko.ts`
- Test: `app/src/side/Properties.test.tsx`, `app/src/side/PendingPanel.test.tsx`

**Interfaces:**
- Consumes: Task 6의 `useEdits`, `isEditable`; `useUi.select`, `useTabs`.
- Produces: `export function PendingPanel(): JSX.Element | null` (활성 탭이나 고른 것의 저장소가 로컬일 때만 그린다)

정해 둔 동작:

- AA를 고르면 속성 패널의 제목이 입력란이다. 고칠 수 없는 저장소에서는 같은 자리에 잠긴 모양(읽기 전용, 흐린 테두리)으로 보인다. 태그는 어느 쪽이든 글로만 보인다(규칙 8).
- Enter와 Tab: 반영하고 같은 묶음의 다음 AA를 골라 그 제목 입력란에 초점을 둔다(구획은 건너뛴다). 마지막 AA면 반영만 한다. Shift+Tab은 반영하고 앞의 AA로 간다. (설계 8.5절)
- Esc: 입력하던 값을 버리고 원래 값으로 되돌린다. 입력란을 벗어나면(blur) 반영한다.
- 값이 처음과 같으면 편집을 보내지 않는다. 조합 중의 Enter와 Tab은 무시한다.
- 다음 AA로 넘어갈 때 묶음 화면도 그 판으로 스크롤한다(기존의 고르기 동작을 쓴다).
- 묶음을 고르면 묶음 제목, 폴더를 고르면 폴더 이름, 저장소를 고르면 저장소 이름이 같은 식의 입력란이다(Enter는 반영만).
- `PendingPanel`: 머리줄 "저장 지점 이후 변경"과 건수. 줄마다 종류를 말하는 글과 이름("추가 · 우는 얼굴", "수정 · 기본 정면", "삭제 · …", "이동 · …", "묶음 추가 · 表情", "폴더 삭제 · …"). 줄을 누르면 그 묶음을 탭으로 열고 그 AA를 고른다(지워진 것은 누를 수 없다). 변경이 없으면 "바뀐 것이 없습니다". 200줄이 넘으면 가상 스크롤을 쓰지 않고 처음 200줄과 "그 밖에 N건"을 보인다.

- [ ] **Step 1: 실패하는 시험을 쓴다.**

```ts
// Properties
//   로컬 저장소의 AA를 고르면 제목이 textbox이고, 구독 저장소의 AA면 readOnly다
//   "웃음"을 넣고 Enter → 그 AA의 제목이 "웃음", 고른 것이 다음 AA, 초점이 제목 입력란에 있다
//   다음 항목이 구획이면 건너뛰고 그다음 AA를 고른다
//   마지막 AA에서 Enter → 반영되고 고른 것은 그대로다
//   Shift+Tab → 앞의 AA
//   Esc → 값이 원래대로, api.edit은 불리지 않는다
//   값을 바꾸지 않고 Enter → api.edit은 불리지 않지만 다음 AA로는 넘어간다
//   조합 중의 Enter → 아무 일도 없다 (Review Focus 4)
//   제목을 지우고 Enter → 제목 없음(판의 이름표에 제목이 없다)
//   반영이 실패하면 고른 것이 넘어가지 않고 입력한 값이 남는다 (Review Focus 5)
//   태그는 로컬 저장소에서도 입력란이 아니다
// PendingPanel
//   구독 저장소만 고른 상태면 아무것도 그리지 않는다
//   AA 1개를 더하고 1개를 고친 뒤 → 두 줄과 "2건"
//   "수정 · 기본 정면" 줄을 누르면 그 묶음의 탭이 활성이고 그 AA가 고른 것이다
//   지운 AA의 줄은 버튼이 아니다
//   변경 250건이면 200줄과 "그 밖에 50건"
```

- [ ] **Step 2~4:** 실패 확인, 구현, `npm --prefix app test`와 `npm --prefix app run build`.
- [ ] **Step 5: 커밋한다.** `feat(app): 속성 패널의 제목 입력과 저장 지점 이후 변경 목록`

---

### Task 10: 저장 지점, 실행 취소, 노란 표시, 문서

**Files:**
- Create: `app/src/shell/SavePointDialog.tsx`
- Modify: `app/src/shell/{OptionsBar,MenuBar}.tsx`, `app/src/actions/{registry,nativeMenu,DialogHost}.tsx`, `app/src/bench/Tabs.tsx`, `app/src/nav/Tree.tsx`, `app/src/theme/tokens.css`, `app/src/i18n/ko.ts`, `docs/poc-findings.md`
- Test: `app/src/shell/SavePointDialog.test.tsx`, `app/src/shell/OptionsBar.test.tsx`, `app/src/actions/registry.test.ts`, `app/src/bench/Tabs.test.tsx`, `app/src/App.test.tsx`

**Interfaces:**
- Consumes: Task 6의 `useEdits`, `summaryText`; Task 9의 변경 줄 그리기(같은 줄 컴포넌트를 쓴다).
- Produces: `ActionId`에 `"edit.undo"`, `"edit.redo"`, `"repo.savePoint"`. `Dialog`에 `{ kind: "savePoint"; repoKey: string }`.

"지금 저장소"는 활성 탭의 저장소이고, 탭이 없으면 고른 것의 저장소다.

| ID | 이름 | 단축키 | 쓸 수 있을 때 |
|---|---|---|---|
| `edit.undo` | 실행 취소 | Mod+Z | 지금 저장소의 `pending.canUndo` |
| `edit.redo` | 다시 실행 | Mod+Shift+Z | 지금 저장소의 `pending.canRedo` |
| `repo.savePoint` | 저장 지점 만들기 | Mod+Shift+P | 지금 저장소가 로컬이고 `dirty` |

정해 둔 동작:

- 옵션 막대의 오른쪽 끝(설계의 "게시" 자리)에, 지금 저장소가 로컬이면 "저장 지점 만들기" 버튼을 둔다. 바뀐 것이 있으면 버튼이 노랗고 그 왼쪽에 "저장 지점 이후 변경 N건"(N은 `pending.changes.length`)이 보인다. 없으면 버튼이 꺼져 있고 건수 표시는 없다. 구독 저장소에서는 버튼이 없다.
- 저장 지점 대화상자: 위에 변경 요약 한 줄(`summaryText`), 가운데 변경 목록(Task 9의 줄, 누를 수 없음, 스크롤), 아래 메모 입력란("메모 (선택)") 하나, 만들기와 취소. 메모가 비면 요약 문구를 설명으로 넘긴다. 만든 뒤 상태 막대에 "저장 지점을 만들었습니다"를 띄운다.
- 실행 취소와 다시 실행은 "편집" 메뉴의 맨 위에 둔다. 입력란에 초점이 있을 때는 앱의 동작이 아니라 글자에 대한 보통의 동작이다(기존의 입력란 가드 그대로). 실행 취소로 화면에서 사라진 것을 고르고 있었으면 고른 것을 비운다.
- macOS 시스템 메뉴: 기존처럼 가속키 표시 없이 항목만 더하고, 쓸 수 있는지의 상태를 맞춘다.
- 노란 표시: 탭 이름 앞의 점(그 묶음이 `pending.bundles`에 있을 때), 탐색 패널의 저장소 줄 오른쪽의 점(`dirty`). 색은 `tokens.css`의 새 변수 `--unsaved` 하나로 쓴다.
- 문서: `docs/poc-findings.md`에 "M1-3에서 잰 것"으로 Task 4의 규모 시험 수치 네 개를 표로 적는다.

- [ ] **Step 1: 실패하는 시험을 쓴다.**

```ts
// OptionsBar
//   로컬 저장소의 묶음 탭, 변경 없음 → "저장 지점 만들기"가 disabled, 건수 표시 없음
//   편집 2번 뒤 → "저장 지점 이후 변경 2건"과 켜진 버튼
//   구독 저장소의 탭 → 버튼이 없다
// SavePointDialog
//   요약 "AA 2개 추가"와 두 줄이 보인다
//   메모 없이 만들기 → api.savePoint(key, "AA 2개 추가"), 대화상자가 닫히고 flash에 "저장 지점을 만들었습니다", 건수 표시가 사라진다
//   메모 "표정 정리"를 넣고 만들기 → api.savePoint(key, "표정 정리")
//   취소 → api.savePoint가 불리지 않는다
// registry
//   edit.undo: canUndo가 false면 disabled. 편집 뒤 enabled. 실행하면 편집이 되돌아가고 edit.redo가 enabled
//   repo.savePoint: 구독 저장소가 지금 저장소면 disabled
//   shortcuts: Mod+Z, Mod+Shift+Z, Mod+Shift+P, F2, Delete, Enter가 각 동작에 묶여 있다
// useShortcuts: textarea에 초점이 있을 때 Mod+Z는 edit.undo를 부르지 않는다
// Tabs: pending.bundles에 든 묶음의 탭에 점(data-unsaved)이 있고, 저장 지점을 만들면 없어진다
// App (가짜 백엔드로 처음부터 끝까지)
//   새 저장소 만들기 → 새 묶음 → AA 추가로 본문 입력 → 제목 입력 → 저장 지점 만들기 → 본문 고치기 → 실행 취소
//   → 본문이 저장 지점의 것이고 "저장 지점 이후 변경" 표시가 없다
```

- [ ] **Step 2~4:** 실패 확인, 구현, `npm --prefix app test`, `npm --prefix app run build`, `cargo test --workspace`, `cargo clippy --workspace -- -D warnings`.
- [ ] **Step 5: 커밋한다.** `feat(app): 저장 지점, 실행 취소, 바뀐 것의 노란 표시`

---

## 끝난 뒤

1. **화면 확인(브라우저).** `npm --prefix app run dev`로 띄워 가짜 백엔드의 "내 AA" 저장소에서 위 App 시험의 순서를 손으로 해 본다. 본문 편집을 열고 닫을 때 글자가 움직이지 않는지, 200% 배율에서도 그런지 본다.
2. **실제 앱 확인.** `npm --prefix app run tauri dev`로 켜서 다음을 본다. 자동 시험이 닿지 못하는 부분이다.
   - 새 저장소를 만들고 묶음에 AA를 붙여 넣는다(게시판에서 복사한 것). 한글과 일본어 입력기로 제목을 넣는다.
   - 앱을 껐다 켠다. 고친 내용과 "저장 지점 이후 변경" 표시가 그대로다.
   - 저장 지점을 만들고, 더 고친 뒤 Cmd+Z로 되돌린다.
   - 구독한 저장소에서는 입력란이 잠겨 있고 새로고침이 전처럼 동작한다.
   - 저장소를 지운다. 데이터 폴더의 `trash/`에 남아 있다.
3. **넘길 것.** 이 계획을 실행하며 계획과 다르게 정한 것을 이 문서 끝에 "실행하며 바뀐 것"으로 적는다.

---

## 실행하며 바뀐 것 (2026-12-10)

계획대로 10개 작업을 마쳤다. 실행 중에 계획과 다르게 정한 것과, 알고도 남겨 둔 것을 적는다.

### 계획과 다르게 정한 것

1. 손댄 흔적이 있는 로컬 저장소 항목(`library.json`의 값이 검증에 실패)은 목록에서 빼지 않고 `last_error = Internal`로 남긴다. 계획 2의 구독 항목과 같은 처리다.
2. `working_commit`은 초안이 없으면 `main`이 아니라 HEAD를 쓴다. 구독 저장소의 기본 브랜치가 `main`이 아닐 수 있어서다.
3. `aa.editBody`에는 전역 Enter 단축키가 없다. 묶음 목록이 Enter를 받아 동작을 부른다. 전역 Enter는 버튼과 트리의 Enter를 가로챈다. 메뉴에 단축키 표시가 없다.
4. macOS 편집 메뉴에는 앱의 "실행 취소 / 다시 실행"과 글자용 "입력 실행 취소 / 입력 다시 실행"(기본 항목)이 함께 있다. 입력란의 Cmd+Z가 기본 항목의 단축키에 기대기 때문이다. 입력란에 초점이 있는 동안 앱의 두 항목은 꺼진다.
5. 가짜 백엔드의 `children`과 `search`는 실제와 같은 순서(이름·제목, 그다음 ID, 코드 포인트순)로 돌려준다. 계획 2의 가짜는 배열 순서였다.
6. 본문 편집기는 탭을 닫거나 바꿔 내려갈 때 고친 글을 반영한다(Esc로 버린 경우는 빼고). 계획은 Ctrl+Enter와 바깥 누르기만 적었다.
7. Delete(맥은 Backspace도) 단축키는 초점이 탐색 트리나 묶음 목록 안에 있을 때만 고른 것을 지운다. 메뉴와 우클릭 메뉴는 그대로다.
8. 화면에서 보내는 편집, 실행 취소, 다시 실행, 저장 지점은 저장소마다 차례로 보낸다(`state/edits.ts`).
9. 다시 켤 때 초안의 내용이 저장 지점과 같으면 초안을 지운다. 저장 지점을 만드는 도중에 꺼진 경우를 정리한다. 그런 상태에서는 저장 지점도 만들지 않는다.
10. `delete_local`은 그 저장소의 편집 잠금을 잡고 지운다.
11. 이름 뒤의 조사(을/를, 과/와)는 받침에 맞춰 고른다(`i18n`의 도우미). 계획의 문구는 한 가지로 적혀 있었다.
12. 새 저장소와 주소 등록 대화상자, 그리고 모든 대화상자의 Esc와 Tab은 입력기 조합 중에는 동작하지 않는다.
13. 바뀐 묶음의 탭은 이름 뒤에 "(저장 지점 이후 바뀜)"을 읽어 준다. 로컬 저장소의 속성에는 주소와 새로고침 줄이 없다.
14. 더한 것: `useUi`의 `editingBody`, `editingSection`, `focusAa`, `renaming`; `state/currentRepo.ts`(지금 저장소 = 활성 탭의 저장소, 없으면 고른 것의 저장소); `Window`의 `sideExtra` 자리; 색 변수 `--unsaved`, `--on-stop`, `--stop-edge`.

### 알고 남겨 둔 것

1. 실행 취소로 사라진 묶음의 탭은 "없어짐" 표시로 남고, 그때 고른 폴더도 선택에 남는다. 계획 4에서 옮기기와 함께 정리한다.
2. 실행 취소 목록이 가리키는 커밋은 어떤 ref에서도 닿지 않는다. 지금은 정리(gc)를 돌리지 않아 괜찮다. 계획 5에서 받아오기나 정리가 gc를 부르게 되면 세션 중의 실행 취소 지점을 지켜야 한다.
3. 로컬 저장소의 목록 탭 머리에 내부 키(`@local/…`)와 "아직 새로고침하지 않았습니다"가 보인다. 속성 패널에서는 뺐다.
4. `repos()`가 로컬 저장소마다 저장소를 열어 `dirty`를 읽는다. 저장소가 많아지면 느려질 수 있다.
5. `DeleteFolder`는 앱보다 새 형식의 묶음도 지운다(실행 취소로 되살아난다).
6. 가짜 백엔드와 실제 백엔드를 같은 입력으로 직접 대조하는 시험은 없다. 순서와 오류 우선순위는 손으로 맞췄다.
7. `registry.ts`와 `BundleTab.tsx`에 편집 흐름이 몰려 커졌다. `ConfirmUnsubscribeDialog`는 새 `ConfirmDialog` 틀로 합치지 않았다.
8. 실제 웹뷰에서 확인하지 못한 것: 입력란의 Cmd+Z, 한글·일본어 조합 중의 Enter와 Esc, 메뉴에서 시작한 이름 고치기의 초점. "끝난 뒤" 2의 손 확인에 넣는다.

### 잰 것

AA 101,000개(묶음 1,001개), 릴리스 빌드, macOS: 편집 6 ms, 저장 지점 이후 변경 읽기 1 ms, 실행 취소 2 ms, 저장 지점 2 ms. `docs/poc-findings.md`의 "M1-3에서 잰 것"에 있다.
