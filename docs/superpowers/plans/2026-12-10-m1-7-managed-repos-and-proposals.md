# AA 서고 M1-7 관리하는 저장소와 제안 보내기 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 내 것이 아닌 저장소를 고쳐 "제안"으로 보내고, 보낸 제안이 어떻게 됐는지 볼 수 있게 한다. 쓰기 권한이 있는 저장소는 "관리하는 저장소"로 나누고, 비어 있는 저장소에서 AA 저장소를 시작할 수 있게 한다.

**Architecture:** 제안은 새 저장 방식을 만들지 않고 게시의 것을 그대로 쓴다. 구독이나 관리하는 저장소에서 "수정 제안 시작"을 누르면 그 저장소가 고칠 수 있게 되고, 고친 것은 내 저장소와 똑같이 초안 ref에 쌓인다. 보내기는 게시와 같은 "받아 보고 → 합치고 → 커밋 하나"를 만든 뒤, `main`이 아니라 제안 브랜치(`aalib/proposal-<id>`)로 올리고 GitHub에 제안을 연다. 올릴 곳은 쓰기 권한이 있으면 그 저장소, 없으면 내 계정의 사본이다. Git 일은 `aa-app`(동기)이, 권한 조회·사본·제안 열기 같은 REST는 Tauri 껍데기(비동기)가 맡는다.

**Tech Stack:** 새 의존성 없음.

**Spec:** `docs/superpowers/specs/2026-12-09-aa-library-design.md` (7.5절의 "작성 중인 제안"과 "보낸 제안 목록", 7.6절 기여자, 7.6.1절, 7.6.2절). PoC가 확인한 것: `docs/poc-findings.md`의 확인 항목 9, 11, 12, 13과 "M1에서 다뤄야 할 것" 1, 2, 3, 6, 8. 앞 계획이 남긴 것: `docs/superpowers/plans/2026-12-10-m1-6-login-and-publish.md`의 "계획 7로 넘기는 것"과 "할 일로 적어 둔 것".

## 이 계획의 범위

M1의 남은 일을 셋으로 다시 나눈다. 계획 6까지는 "7 관리하는 저장소·제안·검토, 8 배포"였는데, 7이 계획 6의 두 배쯤 되어 둘로 가른다: **7 관리하는 저장소와 제안 보내기(이 문서)**, 8 받은 제안과 검토, 9 배포.

이 계획이 끝나면 기여자의 흐름이 닫힌다: 남의 저장소를 고쳐 제안을 보내고, 결과를 본다. 제안을 받아들이는 일은 계획 8 전까지 GitHub 웹에서 해야 한다(실제 앱 확인도 그렇게 한다).

이 계획에서 만들지 않는 것: 받은 제안 목록과 알림 배지, 검토 화면, 수락과 거절, 겹친 항목을 사람이 고르기(모두 계획 8), 보낸 제안 거두기, 한 저장소에서 제안 여러 개를 동시에 쓰기, 조직 아래에 저장소 만들기, 기본 브랜치가 `main`이 아닌 저장소에서 시작하기, 게시 취소, 비공개 저장소.

## 이 계획에서 정한 것

설계가 "제안"으로 남겼거나 말하지 않은 것이다. 검토할 때 이 목록을 먼저 본다.

저장소의 종류:

1. **`RepoKind::Managed`를 더한다(JSON `"managed"`).** 주인이 로그인한 계정이 아니고 쓰기 권한(`permissions.push`)이 있는 저장소다. 트리에서는 "내 저장소"와 "구독" 사이에 "관리하는 저장소"로 묶인다.
2. **권한은 REST로 확인하고, 확인하지 못하면 구독으로 둔다.** 주소를 등록할 때(로그인해 있으면), 로그인한 직후, 앱을 켠 뒤, 그 저장소를 새로고침할 때(저장소마다 10분에 한 번 이하) 확인한다. 권한이 생기면 `Managed`로, 없어지면 `Subscription`으로 옮긴다. 네트워크 오류나 호출 한도로 확인하지 못하면 종류를 바꾸지 않는다.
3. **로그아웃해도 `Managed`는 그대로 둔다.** 다음에 로그인해 확인할 때 바로잡는다. 종류가 바뀌어도 쓰던 제안은 남는다(제안은 종류와 무관하게 초안에 있다).
4. **관리하는 저장소에는 "게시"가 없다(설계 7.6.1절).** 구독과 똑같이 "수정 제안 시작"만 있다. 다른 점은 보낼 때 사본이 생기지 않는다는 것뿐이다.

제안 쓰기:

5. **저장소마다 쓰는 중인 제안은 하나다.** "수정 제안 시작"은 목록 항목에 `proposing: true`를 적을 뿐이다. 그때부터 그 저장소는 내 저장소처럼 고칠 수 있고, 고친 것은 초안(`refs/aalib/draft`)에, 기준은 구독이 보는 끝(`HEAD`)에 있다. 로그인 없이 시작할 수 있고, 보낼 때 로그인을 묻는다.
6. **쓰는 동안 화면은 내 제안이 반영된 모습을 보인다.** 변경 목록, 실행 취소, 노란 점은 내 저장소와 같다. 옵션 띠의 단추는 "제안 보내기"다(`Mod+Shift+P`).
7. **"제안 그만두기…"는 고친 것을 버리고 원래 모습으로 돌아간다.** 버릴 변경의 수를 확인 창에 적는다. 고친 것이 없으면 묻지 않는다.
8. **새로고침은 쓰는 중인 제안을 원본의 최신 위로 옮긴다(설계 7.5절).** 계획 6의 내 저장소 새로고침과 같은 병합이다. 겹친 것은 기본값으로 합치고 알린다. 원본이 통째로 바뀌어 공통 조상이 없으면 초안은 그대로 두고 그 저장소에 `remote_replaced`를 적는다. 그 제안은 보낼 수 없고 그만둘 수만 있다.
9. **주인이 로그인한 계정으로 드러나 `Mine`이 되면** 쓰던 제안은 그대로 "게시하지 않은 변경"이 된다(`proposing`을 끈다).
10. **이 컴퓨터에서 빼기**는 쓰던 제안과 보낸 제안의 기록도 지운다. 확인 창에 "보내지 않은 제안의 변경 N건"을 적는다. GitHub에 열린 제안은 건드리지 않는다.

제안 보내기:

11. **보내기 창.** 메시지 하나를 적는다(비우면 요약을 쓴다). 누르기 전에 "보낼 변경"과, 원본이 앞서 있었으면 "먼저 받아 합친 변경", "겹쳐서 이렇게 합친 것"을 보인다(게시 창과 같은 미리보기). 구독이면 "내 계정에 이 저장소의 사본이 공개로 만들어집니다. 이미 있으면 그것을 씁니다."를 적는다. 관리하는 저장소에는 이 안내가 없다.
12. **제안은 커밋 하나다.** 부모는 방금 받은 원본의 끝, 내용은 합친 결과, 작성자는 계정의 noreply 서명이다. 제안의 제목은 메시지의 첫 줄(72자까지), 본문은 메시지 전체다. 보낼 변경이 없으면 `nothing_to_send`다.
13. **올릴 곳.** 관리하는 저장소는 그 저장소의 `aalib/proposal-<id>`, 구독은 내 사본의 같은 이름 브랜치다. `<id>`는 `aa_format::new_id()`다. 이 앱이 남의 저장소나 사본의 `main`에 올리는 일은 없다(예외는 18, 19).
14. **사본.** 사본 만들기를 요청하고(이미 있으면 GitHub가 그것을 돌려준다), 받은 저장소를 다시 조회해 "사본이고 그 원본이 이 저장소"인지 확인한 뒤에만 올린다. 아니면 `internal`로 멈춘다. 사본의 이름은 응답에서 읽는다(같은 이름이 이미 있으면 GitHub가 바꾼다). 사본이 준비될 때까지 2초 간격으로 60초까지 기다리고, 넘으면 `copy_not_ready`("사본을 준비하는 중입니다. 잠시 뒤 다시 보내 주세요")다.
15. **보내기는 다시 눌러도 안전하다.** 순서는 ①로컬에서 커밋을 만들어 `refs/aalib/sent/<id>`에 두고 기록에 "보내는 중"으로 적는다 → ②올릴 곳을 정한다(REST) → ③올린다 → ④제안을 연다(REST) → ⑤기록을 "기다리는 중"으로 바꾸고 초안을 지우고 `proposing`을 끈다. ①~④에서 멈추면 초안은 그대로다. 다시 보낼 때 "보내는 중" 기록이 있고 부모와 내용이 지금 만들 것과 같으면 그 커밋과 `<id>`를 다시 쓴다. 다르면 옛 기록을 버리고(옛 브랜치는 지워 본다) 새 `<id>`로 한다. ④에서 "이미 열려 있음"이면 그 브랜치로 열린 제안을 찾아 그 번호를 쓴다.
16. **보낸 뒤.** 화면은 원본의 모습으로 돌아간다(제안은 받아들여져야 반영된다). "제안을 보냈습니다. 받아들여지면 새로고침할 때 반영됩니다."를 알린다. 같은 저장소에서 새 제안을 바로 시작할 수 있다.

보낸 제안:

17. **보낸 제안은 데이터 폴더의 `proposals.json`에 적는다.** 항목: 저장소 키, `<id>`, 번호, 제목, 보낸 시각, 올린 곳(주인과 이름), 상태(`sending`, `open`, `accepted`, `declined`), 주소. 상태는 로그인해 있을 때 앱을 켠 뒤와 그 저장소를 새로고침할 때 조회해 고친다. 끝난 제안(`accepted`, `declined`)을 처음 본 순간 올렸던 브랜치를 지워 본다(실패는 무시). 브랜치는 REST로만, 이름이 `aalib/proposal-`로 시작하는 것만 지운다. 끝난 제안은 "목록에서 지우기"로 사람이 지울 때까지 남는다.
    - **원본과 겹치는 항목(설계 7.5절).** 기다리는 제안마다, 보낸 커밋(`refs/aalib/sent/<id>`)을 원본의 지금 끝과 합쳐 보아 겹친 건수를 센다. 네트워크를 쓰지 않는다. 펼치면 무엇이 겹치고 기본값으로 어떻게 합쳐질지 보인다.

빈 저장소에서 시작하기 (설계 7.6.2절):

18. **기록이 없는 저장소.** 내 저장소나 관리하는 저장소이면 "여기서 시작하기"가 나온다. 누르면 제목이 저장소 이름인 매니페스트 하나를 담은 첫 기록을 `main`에 직접 올린다. 그 뒤로 내 저장소는 고쳐서 게시하고, 관리하는 저장소는 제안으로 채운다. 구독이면 "아직 내용이 없습니다"뿐이다.
19. **매니페스트가 없고 다른 파일만 있는 저장소.** 등록할 때 쓰기 권한이 있거나 주인이면 `not_aa_repo` 대신 `can_start`를 내고, 화면이 "AA 저장소가 아닙니다. 여기서 AA 저장소를 시작할까요? 지금 있는 파일은 그대로 둡니다."를 묻는다. 수락하면 기존 파일을 건드리지 않고 `aa-repo.json`만 더한 기록을 올리고 등록한다. 기본 브랜치가 `main`일 때만이다. 아니면 `not_aa_repo` 그대로다.

올리기 안전장치 (계획 6의 할 일):

20. **`aa-git`의 올리기는 강제(`+`)와 삭제(`:refs/…`) 형식을 거절한다.** 새 오류 `GitError::UnsafeRefspec`. 원격의 브랜치를 Git으로 지우는 길은 없다(17의 REST뿐).
21. **게시는 원격의 끝에 매니페스트가 있을 때만 올린다.** 없으면 `not_aa_repo`다. 처음 게시는 지금처럼 빈 저장소(또는 우리가 올린 그 내용)에만 올린다. 19는 사람이 수락한 한 번의 예외다.

넘겨받은 문구:

22. `remote_replaced`에 "이 컴퓨터에서 뺀 뒤 다시 등록해 주세요.", `no_permission`에 "GitHub에서 이 저장소에 쓸 수 있는 계정인지 확인해 주세요."를 덧붙인다. `push_declined`는 "GitHub가 받지 않았습니다."를 먼저 적고 GitHub의 글은 "자세히" 아래에 둔다.
23. **`MergeError::Invalid`는 새 코드 `duplicate_ids`다.** "저장소에 같은 ID가 둘 이상 있어 합칠 수 없습니다. 저장소를 관리하는 사람에게 알려 주세요."

새 오류 코드: `nothing_to_send`, `copy_not_ready`, `can_start{address}`, `duplicate_ids`, `not_proposing`.

## Global Constraints

- 화면의 문구에 Git 용어(커밋, 푸시, 브랜치, 머지, 리모트, fork, PR)를 쓰지 않는다. "제안", "사본", "받아 오기", "합치기", "보내기"를 쓴다. 문구는 모두 `app/src/i18n/ko.ts`의 키로 둔다.
- Rust가 화면에 넘기는 오류는 코드와 값이다(`AppError`, `snake_case` 태그). 화면에 넘기는 타입의 필드는 `camelCase`다.
- 토큰은 키체인 밖에 남기지 않는다. `Debug`, 오류 값, 로그, 원격 주소 문자열에 넣지 않는다.
- 실제 이메일을 커밋에 넣지 않는다. 올리는 커밋의 작성자는 `aa_git::noreply_signature`만 쓴다.
- GitHub에 쓰는 요청은 이것뿐이다: 저장소 만들기와 주제 붙이기(계획 6), 사본 만들기, 제안 열기, `aalib/proposal-`로 시작하는 브랜치 지우기. 저장소 지우기, 설정 바꾸기, 강제 올리기는 코드에 없어야 한다.
- 가짜 백엔드(`app/src/api/mock*.ts`)는 Rust와 같은 규칙으로 동작한다.
- 자동 시험은 인터넷과 실제 키체인을 쓰지 않는다. Git 원격은 `RemoteResolver`로 `file://`의 bare 저장소를, REST는 `wiremock`을 쓴다.
- REST를 부르는 동안에는 `Library`의 어떤 잠금도 잡지 않는다(계획 6의 `publish.rs`와 같다).
- 커밋: 작성자 `tunarider <tunarider@tunaground.net>`, 끝에 `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`. 푸시하지 않고 원격을 더하지 않는다.
- 끝낼 때: `cargo test --workspace`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo fmt --check`, `npm --prefix app test`, `npm --prefix app run build`.

## Review Focus

1. **보내기가 중간에 멈춘 뒤 다시 보내기.** 올린 뒤 제안 열기가 실패했을 때, 다시 누르면 브랜치가 하나만 남고 제안도 하나만 열린다. 그 사이에 더 고쳤으면 새 `<id>`로 가고 초안은 어느 경우에도 남는다. → Task 3의 `resend_reuses_the_prepared_commit`, Task 6의 `send_after_failed_open_does_not_duplicate`.
2. **쓰는 중에 원본이 같은 묶음을 바꾼 뒤의 새로고침과 보내기.** 양쪽의 AA가 모두 남고, 보낸 커밋의 부모가 원본의 최신 끝이다. → Task 2의 `refresh_rebases_a_proposal`, Task 3의 `prepare_merges_when_upstream_moved`.
3. **엉뚱한 곳에 올리기.** 사본이 그 원본의 사본이 아닐 때, 권한이 없는데 같은 저장소로 올리려 할 때, refspec에 `+`나 삭제가 섞였을 때 모두 올리기 전에 멈춘다. → Task 1의 `push_rejects_force_and_delete`, Task 6의 `send_stops_when_copy_is_not_of_this_repo`.
4. **종류가 바뀌는 순간의 쓰던 제안.** 구독 → 관리하는 저장소 → 구독, 구독 → 내 저장소로 바뀌어도 초안과 변경 수가 그대로다. → Task 2의 `kind_changes_keep_the_draft`.
5. **기존 파일이 있는 저장소에서 시작하기.** README가 그대로 남고 `aa-repo.json`만 더해지며, 그 사이 원격이 바뀌었으면 올리지 않고 멈춘다. → Task 4의 `start_in_existing_keeps_other_files`.

---

### Task 1: aa-git과 aa-github 보강

**Files:**
- Modify: `crates/aa-git/src/remote.rs`, `crates/aa-git/src/snapshot.rs`
- Modify: `crates/aa-github/src/rest.rs`, `crates/aa-github/src/lib.rs`

**Interfaces:**
- Produces (`aa-git`):
  - `GitError::UnsafeRefspec`("강제나 삭제로는 올리지 않습니다"). `Store::push`가 refspec을 전송 전에 검사한다: `+`로 시작하지 않고, `:` 앞(보낼 쪽)이 비어 있지 않고, 뒤가 `refs/heads/`로 시작한다. `push_commit`은 `push`를 거친다.
  - `fn has_manifest(&self, commit: Oid) -> Result<bool, GitError>`: 그 커밋의 맨 위에 `aa-repo.json`이 있는지. 내용은 읽지 않는다.
  - `fn tree_and_parents(&self, commit: Oid) -> Result<(Oid, Vec<Oid>), GitError>`.
- Produces (`aa-github`):
  - `Pull`에 `title: String`을 더한다.
  - `ApiError::PullExists`: `create_pull`이 422이고 `errors[].message`에 `"A pull request already exists"`가 들어 있을 때. 변경이 없을 때(`"No commits between"`)는 `Validation { message }`.
  - `async fn open_pull_by_head(&self, owner: &str, name: &str, head: &str) -> Result<Option<Pull>, ApiError>` (`GET /repos/{owner}/{name}/pulls?state=open&head=<head>`, `head`는 `주인:브랜치`).
  - `async fn delete_proposal_branch(&self, owner: &str, name: &str, id: &str) -> Result<(), ApiError>` (`DELETE /repos/{owner}/{name}/git/refs/heads/aalib/proposal-<id>`). `id`가 소문자 영숫자 10자가 아니면 요청하지 않고 `Validation`. 404와 422(이미 없음)는 성공이다.
  - `Repo.parent`가 `GET /repos`의 `parent.owner.login`, `parent.name`에서 채워지는지 시험으로 고정한다.

- [ ] **Step 1: 실패하는 시험을 쓴다**

```rust
// aa-git
// push_rejects_force_and_delete          ("+refs/a:refs/heads/main", ":refs/heads/main", "refs/a:refs/tags/x" → UnsafeRefspec, 원격은 그대로)
// push_commit_to_a_proposal_branch       (원격에 refs/heads/aalib/proposal-abc 생김, main 그대로)
// has_manifest_true_and_false            (README만 든 커밋 → false)
// aa-github (wiremock)
// create_pull_already_exists_is_pull_exists
// open_pull_by_head_sends_the_head_query  (query_param("head", "me:aalib/proposal-abcdefghij"))
// delete_proposal_branch_builds_the_path  (path == "/repos/o/n/git/refs/heads/aalib/proposal-abcdefghij")
// delete_proposal_branch_refuses_a_bad_id ("../main", "main", "" → 요청이 0번)
// delete_proposal_branch_missing_is_ok    (404, 422)
// repo_reads_parent_of_a_copy
```

- [ ] **Step 2:** `cargo test -p aa-git -p aa-github` → 새 시험이 실패한다.
- [ ] **Step 3:** 위 인터페이스를 구현한다.
- [ ] **Step 4:** `cargo test -p aa-git -p aa-github` → 통과. 계획 6의 올리기 시험이 그대로 통과한다.
- [ ] **Step 5:** 커밋 `feat(git,github): 올리기 형식 검사와 제안에 쓸 REST`.

---

### Task 2: aa-app — 관리하는 저장소와 쓰는 중인 제안

**Files:**
- Modify: `crates/aa-app/src/registry.rs`, `view.rs`, `draft.rs`, `local.rs`, `pending.rs`, `history.rs`, `library.rs`, `publish.rs`, `error.rs`, `lib.rs`
- Create: `crates/aa-app/src/proposal.rs`

**Interfaces:**
- Produces:
  - `RepoKind::Managed`. `RepoEntry.proposing: bool`(`#[serde(default)]`), `RepoInfo.proposing: bool`.
  - `impl RepoEntry { pub fn drafting(&self) -> bool }`: `Local`, `Mine`, 또는 `proposing`. 지금 `Local | Mine`으로 "초안이 있을 수 있음"을 가르는 곳(`pending.rs:17`, `local.rs:45`, `library.rs:615`, `history.rs:289`, `draft.rs`의 `editable_entry`)이 이것을 쓴다.
  - 기준 끝: `Local`과 `Mine`은 `MAIN_REF`, `Subscription`과 `Managed`는 `HEAD`. `pub(crate) fn base_tip(&self, entry: &RepoEntry, store: &Store) -> Result<Option<Oid>, AppError>` 하나로 모은다.
  - `Library::start_proposal(&self, key: &str) -> Result<(), AppError>`: `Subscription`이나 `Managed`이고 기록이 있을 때만. 아니면 `ReadOnly`. 이미 쓰는 중이면 아무 일도 하지 않는다.
  - `Library::discard_proposal(&self, key: &str) -> Result<(), AppError>`: 초안과 실행 취소 목록을 지우고 `proposing`을 끄고 기준 끝으로 다시 색인한다. 쓰는 중이 아니면 `NotProposing`.
  - `Library::set_managed(&self, key: &str, managed: bool) -> Result<bool, AppError>`: `Subscription`↔`Managed`만 바꾼다. 바뀌었으면 `true`. `Local`, `Mine`은 건드리지 않는다.
  - `claim_owned`가 `Managed`도 `Mine`으로 옮기고 `proposing`을 끈다. `Mine`의 `main`은 `HEAD`가 가리키던 끝이어야 한다(기본 브랜치가 `main`이 아니면 옮기지 않는다).
  - `refresh`: `Subscription`과 `Managed`가 쓰는 중이면, 받아 온 새 끝 위로 초안을 옮긴다(정한 것 8). 병합의 몸통은 `publish.rs`의 `merge_onto`를 쓴다. `RefreshOutcome`은 지금과 같다.
  - `AppError::NotProposing`, `AppError::DuplicateIds`. `MergeError::Invalid`를 내던 곳이 `DuplicateIds`를 낸다.
  - `unsubscribe`가 `Managed`도 받는다.

- [ ] **Step 1: 실패하는 시험을 쓴다** (`proposal.rs`의 `tests`, 원격은 `file://`)

```rust
// start_proposal_makes_a_subscription_editable   (edit 성공, pending 1건, repos()[..].proposing && dirty)
// start_proposal_on_empty_or_local_is_read_only
// edit_without_start_is_read_only
// discard_proposal_restores_the_upstream_view     (children/items가 원본과 같음, pending 0, undo 불가)
// discard_without_proposal_is_not_proposing
// refresh_rebases_a_proposal                      (원본이 같은 묶음 끝에 AA 추가 → 새로고침 뒤 양쪽 AA 모두, 초안의 부모 == 새 HEAD)
// refresh_with_replaced_upstream_keeps_the_draft  (last_error == RemoteReplaced, 초안 ID 그대로)
// kind_changes_keep_the_draft                     (set_managed(true) → set_managed(false) → claim_owned: pending 건수 그대로, 끝에 proposing == false && kind == Mine)
// set_managed_ignores_local_and_mine
// unsubscribe_removes_a_proposing_repo
// duplicate_ids_in_upstream_is_duplicate_ids
// registry_without_proposing_field_loads_as_false
```

- [ ] **Step 2:** `cargo test -p aa-app proposal` → 실패.
- [ ] **Step 3:** 구현한다. 쓰는 중인 저장소의 편집, 변경 목록, 실행 취소, 이력 화면은 새 코드를 쓰지 않고 `drafting()`과 `base_tip`으로 기존 길을 탄다.
- [ ] **Step 4:** `cargo test -p aa-app` → 전부 통과.
- [ ] **Step 5:** 커밋 `feat(app-core): 관리하는 저장소와 쓰는 중인 제안`.

---

### Task 3: aa-app — 제안을 만들어 올리고 기록한다

**Files:**
- Create: `crates/aa-app/src/sent.rs`
- Modify: `crates/aa-app/src/proposal.rs`, `publish.rs`, `view.rs`, `library.rs`, `error.rs`, `lib.rs`

**Interfaces:**
- Consumes: Task 1의 `push_commit`, `tree_and_parents`. Task 2의 `base_tip`, `merge_onto`.
- Produces:

```rust
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "snake_case")]
pub enum SentState { Sending, Open, Accepted, Declined }

#[derive(Serialize, Deserialize, Clone, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SentProposal {
    pub key: String,            // 원본 저장소의 키
    pub id: String,             // aalib/proposal-<id>
    pub number: Option<u64>,    // Sending이면 None
    pub title: String,
    pub sent_at: i64,
    pub target_owner: String,   // 올린 곳. Sending이고 아직 모르면 빈 문자열
    pub target_name: String,
    pub state: SentState,
    pub url: Option<String>,
}

pub struct Prepared { pub id: String, pub title: String, pub body: String }
```

  - `Library::proposal_preview(&self, key) -> Result<PublishPreview, AppError>`: 원본을 받아 보고(토큰 없이) 계획 6의 미리보기와 같은 값을 낸다. 쓰는 중이 아니면 `NotProposing`.
  - `Library::prepare_proposal(&self, key, creds: &Credentials, message: &str) -> Result<Prepared, AppError>`: 정한 것 12와 15의 ①. `creds`는 서명에만 쓴다. `title`은 메시지의 첫 줄을 72자로 자른 것(비면 화면이 요약을 보낸다고 보고, 그래도 비면 `"AA 서고에서 보낸 제안"`). 보낼 변경이 없으면 `NothingToSend`.
  - `Library::push_proposal(&self, key, id: &str, target: &RepoAddr, creds: &Credentials) -> Result<(), AppError>`: `refs/aalib/sent/<id>`의 커밋을 `target`의 `aalib/proposal-<id>`로 올리고 기록에 올린 곳을 적는다. 편집 잠금을 잡지 않는다.
  - `Library::finish_proposal(&self, key, id: &str, number: u64, url: &str) -> Result<SentProposal, AppError>`: 정한 것 15의 ⑤. 초안이 보낸 커밋과 같은 내용일 때만 초안을 지운다(그 사이에 더 고쳤으면 초안과 `proposing`을 둔다).
  - `Library::stale_sending(&self, key) -> Vec<SentProposal>`: 버린 "보내는 중" 기록(브랜치를 지워 볼 것). 부르면 비운다.
  - `Library::sent(&self) -> Vec<SentProposal>`(보낸 시각 내림차순), `Library::set_sent_state(&self, id, state) -> Result<bool, AppError>`(바뀌었으면 `true`), `Library::forget_sent(&self, id) -> Result<(), AppError>`(끝난 것만, `refs/aalib/sent/<id>`도 지운다. 아니면 `ReadOnly`).
  - `Library::sent_overlap(&self, id) -> Result<Vec<ConflictView>, AppError>`: 정한 것 17의 둘째 줄. `Open`만. 원본의 끝이 보낸 커밋을 이미 품고 있으면 빈 목록.
  - `unsubscribe`가 그 키의 기록과 `refs/aalib/sent/*`를 지운다.
  - `AppError::NothingToSend`.

- [ ] **Step 1: 실패하는 시험을 쓴다** (`sent.rs`의 `tests`. 원본과 "사본"은 각각 `file://` bare 저장소)

```rust
// prepare_makes_one_commit_on_the_upstream_tip     (부모 == 원본 끝, 작성자 == noreply, 초안은 그대로)
// prepare_merges_when_upstream_moved               (원본이 앞선 뒤: 부모 == 새 끝, 양쪽 AA 모두)
// prepare_with_no_changes_is_nothing_to_send
// prepare_title_is_first_line_cut_at_72
// push_goes_to_the_proposal_branch_only            (사본의 main 그대로, aalib/proposal-<id> == 보낸 커밋)
// finish_clears_the_draft_and_records_open         (proposing == false, pending 0, sent()[0].state == Open, number == Some(7))
// finish_keeps_a_draft_edited_since_prepare        (prepare 뒤 edit → finish: 초안 남음, proposing == true, 기록은 Open)
// resend_reuses_the_prepared_commit                (prepare → push → 다시 prepare: 같은 id, 같은 커밋, stale_sending 비어 있음)
// resend_after_more_edits_uses_a_new_id            (다른 id, stale_sending에 옛 것 하나, 옛 sent ref 없음)
// sent_overlap_counts_conflicts_with_upstream      (보낸 뒤 원본이 같은 AA 본문을 고침 → 1건, resolution "keep_both")
// sent_overlap_is_empty_once_included
// forget_only_finished
// proposals_file_survives_reopen
```

- [ ] **Step 2:** `cargo test -p aa-app sent` → 실패.
- [ ] **Step 3:** 구현한다. `proposals.json`은 `account.json`처럼 임시 파일에 쓰고 이름을 바꾼다.
- [ ] **Step 4:** `cargo test -p aa-app` → 통과. 규모 시험 하나를 더한다(`#[ignore]`, release, AA 10만 개): `prepare_proposal` 2초 이내.
- [ ] **Step 5:** 커밋 `feat(app-core): 제안을 만들어 올리고 기록한다`.

---

### Task 4: aa-app — 빈 저장소에서 시작하기와 게시 대상 확인

**Files:**
- Create: `crates/aa-app/src/start.rs`
- Modify: `crates/aa-app/src/library.rs`, `publish.rs`, `draft.rs`, `lib.rs`

**Interfaces:**
- Consumes: Task 1의 `has_manifest`, Task 2의 `Managed`.
- Produces:
  - `Library::start_empty(&self, key: &str, creds: &Credentials) -> Result<(), AppError>`: `Mine`이나 `Managed`이고 로컬에 기록이 없을 때만(아니면 `ReadOnly`). 원격이 여전히 비어 있는지 확인하고(아니면 그냥 받아 와 등록 상태를 맞추고 끝낸다), 제목이 저장소 이름인 매니페스트 하나를 담은 커밋을 `main`으로 올린 뒤 로컬의 `main`과 `HEAD`를 맞추고 색인한다. `Mine`의 주인이 `creds.login`과 다르면 `WrongAccount`.
  - `Library::subscribe_starting(&self, input: &str, creds: &Credentials, kind: RepoKind) -> Result<RepoEntry, AppError>`: 정한 것 19. 받아 온 끝에 매니페스트가 이미 있으면 보통의 등록과 같다. 없으면 그 끝을 부모로 `aa-repo.json`만 더한 커밋을 `main`으로 올리고 등록한다. 기본 브랜치가 `main`이 아니면 `NotAaRepo`. 올리기에 실패하면 등록하지 않고 폴더를 지운다.
  - 게시(`publish`)가 받아 온 원격 끝에 매니페스트가 없으면 `NotAaRepo`로 멈춘다(정한 것 21). 로컬은 그대로다.

- [ ] **Step 1: 실패하는 시험을 쓴다**

```rust
// start_empty_pushes_a_manifest_and_becomes_editable   (원격 main의 파일 == ["aa-repo.json"], Mine은 edit 성공, repos()[..].empty == false)
// start_empty_on_managed_then_needs_a_proposal         (edit는 ReadOnly, start_proposal 뒤에는 성공)
// start_empty_when_remote_filled_meanwhile_just_syncs  (올리지 않음, 원격 끝 그대로)
// start_empty_on_subscription_is_read_only
// start_in_existing_keeps_other_files                  (원격 main의 파일 == ["README.md", "aa-repo.json"], 부모 == 옛 끝)
// start_in_existing_on_master_is_not_aa_repo
// start_in_existing_push_failure_leaves_nothing        (읽기 전용 원격: 목록에 없음, 폴더 없음)
// publish_to_a_remote_without_manifest_is_not_aa_repo  (원격 main을 README만 있는 커밋으로 바꿔 둠 → NotAaRepo, 초안 그대로)
```

- [ ] **Step 2:** `cargo test -p aa-app start` → 실패.
- [ ] **Step 3:** 구현한다.
- [ ] **Step 4:** `cargo test -p aa-app` → 통과.
- [ ] **Step 5:** 커밋 `feat(app-core): 빈 저장소에서 시작하기와 게시 대상 확인`.

---

### Task 5: Tauri — 권한으로 나누기와 시작 명령

**Files:**
- Create: `app/src-tauri/src/access.rs`
- Modify: `app/src-tauri/src/lib.rs`, `app/src-tauri/src/account.rs`

**Interfaces:**
- Consumes: `Client::repo`, `Library::{subscribe_as, set_managed, claim_owned, start_empty, subscribe_starting}`.
- Produces:
  - `access.rs`:
    - `pub enum Access { Owner, Write, Read }`, `pub fn classify(login: &str, repo: &Repo) -> Access`(주인이 `login`과 같으면 `Owner`, 아니고 `permissions.push`면 `Write`).
    - `pub struct Checked(Mutex<HashMap<String, Instant>>)`: 저장소마다 마지막 확인 시각. `fn due(&self, key) -> bool`(10분).
    - `pub async fn recheck(lib, accounts, checked, keys: Vec<String>, force: bool) -> Vec<String>`: 로그인해 있을 때만, `Subscription`과 `Managed`인 키마다 `repo()`를 불러 `set_managed`한다. 종류가 바뀐 키를 돌려준다. REST 오류는 그 키를 건너뛴다. 401이면 멈춘다.
  - 명령 `subscribe`: 로그인해 있으면 받은 뒤 `recheck`(force)로 종류를 맞춘다. `subscribe_as`가 `NotAaRepo`이고 로그인해 있으면 `repo()`로 권한을 보아 `Owner`나 `Write`이고 기본 브랜치가 `main`이면 `AppError::CanStart { address }`를 낸다.
  - 명령 `start_here(address: String) -> RepoInfo`: `can_start` 뒤에 화면이 부른다. 권한을 다시 확인하고 `subscribe_starting`.
  - 명령 `start_empty(key: String) -> RepoInfo`.
  - 명령 `refresh`: 끝난 뒤 그 키가 `due`이면 `recheck`. 돌려주는 값에 `kindChanged: bool`을 더한다.
  - 명령 `account`와 `login_wait`: `claim_owned` 뒤에 모든 키를 `recheck`(force)한다. 실패해도 계정은 돌려준다.
  - `AppError::CanStart { address: String }`(`aa-app/src/error.rs`에 더한다).

- [ ] **Step 1: 실패하는 시험을 쓴다** (`access.rs`의 `tests`, `wiremock`과 `file://`)

```rust
// classify_owner_write_read                (주인 대소문자 무시, permissions 없음 → Read)
// subscribe_with_push_permission_is_managed
// subscribe_logged_out_is_subscription_and_calls_no_api   (REST 요청 0번)
// recheck_moves_both_ways                  (push true → Managed, 다음에 false → Subscription)
// recheck_skips_on_network_error_and_keeps_the_kind
// recheck_respects_the_ten_minute_gap      (force == false로 두 번 → REST 1번)
// not_aa_repo_with_write_access_is_can_start
// not_aa_repo_without_access_stays_not_aa_repo
// start_here_rechecks_permission           (그 사이 권한이 없어짐 → NoPermission, 등록 안 됨)
```

- [ ] **Step 2:** `cargo test -p app` (패키지 이름은 `app/src-tauri/Cargo.toml`의 것) → 실패.
- [ ] **Step 3:** 구현한다.
- [ ] **Step 4:** `cargo test --workspace` → 통과.
- [ ] **Step 5:** 커밋 `feat(app): 쓰기 권한으로 저장소를 나누고 빈 저장소에서 시작한다`.

---

### Task 6: Tauri — 제안 보내기와 보낸 제안

**Files:**
- Create: `app/src-tauri/src/proposal.rs`
- Modify: `app/src-tauri/src/lib.rs`

**Interfaces:**
- Consumes: Task 1의 REST, Task 3의 `prepare_proposal`/`push_proposal`/`finish_proposal`/`stale_sending`/`sent`/`set_sent_state`/`forget_sent`/`sent_overlap`, Task 5의 `classify`.
- Produces (명령, 모두 비동기):
  - `start_proposal(key)`, `discard_proposal(key)`, `proposal_preview(key) -> PublishPreview`.
  - `send_proposal(key: String, message: String) -> SentProposal`. 순서:
    1. 자격 증명(없으면 `LoginRequired`) → `prepare_proposal`(로컬 검사가 REST보다 먼저다).
    2. `stale_sending`의 브랜치를 `delete_proposal_branch`로 지워 본다(실패 무시).
    3. `repo(owner, name)` → `classify`. `Write`면 올릴 곳은 그 저장소, `Read`면 `fork()` 뒤 받은 저장소를 `repo()`로 다시 조회해 `fork && parent == (owner, name)`(대소문자 무시)인지 본다. 아니면 `Internal`. `Owner`면 `Internal`(내 저장소는 제안하지 않는다).
    4. 사본이면 `aa_git::remote_is_empty`가 거짓이 될 때까지 기다린다(2초 간격, 60초, 넘으면 `CopyNotReady`).
    5. `push_proposal`.
    6. `create_pull(owner, name, head, base = 기본 브랜치, title, body)`. `head`는 같은 저장소면 `aalib/proposal-<id>`, 사본이면 `<login>:aalib/proposal-<id>`. `PullExists`면 `open_pull_by_head`로 찾는다.
    7. `finish_proposal`.
  - `sent_proposals() -> Vec<SentProposal>`, `sent_overlap(id) -> Vec<ConflictView>`, `forget_sent(id)`.
  - `check_sent(key: Option<String>) -> Vec<SentProposal>`: 로그인해 있을 때 `Open`인 것마다 `pull()`을 조회해 `merged`면 `Accepted`, 닫혔으면 `Declined`로 바꾸고, 바뀐 것의 브랜치를 지워 본다. 바뀐 것만 돌려준다. `Sending`은 건드리지 않는다. 로그아웃 상태면 빈 목록.
  - `AppError::CopyNotReady`.

- [ ] **Step 1: 실패하는 시험을 쓴다** (`proposal.rs`의 `tests`. REST는 `wiremock`, 원본과 사본은 `file://`)

```rust
// send_to_a_managed_repo_opens_in_the_same_repo        (fork 요청 0번, create_pull의 head == "aalib/proposal-<id>")
// send_to_a_subscription_goes_through_a_copy           (head == "me:aalib/proposal-<id>", 사본의 main 그대로)
// send_stops_when_copy_is_not_of_this_repo             (parent가 다름 → Internal, 사본에 브랜치 없음, 초안 그대로)
// send_logged_out_is_login_required_before_any_request
// send_with_nothing_to_send_calls_no_api
// send_after_failed_open_does_not_duplicate            (create_pull 500 → 다시: 같은 id, 브랜치 하나, sent() 하나가 Open)
// send_when_pull_already_exists_adopts_it              (PullExists → open_pull_by_head의 번호)
// send_waits_for_the_copy_then_gives_up                (계속 빈 사본, 시험에서는 기다리는 시간을 줄일 수 있게 한도를 인자로 받는다 → CopyNotReady)
// check_sent_marks_accepted_and_declined_and_cleans_up (delete 요청이 바뀐 것마다 1번, 실패해도 상태는 바뀜)
// check_sent_logged_out_does_nothing
```

- [ ] **Step 2:** → 실패.
- [ ] **Step 3:** 구현한다. 토큰이 `Internal.detail`에 들어가지 않는지 계획 6의 방식으로 단언한다.
- [ ] **Step 4:** `cargo test --workspace`, `cargo clippy --workspace --all-targets -- -D warnings` → 통과.
- [ ] **Step 5:** 커밋 `feat(app): 제안을 보내고 보낸 제안의 상태를 본다`.

---

### Task 7: 화면의 API와 가짜 백엔드

**Files:**
- Modify: `app/src/api/types.ts`, `index.ts`, `tauri.ts`, `errors.ts`, `editable.ts`, `mock.ts`, `mockPublish.ts`, `app/src/i18n/ko.ts`
- Create: `app/src/api/mockProposal.ts`, `app/src/api/mockProposal.test.ts`

**Interfaces:**
- Produces (`types.ts`): `RepoInfo.kind`에 `"managed"`, `RepoInfo.proposing: boolean`, `SentProposal`(Task 3과 같은 필드, `state: "sending" | "open" | "accepted" | "declined"`), `RefreshOutcome.kindChanged: boolean`.
- Produces (`index.ts`의 `api`): `startProposal(key)`, `discardProposal(key)`, `proposalPreview(key)`, `sendProposal(key, message)`, `sentProposals()`, `sentOverlap(id)`, `forgetSent(id)`, `checkSent(key?)`, `startHere(address)`, `startEmpty(key)`.
- `editable.ts`: 고칠 수 있음 = `local`, 기록이 있는 `mine`, 또는 `proposing`.
- 오류 문구(`errors.ts`): 새 코드 다섯과 정한 것 22, 23의 문구.
- 가짜 백엔드: 구독에 `proposing`과 초안을 두고, `sendProposal`은 초안을 비우고 기록을 더한다. 시험 손잡이 `setAccess(key, "write" | "read")`, `upstreamEdit(key)`, `settleSent(id, "accepted" | "declined")`, 계획 6의 `failNext`/`failAfterNext`가 `sendProposal`에도 듣는다(`failAfterNext`는 "올린 뒤 열기 실패": 초안이 남고 기록은 `sending`).

- [ ] **Step 1:** `mockProposal.test.ts`를 쓴다: Task 2, 3, 6의 시험 이름 가운데 화면이 기대는 규칙(시작 전 편집은 `read_only`, 보낸 뒤 변경 0건과 `proposing === false`, 다시 보내도 기록 하나, 로그아웃이면 `login_required`, 변경 없으면 `nothing_to_send`, `can_start` 뒤 `startHere`, 빈 `managed`의 `startEmpty` 뒤 편집은 여전히 `read_only`)을 가짜에 대해 단언한다.
- [ ] **Step 2:** `npm --prefix app test -- mockProposal` → 실패.
- [ ] **Step 3:** 구현한다.
- [ ] **Step 4:** `npm --prefix app test` → 통과.
- [ ] **Step 5:** 커밋 `feat(app): 제안과 관리하는 저장소의 API와 가짜 백엔드`.

---

### Task 8: 화면 — 관리하는 저장소, 제안 시작과 그만두기, 시작하기

**Files:**
- Modify: `app/src/nav/treeModel.ts`, `nav/Tree.tsx`, `actions/registry.ts`, `actions/nativeMenu.ts`, `shell/OptionsBar.tsx`, `bench/Tabs.tsx`, `side/PendingPanel.tsx`, `history/HistoryPanel.tsx`, `state/library.ts`, `state/refreshEffects.ts`, `state/startup.ts`, `i18n/ko.ts`
- Create: `app/src/proposal/DiscardProposalDialog.tsx`, `app/src/proposal/StartHereDialog.tsx`, 그 시험

**Interfaces:**
- Consumes: Task 7의 `api`.
- Produces:
  - 트리의 묶음 순서: 내 저장소, 관리하는 저장소, 구독. 쓰는 중인 저장소는 이름 옆에 노란 점과 "제안 쓰는 중"(도움말).
  - 동작(`registry.ts`): `proposal.start`("수정 제안 시작"; 구독·관리하는 저장소이고 기록이 있고 쓰는 중이 아닐 때), `proposal.discard`("제안 그만두기…"; 쓰는 중일 때), `repo.startEmpty`("여기서 시작하기"; 기록이 없는 내 저장소·관리하는 저장소). 저장소 메뉴와 우클릭 메뉴에 둔다. `App.native.test.tsx`에 새 메뉴 항목을 더한다(계획 6에서 빠뜨린 게시 항목도 함께).
  - 옵션 띠: 쓰는 중이면 게시 자리의 단추가 "제안 보내기"(Task 9가 창을 붙인다. 이 작업에서는 동작 `proposal.send`를 등록만 하고 창은 빈 자리).
  - 변경 패널의 제목: 쓰는 중이면 "보내지 않은 제안의 변경 N건".
  - 빈 저장소의 본문: 내 저장소·관리하는 저장소는 "아직 내용이 없습니다"와 "여기서 시작하기" 단추, 구독은 문구만.
  - 주소 등록 창: `can_start`를 받으면 `StartHereDialog`가 정한 것 19의 문구로 묻고 `startHere`를 부른다.
  - "이 컴퓨터에서 빼기…" 확인 창: 쓰는 중이면 "보내지 않은 제안의 변경 N건도 함께 지워집니다".
  - 새로고침 결과의 `kindChanged`가 참이면 저장소 목록을 다시 읽는다. 로그인 뒤에도 다시 읽는다.

- [ ] **Step 1:** 시험을 쓴다: 트리 묶음 순서, 구독에서 편집 동작이 꺼져 있다가 "수정 제안 시작" 뒤 켜짐, 그만두기 확인 창의 건수와 수락 뒤 원래 모습, 고친 것이 없으면 묻지 않음, 빈 관리하는 저장소의 "여기서 시작하기" 뒤 단추가 사라짐, `can_start` 흐름(취소하면 등록되지 않음), 권한이 바뀐 새로고침 뒤 묶음이 옮겨짐.
- [ ] **Step 2:** → 실패.
- [ ] **Step 3:** 구현한다.
- [ ] **Step 4:** `npm --prefix app test` → 통과.
- [ ] **Step 5:** 커밋 `feat(app): 관리하는 저장소와 제안 쓰기를 화면에 올린다`.

---

### Task 9: 화면 — 제안 보내기 창과 보낸 제안

**Files:**
- Create: `app/src/proposal/SendProposalDialog.tsx`, `app/src/proposal/SentPanel.tsx`, `app/src/proposal/proposal.module.css`, `app/src/state/sent.ts`, 그 시험
- Modify: `app/src/actions/DialogHost.tsx`, `actions/registry.ts`, `shell/OptionsBar.tsx`, `shell/StatusBar.tsx`, `state/refreshEffects.ts`, `state/startup.ts`, `i18n/ko.ts`

**Interfaces:**
- Consumes: Task 7의 `api`, 계획 6의 `PublishDialog`의 미리보기 부분과 `requireLogin`, `signIn`.
- Produces:
  - `SendProposalDialog`: 미리보기(게시 창과 같은 세 묶음, 제목만 "보낼 변경"), 메시지 입력, 구독일 때의 사본 안내(정한 것 11), "보내기". 보내는 동안 "보내는 중…". `copy_not_ready`는 창을 닫지 않고 문구와 "다시 보내기"를 보인다. `login_required`·`login_expired`는 계획 6처럼 로그인 창을 위에 쌓고 메모를 잃지 않는다. 미리보기 부분은 `PublishDialog`와 한 컴포넌트를 쓴다(복사하지 않는다).
  - `state/sent.ts`: 보낸 제안의 저장소(목록, 다시 읽기, `checkSent` 결과 반영).
  - `SentPanel`: 저장소 메뉴의 "보낸 제안…"으로 여는 창. 줄마다 제목, 저장소, 보낸 날, 상태("보내는 중", "기다리는 중", "받아들여짐", "받아들여지지 않음"), "GitHub에서 보기". 기다리는 줄은 "원본과 겹치는 항목 N건"을 보이고 펼치면 `ConflictView` 목록을 게시 창과 같은 문구로 보인다. 끝난 줄에는 "목록에서 지우기".
  - 상태 막대: 기다리는 제안이 있으면 "보낸 제안 N건"(누르면 `SentPanel`).
  - 앱을 켠 뒤와 새로고침 뒤 `checkSent`를 부르고, 상태가 바뀐 것이 있으면 알린다: "'{title}' 제안이 받아들여졌습니다" / "받아들여지지 않았습니다".
  - 보낸 뒤 알림: 정한 것 16의 문구.

- [ ] **Step 1:** 시험을 쓴다: 보내기 성공 뒤 변경 0건·알림·상태 막대 1건, 구독에만 사본 안내, `nothing_to_send`면 "보내기"가 꺼져 있음, 올린 뒤 실패(`failAfterNext`)에서 메모와 초안이 남고 다시 보내면 줄이 하나, 로그아웃 상태에서 보내기 → 로그인 → 이어서 보냄, `settleSent` 뒤 새로고침하면 알림과 상태가 바뀜, 겹치는 항목 펼치기, 끝난 것만 지울 수 있음.
- [ ] **Step 2:** → 실패.
- [ ] **Step 3:** 구현한다.
- [ ] **Step 4:** `npm --prefix app test`, `npm --prefix app run build` → 통과.
- [ ] **Step 5:** 커밋 `feat(app): 제안 보내기 창과 보낸 제안`.

---

### Task 10: 끝에서 끝 시험과 문서

**Files:**
- Modify: `app/src/App.test.tsx`, `docs/poc-findings.md`

- [ ] **Step 1:** `App.test.tsx`에 흐름 하나를 더한다: 구독 등록 → 수정 제안 시작 → AA 제목 고침 → 제안 보내기(로그인 포함) → 변경 0건, 상태 막대 "보낸 제안 1건" → `settleSent(accepted)`와 `upstreamEdit` → 새로고침 → "받아들여졌습니다" 알림과 고친 제목이 보임.
- [ ] **Step 2:** `docs/poc-findings.md`에 "M1-7에서 잰 것"(Task 3의 규모 시험 값)과 "M1에서 다뤄야 할 것" 1, 2, 3, 6, 8 아래에 이 계획에서 한 것을 적는다. 실제 GitHub로 확인하지 않은 것은 그렇게 적는다.
- [ ] **Step 3:** 끝낼 때의 다섯 명령을 모두 돌린다.
- [ ] **Step 4:** 커밋 `test(app): 제안 보내기의 끝에서 끝 흐름과 잰 것`.

---

## 끝난 뒤

1. **자동 확인.** Global Constraints의 다섯 명령.
2. **실제 앱에서 사람이 확인할 것.** 계정 둘이 있으면 좋다(A: 저장소 주인, B: 기여자). 하나뿐이면 2와 4만 본다.
   1. B로 로그인해 A의 저장소를 등록 → 구독으로 들어온다. 수정 제안 시작 → 고침 → 제안 보내기. B의 계정에 사본이 생기고, A의 저장소에 제안이 열린다. 작성자의 이메일이 noreply다.
   2. A가 GitHub 웹에서 제안을 받아들인다(Merge). B의 앱에서 새로고침 → "받아들여졌습니다", 고친 것이 보인다. 사본의 제안 브랜치가 지워졌다.
   3. A가 B를 협업자로 초대하고 B가 수락 → B의 앱에서 새로고침하면 "관리하는 저장소"로 옮겨진다(10분 간격 때문에 바로 안 되면 앱을 다시 켠다). 다시 제안을 보내면 사본이 아니라 A의 저장소 안에 올라간다.
   4. GitHub에서 빈 저장소를 만들어 등록 → "여기서 시작하기" → 고쳐서 게시된다. README를 넣어 만든 저장소를 등록 → "여기서 AA 저장소를 시작할까요?" → README가 그대로 남는다.
   5. 조직 저장소(PoC 16번, 아직 확인하지 않음): 조직이 이 앱을 승인하기 전과 후에 권한이 어떻게 보이는지.
   6. 보내는 도중 인터넷을 끊는다 → 문구가 나오고 변경이 남는다. 다시 보내면 제안이 하나만 열린다.
3. **넘길 것.** 계획과 다르게 정한 것을 이 문서 끝에 "실행하며 바뀐 것"으로 적는다. 계획 8로 넘기는 것: 받은 제안 목록과 배지, 검토 화면, 수락과 거절, 겹친 항목을 사람이 고르기, 수락한 뒤 같은 저장소 안의 제안 브랜치 지우기, 게시하지 않은 변경이 있을 때의 수락.

---

## 실행하며 바뀐 것

계획과 다르게 정했거나, 계획에 없던 것을 더한 것이다.

1. **원본이 통째로 바뀐 제안은 편집도 막는다.** 정한 것 8은 "보낼 수 없고 그만둘 수만 있다"까지만 적었다. 편집을 받아 두면 그 뒤의 새로고침이 원본의 변경을 조용히 되돌렸다. 새로고침은 받은 것을 임시 자리에 두고, 합치기가 끝난 뒤에만 기준과 쓰는 중인 것을 함께 옮긴다.
2. **정한 것 21의 새 검사는 넣지 않았다.** 매니페스트 없는 원격에 게시하지 않는 것은 이미 있던 형식 확인이 지킨다. 시험만 고정으로 두었다.
3. **`account`의 전체 권한 재확인은 앱을 켠 뒤 첫 호출과 로그인 직후에만 한다**(계획은 매 호출). 전체에 5초 제한을 두었다. 넘으면 계정만 돌려주고, 남은 저장소는 새로고침(10분 간격) 때 확인된다.
4. **주인인 저장소는 관리하는 저장소가 되지 않는다.** 기본 브랜치가 main이 아니라 구독으로 남은 내 저장소도 그렇다. 그런 저장소에서는 수정 제안을 시작할 수 없다(`read_only`).
5. **"보내는 중"으로 남은 기록을 치운다.** 올리기까지 가고 제안 열기에서 실패한 뒤 그만두거나, 모두 되돌리거나, 주인으로 로그인하거나, 구독을 해제하면 그 기록은 "정리할 것"으로 옮겨진다. 보낸 제안을 확인할 때(로그인 상태) 먼저 그 브랜치로 열린 제안이 있는지 보고, 있으면 지우지 않고 기록을 되살리며, 없으면 브랜치를 지운다. 확인에 실패하면 다음으로 미룬다.
6. **보내는 동안에는 같은 저장소의 새로고침과 두 번째 보내기를 막는다.** 새로고침은 "바뀐 것 없음"으로 끝나고, 두 번째 보내기는 `busy`다. 화면의 자동 새로고침도 보내는 중인 저장소를 건너뛴다.
7. **이미 보낸 것을 다시 보내지 않는다.** 제안 기록을 쓴 뒤의 정리에서 실패했을 때, 같은 내용·같은 기준의 열린 제안이 있으면 새로 만들지 않고 정리만 마저 한다.
8. **쓰는 중인 것이 기준에서 어긋나 있으면 다시 합친다.** 기준과 쓰는 중인 것을 옮기는 두 번의 쓰기 사이에 앱이 죽은 경우다.
9. **GitHub에 쓰기 전에 주인과 저장소 이름을 검사한다.** 이름에 쓸 수 없는 글자가 있으면 요청을 보내지 않는다. `*`가 든 refspec도 올리지 않는다.
10. **화면.** 보낸 제안의 "GitHub에서 보기"는 링크가 아니라 앱의 열기 명령을 쓴다(링크는 실제 앱에서 열리지 않는다). 제안 화면의 겹침 설명은 "게시된 쪽" 대신 "원본 쪽"이다. 보내기 안에서 로그인했더니 내 저장소가 된 경우는 창을 닫고 알린다. "여기서 시작하기"가 거절되면 이유를 보여 준다. 원본이 통째로 바뀐 제안의 문구는 "제안 그만두기 → 새로고침"을 권한다.
11. **코어에 더한 것.** `Library::remote_url_of`(사본 주소를 원격 주소로), `stale_sending` 대신 `stale_sent`와 `settle_stale`.

## 알고 남겨 둔 것

- 보내는 중에 그만두기나 구독 해제를 backend가 막지 않는다. 화면은 보내는 동안 창이 다른 조작을 막는다. 뚫리면 앱이 모르는 열린 제안과 브랜치가 남는다.
- 닫힌(받아들여지지 않은) 제안을 앱이 아직 확인하지 못한 사이에 똑같은 것을 같은 기준에서 다시 보내면 "이미 보낸 것"으로 친다. 다음 확인에서 "받아들여지지 않음"이 된다.
- 지워졌거나 볼 수 없게 된 저장소의 "정리할 것"은 확인할 때마다 다시 시도된다.
- 되살린 제안 기록은 `check_sent`의 결과에 들어가지 않아 다음에 목록을 읽을 때 보인다. 보낸 커밋의 참조가 이미 없으면 겹침 보기가 비어 나온다.
- 사본을 기다리는 동안의 모든 git 오류를 "아직"으로 본다. 인터넷이 끊겨도 60초 뒤 `copy_not_ready`가 나온다.
- GitHub가 같은 네트워크의 다른 사본(원본이 이 저장소가 아닌 것)을 돌려주면 보내기는 `internal`로 멈춘다. 다음 할 일을 알려 주지 않는다.
- 대상이 바뀐 재시도(전에는 사본, 지금은 저장소 자체)에서는 옛 사본의 브랜치가 남고, 제안의 본문과 커밋 메시지가 다를 수 있다.
- 실패한 권한 확인도 10분 간격에 센다. 앱을 켤 때 인터넷이 없으면 첫 재확인은 새로고침 때로 밀린다.
- 원본이 통째로 바뀐 제안에서도 "제안 보내기"가 눌린다. 미리보기에서 문구와 함께 막힌다.
- `repo.startEmpty`가 거절됐을 때의 "문구 (이유)" 틀이 `ko.ts` 밖에 있다.
- 사본 안내 문구는 저장된 종류를 따른다. 권한이 막 생긴 저장소는 다시 확인되기 전까지 "사본이 만들어집니다"가 나온다.
- 보낸 제안 패널은 저장소 이름 대신 `owner/name`을 보여 준다.
- 제안의 겹침 보기는 합쳐서(squash) 받아들여진 제안을 "들어간 것"으로 보지 않는다.
- 셸 쪽 일부 수정과 Task 4는 시험을 구현 뒤에 썼다. 고친 것을 하나씩 꺼서 시험이 빨개지는 것으로 확인했다.

## 잰 것

- `cargo test --workspace`: 773개 통과, 0개 실패, 12개 건너뜀
- `cargo clippy --workspace --all-targets -- -D warnings`: 깨끗함
- `cargo fmt --check`: 통과
- `npm --prefix app test`: 72개 파일, 1158개 통과
- `npm --prefix app run build`: 통과
- 제안 준비(AA 100,000개, 릴리스 빌드, 원본이 앞선 상태): 17 ms (한계 2초)
- 가짜 backend로 브라우저에서: 수정 제안 시작 → 제목 고침 → 제안 보내기 → "보낸 제안 1건" → 보낸 제안 패널. 콘솔 오류 없음.

실제 GitHub와 실제 앱으로는 아무것도 확인하지 않았다. "끝난 뒤" 2의 목록이 그 확인이다.

## 실제 앱에서 확인하며 고친 것

제안 보내기(끝난 뒤 2의 1)는 실제 앱에서 확인했다. 그 과정에서 나온 것이다.

1. **다른 계정으로 로그인하면 그 계정의 것이 아닌 내 저장소는 구독으로 돌아간다**(`84743bb`). 로그인한 계정의 구독을 내 저장소로 옮기는 쪽만 있었다. 게시하지 않은 변경은 쓰던 제안이 되고, 주인으로 다시 로그인하면 돌아온다. 로그아웃만으로는 아무것도 바꾸지 않는다(사용자가 정함).
2. **사람이 누른 새로고침은 권한을 바로 다시 확인한다**(`8f275a9`). 10분 간격은 자동 새로고침만 지킨다. `refresh` 명령에 `manual` 인자가 생겼다. 조회가 404인 저장소(비공개 저장소의 협업자에서 빠졌거나 지워짐)는 구독으로 돌린다.
3. **보낸 제안은 보낸 계정에만 보이고 그 계정으로만 확인하고 정리한다**(`fcc4ba6`). 기록에 `sender`가 생겼다. 적기 전의 기록(빈 문자열)은 누구에게나 보인다. 로그아웃한 동안에는 다 보인다.

가짜 backend는 1과 3을 흉내 내지 않는다.

