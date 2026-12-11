# M1-8 브랜치, 계정별 서랍, 받은 제안의 검토 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 저장소의 종류를 없애고(연동 여부, 주인, 쓸 권한만 본다), 브랜치를 화면에 드러내 브랜치 단위로 게시하고 제안을 보내며, 저장소 목록과 데이터를 계정마다 따로 두고, 받은 제안을 앱에서 검토해 수락하거나 거절한다.

**Architecture:** 서고(`Library`)는 서랍(프로필 폴더) 하나를 연다. 셸(`app/src-tauri`)이 지금 서랍을 정하고 로그인과 로그아웃 때 갈아 끼운다. 저장소마다의 bare Git 저장소가 원본이고, 브랜치의 저장된 모습과 게시하지 않은 변경은 브랜치별 ref에 둔다. 명령은 지금처럼 저장소 키만 받고, 서고가 그 저장소의 "지금 보는 브랜치"에서 일한다. 색인은 저장소마다 지금 보는 브랜치 하나만 담는다. GitHub REST는 셸만 부르고 서고는 네트워크로 Git만 주고받는다.

**Tech Stack:** Rust 2024(git2, rusqlite, reqwest, tokio), Tauri 2, React 19 + TypeScript + zustand, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-branches-and-profiles-design.md` (이하 "개정"). 이 문서가 바탕 설계 `docs/superpowers/specs/2026-12-09-aa-library-design.md`를 고친다. 둘이 어긋나면 개정이 이긴다. 병합 규칙은 바탕 설계 7.5절이다.

## Global Constraints

- 커밋 작성자는 `tunarider <tunarider@tunaground.net>`이다. 커밋 메시지는 `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>` 한 줄로 끝난다(모델 이름을 바꿔 쓰지 않는다).
- 커밋은 이 작업이 만들거나 고친 파일만 이름으로 지정해 올린다(`git add <파일들>` 뒤 `git commit`). `git add -A`와 `git add .`은 쓰지 않는다. 저장소 뿌리의 추적되지 않는 `.env`는 건드리지 않는다.
- 아무것도 push하지 않고 원격을 더하지 않는다.
- 자동 테스트는 인터넷과 실제 키체인을 쓰지 않는다. 원격은 임시 폴더의 bare 저장소(`file://` 경로), REST는 지금 테스트가 쓰는 가짜 서버, 비밀은 `MemorySecrets`다.
- 토큰은 OS 키체인(서비스 `aa-library`, 계정 `github`)에만 둔다. Debug 출력, 오류 값, 로그, URL, 파일에 남기지 않는다.
- 게시되는 커밋의 작성자는 `Credentials::signature()`(noreply 주소)다. 수락 커밋도 같다.
- 앱이 GitHub에 쓰는 요청은 이것뿐이다: 저장소 만들기, 주제 붙이기, 사본 만들기, 브랜치에 올리기(강제 없음), 제안 열기, 제안 닫기, 제안에 답변 하나 남기기. 브랜치 지우기, 저장소 지우기, 설정 바꾸기, 강제 올리기를 보내는 코드를 두지 않는다. `Client::delete_proposal_branch`는 지운다.
- 브랜치에 올리는 곳: 주인이 나인 저장소는 그 저장소, 주인이 남이면 쓸 권한이 있어도 내 사본. 기본 브랜치에 직접 올리는 것은 주인의 게시, 제안의 수락, 빈 저장소에서 시작하기뿐이다.
- 화면의 말: "브랜치"는 쓴다. commit, push, fork, PR, merge, remote는 쓰지 않는다. 화면의 말은 게시, 제안, 수락, 거절, 사본, 가져오기다. 문자열은 모두 `app/src/i18n/ko.ts`에 둔다.
- 옛 데이터는 옮기지 않는다. 새 구조는 `<데이터 폴더>/profiles/` 아래에서 시작하고, 데이터 폴더 뿌리의 옛 `library.json`, `repos/`, `index.sqlite`, `proposals.json`은 읽지도 지우지도 않는다.
- 작업마다 끝에서 그 작업이 적은 명령이 모두 통과해야 한다. 작업 3부터 9까지는 셸과 화면이 컴파일되지 않을 수 있다(한 번에 다시 만드는 계획이다). 그 동안의 검사는 작업이 적은 크레이트 단위 명령이다. 작업 12 뒤로는 `cargo test --workspace`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo fmt --check`가, 작업 17 뒤로는 `npm --prefix app test`와 `npm --prefix app run build`가 통과해야 한다.
- 성능: AA 10만 개인 저장소에서 브랜치 바꾸기가 2초 안에 끝난다(개정 6.8절).

## Review Focus

테스트가 없으면 놓치기 쉬운 것. 줄마다 테스트를 맡은 작업을 적었다.

1. 브랜치 이름: 한글, `/`가 든 이름, 대소문자만 다른 이름(macOS의 파일 시스템은 `Foo`와 `foo`를 같은 ref로 본다), 한글의 조합형과 완성형, `a`가 있는데 `a/b`를 만드는 경우. 받지 못하는 이름은 아무것도 만들기 전에 `InvalidBranchName`이나 `BranchExists`로 거절한다. (작업 4)
2. 사본에 원본의 브랜치가 복사돼 들어 있는 경우(웹에서 만든 옛 사본)와 사본의 기본 브랜치: 내 브랜치로 잡히지 않고 목록에 두 번 나오지 않는다. (작업 4)
3. 수락하는 사이의 변화: 보낸 사람이 다시 게시했다, 기본 브랜치가 앞서 갔다, 올리기가 규칙으로 거절됐다. 어느 경우에도 원격과 이 컴퓨터의 ref가 반쯤 바뀐 채 남지 않고, 검토한 것과 다른 내용이 올라가지 않는다. (작업 8, 12)
4. 서랍을 바꾸는 사이에 돌던 명령: 옛 서랍의 결과가 새 서랍의 화면에 들어가지 않고, 지우기로 고른 서랍은 쓰는 중이면 지우지 않고 `DrawerBusy`를 낸다. (작업 10, 14)
5. 브랜치를 바꿀 때 열려 있던 것: 본문을 고치던 편집기, 그 브랜치에 없는 묶음의 탭, 실행 취소 목록. 다른 브랜치의 변경이 지금 브랜치에 섞여 저장되지 않는다. (작업 4, 15)

---

## 정해 둔 구조

모든 작업이 이 절을 따른다. 작업의 Interfaces는 여기 적힌 이름을 그대로 쓴다.

### 데이터 폴더

```
<데이터 폴더>/
  settings.json          전역 설정(글꼴, 창 배치, MLT 인코딩)
  account.json           로그인한 계정(지금 있는 파일)
  session.json           지금 서랍: {"profile": "anon" | "u<계정 번호>", "login": "<마지막으로 안 로그인 이름>" | null}
  profiles/
    anon/                로그인 안 함 서랍
    u<계정 번호>/         계정의 서랍
      library.json       저장소 목록(버전 2)
      index.sqlite       색인
      repos/<owner>/<name>.git, repos/@local/<id>.git
      proposals.json     보낸 제안의 기록
      inbox.json         받은 제안의 마지막 목록(배지를 켜자마자 보여 주려고 둔다)
      view.json          서랍마다의 화면 상태(고정 탭, 활성 탭)
```

### 저장소 하나의 ref

| ref | 뜻 |
|---|---|
| `refs/remotes/origin/<b>` | 그 저장소에 올라가 있는 브랜치. 새로고침이 원격과 같게 맞추고 없어진 것은 지운다 |
| `refs/remotes/fork/<b>` | 내 사본에 올라가 있는 브랜치. 같은 방식 |
| `refs/heads/<b>` | 이 서랍이 고칠 수 있는 브랜치의 저장된 모습. 연동된 저장소에서는 마지막으로 게시한(또는 받아 온) 모습이고, 연동되지 않은 저장소에서는 마지막 저장 지점이다 |
| `refs/aalib/draft/<b>` | 브랜치 `<b>`의 게시하지 않은 변경(트리를 담은 커밋 하나) |
| `refs/aalib/pushed/<b>` | 이 브랜치가 원격에 있는 것을 본 적이 있다는 표시(마지막으로 본 원격의 끝) |
| `refs/aalib/brought/<b>` | "기본 브랜치의 변경 가져오기"로 합쳐 넣은 기본 브랜치의 커밋. 다음 게시가 둘째 부모로 쓰고 지운다 |
| `refs/aalib/pull/<n>` | 받은 제안 `<n>`의 내용 |
| `refs/aalib/incoming`, `refs/aalib/outgoing`, `refs/aalib/start` | 지금 있는 임시 ref |

브랜치 `<b>`의 바탕(읽는 곳)과 고칠 수 있는지는 이렇게 정한다(`Library::work_of`).

1. `refs/heads/<b>`가 있으면 바탕은 그것이다. 고칠 수 있다. 단 형식이 이 앱보다 새것이거나, 원격의 같은 브랜치와 공통 조상이 없으면(통째로 바뀜) 읽기만 한다. 연동된 저장소의 기본 브랜치는 주인이 나일 때만 고칠 수 있다(`refs/heads/<기본>`이 남아 있어도 주인이 아니면 읽기만 한다).
2. 없고 `refs/remotes/origin/<b>`가 있으면 바탕은 그것이고 읽기만 한다.
3. 둘 다 없으면 `UnknownBranch`.

`refs/heads/<b>`는 이럴 때만 생긴다: 연동되지 않은 저장소의 브랜치, 주인이 나인 저장소의 기본 브랜치, 내 브랜치(이 서랍에서 만들었거나 새로고침이 내 것으로 알아본 것). 주인이 남인 저장소의 기본 브랜치에는 만들지 않는다. HEAD는 쓰지 않는다.

### 이름

```rust
// crates/aa-app/src/refs.rs
pub const ORIGIN: &str = "origin";
pub const FORK: &str = "fork";
pub const LOCAL_DEFAULT: &str = "main";
pub fn head_ref(branch: &str) -> String;                 // refs/heads/<b>
pub fn draft_ref(branch: &str) -> String;                // refs/aalib/draft/<b>
pub fn remote_ref(space: &str, branch: &str) -> String;  // refs/remotes/<space>/<b>
pub fn pushed_ref(branch: &str) -> String;
pub fn brought_ref(branch: &str) -> String;
pub fn pull_ref(number: u64) -> String;
/// 앞뒤 공백을 떼고 NFC로 맞춘 이름을 돌려준다. 받지 못하면 `InvalidBranchName`.
pub fn clean_branch_name(input: &str) -> Result<String, AppError>;

// crates/aa-app/src/account.rs
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Me { pub login: String, pub id: u64 }

// crates/aa-app/src/registry.rs (파일 버전 2)
pub struct RepoEntry {
    pub key: String, pub owner: String, pub name: String,   // owner가 "@local"이면 연동되지 않음
    pub added_at: i64, pub refreshed_at: Option<i64>,
    pub format: Option<u32>, pub last_error: Option<AppError>,
    pub default_branch: String,       // 연동되지 않은 저장소는 "main"
    pub current: String,              // 지금 보는 브랜치
    pub can_push: Option<bool>,       // 마지막으로 확인한 쓸 권한. 확인한 적 없으면 None
    pub fork: Option<String>,         // 확인된 내 사본의 "owner/name"
}
impl RepoEntry { pub fn linked(&self) -> bool; }

// crates/aa-app/src/library.rs
impl Library {
    pub fn open(dir: &Path, me: Option<Me>) -> Result<Library, AppError>;
    pub fn open_with(dir: &Path, me: Option<Me>, remote: RemoteResolver) -> Result<Library, AppError>;
    pub fn me(&self) -> Option<Me>;
    pub fn set_me(&self, me: Option<Me>);                // 로그인 이름이 바뀐 때
    pub(crate) fn owned(&self, entry: &RepoEntry) -> bool;  // 연동돼 있고 me.login == owner(대소문자 무시)
    pub(crate) fn work(&self, entry: &RepoEntry, store: &Store) -> Result<Work, AppError>;       // 지금 브랜치
    pub(crate) fn work_of(&self, entry: &RepoEntry, store: &Store, branch: &str) -> Result<Work, AppError>;
}
pub(crate) struct Work {
    pub branch: String,
    pub base_ref: String,
    pub base: Option<Oid>,            // 빈 저장소면 None
    pub draft_ref: String,
    pub editable: bool,
}
impl Work { pub(crate) fn tip(&self, store: &Store) -> Result<Option<Oid>, AppError>; } // 초안이 있으면 초안, 없으면 base
```

### 화면에 주는 타입 (`crates/aa-app/src/view.rs`, 모두 `camelCase`로 직렬화)

```rust
pub struct RepoInfo {
    pub key: String, pub owner: String, pub name: String, pub title: String,
    pub empty: bool, pub needs_app_update: bool,
    pub linked: bool, pub owned: bool, pub can_push: bool,   // can_push: owned이거나 마지막 확인이 true
    pub default_branch: String, pub branch: String,
    pub editable: bool, pub dirty: bool,                      // 지금 브랜치 기준
    pub pending: usize,                                       // 지금 브랜치의 게시하지 않은 변경의 건수(dirty가 아니면 0)
    pub inbox: usize,                                         // 받은 제안의 수(마지막 목록)
    pub refreshed_at: Option<i64>, pub last_error: Option<AppError>,
}
#[serde(rename_all = "snake_case")] pub enum Place { Local, Origin, Fork }
#[serde(rename_all = "snake_case")] pub enum SentState { Open, Accepted, Declined, Withdrawn }
pub struct BranchProposal { pub number: u64, pub state: SentState, pub url: String, pub reply: Option<String> }
pub struct BranchInfo {
    pub name: String, pub is_default: bool, pub mine: bool, pub editable: bool,
    pub place: Place,          // 게시하면 올라가는 곳. 연동되지 않았으면 Local
    pub published: bool,       // 지금 원격에 있다
    pub gone: bool,            // 원격에 있었는데 지워졌다
    pub replaced: bool,        // 원격의 같은 브랜치가 통째로 바뀌었다
    pub pending: usize,        // 게시하지 않은 변경의 건수
    pub behind: usize,         // 기본 브랜치보다 뒤처진 게시(커밋)의 수
    pub proposal: Option<BranchProposal>,
}
```

### 오류 (`crates/aa-app/src/error.rs`, `code`는 snake_case)

더한다: `UnknownBranch { key, branch }`, `InvalidBranchName`, `BranchExists`, `BranchInUse`(지금 보는 브랜치나 기본 브랜치를 지우려 함), `BranchPublished`(GitHub에 올라간 브랜치를 지우려 함), `CopyNeeded`(사본이 없는데 만들어도 된다는 동의가 없음), `ProposalChanged`(검토한 뒤 제안의 내용이 바뀜), `ReviewChanged`(새로 겹친 것이 생김), `ProposalClosed`(이미 처리된 제안), `DrawerBusy`. 뺀다: `NotProposing`. `WrongAccount`는 남긴다.

---

### Task 1: aa-git — 원격을 이름공간으로 받기, 제안의 내용 받기, 작성자 확인

**Files:**
- Modify: `crates/aa-git/src/remote.rs`, `crates/aa-git/src/snapshot.rs`, `crates/aa-git/src/lib.rs`
- Test: 같은 파일의 `#[cfg(test)]` 모듈 (`testutil.rs`의 임시 bare 저장소를 쓴다)

**Interfaces:**
- Produces:

```rust
pub struct RemoteHeads { pub default_branch: Option<String>, pub branches: Vec<(String, Oid)> } // 이름은 refs/heads/ 를 뗀 것
impl Store {
    /// 원격의 refs/heads/* 를 refs/remotes/<space>/* 로 강제로 받고, 원격에 없는 refs/remotes/<space>/* 는 지운다.
    /// 원격이 비었으면 그 이름공간을 모두 지우고 빈 목록을 돌려준다.
    pub fn fetch_heads(&self, url: &str, space: &str, token: Option<&str>) -> Result<RemoteHeads, GitError>;
    /// 원격의 refs/pull/<number>/head 를 into_ref 로 강제로 받는다. 없으면 None.
    pub fn fetch_pull(&self, url: &str, number: u64, into_ref: &str, token: Option<&str>) -> Result<Option<Oid>, GitError>;
    /// prefix 아래의 ref. 이름은 prefix를 뗀 것, 이름순.
    pub fn refs_under(&self, prefix: &str) -> Result<Vec<(String, Oid)>, GitError>;
    /// tip에서 닿고 base에서 닿지 않는 커밋의 수.
    pub fn ahead(&self, tip: Oid, base: Oid) -> Result<usize, GitError>;
    /// tip에서 닿고 base에서 닿지 않는 커밋이 하나 이상이고 모두 작성자 메일이 email인가. limit개까지만 본다(넘으면 false).
    pub fn only_authored_by(&self, tip: Oid, base: Oid, email: &str, limit: usize) -> Result<bool, GitError>;
}
```

- `sync_from_remote`를 쓰는 곳이 작업 3에서 없어진다. 이 작업에서는 그대로 둔다.

- [ ] **Step 1: 실패하는 테스트를 쓴다** (`remote.rs`의 테스트 모듈)

```rust
#[test] fn fetch_heads_mirrors_into_namespace_and_prunes() {
    // 원격에 main, 주제/하나 두 브랜치 → fetch_heads(url, "origin", None)
    // assert: branches == [("main", m), ("주제/하나", t)], default_branch == Some("main")
    // assert: store.tip("refs/remotes/origin/주제/하나") == Some(t), store.tip("refs/heads/main") == None
    // 원격에서 주제/하나 를 지우고 다시 받으면 refs/remotes/origin/주제/하나 가 없다
}
#[test] fn fetch_heads_of_empty_remote_clears_namespace() { /* branches.is_empty(), 이름공간의 ref 0개 */ }
#[test] fn fetch_heads_keeps_other_namespaces() { /* "fork"로 받아도 refs/remotes/origin/* 은 그대로 */ }
#[test] fn fetch_pull_reads_pull_head() { /* 원격에 refs/pull/7/head 를 만들어 두고 → Some(oid), into_ref 가 그 oid */ }
#[test] fn fetch_pull_missing_is_none() {}
#[test] fn ahead_counts_only_new_commits() { /* base 위에 2개 → 2, 같은 커밋 → 0 */ }
#[test] fn only_authored_by_checks_every_new_commit() {
    // 새 커밋 2개가 모두 a@x → true, 하나가 b@x → false, 새 커밋 0개 → false
}
```

- [ ] **Step 2: 실패를 확인한다** — Run: `cargo test -p aa-git fetch_heads` → 컴파일 오류(메서드 없음).
- [ ] **Step 3: 구현한다.** `fetch_heads`는 `probe`로 목록과 기본 브랜치를 얻고, `+refs/heads/*:refs/remotes/<space>/*`로 받은 뒤 `refs_under`로 남은 것을 견줘 지운다. `space`는 `[a-z]+`만 받는다(아니면 `UnsafeRefspec`).
- [ ] **Step 4: 통과를 확인한다** — Run: `cargo test -p aa-git` → 전부 통과. `cargo clippy -p aa-git --all-targets -- -D warnings` → 경고 없음.
- [ ] **Step 5: 커밋** — `feat(git): 원격을 이름공간으로 받고 제안의 내용을 받는다`

---

### Task 2: aa-github — 제안 닫기, 답변, 머리로 찾기

**Files:**
- Modify: `crates/aa-github/src/rest.rs`, `crates/aa-github/src/lib.rs`
- Test: `rest.rs`의 테스트 모듈(지금의 가짜 서버 방식)

**Interfaces:**
- Produces:

```rust
pub struct Pull {
    pub number: u64, pub title: String, pub state: String, pub merged: bool,
    pub head_sha: String, pub head_ref: String, pub base_ref: String, pub html_url: String,
    pub body: String,                 // null이면 ""
    pub author: String,               // user.login
    pub created_at: i64,              // 유닉스 초
    pub head_owner: Option<String>,   // head.repo.owner.login. 사본이 지워졌으면 None
}
pub struct Reply { pub author: String, pub body: String, pub created_at: i64 }
impl Client {
    /// POST /repos/{owner}/{name}/forks, 본문 {"default_branch_only": true}
    pub async fn fork(&self, owner: &str, name: &str) -> Result<Repo, ApiError>;
    /// GET /repos/{owner}/{name}/pulls?head={head_owner}:{branch}&state=all&sort=created&direction=desc&per_page=5
    pub async fn pulls_by_head(&self, owner: &str, name: &str, head_owner: &str, branch: &str) -> Result<Vec<Pull>, ApiError>;
    /// PATCH /repos/{owner}/{name}/pulls/{number} {"state":"closed"}
    pub async fn close_pull(&self, owner: &str, name: &str, number: u64) -> Result<Pull, ApiError>;
    /// POST /repos/{owner}/{name}/issues/{number}/comments {"body": body}
    pub async fn comment(&self, owner: &str, name: &str, number: u64, body: &str) -> Result<(), ApiError>;
    /// GET /repos/{owner}/{name}/issues/{number}/comments?per_page=100 가운데 author가 except가 아닌 마지막 것.
    pub async fn last_reply(&self, owner: &str, name: &str, number: u64, except: &str) -> Result<Option<Reply>, ApiError>;
}
```

- `open_pulls`와 `pull`, `open_pull_by_head`, `create_pull`은 새 `Pull` 필드를 채운다. `delete_proposal_branch`와 그 테스트를 지운다.
- 브랜치 이름은 주소에 넣을 때 `percent_encode`한다. `number`가 0이면 요청을 보내지 않고 `ApiError::Validation`.

- [ ] **Step 1: 실패하는 테스트를 쓴다**

```rust
#[tokio::test] async fn fork_asks_for_default_branch_only() { /* 가짜 서버가 받은 본문 == {"default_branch_only":true} */ }
#[tokio::test] async fn pulls_by_head_encodes_branch_and_reads_fields() {
    // head="me:주제/하나" → 받은 query의 head == "me:%EC%A3%BC%EC%A0%9C%2F%ED%95%98%EB%82%98", state == "all"
    // 응답 1건 → author == "me", created_at == 1765324800, head_owner == Some("me"), body == ""(null)
}
#[tokio::test] async fn close_pull_patches_state_closed() { /* 메서드 PATCH, 본문 {"state":"closed"}, 결과 state == "closed" */ }
#[tokio::test] async fn comment_posts_body() { /* 경로 /repos/o/n/issues/7/comments, 본문 {"body":"고맙습니다"} */ }
#[tokio::test] async fn last_reply_skips_my_own_comments() { /* [me, 주인, me] → Some(주인의 것); [me] → None */ }
#[tokio::test] async fn pull_with_deleted_head_repo_has_no_head_owner() { /* head.repo == null → None */ }
```

- [ ] **Step 2: 실패를 확인한다** — Run: `cargo test -p aa-github` → 컴파일 오류.
- [ ] **Step 3: 구현한다.** `created_at`은 RFC 3339 문자열을 유닉스 초로 바꾼다(의존성을 더하지 않고 `YYYY-MM-DDTHH:MM:SSZ`를 직접 읽는다. 다른 꼴이면 0).
- [ ] **Step 4: 통과를 확인한다** — Run: `cargo test -p aa-github` → 전부 통과. `grep -rn "delete_proposal_branch\|DELETE" crates/aa-github/src` → `Method::DELETE`를 쓰는 곳이 없다.
- [ ] **Step 5: 커밋** — `feat(github): 제안을 닫고 답변을 남기고 머리로 찾는다`

---

### Task 3: aa-app — 종류를 걷어내고 브랜치 ref 위에 다시 세운다

지금 있는 기능을 기본 브랜치 하나에서 그대로 돌게 하는 작업이다. 브랜치를 만들고 바꾸는 것은 작업 4, 사본에 올리는 것은 작업 5다.

**Files:**
- Create: `crates/aa-app/src/refs.rs`, `crates/aa-app/src/sync.rs`, `crates/aa-app/tests/owned.rs`
- Delete: `crates/aa-app/src/proposal.rs`, `crates/aa-app/src/sent.rs`, `crates/aa-app/tests/mine.rs`
- Modify: `crates/aa-app/src/{lib,account,registry,library,local,draft,edit,pending,history,restore,copy,import,export,publish,first_publish,start,view,error}.rs`, `crates/aa-app/tests/*.rs`

**Interfaces:**
- Consumes: 작업 1의 `fetch_heads`, `refs_under`.
- Produces: "정해 둔 구조"의 `refs`, `Me`, `RepoEntry`, `Library::{open, open_with, me, set_me, owned, work, work_of}`, `Work`, `RepoInfo`, 오류. 그리고:

```rust
impl Library {
    /// 주소를 등록한다. 원격을 origin으로 받고 default_branch와 current를 원격의 기본 브랜치로 둔다.
    /// 주인이 나이고 기본 브랜치가 있으면 refs/heads/<기본>을 원격의 끝에 만든다.
    pub fn subscribe(&self, input: &str) -> Result<RepoEntry, AppError>;
    pub fn unsubscribe(&self, key: &str) -> Result<(), AppError>;     // 연동된 저장소만. 브랜치와 초안도 함께 지운다
    pub fn refresh(&self, key: &str) -> Result<RefreshOutcome, AppError>;
    pub fn set_can_push(&self, key: &str, can_push: Option<bool>) -> Result<bool, AppError>;  // 값이 바뀌었으면 true
    pub fn set_fork(&self, key: &str, fork: Option<&RepoAddr>) -> Result<(), AppError>;
}
pub struct RefreshOutcome { pub changed: bool, pub merged_conflicts: usize, pub notes: Vec<RefreshNote> }
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum RefreshNote {                       // 작업 4가 채운다. 이 작업에서는 언제나 빈 목록
    BranchGone { branch: String },           // 보고 있던 남의 브랜치가 지워져 기본 브랜치로 돌아갔다
    BranchReplaced { branch: String },
    Adopted { branch: String },              // 다른 컴퓨터에서 만든 내 브랜치를 알아봤다
}
```

- `crate::sync`의 `Library::refresh`가 하는 일(이 작업의 범위): origin을 `fetch_heads`로 받는다 → `default_branch`를 원격의 것으로 맞춘다(바뀌었고 `current`가 옛 기본이면 `current`도 옮긴다) → 주인이 나이고 `refs/heads/<기본>`이 있으면 지금의 `refresh_mine`과 같이 원격 위로 옮기고 초안을 다시 얹는다(없으면 만든다) → 지금 브랜치의 `Work::tip`으로 색인을 맞춘다.
- `editable_entry`는 `work(...).editable`이 거짓이면 `ReadOnly`를 낸다. 저장 지점(`save_point`)은 연동되지 않은 저장소에서만 된다.
- `publish`와 `publish_preview`는 이 작업에서는 "주인이 나인 저장소의 기본 브랜치"만 받는다(그 밖은 `ReadOnly`). ref 이름만 새것으로 바꾼다.
- `start_empty`와 `subscribe_starting`: 올린 뒤 주인이 나면 `refs/heads/<기본>`을 만들고, 남이면 `refs/remotes/origin/<기본>`만 맞춘다. `set_managed`를 부르던 곳은 없앤다.
- `first_publish`: 연동되지 않은 저장소를 연동된 저장소로 바꾼다(키가 바뀐다). 기본 브랜치만 올린다. 작성자를 고칠 때 `refs/heads/*`의 모든 브랜치를 같은 서명으로 고쳐, 기본 브랜치와 나눠 가진 이력이 그대로 나눠지게 한다.
- `claim_owned`, `release_unowned`, `set_managed`, `start_proposal`, `discard_proposal`, `RepoKind`, `RepoEntry::proposing`, `RepoEntry::drafting`, `MAIN_REF`, `DRAFT_REF`, `head_branch`를 지운다. `lib.rs`의 `pub use`에서 `RepoKind`, `MAIN_REF`, `DRAFT_REF`를 빼고 `Me`, `RefreshNote`, `refs`의 함수와 상수를 더한다.

- [ ] **Step 1: 실패하는 테스트를 쓴다** (`crates/aa-app/tests/owned.rs`. `mine.rs`의 도우미 `snapshot()`, `create_bundle()`을 옮겨 쓴다)

```rust
fn me() -> Option<Me> { Some(Me { login: "tuna".into(), id: 7 }) }

#[test] fn registering_my_repo_makes_default_branch_editable() {
    // 원격 tuna/aa (main에 스냅샷) → open_with(dir, me(), resolver).subscribe("tuna/aa")
    // let r = repo(&lib, "tuna/aa"); assert!(r.linked && r.owned && r.can_push && r.editable);
    // assert_eq!((r.default_branch.as_str(), r.branch.as_str()), ("main", "main"));
    // store.tip("refs/heads/main") == store.tip("refs/remotes/origin/main")
}
#[test] fn registering_someone_elses_repo_is_read_only() {
    // other/aa → !owned, !can_push, !editable; store.tip("refs/heads/main") == None
    // lib.edit("other/aa", create_bundle("x")) == Err(ReadOnly { key })
}
#[test] fn without_login_nothing_is_owned() { /* open_with(dir, None, ..).subscribe("tuna/aa") → !owned, !editable */ }
#[test] fn owner_match_ignores_case() { /* 원격 주소 Tuna/AA, me.login "tuna" → owned */ }
#[test] fn default_branch_other_than_main_is_followed() {
    // 원격의 기본 브랜치가 "trunk" → default_branch == "trunk", branch == "trunk", 목록이 보인다(children이 비지 않다)
}
#[test] fn edits_go_to_the_branch_draft() {
    // 내 저장소에서 edit → store.tip("refs/aalib/draft/main").is_some(), tip("refs/aalib/draft") == None, r.dirty
}
#[test] fn refresh_moves_my_default_branch_and_keeps_changes() {
    // 원격 main에 다른 묶음을 더하고, 이쪽은 초안에 묶음을 더한 뒤 refresh
    // → changed, heads/main == 원격의 끝, 두 묶음이 모두 보인다, dirty
}
#[test] fn refresh_follows_someone_elses_default_branch() { /* 원격에 묶음을 더하고 refresh → children에 보인다 */ }
#[test] fn local_repo_uses_main_and_save_points() {
    // create_local → !linked, editable, branch == "main"; edit 뒤 save_point → heads/main이 옮겨지고 draft/main이 없다
}
#[test] fn save_point_is_refused_on_linked_repo() { /* 내 저장소 → Err(ReadOnly) */ }
#[test] fn can_push_is_remembered_and_reported() {
    // other/aa: set_can_push(key, Some(true)) == Ok(true) → repo.can_push, 그래도 !editable
    // 다시 Some(true) → Ok(false)
}
#[test] fn first_publish_keeps_every_branch_related_to_main() {
    // 로컬 저장소: 저장 지점 1개 → refs/heads/둘째 를 main의 끝에 직접 만들고(force_ref) → first_publish
    // → merge_base(heads/main, heads/둘째) == Some(heads/main의 끝), 두 끝의 작성자 메일이 noreply
}
#[test] fn registry_file_is_version_2_and_has_no_kind() { /* library.json을 읽어 "version": 2, "kind" 키 없음 */ }
```

- [ ] **Step 2: 실패를 확인한다** — Run: `cargo test -p aa-app --test owned` → 컴파일 오류.
- [ ] **Step 3: `refs.rs`와 registry, `Library::open*`, `work_of`를 만든다.** `clean_branch_name`: `trim` → NFC(`unicode-normalization` 크레이트를 `aa-app`에 더한다) → 빈 이름, 100자 초과, `-`로 시작, `git2::Reference::is_valid_name(&head_ref(name))`이 거짓이면 `InvalidBranchName`.
- [ ] **Step 4: 나머지 모듈을 `Work` 위로 옮긴다.** `DRAFT_REF`는 `work.draft_ref`, `MAIN_REF`와 `"HEAD"`와 `base_tip`은 `work.base`, `working_commit`은 `work.tip`. 실행 취소 목록(`history`)의 키는 `"<저장소 키>\n<브랜치>"`로 한다.
- [ ] **Step 5: 지금 있는 통합 테스트를 고친다.** `RepoKind::Mine`을 기대하던 테스트는 `open_with(.., me(), ..)`로 열고 `owned`를 본다. 제안(`proposal`, `sent`)의 테스트는 파일과 함께 지운다. `tests/scale.rs`의 제안 측정(`prepare`)은 지운다.
- [ ] **Step 6: 통과를 확인한다** — Run: `cargo test -p aa-app` → 전부 통과. `cargo clippy -p aa-app --all-targets -- -D warnings` → 경고 없음. `grep -rn "RepoKind\|proposing\|MAIN_REF\|DRAFT_REF\|\"HEAD\"" crates/aa-app/src` → 결과 없음.
- [ ] **Step 7: 커밋** — `refactor(app): 저장소의 종류를 걷어내고 브랜치 ref 위에 다시 세운다`

---

### Task 4: aa-app — 브랜치 목록, 만들기, 바꾸기, 지우기, 옮기기

**Files:**
- Create: `crates/aa-app/src/branch.rs`, `crates/aa-app/tests/branch.rs`
- Modify: `crates/aa-app/src/{lib,sync,library,view}.rs`

**Interfaces:**
- Consumes: 작업 3의 `Work`, `refs`, `sync`; 작업 1의 `only_authored_by`, `ahead`.
- Produces:

```rust
impl Library {
    /// 기본 브랜치가 맨 앞, 그 뒤로 고칠 수 있는 것, 읽기만 되는 것 순. 각각 이름순.
    pub fn branches(&self, key: &str) -> Result<Vec<BranchInfo>, AppError>;
    /// 지금 브랜치의 지금 모습에서 갈라진 브랜치를 만들고 그 브랜치로 바꾼다.
    /// move_changes면 지금 브랜치의 게시하지 않은 변경을 가져가고 원래 쪽을 비운다. 아니면 양쪽에 같은 변경이 남는다.
    pub fn create_branch(&self, key: &str, name: &str, move_changes: bool) -> Result<RepoInfo, AppError>;
    pub fn switch_branch(&self, key: &str, name: &str) -> Result<RepoInfo, AppError>;
    /// 이 컴퓨터에만 있는 브랜치만. 기본 브랜치와 지금 보는 브랜치는 `BranchInUse`, 원격에 있으면 `BranchPublished`.
    pub fn delete_branch(&self, key: &str, name: &str) -> Result<(), AppError>;
}
```

- `BranchInfo`를 채우는 규칙:
  - 목록 = `refs/heads/*` ∪ `refs/remotes/origin/*` ∪ (`refs/remotes/fork/*` 가운데 `refs/heads/`에 같은 이름이 있는 것). 끝 커밋에 매니페스트가 없는 브랜치는 뺀다(기본 브랜치는 빼지 않는다).
  - `mine` = 기본 브랜치가 아니고 `refs/heads/<b>`가 있다. `place` = 연동되지 않았으면 `Local`, 주인이 나면 `Origin`, 아니면 `Fork`.
  - `published` = `place`의 원격 ref가 있다. `gone` = `refs/aalib/pushed/<b>`가 있는데 원격 ref가 없다. `replaced` = 원격 ref와 `refs/heads/<b>`의 공통 조상이 없다.
  - `pending` = `pending_view`의 변경 건수(초안이 없으면 0). `behind` = `ahead(기본 브랜치의 끝, refs/aalib/brought/<b>가 있으면 그것, 없으면 refs/heads/<b>)`. 기본 브랜치의 끝은 주인이 나면 `refs/heads/<기본>`, 아니면 `refs/remotes/origin/<기본>`.
  - `proposal`은 이 작업에서는 `None`(작업 7이 채운다).
- 이름 검사(`create_branch`): `clean_branch_name` → 목록의 어느 이름과도 대소문자를 무시하고 같지 않아야 하고, 어느 이름의 `/` 앞머리이거나 어느 이름이 이 이름의 `/` 앞머리이면 안 된다(`BranchExists`). `refs/remotes/fork/*`의 이름도 견준다.
- `create_branch`: `refs/heads/<새>` = 지금 브랜치의 바탕, 초안이 있으면 `refs/aalib/draft/<새>` = 그 초안. `move_changes`면 원래 초안을 지운다. `refs/aalib/brought/<지금>`이 있으면 새 브랜치에도 같은 값으로 둔다. 빈 저장소(`base == None`)에서는 `ReadOnly`.
- 읽기만 되게 바뀐 브랜치(`replaced`, 주인이 아니게 된 기본 브랜치)에서도 `create_branch`(옮기기 포함)와 `restore(RestoreOp::Saved { target: SavedTarget::Repo })`(게시된 모습으로 되돌리기)는 된다. 그 밖의 편집은 `ReadOnly`다.
- `switch_branch`: `current`를 바꾸고 색인을 그 브랜치의 `Work::tip`에 맞춘다. 색인이 실패하면 `current`를 되돌린다.
- `sync`(새로고침)에 더한다:
  1. `entry.fork`가 있고 주인이 남이면 사본을 `FORK`로 `fetch_heads`한다.
  2. 내 브랜치 알아보기(`refs/heads/<b>`가 아직 없는 것만): 주인이 남 → `refs/remotes/fork/<b>`가 있고 `refs/remotes/origin/<b>`가 없고 `<b>`가 사본의 기본 브랜치가 아니다. 주인이 나 → `<b>`가 기본 브랜치가 아니고 `only_authored_by(origin/<b>, origin/<기본>, noreply_signature(me.login, me.id).email, 200)`. 알아본 브랜치는 `refs/heads/<b>`와 `refs/aalib/pushed/<b>`를 원격의 끝에 만들고 `RefreshNote::Adopted`를 낸다.
  3. 내 브랜치마다 원격의 끝이 `refs/heads/<b>`와 다르면: 공통 조상이 있으면 지금의 `refresh_mine`과 같이 원격 위로 옮기고 초안을 다시 얹는다(`pushed`도 옮긴다). 없으면 그대로 두고 `BranchReplaced`.
  4. `current`가 더는 없는 브랜치면(`work_of`가 `UnknownBranch`) 기본 브랜치로 바꾸고 `BranchGone`.
  5. 원격에서 지워진 내 브랜치는 `refs/heads/<b>`와 초안을 그대로 둔다(`gone`으로 보인다).

- [ ] **Step 1: 실패하는 테스트를 쓴다** (`crates/aa-app/tests/branch.rs`)

```rust
#[test] fn new_branch_starts_from_current_look_and_switches() {
    // 내 저장소 main에서 묶음 "가"를 더해 두고(초안) create_branch(key, "주제", false)
    // → r.branch == "주제", r.editable, r.dirty; 묶음 "가"가 보인다
    // switch_branch(key, "main") → 묶음 "가"가 여전히 보인다(양쪽에 남는다)
}
#[test] fn moving_changes_empties_the_source() {
    // create_branch(key, "주제", true) → switch main: !dirty, "가"가 없다; switch 주제: dirty, "가"가 있다
}
#[test] fn changes_stay_on_their_own_branch() {
    // "주제"에서 묶음 "나"를 더하고 main으로 바꾸면 "나"가 없다. 다시 "주제"로 가면 있다
    // main에서 undo() → changed == false ("주제"의 편집이 되돌려지지 않는다)
}
#[test] fn branch_from_read_only_branch_is_editable_and_local() {
    // other/aa에서 create_branch(key, "고침", false) → editable, branches()에서 place == Fork, !published, mine
}
#[test] fn branch_names_are_checked() {
    for bad in ["", "  ", "-x", "a..b", "a b", "x.lock", "a~b"] { assert_eq!(create(bad), Err(InvalidBranchName)); }
    // "주제/하나" 는 된다. 그 뒤 "주제" → BranchExists, "주제/하나/둘" → BranchExists
    // "Main" → BranchExists (main과 대소문자만 다르다)
    // 조합형 "주제"(NFD)로 만든 뒤 완성형 "주제"(NFC) → BranchExists
    // 원격에만 있는 브랜치 "v2"와 같은 이름 → BranchExists
}
#[test] fn listing_orders_and_flags_branches() {
    // other/aa: 원격에 main, v2 / 이쪽에서 "고침" 생성
    // names == ["main", "고침", "v2"]; main: is_default, !editable; v2: !mine, !editable, place Fork; 고침: mine, editable
}
#[test] fn branch_without_manifest_is_hidden() { /* 원격에 README만 있는 브랜치 gh-pages → 목록에 없다 */ }
#[test] fn stale_copies_in_my_fork_are_not_mine() {
    // 사본에 main(사본의 기본), v2(원본에도 있다), 내것(사본에만 있다) → set_fork 뒤 refresh
    // → notes == [Adopted { branch: "내것" }]; 목록에 main, v2가 한 번씩만 나오고 v2는 !mine
}
#[test] fn my_branch_in_my_repo_is_recognized_by_author() {
    // tuna/aa 원격: 주제A(새 커밋의 작성자 7+tuna@users.noreply.github.com), 주제B(작성자 9+other@...), 주제C(main과 같은 커밋)
    // refresh → 주제A만 mine
}
#[test] fn refresh_advances_my_branch_and_keeps_changes() { /* 사본의 "고침"에 다른 컴퓨터의 게시가 생김 + 이쪽 초안 → 둘 다 보인다 */ }
#[test] fn deleted_remote_branch_of_mine_stays_local() { /* 사본에서 "고침"을 지우고 refresh → 목록에 있고 gone, !published */ }
#[test] fn viewed_foreign_branch_that_disappears_falls_back_to_default() {
    // v2를 보다가 원격에서 v2가 지워짐 → refresh: branch == "main", notes == [BranchGone { branch: "v2" }]
}
#[test] fn rewritten_remote_branch_is_marked_replaced_and_read_only() {
    // 사본의 "고침"을 공통 조상 없는 커밋으로 바꿈 → replaced, !editable, 초안은 그대로(pending > 0), notes에 BranchReplaced
}
#[test] fn replaced_branch_can_still_move_or_drop_its_changes() {
    // replaced인 "고침": create_branch(key, "고침2", true) → "고침2"가 editable이고 변경이 있다, "고침"의 pending == 0
    // 다른 replaced 브랜치에서 restore(Saved Repo) → Ok, pending == 0; edit(..) → Err(ReadOnly)
}
#[test] fn delete_branch_rules() {
    // 지금 보는 브랜치 → BranchInUse; 기본 브랜치 → BranchInUse; 원격에 있는 내 브랜치 → BranchPublished
    // 이 컴퓨터에만 있는 브랜치 → Ok, heads/draft/brought/pushed ref가 모두 없다
}
#[test] fn behind_counts_default_branch_commits() { /* 브랜치를 만든 뒤 기본 브랜치가 2번 앞서 감 → behind == 2 */ }
```

- [ ] **Step 2: 실패를 확인한다** — Run: `cargo test -p aa-app --test branch` → 컴파일 오류.
- [ ] **Step 3: `branch.rs`를 구현하고 `sync.rs`에 위 다섯 단계를 더한다.** 모든 것은 그 저장소의 편집 잠금 아래에서 한다.
- [ ] **Step 4: 통과를 확인한다** — Run: `cargo test -p aa-app` → 전부 통과. clippy 경고 없음.
- [ ] **Step 5: 커밋** — `feat(app): 브랜치를 만들고 바꾸고, 새로고침이 내 브랜치를 알아본다`

---

### Task 5: aa-app — 브랜치 게시

**Files:**
- Modify: `crates/aa-app/src/publish.rs`, `crates/aa-app/src/draft.rs`, `crates/aa-app/src/view.rs`, `crates/aa-app/tests/publish.rs`

**Interfaces:**
- Consumes: 작업 4.
- Produces:

```rust
impl Library {
    /// 지금 브랜치가 올라갈 곳. 연동되지 않았으면 Local. 사본이 필요하면 entry.fork가 있어야 한다.
    pub fn publish_place(&self, key: &str) -> Result<Place, AppError>;
    pub fn publish_preview(&self, key: &str) -> Result<PublishPreview, AppError>;
    /// 지금 브랜치를 올린다. Place가 Fork인데 entry.fork가 없으면 `CopyNeeded`.
    pub fn publish(&self, key: &str, creds: &Credentials, message: &str) -> Result<PublishOutcome, AppError>;
}
pub struct PublishOutcome { pub published: bool, pub merged: bool, pub conflicts: usize, pub branch: String, pub place: Place }
```

- 받을 수 있는 브랜치: 주인이 나인 저장소의 기본 브랜치, 내 브랜치. 그 밖은 `ReadOnly`. `replaced`인 브랜치는 `RemoteReplaced`.
- 주인이 나인 저장소인데 `creds.login`이 주인이 아니면 `WrongAccount`. 사본에 올릴 때 `entry.fork`의 주인이 `creds.login`이 아니면 `WrongAccount`.
- 원격에 그 브랜치가 있으면 지금의 게시와 같다(받아서 견주고, 앞서 있으면 합쳐 올린다. `NotFastForward`면 한 번 더).
- 원격에 그 브랜치가 없으면(처음 게시이거나 `gone`): 초안이 있으면 `commit_changes(초안, &[바탕], &[], 서명, message)`를, 없으면 바탕 커밋 그대로를 올린다.
- `refs/aalib/brought/<b>`가 있으면 올리는 커밋의 부모를 `[바탕, brought]`로 한다(초안이 없어도 그 두 부모의 커밋을 새로 만든다). 올린 뒤 `brought`를 지운다.
- 올린 뒤: 실행 취소 목록을 비우고, `refs/heads/<b>`, `refs/remotes/<space>/<b>`, `refs/aalib/pushed/<b>`를 올린 커밋으로 옮기고, 초안을 지우고, 지금 보는 브랜치면 색인을 맞춘다.
- 연동되지 않은 저장소의 `save_point`도 `brought`가 있으면 두 부모로 만들고 지운다.

- [ ] **Step 1: 실패하는 테스트를 쓴다** (`tests/publish.rs`에 더한다)

```rust
#[test] fn my_branch_in_someone_elses_repo_goes_to_my_copy() {
    // other/aa + 사본 tuna/aa(set_fork) → create_branch "고침", 묶음 추가, publish
    // → outcome.place == Fork, published; 사본 원격의 refs/heads/고침 이 있고 원본 원격에는 없다
    // → 원본 원격의 main은 그대로다
    // → 올린 커밋의 작성자 메일 == "7+tuna@users.noreply.github.com"
}
#[test] fn publishing_to_copy_without_a_copy_asks_for_one() { /* set_fork 없이 publish → Err(CopyNeeded), 원격에 아무것도 없다 */ }
#[test] fn my_branch_in_my_repo_goes_to_the_repo() { /* tuna/aa "주제" → place == Origin, 원격에 refs/heads/주제 */ }
#[test] fn first_publish_of_clean_branch_pushes_its_base() { /* 변경 없이 publish → published, 원격의 끝 == heads/main의 끝 */ }
#[test] fn foreign_branch_and_foreign_default_cannot_be_published() {
    // other/aa의 main, v2 → Err(ReadOnly). set_can_push(Some(true))여도 같다
}
#[test] fn republish_merges_with_other_computer() { /* 사본의 "고침"이 앞서 있음 → merged, 두 변경이 모두 원격에 있다 */ }
#[test] fn gone_branch_is_published_again() { /* 사본에서 지워진 뒤 고쳐서 publish → 원격에 다시 있다, gone == false */ }
#[test] fn wrong_account_is_refused() { /* creds.login "other"로 tuna/aa 게시 → WrongAccount { owner: "tuna" } */ }
#[test] fn branch_with_korean_and_slash_publishes() { /* "주제/하나" → 원격에 refs/heads/주제/하나 */ }
#[test] fn failed_push_changes_nothing_locally() { /* 원격 경로를 없앤 뒤 publish → Err, heads/draft ref가 그대로 */ }
```

- [ ] **Step 2: 실패를 확인한다** — Run: `cargo test -p aa-app --test publish`.
- [ ] **Step 3: 구현한다.** `fetch_and_plan`이 초안 ref와 받을 브랜치 이름을 인자로 받게 하고, `adopt_pushed`와 `settle`이 `Work`를 받게 한다.
- [ ] **Step 4: 통과를 확인한다** — Run: `cargo test -p aa-app` → 전부 통과. clippy 경고 없음.
- [ ] **Step 5: 커밋** — `feat(app): 브랜치를 그 저장소나 내 사본에 게시한다`

---

### Task 6: aa-app — 기본 브랜치의 변경 가져오기

**Files:**
- Create: `crates/aa-app/src/bring.rs`, `crates/aa-app/tests/bring.rs`
- Modify: `crates/aa-app/src/{lib,publish,view}.rs`

**Interfaces:**
- Consumes: 작업 5의 `brought` 처리, `publish.rs`의 `merge_onto`.
- Produces:

```rust
pub struct BringOutcome { pub changed: bool, pub conflicts: Vec<ConflictView> }
impl Library {
    /// 기본 브랜치의 지금 모습을 지금 브랜치에 합쳐 게시하지 않은 변경으로 남긴다. 네트워크를 쓰지 않는다.
    pub fn bring_default(&self, key: &str) -> Result<BringOutcome, AppError>;
}
```

- `merge_onto`에 `choices: &Choices` 인자를 더한다(지금 부르는 곳은 빈 값을 넘긴다. 작업 8이 쓴다).
- 지금 브랜치가 기본 브랜치거나 고칠 수 없으면 `ReadOnly`. 기본 브랜치의 끝 `D`는 작업 4의 `behind`와 같은 규칙이다.
- 공통 조상 = `merge_base(brought가 있으면 그것, 없으면 refs/heads/<b>, D)`. 없으면 `RemoteReplaced`. `D`가 이미 조상이면 `changed: false`.
- 합치기는 `merge_onto(조상, published = D, other = 지금 브랜치의 Work::tip)`. 결과 트리를 초안으로 쓰고(`commit_changes(D, &[refs/heads/<b>], 변경, local_signature(), "draft")`), `refs/aalib/brought/<b>` = `D`. 실행 취소 목록에 한 단계로 넣는다(되돌리면 `brought`도 앞의 값으로 돌아간다).

- [ ] **Step 1: 실패하는 테스트를 쓴다**

```rust
#[test] fn brings_default_branch_changes_into_my_branch() {
    // other/aa: "고침"을 만들고 묶음 "나"를 더함 → 원격 main에 묶음 "다"가 생김 → refresh → bring_default
    // → changed, 묶음 "나"와 "다"가 모두 보인다, dirty, behind == 0
}
#[test] fn overlapping_edits_use_defaults_and_are_reported() {
    // 같은 AA의 본문을 양쪽에서 고침 → conflicts.len() == 1, conflicts[0].resolution == "keep_both"
}
#[test] fn nothing_to_bring_is_not_a_change() { /* 기본 브랜치가 그대로 → changed == false, !dirty */ }
#[test] fn published_branch_after_bring_is_not_behind() {
    // bring → publish → 올린 커밋의 부모가 2개이고 둘째가 D, refs/aalib/brought/고침 이 없다, behind == 0
}
#[test] fn bring_can_be_undone() { /* bring 뒤 undo → 묶음 "다"가 없다, behind == 1 */ }
#[test] fn default_branch_cannot_bring() { /* 지금 브랜치가 main → Err(ReadOnly) */ }
```

- [ ] **Step 2: 실패를 확인한다** — Run: `cargo test -p aa-app --test bring`.
- [ ] **Step 3: 구현한다.**
- [ ] **Step 4: 통과를 확인한다** — Run: `cargo test -p aa-app` → 전부 통과. clippy 경고 없음.
- [ ] **Step 5: 커밋** — `feat(app): 기본 브랜치의 변경을 브랜치로 가져온다`

---

### Task 7: aa-app — 보낸 제안의 기록

REST는 셸이 부른다(작업 12). 이 작업은 보내기 전의 확인, 기록, 상태, 겹침 계산이다.

**Files:**
- Create: `crates/aa-app/src/outbox.rs`, `crates/aa-app/tests/outbox.rs`
- Modify: `crates/aa-app/src/{lib,library,branch,view}.rs`

**Interfaces:**
- Produces:

```rust
pub struct SentProposal {                 // proposals.json(버전 2)의 항목. (key, branch)마다 가장 최근 것 하나
    pub key: String, pub branch: String, pub number: u64, pub title: String, pub sent_at: i64,
    pub target_owner: String, pub target_name: String,
    pub state: SentState, pub url: String, pub reply: Option<String>,
}
pub struct ProposalPreview {
    pub place: Place,
    pub publish: Option<PublishPreview>,  // 먼저 올라갈 변경. 올릴 것이 없으면 None
    pub diff: SummaryView,                // 기본 브랜치와의 차이(지금 브랜치의 지금 모습 기준)
    pub behind: usize,
    pub open: Option<BranchProposal>,
}
pub struct ProposalHead {                 // 셸이 제안을 열 때 쓰는 값
    pub branch: String, pub base: String, // base = 기본 브랜치
    pub head_owner: String,               // 주인이 나면 저장소의 주인, 아니면 사본의 주인
    pub title: String, pub body: String,
}
impl Library {
    pub fn proposal_preview(&self, key: &str) -> Result<ProposalPreview, AppError>;
    /// 게시를 마친 뒤 부른다. 내 브랜치이고, 원격에 있고, 게시하지 않은 변경이 없고, 기본 브랜치와 트리가 달라야 한다.
    pub fn proposal_head(&self, key: &str, message: &str) -> Result<ProposalHead, AppError>;
    pub fn record_sent(&self, p: SentProposal) -> Result<(), AppError>;
    pub fn sent(&self) -> Vec<SentProposal>;                       // 보낸 때의 역순
    /// 상태나 답변이 바뀌었으면 true.
    pub fn settle_sent(&self, key: &str, branch: &str, state: SentState, reply: Option<String>) -> Result<bool, AppError>;
    /// 기다리는 제안이 기본 브랜치의 지금 모습과 겹치는 항목.
    pub fn sent_overlap(&self, key: &str, branch: &str) -> Result<Vec<ConflictView>, AppError>;
}
```

- `proposal_head`의 오류: 기본 브랜치나 남의 브랜치 → `ReadOnly`, 기본 브랜치와 트리가 같다 → `NothingToSend`, 원격에 없거나 게시하지 않은 변경이 남았다 → `internal`.
- 제목과 본문: `sent.rs`에 있던 `title_and_body`를 그대로 옮긴다(첫 줄 72자까지가 제목, 비면 `"AA 서고에서 보낸 제안"`).
- `branches()`의 `proposal`을 이 기록으로 채운다. `unsubscribe`와 `first_publish`(키가 바뀐다)는 그 저장소의 기록을 지운다. `delete_branch`는 그 브랜치의 기록을 지운다.

- [ ] **Step 1: 실패하는 테스트를 쓴다**

```rust
#[test] fn head_names_my_copy_for_someone_elses_repo() {
    // other/aa, 사본 tuna/aa, "고침"을 고쳐 게시 → proposal_head(key, "오타 고침\n\n자세한 설명")
    // == ProposalHead { branch: "고침", base: "main", head_owner: "tuna", title: "오타 고침", body: "오타 고침\n\n자세한 설명" }
}
#[test] fn head_names_the_repo_for_my_own_repo() { /* tuna/aa "주제" → head_owner == "tuna" */ }
#[test] fn branch_equal_to_default_has_nothing_to_send() { /* 변경 없이 게시한 브랜치 → Err(NothingToSend) */ }
#[test] fn default_and_foreign_branches_cannot_be_proposed() { /* main, v2 → Err(ReadOnly) */ }
#[test] fn empty_message_gets_the_default_title() { /* title == "AA 서고에서 보낸 제안" */ }
#[test] fn record_replaces_the_branch_latest_and_shows_on_branch() {
    // record_sent(#3 Declined) 뒤 record_sent(#5 Open) → sent().len() == 1, branches()의 고침.proposal.number == 5
}
#[test] fn settle_reports_change_once() {
    // settle_sent(k, "고침", Accepted, Some("고맙습니다")) == Ok(true); 같은 값으로 다시 → Ok(false)
}
#[test] fn preview_shows_diff_against_default_including_unpublished() {
    // "고침"에 게시한 묶음 1개 + 게시하지 않은 AA 1개 → diff.bundles_added == 1, diff.aa_added >= 1, publish.is_some()
}
#[test] fn overlap_lists_items_changed_on_both_sides() { /* 원격 main과 같은 AA 본문을 고침 → 1건 */ }
#[test] fn records_survive_reopen_and_die_with_the_repo() { /* 다시 열어도 sent() 그대로; unsubscribe 뒤 비어 있다 */ }
```

- [ ] **Step 2: 실패를 확인한다** — Run: `cargo test -p aa-app --test outbox`.
- [ ] **Step 3: 구현한다.** 파일 쓰기는 `registry.rs`와 같은 방식(임시 파일에 쓰고 이름 바꾸기)이다.
- [ ] **Step 4: 통과를 확인한다** — Run: `cargo test -p aa-app` → 전부 통과. clippy 경고 없음.
- [ ] **Step 5: 커밋** — `feat(app): 브랜치마다 보낸 제안을 기록한다`

---

### Task 8: aa-app — 받은 제안: 목록, 검토, 수락

**Files:**
- Create: `crates/aa-app/src/inbox.rs`, `crates/aa-app/tests/inbox.rs`
- Modify: `crates/aa-app/src/{lib,library,publish,pending,view}.rs`

**Interfaces:**
- Consumes: 작업 1의 `fetch_pull`, 작업 6의 `merge_onto(.., choices)`, `pending.rs`의 `describe`.
- Produces:

```rust
pub struct Incoming {                       // inbox.json의 항목
    pub number: u64, pub title: String, pub author: String, pub created_at: i64, pub body: String,
    pub head_sha: String, pub url: String,
    pub mine: bool,                         // 내가 보낸 제안
    pub unreadable: bool,                   // 앱에서 검토할 수 없다(내용을 받아 본 뒤에 안다)
}
pub struct ChoiceKey { pub target: String, pub id: Option<String>, pub field: String, pub extra: Option<String> }
pub struct Choice { #[serde(flatten)] pub key: ChoiceKey, pub resolution: String }
pub struct ReviewConflict { #[serde(flatten)] pub key: ChoiceKey, pub label: Option<String>, pub resolution: String, pub options: Vec<String> }
pub struct ReviewGroup { pub id: String, pub title: String, pub path: Vec<String>, pub count: usize } // id: 묶음 ID. 저장소와 폴더의 변경은 ""
pub struct ReviewView {
    pub number: u64, pub head: String, pub base: String,   // 검토한 제안의 끝과 기본 브랜치의 끝(oid 문자열)
    pub summary: SummaryView, pub total: usize,
    pub groups: Vec<ReviewGroup>, pub conflicts: Vec<ReviewConflict>,
}
pub struct AcceptOutcome { pub commit: String, pub conflicts: usize }
impl Library {
    pub fn set_inbox(&self, key: &str, items: Vec<Incoming>) -> Result<(), AppError>;
    pub fn inbox(&self, key: &str) -> Vec<Incoming>;
    /// 제안의 내용과 기본 브랜치의 지금 끝을 받는다. 받은 끝이 expect_head가 아니면 `ProposalChanged`.
    pub fn fetch_incoming(&self, key: &str, number: u64, expect_head: &str, token: Option<&str>) -> Result<(), AppError>;
    pub fn review(&self, key: &str, number: u64, choices: &[Choice]) -> Result<ReviewView, AppError>;
    pub fn review_changes(&self, key: &str, number: u64, choices: &[Choice], group: &str) -> Result<Vec<ChangeView>, AppError>;
    pub fn review_item(&self, key: &str, number: u64, choices: &[Choice], bundle: &str, id: &str) -> Result<ItemAt, AppError>;
    pub fn accept(&self, key: &str, number: u64, expect_head: &str, seen: &[ChoiceKey], choices: &[Choice],
                  creds: &Credentials, title: &str) -> Result<AcceptOutcome, AppError>;
    pub fn drop_incoming(&self, key: &str, number: u64) -> Result<(), AppError>;   // 목록에서 빼고 refs/aalib/pull/<n>을 지운다
    pub fn mark_unreadable(&self, key: &str, number: u64) -> Result<(), AppError>;
}
```

- 볼 수 있는 저장소: 주인이 나이거나 `can_push == Some(true)`. 아니면 `NoPermission`.
- "전" = `refs/remotes/origin/<기본>`(`fetch_incoming`이 받은 끝). "후" = `merge_onto(merge_base(전, 제안의 끝), published = 전, other = 제안의 끝, choices)`의 결과. 공통 조상이 없으면 `RemoteReplaced`. 내 게시하지 않은 변경은 어느 쪽에도 넣지 않는다.
- `ChoiceKey` ↔ `aa_merge::ConflictKey`: `target`은 `"manifest" | "folder" | "bundle" | "item"`, `field`는 `ConflictView.field`와 같은 문자열, `Field::Extra(name)`은 `field: "extra", extra: Some(name)`. `resolution`과 `options`는 `"published" | "other" | "keep_both" | "delete" | "keep"`. `options`는 `Field::allowed()`의 순서(첫째가 기본값). 알 수 없는 문자열이나 그 필드에 허용되지 않는 해결은 `internal`.
- `review`는 바뀐 묶음만 읽는다(`merge_onto`가 이미 그렇게 한다). `groups`는 폴더 경로순, 그 안에서 묶음 제목순이고 `count`는 그 묶음의 변경 건수다. `review_changes`는 한 무리의 변경만 돌려준다(수천 건짜리 제안을 한 번에 그리지 않게).
- 제안의 끝에 매니페스트가 없으면 `NotAaRepo`, 형식이 새것이면 `NeedsAppUpdate`.
- `accept`:
  1. 원격의 기본 브랜치를 `creds.token()`으로 `refs/aalib/incoming`에 받는다 → `D`. `refs/aalib/pull/<n>`의 끝 `H`가 `expect_head`가 아니면 `ProposalChanged`.
  2. 합친다. 겹친 것 가운데 `seen`에 없는 키가 있으면 `ReviewChanged`(아무것도 올리지 않는다).
  3. `commit_changes(D, &[D, H], 변경, creds.signature(), "제안 #<n> 수락: <title>")`. 변경이 없어도 두 부모의 커밋을 만든다(GitHub가 합쳐진 것으로 표시하게).
  4. `push_commit(원본 주소, 커밋, 기본 브랜치, 토큰)`. `NotFastForward`면 1번부터 한 번 더 하고, 또 그러면 `BusyRemote`. 서버가 거절하면 `PushDeclined { reason }`.
  5. 성공하면: `refs/remotes/origin/<기본>` = 커밋. 주인이 나면 `refs/heads/<기본>`을 커밋으로 옮기고 초안을 그 위에 다시 얹는다(새로고침과 같은 방식). 지금 보는 브랜치가 기본 브랜치면 색인을 맞춘다. `drop_incoming`.
  실패하면 `refs/aalib/incoming` 말고는 ref를 바꾸지 않는다.

- [ ] **Step 1: 실패하는 테스트를 쓴다** (원본 원격에 `refs/pull/<n>/head`를 직접 만들어 제안을 흉내 낸다)

```rust
#[test] fn inbox_is_kept_and_counted() { /* set_inbox(2건) → repo.inbox == 2, 다시 열어도 inbox(key).len() == 2 */ }
#[test] fn inbox_needs_push_permission() { /* other/aa, can_push None → review → Err(NoPermission) */ }
#[test] fn review_shows_before_and_after() {
    // 제안: 묶음 "가"의 AA 본문을 고치고 묶음 "새것"을 더함
    // review → total == 2, groups에 "가"(count 1)와 "새것"(count 1), conflicts.is_empty()
    // review_item(.., "가", aa) → before.entry의 본문 == 옛것, after.entry의 본문 == 새것
}
#[test] fn review_ignores_my_unpublished_changes() { /* tuna/aa main에 초안이 있어도 review의 total이 같다 */ }
#[test] fn conflicts_come_with_options_and_choices_change_the_result() {
    // 제안과 main이 같은 AA 본문을 다르게 고침 → conflicts[0].options == ["keep_both","published","other"], resolution == "keep_both"
    // review(.., &[Choice{.., resolution: "other"}]) → review_item의 after 본문 == 제안의 것, conflicts[0].resolution == "other"
}
#[test] fn bad_choice_is_rejected() { /* resolution "delete"를 body에 → Err(Internal) */ }
#[test] fn accept_pushes_a_two_parent_commit_and_updates_views() {
    // accept → 원격 main의 끝 == outcome.commit, 그 부모 == [옛 main, 제안의 끝], 작성자 메일이 noreply
    // repo.inbox가 1 줄고 refs/aalib/pull/7 이 없다, 목록에 묶음 "새것"이 보인다
}
#[test] fn accept_keeps_my_unpublished_changes_private() {
    // tuna/aa main에 초안(묶음 "비밀") → accept → 원격 main에 "비밀"이 없다, 이쪽에는 "비밀"과 "새것"이 모두 보이고 dirty
}
#[test] fn accept_stops_when_proposal_changed() {
    // fetch_incoming 뒤 원격의 refs/pull/7/head를 다른 커밋으로 바꾸고, 그 sha를 expect_head로 넘기지 않음
    // → fetch_incoming(key, 7, 옛 sha) == Err(ProposalChanged); accept(.., 새 sha, ..) == Err(ProposalChanged) (받아 둔 것이 옛것)
    // 원격 main은 그대로다
}
#[test] fn accept_stops_on_new_overlap() {
    // 검토한 뒤 원격 main이 같은 AA를 고쳐 앞서 감 → accept(seen = []) == Err(ReviewChanged), 원격 main은 그 앞선 끝 그대로
}
#[test] fn accept_merges_over_unrelated_new_commits() { /* 원격 main이 다른 묶음을 더해 앞서 감 → 성공, 부모[0] == 앞선 끝 */ }
#[test] fn declined_push_reports_reason_and_changes_nothing() {
    // 원격에 pre-receive 훅을 두어 main을 거절 → Err(PushDeclined { .. }), origin/main ref와 inbox가 그대로
}
#[test] fn already_included_proposal_still_makes_merge_commit() { /* 제안의 변경이 main에 이미 있음 → 부모 2개, 트리는 D와 같다 */ }
#[test] fn unreadable_proposal_is_reported() { /* 제안의 끝에 aalib.json이 없음 → review == Err(NotAaRepo) */ }
#[test] fn large_proposal_is_summarized() {
    // 묶음 300개에 AA를 하나씩 더한 제안 → review.groups.len() == 300, total == 300; review_changes(한 묶음) == 1건
}
```

- [ ] **Step 2: 실패를 확인한다** — Run: `cargo test -p aa-app --test inbox`.
- [ ] **Step 3: 구현한다.**
- [ ] **Step 4: 통과를 확인한다** — Run: `cargo test -p aa-app` → 전부 통과. clippy 경고 없음.
- [ ] **Step 5: 커밋** — `feat(app): 받은 제안을 검토하고 수락한다`

---

### Task 9: aa-app — 서랍: 요약, 옮기기, 지우기

**Files:**
- Create: `crates/aa-app/src/profile.rs`, `crates/aa-app/tests/profile.rs`
- Modify: `crates/aa-app/src/{lib,library,settings}.rs`

**Interfaces:**
- Produces:

```rust
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ProfileId { Anon, User(u64) }
impl ProfileId { pub fn dir_name(&self) -> String; /* "anon" | "u<id>" */ pub fn parse(s: &str) -> Option<ProfileId>; }
pub fn profile_dir(data_dir: &Path, id: &ProfileId) -> PathBuf;          // <data_dir>/profiles/<dir_name>
/// 계정의 서랍만 지운다. Anon이면 `internal`. 없는 폴더는 성공이다.
pub fn delete_profile(data_dir: &Path, id: &ProfileId) -> Result<(), AppError>;
pub fn load_settings(path: &Path) -> Result<serde_json::Value, AppError>;  // 지금의 settings::load
pub fn save_settings(path: &Path, value: &serde_json::Value) -> Result<(), AppError>;

pub struct DrawerSummary { pub repos: usize, pub dirty_branches: usize, pub unpublished_branches: usize, pub unlinked_repos: usize }
pub struct RenamedBranch { pub from: String, pub to: String }
pub struct MergedRepo { pub key: String, pub branches: Vec<RenamedBranch> }
pub struct MoveReport { pub moved: Vec<String>, pub merged: Vec<MergedRepo> }
impl Library {
    pub fn drawer_summary(&self) -> Result<DrawerSummary, AppError>;
    /// from의 저장소를 이 서랍으로 옮긴다. keys가 None이면 전부.
    pub fn adopt_from(&self, from: &Library, keys: Option<&[String]>) -> Result<MoveReport, AppError>;
    /// 목록에서 key를 before의 앞으로 옮긴다. before가 None이면 맨 뒤.
    pub fn move_repo(&self, key: &str, before: Option<&str>) -> Result<(), AppError>;
    pub fn view_state(&self) -> Result<serde_json::Value, AppError>;       // <서랍>/view.json. 지금의 settings()
    pub fn set_view_state(&self, value: &serde_json::Value) -> Result<(), AppError>;
}
```

- `Library::settings`/`set_settings`는 `view_state`/`set_view_state`로 이름을 바꾸고 파일을 `view.json`으로 한다.
- `drawer_summary`: `dirty_branches` = 초안이 있는 브랜치, `unpublished_branches` = 연동된 저장소에서 원격에 없는 내 브랜치, `unlinked_repos` = 연동되지 않은 저장소.
- `adopt_from`, 저장소마다:
  - 이 서랍에 같은 키가 없으면: 저장소 폴더를 옮기고(`rename`. 다른 볼륨이면 복사한 뒤 지운다), 등록 항목을 옮기고(`can_push`는 `None`, `fork`는 `None`), `from`의 색인에서 빼고 이 서랍의 색인에 넣는다. `moved`에 넣는다.
  - 같은 키가 있으면: `from` 쪽의 `refs/heads/*` 브랜치마다 이 서랍 저장소로 가져온다(객체와 `refs/heads/<이름>`, 있으면 `refs/aalib/draft/<이름>`). 이름이 이 서랍의 목록과 겹치면(작업 4의 이름 검사) `<이름>-로그인전`, 그것도 겹치면 `<이름>-로그인전2`, `3`… 으로 한다. 그 뒤 `from`에서 그 저장소를 뺀다. `merged`에 넣는다.
  - 한 저장소가 실패하면 그 저장소는 `from`에 그대로 두고 나머지를 계속한다. 실패한 것이 하나라도 있으면 끝에 첫 오류를 돌려주지 않고, `moved`와 `merged`에 없는 것으로 알 수 있게 한다.
- 두 서고의 그 저장소가 작업 중(`begin`)이면 건너뛴다.

- [ ] **Step 1: 실패하는 테스트를 쓴다**

```rust
#[test] fn profile_dirs() {
    assert_eq!(ProfileId::User(7).dir_name(), "u7"); assert_eq!(ProfileId::parse("anon"), Some(ProfileId::Anon));
    assert_eq!(ProfileId::parse("u7"), Some(ProfileId::User(7))); assert_eq!(ProfileId::parse("../x"), None);
    assert_eq!(profile_dir(Path::new("/d"), &ProfileId::User(7)), Path::new("/d/profiles/u7"));
}
#[test] fn drawers_do_not_see_each_other() { /* anon에 등록한 저장소가 u7의 repos()에 없다 */ }
#[test] fn summary_counts_what_would_be_lost() {
    // 연동되지 않은 저장소 1 + other/aa에 이 컴퓨터에만 있는 브랜치 1(변경 있음) → { repos: 2, dirty_branches: 1, unpublished_branches: 1, unlinked_repos: 1 }
}
#[test] fn adopt_moves_repos_with_branches_and_changes() {
    // anon: other/aa + 브랜치 "고침"(초안 있음), 로컬 저장소 1개 → u7.adopt_from(&anon, None)
    // → moved.len() == 2, anon.repos().is_empty(), u7에서 switch_branch("고침") 뒤 dirty, 검색에 그 내용이 나온다
}
#[test] fn adopting_my_own_repo_makes_it_owned() { /* anon의 tuna/aa → u7(me = tuna)로 옮기고 refresh → owned, editable */ }
#[test] fn adopt_merges_into_existing_repo() {
    // 두 서랍에 other/aa. anon에 "고침"(초안 있음), u7에도 "고침"이 있다
    // → merged == [MergedRepo { key, branches: [RenamedBranch { from: "고침", to: "고침-로그인전" }] }]
    // u7에 두 브랜치가 모두 있고 "고침-로그인전"에 anon의 변경이 있다. anon에는 그 저장소가 없다
}
#[test] fn adopt_only_selected_keys() { /* keys = Some(&[k1]) → k2는 anon에 남는다 */ }
#[test] fn move_repo_reorders_and_survives_reopen() { /* [a, b, c]에서 move_repo(c, Some(a)) → [c, a, b]; 없는 키 → UnknownRepo */ }
#[test] fn delete_profile_refuses_anon_and_removes_user() { /* Anon → Err; User(7) → 폴더가 없다; 한 번 더 → Ok */ }
```

- [ ] **Step 2: 실패를 확인한다** — Run: `cargo test -p aa-app --test profile`.
- [ ] **Step 3: 구현한다.**
- [ ] **Step 4: 통과를 확인한다** — Run: `cargo test -p aa-app` → 전부 통과. clippy 경고 없음.
- [ ] **Step 5: 커밋** — `feat(app): 서랍을 요약하고 저장소를 다른 서랍으로 옮긴다`

---

### Task 10: 셸 — 세션: 서랍 고르기, 로그인, 로그아웃

**Files:**
- Create: `app/src-tauri/src/session.rs`
- Modify: `app/src-tauri/src/lib.rs`, `app/src-tauri/src/account.rs`

**Interfaces:**
- Consumes: 작업 9.
- Produces:

```rust
#[derive(Serialize, Clone, Debug, PartialEq)] #[serde(rename_all = "camelCase")]
pub struct SessionView {
    pub account: Option<Account>,     // 토큰이 있는 로그인
    pub profile: String,              // "anon" | "u<id>"
    pub login: Option<String>,        // 서랍 주인의 로그인 이름(만료돼도 남는다)
    pub expired: bool,                // 계정의 서랍인데 로그인이 없다
    pub anon_repos: usize,            // 로그인 안 함 서랍의 저장소 수(계정의 서랍을 보고 있을 때만 센다)
    pub epoch: u64,                   // 서랍이 바뀔 때마다 1 는다
}
/// 서고를 열 때마다 원격 주소 풀이를 새로 만든다. None이면 `Library::open`(실제 GitHub 주소). 테스트가 임시 원격을 꽂는 데 쓴다.
pub type RemoteFactory = Arc<dyn Fn() -> aa_app::RemoteResolver + Send + Sync>;
pub struct Session { /* 데이터 폴더, Arc<Accounts>, 지금 서랍과 그 서고 */ }
impl Session {
    pub fn open(data_dir: Result<PathBuf, AppError>, accounts: Arc<Accounts>, remote: Option<RemoteFactory>) -> Session;
    pub fn library(&self) -> Result<Arc<Library>, AppError>;      // 지금 서랍. 열기에 실패했으면 다시 열어 본다
    pub fn view(&self) -> Result<SessionView, AppError>;
    pub fn on_login(&self, account: &Account) -> Result<SessionView, AppError>;
    pub fn logout(&self, delete_drawer: bool) -> Result<SessionView, AppError>;
    pub fn move_from_anon(&self, keys: Option<Vec<String>>) -> Result<MoveReport, AppError>;
}
```

- `AppState`는 `Session`을 감싼다(지금의 `Inner`와 `Opener`를 대신한다). `blocking`과 `library`는 `Session::library`를 쓴다.
- 시작: `session.json`을 읽는다. 없거나 읽을 수 없으면 `anon`. 로그인한 계정이 있고 그 번호가 서랍과 다르면 계정의 서랍으로 맞춘다. 계정이 없고 서랍이 계정의 것이면 그대로 두고 `expired`다.
- `on_login`: 계정의 서랍으로 바꾸고 `session.json`을 쓴다. 같은 서랍이면 `Library::set_me`만 한다(이름이 바뀐 경우). `epoch`는 서랍이 실제로 바뀔 때만 는다.
- `logout(delete)`: `Accounts::logout` → `anon`으로 바꾼다 → `delete`면 `delete_profile`. 그 서고의 `Arc`를 다른 곳이 쥐고 있으면(`Arc::strong_count > 1`) 지우지 않고 `DrawerBusy`를 돌려주되, 로그아웃과 서랍 바꾸기는 이미 끝난 상태로 둔다. `anon`을 보고 있을 때의 `logout`은 토큰만 지운다.
- `move_from_anon`: 계정의 서랍을 보고 있을 때만. `anon` 서고를 잠깐 열어 `adopt_from`한다.
- 명령(`lib.rs`):

```rust
#[tauri::command] async fn account(..) -> Result<SessionView, AppError>;
#[tauri::command] async fn login_wait(..) -> Result<SessionView, AppError>;     // 성공하면 on_login
#[tauri::command] async fn logout(.., delete_drawer: bool) -> Result<SessionView, AppError>;
#[tauri::command] async fn drawer_summary(..) -> Result<DrawerSummary, AppError>;
#[tauri::command] async fn move_anon_repos(.., keys: Option<Vec<String>>) -> Result<MoveReport, AppError>;
#[tauri::command] async fn get_settings(..) / set_settings(..)   // <데이터 폴더>/settings.json
#[tauri::command] async fn get_view(..) / set_view(..)           // 지금 서랍의 view.json
```

- 지운다: `relabel`, `sort_after_login`, `sort_now`, `SORT_LIMIT`, `do_account`의 종류 맞추기.
- 이 작업에서 `lib.rs`의 나머지 명령은 컴파일되도록만 맞춘다: 지워진 서고 함수를 부르던 명령(`start_proposal`, `discard_proposal`, `proposal_preview`, `send_proposal`, `sent_proposals`, `sent_overlap`, `forget_sent`, `check_sent`)과 `proposal.rs`, `access.rs`의 종류 맞추기는 지우고, `generate_handler!`에서도 뺀다. 작업 11과 12가 새로 만든다.

- [ ] **Step 1: 실패하는 테스트를 쓴다** (`session.rs`의 테스트 모듈. `MemorySecrets`와 임시 폴더)

```rust
#[test] fn starts_in_anon_without_session_file() { /* view().profile == "anon", !expired, account == None */ }
#[test] fn login_switches_to_account_drawer_and_bumps_epoch() {
    // on_login(&Account{login:"tuna", id:7}) → profile == "u7", login == Some("tuna"), epoch == 이전 + 1
    // session.json == {"profile":"u7","login":"tuna"}; <data>/profiles/u7/library.json 이 있다
}
#[test] fn restart_returns_to_the_same_drawer() { /* 새 Session::open → profile == "u7" */ }
#[test] fn missing_token_keeps_the_drawer_and_reports_expired() {
    // 로그인한 뒤 MemorySecrets를 비우고 다시 연다 → profile == "u7", expired, account == None
}
#[test] fn other_account_gets_its_own_drawer() { /* u7에 저장소를 등록 → on_login(id 9) → library().repos()가 비어 있다 */ }
#[test] fn logout_keeping_drawer_returns_everything_on_relogin() { /* logout(false) → "anon"; on_login(7) → 저장소가 그대로 */ }
#[test] fn logout_deleting_drawer_removes_it() { /* logout(true) → profiles/u7 이 없다; on_login(7) → 비어 있다 */ }
#[test] fn busy_drawer_is_not_deleted() {
    // let held = session.library(); logout(true) == Err(DrawerBusy); view().profile == "anon"; profiles/u7 이 남아 있다
}
#[test] fn anon_repos_are_counted_and_moved() {
    // anon에 2개 등록 → on_login(7).anon_repos == 2 → move_from_anon(None).moved.len() == 2 → view().anon_repos == 0
}
#[test] fn settings_are_global_and_view_is_per_drawer() {
    // set_settings({"zoom":2}) 뒤 서랍을 바꿔도 get_settings == {"zoom":2}; set_view는 서랍마다 다른 값
}
#[test] fn old_root_files_are_left_alone() { /* <data>/library.json 을 미리 써 둠 → 열고 등록해도 그 파일의 바이트가 그대로 */ }
```

- [ ] **Step 2: 실패를 확인한다** — Run: `cargo test -p aa-library-app session`.
- [ ] **Step 3: 구현한다.**
- [ ] **Step 4: 통과를 확인한다** — Run: `cargo test -p aa-library-app` → 전부 통과(지운 명령의 테스트는 함께 지운다). `cargo clippy -p aa-library-app --all-targets -- -D warnings`.
- [ ] **Step 5: 커밋** — `feat(shell): 계정마다 서랍을 열고 로그인과 로그아웃이 갈아 끼운다`

---

### Task 11: 셸 — 권한 확인, 새로고침, 브랜치, 게시

**Files:**
- Modify: `app/src-tauri/src/access.rs`, `app/src-tauri/src/publish.rs`, `app/src-tauri/src/lib.rs`
- Create: `app/src-tauri/src/copy.rs` (지운 `proposal.rs`에 있던 `CopyWait`, `COPY_WAIT`, `copy_of`, `wait_for_copy`, `InFlight`를 옮긴다)

**Interfaces:**
- Consumes: 작업 3~6, 10; 작업 2의 `fork`.
- Produces:

```rust
// access.rs
/// 주인이 남인 연동된 저장소의 쓸 권한을 확인해 적는다. 값이 바뀐 키를 돌려준다.
/// force가 아니면 10분 간격이 지난 것만 본다. 404는 false, 그 밖의 오류는 값을 그대로 둔다. 401이면 멈춘다.
/// 같은 호출에서 내 사본도 찾는다: GET /repos/{내 로그인}/{name}이 사본이고 원본이 이 저장소면 set_fork.
pub async fn recheck(lib: &Arc<Library>, accounts: &Arc<Accounts>, checked: &Checked, keys: Vec<String>, force: bool) -> Vec<String>;
pub struct RefreshResult { #[serde(flatten)] pub outcome: RefreshOutcome, pub repo: RepoInfo }
pub async fn refresh(lib, accounts, checked, key: &str, manual: bool) -> Result<RefreshResult, AppError>;

// copy.rs
/// 내 사본을 찾거나 만들고(만들 때만 allow가 필요하다) 내용이 보일 때까지 기다린 뒤 set_fork한다.
pub async fn ensure_copy(lib: &Arc<Library>, client: &Client, creds: &Credentials, key: &str, allow: bool, wait: CopyWait) -> Result<RepoAddr, AppError>;

// publish.rs
pub async fn do_publish(lib, accounts, in_flight: &InFlight, key: &str, message: &str, allow_copy: bool, wait: CopyWait) -> Result<PublishOutcome, AppError>;
```

- `ensure_copy`: `entry.fork`가 있으면 그것. 없으면 `GET /repos/{login}/{name}`으로 찾고(사본이고 원본이 맞을 때만), 없으면 `allow`가 거짓일 때 `CopyNeeded`, 참일 때 `copy_of`로 만든다.
- `do_publish`: 올라갈 곳이 `Fork`면 먼저 `ensure_copy`. 같은 키의 게시나 제안 보내기가 돌고 있으면 `Busy`.
- 명령:

```rust
branches(key) -> Vec<BranchInfo>
create_branch(key, name, move_changes: bool) -> RepoInfo
switch_branch(key, name) -> RepoInfo
delete_branch(key, name) -> ()
move_repo(key, before: Option<String>) -> ()
bring_default(key) -> BringOutcome
publish_preview(key) -> PublishPreview
publish(key, message, allow_copy: bool) -> PublishOutcome
refresh(key, manual: Option<bool>) -> RefreshResult
subscribe, start_here, start_empty, unsubscribe, first_publish_check, first_publish  // 이름 그대로. 종류를 다루던 부분만 뺀다
```

- `subscribe`: 등록한 뒤 로그인해 있으면 그 키를 `recheck(force)`한다. 주인이 나인 빈 저장소와 쓸 권한이 있는 빈 저장소의 `CanStart` 안내는 그대로다.
- `account` 명령: 로그인한 채 처음 불렸을 때 한 번 모든 저장소를 `recheck(force)`한다(지금의 `first_start`). 5초까지만 기다린다.

- [ ] **Step 1: 실패하는 테스트를 쓴다** (지금 `access.rs`와 `publish.rs`의 테스트가 쓰는 가짜 REST 서버와 임시 원격)

```rust
#[tokio::test] async fn recheck_records_push_permission_only_for_foreign_repos() {
    // other/aa(permissions.push = true), tuna/aa → recheck → 바뀐 키 == ["other/aa"], 가짜 서버가 tuna/aa를 조회받지 않았다
}
#[tokio::test] async fn recheck_treats_404_as_no_permission_and_keeps_value_on_error() { /* 404 → false; 500 → 그대로 */ }
#[tokio::test] async fn recheck_respects_gap_unless_forced() {}
#[tokio::test] async fn recheck_finds_my_existing_copy() {
    // GET /repos/tuna/aa → fork: true, parent: other/aa → entries()의 other/aa.fork == Some("tuna/aa")
    // parent가 다른 저장소면 None
}
#[tokio::test] async fn publish_to_copy_needs_consent_once() {
    // 사본이 없다: do_publish(.., allow_copy: false) == Err(CopyNeeded), 가짜 서버에 POST /forks 가 없다
    // allow_copy: true → POST /forks 1번, 사본 원격에 브랜치가 있다. 다음 게시는 allow_copy: false로도 된다
}
#[tokio::test] async fn copy_that_is_not_a_fork_of_this_repo_is_refused() { /* 같은 이름의 내 저장소가 사본이 아님 → 오류, 아무것도 올라가지 않는다 */ }
#[tokio::test] async fn refresh_returns_repo_and_notes() { /* 보던 남의 브랜치가 지워짐 → notes에 branch_gone, repo.branch == "main" */ }
#[tokio::test] async fn commands_follow_the_current_drawer() { /* 서랍을 바꾼 뒤 branches(옛 키) == Err(UnknownRepo) */ }
```

- [ ] **Step 2: 실패를 확인한다** — Run: `cargo test -p aa-library-app`.
- [ ] **Step 3: 구현한다.**
- [ ] **Step 4: 통과를 확인한다** — Run: `cargo test -p aa-library-app` → 전부 통과. clippy 경고 없음.
- [ ] **Step 5: 커밋** — `feat(shell): 권한 확인과 브랜치, 사본에 게시하는 명령`

---

### Task 12: 셸 — 제안 보내기와 거두기, 받은 제안의 검토와 수락, 거절

**Files:**
- Create: `app/src-tauri/src/outbox.rs`, `app/src-tauri/src/inbox.rs`
- Modify: `app/src-tauri/src/lib.rs`, `app/src-tauri/src/access.rs`

**Interfaces:**
- Consumes: 작업 2, 7, 8, 11.
- Produces:

```rust
// outbox.rs
pub async fn preview(lib, key) -> Result<ProposalPreview, AppError>;
pub async fn send(lib, accounts, in_flight, key: &str, message: &str, allow_copy: bool, wait: CopyWait) -> Result<SentProposal, AppError>;
pub async fn withdraw(lib, accounts, key: &str, branch: &str) -> Result<SentProposal, AppError>;
/// 기다리는 제안의 결과를 확인한다. 이번에 결과가 새로 나온 것만 돌려준다. key가 None이면 전부.
pub async fn check(lib, accounts, key: Option<&str>) -> Result<Vec<SentProposal>, AppError>;
// inbox.rs
pub async fn check(lib, accounts, key: &str) -> Result<usize, AppError>;       // 받은 제안의 수
pub async fn open(lib, accounts, key: &str, number: u64) -> Result<ReviewView, AppError>;
pub struct AcceptResult { pub conflicts: usize, pub reply_failed: bool }
pub async fn accept(lib, accounts, in_flight, key, number, head: &str, seen: Vec<ChoiceKey>, choices: Vec<Choice>, reply: &str) -> Result<AcceptResult, AppError>;
pub async fn decline(lib, accounts, in_flight, key, number, reply: &str) -> Result<(), AppError>;
```

- `send`: ① `do_publish`(올릴 것이 없으면 그대로 지나간다. 사본이 필요하면 `allow_copy`) → ② `proposal_head` → ③ `open_pull_by_head(원본, "<head_owner>:<branch>")`가 있으면 그것, 없으면 `create_pull(title, body, head, base)`. `PullExists`면 다시 찾아 쓴다 → ④ `record_sent(state: Open)`. 같은 키로 두 번 겹쳐 부르면 둘째는 `Busy`.
- `withdraw`: 기록의 상태가 `Open`이어야 한다 → `close_pull` → `settle_sent(Withdrawn)`. 이미 닫혀 있으면 `check`와 같이 실제 상태로 맞춘다.
- `check`(보낸 것): 기록이 `Open`인 것마다 `pull(number)`. `merged` → `Accepted`, 닫힘 → `Declined`. 결과가 나온 것은 `last_reply(.., except = 내 로그인)`의 본문을 답변으로 적는다. 기록이 없는 내 브랜치(원격에 있는 것)는 `pulls_by_head`의 첫 항목으로 기록을 만든다(다른 컴퓨터에서 보낸 제안). 이것은 그 저장소를 사람이 새로고침할 때만 한다.
- `check`(받은 것): 주인이 나이거나 `can_push`인 저장소만. `open_pulls` 가운데 `base_ref`가 기본 브랜치인 것으로 `set_inbox`. `mine` = `author`가 내 로그인. 앞의 목록에서 `unreadable`로 적힌 것은 `head_sha`가 같으면 그 표시를 잇는다.
- `open`: `pull(number)`로 상태와 `head_sha`를 다시 읽는다. 닫혔으면 `drop_incoming` 뒤 `ProposalClosed`. `fetch_incoming(.., head_sha, 토큰)` → `review(.., &[])`. `NotAaRepo`나 `NeedsAppUpdate`면 `mark_unreadable` 뒤 그 오류를 돌려준다.
- `accept`: `pull(number)` → 닫혔으면 `ProposalClosed`, `head_sha != head`면 `fetch_incoming`으로 새 내용을 받아 두고 `ProposalChanged` → `Library::accept(.., title = 제안의 제목)` → `reply`가 비지 않았으면 `comment`(실패하면 `reply_failed: true`) → 그 저장소의 받은 제안과 보낸 제안을 다시 확인한다(자기 제안을 수락한 경우 브랜치의 상태가 바로 바뀌게).
- `decline`: `reply`가 비지 않았으면 먼저 `comment`(실패하면 닫지 않고 그 오류) → `close_pull` → `drop_incoming`.
- `access::refresh`가 새로고침 끝에 `inbox::check`와 `outbox::check(Some(key))`를 부른다(실패는 무시한다). 간격은 권한 확인과 같다(`manual`이면 언제나, 앱을 켠 뒤 처음에도 언제나).
- `accept`가 `PushDeclined`나 `NoPermission`으로 끝나면 그 저장소의 쓸 권한을 `recheck(force)`한 뒤 그 오류를 돌려준다.
- 명령:

```rust
proposal_preview(key) -> ProposalPreview
send_proposal(key, message, allow_copy: bool) -> SentProposal
withdraw_proposal(key, branch) -> SentProposal
sent_proposals() -> Vec<SentProposal>
sent_overlap(key, branch) -> Vec<ConflictView>
check_sent(key: Option<String>) -> Vec<SentProposal>
inbox(key) -> Vec<Incoming>
review_open(key, number) -> ReviewView
review(key, number, choices: Vec<Choice>) -> ReviewView
review_changes(key, number, choices, group) -> Vec<ChangeView>
review_item(key, number, choices, bundle, id) -> ItemAt
accept_proposal(key, number, head, seen: Vec<ChoiceKey>, choices: Vec<Choice>, reply: String) -> AcceptResult
decline_proposal(key, number, reply: String) -> ()
```

- [ ] **Step 1: 실패하는 테스트를 쓴다**

```rust
#[tokio::test] async fn send_publishes_then_opens_one_proposal() {
    // other/aa "고침"에 변경 → send → 사본 원격에 브랜치, POST /repos/other/aa/pulls 의 본문 head == "tuna:고침", base == "main"
    // → sent()[0] == { branch: "고침", number: 12, state: Open, .. }
}
#[tokio::test] async fn send_reuses_an_open_proposal() { /* open_pull_by_head가 1건 → POST /pulls 가 없다, 기록의 number가 그 번호 */ }
#[tokio::test] async fn republish_does_not_open_a_second_proposal() { /* send 뒤 고쳐서 publish → POST /pulls 총 1번 */ }
#[tokio::test] async fn send_from_my_own_repo_uses_the_repo_branch() { /* tuna/aa "주제" → head == "tuna:주제", POST /forks 가 없다 */ }
#[tokio::test] async fn concurrent_send_is_refused() { /* 두 번 겹쳐 → 하나는 Err(Busy), POST /pulls 1번 */ }
#[tokio::test] async fn withdraw_closes_and_marks_withdrawn() { /* PATCH state closed → 기록 Withdrawn. 그 뒤 send → 새 번호로 Open */ }
#[tokio::test] async fn check_reports_each_result_once_with_reply() {
    // pull(12): closed, merged false, 댓글 [주인: "다음에"] → check == [{ state: Declined, reply: Some("다음에") }]; 다시 check == []
}
#[tokio::test] async fn manual_refresh_discovers_proposal_sent_elsewhere() { /* 기록 없는 내 브랜치 + pulls_by_head 1건(merged) → Accepted 기록 */ }
#[tokio::test] async fn inbox_lists_only_proposals_to_default_branch() { /* open_pulls: base main 2건, base v2 1건 → 2 */ }
#[tokio::test] async fn inbox_is_not_fetched_without_permission() { /* can_push None → GET /pulls 가 없다, 0 */ }
#[tokio::test] async fn accept_merges_comments_and_clears() {
    // accept(.., reply: "고맙습니다") → 원본 원격 main의 끝이 두 부모의 커밋, POST /issues/7/comments 본문 "고맙습니다", inbox 0
}
#[tokio::test] async fn accept_with_failed_comment_still_succeeds() { /* 댓글이 500 → Ok(AcceptResult { reply_failed: true, .. }) */ }
#[tokio::test] async fn accept_refuses_changed_proposal_without_pushing() {
    // pull(7).head_sha가 검토한 것과 다르다 → Err(ProposalChanged), 원본 원격 main이 그대로, 댓글 요청이 없다
}
#[tokio::test] async fn accept_refuses_closed_proposal() { /* state closed → Err(ProposalClosed), inbox에서 빠진다 */ }
#[tokio::test] async fn decline_comments_then_closes() { /* 요청 순서: POST comments → PATCH pulls/7; inbox 0 */ }
#[tokio::test] async fn decline_does_not_close_when_comment_fails() { /* 댓글 500 → Err, PATCH가 없다 */ }
#[tokio::test] async fn accepting_my_own_proposal_updates_branch_state() { /* tuna/aa "주제"의 제안을 수락 → branches()의 주제.proposal.state == Accepted */ }
#[tokio::test] async fn only_allowed_writes_are_sent() {
    // 위 흐름을 모두 돌린 뒤 가짜 서버가 받은 쓰기 요청의 (메서드, 경로 꼴)이 이 집합 안에 있다:
    // POST /user/repos, PUT /repos/*/*/topics, POST /repos/*/*/forks, POST /repos/*/*/pulls,
    // PATCH /repos/*/*/pulls/*, POST /repos/*/*/issues/*/comments
}
```

- [ ] **Step 2: 실패를 확인한다** — Run: `cargo test -p aa-library-app`.
- [ ] **Step 3: 구현한다.**
- [ ] **Step 4: 통과를 확인한다** — Run: `cargo test --workspace` → 전부 통과. `cargo clippy --workspace --all-targets -- -D warnings` 경고 없음. `cargo fmt --check`.
- [ ] **Step 5: 커밋** — `feat(shell): 제안을 보내고 거두고, 받은 제안을 수락하거나 거절한다`

---

### Task 13: 화면 — API 타입과 가짜 backend

**Files:**
- Modify: `app/src/api/types.ts`, `app/src/api/tauri.ts`, `app/src/api/index.ts`, `app/src/api/editable.ts`, `app/src/api/mock.ts`, `app/src/api/mockEdit.ts`, `app/src/api/mockHistory.ts`, `app/src/api/mockPublish.ts`, `app/src/api/errors.ts`
- Create: `app/src/api/mockDrawers.ts`, `app/src/api/mockBranches.ts`, `app/src/api/mockProposals.ts`, `app/src/api/mockBranches.test.ts`, `app/src/api/mockProposals.test.ts`, `app/src/api/mockDrawers.test.ts`
- Delete: 없음(지워지는 화면은 작업 15, 16에서 지운다)

**Interfaces:**
- Consumes: 작업 10~12의 명령 이름과 Rust 타입(필드는 camelCase).
- Produces (`types.ts`): Rust의 `RepoInfo`, `Place`, `SentState`, `BranchProposal`, `BranchInfo`, `SessionView`, `DrawerSummary`, `MoveReport`, `RefreshNote`, `BringOutcome`, `PublishOutcome`, `SentProposal`, `ProposalPreview`, `Incoming`, `ChoiceKey`, `Choice`, `ReviewConflict`, `ReviewGroup`, `ReviewView`, `AcceptResult`를 같은 이름으로. `RefreshOutcome`은 `{ changed, mergedConflicts, notes: RefreshNote[], repo: RepoInfo }`. `AppError`에 `unknown_branch`, `invalid_branch_name`, `branch_exists`, `branch_in_use`, `branch_published`, `copy_needed`, `proposal_changed`, `review_changed`, `proposal_closed`, `drawer_busy`를 더하고 `not_proposing`을 뺀다.

```ts
export interface Api {
  // 바뀌는 것
  account(): Promise<SessionView>;
  loginWait(): Promise<SessionView>;
  logout(deleteDrawer: boolean): Promise<SessionView>;
  publish(key: string, message: string, allowCopy: boolean): Promise<PublishOutcome>;
  sendProposal(key: string, message: string, allowCopy: boolean): Promise<SentProposal>;
  proposalPreview(key: string): Promise<ProposalPreview>;
  sentOverlap(key: string, branch: string): Promise<ConflictView[]>;
  // 새로 생기는 것
  drawerSummary(): Promise<DrawerSummary>;
  moveAnonRepos(keys: string[] | null): Promise<MoveReport>;
  moveRepo(key: string, before: string | null): Promise<void>;
  getView(): Promise<Record<string, unknown>>;
  setView(value: Record<string, unknown>): Promise<void>;
  branches(key: string): Promise<BranchInfo[]>;
  createBranch(key: string, name: string, moveChanges: boolean): Promise<RepoInfo>;
  switchBranch(key: string, name: string): Promise<RepoInfo>;
  deleteBranch(key: string, name: string): Promise<void>;
  bringDefault(key: string): Promise<BringOutcome>;
  withdrawProposal(key: string, branch: string): Promise<SentProposal>;
  inbox(key: string): Promise<Incoming[]>;
  reviewOpen(key: string, number: number): Promise<ReviewView>;
  review(key: string, number: number, choices: Choice[]): Promise<ReviewView>;
  reviewChanges(key: string, number: number, choices: Choice[], group: string): Promise<ChangeView[]>;
  reviewItem(key: string, number: number, choices: Choice[], bundle: string, id: string): Promise<ItemAt>;
  acceptProposal(key: string, number: number, head: string, seen: ChoiceKey[], choices: Choice[], reply: string): Promise<AcceptResult>;
  declineProposal(key: string, number: number, reply: string): Promise<void>;
  // 없어지는 것: startProposal, discardProposal, forgetSent
}
```

- `editable.ts`: `isEditable(repo) = !!repo && repo.editable && !repo.empty && !repo.needsAppUpdate`, `keepsDraft(repo) = repo.editable`, `isPublished(repo) = !!repo?.linked`. `isReplaced`는 지운다.
- 가짜 backend는 서랍, 브랜치, 제안을 흉내 낸다. 처음 상태(`mockDrawers.ts`):
  - `anon`: `someone/샘플`(읽기만) 하나.
  - 로그인하면 계정은 `{ login: "tuna", id: 1 }`, 서랍 `u1`: 연동되지 않은 `내 AA`, 내 저장소 `tuna/특수효과`(브랜치 `main`, `주제`), 쓸 권한이 있는 `club/공용-1관`(브랜치 `main`, 내 브랜치 `오타-정리`에 기다리는 제안, 받은 제안 2건: 하나는 남이 보낸 것으로 겹친 항목 1건, 하나는 내가 보낸 것), 쓸 권한이 없는 `someone/샘플`(브랜치 `main`, `v2`).
  - 브랜치마다 저장된 모습과 게시하지 않은 변경을 따로 둔다. 편집과 보기(`mockEdit.ts`, `mockHistory.ts`)는 그 저장소의 지금 브랜치에서 한다.
  - 수락은 "후"의 모습을 그 저장소의 기본 브랜치에 넣고 받은 제안에서 뺀다. 내가 보낸 제안을 수락하면 그 브랜치의 제안 상태가 `accepted`가 된다.
  - 이름 검사는 Rust와 같은 결과를 낸다(빈 이름, 공백, `..`, 대소문자만 다른 이름, `/` 앞머리).

- [ ] **Step 1: 실패하는 테스트를 쓴다**

```ts
// mockDrawers.test.ts
it("로그인하면 계정의 서랍으로 바뀌고 epoch가 는다", async () => { /* account().profile === "anon" → loginWait() → profile === "u1", epoch + 1, repos() 4개 */ });
it("남겨 두고 로그아웃하면 다시 로그인했을 때 그대로다", async () => { /* 브랜치를 만들고 logout(false) → loginWait() → branches에 그 브랜치 */ });
it("지우고 로그아웃하면 처음 상태로 돌아간다", async () => {});
it("로그인 안 함 서랍의 저장소를 옮긴다", async () => { /* anonRepos === 1 → moveAnonRepos(null) → merged 1건(someone/샘플이 이미 있다) */ });
// mockBranches.test.ts
it("새 브랜치는 지금 모습에서 갈라지고 그 브랜치로 바뀐다", async () => {});
it("브랜치마다 변경이 따로 남는다", async () => {});
it("읽기만 되는 브랜치는 고칠 수 없다", async () => { /* someone/샘플 main에서 edit → read_only */ });
it.each(["", "a b", "a..b", "Main", "주제"])("tuna/특수효과에서 받지 못하는 이름 %s", async (name) => { /* 앞의 셋은 invalid_branch_name, 뒤의 둘은 branch_exists */ });
it("사본이 없으면 게시가 copy_needed를 낸다", async () => { /* allowCopy false → copy_needed, true → place === "fork" */ });
// mockProposals.test.ts
it("제안을 보내면 브랜치에 기다리는 중으로 보인다", async () => {});
it("거둔 제안은 다시 보낼 수 있다", async () => {});
it("검토는 전과 후를 보여 주고 선택이 후를 바꾼다", async () => {});
it("수락하면 기본 브랜치에 들어가고 받은 제안에서 빠진다", async () => {});
it("검토한 것과 head가 다르면 proposal_changed", async () => {});
```

- [ ] **Step 2: 실패를 확인한다** — Run: `npm --prefix app test -- mockDrawers mockBranches mockProposals`.
- [ ] **Step 3: 구현한다.** `tauri.ts`의 `invoke` 이름은 명령 이름 그대로다(`create_branch`, `accept_proposal` …).
- [ ] **Step 4: 통과를 확인한다** — Run: 위 명령 → 통과. 이 작업 뒤에는 다른 화면 파일의 타입 오류가 남는다(작업 14~17이 없앤다). `npx --prefix app tsc -p app --noEmit 2>&1 | grep -c "src/api/"` → `0`.
- [ ] **Step 5: 커밋** — `feat(app): 서랍, 브랜치, 제안의 API 타입과 가짜 backend`

---

### Task 14: 화면 — 세션과 서랍 바꾸기

**Files:**
- Create: `app/src/state/session.ts`, `app/src/state/session.test.ts`, `app/src/account/LogoutDialog.tsx`, `app/src/account/LogoutDialog.test.tsx`, `app/src/account/MoveReposDialog.tsx`, `app/src/account/MoveReposDialog.test.tsx`
- Delete: `app/src/state/account.ts`(그 테스트 포함)
- Modify: `app/src/account/AccountBadge.tsx`, `app/src/account/LoginDialog.tsx`, `app/src/account/requireLogin.ts`, `app/src/state/persist.ts`, `app/src/state/startup.ts`, `app/src/state/library.ts`, `app/src/state/tabs.ts`, `app/src/actions/DialogHost.tsx`, `app/src/actions/registry.ts`, `app/src/i18n/ko.ts`

**Interfaces:**
- Produces:

```ts
// state/session.ts
export interface SessionState {
  session: SessionView | null;         // 아직 읽지 않았으면 null
  load(): Promise<void>;
  apply(next: SessionView): void;      // epoch가 달라졌으면 서랍에 딸린 상태를 모두 비우고 다시 읽는다
}
export const useSession: UseBoundStore<StoreApi<SessionState>>;
export const account = (): Account | null => useSession.getState().session?.account ?? null;
/** 부른 때의 서랍이 끝난 때의 서랍과 같을 때만 결과를 돌려준다. 다르면 undefined */
export function inDrawer<T>(p: Promise<T>): Promise<T | undefined>;
/** 서랍이 바뀔 때 비울 것을 등록한다(스토어마다 한 번) */
export function onDrawerChange(reset: () => void): void;
```

- 서랍이 바뀌면: 탭을 모두 닫고, 선택과 알림을 비우고, `library`, `edits`, `history`, `searchStore`, `sent`, 그리고 작업 15~17이 만드는 `branches`, `inbox`, `review` 스토어를 비운 뒤, `getView()`로 그 서랍의 고정 탭을 되살리고 `repos()`를 다시 읽는다.
- `persist.ts`: 창 크기, 글꼴, 확대, MLT 인코딩은 `getSettings`/`setSettings`, 고정 탭과 활성 탭은 `getView`/`setView`.
- 로그아웃(`account.logout` 동작): `drawerSummary()`를 읽어 `LogoutDialog`를 연다. 고를 것은 둘이다.
  - "이 컴퓨터에 남겨 두기"(기본): `logout(false)`.
  - "이 컴퓨터에서 지우기": 요약이 0이 아니면 사라지는 것을 적는다. `drawer_busy`면 "작업이 끝난 뒤 다시 로그인해 지울 수 있습니다"를 알리고 로그아웃은 된 것으로 둔다.
- 로그인(`LoginDialog`가 `loginWait`를 마친 뒤): `apply(session)`. `session.anonRepos > 0`이면 `MoveReposDialog`를 연다.
  - 로그인이 저장소의 동작에서 시작됐으면(`requireLogin(key, run)`의 `key`가 로그인 안 함 서랍의 저장소) 그 저장소는 옮겨야 한다: 확인을 누르면 `moveAnonRepos`(전부 또는 그 저장소만) 뒤 `run()`을 이어 가고, 취소하면 `run()`을 부르지 않는다.
  - 옮긴 뒤 `MoveReport.merged`가 있으면 "이미 있는 저장소에 브랜치로 합쳤습니다"와 바뀐 이름을 알린다.
- `expired`: 계정 표시 자리에 "다시 로그인해 주세요"를 보여 준다. 서랍의 내용은 그대로 보인다.
- 문자열(`ko.ts`):
  - `logout.title` "로그아웃", `logout.keep` "이 컴퓨터에 남겨 두기", `logout.delete` "이 컴퓨터에서 지우기"
  - `logout.keepHint` "{login} 계정으로 다시 로그인하면 그대로 돌아옵니다. 게시하지 않은 변경도 남습니다."
  - `logout.deleteHint` "GitHub에 올린 것은 남습니다. 이 컴퓨터에서 사라지는 것:"
  - `logout.loses.dirty` "게시하지 않은 변경이 있는 브랜치 {n}개", `logout.loses.unpublished` "한 번도 게시하지 않은 브랜치 {n}개", `logout.loses.unlinked` "GitHub에 올리지 않은 저장소 {n}개"
  - `move.ask` "로그인하지 않고 쓰던 저장소 {n}개를 이 계정으로 옮길까요?"
  - `move.askForAction` "이 저장소를 계정으로 옮깁니다. 다른 저장소 {n}개도 함께 옮길까요?"
  - `move.merged` "이미 있는 저장소에 브랜치로 합쳤습니다: {list}"
  - `account.expired` "다시 로그인해 주세요"

- [ ] **Step 1: 실패하는 테스트를 쓴다**

```ts
// session.test.ts
it("epoch가 바뀌면 탭과 저장소 목록을 비우고 새 서랍의 것을 읽는다", async () => {});
it("epoch가 같으면 아무것도 비우지 않는다", async () => {});
it("서랍이 바뀐 뒤에 끝난 요청의 결과는 버린다", async () => {
  // const p = inDrawer(slow); useSession.getState().apply({ ...s, epoch: s.epoch + 1 }); resolve(); expect(await p).toBeUndefined();
});
it("library.refresh가 서랍이 바뀐 뒤 끝나면 저장소 목록을 건드리지 않는다", async () => {});
it("고정 탭은 서랍마다 따로 되살아난다", async () => {});
// LogoutDialog.test.tsx
it("남겨 두기가 기본이고 logout(false)를 부른다", async () => {});
it("지우기는 사라지는 것을 센 수로 보여 준다", async () => { /* { dirtyBranches: 2, unpublishedBranches: 1, unlinkedRepos: 1 } → 세 줄 */ });
it("사라질 것이 없으면 목록을 보여 주지 않는다", async () => {});
it("drawer_busy면 로그아웃은 된 것으로 두고 알린다", async () => {});
// MoveReposDialog.test.tsx
it("로그인한 뒤 로그인 안 함 서랍에 저장소가 있으면 묻는다", async () => {});
it("동작에서 시작한 로그인은 그 저장소를 옮기고 동작을 이어 간다", async () => {});
it("취소하면 동작을 하지 않는다", async () => {});
```

- [ ] **Step 2: 실패를 확인한다** — Run: `npm --prefix app test -- session LogoutDialog MoveReposDialog`.
- [ ] **Step 3: 구현한다.** `useAccount`를 쓰던 곳은 `useSession`의 `session.account`로 바꾼다.
- [ ] **Step 4: 통과를 확인한다** — Run: 위 명령 → 통과.
- [ ] **Step 5: 커밋** — `feat(app): 서랍이 바뀌면 화면을 갈아 끼우고, 로그아웃과 옮기기를 묻는다`

---

### Task 15: 화면 — 저장소 목록, 브랜치 고르기, 도구 막대

**Files:**
- Create: `app/src/state/branches.ts`, `app/src/state/branches.test.ts`, `app/src/branch/BranchButton.tsx`, `app/src/branch/BranchMenu.tsx`, `app/src/branch/BranchMenu.test.tsx`, `app/src/branch/NewBranchDialog.tsx`, `app/src/branch/NewBranchDialog.test.tsx`, `app/src/branch/switchBranch.ts`, `app/src/branch/switchBranch.test.ts`
- Delete: `app/src/proposal/DiscardProposalDialog.tsx`(그 테스트 포함)
- Modify: `app/src/nav/treeModel.ts`, `app/src/nav/Tree.tsx`, `app/src/nav/useTreeData.ts`, `app/src/nav/NavPanel.tsx`, `app/src/bench/ListTab.tsx`, `app/src/shell/ToolStrip.tsx`, `app/src/actions/registry.ts`, `app/src/actions/DialogHost.tsx`, `app/src/state/library.ts`, `app/src/state/refreshEffects.ts`, `app/src/state/edits.ts`, `app/src/state/tabs.ts`, `app/src/i18n/ko.ts`, 그 파일들의 테스트

**Interfaces:**
- Consumes: 작업 13의 API, 작업 14의 `onDrawerChange`, `inDrawer`.
- Produces:

```ts
// state/branches.ts
export interface BranchesState {
  byRepo: Record<string, BranchInfo[] | undefined>;
  load(key: string): Promise<void>;
  drop(key: string): void;
}
export const useBranches: UseBoundStore<StoreApi<BranchesState>>;
export const currentBranch = (repo: RepoInfo): BranchInfo | undefined;   // 읽어 둔 목록에서
// branch/switchBranch.ts
/** 고치던 본문이 있으면 저장하거나 버릴지 묻고, 브랜치를 바꾸고, 그 저장소에 딸린 화면 상태를 다시 읽는다. 바꿨으면 true */
export async function switchBranch(key: string, name: string): Promise<boolean>;
/** 새 브랜치를 만들고 바꾼 것으로 화면을 맞춘다 */
export async function createBranch(key: string, name: string, moveChanges: boolean): Promise<boolean>;
```

- 저장소 목록(`treeModel.ts`): `group` 줄을 없앤다. 저장소는 `repos()`가 준 순서 그대로 맨 위 줄이다. 저장소 줄을 끌어 순서를 바꾸면 `moveRepo(key, before)`를 부른다.
- 저장소 줄의 표시(`Tree.tsx`): 연동되지 않음(`!linked`), 읽기만 됨(`!editable`), 게시하지 않은 변경의 수(`pending > 0`이면 수), 받은 제안의 수(`inbox > 0`이면 수. 누르면 `proposal.inbox` 동작, 작업 17), 새로고침 오류. `branch !== defaultBranch`면 이름 옆에 브랜치 이름.
- 브랜치 단추(`BranchButton`): 가운데 목록 탭의 저장소 이름 옆과 저장소 줄의 메뉴에 둔다. 누르면 `BranchMenu`가 열리고 그때 `branches(key)`를 읽는다. 줄마다: 이름, "기본", "읽기만 됨", "이 컴퓨터에만 있음"(`mine && !published && !gone`), "GitHub에서 지워짐"(`gone`), "원본이 통째로 바뀌었습니다"(`replaced`), 변경의 수, "기본 브랜치보다 {n}번 뒤처짐", 제안의 상태. 맨 아래 "새 브랜치…".
- `switchBranch`: ① 그 저장소의 본문 편집기가 고친 채 열려 있으면 탭을 닫을 때와 같은 물음(저장, 버리기, 취소) ② `api.switchBranch` ③ 그 저장소의 트리 캐시, `edits`의 실행 취소 표시, `history`, `branches`를 버리고 다시 읽는다 ④ 그 저장소의 탭을 다시 읽고, `unknown_bundle`이나 `unknown_folder`가 난 탭과 저장 지점 탭, 이전 모습 탭, 검토 탭이 아닌 그 저장소의 `point`/`versions` 탭은 닫는다.
- 동작(`registry.ts`): 더한다 `branch.new`, `branch.pick`(메뉴 열기), `branch.delete`, `branch.moveChanges`("변경을 새 브랜치로 옮기기": `NewBranchDialog`를 옮기기가 켜진 채로 연다), `branch.bring`("기본 브랜치의 변경 가져오기"). 뺀다 `proposal.start`, `proposal.discard`.
- `branch.delete`: 이 컴퓨터에만 있는 브랜치에서만 켜진다. 변경이 있으면 "게시하지 않은 변경 {n}건이 함께 사라집니다"로 확인을 받는다. `branch_published`면 "GitHub에 올라간 브랜치는 앱에서 지우지 않습니다. GitHub에서 지울 수 있습니다."
- 도구 막대의 단추(개정 7.3절):

| 지금 저장소와 브랜치 | 단추 |
|---|---|
| `!linked` | 저장 지점 만들기, 게시(처음 게시) |
| `owned && branch === defaultBranch` | 게시 |
| 지금 브랜치가 `mine` | 게시, 제안 보내기(작업 16) |
| `!editable` | 새 브랜치 |

- 읽기만 되는 브랜치에서 고치려 하면(`read_only` 오류) "새 브랜치를 만들어 고칠 수 있습니다" 알림에 "새 브랜치" 단추를 단다.
- 새로고침의 `notes`: `branch_gone` → "보고 있던 브랜치가 GitHub에서 지워졌습니다" 알림과 함께 `switchBranch` 3~4단계를 돈다. `branch_replaced` → "원본이 통째로 바뀌었습니다. 변경을 새 브랜치로 옮길 수 있습니다". `adopted` → 알림 없이 `branches`만 버린다.
- `NewBranchDialog`: 이름 입력, 지금 브랜치에 변경이 있으면 "게시하지 않은 변경을 새 브랜치로 옮기기" 체크(기본 꺼짐. `branch.moveChanges`로 열면 켜짐). `invalid_branch_name` → "브랜치 이름으로 쓸 수 없습니다", `branch_exists` → "같은 이름의 브랜치가 이미 있습니다"를 입력 아래에 보인다.

- [ ] **Step 1: 실패하는 테스트를 쓴다**

```ts
// treeModel 테스트에 더한다
it("저장소는 구역 없이 등록한 순서로 나온다", () => {});
// Tree 테스트에 더한다
it("기본이 아닌 브랜치를 보고 있으면 이름 옆에 브랜치 이름을 보여 준다", () => {});
it("읽기만 되는 저장소와 연동되지 않은 저장소를 표시한다", () => {});
it("받은 제안의 수를 배지로 보여 준다", () => {});
// BranchMenu.test.tsx
it("기본, 읽기만 됨, 이 컴퓨터에만 있음, 뒤처짐, 제안의 상태를 줄마다 보여 준다", async () => {});
it("브랜치를 고르면 switchBranch를 부르고 닫힌다", async () => {});
it("화살표와 Enter로 고를 수 있고 Esc로 닫힌다", async () => {});
// NewBranchDialog.test.tsx
it("이름을 받아 createBranch(key, name, false)를 부른다", async () => {});
it("변경이 없으면 옮기기 체크가 보이지 않는다", async () => {});
it("branch_exists를 입력 아래에 보인다", async () => {});
// switchBranch.test.ts
it("본문을 고치던 중이면 먼저 묻고, 취소하면 바꾸지 않는다", async () => {});
it("그 브랜치에 없는 묶음의 탭을 닫고 있는 탭은 다시 읽는다", async () => {});
it("다른 저장소의 탭은 건드리지 않는다", async () => {});
it("바꾼 뒤 실행 취소 표시가 새 브랜치의 것이다", async () => {});
// ToolStrip 테스트
it.each([
  ["연동되지 않음", ["repo.savePoint", "repo.firstPublish"]],
  ["내 저장소의 기본 브랜치", ["repo.publish"]],
  ["내 브랜치", ["repo.publish", "proposal.send"]],
  ["읽기만 되는 브랜치", ["branch.new"]],
])("%s", (_name, ids) => {});
// refreshEffects 테스트
it("보던 브랜치가 지워졌다는 알림을 띄우고 탭을 다시 읽는다", async () => {});
```

- [ ] **Step 2: 실패를 확인한다** — Run: `npm --prefix app test -- treeModel Tree BranchMenu NewBranchDialog switchBranch ToolStrip refreshEffects`.
- [ ] **Step 3: 구현한다.** 모양은 지금 화면의 방향(바탕 설계 8.5절)을 따른다. 메뉴는 지금 있는 `ContextMenu`의 모양과 키 처리를 따른다.
- [ ] **Step 4: 통과를 확인한다** — Run: 위 명령 → 통과.
- [ ] **Step 5: 커밋** — `feat(app): 저장소를 한 목록으로 보여 주고 브랜치를 만들고 바꾼다`

---

### Task 16: 화면 — 브랜치 게시, 제안 보내기, 보낸 제안, 가져오기

**Files:**
- Create: `app/src/publish/CopyConsent.tsx`, `app/src/proposal/ProposalChip.tsx`
- Modify: `app/src/publish/PublishDialog.tsx`, `app/src/proposal/SendProposalDialog.tsx`, `app/src/proposal/SentPanel.tsx`, `app/src/state/sent.ts`, `app/src/shell/StatusBar.tsx`, `app/src/shell/ToolStrip.tsx`, `app/src/actions/registry.ts`, `app/src/state/refreshEffects.ts`, `app/src/i18n/ko.ts`, 그 파일들의 테스트

**Interfaces:**
- Consumes: 작업 13, 15.
- Produces: `CopyConsent`(확인을 누르면 `onAgree()`), `ProposalChip({ proposal }: { proposal: BranchProposal })`.

- 게시 창: 제목에 브랜치 이름과 올라갈 곳을 적는다("이 저장소에 게시" / "내 사본에 게시"). `publish(key, message, false)`가 `copy_needed`면 같은 창 안에서 `CopyConsent`로 바꾼다: "내 계정에 이 저장소의 사본이 공개로 만들어집니다." 동의하면 `publish(key, message, true)`. `copy_not_ready`면 "사본을 준비하는 중입니다. 잠시 뒤 다시 게시해 주세요."
- 올리기가 거절되면(`push_declined`) GitHub가 준 이유를 보여 주고, 기본 브랜치였으면 "변경을 새 브랜치로 옮기기" 단추를 단다.
- 제안 보내기 창: `proposalPreview(key)`로 채운다. 위에서부터 "먼저 게시할 변경"(`publish`가 있을 때), "기본 브랜치와의 차이"(`diff`), 메시지 입력(첫 줄이 제목). `behind > 0`이면 "기본 브랜치보다 {n}번 뒤처져 있습니다"와 "기본 브랜치의 변경 가져오기" 단추. 차이가 비었으면 보내기 단추를 끄고 "기본 브랜치와 차이가 없습니다". `copy_needed`는 게시 창과 같다.
- 도구 막대: 지금 브랜치에 기다리는 제안이 있으면 "제안 보내기" 자리에 `ProposalChip`("제안 기다리는 중")을 보여 주고, 누르면 그 제안의 메뉴(GitHub에서 보기, 제안 거두기)가 열린다. 받아들여졌거나 받아들여지지 않았거나 거둔 브랜치는 "제안 보내기"가 다시 보이고, 옆에 마지막 결과와 답변을 볼 수 있다.
- "제안 거두기": 확인("제안을 거둡니다. 브랜치와 그 내용은 남습니다.") 뒤 `withdrawProposal`.
- 보낸 제안 패널: 이 서랍의 `sentProposals()`. 줄마다 저장소, 브랜치, 제목, 상태, 답변(있으면), 기다리는 것은 "기본 브랜치와 겹치는 항목 {n}건"(`sentOverlap`). 줄을 누르면 그 저장소를 고르고 그 브랜치로 바꾼다(`switchBranch`).
- 앱을 켠 뒤(세션을 읽은 뒤)와 서랍이 바뀐 뒤 `checkSent()`를 한 번 부른다.
- 결과 알림: `checkSent`와 새로고침 뒤 새로 결과가 나온 것마다 한 번 "제안이 받아들여졌습니다: {title}" / "제안이 받아들여지지 않았습니다: {title}"(답변이 있으면 함께).
- `branch.bring`: `bringDefault(key)` 뒤 "기본 브랜치의 변경을 가져왔습니다"(`conflicts`가 있으면 "겹친 항목 {n}건은 기본값으로 합쳤습니다"와 목록), `changed`가 거짓이면 "가져올 변경이 없습니다".

- [ ] **Step 1: 실패하는 테스트를 쓴다**

```ts
// PublishDialog 테스트
it("내 브랜치는 올라갈 곳을 내 사본으로 적는다", async () => {});
it("copy_needed면 동의를 받고 allowCopy로 다시 게시한다", async () => { /* publish 호출: [k, m, false], [k, m, true] */ });
it("동의하지 않으면 다시 부르지 않는다", async () => {});
it("push_declined의 이유를 보여 주고 기본 브랜치면 옮기기를 권한다", async () => {});
// SendProposalDialog 테스트
it("먼저 게시할 변경과 기본 브랜치와의 차이를 따로 보여 준다", async () => {});
it("차이가 없으면 보낼 수 없다", async () => {});
it("뒤처져 있으면 가져오기를 권한다", async () => {});
it("보낸 뒤 브랜치에 기다리는 중이 보인다", async () => {});
// ToolStrip 테스트
it("기다리는 제안이 있으면 제안 보내기 대신 상태를 보여 준다", () => {});
// SentPanel 테스트
it("줄을 누르면 그 저장소의 그 브랜치로 간다", async () => {});
it("받아들여지지 않은 제안의 답변을 보여 준다", async () => {});
it("제안을 거두면 상태가 거둠으로 바뀐다", async () => {});
// sent 스토어 테스트
it("새로 나온 결과마다 알림을 한 번만 띄운다", async () => {});
it("서랍이 바뀌면 비우고 다시 읽는다", async () => {});
```

- [ ] **Step 2: 실패를 확인한다** — Run: `npm --prefix app test -- PublishDialog SendProposalDialog SentPanel sent ToolStrip`.
- [ ] **Step 3: 구현한다.**
- [ ] **Step 4: 통과를 확인한다** — Run: 위 명령 → 통과.
- [ ] **Step 5: 커밋** — `feat(app): 브랜치를 게시하고 제안을 보내고 거둔다`

---

### Task 17: 화면 — 받은 제안과 검토 탭

**Files:**
- Create: `app/src/state/inbox.ts`, `app/src/state/review.ts`, `app/src/state/review.test.ts`, `app/src/proposal/InboxPanel.tsx`, `app/src/proposal/InboxPanel.test.tsx`, `app/src/review/ReviewTab.tsx`, `app/src/review/ReviewTab.test.tsx`, `app/src/review/ChangeGroups.tsx`, `app/src/review/BeforeAfter.tsx`, `app/src/review/ReviewSide.tsx`, `app/src/review/ReviewSide.test.tsx`, `app/src/review/Overlaps.tsx`
- Modify: `app/src/nav/Tree.tsx`(`OpenTarget`), `app/src/state/tabs.ts`, `app/src/state/persist.ts`, `app/src/bench/Bench.tsx`, `app/src/bench/tabTitle.ts`, `app/src/side/Properties.tsx`, `app/src/actions/registry.ts`, `app/src/actions/DialogHost.tsx`, `app/src/i18n/ko.ts`

**Interfaces:**
- Consumes: 작업 13~16.
- Produces:

```ts
// nav/Tree.tsx
export type OpenTarget = /* 지금 있는 것 */ | { kind: "review"; repoKey: string; id: string };   // id는 제안 번호의 문자열
// state/review.ts
export interface ReviewEntry {
  view: ReviewView | null; error: AppError | null;
  choices: Choice[];
  groups: Record<string, ChangeView[] | undefined>;      // 펼친 무리만
  selected: { group: string; change: ChangeView } | null;
  item: ItemAt | null;
  reply: string;
  busy: "accept" | "decline" | null;
  closed: boolean;                                        // 다른 사람이 이미 처리했다
}
export interface ReviewState {
  byId: Record<string, ReviewEntry | undefined>;          // 키는 `${repoKey}#${number}`
  open(key: string, number: number): Promise<void>;       // reviewOpen
  expand(key: string, number: number, group: string): Promise<void>;
  select(key: string, number: number, group: string, change: ChangeView): Promise<void>;
  choose(key: string, number: number, at: ChoiceKey, resolution: string): Promise<void>;  // review를 다시 부르고 펼친 무리와 고른 항목을 다시 읽는다
  setReply(key: string, number: number, reply: string): void;
  accept(key: string, number: number): Promise<void>;
  decline(key: string, number: number): Promise<void>;
}
```

- 받은 제안 목록(`InboxPanel`): 저장소 줄의 배지나 `proposal.inbox` 동작으로 연다. `inbox(key)`의 줄마다 제목, 보낸 사람, 보낸 날, "내가 보낸 제안"(`mine`). `unreadable`인 줄은 "앱에서 검토할 수 없는 제안"으로 보이고 "GitHub에서 보기"만 된다. 줄을 누르면 검토 탭을 고정 탭으로 연다.
- 검토 탭(`ReviewTab`, 개정 9.3절의 배치): 머리에 보낸 사람, 날짜, "변경 {total}건". 왼쪽 `ChangeGroups`는 `groups`를 폴더 경로로 묶어 접힌 채 보여 주고(무리마다 건수), 펼칠 때 `expand`로 그 무리만 읽는다. 맨 위에 "겹친 것 ({n})"을 따로 둔다(`Overlaps`: 한 건마다 `options`를 고르는 단추, 지금 고른 것 표시). 가운데 `BeforeAfter`는 고른 변경의 전과 후를 `AaPlate` 둘로 나란히 보여 준다(없는 쪽은 "없음").
- 오른쪽(`ReviewSide`, 검토 탭이 활성일 때 속성 패널 자리에): 제안 메시지, 답변 입력(선택), [거절] [수락], 수락 단추 아래 "둘 다 남기는 항목 {n}건"(`conflicts` 가운데 `resolution === "keep_both"`).
- 수락: `acceptProposal(key, number, view.head, seen = view.conflicts의 키, choices, reply)`. 성공하면 탭을 닫고 "제안을 수락했습니다"(`replyFailed`면 "답변은 남기지 못했습니다"를 덧붙인다), 그 저장소의 목록과 `branches`, `inbox`, `sent`를 다시 읽는다.
- 거절: 확인 없이 `declineProposal(key, number, reply)`. 성공하면 탭을 닫고 "제안을 거절했습니다".
- 오류:
  - `proposal_changed` → `open`을 다시 하고(고른 선택은 키가 같은 것만 남긴다) "제안의 내용이 바뀌었습니다. 다시 확인해 주세요."
  - `review_changed` → `open`을 다시 하고 "그 사이 기본 브랜치가 바뀌어 겹친 항목이 생겼습니다. 다시 확인해 주세요."
  - `proposal_closed` → `closed`로 두고 두 단추를 끈다. "이미 처리된 제안입니다."
  - `push_declined` → "이 저장소는 직접 올리기가 막혀 있어 앱에서 수락할 수 없습니다."와 이유, "GitHub에서 보기".
  - `not_aa_repo`, `needs_app_update`(여는 중) → 탭에 "앱에서 검토할 수 없는 제안"과 "GitHub에서 보기".
- `inbox`를 다시 읽었을 때 열려 있는 검토 탭의 제안이 목록에 없으면 그 탭을 `closed`로 둔다(다른 사람이 처리했다).
- 검토 탭은 `view.json`의 고정 탭에 저장하지 않는다(`point`, `versions`와 같다). 브랜치를 바꿔도 닫지 않는다.

- [ ] **Step 1: 실패하는 테스트를 쓴다**

```ts
// InboxPanel.test.tsx
it("제목, 보낸 사람, 날짜와 내가 보낸 제안 표시를 보여 준다", async () => {});
it("검토할 수 없는 제안은 GitHub로만 열린다", async () => {});
it("줄을 누르면 검토 탭이 고정 탭으로 열린다", async () => {});
// review.test.ts
it("무리는 펼칠 때만 읽는다", async () => { /* open 뒤 reviewChanges 호출 0번, expand 뒤 1번 */ });
it("선택을 바꾸면 review를 다시 부르고 고른 항목의 후가 바뀐다", async () => {});
it("수락은 본 겹침의 키와 고른 선택과 head를 넘긴다", async () => {});
it("proposal_changed면 다시 읽고 같은 키의 선택만 남긴다", async () => {});
it("proposal_closed면 닫힌 것으로 두고 단추를 끈다", async () => {});
it("수락하는 동안 두 번째 수락은 무시한다", async () => {});
it("받은 제안 목록에서 빠진 제안의 검토 탭은 닫힌 것으로 바뀐다", async () => {});
// ReviewTab.test.tsx
it("변경 수천 건이어도 처음에는 무리의 줄만 그린다", async () => { /* groups 300개 → 변경 줄 0개 */ });
it("변경을 고르면 전과 후를 나란히 보여 준다", async () => {});
it("더해진 항목은 전이 없음이다", async () => {});
it("겹친 것을 따로 모아 보여 주고 기본값이 골라져 있다", async () => {});
// ReviewSide.test.tsx
it("둘 다 남기는 항목의 수를 수락 단추 아래에 적는다", async () => {});
it("push_declined면 막혀 있다는 안내와 GitHub 링크를 보여 준다", async () => {});
it("답변을 적어 거절하면 declineProposal에 넘긴다", async () => {});
// persist 테스트에 더한다
it("검토 탭은 저장하지 않는다", () => {});
```

- [ ] **Step 2: 실패를 확인한다** — Run: `npm --prefix app test -- InboxPanel review ReviewTab ReviewSide persist`.
- [ ] **Step 3: 구현한다.** `ChangeGroups`의 펼친 무리가 200줄을 넘으면 보이는 줄만 그린다(지금 `BundleTab`이 쓰는 방식).
- [ ] **Step 4: 통과를 확인한다** — Run: `npm --prefix app test` → 전부 통과. `npm --prefix app run build` → 성공(타입 오류 없음).
- [ ] **Step 5: 커밋** — `feat(app): 받은 제안을 가운데 탭에서 검토하고 수락하거나 거절한다`

---

### Task 18: 재기, 가짜 backend로 훑어보기, 문서

**Files:**
- Modify: `crates/aa-app/tests/scale.rs`, `docs/poc-findings.md`, 이 계획 문서(끝에 "실행하며 바뀐 것", "알고 남겨 둔 것", "잰 것")

- [ ] **Step 1: 재는 테스트를 더한다** (`#[ignore]`, 지금 `scale.rs`의 방식)

```rust
#[test] #[ignore] fn switch_branch_at_100k_stays_under_two_seconds() {
    // AA 10만 개(묶음 1000개)인 내 저장소. 브랜치 "주제"는 묶음 50개가 다르다.
    // switch_branch(main → 주제), (주제 → main) 각각의 시간 < 2초. 잰 값을 출력한다.
}
#[test] #[ignore] fn review_of_large_proposal_at_100k() {
    // 묶음 300개를 고친 제안의 fetch_incoming 뒤 review 시간과 accept 시간을 출력한다(한도는 두지 않는다).
}
```

- [ ] **Step 2: 잰다** — Run: `cargo test -p aa-app --release --test scale -- --ignored --nocapture switch_branch review_of_large`. 2초를 넘으면 색인 갈아 끼우기(`Index::sync`)가 바뀐 묶음만 다시 쓰는지 확인하고 고친다.
- [ ] **Step 3: 전체를 확인한다** — Run: `cargo test --workspace`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo fmt --check`, `npm --prefix app test`, `npm --prefix app run build` → 모두 통과.
- [ ] **Step 4: 가짜 backend로 화면을 훑는다.** `.claude/launch.json`의 `app`으로 띄워 다음을 차례로 해 보고 콘솔 오류가 없는지 본다: 로그인 → 옮기기 물음 → 브랜치 메뉴 → 새 브랜치 → 고치기 → 게시(사본 동의) → 제안 보내기 → 보낸 제안 → 받은 제안 → 검토 탭에서 겹친 것 고르기 → 수락 → 로그아웃(남겨 두기) → 다시 로그인.
- [ ] **Step 5: 문서를 쓴다.** `docs/poc-findings.md`에 "M1-8에서 잰 것". 이 문서 끝에 실행하며 바뀐 것과 알고 남겨 둔 것.
- [ ] **Step 6: 커밋** — `docs: 계획 M1-8의 실행 기록과 잰 것`

---

## 실행하며 바뀐 것

계획과 다르게 정했거나, 계획에 없던 것을 더한 것이다.

1. **"게시된 모습으로 되돌리기"는 지금 브랜치의 게시하지 않은 변경을 모두 버린다.** 새 `Library::discard_changes(key)`(명령 `discard_changes`)다. 초안과 가져온 기본 브랜치를 함께 지우고, 원격이 통째로 바뀌어 읽기만 되는 내 브랜치에서도 된다. 계획은 이것을 `restore(Saved { target: Repo })`에 맞췄는데, 그것은 저장소 줄(제목)만 되돌린다. 화면은 저장소 메뉴와 변경 목록에서 확인을 받고 부른다.
2. **시작하기는 기본 브랜치의 실제 이름에 올린다.** 기본 브랜치가 main이 아니어도 `NotAaRepo`로 막지 않는다. 빈 저장소에서 시작하기는 주인이거나 쓸 권한이 확인된(`can_push == Some(true)`) 사람만 한다.
3. **형식이 이 앱보다 새 브랜치는 `ReadOnly`가 아니라 `NeedsAppUpdate`다**(편집, 가져오기). 지금 브랜치의 `dirty`와 `pending`은 그 브랜치가 읽기만 되어도 초안을 따른다. 통째로 바뀐 브랜치에 남은 변경이 보여야 옮기거나 버릴 수 있다.
4. **브랜치 이름의 검사를 넓혔다.** 새 이름은 heads, origin, fork 말고도 초안·가져온 것·원격에서 본 표시의 ref 이름과 견준다. 바꾸기와 지우기는 목록에 적힌 그대로의 이름만 받는다. 대소문자나 조합형만 다른 이름은 `UnknownBranch`이고, 지우기는 입력을 NFC로 맞춘다. 새로고침이 내 브랜치를 알아볼 때 이 컴퓨터의 이름과 겹치는 것은 조용히 건너뛴다.
5. **사본을 받지 못해도 새로고침은 실패하지 않는다.** 사본이 없어졌으면(404) 기록한 사본을 지우고 사본의 ref를 치운다. 원격이 통째로 바뀌었다는 알림은 같은 원격 끝에 대해 한 번만 낸다.
6. **게시 미리보기는 사본이 없어도 `CopyNeeded`를 내지 않는다.** 올라갈 변경만 보여 주고(`PublishPreview.publishes`), 사본 만들기의 동의는 게시가 묻는다. `PublishOutcome`에 `branch`와 `place`가 생겼다.
7. **보낸 제안의 차이는 브랜치가 기본 브랜치에서 갈라진 지점부터 센다**(GitHub가 보여 주는 방식). 기본 브랜치가 앞서 가도 그 변경이 지운 것으로 보이지 않는다. 앞선 것은 `behind`가 알린다. 원격이 통째로 바뀐 브랜치로 보내려 하면 `RemoteReplaced`다.
8. **받은 제안.** 원격에 그 제안이 없으면 받기가 `ProposalClosed`다. 받은 제안 목록을 바꿔도 같은 번호·같은 끝에 적어 둔 "앱에서 읽을 수 없음"은 남는다. 수락이 올라간 뒤의 로컬 단계(원격 ref 맞추기, 기본 브랜치 옮기기, 색인, 목록에서 빼기)가 실패해도 오류를 내지 않는다. 다시 누르면 합친 커밋이 하나 더 생기기 때문이다. 남은 것은 다음 새로고침이 맞춘다. 주인이 아닌 협업자의 수락은 `WrongAccount`를 보지 않는다.
9. **가져오기.** 기본 브랜치가 비어 있으면 오류 없이 "바뀐 것 없음"이다. 실행 취소의 한 단계는 초안과 가져온 것을 함께 기억한다.
10. **서랍 합치기**(로그인 전 → 계정)는 `refs/heads/*`와 그 초안만 옮기고, 이름을 바꿔 넣은 브랜치만 알린다.
11. **셸.** 사본을 기다리는 도구(`CopyWait`, `InFlight` 등)는 `copy.rs`로 옮겼다. 권한 다시 확인은 저장소마다 10분 간격이고, 앱을 켠 뒤 처음과 서랍이 바뀐 뒤 처음, 사람이 누른 새로고침은 간격을 보지 않는다. 같은 확인에서 내 사본도 찾는다. 내 계정에 이름이 같은데 이 저장소의 사본이 아닌 저장소가 있으면 새 오류 `CopyNameTaken`(`copy_name_taken`)으로 거절하고, 이름을 바꾸거나 지운 뒤 다시 하라고 안내한다. 게시, 보내기, 수락, 거절은 한 저장소에서 서로를 `Busy`로 막는다. 로그아웃은 키체인을 먼저 비우고 서랍을 바꾼다. 거둘 기록이 없는 제안을 거두면 `ProposalClosed`다. 권한이 없는 저장소의 받은 제안 확인은 남아 있던 목록을 비운다.
12. **화면.** 저장 지점과 게시 단추의 규칙은 `ToolStrip`이 아니라 그 단추가 있는 `OptionsBar`에 있다. 본문을 고치던 편집기가 열려 있을 때 브랜치를 바꾸면 고친 글을 남길지 먼저 묻는다(남기지 않으면 버린다). 새 브랜치의 이름 오류는 입력 아래에, 바꾸기의 실패는 알림으로 보인다. 결과 알림이 여럿이면 " / "로 이어 한 번에 보인다. 사본 동의 단계의 단추는 "사본 만들고 게시", "사본 만들고 보내기"다.
13. **검토 탭.** 받은 제안은 저장소 줄의 배지, 저장소 메뉴의 "받은 제안…", 저장소 줄에서 I 키로 연다. 고른 해결은 사람이 고른 것만 보내고(나머지는 기본값), 수락의 `seen`은 지금 보이는 겹침 전부다. 해결을 고르고 그 결과가 오기 전에는 수락 단추와 겹친 것의 단추가 꺼지고, 보내지 못하면 고르기 전으로 돌아간다. 늦게 온 항목의 전과 후는 버린다. 검토 탭은 브랜치를 바꿔도 닫히지 않는다.

## 알고 남겨 둔 것

- 원격의 브랜치 목록 읽기와 받기가 서로 다른 연결이라 그 사이에 바뀐 것을 놓칠 수 있다. 앞선 커밋 수(`ahead`)는 끝까지 센다. 받기가 실패해도 이미 치운 ref는 돌아오지 않는다(다음 새로고침이 다시 맞춘다).
- 제안의 마지막 답변은 처음 100개의 댓글에서만 찾는다. 댓글이 아주 긴 제안에서는 답변을 놓칠 수 있다.
- 저장소 목록은 부를 때마다 저장소마다 게시하지 않은 변경을 세고, 세지 못하면 0으로 보인다.
- 저장소가 없어졌는지를 git2 오류 문구로 알아본다.
- 가져오기로 합친 결과가 바탕과 같아도 가져온 것을 적고 "바뀜"이라고 한다. 다음 게시나 저장 지점이 기본 브랜치를 둘째 부모로 적는다. 가져온 것이 이미 첫 부모의 조상이어도 둘째 부모로 넣어, 쓸모없는 합침 커밋이 생길 수 있다.
- 검토 탭의 무리 펼치기와 항목 하나 보기는 부를 때마다 합치기를 다시 한다. 아주 큰 제안에서 느릴 수 있다.
- 서랍 합치기는 원격에서 본 표시와 가져온 것을 옮기지 않는다(로그인 전 서랍에서는 남의 기본 브랜치를 고칠 수 없어 잃는 변경은 없다). 같은 서랍인지는 경로를 그대로 견준다. 폴더를 복사할 때 심볼릭 링크를 따라간다.
- 서랍을 바꾼 뒤 계정을 읽지 못하면 로그인과 `view`가 바꾸기를 마친 뒤에 오류를 낸다. 로그아웃 도중에 부른 `view`는 계정 서랍을 "만료됨"으로 보일 수 있고, 백엔드는 다음 계정 호출(`account`, 로그인, 로그아웃)까지 그 계정 서랍에 머문다. 잠깐 보이고 마는 것이 아니다.
- 명령은 서랍의 세대(`epoch`)를 들고 오지 않는다. 화면이 옛 서랍에서 보낸 명령이 서랍을 바꾼 뒤에 닿으면 새 서랍의 같은 키에 적용된다(화면은 서랍이 바뀌면 그 뒤의 결과를 버린다).
- 올리는 중 표시(`InFlight`)는 서랍 없이 저장소 키로만 센다. 옛 서랍에서 올리는 동안에는 새 서랍의 같은 키도 올리는 중으로 본다. `copy.rs`의 `InFlight` 설명은 서랍이 하나이던 때의 것이다.
- 내가 가진 저장소의 기본 브랜치가 원격에서 통째로 바뀌면 그 저장소의 새로고침 전체가 오류로 멈춘다(다른 브랜치도 맞추지 않는다).
- 열린 제안 목록은 첫 쪽 100개만 읽는다. 열린 제안이 100개를 넘는 저장소에서는 나머지를 받은 제안으로 보이지 않고, 보낸 제안의 결과도 놓칠 수 있다.
- 기록한 사본이 404면 다른 이름으로 찾아보지 않고 기록을 지운다. 권한 다시 확인의 간격은 저장소 키로만 세어, 옛 서랍의 확인이 새 서랍의 첫 확인을 먹을 수 있다. 사본 요청이 401이면 그 저장소는 10분 동안 다시 확인하지 않는다.
- 연동되지 않은 저장소에도 보낸 제안의 기록을 적을 수 있다(그런 길은 화면에 없다).
- 받은 제안 배지는 탭으로 가지 않는다. 키보드로는 저장소 줄의 I나 저장소 메뉴를 쓴다. 검토 탭이 활성이 될 때 오른쪽 패널을 열지만, 그 뒤 사람이 닫으면 수락 단추가 보이지 않는다.
- 가짜 backend: 로그인 전 저장소를 옮길 때 사본 번호를 그대로 복사하고, 검사 순서가 셸과 조금 다르다. `mock.ts`는 큰 클로저 하나다.
- 시험: 처음 게시와 브랜치의 관계 시험이 약하다. `ReviewChanged` 시험은 이 컴퓨터의 ref가 그대로인지 보지 않는다. 가져오기에 `RemoteReplaced`와 연동되지 않은 저장소의 시험이 없다. 셸에 거의 같은 시험 환경이 셋 있고, `rest.rs`의 소스 검사 시험은 깨지기 쉽다. 보내기 창의 "받아들여졌고 뒤처진 브랜치" 시험은 기록을 직접 넣는다. 게시가 거절되는 시험은 읽기만 되는 ref로 거절을 만들어, 원격 저장소의 훅이 실제로 거절하는 경우는 지나가지 않는다.

## 잰 것

- `cargo test --workspace`: 915개 통과, 0개 실패, 13개 건너뜀
- `cargo clippy --workspace --all-targets -- -D warnings`: 깨끗함
- `cargo fmt --check`: 통과
- `npm --prefix app test`: 87개 파일, 1322개 통과
- `npm --prefix app run build`: 통과. `tsc --noEmit`: 오류 없음
- 브랜치 바꾸기(AA 100,000개, 묶음 50개가 다름, 릴리스 빌드): main → 주제 67 ms, 주제 → main 56 ms (한계 2초)
- 받은 제안(AA 100,000개, 묶음 300개를 고친 제안, 릴리스 빌드): 받기 4 ms, 검토 175 ms, 수락 456 ms (한계 없음)

실제 GitHub와 실제 앱으로는 아무것도 확인하지 않았다. 아래 목록이 그 확인이다.

## 실제 앱에서 사람이 확인할 것 (계획 밖)

자동 테스트는 실제 GitHub를 쓰지 않는다. 다 만든 뒤 소유자가 계정 둘로 확인한다.

1. 로그인하지 않고 공개 저장소를 등록하고 브랜치를 만들어 고친 뒤 로그인 → 옮기기 → 게시하면 내 계정에 사본이 생기고 그 브랜치가 올라간다.
2. 그 브랜치로 제안을 보내면 GitHub에 제안이 하나 열린다. 고쳐서 다시 게시하면 같은 제안의 내용이 바뀐다.
3. 다른 계정(그 저장소의 주인)으로 로그인하면 서랍이 바뀌고, 그 저장소에 받은 제안 배지가 보인다. 배지를 누르거나 저장소 줄에서 I를 누르면 받은 제안이 열린다. 검토 탭에서 수락하면 GitHub가 그 제안을 합쳐진 것으로 표시하고 답변이 남는다.
4. 처음 계정으로 돌아오면 브랜치에 "받아들여짐"과 답변이 보인다.
5. 조직 저장소(쓸 권한 있음): 기본 브랜치는 읽기만 되고, 브랜치는 내 사본에 올라가고, 내가 보낸 제안을 내가 수락할 수 있다.
6. 기본 브랜치에 직접 올리기를 막은 저장소에서 수락하면 막혀 있다는 안내가 나온다.
7. 로그아웃하며 지우기를 고르면 그 계정의 서랍이 사라지고 GitHub의 것은 남는다. 다시 로그인해 저장소를 등록하면 올려 둔 브랜치가 내 브랜치로 돌아온다.
8. 내 계정에 원본과 이름이 같은데 사본이 아닌 저장소가 있으면, 게시나 보내기가 사본을 만들지 않고 이름을 바꾸거나 지운 뒤 다시 하라는 안내로 멈춘다.
9. GitHub에서 내 브랜치를 다른 내용으로 바꿔 올리면(통째로 바뀜) 그 브랜치는 읽기만 된다. "게시된 모습으로 되돌리기"는 그 브랜치의 게시하지 않은 변경을 모두 버리고, 변경을 새 브랜치로 옮기기도 된다.
