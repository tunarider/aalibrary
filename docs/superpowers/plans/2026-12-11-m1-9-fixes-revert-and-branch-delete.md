# M1-9 써 보고 고치는 것: 버그, 되돌아가기, 브랜치 지우기, 탭 정리 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 직접 써 보며 찾은 버그 8건을 고치고, 저장 지점으로 되돌아가기, 폴더 되살리기, GitHub에 올라간 브랜치 지우기, 탭과 오른쪽 패널의 정리, 시험용으로 앱을 따로 띄우는 장치를 만든다.

**Architecture:** 코어(`crates/aa-app`)의 되살리기에 연산 둘(`Folder`, `Point`)을 더하고, 지금의 "초안 커밋 하나 + 실행 취소 한 단계" 흐름을 그대로 쓴다. 브랜치 지우기는 셸(`app/src-tauri`)이 GitHub API로 먼저 지운 뒤 코어가 이 컴퓨터의 ref를 지운다. 화면은 저장소 탭과 폴더 탭을 없애고, 트리의 선택을 "지금 다루는 저장소"의 기준으로 삼는다.

**Tech Stack:** Rust 2024(git2, reqwest, tokio), Tauri 2, React 19 + TypeScript + zustand + @tanstack/react-virtual, vitest.

**Spec:** `docs/superpowers/specs/2026-12-11-fixes-revert-and-branch-delete-design.md` (이하 "설계"). 브랜치 설계 `2026-12-10-branches-and-profiles-design.md`와 어긋나면 이 설계가 이긴다. 근거와 원인의 기록은 `docs/manual-test-bugs.md`다.

## Global Constraints

- 커밋 작성자는 `tunarider <tunarider@tunaground.net>`이다. 커밋 메시지는 `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>` 한 줄로 끝난다(모델 이름을 바꿔 쓰지 않는다).
- 커밋은 이 작업이 만들거나 고친 파일만 이름으로 지정해 올린다. `git add -A`와 `git add .`은 쓰지 않는다. 저장소 뿌리의 추적되지 않는 `.env`, `export_test/`, `testfiles/`는 건드리지 않는다.
- 아무것도 push하지 않고 원격을 더하지 않는다.
- 자동 테스트는 인터넷과 실제 키체인을 쓰지 않는다. 원격은 임시 폴더의 bare 저장소, REST는 지금 테스트가 쓰는 가짜 서버, 비밀은 `MemorySecrets`다.
- 토큰은 OS 키체인에만 둔다. Debug 출력, 오류 값, 로그, URL, 파일에 남기지 않는다.
- 앱이 GitHub에 쓰는 요청은 이것뿐이다: 저장소 만들기, 주제 붙이기, 사본 만들기, 브랜치에 올리기(강제 없음), 제안 열기, 제안 닫기, 제안에 답변 하나 남기기, **브랜치 지우기**(작업 3이 더한다). 저장소 지우기, 설정 바꾸기, 강제 올리기를 보내는 코드를 두지 않는다.
- 브랜치를 지우는 곳: 주인이 나인 저장소는 그 저장소, 그 밖에는 내 사본. 원본 저장소의 브랜치와 내 것이 아닌 브랜치는 지우지 않는다. 기본 브랜치는 지우지 않는다.
- 화면의 말: commit, push, fork, PR, merge, remote는 쓰지 않는다. 문자열은 모두 `app/src/i18n/ko.ts`에 둔다. 조사(`{obj}` 등)는 지금의 방식을 따른다.
- 모의 백엔드(`app/src/api/mock*.ts`)는 코어와 같은 규칙을 따르고, 코어의 테스트 이름을 그대로 쓴 테스트를 `mock.test.ts`에 둔다(지금의 관례).
- 작업마다 끝에서 다음이 모두 통과한다: `cargo test --workspace`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo fmt --all -- --check`, `app/`에서 `npx tsc --noEmit`, `npm test`. 화면만 고친 작업은 Rust 명령을 생략할 수 있고, Rust만 고친 작업은 화면 명령을 생략할 수 있다.
- 버그를 고치는 작업은 실패하는 테스트를 먼저 쓰고, 고친 뒤 통과하는 것을 확인한다.

## Review Focus

1. 한글이나 `/`가 든 브랜치 이름으로 GitHub의 브랜치를 지울 때: 경로의 조각마다 인코딩되고, 목록에 적힌 그대로의 이름이 아니면 요청을 보내지 않는다. 다른 ref가 지워지지 않는다. (작업 3)
2. 브랜치 지우기가 반쯤 된 상태: GitHub에서 실패하면 이 컴퓨터의 브랜치와 게시하지 않은 변경이 그대로다. GitHub에 이미 없으면(404, 422) 이 컴퓨터의 것을 지운다. (작업 3)
3. 되돌아가기와 실행 취소: 담지 않은 변경과 가져온 기본 브랜치가 있는 상태에서 되돌아가고 실행 취소하면 둘 다 돌아온다. 게시한 저장소에서 바탕보다 오래된 지점으로 되돌아가도 이력과 원격은 그대로다. (작업 6)
4. 폴더 되살리기의 겹침: 안의 폴더나 묶음이 지금 다른 자리에 살아 있다, 위 폴더의 일부만 살아 있다, 같은 이름의 폴더가 그 자리에 있다. 살아 있는 것이 옮겨지거나 두 번 생기지 않는다. (작업 5)
5. 트리의 다시 읽기: 답이 뒤바뀐 순서로 온다, 읽는 사이 저장소가 목록에서 빠진다, 읽는 사이 서랍이 바뀐다. 같은 ID의 줄이 둘 그려지지 않고 옛 서랍의 펼침이 새 서랍에 들어가지 않는다. (작업 9, 12)

---

## 작업의 순서와 서로의 관계

- 작업 1~2: 받은 제안과 검토 (버그 6, 7, 8, 결정 1)
- 작업 3~4: 브랜치 지우기 (설계 8절)
- 작업 5~8: 되살리기와 되돌아가기 (설계 6, 7절)
- 작업 9~13: 트리와 탭 (버그 1~5, 설계 5절). 작업 10이 저장소 탭을 없애고 작업 11이 브랜치 단추를 오른쪽 패널에 놓는다. 그 사이에는 브랜치 메뉴를 저장소 줄의 우클릭 메뉴로만 열 수 있다.
- 작업 14: 시험용 장치 (설계 9절)
- 작업 15: 마무리

---

### Task 1: 수락 직후의 낡은 답 걸러 내기 (버그 6, 7)

**Files:**
- Modify: `crates/aa-app/src/inbox.rs`, `crates/aa-app/tests/inbox.rs`, `app/src-tauri/src/inbox.rs`

**Interfaces:**
- Produces:

```rust
impl Library {
    /// heads의 커밋마다: 이 컴퓨터에 있고 `refs/remotes/origin/<기본 브랜치>`에 들어 있으면(같거나 조상) true.
    /// 읽을 수 없는 값, 없는 커밋은 false. 오류로 만들지 않는다.
    pub fn included_in_default(&self, key: &str, heads: &[String]) -> Result<Vec<bool>, AppError>;
}
```

- 셸의 `accept`(`app/src-tauri/src/inbox.rs`)는 코어의 수락이 성공한 뒤 받은 제안을 다시 읽는다. 그 한 번의 답에서 `number == 수락한 번호`인 것과 `included_in_default`가 true인 것을 뺀 뒤 `set_inbox`에 넘긴다. 평소의 `check`는 바꾸지 않는다.

- [ ] **Step 1: 실패하는 테스트**

```rust
// crates/aa-app/tests/inbox.rs
// included_in_default_reports_merged_heads
//   제안 A, B(같은 커밋), C(다른 커밋)를 받아 둔다 → A를 수락
//   included_in_default(key, [A.head, B.head, C.head, "없는값"]) == [true, true, false, false]
// own_publish_then_review_shows_overlap_and_accept_refuses   (버그 8의 코어 쪽 고정)
//   제안을 연다(겹친 것 0) → 주인이 같은 AA를 고쳐 게시 → review()는 겹친 것 1, base_changed
//   옛 seen으로 accept → Err(ReviewChanged), 원격의 본문은 주인의 것 그대로

// app/src-tauri/src/inbox.rs 의 테스트
// accept_drops_pulls_github_still_reports_open
//   가짜 서버: 수락 뒤의 open_pulls가 [#7 open, #8 open(같은 head), #9 open(다른 head)]를 돌려준다
//   #7 수락 → lib.inbox(key)의 번호 == [9], 저장소 정보의 inbox == 1
```

- [ ] **Step 2: 테스트가 실패하는 것을 확인** — `cargo test -p aa-app --test inbox included_in_default`, 셸 테스트. 없는 함수와 `[7, 8, 9]`로 실패.
- [ ] **Step 3: 구현** — `included_in_default`는 `is_ancestor`를 쓴다. 셸은 걸러 내기를 `accept` 안의 다시 읽기에만 넣는다.
- [ ] **Step 4: 전체 Rust 검사 통과**
- [ ] **Step 5: 커밋** — `fix(inbox): 수락 직후 GitHub가 아직 열린 것으로 돌려준 제안을 목록에 다시 넣지 않는다`

### Task 2: 검토 탭의 다시 계산과 새 브랜치 안내 (버그 6b, 8, 결정 1)

**Files:**
- Modify: `app/src/state/review.ts`, `app/src/state/review.test.ts`, `app/src/branch/NewBranchDialog.tsx`, `app/src/branch/NewBranchDialog.test.tsx`, `app/src/i18n/ko.ts`

**Interfaces:**
- `review.ts`: `open`, `accept`, `choose`가 `proposal_closed`를 받으면 `useInbox.load(key)`와 `useLibrary`의 저장소 다시 읽기를 부른다.
- `review.ts`: `useLibrary`의 그 저장소 `version`이 바뀌면, 열려 있고 진행 중이 아닌 검토마다 `api.review(key, n, 지금의 choices)`를 불러 `view`를 바꾼다. 답이 오기 전에 탭이 닫혔거나 선택이 바뀌었으면 버린다(지금의 `closed` 깃발과 순번 검사를 쓴다).
- 문자열: `"newBranch.hint.carry": "{name}에서 고친 것도 새 브랜치에 들어갑니다."` `repo.branch !== repo.defaultBranch`일 때만 `newBranch.hint` 뒤에 보인다.

- [ ] **Step 1: 실패하는 테스트**

```ts
// review.test.ts
// reloads inbox and repos when open answers proposal_closed
// reloads inbox and repos when accept answers proposal_closed
// recomputes the review when the repo version changes: api.review가 지금의 choices로 다시 불리고 view.conflicts가 바뀐다
// does not recompute a review that is accepting or declining
// drops a recompute answer that arrives after the tab closed
// NewBranchDialog.test.tsx
// shows the carry sentence only on a non-default branch
```

- [ ] **Step 2: 실패 확인** — `npx vitest run src/state/review.test.ts src/branch/NewBranchDialog.test.tsx`
- [ ] **Step 3: 구현**
- [ ] **Step 4: `npx tsc --noEmit`, `npm test` 통과**
- [ ] **Step 5: 커밋** — `fix(review): 저장소가 바뀌면 열린 검토를 다시 계산하고, 닫힌 제안을 만나면 목록과 배지를 다시 읽는다`

### Task 3: GitHub에 올라간 브랜치 지우기 — 코어와 셸 (설계 8절)

**Files:**
- Modify: `crates/aa-github/src/rest.rs`, `crates/aa-app/src/branch.rs`, `crates/aa-app/src/outbox.rs`(보낸 제안의 기록이 있는 곳), `crates/aa-app/tests/branch.rs`, `app/src-tauri/src/lib.rs`, `app/src-tauri/src/outbox.rs`(쓰기 허용 목록)

**Interfaces:**
- Produces:

```rust
// aa-github
impl Client {
    /// DELETE /repos/{owner}/{name}/git/refs/heads/{branch}. branch는 `/`로 나눈 조각마다 percent_encode한다.
    /// 404와 422(이미 없음)는 Ok. 빈 이름, `..`가 든 이름, 빈 조각은 요청 없이 ApiError.
    pub async fn delete_branch(&self, owner: &str, name: &str, branch: &str) -> Result<(), ApiError>;
}

// aa-app
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemoteBranch { pub owner: String, pub name: String, pub branch: String }
impl Library {
    /// 지울 수 있는지 본다: 기본·지금 브랜치는 BranchInUse, 목록에 없으면 UnknownBranch, 내 것이 아니면 BranchPublished.
    /// 통과하면 원격에 있을 때 지울 곳(`target()`의 주인과 이름), 없으면 None.
    pub fn branch_remote(&self, key: &str, name: &str) -> Result<Option<RemoteBranch>, AppError>;
    /// GitHub에서 지운 뒤 부른다. delete_branch가 지우는 것에 더해 `refs/remotes/<origin|fork>/<name>`을 지우고,
    /// 그 브랜치의 열린 보낸 제안을 Withdrawn으로 적는다(기록을 지우지 않는다).
    pub fn delete_published_branch(&self, key: &str, name: &str) -> Result<(), AppError>;
}
```

- `Library::delete_branch`는 그대로다(이 컴퓨터에만 있거나 GitHub에서 지워진 브랜치. 원격에 있으면 여전히 `BranchPublished`).
- `Library::create_branch`는 같은 이름의 끝난(열려 있지 않은) 보낸 제안 기록을 지운다.
- 셸의 `delete_branch` 명령: `branch_remote`가 `None`이면 `lib.delete_branch`. `Some(r)`이면 서랍의 자격을 얻고(없으면 `LoginRequired`), 서고의 잠금을 잡지 않은 채 `client.delete_branch(r.owner, r.name, r.branch)`, 성공하면 `lib.delete_published_branch`. API가 실패하면 이 컴퓨터의 것은 건드리지 않고 그 오류를 돌려준다.
- 쓰기 허용 목록 세 곳을 고친다: `rest.rs`의 `writes_are_only_the_allowed_ones`, 셸 `outbox.rs`의 `allowed_write`와 금지 목록(`DELETE .../git/refs/heads/x`를 허용으로 옮긴다. `DELETE /repos/o/n`과 `DELETE .../git/refs/tags/x`는 금지로 둔다).

- [ ] **Step 1: 실패하는 테스트**

```rust
// rest.rs
// delete_branch_builds_the_path        ("feature/한글" → path == "/repos/o/n/git/refs/heads/feature/%ED%95%9C%EA%B8%80")
// delete_branch_missing_is_ok          (404, 422 → Ok)
// delete_branch_refuses_a_bad_name     ("", "a/../b", "a//b", "/a" → 요청 0번)
// delete_branch_reports_forbidden      (403 → Err)
// crates/aa-app/tests/branch.rs
// branch_remote_rules                  (기본·지금 → BranchInUse, 없는 이름 → UnknownBranch, 남의 브랜치 → BranchPublished,
//                                       이 컴퓨터에만 → None, 내 저장소의 올라간 브랜치 → 그 저장소, 남의 저장소 → 내 사본)
// delete_published_branch_removes_tracking_ref_and_drafts
// delete_published_branch_marks_open_proposal_withdrawn
// create_branch_forgets_a_settled_proposal_of_the_same_name
// delete_branch_rules                  (지금 테스트. 그대로 통과)
// 셸
// delete_branch_deletes_on_github_first      (가짜 서버가 DELETE 1번을 받고, 이 컴퓨터의 ref가 사라진다)
// delete_branch_keeps_local_when_github_fails (403 → 오류, heads·draft ref 그대로)
// delete_branch_needs_login_for_a_published_branch (자격 없음 → LoginRequired, 요청 0번)
// delete_branch_local_only_sends_nothing
```

- [ ] **Step 2: 실패 확인**
- [ ] **Step 3: 구현**
- [ ] **Step 4: 전체 Rust 검사 통과**
- [ ] **Step 5: 커밋** — `feat(branch): GitHub에 올라간 내 브랜치를 GitHub에서 먼저 지우고 이 컴퓨터에서도 지운다`

### Task 4: 브랜치 지우기 — 화면 (설계 8절)

**Files:**
- Modify: `app/src/branch/BranchMenu.tsx`, `app/src/branch/confirmDialogs.tsx`, `app/src/branch/BranchMenu.test.tsx`, `app/src/api/mock.ts`(또는 `mockBranches.ts`), `app/src/api/mockBranches.test.ts`, `app/src/i18n/ko.ts`

**Interfaces:**
- `canDeleteBranch(repo, b)`: 내 브랜치이고, 기본 브랜치도 지금 브랜치도 아니면 true(올라가 있어도).
- 올라간 브랜치는 `pending == 0`이어도 항상 확인 창을 띄운다. 이 컴퓨터에만 있는 브랜치는 지금대로다.
- 올라간 브랜치를 지우기 전에 다른 GitHub 동작처럼 `requireLogin`을 거친다. 로그인하는 사이 서랍이나 브랜치가 바뀌면 멈춘다(게시와 같은 규칙).
- 문자열:

```ts
"deleteBranch.title.published": "브랜치 지우기",
"deleteBranch.body.published": "브랜치 '{name}'{obj} GitHub와 이 컴퓨터에서 모두 지웁니다. 되돌릴 수 없습니다",
"deleteBranch.pending": "게시하지 않은 변경 {n}건이 사라집니다",          // 지금 키가 있으면 그것을 쓴다
"deleteBranch.proposal": "이 브랜치로 보낸 제안이 닫힙니다",
"deleteBranch.confirm.published": "GitHub에서도 지우기",
```

- `error.branch_published`의 말을 바꾼다: "내 브랜치가 아니어서 지울 수 없습니다".
- 모의 백엔드의 `deleteBranch`는 올라간 내 브랜치를 지우고, 열린 보낸 제안을 거둔 것으로 적는다.

- [ ] **Step 1: 실패하는 테스트**

```ts
// BranchMenu.test.tsx
// offers delete for a published branch of mine
// does not offer delete for someone else's branch, the default branch, the current branch
// always confirms before deleting a published branch, listing pending count and the open proposal
// asks for login before deleting a published branch when logged out
// deletes a local-only clean branch without confirming (지금 동작)
// mockBranches.test.ts
// delete_published_branch_marks_open_proposal_withdrawn
```

- [ ] **Step 2: 실패 확인**
- [ ] **Step 3: 구현**
- [ ] **Step 4: `npx tsc --noEmit`, `npm test` 통과**
- [ ] **Step 5: 커밋** — `feat(app): 올라간 브랜치를 확인을 받고 지운다`

### Task 5: 되살리기 — 없어진 폴더 (코어, 설계 6절)

**Files:**
- Modify: `crates/aa-app/src/restore.rs`, `crates/aa-app/tests/restore.rs`

**Interfaces:**
- Produces: `RestoreOp::Folder { point: String, id: String }` (JSON `{"kind":"folder","point":…,"id":…}`).
- `Bundle` 연산: 그때의 부모 폴더가 지금 없으면, 지금 있는 폴더를 만날 때까지 그때의 부모 사슬을 올라가며 없는 폴더를 그때의 이름으로 되살리고(자리는 `slot_folder`), 묶음을 그때의 부모에 넣는다. 사슬의 끝까지 없으면 맨 위에 되살린 사슬이 온다.
- `Folder` 연산: 그 폴더가 지금 있으면 `AlreadyExists`. 그때 없던 ID면 `unknown_folder`. 그 폴더의 위 사슬은 `Bundle`과 같이 되살린다. 그때의 하위 폴더 가운데 지금 없는 것을 그때의 순서로 되살리고, 그때 그 하위 트리에 있던 묶음 가운데 지금 없는 것을 되살린다(묶음 안의 AA 가운데 지금 다른 묶음에 살아 있는 것은 지금의 `revive_bundle` 규칙대로 뺀다). `created`는 그 폴더의 ID.
- 연산 하나는 초안 커밋 하나, 실행 취소 한 단계다(지금의 흐름).

- [ ] **Step 1: 실패하는 테스트**

```rust
// restore_bundle_revives_missing_parent_chain    (A/B/묶음을 지운 뒤 A와 B도 지움 → 묶음 되살리기 → A, B가 그때의 이름으로 생기고 묶음이 B 안)
// restore_bundle_uses_the_living_parent          (B의 이름을 바꾸고 다른 폴더로 옮김 → 묶음은 지금의 B 안, B의 이름과 자리는 그대로)
// restore_bundle_does_not_revive_siblings        (B에 있던 다른 묶음은 생기지 않는다)
// restore_folder_revives_contents                (A 아래 폴더 2, 묶음 3, AA n개 → 모두 그때의 모습)
// restore_folder_skips_living_descendants        (하위 폴더 하나와 묶음 하나가 지금 다른 자리에 있음 → 옮겨지지 않고 두 번 생기지 않는다)
// restore_folder_existing_is_refused             (AlreadyExists)
// restore_folder_unknown_is_refused
// restore_folder_keeps_same_named_sibling        (같은 자리에 같은 이름의 폴더가 있어도 둘 다 남는다)
// restore_folder_is_one_undo_step                (undo 한 번 → 되살리기 전과 같은 트리)
```

- [ ] **Step 2: 실패 확인** — `cargo test -p aa-app --test restore restore_folder restore_bundle`
- [ ] **Step 3: 구현** — `revive_bundle`의 "부모가 없으면 None" 줄을 사슬 되살리기로 바꾸고, 살아 있는 AA의 계산을 한 번만 하도록 나눈다.
- [ ] **Step 4: 전체 Rust 검사 통과**
- [ ] **Step 5: 커밋** — `feat(restore): 묶음을 되살릴 때 없어진 폴더를 함께 되살리고, 지워진 폴더를 내용째 되살린다`

### Task 6: 저장 지점으로 되돌아가기 (코어, 설계 7절)

**Files:**
- Modify: `crates/aa-app/src/restore.rs`, `crates/aa-app/src/draft.rs`(실행 취소 표시를 넣는 곳), `crates/aa-app/tests/restore.rs`

**Interfaces:**
- Produces: `RestoreOp::Point { point: Option<String> }` (JSON `{"kind":"point","point":"<id>"|null}`). `None`은 지금 브랜치의 바탕(마지막 저장 지점, 게시한 저장소는 게시된 모습)이다.
- 동작: 고칠 수 있는 브랜치만(`editable_entry`). 대상 커밋을 찾고(`locate`, `None`이면 바탕), 대상의 형식이 새것이면 `NeedsAppUpdate`. 대상의 트리가 지금 작업 모습의 트리와 같고 가져온 기본 브랜치(`brought`)가 없으면 `changed: false`. 아니면 대상의 트리 그대로인 초안 커밋을 바탕 위에 만들고, `brought` ref를 지우고, 실행 취소 목록에 `Mark { draft: 이전 초안, brought: 이전 brought }`를 넣는다(`brought`를 지운 뒤에 읽지 않도록 지우기 전에 잡아 둔다). 초안을 놓는 데 실패하면 `brought`를 되돌린다.
- 대상이 바탕과 같은 트리면 초안이 없어진다(지금의 `set_draft` 규칙).
- `Library::discard_changes`는 그대로 둔다(읽기 전용이 된 브랜치용).

- [ ] **Step 1: 실패하는 테스트**

```rust
// revert_to_point_makes_the_tree_equal           (A→B→C + 담지 않은 변경 → Point(A) → 작업 모습의 트리 == A의 트리, 이력은 A,B,C 그대로)
// revert_to_base_drops_all_pending               (Point(None) → pending 0, dirty false)
// revert_then_undo_brings_back_pending           (undo → 되돌아가기 전과 같은 트리, pending 수 같음)
// revert_drops_brought_and_undo_restores_it      (가져온 기본 브랜치가 있는 브랜치 → Point(None) 뒤 brought 없음 → undo 뒤 brought 있음)
// revert_same_as_now_changes_nothing             (changed == false, 실행 취소 목록 길이 그대로)
// revert_on_linked_repo_before_base              (게시 3번 → 첫 게시 지점으로 → 원격과 refs/heads는 그대로, pending > 0, 게시하면 커밋 하나가 더 올라간다)
// revert_refused_on_read_only_branch             (남의 저장소의 기본 브랜치 → ReadOnly)
// revert_unknown_point_is_refused
// revert_then_save_point_appends                 (게시하지 않은 저장소: Point(A) 뒤 저장 지점 → 이력 A,B,C,D, D의 트리 == A의 트리)
```

- [ ] **Step 2: 실패 확인**
- [ ] **Step 3: 구현**
- [ ] **Step 4: 전체 Rust 검사 통과**
- [ ] **Step 5: 커밋** — `feat(restore): 지금 브랜치를 고른 저장 지점의 모습으로 되돌린다`

### Task 7: 되살리기 — 화면 (설계 6절)

**Files:**
- Modify: `app/src/api/types.ts`, `app/src/api/mockHistory.ts`, `app/src/api/mock.ts`, `app/src/api/mock.test.ts`, `app/src/history/PointTab.tsx`, `app/src/history/PointTab.test.tsx`, `app/src/state/edits.ts`, `app/src/state/edits.test.ts`, `app/src/i18n/ko.ts`

**Interfaces:**
- `RestoreOp`(TS)에 `{ kind: "folder"; point: string; id: string }`와 `{ kind: "point"; point: string | null }`을 더한다(`point`의 모의 구현은 작업 8).
- 모의 백엔드: 작업 5의 규칙과 같은 `folder` 연산, 부모 사슬을 되살리는 `bundle` 연산. 작업 5의 테스트 이름을 그대로 쓴 테스트.
- `PointTab`: `folder_removed` 줄에 "되살리기"를 붙인다(`point`는 지금처럼 그 지점의 부모). 첫 지점(`parent === null`)에는 없다.
- `failRestore`: AA를 되살리다 `unknown_bundle`을 받으면 알림에 "묶음 되살리기" 단추를 붙인다. 누르면 같은 지점으로 그 묶음을 되살린다(오류가 실어 온 묶음 ID를 쓴다). 그러려면 `restore` 호출이 쓴 지점 ID를 `failRestore`까지 넘긴다.
- 문자열: `"restore.bundleGone.action": "묶음 되살리기"`, `"restore.folderExists": "이미 있는 폴더입니다"`, `"restore.done.folder": "폴더 '{name}'{obj} 되살렸습니다"`.

- [ ] **Step 1: 실패하는 테스트**

```ts
// mock.test.ts — 작업 5의 아홉 이름 가운데 restore_bundle_* 셋과 restore_folder_* 여섯
// PointTab.test.tsx
// offers revive on a removed folder row and sends {kind:"folder", point: parent, id}
// has no revive on the first point
// edits.test.ts
// reviving an AA whose bundle is gone offers a button that revives the bundle at the same point
```

- [ ] **Step 2: 실패 확인**
- [ ] **Step 3: 구현**
- [ ] **Step 4: `npx tsc --noEmit`, `npm test` 통과**
- [ ] **Step 5: 커밋** — `feat(app): 저장 지점 탭에서 지워진 폴더를 되살리고, 묶음이 없어 막힌 되살리기를 이어 간다`

### Task 8: 되돌아가기 — 화면 (설계 7절)

**Files:**
- Modify: `app/src/api/mockHistory.ts`, `app/src/api/mock.ts`, `app/src/api/mock.test.ts`, `app/src/side/PendingPanel.tsx`, `app/src/side/PendingPanel.test.tsx`, `app/src/history/PointTab.tsx`, `app/src/history/PointTab.test.tsx`, `app/src/branch/confirmDialogs.tsx`, `app/src/actions/registry.ts`, `app/src/actions/registry.test.tsx`, `app/src/i18n/ko.ts`

**Interfaces:**
- 한 함수로 모은다: `revertTo(key: string, point: string | null): Promise<void>` (`confirmDialogs.tsx`나 그 옆). 담지 않은 변경이 있으면(`repo.pending > 0`) 확인 창을 띄우고, 통과하면 `useEdits.restore(key, { kind: "point", point })`. `changed`가 false면 "지금 모습과 같습니다"를 알린다.
- 지금 브랜치가 고칠 수 없고 변경이 있는 경우(통째로 바뀐 브랜치)만 지금의 `discardAll`(실행 취소 안 됨)로 간다.
- `PendingPanel`: 머리의 수 옆에 단추. 고칠 수 있고 변경이 1건 이상일 때 보인다. `revertTo(key, null)`.
- `PointTab`: 머리에 단추. `revertTo(key, pointId)`(그 지점 자신). 고칠 수 없는 브랜치면 끄고 안내를 보인다.
- 액션 `repo.discardChanges`: 연동 여부와 상관없이 `pending > 0`이면 켜지고, 이름은 저장소에 따라 다르다. `revertTo(key, null)`.
- 모의 백엔드: `point` 연산(트리를 그 지점의 것으로, 가져온 것 표시를 지우고, 실행 취소로 둘 다 돌아온다).
- 문자열:

```ts
"revert.all.local": "마지막 저장 지점으로 되돌리기",
"revert.all.published": "게시된 모습으로 되돌리기",
"revert.point.local": "이 저장 지점으로 되돌아가기",
"revert.point.published": "이때의 모습으로 되돌아가기",
"revert.confirm.title": "되돌아가기",
"revert.confirm.body.local": "저장 지점에 담지 않은 변경 {n}건이 사라집니다. 실행 취소로 되돌릴 수 있습니다",
"revert.confirm.body.published": "게시하지 않은 변경 {n}건이 사라집니다. 실행 취소로 되돌릴 수 있습니다",
"revert.confirm.ok": "되돌아가기",
"revert.same": "지금 모습과 같습니다",
"revert.done": "되돌아갔습니다. 실행 취소로 되돌릴 수 있습니다",
"revert.readOnly": "이 브랜치는 고칠 수 없습니다. 새 브랜치를 만들어 되돌아갈 수 있습니다",
```

- [ ] **Step 1: 실패하는 테스트**

```ts
// mock.test.ts — 작업 6의 이름 가운데 revert_to_point_makes_the_tree_equal, revert_to_base_drops_all_pending,
//   revert_then_undo_brings_back_pending, revert_drops_brought_and_undo_restores_it, revert_same_as_now_changes_nothing
// PendingPanel.test.tsx
// shows the revert-all button when editable with pending changes; hides it with none or when read-only
// confirms with the pending count, then sends {kind:"point", point:null}
// labels differ for local and published repos
// PointTab.test.tsx
// header button sends {kind:"point", point: this point}; no confirm when nothing is pending
// header button is disabled with the hint on a read-only branch
// says "지금 모습과 같습니다" when nothing changed
// registry.test.tsx
// repo.discardChanges is enabled for an unlinked repo with pending changes
// a replaced read-only branch still uses the irreversible discard
```

- [ ] **Step 2: 실패 확인**
- [ ] **Step 3: 구현**
- [ ] **Step 4: `npx tsc --noEmit`, `npm test` 통과**
- [ ] **Step 5: 커밋** — `feat(app): 변경 목록과 저장 지점 탭에서 그 모습으로 되돌아간다`

### Task 9: 트리의 줄 겹침과 입력칸 글자색 (버그 1, 5)

**Files:**
- Modify: `app/src/nav/useTreeData.ts`, `app/src/nav/treeModel.ts`, `app/src/nav/useTreeData.test.ts`(없으면 만든다), `app/src/nav/treeModel.test.ts`, `app/src/nav/Tree.test.tsx`, `app/src/theme/base.css`

**Interfaces:**
- `useTreeData`의 다시 읽기(`sync`/`reload`): 한 저장소의 펼친 노드를 모두 읽은 뒤 `set` 한 번으로 반영한다. 하나라도 실패하면 그 저장소의 옛 목록을 그대로 둔다. 읽는 사이 그 저장소의 다음 다시 읽기가 시작됐으면 먼저 것의 답은 버린다(저장소별 순번).
- `flatten`: 이미 낸 폴더·묶음 ID는 다시 내지 않는다(먼저 나온 자리만 남긴다).
- `base.css`: `button, input, textarea, select { font: inherit; color: inherit; }`.

- [ ] **Step 1: 실패하는 테스트**

```ts
// treeModel.test.ts
// flatten emits an id once even when two parents list it
// useTreeData.test.ts
// a move is applied atomically: B의 답이 A의 답보다 먼저 와도 어떤 순간에도 X가 두 부모에 함께 있지 않다
// an older reload's answer is dropped when a newer one started
// a failed read keeps the previous children
// Tree.test.tsx
// after move + undo with out-of-order answers, every [data-node-id] is unique and exactly one row is selected
```

- [ ] **Step 2: 실패 확인**
- [ ] **Step 3: 구현**
- [ ] **Step 4: `npx tsc --noEmit`, `npm test` 통과.** `mlt/ExportDialog.tsx`, `mlt/ImportDialog.tsx`의 `select`와 `SendProposalDialog`의 `textarea`가 글자색을 물려받는지 스타일을 읽어 확인한다.
- [ ] **Step 5: 커밋** — `fix(nav): 다시 읽은 목록을 한 번에 반영해 같은 줄이 둘 그려지지 않게 하고, 여러 줄 입력칸이 글자색을 물려받게 한다`

### Task 10: 저장소 탭과 폴더 탭 없애기, 선택 기준 (버그 2, 설계 5.1, 5.2)

**Files:**
- Delete: `app/src/bench/ListTab.tsx`, `app/src/bench/ListTab.test.tsx`(와 그 스타일)
- Modify: `app/src/nav/Tree.tsx`, `app/src/App.tsx`, `app/src/bench/Bench.tsx`, `app/src/bench/tabTitle.ts`, `app/src/state/{tabs,persist,edits,currentRepo}.ts`, `app/src/branch/switchBranch.ts`, `app/src/actions/registry.ts`, `app/src/nav/SearchPanel.tsx`, `app/src/side/{describeSelection.ts,Properties.tsx}`, `app/src/shell/OptionsBar.tsx`, `app/src/i18n/ko.ts`, 그리고 저장소·폴더 탭을 여는 테스트들(`state/tabs.test.ts`, `state/persist.test.ts`, `state/edits.test.ts`, `branch/switchBranch.test.ts`, `publish/rekey.test.ts`, `bench/{Bench,tabTitle,Tabs}.test.tsx`, `shell/OptionsBar.test.tsx`, `side/{Properties,PropertiesEdit,describeSelection}.test.*`, `actions/*.test.*`, `nav/{Tree,SearchPanel}.test.tsx`, `proposal/start.test.tsx`, `account/LoginDialog.test.tsx`, `proposal/SendProposalDialog.test.tsx`)

**Interfaces:**
- 탭의 종류에서 `repo`와 `folder`를 뺀다(`OpenTarget`, `TabKind`, `persist.ts`의 `KINDS`). 기억해 둔 탭 가운데 이 두 종류는 되살릴 때 버린다.
- 트리에서 저장소나 폴더 줄을 누르거나 Enter를 누르면: 고르고, 펼침을 뒤집는다. 탭을 열지 않는다. 액션 `item.open`은 묶음에만 켜진다.
- 찾기 결과의 폴더: `reveal`로 펼치고 고른다.
- `currentRepoKey`: 트리의 선택에 저장소가 있으면 그것, 없으면 지금 보는 탭의 저장소.
- `describeSelection`: 선택이 폴더나 저장소면 그것을 설명한다. 선택이 묶음이거나 없을 때만 지금 보는 묶음 탭을 쓴다.
- 탭 활성화 → 선택: `useTabs`의 `activeId`가 바뀌면(누르기, 단축키, 닫아서 옆 탭이 올라옴, 다시 켜서 되살림) 묶음 탭은 그 묶음의 위 폴더를 `reveal`하고 묶음을 고른다. 저장 지점·이전 모습·검토 탭은 그 저장소 줄을 고른다. 트리는 고른 줄이 화면 밖이면 스크롤한다(`scrollToIndex`).
  - 순환을 막는다: 트리에서 묶음을 눌러 탭이 열린 경우 선택이 이미 그 묶음이면 아무것도 하지 않는다.
- 이 작업에서 빈 저장소의 안내와 브랜치 단추는 화면에서 잠시 사라진다(작업 11이 놓는다). 브랜치 메뉴는 저장소 줄의 우클릭 메뉴와 "저장소" 메뉴로 열린다. `openBranchMenu`가 메뉴를 놓을 자리를 못 찾으면 트리의 저장소 줄에 놓는 지금의 길을 쓴다.

- [ ] **Step 1: 실패하는 테스트**

```ts
// Tree.test.tsx
// clicking a repo or folder row selects and toggles it and opens no tab
// SearchPanel.test.tsx
// a folder hit reveals and selects the folder and opens no tab
// persist.test.ts
// saved repo and folder tabs are dropped on restore
// currentRepo (새 테스트 파일 state/currentRepo.test.ts)
// the tree selection wins over the active tab; with no selection the active tab's repo is used
// describeSelection.test.ts
// a selected folder is described even while a bundle tab is active
// App 수준(또는 state/tabs 옆의 새 훅 테스트)
// activating a bundle tab reveals its folders and selects the bundle
// activating a point, versions or review tab selects its repo row
// closing the active tab moves the selection to the tab that becomes active
// Tree.test.tsx
// scrolls the newly selected row into view
```

- [ ] **Step 2: 실패 확인**
- [ ] **Step 3: 구현.** 지운 종류를 다루던 가지(`rekeyRepo`의 저장소 탭, `refreshTabTitles`·`closeGoneTabs`·`settleTabs`의 폴더 가지, `Properties.tsx`의 가짜 폴더 탭)를 걷어 낸다. 폴더 이름은 탭 없이 트리의 자료에서 얻는다.
- [ ] **Step 4: `npx tsc --noEmit`, `npm test` 통과**
- [ ] **Step 5: 커밋** — `refactor(app): 저장소와 폴더는 탭을 만들지 않고, 탭을 바꾸면 트리의 선택이 따라간다`

### Task 11: 오른쪽 패널의 브랜치 칸과 빈 저장소 안내 (설계 5.1, 5.3)

**Files:**
- Create: `app/src/side/RepoStrip.tsx`, `app/src/side/RepoStrip.test.tsx`(스타일은 `Properties.module.css`나 새 모듈)
- Modify: `app/src/shell/Window.tsx`(패널의 쌓는 순서), `app/src/side/Properties.tsx`, `app/src/bench/Bench.tsx`(빈 화면), `app/src/branch/BranchButton.tsx`, `app/src/branch/BranchMenu.test.tsx`, `app/src/proposal/start.test.tsx`, `app/src/i18n/ko.ts`

**Interfaces:**
- `RepoStrip`: `useCurrentRepoKey()`의 저장소 이름과 `BranchButton`. 저장소가 없거나 지금 보는 탭이 제안 검토면 아무것도 그리지 않는다. `BranchButton`은 `data-branch-of`를 그대로 달아 `openBranchMenu`가 이 단추 아래에 메뉴를 놓는다. 패널이 접혀 단추가 없으면 트리의 저장소 줄에 놓는다.
- 패널의 순서: `RepoStrip` → `Properties` → `PendingPanel`.
- `Properties`에서 저장소를 고르면: 제목, 주소(또는 "이 컴퓨터에만 있음"), 마지막 새로고침, 마지막 오류. `ListTab`의 머리에 있던 것을 여기로 옮긴다.
- `Bench`의 빈 화면(열린 탭이 없을 때): 지금 다루는 저장소가 비어 있으면(내용이 없음) 지금의 안내 문구(`tree.noContent`)와 "빈 저장소에서 시작" 단추(액션 `repo.startEmpty`의 조건 그대로)를 보여 준다. 그 밖에는 지금의 빈 화면이다.
- 읽어 줄 이름: 칸은 `aria-label="지금 다루는 저장소"`(`"side.repoStrip": "지금 다루는 저장소"`).

- [ ] **Step 1: 실패하는 테스트**

```tsx
// RepoStrip.test.tsx
// shows the current repo's title and branch button; follows the tree selection
// renders nothing with no repo, and nothing while a review tab is active
// the branch button opens the branch menu anchored to it
// Properties.test.tsx
// a selected repo shows address, last refresh and last error
// Bench.test.tsx (또는 start.test.tsx)
// with no tab open and an empty current repo, shows the empty guidance and the start button
// Window 수준
// the strip stays visible while a bundle and an AA are selected
```

- [ ] **Step 2: 실패 확인**
- [ ] **Step 3: 구현**
- [ ] **Step 4: `npx tsc --noEmit`, `npm test` 통과**
- [ ] **Step 5: 커밋** — `feat(side): 오른쪽 패널 맨 위에 지금 다루는 저장소와 브랜치를 두고, 빈 저장소의 안내를 빈 화면으로 옮긴다`

### Task 12: 탭 이름과 펼친 상태 기억하기 (버그 3, 4, 설계 5.5)

**Files:**
- Modify: `app/src/state/persist.ts`, `app/src/state/persist.test.ts`, `app/src/state/tabs.ts`, `app/src/nav/useTreeData.ts`, `app/src/state/{startup,session}.ts`, `app/src/state/session.test.ts`

**Interfaces:**
- `SavedView`: 탭 항목마다 `title?: string`, 그리고 `expanded?: NodeId[]`. 옛 파일(키 없음)은 그대로 읽힌다.
- `tabs.restore`는 적힌 이름으로 탭을 만든다. 이름이 없는 옛 항목의 묶음 탭은 `api.bundle`로 이름을 읽어 `setTitle`한다(실패하면 지금처럼 "…").
- `persistView`는 `useTreeData`의 펼침이 바뀔 때도 적는다(지금의 묶어 쓰기 간격을 그대로 쓴다).
- `restoreView`: 아는 저장소의 노드만 `expand`한다. 모르는 저장소의 노드는 건너뛴다. 사라진 폴더는 자식을 읽을 때 저절로 빠진다.
- 서랍이 바뀌면(`onDrawerChange`): 옛 서랍의 보기를 적지 않고, `useTreeData`의 펼침과 자식 목록을 비운 뒤 새 서랍의 `view.json`으로 되살린다. 바뀌는 사이 도착한 옛 서랍의 자식 답은 버린다.
- 되살린 뒤 작업 10의 "탭 → 선택"이 지금 보는 탭의 것을 고르고 보이게 한다.

- [ ] **Step 1: 실패하는 테스트**

```ts
// persist.test.ts
// saves each tab's title and restores inactive tabs with their titles
// restores a legacy entry without a title by reading the bundle
// saves expanded node ids and expands them on restore
// ignores expanded nodes of unknown repos
// writes the view when only the expansion changes
// session.test.ts
// a drawer change clears the expansion and restores the new drawer's; the old drawer's view is not overwritten with the new state
// an old drawer's child answer arriving after the change is dropped
```

- [ ] **Step 2: 실패 확인**
- [ ] **Step 3: 구현**
- [ ] **Step 4: `npx tsc --noEmit`, `npm test` 통과**
- [ ] **Step 5: 커밋** — `fix(app): 다시 켜면 탭의 이름과 트리의 펼친 상태가 돌아온다`

### Task 13: 탭의 모습 (설계 5.4)

**Files:**
- Create: `app/src/shell/icons.tsx`(트리의 `Glyph`와 이력 시계를 옮겨 함께 쓴다)
- Modify: `app/src/bench/Tabs.tsx`, `app/src/bench/Tabs.test.tsx`, `app/src/bench/tabTitle.ts`, `app/src/bench/tabTitle.test.ts`, `app/src/nav/Tree.tsx`, `app/src/shell/ToolStrip.tsx`, `app/src/proposal/InboxPanel.tsx`, `app/src/i18n/ko.ts`, 탭의 스타일

**Interfaces:**
- `tabTitle`이 돌려주는 것을 넓힌다: `{ title: string; hint: string | null; tooltip: string }`. `hint`는 같은 이름의 묶음 탭이 둘 이상 열려 있을 때만 그 묶음의 위 폴더 이름(맨 위면 저장소 이름)이다.
- 검토 탭의 이름: `#{n} {제목}`. 제목을 아직 모르면 `#{n}`.
- 툴팁: 묶음 `저장소 › 폴더 › … › 묶음`, 저장 지점과 이전 모습 `저장소 › 탭 이름`, 검토 `저장소 · 보낸 사람 · #{n}`.
- 아이콘 넷과 읽어 줄 이름: `"tabs.kind.bundle": "묶음"`, `"tabs.kind.point": "저장 지점"`, `"tabs.kind.versions": "이전 모습"`, `"tabs.kind.review": "제안 검토"`. 아이콘은 장식이 아니므로 `role="img"`와 `aria-label`을 단다. 탭의 접근성 이름은 `종류 이름 + 탭 이름`이 된다.
- 색은 지금의 테마 변수만 쓴다. `hint`는 흐린 글자색, 좁으면 이름보다 먼저 줄어든다.

- [ ] **Step 1: 실패하는 테스트**

```ts
// tabTitle.test.ts
// a review tab is "#6 sug003"; "#6" before the title is known
// two open bundle tabs with the same name get their parent folder as hint; a single one gets none
// a top-level bundle's hint is the repo title
// tooltip lists repo › folders › bundle; review tooltip lists repo · sender · #n
// Tabs.test.tsx
// each tab kind renders its icon with the kind's accessible name
// the hint appears only for duplicated names and disappears when one of them closes
```

- [ ] **Step 2: 실패 확인**
- [ ] **Step 3: 구현**
- [ ] **Step 4: `npx tsc --noEmit`, `npm test` 통과**
- [ ] **Step 5: 커밋** — `feat(bench): 탭에 종류 아이콘과 제안 번호를 보이고, 같은 이름의 탭을 위 폴더로 구별한다`

### Task 14: 시험용으로 앱을 따로 띄우기 (설계 9절)

**Files:**
- Create: `app/src-tauri/src/dev_profile.rs`
- Modify: `app/src-tauri/src/lib.rs`, `app/src-tauri/src/account.rs`, `docs/development.md`(새로 만든다. 실행 방법과 `AALIB_CLIENT_ID`, `AALIB_PROFILE`을 한 단락씩)

**Interfaces:**
- Produces:

```rust
/// var: AALIB_PROFILE의 값. debug가 false면 값이 무엇이든 Ok(None).
/// 빈 값은 Ok(None). 영문 소문자와 숫자 1~16자가 아니면 Err(이유).
pub fn dev_profile(var: Option<String>, debug: bool) -> Result<Option<String>, String>;
pub fn identifier_for(base: &str, profile: Option<&str>) -> String;     // "<base>" | "<base>-<p>"
pub fn keychain_account(profile: Option<&str>) -> String;                // "github" | "github-<p>"
```

- `run()`: `let mut ctx = tauri::generate_context!();` 뒤, `dev_profile(std::env::var("AALIB_PROFILE").ok(), cfg!(debug_assertions))`가 `Some(p)`면 `ctx.config_mut().identifier`를 `identifier_for`의 값으로 바꾼다. `Err`면 이유를 표준 오류에 한 줄 쓰고 0이 아닌 코드로 끝낸다(창을 띄우지 않는다). 자료 폴더와 한 번만 뜨기는 식별자를 따른다.
- `Keychain`은 계정 이름을 들고 있는다(`Keychain::new(account: String)`). 서비스 이름 `aa-library`는 그대로다.
- 값이 없을 때의 식별자, 자료 폴더, 키체인 항목은 지금과 한 글자도 다르지 않다.

- [ ] **Step 1: 실패하는 테스트**

```rust
// dev_profile.rs
// release_ignores_the_variable        (dev_profile(Some("b".into()), false) == Ok(None))
// unset_or_empty_is_none
// accepts_lowercase_and_digits        ("b", "test2", "a1b2c3d4e5f6g7h8")
// refuses_everything_else             ("B", "a-b", "a b", "../x", "한글", 17자 → Err)
// identifier_and_keychain_names       ("net.tunaground.aalibrary", Some("b") → "net.tunaground.aalibrary-b", "github-b"; None → 그대로, "github")
```

- [ ] **Step 2: 실패 확인**
- [ ] **Step 3: 구현**
- [ ] **Step 4: 전체 Rust 검사 통과. `cargo check -p aa-library-app --release`가 통과하는지 본다(배포 빌드에서 쓰지 않는 코드의 경고가 없어야 한다).**
- [ ] **Step 5: 커밋** — `feat(shell): 개발 빌드에서 AALIB_PROFILE로 자료와 로그인을 따로 쓰는 앱을 띄운다`

### Task 15: 마무리

**Files:**
- Modify: 이 계획 문서(끝에 "실행하며 바뀐 것", "알고 남겨 둔 것", "실제 앱에서 사람이 확인할 것"), `docs/manual-test-bugs.md`(항목마다 고친 커밋)

- [ ] **Step 1:** 전체 검사: `cargo test --workspace`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo fmt --all -- --check`, `npx tsc --noEmit`, `npm test`, `npm run build`.
- [ ] **Step 2:** 모의 백엔드로 화면을 띄워 훑는다(브라우저): 트리에서 옮기기와 실행 취소를 되풀이해도 줄이 겹치지 않는다, 탭을 바꾸면 선택이 따라온다, 오른쪽 패널의 브랜치 칸, 탭의 아이콘과 같은 이름 구별, 변경 목록의 전체 되돌리기와 실행 취소, 저장 지점 탭의 되돌아가기와 폴더 되살리기, 올라간 브랜치 지우기의 확인 창, 제안 보내기 창의 글자색. 콘솔에 오류와 key 경고가 없다.
- [ ] **Step 3:** "실제 앱에서 사람이 확인할 것"을 적는다. 적어도: 계정 둘을 `AALIB_PROFILE`로 나란히 띄우기, 같은 커밋의 제안 둘 가운데 하나를 수락한 뒤 배지와 목록, 수락 전에 주인이 게시했을 때 검토 탭의 겹친 것, 올라간 브랜치 지우기(내 저장소, 내 사본, 열린 제안이 있는 브랜치, 한글 이름), 게시한 저장소에서 지난 게시 시점으로 되돌아가 다시 게시하기.
- [ ] **Step 4:** 문서를 고치고 커밋 — `docs: 계획 M1-9의 실행 결과와 사람이 확인할 것을 적는다`

---

# 실행 결과 (2026-12-11)

작업 1~14를 모두 만들고 작업마다 검토했다. 그 뒤 전체를 한 번 검토하고 한 번에 고쳤다. 아무것도 올리지 않았다.

## 커밋

| 작업 | 커밋 |
|---|---|
| 1 수락 직후의 낡은 답 거르기 | `93cb399` |
| 2 검토 탭 다시 계산, 새 브랜치 안내 | `d1691a5` |
| 3 브랜치 지우기 (코어, 셸) | `b4960ec`, `b04da89` |
| 4 브랜치 지우기 (화면) | `5f9cc9c` |
| 5 폴더 되살리기 (코어) | `949373a` |
| 6 되돌아가기 (코어) | `885d11a` |
| 7 되살리기 (화면) | `0279854` |
| 8 되돌아가기 (화면) | `f98a094` |
| 9 트리 줄 겹침, 입력칸 글자색 | `6b542ec` |
| 10 저장소·폴더 탭 없애기, 탭→선택 | `732e9d4` (ListTab 삭제 3개는 `6d38b7a`에 섞여 들어감) |
| 11 오른쪽 패널의 브랜치 칸 | `1a8ab88` |
| 12 탭 이름과 펼침 기억 | `2816cde` |
| 13 탭의 모습 | `65c6a7e` |
| 14 `AALIB_PROFILE` | `6d38b7a` |
| 전체 검토 뒤의 수정 | `c19302c`, `fad54a3`, `b436a47` |

## 실행하며 바뀐 것

- **GitHub의 422 답.** 계획은 "404와 422는 이미 없는 것으로 본다"고 했으나, GitHub는 보호된 브랜치처럼 지우기를 거절할 때도 422를 준다. 422는 "Reference does not exist"일 때만 이미 없는 것으로 보고, 나머지는 거절로 알린다(이 컴퓨터의 것은 그대로).
- **로그인하지 않은 채 올라간 브랜치 지우기.** 내 저장소의 올라간 브랜치를 로그인 없이 지우면 이 컴퓨터에서만 지워졌다. 이제 로그인을 요구한다.
- **고른 것이 사라질 때.** 선택이 "지금 다루는 저장소"의 기준이 되면서, 고른 것이 사라지면 선택을 비우지 않고 옮긴다: AA가 사라지고 묶음이 남으면 그 묶음, 묶음이나 폴더가 사라지면 그 저장소 줄. 브랜치를 바꾼 뒤에도 그 저장소 줄을 고른다.
- **빈 저장소의 "여기서 시작하기".** 단추 글자는 있던 것을 그대로 썼다.
- **`restore.folderExists` 글자**는 쓰이지 않아 지웠다(저장 지점 탭이 그 자리에서 "지금 있습니다"로 보여 준다).
- **탭의 폴더 표시 색.** 비활성 탭의 이름이 이미 흐린 색이라 같은 색을 쓴다.

## 알고 남겨 둔 것

- 저장 지점 탭·이전 모습 탭·검토 탭을 열면 선택이 그 저장소 줄로 간다. AA의 속성에서 "이전 모습"을 열면 속성이 저장소로 바뀐다(설계 5.2대로).
- 같은 이름의 탭 가운데 보고 있지 않은 탭은, 그 묶음을 읽기 전이거나 고친 직후에는 폴더 표시가 잠깐 없다(틀린 표시 대신 없는 쪽을 골랐다).
- 꺼져 있는 동안 지워진 폴더는 기억한 펼침에 남는다(보이지 않고, 켤 때 한 번 헛되이 읽는다). 접힌 부모 아래의 펼침도 기억된다.
- 되살린 폴더를 트리에서 펼쳐 보여 주지는 않는다.
- 검토 탭의 다시 계산이 실패하면 옛 결과가 남는다(그 상태의 수락은 코어가 거절한다).
- 사본의 주소가 낡았을 때 GitHub의 404를 "이미 없음"으로 읽는다: 이 컴퓨터의 브랜치는 지워지고 GitHub에는 남을 수 있다.
- 되돌아간 뒤 새로고침으로 기본 브랜치가 나아가면 실행 취소 목록이 비워져, 되돌아가며 버린 변경을 되찾을 수 없다(설계 7절이 받아들인 것).
- 작은 것: `restore`의 `unreachable!` 가지, `revive_folder`가 죽은 묶음을 모두 읽는 것, 몇몇 빠진 테스트(새 형식의 지점 거절, `set_draft` 실패 때의 되돌림, `run()`의 배선, 저장소 줄 더블클릭).
- 수정분의 재검토에서 나온 작은 것 셋(고치지 않음): 브랜치 이름이 앱 안의 검사에서 걸러졌을 때도 "GitHub에서 막아 두었습니다"로 알린다(화면에서는 닿기 어렵다, 지워지는 것은 없다). 다시 켠 직후 같은 이름의 탭을 읽는 사이에 그 저장소를 고치면 낡은 묶음 내용이 캐시에 잠깐 들어갈 수 있다. 오른쪽 패널을 기본보다 좁히면 변경 수가 단추 줄로 내려간다.
- 사라진 묶음의 탭이 활성 탭이었으면 옆 탭이 활성이 되고 선택이 그 탭의 저장소로 간다. 그때 원래 저장소의 실행 취소는 그 저장소를 다시 골라야 한다.

## 실제 앱에서 사람이 확인할 것

모의 백엔드와 테스트로는 볼 수 없는 것들이다.

1. **계정 둘을 나란히.** `AALIB_PROFILE=a npm run tauri dev`와 `AALIB_PROFILE=b …`로 창 둘을 띄워 서로 다른 계정으로 로그인한다. 값 없이 띄운 앱의 자료와 로그인이 그대로인지도 본다. 틀린 값(`AALIB_PROFILE=A-1`)이면 앱이 뜨지 않고 까닭을 말한다.
2. **같은 내용의 제안 둘 가운데 하나를 수락.** 수락 직후 트리의 배지와 받은 제안 목록에서 수락한 것과 같은 내용의 것이 함께 빠진다(버그 6, 7).
3. **수락 전에 주인이 게시.** 검토 탭을 연 채 기본 브랜치에 게시하면 검토 탭이 겹친 것을 다시 계산해 보여 준다(버그 8).
4. **올라간 브랜치 지우기.** 내 저장소의 브랜치, 내 사본의 브랜치, 열린 제안이 있는 브랜치(제안이 "거둠"으로 남는다), 한글 이름의 브랜치. 지운 뒤 GitHub에서도 없어졌는지 본다. 로그아웃한 채로는 로그인을 요구한다. 같은 이름으로 새 브랜치를 만들면 옛 "거둠" 표시가 따라오지 않는다.
5. **게시한 저장소에서 되돌아가기.** 지난 게시 시점으로 되돌아가 다시 게시한다: GitHub의 이력은 그대로이고 그 위에 게시 하나가 더해진다. 게시하기 전에 실행 취소하면 버린 변경과 "가져온 것"이 함께 돌아온다.
6. **되살리기.** 폴더째 지운 뒤 저장 지점 탭에서 폴더를 되살린다(내용째). 폴더가 없어진 묶음을 되살리면 폴더가 함께 돌아온다. 묶음이 없어진 AA는 "묶음 되살리기" 단추가 나온다.
7. **다시 켜기.** 탭 여럿과 펼친 폴더를 둔 채 껐다 켠다: 탭의 이름, 펼친 상태, 활성 탭의 묶음이 트리에서 골라져 보이는지. 계정을 바꾸면 그 계정의 펼침으로 바뀐다.
8. **트리.** 옮기기와 실행 취소를 빠르게 되풀이해도 줄이 겹치거나 옛 줄이 남지 않는다(버그 1).
9. **화면.** 제안 보내기 창의 메시지 칸 글자색, 오른쪽 패널을 접었을 때 브랜치 메뉴가 트리의 저장소 줄에서 열리는지, 탭에 마우스를 올렸을 때의 위치 표시.
