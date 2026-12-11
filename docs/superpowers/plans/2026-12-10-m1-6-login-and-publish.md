# AA 서고 M1-6 로그인과 게시 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** GitHub 계정으로 로그인해, 이 컴퓨터의 저장소를 공개 저장소로 처음 게시하고, 그 뒤로는 고친 것을 "게시" 한 번으로 올리며, 다른 기기에서 올린 변경을 받아 합칠 수 있게 한다.

**Architecture:** 저장소의 종류에 `Mine`(게시한 내 저장소)을 더한다. `Mine`에서 `refs/heads/main`은 "마지막으로 본 게시된 상태"이고 고친 것은 지금처럼 초안 ref에 쌓인다. 게시는 원격을 받아 보고, 앞서 있으면 `aa-merge`로 합친 뒤, 커밋 하나를 올리고 성공했을 때만 `main`을 옮긴다. 그래서 올리기에 실패해도 로컬은 그대로다. Git 전송은 `aa-app`(`aa-git`을 통해, 동기)이, GitHub REST와 로그인은 Tauri 껍데기(`app/src-tauri`, 비동기)가 맡는다. `aa-app`은 여전히 HTTP 클라이언트를 모른다. 토큰은 운영체제 키체인에만 둔다.

**Tech Stack:** 새 의존성 `keyring`(키체인), `tauri-plugin-opener`와 `@tauri-apps/plugin-opener`(브라우저 열기), `app/src-tauri`의 `aa-github`와 `tokio`(시험용 `wiremock`). 나머지는 기존 그대로다.

**Spec:** `docs/superpowers/specs/2026-12-09-aa-library-design.md` (3절 인증, 7.1절 저장과 게시, 7.3절 작성자 정보, 7.5절 병합, 7.6.1절의 "내 저장소" 구분, 8.5절의 게시 버튼과 색). PoC가 확인한 것: `docs/poc-findings.md`의 확인 항목 1~5, 14와 "M1에서 다뤄야 할 것" 1, 4, 5, 6, 9. 앞 계획이 남긴 것: `docs/superpowers/plans/2026-12-10-m1-5-mlt-and-history.md`의 "실행하며 바뀐 것".

## 이 계획의 범위

M1의 계획 여덟 가운데 여섯째다(1 형식·병합·색인, 2 구독해서 보기, 3 이 컴퓨터의 저장소와 편집, 4 옮기기와 복사, 5 MLT와 이력, **6 로그인과 게시**, 7 관리하는 저장소·제안·검토, 8 배포).

이 계획이 끝나면 혼자 쓰는 사람의 흐름이 닫힌다: 만들고, 고치고, 공개하고, 다른 컴퓨터에서 이어서 고친다.

이 계획에서 만들지 않는 것: 비공개 저장소(M2), 조직 아래에 만들기, 쓰기 권한 확인과 "관리하는 저장소"(계획 7), 빈 저장소나 AA 저장소가 아닌 저장소를 "AA 저장소로 쓰기 시작"(계획 7), 제안과 검토(계획 7), 겹친 항목을 사람이 고르기(계획 7의 검토 화면에서 만든다. 여기서는 기본값으로 합치고 결과만 보여 준다), GitHub의 저장소 지우기와 이름 바꾸기, 여러 계정 동시 로그인, 프록시 설정, 얕게 받기.

## 이 계획에서 정한 것

설계가 "제안"으로 남겼거나 말하지 않은 것이다. 검토할 때 이 목록을 먼저 본다.

계정:

1. **계정은 한 번에 하나다.** 토큰은 키체인의 항목 하나(서비스 `aa-library`, 계정 `github`)에, 로그인명과 계정 번호는 데이터 폴더의 `account.json`에 둔다. 토큰은 파일, 설정, 로그, 오류 값 어디에도 넣지 않는다.
2. **Client ID는 빌드할 때 넣는다.** 환경 변수 `AALIB_CLIENT_ID`를 `option_env!`로 읽는다. 없이 빌드한 앱은 로그인을 누르면 `login_unavailable`("이 빌드에서는 로그인할 수 없습니다")을 낸다. 스코프는 `public_repo` 하나다.
3. **로그인 창.** 코드를 크게 보여 주고 "코드 복사"와 "브라우저에서 열기"를 둔다. 승인을 기다리는 동안 창을 닫거나 "취소"를 누르면 기다리기를 멈춘다. 코드가 만료되면 "다시 시도"로 새 코드를 받는다.
4. **로그아웃은 토큰과 `account.json`만 지운다.** 게시한 내 저장소는 목록에 남고 계속 고칠 수 있다. 게시하려 하면 로그인을 묻는다.
5. **토큰이 거절되면(401, 올리기의 인증 실패) `login_expired`다.** 저장된 토큰은 지우지 않고 "다시 로그인해 주세요"와 로그인 단추를 보인다. 다시 로그인하면 덮어쓴다.

저장소의 종류:

6. **`RepoKind::Mine`을 더한다(JSON `"mine"`).** 고칠 수 있는 저장소는 `Local`과 `Mine`이다. 내용이 하나도 없는 `Mine`(GitHub에서 막 만든 빈 저장소를 등록한 것)은 고칠 수 없고 "아직 내용이 없습니다"로 보인다. 거기서 시작하는 일은 계획 7이 만든다.
7. **주인이 로그인한 계정이면 내 저장소다(설계 7.6.1절).** 주소를 등록할 때 주인이 로그인명과 같으면(대소문자 무시) `Mine`으로 들어간다. 로그인하는 순간, 이미 구독해 둔 저장소 가운데 주인이 그 계정인 것도 `Mine`으로 바뀐다. API를 부르지 않고 이름만 견준다.
8. **`Mine`은 로그아웃해도, 다른 계정으로 로그인해도 `Mine`으로 남는다.** 게시하지 않은 변경을 잃지 않게 하려는 것이다. 주인이 아닌 계정으로 게시하려 하면 `wrong_account`("이 저장소는 {owner} 계정의 것입니다")로 거절한다.
9. **`Mine`을 목록에서 빼는 것은 "이 컴퓨터에서 빼기…"다.** GitHub의 저장소는 그대로 두고 이 컴퓨터의 사본만 지운다. 게시하지 않은 변경이 있으면 그 수를 확인 창에 적는다.

게시한 저장소의 동작:

10. **`main`은 마지막으로 본 게시된 상태다.** 고친 것은 초안(`refs/aalib/draft`)에 있고, "게시하지 않은 변경"은 `main`과 초안의 차이다(M1-3의 `pending` 그대로). 게시한 저장소에는 저장 지점이 따로 없다. 게시가 곧 이력의 한 줄이다.
11. **게시는 이렇게 한다.** 원격의 `main`을 받아 본다 → `main`과 같으면 초안의 내용으로 커밋 하나를 만든다 → 다르면 공통 조상을 기준으로 원격(게시된 쪽)과 초안(얹을 쪽)을 `aa_merge::merge`로 합친 내용으로, 원격의 끝을 부모로 하는 커밋 하나를 만든다 → 올린다 → 성공하면 `main`을 그 커밋으로 옮기고 초안과 실행 취소 목록을 비운다. 올리기에 실패하면 ref를 하나도 바꾸지 않는다. 올리는 사이에 원격이 또 앞서면(`NotFastForward`) 처음부터 한 번 더 하고, 그래도 안 되면 `busy_remote`("다른 곳에서 방금 게시했습니다. 다시 시도해 주세요")다.
12. **겹친 것은 묻지 않고 기본값으로 합친다(설계 7.1절).** 본문이 겹치면 둘 다 남고, 한쪽이 지우고 한쪽이 고쳤으면 남고, 나머지 필드는 게시된 쪽이다(`Field::allowed`의 첫째). 게시 창은 누르기 전에 "올라갈 변경", "먼저 받아 합칠 변경", "겹쳐서 이렇게 합친 것"을 보여 준다.
13. **새로고침도 합친다.** 원격이 앞서 있고 초안이 없으면 `main`을 원격으로 옮긴다. 초안이 있으면 11과 같은 병합으로 새 초안을 만들고(부모는 원격의 끝) `main`을 옮긴다. 이때 실행 취소 목록은 비운다(옛 단계는 옛 `main` 위의 것이다). 겹친 것이 있었으면 "받아 온 변경과 겹친 것 N건을 합쳤습니다"를 알린다. 받기에는 토큰을 쓰지 않는다(공개 저장소).
14. **원격과 공통 조상이 없으면 거절한다.** GitHub의 저장소가 통째로 바뀐 경우다. `remote_replaced`("GitHub의 저장소가 다른 내용으로 바뀌어 합칠 수 없습니다")를 내고 로컬은 건드리지 않는다.
15. **게시 커밋의 설명.** 메모를 적으면 메모, 비우면 요약("AA 3개 추가, 1개 수정")을 화면이 만들어 보낸다(저장 지점과 같다). 작성자는 `로그인명 <번호+로그인명@users.noreply.github.com>`이다.

처음 게시:

16. **이 컴퓨터의 저장소는 "GitHub에 게시…"로 공개한다.** 옵션 띠의 단추는 설계대로 "저장 지점 만들기"로 남고, 처음 게시는 저장소 메뉴와 우클릭 메뉴에 있다. 게시한 저장소에서는 그 자리의 단추가 "게시"가 된다. 단축키 `Mod+Shift+P`는 로컬에서는 저장 지점, 게시한 저장소에서는 게시다.
17. **처음 게시 창.** 저장소 이름(영문자, 숫자, `-`, `_`, `.`; 1~100자; `.git`으로 끝나지 않음)을 묻는다. 기본값은 제목에서 만든다: 공백은 `-`로 바꾸고, 쓸 수 없는 글자는 버리고, 이어진 `-`는 하나로 줄이고, 앞뒤의 `-`와 `.`을 뗀다("My AA 모음" → `My-AA`). 남는 것이 없으면 `aa-library`다. "누구나 볼 수 있는 공개 저장소가 만들어집니다. 지금까지의 저장 지점 N개도 이력으로 함께 올라갑니다."를 적는다. GitHub 저장소의 설명은 매니페스트의 제목이다. topic `aa-repo`를 붙인다.
18. **작성자를 계정으로 바꿔 올린다(설계 7.3절의 제안).** 올리기 전에 `main`의 모든 커밋을 같은 내용, 같은 시각, 계정 작성자로 다시 만든다. 저장 지점 이후 변경이 있으면 그것이 맨 위의 커밋 하나가 된다(설명은 15와 같다). 커밋 ID가 모두 바뀌므로 실행 취소 목록은 비우고, 화면은 그 저장소의 저장 지점 탭과 이전 모습 탭을 닫는다.
19. **성공하면 저장소의 키가 바뀐다.** `@local/<id>`가 `<로그인명>/<이름>`이 되고, 폴더를 `repos/<로그인명>/<이름>.git`으로 옮기고, 목록 항목과 색인을 새 키로 바꾼다. 화면은 열린 탭과 고른 것, 기억해 둔 탭을 새 키로 돌린다. ref와 폴더는 올리기에 성공한 뒤에만 바꾼다.
20. **같은 이름이 이미 있으면.** 내 계정에 그 이름의 저장소가 있고 비어 있으면 그대로 쓴다(지난번에 만들기만 하고 올리기에 실패한 경우를 다시 시도할 수 있게). 비어 있지 않으면 `name_taken`("그 이름의 저장소가 이미 있습니다")이다.
21. **이미 같은 키를 구독하고 있으면** `already_added`로 거절하고 다른 이름을 고르게 한다.

오류와 한도:

22. **새 오류 코드:** `login_required`, `login_expired`, `login_unavailable`, `login_denied`, `login_timeout`(코드 만료), `wrong_account{owner}`, `name_taken`, `remote_replaced`, `busy_remote`, `no_permission`(HTTP 403으로 거절된 올리기), `push_declined{reason}`(서버가 거절, 사유는 GitHub의 글 그대로), `rate_limited{retryAt}`(1차·2차 호출 한도).
23. **게시와 새로고침은 그 저장소의 편집 잠금을 잡는다.** 올리는 동안의 편집은 기다린다. 화면은 게시 창을 띄운 채 "게시하는 중…"을 보인다.

## Global Constraints

- 화면의 문구에 Git 용어(커밋, 푸시, 브랜치, 머지, 리모트, fork, PR)를 쓰지 않는다. "게시", "저장 지점", "받아 오기", "합치기"를 쓴다. 문구는 모두 `app/src/i18n/ko.ts`의 키로 둔다.
- Rust가 화면에 넘기는 오류는 문구가 아니라 코드와 값이다(`AppError`, `#[serde(tag = "code", rename_all = "snake_case")]`). 화면에 넘기는 타입의 필드는 `camelCase`다.
- 토큰은 키체인 밖에 남기지 않는다. `Debug`, 오류 값, 로그, 원격 주소 문자열에 넣지 않는다. 토큰을 담는 타입의 `Debug`는 값을 가린다.
- 실제 이메일을 커밋에 넣지 않는다. 게시한 커밋의 작성자는 `aa_git::noreply_signature`만 쓴다.
- 색: 노랑은 게시하지 않은 것(설계 8.5절). 색 값은 `theme`의 변수만 쓴다.
- 가짜 백엔드(`app/src/api/mock*.ts`)는 Rust와 같은 규칙으로 동작한다(오류 코드, 키가 바뀌는 시점, 무엇이 비워지는지).
- 자동 시험은 인터넷을 쓰지 않는다. Git 원격은 `Library::open_with`의 `RemoteResolver`로 `file://`의 bare 저장소를, REST는 `wiremock`을 쓴다.
- 커밋: 작성자 `tunarider <tunarider@tunaground.net>`, 끝에 `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`. 푸시하지 않고 원격을 더하지 않는다.
- 끝낼 때: `cargo test --workspace`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo fmt --check`, `npm --prefix app test`, `npm --prefix app run build`.

## Review Focus

1. **올리기가 중간에 실패한 뒤의 상태.** 네트워크가 끊기거나 서버가 거절하면 `main`, 초안, 실행 취소 목록, 목록 항목, 폴더가 모두 그대로여야 하고, 다시 눌러 성공할 수 있어야 한다. 처음 게시에서 GitHub 저장소만 만들어지고 올리기가 실패한 뒤의 재시도도 같다. → Task 3, 4, 5의 시험.
2. **다른 기기에서 같은 묶음 끝에 AA를 더한 뒤의 게시.** 양쪽의 AA가 모두 남고, 내 초안의 변경이 사라지지 않는다. → Task 3의 `publish_merges_when_remote_is_ahead`.
3. **토큰이 드러나는 곳.** `Debug` 출력, `AppError`의 `Internal.detail`, `account.json`, 원격 주소. → Task 2와 6의 시험.
4. **로그인을 기다리다 창을 닫음.** 기다리기가 멈추고, 그 뒤에 온 승인이 조용히 로그인시키지 않는다. → Task 6의 `cancelled_login_does_not_sign_in`.
5. **키가 바뀐 뒤의 화면.** 열린 묶음 탭이 "없어짐"이 되지 않고 새 키로 이어지며, 앱을 다시 켜도 기억한 탭이 열린다. → Task 9의 시험.

---

### Task 1: aa-git과 aa-github 보강

**Files:**
- Modify: `crates/aa-git/src/remote.rs`, `crates/aa-git/src/snapshot.rs`, `crates/aa-git/src/lib.rs`
- Modify: `crates/aa-github/src/rest.rs`, `crates/aa-github/src/lib.rs`

**Interfaces:**
- Produces (`aa-git`, `impl Store`):
  - `fn fetch_branch(&self, url: &str, branch: &str, into_ref: &str, token: Option<&str>) -> Result<Option<Oid>, GitError>`: 원격의 `refs/heads/<branch>`를 `into_ref`로 강제로 받는다. 원격이 비었거나 그 브랜치가 없으면 `into_ref`를 건드리지 않고 `None`.
  - `fn push_commit(&self, url: &str, commit: Oid, branch: &str, token: &str) -> Result<(), GitError>`: `refs/aalib/outgoing`을 `commit`으로 두고 `refs/aalib/outgoing:refs/heads/<branch>`를 강제 없이 올린 뒤, 성공하든 실패하든 그 임시 ref를 지운다. 오류는 `push`와 같다.
  - `fn rewrite_authors(&self, tip: Oid, sig: &Signature) -> Result<Oid, GitError>`: `tip`에서 첫 부모를 따라 뿌리까지의 커밋을 같은 트리, 같은 설명, 같은 시각(작성 시각과 커밋 시각 모두 원래의 작성 시각), 작성자와 커미터 `sig`로 다시 만들어 새 끝을 돌려준다. ref는 건드리지 않는다. 부모가 둘 이상인 커밋을 만나면 `GitError::BadPath`가 아니라 새 변형 `GitError::NotLinear`로 실패한다.
  - `GitError::NotLinear`("이력이 한 줄이 아닙니다").
- Produces (`aa-github`):
  - `ApiError::NameExists`: `create_repo`가 422이고 `errors[]`에 `"name already exists"`가 든 `message`가 있을 때. 그 밖의 422는 `Validation { message }`에 `errors[].message`를 `; `로 이어 붙인다(PoC 6번).
  - `ApiError::RateLimited { reset_epoch }`가 2차 한도도 덮는다: 403이나 429에 `retry-after: N`이 있으면 `reset_epoch = 지금 + N`(PoC 9번). `x-ratelimit-remaining: 0`인 403은 지금처럼 `x-ratelimit-reset`.
  - `async fn set_topics(&self, owner: &str, name: &str, topics: &[&str]) -> Result<(), ApiError>` (`PUT /repos/{owner}/{name}/topics`, 본문 `{"names": [...]}`).

- [ ] **Step 1: aa-git의 실패하는 시험을 쓴다** (`remote.rs`와 `snapshot.rs`의 `tests`, 원격은 `tempfile`의 bare 저장소를 `file://`로)

```rust
// fetch_branch_reads_main_into_the_named_ref   (원격 main의 끝 == 돌려준 값 == tip("refs/aalib/incoming"), 로컬 main은 그대로)
// fetch_branch_on_empty_remote_is_none         (None, into_ref 없음)
// fetch_branch_without_that_branch_is_none     (원격에 dev만 있을 때 "main" → None)
// push_commit_moves_remote_main_and_removes_the_temp_ref
// push_commit_behind_remote_is_not_fast_forward (원격이 앞서면 NotFastForward, 임시 ref 없음, 원격 그대로)
// rewrite_authors_keeps_trees_messages_and_times
//   커밋 3개(작성자 local, 시각 1000/2000/3000) → 새 끝에서 first_parents 3개,
//   각 tree_of·message·time이 원본과 같고 author가 sig, 원본 커밋 ID와는 모두 다름
// rewrite_authors_is_stable                    (같은 입력으로 두 번 → 같은 Oid)
// rewrite_authors_rejects_a_merge_commit       (NotLinear)
```

- [ ] **Step 2: 실패를 확인한다.** Run: `cargo test -p aa-git` — Expected: 위 시험이 컴파일 오류 또는 FAIL
- [ ] **Step 3: 세 함수와 `NotLinear`를 구현한다.** `rewrite_authors`는 뿌리부터 차례로 다시 만든다(재귀하지 않는다). `Store::time`이 작성 시각을 주는지 확인하고, 아니면 작성 시각을 읽는 내부 함수를 쓴다.
- [ ] **Step 4: aa-github의 실패하는 시험을 쓴다** (`rest.rs`의 `tests`, `wiremock`)

```rust
// create_repo_name_exists_is_its_own_error
//   422 {"message":"Repository creation failed.","errors":[{"resource":"Repository","code":"custom","field":"name","message":"name already exists on this account"}]} → ApiError::NameExists
// validation_error_keeps_the_details           (다른 422 → Validation.message에 errors[].message가 든다)
// secondary_rate_limit_reads_retry_after       (403 + retry-after: 60 → RateLimited, reset_epoch가 지금+55..=지금+65)
// set_topics_puts_names                        (PUT /repos/a/b/topics, 본문 {"names":["aa-repo"]}, Accept 헤더는 다른 요청과 같다)
```

- [ ] **Step 5: 구현하고 두 크레이트의 시험을 통과시킨다.** Run: `cargo test -p aa-git -p aa-github` — Expected: PASS
- [ ] **Step 6: Commit** — `feat(git,github): 브랜치 하나 받기와 올리기, 작성자 바꾸기, 이름 충돌과 호출 한도 구분`

---

### Task 2: 내 저장소라는 종류 (aa-app)

**Files:**
- Modify: `crates/aa-app/src/registry.rs`, `library.rs`, `local.rs`, `draft.rs`, `edit.rs`, `copy.rs`, `import.rs`, `restore.rs`, `pending.rs`, `view.rs`, `error.rs`, `lib.rs`
- Create: `crates/aa-app/src/account.rs`
- Test: `crates/aa-app/tests/mine.rs`

**Interfaces:**
- Produces:
  - `RepoKind::Mine` (serde `"mine"`).
  - `pub struct Credentials { pub login: String, pub id: u64, token: String }`, `Credentials::new(login, id, token)`, `fn token(&self) -> &str`, `fn signature(&self) -> aa_git::Signature`(= `noreply_signature`). `Debug`는 `token`을 `"***"`로 찍는다.
  - `impl Library`: `pub(crate) fn editable_entry(&self, key: &str) -> Result<RepoEntry, AppError>` — `Local`이나 `Mine`이면 항목, 아니면 `ReadOnly`. 지금 `kind != RepoKind::Local`로 거절하던 편집 경로(`edit`, `copy`의 받는 쪽, `import`, `restore`, `undo`/`redo`, `pending`)가 모두 이것을 쓴다. `save_point`는 `Local`만 받는다(`Mine`이면 `ReadOnly`).
  - `pub fn subscribe_as(&self, input: &str, login: Option<&str>) -> Result<RepoEntry, AppError>`: 주인이 `login`과 같으면(ASCII 대소문자 무시) `kind = Mine`. `subscribe(input)`은 `subscribe_as(input, None)`이다.
  - `pub fn claim_owned(&self, login: &str) -> Result<Vec<String>, AppError>`: 주인이 `login`인 `Subscription`을 `Mine`으로 바꾸고 바뀐 키를 돌려준다.
  - `unsubscribe`가 `Mine`도 받는다: 편집 잠금을 잡고, 초안과 실행 취소 목록까지 함께 지운다. `Local`은 지금처럼 `ReadOnly`.
  - `RepoInfo.dirty`가 `Mine`에서도 초안이 있으면 참이다. `is_dirty`와 `reindex`의 `drop_redundant_draft`도 `Mine`을 포함한다.
  - 새 `AppError` 변형(정한 것 22): `LoginRequired`, `LoginExpired`, `LoginUnavailable`, `LoginDenied`, `LoginTimeout`, `WrongAccount { owner: String }`, `NameTaken`, `RemoteReplaced`, `BusyRemote`, `NoPermission`, `PushDeclined { reason: String }`, `RateLimited { retry_at: u64 }`(JSON `retryAt`).
  - `From<GitError> for AppError`의 올리기 쪽 대응: `Forbidden → NoPermission`, `PushDeclined{reason} → PushDeclined{reason}`, `NotFastForward → BusyRemote`. `Auth`와 `Forbidden`은 받기(구독, 새로고침)에서는 지금의 대응을 지킨다: 변환 함수를 둘로 나눈다(`From`은 읽기용 그대로, 올리기용 `pub(crate) fn push_error(e: GitError) -> AppError`에서 `Auth → LoginExpired`).

- [ ] **Step 1: 실패하는 시험을 쓴다** (`tests/mine.rs`; 원격은 `tests/live.rs`가 쓰는 방식 그대로 `file://` bare 저장소와 `open_with`)

```rust
// subscribing_my_own_repo_makes_it_mine        (subscribe_as("me/lib", Some("Me")) → kind Mine, repos()의 kind도 mine)
// subscribing_without_login_is_a_subscription
// claim_owned_converts_only_my_subscriptions   (me/a, other/b 구독 → claim_owned("me") == ["me/a"], 다시 부르면 [])
// mine_can_be_edited_and_tracks_pending        (edit 성공, repos().dirty, pending 1건, undo 뒤 dirty false)
// mine_refuses_save_point                      (ReadOnly)
// empty_mine_cannot_be_edited                  (빈 원격을 Mine으로 등록 → edit은 Internal이 아니라 ReadOnly)
// unsubscribe_removes_mine_with_its_draft      (폴더 없음, 목록 없음, 색인 없음, 다시 등록하면 dirty false)
// subscription_still_read_only                 (기존 동작)
// registry_round_trips_mine                    (library.json에 "mine", 다시 열어도 Mine)
// credentials_debug_hides_the_token            (format!("{:?}", c)에 토큰 글이 없다)
// push_error_maps_auth_to_login_expired        (Auth → LoginExpired, Forbidden → NoPermission, NotFastForward → BusyRemote)
// error_codes_serialize                        (json!(RateLimited{retry_at: 5}) == {"code":"rate_limited","retryAt":5} 등 새 변형 전부)
```

- [ ] **Step 2: 실패를 확인한다.** Run: `cargo test -p aa-app --test mine` — Expected: 컴파일 오류
- [ ] **Step 3: 구현한다.** `empty_mine_cannot_be_edited`는 `editable_entry`가 `main`이 없는 `Mine`을 `ReadOnly`로 거절하게 해서 맞춘다.
- [ ] **Step 4: 통과를 확인한다.** Run: `cargo test -p aa-app` — Expected: PASS (기존 시험 포함)
- [ ] **Step 5: Commit** — `feat(app-core): 게시한 내 저장소라는 종류와 새 오류 코드`

---

### Task 3: 게시와 받아 합치기 (aa-app)

**Files:**
- Create: `crates/aa-app/src/publish.rs`
- Modify: `crates/aa-app/src/library.rs`(`refresh`), `view.rs`, `lib.rs`
- Test: `crates/aa-app/tests/publish.rs`

**Interfaces:**
- Consumes: Task 1의 `fetch_branch`, `push_commit`; Task 2의 `Credentials`, `editable_entry`, `push_error`; `aa_merge::{merge, diff, summarize, Choices}`; `pending.rs`의 `describe`와 `SummaryView`.
- Produces:

```rust
pub const INCOMING_REF: &str = "refs/aalib/incoming";

#[derive(Serialize)] #[serde(rename_all = "camelCase")]
pub struct ConflictView {
    /// "item" | "bundle" | "folder" | "manifest"
    pub target: String,
    pub id: Option<String>,
    /// 화면에 보일 이름(AA 제목이나 첫 줄, 묶음 제목, 폴더 이름). 매니페스트는 None
    pub label: Option<String>,
    /// "body" | "title" | "tags" | "name" | "parent" | "source" | "description" | "language" | "existence" | "extra"
    pub field: String,
    /// "published" | "other" | "keep_both" | "delete" | "keep"
    pub resolution: String,
}

#[derive(Serialize)] #[serde(rename_all = "camelCase")]
pub struct PublishPreview {
    /// 올라갈 변경(합친 뒤의 내용과 원격의 차이)
    pub outgoing: SummaryView,
    /// 먼저 받아 합칠 변경(main과 원격의 차이). 원격이 그대로면 None
    pub incoming: Option<SummaryView>,
    pub conflicts: Vec<ConflictView>,
    /// 병합이 구조를 바로잡은 건수(맨 위로 옮김 등)
    pub cleanups: usize,
}

#[derive(Serialize)] #[serde(rename_all = "camelCase")]
pub struct PublishOutcome { pub published: bool, pub merged: bool, pub conflicts: usize }

#[derive(Serialize)] #[serde(rename_all = "camelCase")]
pub struct RefreshOutcome { pub changed: bool, /* 새로 */ pub merged_conflicts: usize }

impl Library {
    /// 원격을 받아 보고 무엇이 올라갈지 계산한다. ref는 INCOMING_REF만 바뀐다.
    pub fn publish_preview(&self, key: &str) -> Result<PublishPreview, AppError>;
    /// 정한 것 11. 올릴 것이 없으면 published: false.
    pub fn publish(&self, key: &str, creds: &Credentials, message: &str) -> Result<PublishOutcome, AppError>;
}
```

  - `publish`와 `publish_preview`는 `Mine`만 받는다(`Local`이면 `ReadOnly`). `publish`는 `creds.login`이 주인과 다르면 `WrongAccount { owner }`, `message`가 비면 `InvalidName`.
  - `refresh`가 `Mine`에서 정한 것 13대로 동작한다. 편집 잠금을 잡는다.
  - 병합의 조상은 `store.merge_base(main, 원격)`이고 없으면 `RemoteReplaced`. `MergeError::Invalid`는 `Damaged`가 아니라 `Internal`로 낸다(계획 7이 안내를 만든다).

- [ ] **Step 1: 실패하는 시험을 쓴다** (`tests/publish.rs`. "다른 기기"는 같은 원격을 가리키는 두 번째 `Library`다)

```rust
// publish_uploads_one_commit_and_clears_the_draft
//   Mine에 AA 추가 → publish("AA 1개 추가") → 원격 main의 끝 == 로컬 main, 설명·작성자(noreply) 확인,
//   draft 없음, dirty false, undo 할 것 없음, history 첫 줄이 그 설명
// publish_with_nothing_to_publish_is_false     (원격도 그대로)
// publish_merges_when_remote_is_ahead
//   기기 B가 같은 묶음 끝에 AA "b"를 게시. 기기 A는 받지 않은 채 같은 묶음 끝에 "a"를 더하고 publish →
//   merged: true, 원격의 묶음에 원래 것 + "b" + "a"가 모두 있다, 새 커밋의 부모는 B의 커밋 하나
// publish_reports_conflicts_with_defaults
//   A와 B가 같은 AA의 본문을 다르게 고침 → conflicts: 1, 원격에 두 본문이 모두 있다(keep_both)
// publish_preview_shows_outgoing_incoming_and_conflicts
//   위 상황에서 preview: outgoing이 비지 않음, incoming Some, conflicts[0] == {target:"item", field:"body", resolution:"keep_both", label: Some(..)}
//   preview 뒤에 main·draft·색인은 그대로다
// failed_push_leaves_everything_as_it_was
//   원격 폴더를 지워 올리기를 실패시킴 → Err(Network 또는 NotFoundOrPrivate), main·draft·undo 가능 여부·pending이 그대로.
//   원격을 되돌려 놓고 다시 publish → 성공
// publish_as_another_account_is_refused        (WrongAccount{owner:"me"}, 원격 그대로)
// publish_on_local_is_read_only
// unrelated_remote_is_refused                  (원격 main을 뿌리가 다른 커밋으로 강제로 바꿈 → publish와 refresh 모두 RemoteReplaced, 로컬 그대로)
// refresh_fast_forwards_without_a_draft        (B가 게시 → A refresh → changed: true, main == 원격, 색인에 B의 AA)
// refresh_rebuilds_the_draft_on_top_of_incoming
//   A에 초안, B가 게시 → A refresh → main == 원격, 초안의 부모가 원격의 끝, pending에는 A의 변경만,
//   B의 AA도 보인다, undo 할 것 없음
// refresh_reports_merged_conflicts             (본문이 겹친 경우 mergedConflicts: 1)
// refresh_that_changes_nothing_keeps_undo      (원격이 그대로면 실행 취소 목록을 비우지 않는다)
// publish_waits_for_a_running_edit             (edit_lock을 잡은 동안 publish가 끝나지 않는다. local.rs의 delete_local_waits_for_a_running_edit와 같은 방식)
```

- [ ] **Step 2: 실패를 확인한다.** Run: `cargo test -p aa-app --test publish` — Expected: 컴파일 오류
- [ ] **Step 3: 구현한다.** 병합한 `Snapshot`을 커밋으로 쓸 때는 `commit_snapshot`이 ref를 요구하므로, 원격의 끝과 병합 결과의 차이를 `FileChange`로 만들어 `commit_changes(원격의 끝, &[원격의 끝], ..)`를 쓴다(M1-3의 편집이 `FileChange`를 만드는 함수를 `pub(crate)`로 열어 다시 쓴다. 바뀐 묶음만 쓴다). `NotFastForward`에서의 재시도는 한 번이다.
- [ ] **Step 4: 통과를 확인한다.** Run: `cargo test -p aa-app` — Expected: PASS
- [ ] **Step 5: 규모를 잰다.** `tests/scale.rs`에 `#[ignore]` 시험 `publish_scale`: 묶음 1,000개(AA 100,000개)인 `Mine`에서 AA 하나를 고치고 `publish_preview`와 `publish`(원격이 그대로일 때), 그리고 원격이 묶음 10개를 바꾼 뒤의 `refresh`(초안 있음)를 잰다. 상한은 각각 2초. 수치를 보고에 적는다.
- [ ] **Step 6: Commit** — `feat(app-core): 게시와 받아 온 변경 합치기`

---

### Task 4: 처음 게시 (aa-app)

**Files:**
- Create: `crates/aa-app/src/first_publish.rs`
- Modify: `crates/aa-app/src/address.rs`(이름 검사를 밖에서 쓰게), `library.rs`, `lib.rs`
- Test: `crates/aa-app/tests/first_publish.rs`

**Interfaces:**
- Consumes: Task 1의 `rewrite_authors`, `push_commit`, `remote_is_empty`; Task 2의 `Credentials`, `push_error`.
- Produces:

```rust
#[derive(Serialize)] #[serde(rename_all = "camelCase")]
pub struct FirstPublishCheck {
    /// 제목에서 만든 이름의 기본값. 쓸 글자가 없으면 "aa-library"
    pub suggested_name: String,
    /// 함께 올라갈 저장 지점 수("init" 커밋은 세지 않는다)
    pub save_points: usize,
    /// 저장 지점 이후 변경이 있다(맨 위의 커밋 하나가 된다)
    pub has_pending: bool,
    /// 저장소의 제목(GitHub 저장소의 설명으로 쓴다)
    pub title: String,
}

/// 저장소 이름으로 쓸 수 있으면 다듬은 값. 아니면 BadAddress.
pub fn clean_repo_name(input: &str) -> Result<String, AppError>;

impl Library {
    pub fn first_publish_check(&self, key: &str) -> Result<FirstPublishCheck, AppError>;
    /// GitHub에 `creds.login/name` 저장소가 이미 있다고 보고(만드는 것은 부르는 쪽의 일) 정한 것 18, 19를 한다.
    /// `pending_message`는 저장 지점 이후 변경으로 만드는 커밋의 설명이다(변경이 없으면 쓰지 않는다).
    pub fn first_publish(&self, key: &str, creds: &Credentials, name: &str, pending_message: &str) -> Result<RepoInfo, AppError>;
}
```

  - `first_publish`의 순서: 검사(`Local`이 아니면 `ReadOnly`; 이름; 새 키가 이미 목록에 있으면 `AlreadyAdded`; `pending_message`가 비었는데 변경이 있으면 `InvalidName`) → 편집 잠금과 두 키의 `begin` → 원격이 비어 있지 않으면 `NameTaken` → 초안이 있으면 그 내용으로 커밋(부모 `main`) → `rewrite_authors` → `push_commit(.., "main", ..)` → 여기까지 실패하면 ref·폴더·목록을 바꾸지 않고 끝 → `main`을 새 끝으로, 초안 삭제, 실행 취소 목록 삭제 → 폴더를 새 자리로 옮김 → 목록에서 옛 항목을 빼고 새 항목(`kind: Mine`, `added_at`은 옛 값, `refreshed_at: now`)을 넣음 → 색인에서 옛 키를 지우고 새 키로 맞춤.
  - 올린 뒤의 로컬 단계가 실패하면(폴더 옮기기 등) `Internal`을 내되, 다시 열었을 때 회복되게 한다: 옛 자리에 남은 저장소는 그대로 `Local`로 열리고, 사람이 그 주소를 등록하면(`subscribe_as`) 게시된 내용을 받는다. 이 한계를 함수 주석에 적는다.

- [ ] **Step 1: 실패하는 시험을 쓴다**

```rust
// check_suggests_a_name_and_counts_save_points
//   제목 "My AA 모음", 저장 지점 2개, 초안 있음 → {suggestedName:"My-AA", savePoints:2, hasPending:true, title:"My AA 모음"}
// check_falls_back_when_the_title_has_no_usable_letters   ("얼굴 모음" → "aa-library")
// clean_repo_name_rules      ("a b" → Err, ".git"로 끝남 → Err, "." ".." → Err, 101자 → Err, "aa_lib-1.x" → Ok)
// first_publish_moves_the_repo_under_the_account
//   돌려준 RepoInfo: key "me/my-aa", kind mine, dirty false. 옛 키는 repos()에 없다.
//   repos/@local/<id>.git 없음, repos/me/my-aa.git 있음. children/search가 새 키로 답한다. 옛 키로는 UnknownRepo
// first_publish_uploads_history_under_the_account_author
//   원격 main의 커밋 수 == init + 저장 지점 2 + 변경 1, 모든 커밋의 작성자가 noreply, 설명과 시각이 원래와 같다,
//   맨 위 커밋의 설명 == pending_message. 어느 커밋에도 "local@aalibrary.invalid"가 없다
// first_publish_without_pending_adds_no_commit
// first_publish_into_a_non_empty_remote_is_name_taken     (로컬은 그대로 Local)
// first_publish_failure_changes_nothing
//   원격 주소가 없는 경로 → Err. 키·폴더·main의 커밋 ID·초안·undo 가능 여부가 그대로. 원격을 만들어 다시 하면 성공
// first_publish_refuses_a_key_already_subscribed          (AlreadyAdded)
// first_publish_keeps_the_added_time_and_title
// history_after_first_publish_reads_the_rewritten_points  (history()가 같은 설명·같은 수의 줄을 준다)
```

- [ ] **Step 2: 실패를 확인한다.** Run: `cargo test -p aa-app --test first_publish` — Expected: 컴파일 오류
- [ ] **Step 3: 구현한다.**
- [ ] **Step 4: 통과를 확인한다.** Run: `cargo test -p aa-app` — Expected: PASS
- [ ] **Step 5: Commit** — `feat(app-core): 이 컴퓨터의 저장소를 처음 게시하기`

---

### Task 5: 계정 (Tauri 껍데기)

**Files:**
- Create: `app/src-tauri/src/account.rs`
- Modify: `app/src-tauri/src/lib.rs`, `app/src-tauri/Cargo.toml`, `app/src-tauri/capabilities/default.json`, `app/package.json`

**Interfaces:**
- Consumes: `aa_github::{Endpoints, request_device_code, poll_for_token, Client, AuthError, ApiError}`; Task 2의 `Credentials`, `Library::claim_owned`.
- Produces:

```rust
pub trait Secrets: Send + Sync {
    fn get(&self) -> Result<Option<String>, AppError>;
    fn set(&self, token: &str) -> Result<(), AppError>;
    fn clear(&self) -> Result<(), AppError>;
}
pub struct Keychain;                 // keyring: 서비스 "aa-library", 계정 "github"
pub struct MemorySecrets(Mutex<Option<String>>);   // 시험용

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct Account { pub login: String, pub id: u64 }

#[derive(Serialize)] #[serde(rename_all = "camelCase")]
pub struct LoginPrompt { pub user_code: String, pub verification_uri: String, pub expires_in: u64 }

pub struct Accounts { /* data_dir, secrets, endpoints, client_id: Option<String>, pending: Mutex<Option<(u64 /*세대*/, DeviceCode)>> */ }

impl Accounts {
    pub fn new(data_dir: PathBuf, secrets: Box<dyn Secrets>, ep: Endpoints, client_id: Option<String>) -> Accounts;
    /// account.json이 있고 토큰도 있을 때만 Some. 하나만 있으면 남은 쪽을 지우고 None.
    pub fn current(&self) -> Result<Option<Account>, AppError>;
    pub fn credentials(&self) -> Result<Credentials, AppError>;       // 없으면 LoginRequired
    pub async fn login_start(&self) -> Result<LoginPrompt, AppError>; // client_id가 없으면 LoginUnavailable
    /// 승인을 기다린다. 그사이 login_cancel이나 새 login_start가 있었으면 토큰을 저장하지 않고 LoginDenied.
    pub async fn login_wait(&self, sleep: impl Fn(Duration) -> F) -> Result<Account, AppError>;
    pub fn login_cancel(&self);
    pub fn logout(&self) -> Result<(), AppError>;
}

/// ApiError → AppError: Unauthorized → LoginExpired, Forbidden → NoPermission, RateLimited → RateLimited{retry_at},
/// NameExists → NameTaken, Http → Network, 나머지 → Internal(상태 코드와 GitHub의 글만. 토큰과 주소는 넣지 않는다)
pub fn api_error(e: ApiError) -> AppError;
/// AuthError → AppError: Expired → LoginTimeout, Denied → LoginDenied, DeviceFlowDisabled → LoginUnavailable, Http → Network
pub fn auth_error(e: AuthError) -> AppError;
```

  - Tauri 명령: `account() -> Option<Account>`, `login_start() -> LoginPrompt`, `login_wait() -> Account`(성공하면 `Library::claim_owned(login)`을 부르고 나서 돌려준다), `login_cancel()`, `logout()`, `open_external(url: String)`(`https://github.com/`으로 시작하는 주소만 `tauri-plugin-opener`로 연다. 아니면 `BadAddress`).
  - `AppState`가 `Accounts`를 함께 든다. `run()`에서 `Keychain`, `Endpoints::default()`, `option_env!("AALIB_CLIENT_ID")`로 만든다.
  - 권한: `opener:allow-open-url`은 넣지 않는다(화면이 플러그인을 직접 부르지 않고 `open_external` 명령만 쓴다).

- [ ] **Step 1: 실패하는 시험을 쓴다** (`account.rs`의 `tests`, `wiremock`으로 `web`과 `api`를 모두 가짜로, `MemorySecrets`, `sleep`은 바로 끝나는 것)

```rust
// login_stores_token_in_secrets_and_account_in_file
//   device/code → access_token → /user {login:"Me", id:42} → Account{login:"Me", id:42},
//   secrets.get() == Some(토큰), account.json == {"login":"Me","id":42} (토큰 글이 파일에 없다)
// login_without_client_id_is_unavailable
// denied_login_stores_nothing                  (access_denied → LoginDenied)
// expired_code_is_login_timeout
// cancelled_login_does_not_sign_in
//   login_start → login_cancel → 그 뒤 토큰 응답이 와도 login_wait는 LoginDenied, secrets 비어 있음, account.json 없음
// second_login_start_cancels_the_first_wait
// logout_clears_both
// current_requires_both_token_and_file          (파일만 있으면 None이 되고 파일도 지워진다)
// credentials_without_login_is_login_required
// api_error_never_carries_the_token             (Unauthorized/Forbidden/Status를 바꾼 AppError의 JSON에 토큰 글이 없다)
// open_external_refuses_other_hosts             (do_open_external의 주소 검사만 시험: "https://example.com", "file:///etc", "https://github.com.evil.io" → BadAddress)
```

- [ ] **Step 2: 실패를 확인한다.** Run: `cargo test -p aa-library-app account` — Expected: 컴파일 오류
- [ ] **Step 3: 구현한다.** 의존성: `keyring`(aa-poc와 같은 판), `aa-github`, `tauri-plugin-opener = "2"`, `tokio`(dev, `macros`와 `rt-multi-thread`), `wiremock`(dev). `Keychain`의 오류 글에는 키체인이 준 글을 그대로 싣지 않고 `Internal { detail: "keychain" }`만 낸다.
- [ ] **Step 4: 통과를 확인한다.** Run: `cargo test -p aa-library-app` — Expected: PASS
- [ ] **Step 5: Commit** — `feat(app): GitHub 로그인과 키체인에 두는 토큰`

---

### Task 6: 게시 명령 (Tauri 껍데기)

**Files:**
- Modify: `app/src-tauri/src/lib.rs`
- Create: `app/src-tauri/src/publish.rs`

**Interfaces:**
- Consumes: Task 3, 4의 `Library` 함수; Task 5의 `Accounts`, `api_error`; `aa_github::Client::{repo, create_repo, set_topics}`; `aa_git::remote_is_empty`.
- Produces (Tauri 명령, 인자는 화면에서 `camelCase`):
  - `subscribe(address)`: 로그인해 있으면 `subscribe_as(address, Some(login))`.
  - `publish_preview(key) -> PublishPreview`
  - `publish(key, message) -> PublishOutcome`: `credentials()`가 없으면 `LoginRequired`.
  - `first_publish_check(key) -> FirstPublishCheck`
  - `first_publish(key, name, pending_message) -> RepoInfo`: ① `credentials()` ② `clean_repo_name` ③ `Client::create_repo(name, title)`; `NameExists`면 `Client::repo(login, name)`으로 있는지 보고 계속(비어 있는지는 `Library::first_publish`가 본다) ④ `set_topics(.., ["aa-repo"])`(실패해도 게시는 계속한다. topic은 탐색용일 뿐이다) ⑤ `Library::first_publish`.
  - `refresh(key)`의 결과에 `mergedConflicts`가 실린다(Task 3).
  - 몸통은 `async fn do_first_publish(lib: Arc<Library>, accounts: &Accounts, ep: &Endpoints, key, name, pending_message)`처럼 시험할 수 있는 함수로 둔다.

- [ ] **Step 1: 실패하는 시험을 쓴다** (`publish.rs`의 `tests`: REST는 `wiremock`, Git 원격은 `open_with`로 `file://`)

```rust
// first_publish_creates_the_repo_tags_it_and_uploads
//   POST /user/repos {name:"my-aa", description:"My AA 모음", auto_init:false} 1번, PUT topics 1번,
//   결과 RepoInfo.key == "me/my-aa", 원격에 이력이 있다
// first_publish_reuses_an_empty_repo_with_that_name   (POST가 422 name exists, GET /repos/me/my-aa 200, 원격 비어 있음 → 성공)
// first_publish_name_taken_when_that_repo_has_content (원격에 커밋 있음 → NameTaken, 로컬은 Local 그대로)
// first_publish_survives_a_topic_failure              (PUT topics 500 → 그래도 성공)
// first_publish_without_login_is_login_required       (REST 호출 0번)
// first_publish_with_a_rejected_token_is_login_expired (POST 401 → LoginExpired, 로컬 그대로)
// publish_without_login_is_login_required
// publish_command_uses_the_stored_account             (Mine 저장소를 게시 → 원격 커밋의 작성자가 그 계정의 noreply)
// subscribe_my_own_repo_while_logged_in_is_mine
// login_claims_my_subscriptions                        (me/a를 구독해 둠 → 로그인 → repos()에서 kind mine)
// command_json_shapes   ({"key":..,"pendingMessage":..} 등 인자 이름과 PublishPreview·FirstPublishCheck의 JSON 필드)
```

- [ ] **Step 2: 실패를 확인한다.** Run: `cargo test -p aa-library-app publish` — Expected: 컴파일 오류
- [ ] **Step 3: 구현하고 `generate_handler!`에 새 명령을 모두 넣는다.**
- [ ] **Step 4: 통과를 확인한다.** Run: `cargo test -p aa-library-app && cargo clippy --workspace --all-targets -- -D warnings` — Expected: PASS
- [ ] **Step 5: Commit** — `feat(app): 게시와 처음 게시 명령`

---

### Task 7: 화면의 API와 가짜 백엔드

**Files:**
- Modify: `app/src/api/types.ts`, `tauri.ts`, `mock.ts`, `errors.ts`, `editable.ts`, `app/src/i18n/ko.ts`
- Create: `app/src/api/mockPublish.ts`
- Test: `app/src/api/mock.test.ts`, `errors.test.ts`, `index.test.ts`

**Interfaces:**
- Produces (`types.ts`):

```ts
export interface RepoInfo { /* … */ kind: "subscription" | "local" | "mine" }
export interface Account { login: string; id: number }
export interface LoginPrompt { userCode: string; verificationUri: string; expiresIn: number }
export interface ConflictView { target: "item" | "bundle" | "folder" | "manifest"; id: string | null; label: string | null; field: string; resolution: "published" | "other" | "keep_both" | "delete" | "keep" }
export interface PublishPreview { outgoing: SummaryView; incoming: SummaryView | null; conflicts: ConflictView[]; cleanups: number }
export interface PublishOutcome { published: boolean; merged: boolean; conflicts: number }
export interface FirstPublishCheck { suggestedName: string; savePoints: number; hasPending: boolean; title: string }

export interface Api {
  // 바뀜
  refresh(key: string): Promise<{ changed: boolean; mergedConflicts: number }>;
  // 새로
  account(): Promise<Account | null>;
  loginStart(): Promise<LoginPrompt>;
  loginWait(): Promise<Account>;
  loginCancel(): Promise<void>;
  logout(): Promise<void>;
  openExternal(url: string): Promise<void>;
  publishPreview(key: string): Promise<PublishPreview>;
  publish(key: string, message: string): Promise<PublishOutcome>;
  firstPublishCheck(key: string): Promise<FirstPublishCheck>;
  firstPublish(key: string, name: string, pendingMessage: string): Promise<RepoInfo>;
}
```

  - `AppError`에 정한 것 22의 코드를 더하고, `errors.ts`와 `ko.ts`에 문구를 둔다:
    - `login_required` "로그인이 필요합니다", `login_expired` "로그인이 만료되었습니다. 다시 로그인해 주세요", `login_unavailable` "이 빌드에서는 로그인할 수 없습니다", `login_denied` "로그인을 취소했습니다", `login_timeout` "코드가 만료되었습니다. 다시 시도해 주세요", `wrong_account` "이 저장소는 {owner} 계정의 것입니다. 그 계정으로 로그인해 주세요", `name_taken` "그 이름의 저장소가 이미 있습니다. 다른 이름을 골라 주세요", `remote_replaced` "GitHub의 저장소가 다른 내용으로 바뀌어 합칠 수 없습니다", `busy_remote` "다른 곳에서 방금 게시했습니다. 다시 시도해 주세요", `no_permission` "이 저장소에 올릴 권한이 없습니다", `push_declined` "GitHub가 게시를 거절했습니다: {reason}", `rate_limited` "GitHub 요청이 잠시 막혔습니다. {time} 뒤에 다시 시도해 주세요"(`time`은 `Intl`로 만든 시각).
  - `isEditable(repo)`: `(kind === "local" || kind === "mine") && !repo.empty && !repo.needsAppUpdate`. 새로 `isPublished(repo)`: `kind === "mine"`.
  - 가짜(`mockPublish.ts`, `MockApi`에 더하는 것):
    - 상태: `account: Account | null`, 저장소마다 "원격"(게시된 상태의 사본과 그 뒤에 쌓인 `EditOp` 목록).
    - 시험용 손잡이: `signIn(account)`(바로 로그인된 상태로), `setLogin(result: "approve" | "deny" | "timeout", account?)`(다음 `loginWait`의 결과; 기본은 `approve`와 `{login:"me", id:1}`), `opened: string[]`(`openExternal`로 연 주소), `remoteEdit(key, op: EditOp)`(다른 기기가 게시한 것처럼 원격에 편집을 쌓는다), `setConflicts(key, conflicts: ConflictView[])`(다음 미리보기·게시·새로고침이 낼 겹침).
    - `loginWait`는 `loginCancel`이 불리면 `login_denied`로 끝난다. 로그인하면 주인이 그 계정인 구독이 `mine`이 된다.
    - `publish`: 로그인 없으면 `login_required`, 주인이 다르면 `wrong_account`. 쌓인 원격 편집을 로컬 상태에 차례로 적용하고(실패하는 것은 건너뛴다) 초안을 저장 지점으로 만들어 이력에 한 줄을 더한 뒤 실행 취소 목록을 비운다. 올릴 것이 없으면 `published: false`.
    - `refresh`(mine): 쌓인 원격 편집을 적용하고 이력에 줄을 더한다. 적용한 것이 있으면 `changed: true`이고 실행 취소 목록을 비운다.
    - `firstPublish`: Rust와 같은 검사와 순서. 키를 `<login>/<name>`으로 바꾸고(저장소 상태, 이력, 실행 취소, 원격을 새 키로 옮긴다) 이력의 저장 지점 ID를 모두 새로 매긴다. 저장 지점 이후 변경이 있으면 `pendingMessage`의 줄 하나가 된다.
    - `defaultSeed`는 그대로 둔다(기존 시험이 저장소 수를 센다). 내 저장소가 필요한 시험은 `signIn` 뒤 처음 게시를 하거나, `MockSeed`에 `kind: "mine"`인 저장소를 넣어 만든다.

- [ ] **Step 1: 실패하는 시험을 쓴다** (`mock.test.ts`)

```ts
// "로그인하면 내 구독이 내 저장소가 된다"
// "취소한 로그인은 login_denied로 끝나고 계정이 없다"
// "게시하면 초안이 비고 이력에 한 줄이 생기고 실행 취소가 비워진다"
// "로그인 없이 게시하면 login_required, 남의 것이면 wrong_account"
// "원격 편집이 쌓여 있으면 게시가 merged: true이고 두 변경이 모두 남는다"
// "새로고침이 원격 편집을 받아 오고 내 초안의 변경은 pending에 남는다"
// "처음 게시하면 키가 바뀌고 옛 키는 unknown_repo다. 이력의 줄 수는 저장 지점 수 + 변경 한 줄"
// "처음 게시의 이름이 겹치면 already_added, 이름이 잘못되면 bad_address"
// "빈 내 저장소는 고칠 수 없다(isEditable false, edit은 read_only)"
// "게시한 저장소에 savePoint는 read_only"
```

  `errors.test.ts`: 새 코드마다 문구가 있고 `{owner}`, `{reason}`이 채워진다. `index.test.ts`: `tauri.ts`가 새 명령을 Rust의 이름과 인자(`first_publish`, `{ key, name, pendingMessage }` 등)로 부른다.

- [ ] **Step 2: 실패를 확인한다.** Run: `npm --prefix app test -- src/api` — Expected: FAIL
- [ ] **Step 3: 구현한다.** `kind === "local"`로 편집 가능을 따지던 화면 코드는 이 태스크에서 `isEditable`로 모은다(`grep -rn '"local"' app/src`로 찾아 하나씩 본다. "이 컴퓨터에만 있다"는 뜻으로 쓴 곳, 예를 들어 저장소 삭제와 저장 지점 만들기는 그대로 둔다).
- [ ] **Step 4: 통과를 확인한다.** Run: `npm --prefix app test && npm --prefix app run build` — Expected: PASS
- [ ] **Step 5: Commit** — `feat(app): 계정과 게시의 API, 가짜 백엔드`

---

### Task 8: 로그인 화면

**Files:**
- Create: `app/src/state/account.ts`, `app/src/account/LoginDialog.tsx`, `app/src/account/LoginDialog.test.tsx`, `app/src/account/account.module.css`, `app/src/account/AccountBadge.tsx`
- Modify: `app/src/actions/registry.ts`, `DialogHost.tsx`, `nativeMenu.ts`, `app/src/shell/StatusBar.tsx`, `app/src/App.tsx`, `app/src/i18n/ko.ts`

**Interfaces:**
- Consumes: Task 7의 `Api`.
- Produces:
  - `useAccount`(zustand): `{ account: Account | null; loaded: boolean; load(): Promise<void>; set(a: Account | null): void }`. 앱이 뜰 때 `load()`를 한 번 부른다.
  - `requireLogin(): Promise<Account | null>`(`account/` 아래): 로그인해 있으면 그 계정, 아니면 로그인 창을 띄우고 끝날 때까지 기다린다(취소하면 `null`). Task 9의 게시가 쓴다.
  - 동작: `account.login`("로그인…", 로그아웃 상태에서만), `account.logout`("로그아웃", 로그인 상태에서만; 확인 창 "로그아웃할까요? 게시한 저장소는 그대로 남고, 게시하려면 다시 로그인해야 합니다"). 메뉴는 `저장소`.
  - 상태 막대 오른쪽 끝에 `AccountBadge`: 로그인하면 로그인명, 아니면 "로그인"(누르면 로그인 창). 누르면 열리는 작은 메뉴에 "로그아웃".
  - 로그인 창(`useModal`): 처음에 `loginStart` → 코드를 큰 고정폭 글자로, 그 아래 "브라우저에서 GitHub를 열어 이 코드를 입력해 주세요", 단추 "코드 복사"(`copyText`, 누르면 "복사했습니다"), "브라우저에서 열기"(`openExternal(verificationUri)`), "취소". 창이 뜨면 바로 `loginWait`를 기다린다. 성공하면 `useAccount.set`, `useLibrary`의 저장소 목록을 다시 읽고, "{login} 계정으로 로그인했습니다"를 알리고 닫는다. `login_timeout`이면 코드 자리에 문구와 "다시 시도". `login_unavailable`과 그 밖의 오류는 문구와 "닫기". 창이 닫힐 때(취소, Esc, 언마운트) 기다리는 중이면 `loginCancel`을 부른다.
  - 문구 키: `account.login`, `account.logout`, `account.logout.confirm`, `login.title` "GitHub 로그인", `login.instruction`, `login.copy`, `login.copied`, `login.open`, `login.waiting` "승인을 기다리는 중…", `login.retry`, `login.done`, `login.loading` "코드를 받는 중…".

- [ ] **Step 1: 실패하는 시험을 쓴다** (`LoginDialog.test.tsx`, 가짜 백엔드)

```ts
// "코드를 보여 주고 승인되면 계정을 기억하고 닫힌다"   (useAccount.account.login === "me", 알림 문구)
// "코드 복사는 클립보드에 코드를 넣는다"              (mock.lastCopied === userCode)
// "브라우저에서 열기는 verificationUri를 연다"        (mock.opened)
// "취소하면 loginCancel을 부르고 계정이 없다"
// "Esc로 닫아도 loginCancel을 부른다"
// "코드가 만료되면 다시 시도로 새 코드를 받는다"       (setLogin("timeout") → 문구 → 다시 시도 → 새 코드가 보인다)
// "로그인할 수 없는 빌드면 문구와 닫기만 보인다"       (failNext("loginStart", {code:"login_unavailable"}))
// "로그인하면 내 구독이 내 저장소 묶음으로 옮겨진다"   (useLibrary.repos의 kind)
// "requireLogin은 로그인해 있으면 창을 띄우지 않는다 / 취소하면 null"
// "로그아웃은 확인을 거치고 계정을 비운다"
// "포커스는 창이 뜨면 코드 복사 단추에, 닫히면 연 곳으로 돌아간다"
```

- [ ] **Step 2: 실패를 확인한다.** Run: `npm --prefix app test -- src/account` — Expected: FAIL
- [ ] **Step 3: 구현한다.** 코드 글자는 UI 글꼴의 고정폭 변형이 아니라 `theme`에 이미 있는 고정폭 변수를 쓴다(없으면 `ui-monospace` 계열을 변수로 더한다). AA 글꼴은 쓰지 않는다.
- [ ] **Step 4: 통과를 확인한다.** Run: `npm --prefix app test` — Expected: PASS
- [ ] **Step 5: Commit** — `feat(app): 로그인 창과 계정 표시`

---

### Task 9: 게시 화면

**Files:**
- Create: `app/src/publish/PublishDialog.tsx`, `FirstPublishDialog.tsx`, `publish.module.css`, `PublishDialog.test.tsx`, `FirstPublishDialog.test.tsx`, `app/src/publish/rekey.ts`, `rekey.test.ts`
- Modify: `app/src/actions/registry.ts`, `DialogHost.tsx`, `nativeMenu.ts`, `app/src/shell/OptionsBar.tsx`, `SavePointDialog.tsx`(요약 문구 만들기를 함께 쓰게 꺼냄), `app/src/side/PendingPanel.tsx`, `StatusSummary.tsx`, `app/src/history/HistoryPanel.tsx`, `app/src/nav/Tree.tsx`(내 저장소 줄의 표시), `app/src/state/{tabs,ui,edits,history,library,persist}.ts`, `useAutoRefresh.ts`, `app/src/i18n/ko.ts`

**Interfaces:**
- Consumes: Task 7의 `Api`, `isEditable`, `isPublished`; Task 8의 `requireLogin`.
- Produces:
  - 동작 `repo.publish`("게시…", `Mod+Shift+P`, 게시한 저장소에서 게시하지 않은 변경이 있을 때), `repo.firstPublish`("GitHub에 게시…", 이 컴퓨터의 저장소에서), `repo.remove`("이 컴퓨터에서 빼기…", 게시한 저장소에서; 확인 창에 "GitHub의 저장소는 그대로 남습니다"와, 변경이 있으면 "게시하지 않은 변경 {n}건이 사라집니다"). `repo.savePoint`는 이 컴퓨터의 저장소에서만 켜지고, 같은 단축키는 저장소의 종류로 갈린다.
  - 옵션 띠 오른쪽 끝: 게시한 저장소면 "게시하지 않은 변경 N건"과 단추 "게시"(노랑, 변경이 없으면 꺼짐). 이 컴퓨터의 저장소는 지금 그대로.
  - 문구가 종류로 갈리는 곳(게시한 저장소일 때): 변경 패널 제목 "게시하지 않은 변경", 줄의 단추 "게시된 모습으로 되돌리기", 이력 패널의 위쪽 줄 "게시하지 않은 변경 N건", 탭의 노란 점 설명. 이력의 줄은 그대로다.
  - `PublishDialog`: 열리면 `publishPreview` → "올라갈 변경"(요약 글), 원격이 앞서 있으면 "먼저 받아 합칠 변경"(요약 글), 겹침이 있으면 "겹쳐서 이렇게 합칩니다" 목록(50줄까지, 넘으면 "그 밖에 N건"; 한 줄은 `{label} · {필드 이름}: {합친 방식}`), 메모 입력(선택), 단추 "게시"와 "취소". 누르면 `requireLogin` → `publish(key, 메모 또는 요약)` → "게시했습니다"(합쳤으면 "다른 곳의 변경과 합쳐 게시했습니다"). `login_expired`면 문구와 "다시 로그인" 단추(누르면 로그인 창, 끝나면 게시를 다시 누를 수 있다). 다른 오류는 창 안에 문구를 보이고 창은 남는다. 게시하는 동안 단추는 꺼지고 "게시하는 중…".
  - 필드 이름과 합친 방식의 문구: `conflict.field.body` "본문", `title` "제목", `tags` "태그", `name` "이름", `parent` "자리", `source` "출처", `description` "설명", `language` "언어", `existence` "지움과 고침", `extra` "그 밖의 값"; `conflict.resolution.keep_both` "둘 다 남김", `published` "게시된 쪽", `other` "내 쪽", `keep` "남김", `delete` "지움".
  - `FirstPublishDialog`: 열리면 `firstPublishCheck` → 이름 입력(기본값 `suggestedName`; 규칙에 어긋나면 입력란 아래 "영문자, 숫자, -, _, . 만 쓸 수 있습니다"와 단추 꺼짐), 로그인해 있으면 주소 미리보기 `github.com/{login}/{name}`, 안내 "누구나 볼 수 있는 공개 저장소가 만들어집니다." + 저장 지점이 있으면 "지금까지의 저장 지점 {n}개도 이력으로 함께 올라갑니다.", `hasPending`이면 메모 입력(선택). 단추 "게시". 누르면 `requireLogin` → `firstPublish(key, name, 메모 또는 요약)` → `rekey(옛 키, 새 RepoInfo)` → "{owner}/{name}으로 게시했습니다". `name_taken`과 `already_added`는 이름 입력란 아래에 보이고 입력란에 포커스가 간다.
  - `rekey(from: string, to: RepoInfo): void`: 저장소 목록을 다시 읽고, 탭(묶음·폴더·저장소 탭은 새 키로, 저장 지점 탭과 이전 모습 탭은 닫음), 고른 것, 펼친 트리 줄, 편집 상태(`pending`, 실행 취소 표시), 이력 패널의 캐시, 기억해 둔 탭(`persist`)을 새 키로 돌린다. 지금 저장소(`currentRepo`)가 옛 키였으면 새 키가 된다.
  - 새로고침 뒤: `mergedConflicts > 0`이면 "받아 온 변경과 겹친 것 {n}건을 합쳤습니다"를 알린다. 자동 새로고침(`useAutoRefresh`)은 본문을 고치는 중(`BodyEditor`가 열려 있음)인 저장소를 건너뛴다.
  - 탐색 패널: 게시한 저장소 줄에는 제목 옆에 흐린 글씨로 `owner/name`을 붙인다(이 컴퓨터의 저장소와 구분).

- [ ] **Step 1: 실패하는 시험을 쓴다**

```ts
// PublishDialog.test.tsx
// "올라갈 변경의 요약을 보여 주고 게시하면 변경이 0건이 된다"
// "메모를 비우면 요약이 설명이 된다 / 메모를 적으면 메모가 된다"   (history 첫 줄의 글)
// "원격이 앞서 있으면 받아 합칠 변경을 보여 주고, 게시 뒤 알림이 '합쳐 게시했습니다'다"
// "겹친 것을 한 줄씩 보여 준다"                                      (setConflicts → "우는 얼굴 · 본문: 둘 다 남김")
// "겹친 것이 51건이면 50줄과 '그 밖에 1건'"
// "로그인하지 않았으면 로그인 창을 거쳐 게시한다 / 로그인을 취소하면 게시하지 않는다"
// "login_expired면 다시 로그인 단추가 나오고, 로그인 뒤 다시 게시할 수 있다"
// "실패하면 문구가 창 안에 보이고 변경은 그대로다"                    (failNext("publish", {code:"network"}))
// "게시하는 동안 단추가 꺼진다"
// FirstPublishDialog.test.tsx
// "이름의 기본값과 안내, 주소 미리보기를 보여 준다"
// "쓸 수 없는 이름이면 이유가 보이고 단추가 꺼진다"
// "게시하면 열린 묶음 탭이 새 키로 이어지고 '없어짐'이 되지 않는다"   (탭의 target.repoKey, 본문이 보인다)
// "게시하면 그 저장소의 저장 지점 탭은 닫힌다"
// "name_taken은 입력란 아래에 보이고 입력란에 포커스가 간다"
// "게시 뒤 옵션 띠의 단추가 '게시'로 바뀌고 저장소가 '내 저장소'에 owner/name과 함께 보인다"
// rekey.test.ts
// "탭, 고른 것, 펼친 줄, 기억한 탭이 새 키가 된다" / "다른 저장소의 것은 건드리지 않는다"
// 그 밖의 기존 시험 파일에 더하는 것
// OptionsBar: "게시한 저장소에서는 '게시하지 않은 변경 N건'과 '게시'가 보인다"
// PendingPanel: "게시한 저장소에서는 제목과 되돌리기 단추의 문구가 바뀐다"
// registry: "Mod+Shift+P는 이 컴퓨터의 저장소에서 저장 지점, 게시한 저장소에서 게시"
// DialogHost: "이 컴퓨터에서 빼기는 게시하지 않은 변경 수를 확인 창에 적는다"
// useAutoRefresh: "본문을 고치는 중인 저장소는 건너뛴다" / "mergedConflicts가 있으면 알린다"
```

- [ ] **Step 2: 실패를 확인한다.** Run: `npm --prefix app test -- src/publish` — Expected: FAIL
- [ ] **Step 3: 구현한다.** 두 창의 모양은 `SavePointDialog`와 `mlt/ImportDialog`의 것을 따른다(새 양식을 만들지 않는다). 겹침 목록의 줄은 변경 패널의 줄과 같은 높이와 글자다.
- [ ] **Step 4: 통과를 확인한다.** Run: `npm --prefix app test && npm --prefix app run build` — Expected: PASS
- [ ] **Step 5: Commit** — `feat(app): 게시 창, 처음 게시 창, 키가 바뀐 뒤 화면 잇기`

---

### Task 10: 이어 붙인 흐름과 문서

**Files:**
- Modify: `app/src/App.test.tsx`, `app/src/App.native.test.tsx`(메뉴 항목), `docs/poc-findings.md`, `README.md`(없으면 만들지 않고 `docs/poc-findings.md`에만 적는다)

- [ ] **Step 1: App 시험을 더한다** (가짜 백엔드, 한 시험으로 이어서)

```ts
// "만들고, 게시하고, 다른 곳의 변경과 합쳐 다시 게시한다"
// 1. 새 저장소 "내 얼굴들"을 만들고 묶음과 AA를 하나씩 더한다 → 저장 지점 "첫 묶음"
// 2. AA를 하나 더 더한다(저장 지점 없이)
// 3. 저장소 메뉴 › GitHub에 게시… → 로그인 창이 뜬다 → 승인 → 이름은 기본값 그대로 게시
//    → 알림 "me/aa-library으로 게시했습니다"(제목이 한글이라 기본 이름), 탐색 패널의 내 저장소에 그 줄, 열려 있던 묶음 탭이 그대로 AA 2개를 보인다,
//      옵션 띠에 "게시"(꺼짐), 이력 패널에 "첫 묶음"과 요약 줄
// 4. AA의 제목을 고친다 → "게시하지 않은 변경 1건"
// 5. mock.remoteEdit로 같은 묶음에 AA를 하나 더한다(다른 기기)
// 6. Mod+Shift+P → 게시 창에 "올라갈 변경"과 "먼저 받아 합칠 변경" → 게시 → "다른 곳의 변경과 합쳐 게시했습니다", 묶음에 AA 3개, 변경 0건
// 7. 상태 막대의 계정 › 로그아웃 → 확인 → 저장소는 내 저장소에 남고 여전히 고칠 수 있다 → 고친 뒤 게시를 누르면 로그인 창이 뜬다
```

- [ ] **Step 2: 전체 확인.** Run: `cargo test --workspace && cargo clippy --workspace --all-targets -- -D warnings && cargo fmt --check && npm --prefix app test && npm --prefix app run build` — Expected: 모두 PASS
- [ ] **Step 3: 문서.** `docs/poc-findings.md`에 "M1-6에서 잰 것"(Task 3의 규모 수치)과 "M1에서 다뤄야 할 것" 1, 4, 5, 6, 9에 이 계획이 한 것을 한 줄씩 더한다. 같은 문서에 "빌드할 때 `AALIB_CLIENT_ID`를 넣는다"를 적는다(값은 적지 않는다).
- [ ] **Step 4: Commit** — `test(app): 만들고 게시하고 합쳐 다시 게시하는 흐름; docs: M1-6에서 잰 것`

---

## 끝난 뒤

1. **화면 확인(브라우저).** `npm --prefix app run dev`로 띄워 가짜 백엔드에서 Task 10의 순서를 손으로 해 본다. 로그인 창의 코드 글자, 게시 창의 세 구역, 처음 게시 창의 안내가 좁은 창에서도 읽히는지 본다.
2. **실제 앱 확인.** `AALIB_CLIENT_ID=<Client ID> npm --prefix app run tauri dev`로 켜서 다음을 본다. 자동 시험이 닿지 못하는 부분이다. 시험용 저장소는 끝난 뒤 GitHub에서 직접 지운다.
   - 로그인: 코드가 보이고, 브라우저가 열리고, 승인하면 창이 닫힌다. 앱을 껐다 켜도 로그인해 있다(키체인이 다시 묻는지 본다). 로그아웃하면 키체인 항목이 없어진다.
   - 처음 게시: 저장 지점이 몇 개 있는 저장소를 게시한다. GitHub에서 이력의 작성자가 계정으로 보이고 이메일이 noreply다. topic `aa-repo`가 붙었다.
   - 게시: 고치고 게시한다. GitHub에 커밋 하나가 더해진다.
   - 다른 기기 흉내: GitHub 웹에서 묶음 파일에 줄을 하나 더한 뒤, 앱에서 다른 것을 고치고 게시한다. 둘 다 남는다. 새로고침만 해도 받아 온다.
   - 인터넷을 끊고 게시한다. 문구가 나오고 변경이 그대로다. 다시 잇고 게시하면 된다.
   - GitHub 설정에서 앱의 승인을 취소한 뒤 게시한다. "다시 로그인"이 나온다.
   - 같은 저장소 주소를 다른 데이터 폴더의 앱에 등록한다(로그인한 상태). 내 저장소로 들어온다.
3. **넘길 것.** 이 계획을 실행하며 계획과 다르게 정한 것을 이 문서 끝에 "실행하며 바뀐 것"으로 적는다. 계획 7로 넘기는 것: 겹친 항목을 사람이 고르는 화면, 빈 내 저장소에서 시작하기, 쓰기 권한 확인, `MergeError::Invalid`의 안내, 처음 게시의 로컬 단계가 실패했을 때의 회복.

---

## 실행하며 바뀐 것

실행: 2026-12-10, 서브에이전트로. 범위 `ee7db95..e2da236`(커밋 19개). 작업마다 구현 → 검토 → 수정을 돌렸고, 끝에 전체 검토를 두 갈래(Rust, 화면)로 한 번, 수정 한 번, 재검토 한 번을 했다.

### 계획과 다르게 한 것

- **두 줄을 함께 돌렸다.** Rust 줄(Task 1→6)과 화면 줄(Task 7→9)은 파일이 겹치지 않아 동시에 진행했다. Task 10은 화면 줄 끝에 붙였다.
- **Task 2의 새로고침 잠금은 Task 3에서 고쳤다.** Task 2가 둔 임시 가드(초안이 있으면 새로고침하지 않음)는 Task 3이 `Mine`의 새로고침을 통째로 바꾸며 없앴다.
- **게시(Task 3).**
  - 합친 결과가 원격과 같으면 올리지 않고 `main`을 원격으로 옮기고 초안을 지운다. `published: false, merged: true`를 돌려준다.
  - 올리기에 성공한 뒤에는 로컬 ref를 되돌리지 않는다(`adopt_pushed`). 순서는 실행 취소 목록 비우기 → 초안을 올린 커밋으로 → `main`을 올린 커밋으로 → 초안 지우기 → 색인이다. 어느 단계에서 멈춰도 남는 초안은 올린 커밋과 같은 내용이다.
  - 병합은 세 쪽 가운데 하나라도 다른 묶음만 읽는다.
- **처음 게시(Task 4).**
  - `library.rs`를 고치지 않고 `Registry::replace`를 더했다(옛 키를 빼고 새 키를 넣는 일을 파일 쓰기 한 번으로).
  - 원격이 비어 있지 않아도, 그 끝이 우리가 올리려던 커밋이면(같은 ID, 또는 부모가 다시 만든 이력과 같고 내용과 작성자가 같음) 올리기를 건너뛰고 로컬 단계만 다시 한다. 올리기는 됐는데 폴더 옮기기 같은 로컬 단계가 실패한 경우를 같은 이름으로 다시 눌러 회복한다. 아니면 `NameTaken`이다. "끝난 뒤" 3의 "처음 게시의 로컬 단계가 실패했을 때의 회복"은 이 범위에서 대부분 끝났다.
  - 목록이 새 키를 가진 뒤의 색인 실패는 오류로 돌려주지 않는다(그 키의 `last_error`에만 적는다).
  - `push_commit`은 임시 ref를 지우지 못해도 성공으로 돌려준다.
- **네트워크 시간 제한.** `aa-git`이 libgit2에 연결 15초, 읽기·쓰기 유휴 60초를 건다. 시간 초과는 `Network`로 보인다. 계획에는 없던 것이고, 반쯤 끊긴 망에서 편집 잠금이 끝없이 잡히는 것을 막는다.
- **계정(Task 5).**
  - `do_open_external` 대신 `account::check_external`. 공백과 제어 문자가 든 주소도 거절한다.
  - 계정 읽기와 수리, 로그인 저장, 로그아웃이 한 잠금 아래에서 돈다. `account`, `logout`, `login_cancel`, `open_external`은 비동기 명령이고 열쇠고리 일은 블로킹 스레드에서 한다.
  - `login_wait`는 `claim_owned`가 실패해도 계정을 돌려준다. 재분류는 `account`를 읽을 때마다 다시 시도한다.
  - 로그아웃은 파일을 먼저 지우고 열쇠고리를 지운다. 대기는 `expires_in`으로 클라이언트에서도 끊는다. 데이터 폴더를 모르면 빈 경로로 쓰지 않고 오류를 낸다. `account.json`은 임시 파일에 쓰고 이름을 바꾼다.
  - 늦게 도착한 `login_start`의 응답은 `LoginDenied`로 버린다.
- **게시 명령(Task 6).**
  - 주제(`aa-repo`)는 올리기에 성공한 뒤에 붙이고, 실패해도 게시는 성공이다.
  - 저장소 만들기가 "이름이 이미 있음"이면 그 저장소를 조회한다. 주인이 로그인한 계정이고, 이름이 같고, 공개이고, fork가 아닐 때만 이어서 올린다(코어가 비어 있는지 또는 우리 것인지 본다). 아니면 `NameTaken`.
  - 로컬 검사(읽기 전용, 주소, 이미 등록, 로그인, 이름)를 REST 호출보다 먼저 한다.
- **화면(Task 7~9).**
  - Task 7의 시험은 `mockPublish.test.ts`에 따로 두었다. `SummaryView`는 `Summary`의 별칭이다.
  - `rate_limited`는 시각이 아니라 "N분 뒤"로 보인다.
  - 로그인 창은 다른 창 위에 쌓인다(`dialog.login.back`, `useModal`의 `active`). 게시 창에서 로그인하고 돌아와도 메모가 남는다.
  - `Mod+Shift+P`는 저장 지점 만들기와 게시가 함께 쓰고, 켜져 있는 쪽이 돈다.
  - "다시 로그인" 단추는 `login_expired`, `login_required`, `wrong_account`에 나온다.
  - 처음 게시 알림은 조사를 맞춘다("me/AA(으)로 게시했습니다"). 합침 알림은 저장소 제목과 건수를 말한다. 같은 변경이 이미 게시돼 있으면 "같은 변경이 이미 게시되어 있어 받아 왔습니다".
  - 게시 미리보기가 실패하면 "다시 시도"가 나온다. 로그인 대기 중 네트워크 오류에도 "다시 시도"가 나온다.
  - 시스템 메뉴의 동작은 창이 떠 있는 동안 꺼진다.
  - 개발 실행(StrictMode)에서 로그인 시작이 두 번 나가 엇갈리면 한 번 자동으로 다시 시작한다.
  - 게시가 실패해도 변경 목록과 이력을 다시 읽는다(올린 뒤에 실패했을 수 있어서).
- **커밋 설명 고치기.** Task 1, 2, 7의 커밋에 다른 모델 이름의 `Co-Authored-By`가 들어가, 아무도 작업하지 않는 사이에 설명만 고쳐 썼다(내용은 같고 ID만 바뀜). 올린 적 없는 커밋이다.

### 알고 남겨 둔 것

- **실제 GitHub와 실제 앱으로는 아무것도 확인하지 않았다.** 코어는 `file://` 원격으로, 화면은 가짜 백엔드로 시험했다. "끝난 뒤" 2가 그대로 남아 있다. 특히 `pendingMessage` 인자 이름, 실제 열쇠고리, 기기 코드 흐름, 422 "이름이 이미 있음"의 본문, 주제 API, 시간 초과는 자동 시험이 닿지 않는다.
- **게시.**
  - 합쳐 올린 뒤 초안 지우기에서 멈추면, 다시 열거나 다음 편집 전까지 화면이 옛 초안 내용을 보인다(원격과 ref는 맞다).
  - 원격이 뒤로 가거나 갈라졌고 초안이 없으면 `main`은 원격을 따른다. 이 앱은 강제로 올리지 않으므로 누가 GitHub에서 직접 되돌린 경우뿐이다.
  - 미리보기와 새로고침은 토큰 없이 받는다. 비공개인 내 저장소는 다루지 않는다.
  - `KeepBoth` 사본의 ID를 읽지 않은 묶음과 견주지 않는다. 세 쪽이 모두 같은 묶음의 고아 부모는 고치지 않는다.
  - `NotFastForward` 재시도에는 자동 시험이 없다.
- **처음 게시.**
  - 실패한 시도 뒤에 다시 고치면 같은 이름으로는 `NameTaken`이다(다른 이름으로는 된다).
  - 색인 실패가 성공한 저장소에 오류 표시로 남는다. 그 저장소를 새로고침하면 지워진다.
  - 처음 게시를 기다리던 편집은 `UnknownRepo` 대신 내부 오류를 받는다(화면은 한 줄로 세우므로 실제로는 만나기 어렵다).
  - 포기하면 GitHub에 빈 저장소가 남고, 화면은 알리지 않는다. 보관된 빈 저장소는 올리기 거부로 보인다.
  - 처음 게시와 게시에는 취소가 없다.
- **계정.**
  - 열쇠고리에 쓰는 순간의 취소는 로그인으로 남는다(화면은 닫을 때 계정을 다시 읽어 맞춘다).
  - 열쇠고리 읽기가 거부되면 로그아웃으로 보이고, 그 상태의 게시는 일반 오류 문구가 나온다.
  - 토큰을 메모리에서 0으로 지우지 않는다. `aa-github`의 `DeviceCode`는 `Debug`로 기기 코드를 드러낸다(찍는 곳은 없다).
  - `account`를 읽을 때마다 `claim_owned`를 한다.
- **화면.**
  - `remote_replaced`와 `no_permission` 문구에 다음에 할 일이 없다. `push_declined`는 GitHub의 영어 글을 그대로 보인다.
  - 이력 패널을 연 채 내 저장소를 고치면 고칠 때마다 이력을 다시 읽는다.
  - 로그인 창을 닫은 직후의 계정 다시 읽기가 새 로그인 창과 겹치면 "다시 로그인"이 성공으로 잘못 판정될 수 있다(창이 매우 좁다).
  - 작업 검토에서 미룬 시험 보강: 항상 참인 단언 두 곳, 가짜 타이머 복구에 `try/finally` 없음, `App.native.test.tsx`에 새 메뉴 항목 없음, 여러 작업에서 실패하는 시험을 먼저 돌린 기록이 없음.
- **`aa-git`(Task 1).** `fetch_branch`의 목록 오류 분류, 받기에서 연결을 두 번 하는 것, `rewrite_authors`가 UTF-8이 아닌 설명을 바꾸는 것, `retry-after` 없는 429.

### 계획 7로 넘기는 것

겹친 항목을 사람이 고르는 화면, 빈 내 저장소에서 시작하기, 쓰기 권한 확인, `MergeError::Invalid`의 안내, 위 "알고 남겨 둔 것" 가운데 문구(`remote_replaced`, `no_permission`, `push_declined`)와 게시 취소.

### 할 일로 적어 둔 것 (2026-12-10, 실행 뒤 논의)

OAuth 앱과 `public_repo`를 계속 쓴다. 저장소 삭제는 `delete_repo` 권한이 없어 GitHub가 막는다. 남는 위험은 엉뚱한 저장소로 강제로 올리는 것인데, 지금은 그런 코드가 없을 뿐이고 막는 장치는 없다. 다음 둘을 넣는다.

1. 올리기 함수(`aa-git`의 `push`, `push_commit`)가 강제 표시(`+`)와 삭제 형식의 refspec을 거절하게 하고 시험으로 고정한다.
2. 올리기 직전에 대상이 AA 저장소인지 확인한다. 원격에 이 앱의 표식 파일이 있거나 비어 있을 때만 올린다.

### 실제 앱에서 확인한 것 (2026-12-10, 사용자가 직접)

위 "알고 남겨 둔 것"의 첫 줄(실제 GitHub로는 확인하지 않음)은 아래만큼 풀렸다.

- 로그인, 앱을 껐다 켠 뒤에도 로그인 유지.
- 이 컴퓨터의 저장소를 처음 게시, 고친 뒤 게시. 게시된 커밋의 이메일이 의도한 대로(noreply).
- 다른 곳의 변경과 자동으로 합쳐 게시.
- 이 컴퓨터에서 빼기 → 다시 등록 → 내 저장소로 들어옴.
- 인터넷을 끊고 게시하면 연결 안내가 나오고, 다시 이으면 게시됨.
- GitHub에서 앱 승인을 취소한 뒤 게시하면 "다시 로그인"이 나오고 그것으로 이어서 게시됨.

아직 보지 않은 것: 같은 곳을 양쪽에서 고친 겹침의 표시, 고치던 것이 있는 채 새로고침, 이미 있는 이름으로 처음 게시, 로그아웃 뒤 열쇠고리 항목, 다른 계정으로 게시, 열쇠고리 접근 거부.

### 잰 것

- 규모(AA 10만 개, release, 한도 2초): 게시 미리보기 3ms, 게시 10ms, 초안이 있고 원격이 묶음 10개를 바꾼 새로고침 35ms.
- 끝의 확인: `cargo test --workspace` 663 통과·0 실패·11 건너뜀, `cargo clippy --workspace --all-targets -- -D warnings` 깨끗, `cargo fmt --check` 통과, `npm --prefix app test` 68 파일·1068 통과, `npm --prefix app run build` 성공.
- 브라우저(가짜 백엔드): 로그인 → 처음 게시 → 제목 고침 → 게시 → 이력. 콘솔 오류 없음.
