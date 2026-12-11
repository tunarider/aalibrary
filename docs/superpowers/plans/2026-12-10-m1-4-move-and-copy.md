# AA 서고 M1-4 옮기기와 복사 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 폴더, 묶음, AA를 끌어 놓기와 앱 안의 복사·잘라내기·붙여넣기로 옮기고 복사하며, 구독한 저장소의 것을 내 저장소에 담을 수 있게 한다. 인터넷은 쓰지 않는다.

**Architecture:** 같은 저장소 안의 이동은 M1-3이 만든 `MoveFolder`, `MoveBundle`, `MoveEntries`를 그대로 쓴다. 새로 만드는 백엔드 동작은 복사 하나(`Library::copy`)이고, 받는 저장소의 초안에 커밋 하나로 들어가 실행 취소 한 단계가 된다. 화면은 "무엇을(`Carry`) 어디에(`Spot`) 어떤 방식으로" 놓는지에서 할 일(`Plan`)을 정하는 순수 함수 하나를 두고, 끌어 놓기와 붙여넣기와 담기 대화상자가 모두 그 함수를 쓴다.

**Tech Stack:** 기존 크레이트와 화면 그대로. 새 의존성은 없다. 끌어 놓기는 포인터 이벤트로 직접 만든다.

**Spec:** `docs/superpowers/specs/2026-12-09-aa-library-design.md` (5.6절의 ID, 7.2.1절 담기, 8.2.1절의 순서 바꾸기와 옮기기, 8.4절 전부, 8.5절의 "탭이 가리키는 것이 바뀔 때"와 단축키). 앞 계획이 남긴 것: `docs/superpowers/plans/2026-12-09-m1-3-local-repo-and-editing.md`의 "실행하며 바뀐 것".

## 이 계획의 범위

M1-3의 머리말에서 "계획 4"라 부른 것(옮기기와 가져오기)은 서로 기대지 않는 세 덩어리(옮기기와 복사, MLT, 이력)여서 둘로 나눴다. M1의 계획은 이제 여덟이다.

1. 형식 보강, 병합 엔진, 색인 (끝남)
2. 구독해서 보기 (끝남)
3. 이 컴퓨터의 저장소와 편집 (끝남)
4. **옮기기와 복사 (이 계획)**
5. MLT와 이력: MLT 가져오기와 내보내기, 이력 화면, AA 하나 되돌리기, 지운 것 되살리기, 변경 하나를 저장된 모습으로 되돌리기
6. 로그인과 게시
7. 관리하는 저장소와 제안, 검토
8. 배포와 자동 업데이트

나눈 이유: 셋을 한 계획에 넣으면 작업이 13개쯤 되어 M1-3(10개)보다 크다. 옮기기와 복사는 M1-3의 편집 위에 바로 얹히고, 끝나면 "구독한 것을 내 저장소에 담아 정리한다"를 직접 써 볼 수 있다. MLT와 이력은 이 계획의 어떤 것에도 기대지 않는다.

이 계획에서 만들지 않는 것: MLT, 이력 화면, 되돌리기, 여러 개를 한꺼번에 고르기, 운영체제 클립보드로 항목 내보내기, 파일을 창에 끌어다 놓기, 탭 위에 끌어다 놓기, 로그인과 게시.

## 이 계획에서 정한 것

설계가 "제안"으로 남겼거나 말하지 않은 것이다. 검토할 때 이 목록을 먼저 본다.

1. **한 번에 하나만 옮기거나 복사한다.** 지금 화면은 하나만 고를 수 있다. 백엔드는 AA 여러 개를 받게 만들어 두고(`ids`), 여러 개 고르기는 나중에 화면만 더한다.
2. **끌어 놓기는 포인터 이벤트로 만든다.** 웹의 기본 끌어 놓기(HTML5 drag and drop)는 쓰지 않는다. Windows 웹뷰에서 Tauri의 파일 놓기 처리와 부딪히고, 가상 스크롤과 시험에서 다루기 어렵다.
3. **설계의 메뉴 항목 "옮기기"와 "담기"는 놓을 곳을 고르는 대화상자 하나다.** 끌어 놓기를 못 쓰는 사람에게도 같은 일을 할 길이 된다. 이름은 "옮기기…"와 "내 저장소에 담기…"다.
4. **복사본의 이름은 화면이 정해 넘긴다.** 놓는 자리에 같은 종류의 같은 이름이 있으면 "이름 사본", 그것도 있으면 "이름 사본 2", "이름 사본 3"…이다. Rust는 문구를 만들지 않는다. AA와 구획은 이름을 바꾸지 않는다.
5. **출처는 구독한 저장소에서 가져올 때만 적는다.** `https://github.com/<owner>/<name>` 형태다. 이 컴퓨터의 저장소에서 복사한 것은 주소가 없으므로 적지 않는다. 이미 출처가 있으면 그대로 둔다. 같은 저장소 안의 복사는 출처를 건드리지 않는다.
6. **저장소를 넘는 잘라내기는 "복사한 뒤 원본에서 지우기" 두 걸음이다.** 받는 쪽과 주는 쪽에 실행 취소가 한 단계씩 생긴다. 복사가 끝난 뒤 지우기가 실패하면 복사본은 남기고 알린다.
7. **잘라낸 것은 붙여 넣을 때까지 원본 자리에 흐리게 남는다.** 붙여 넣기 전에는 아무것도 바뀌지 않는다.
8. **복사한 것은 "어디의 무엇"으로만 기억한다.** 내용을 따로 떠 두지 않는다. 붙여 넣을 때 원본이 사라졌으면 알리고 비운다. 원본이 그 사이에 바뀌었으면 바뀐 내용이 복사된다.
9. **글자를 골라 둔 채 누른 Ctrl+C는 글자 복사다.** 판의 AA 일부를 마우스로 골라 복사하는 보통의 동작을 막지 않는다. 고른 글자가 없을 때만 항목 복사다.
10. **AA 줄에 붙여 넣으면 그 AA 바로 뒤, 끌어다 놓으면 그 AA 바로 앞이다.** 설계 8.4절 그대로다. 둘의 차이는 의도한 것이다.
11. **구획도 끌어서 순서를 바꿀 수 있다.** 묶음 화면에서만 된다. 탐색 패널의 구획 줄은 끌 수 없고 놓는 자리도 아니다.
12. **순서 바꾸기의 키보드 길은 Alt+위, Alt+아래다.** 고른 AA를 한 칸씩 옮긴다.
13. **끄는 손잡이는 판의 이름표다.** 판의 본문은 글자를 고르고 두 번 눌러 고치는 곳이라 끌기와 겹친다. 탐색 패널에서는 줄 전체가 손잡이다.
14. **실행 취소로 사라진 묶음과 폴더의 탭은 닫는다.** 설계 8.5절의 "지우면 탭을 닫는다"를 따른다(M1-3이 남긴 것 1).
15. **형식이 앱보다 새로운 묶음은 복사하지 않는다.** `needs_app_update`로 거절한다. 모르는 필드를 잃을 수 있어서다.

## Global Constraints

- 커밋 작성자: `tunarider <tunarider@tunaground.net>`. 개인 이메일은 커밋, 코드, 문서, 시험 데이터 어디에도 넣지 않는다.
- 응답과 문서는 한국어로 쓴다. 코드의 식별자는 영어, 주석은 한국어로 쓴다.
- 화면에 Git 용어가 드러나지 않는다. 문구 파일에 commit, branch, fork, PR, merge, push, pull, clone, ref, 커밋, 브랜치, 포크, 머지, 푸시, 클론을 쓰지 않는다.
- 화면에 보이는 문구는 `app/src/i18n/ko.ts`에서 키로 가져온다. 이름 뒤의 조사는 `i18n/josa.ts`를 쓴다. 색 값은 `app/src/theme/tokens.css`에만 적는다.
- 색의 뜻: 파랑은 선택과 놓을 자리, 노랑은 저장 지점 이후에 바뀐 것, 빨강은 삭제와 오류. 새 뜻을 만들지 않는다.
- Rust에서 만드는 오류와 결과는 문구가 아니라 코드와 값을 담는다. 화면에 넘기는 값은 `aa-app`의 전용 타입이고 JSON 키는 camelCase다.
- 자동 테스트는 네트워크를 쓰지 않는다.
- 가짜 백엔드(`app/src/api/mock.ts`, `mockEdit.ts`)는 실제 백엔드와 같은 결과를 내야 한다. 화면에 보이는 차이는 결함이다.
- 입력란(input, textarea, contenteditable) 안에서 Ctrl+C, X, V는 글자에 대한 보통의 동작이다(설계 8.5절).
- 복사한 항목은 운영체제 클립보드에 넣지 않는다. "AA 본문 복사"만 운영체제 클립보드를 쓴다.
- 같은 저장소 안의 이동은 ID를 유지한다. 복사는 폴더, 묶음, 항목 모두 새 ID를 받는다(설계 8.4절).
- 태그, `meta_*`, 앱이 모르는 키는 이동과 복사에서 사라지지 않는다.
- 동작은 `actions/registry.ts` 한 곳에 정의하고 메뉴, 우클릭 메뉴, 단축키가 같은 정의를 쓴다.

## Review Focus

설계가 암시하지만 작업의 기본 시험만으로는 빠지기 쉬운 것이다. 각 줄의 시험은 괄호 안의 작업에 넣었다.

1. **판의 글자를 골라 복사한다.** 판에서 AA의 몇 줄을 마우스로 고른 뒤 Ctrl+C를 누르면 고른 글자가 운영체제 클립보드에 들어가고, 앱 안의 복사는 일어나지 않는다. (Task 4)
2. **복사해 둔 것이 사라진다.** 복사하거나 잘라낸 뒤 원본을 지우거나, 실행 취소로 없애거나, 그 저장소의 구독을 해제하고 붙여 넣으면, 안내가 뜨고 담아 둔 것이 비워지며 받는 쪽은 바뀌지 않는다. (Task 1, Task 3)
3. **큰 것을 통째로 담는다.** 묶음 1,000개에 AA 100,000개가 든 폴더를 내 저장소에 복사해도 몇 초 안에 끝나고, 실행 취소 한 번으로 전부 사라진다. (Task 1의 `#[ignore]` 규모 시험)
4. **끌기가 아닌 손짓.** 누르고 움직이지 않으면 전처럼 고르고 열린다. 두 번 누르기는 전처럼 고정하고 고친다. 끌다가 Esc를 누르거나, 창 밖에서 놓거나, 놓을 수 없는 곳에 놓으면 아무것도 바뀌지 않는다. 끈 뒤의 클릭이 놓인 줄을 열지 않는다. (Task 6, Task 7)
5. **끄는 중에 줄이 화면에서 내려간다.** 끌어서 목록 끝으로 가면 목록이 따라 굴러가고, 끌기 시작한 줄이 가상 스크롤에서 내려가도 끌기가 이어져 놓을 수 있다. (Task 6, Task 7)

---

## File Structure

```
crates/aa-app/src/
  copy.rs       CopySource, CopyDest, CopyOutcome, Library::copy                    (Task 1)
  error.rs      + BadDestination                                                    (Task 1)
app/src-tauri/src/lib.rs            명령 copy                                        (Task 2)
app/src/
  api/{types,tauri,mock,mockEdit}   copy의 타입과 가짜 구현                           (Task 2)
  transfer/plan.ts                  Carry, Spot, Plan, planTransfer, copyName        (Task 3)
  transfer/run.ts                   Plan을 실제로 돌린다                              (Task 3)
  state/clipboard.ts                복사하거나 잘라낸 것                              (Task 3)
  state/{edits,tabs}.ts             copy, 탭 옮겨 가기, 실행 취소 뒤 탭 닫기          (Task 3)
  actions/registry.ts 등            복사·잘라내기·붙여넣기, 위아래로 옮기기, 메뉴     (Task 4)
  transfer/PlaceDialog.tsx          놓을 곳 고르기(담기, 옮기기)                      (Task 5)
  state/drag.ts, transfer/useDragSource.ts, transfer/DragGhost.tsx                  (Task 6)
  nav/{Tree,treeModel}              탐색 패널의 끌어 놓기                             (Task 6)
  bench/BundleTab.tsx, aa/AaPlate.tsx   묶음 화면의 끌어 놓기, 스크롤 위치 기억       (Task 7)
```

---

### Task 1: 복사 (`aa-app`)

**Files:**
- Create: `crates/aa-app/src/copy.rs`
- Modify: `crates/aa-app/src/{error,edit,lib}.rs` (`edit.rs`는 `Working`과 `fresh_id`, `file_changes`를 `pub(crate)`로 여는 정도)
- Test: `crates/aa-app/tests/copy.rs`, `crates/aa-app/tests/scale.rs`(`#[ignore]`)

**Interfaces:**
- Consumes: M1-3의 `edit` 흐름(`edit_lock`, `working_commit`, `ensure_synced`, `commit_changes`, `set_draft`, `push_history`, `outcome`), `clean_name`.
- Produces:

```rust
#[derive(Deserialize)] #[serde(tag = "kind", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub enum CopySource {
    Folder  { id: String },
    Bundle  { id: String },
    Entries { bundle: String, ids: Vec<String> },
}

#[derive(Deserialize)] #[serde(tag = "kind", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub enum CopyDest {
    /// 폴더나 묶음을 놓을 곳. parent가 None이면 최상위. name이 있으면 복사본 맨 위의 이름으로 쓴다(clean_name을 거친다).
    Folder { parent: Option<String>, name: Option<String> },
    /// 항목을 놓을 곳. before 앞(None이면 맨 끝).
    Bundle { bundle: String, before: Option<String> },
}

#[derive(Serialize)] #[serde(rename_all = "camelCase")]
pub struct IdPair { pub from: String, pub to: String }

#[derive(Serialize)] #[serde(rename_all = "camelCase")]
pub struct CopyOutcome {
    /// 복사본의 맨 위 ID. 폴더나 묶음이면 하나, 항목이면 놓인 순서대로.
    pub created: Vec<String>,
    /// 복사된 묶음의 원래 ID와 새 ID(폴더를 복사하면 그 안의 전부). 항목만 복사했으면 빈다.
    pub bundles: Vec<IdPair>,
    pub changed: bool,
    pub dirty: bool,
    pub can_undo: bool,
    pub can_redo: bool,
}

impl Library {
    /// from_key의 지금 상태(초안 포함)에서 읽어 to_key의 초안에 복사한다. 두 키가 같아도 된다.
    pub fn copy(&self, from_key: &str, source: CopySource, to_key: &str, dest: CopyDest)
        -> Result<CopyOutcome, AppError>;
}
// AppError에 더한다: BadDestination        JSON: {"code":"bad_destination"}
```

정해 둔 동작:

- 받는 저장소가 `Local`이 아니면 `ReadOnly { key: to_key }`. 주는 저장소는 종류를 가리지 않는다.
- 받는 저장소나 주는 저장소의 매니페스트, 복사하려는 묶음, 항목을 받는 묶음 가운데 하나라도 `format`이 `FORMAT`보다 크면 `NeedsAppUpdate`.
- 원본과 놓을 곳의 짝이 맞지 않으면(`Folder`·`Bundle`을 `CopyDest::Bundle`에, `Entries`를 `CopyDest::Folder`에) `BadDestination`.
- 원본이 없으면 `from_key`를 담은 `UnknownFolder`·`UnknownBundle`·`UnknownEntry`. 놓을 곳이 없으면 `to_key`를 담은 같은 오류. `ids` 가운데 하나라도 없으면 아무것도 복사하지 않는다. 빈 `ids`는 `changed: false`.
- 새 ID: 복사되는 폴더, 묶음, 항목(구획 포함) 모두 새 ID를 받는다. 받는 저장소에 이미 있는 ID나 이번 복사에서 이미 뽑은 ID와 겹치면 다시 뽑는다.
- `Folder`: 그 폴더와 아래의 모든 폴더, 그 안의 모든 묶음을 구조 그대로 복사한다. 맨 위 폴더의 `parent`는 `dest.parent`, 나머지는 새 ID끼리 잇는다. 폴더 안의 묶음은 M1-3의 `DeleteFolder`처럼 색인에서 찾는다(주는 저장소의 색인을 먼저 `ensure_synced`).
- `Bundle`: 묶음 메타와 항목 전부를 복사한다. `parent`는 `dest.parent`, `format`은 `FORMAT`.
- `Entries`: 원본 묶음의 순서대로(받은 `ids`의 순서가 아니다) `before` 앞에 넣는다.
- `name`: `Folder`·`Bundle` 원본에서만 쓴다. 다듬은 뒤 비거나 제어 문자가 있으면 `InvalidName`.
- 출처(규칙 5): 두 저장소가 다르고, 주는 저장소가 `Subscription`이고, 복사되는 묶음의 `source`가 없으면 `https://github.com/{owner}/{name}`을 적는다. 폴더 안의 묶음에도 같다. 그 밖에는 `source`를 그대로 옮긴다.
- 태그, `extra`(`meta_*`와 모르는 키)는 폴더, 묶음, 항목 모두 그대로 옮긴다.
- 폴더를 자기 자신이나 자기 아래에 복사해도 된다. 복사는 읽은 시점의 모습만 옮긴다.
- 결과는 받는 저장소의 초안에 커밋 하나, 실행 취소 한 단계다. 받는 저장소의 `edit_lock`을 잡는다. 주는 저장소는 잠그지 않는다(읽은 커밋은 바뀌지 않는다).
- 실패하면 받는 저장소의 초안, 색인, 실행 취소 목록이 그대로다.

- [ ] **Step 1: 실패하는 시험을 쓴다.** 도우미: M1-3 `tests/edit.rs`의 `lib_with_local()`에 더해, `file://` 원격을 구독한 저장소를 만드는 것(`tests/local.rs`의 방식). 결과는 `children`, `bundle`, `items`로 읽는다.

```rust
// copy_bundle_within_repo_gets_new_ids
//   묶음 b(AA 2개, 구획 1개)를 같은 저장소의 폴더 f에 name "基本 사본"으로 복사
//   → created.len() == 1, bundles == [{from: b, to: created[0]}], 새 묶음의 제목 "基本 사본", parentId == f
//   → 항목 3개의 ID가 원본과 하나도 겹치지 않고 종류·제목·본문·순서는 같다. 원본은 그대로다. source는 원본과 같다(None)
// copy_bundle_without_name_keeps_title
// copy_bundle_from_subscription_sets_source
//   구독 "tester/src"의 묶음(source 없음)을 로컬에 복사 → source == "https://github.com/tester/src"
// copy_bundle_keeps_existing_source              원본 source가 "https://example.com/x"면 그대로
// copy_bundle_between_local_repos_has_no_source
// copy_folder_copies_subtree
//   폴더 a 안에 폴더 b, a에 묶음 1개, b에 묶음 2개 → 로컬의 최상위에 복사
//   → 새 폴더 2개(부모 관계 유지, ID 새것), 묶음 3개가 같은 자리에. bundles.len() == 3. 구독에서 왔으면 셋 다 source가 있다
// copy_folder_into_itself_is_allowed             a를 a 안에 복사 → a 아래에 a의 복사본 하나(그 안에 또 복사본은 없다)
// copy_entries_to_end_and_before
//   원본 [x,y,z]에서 ids [z,x] → 받는 묶음 [p,q]의 before q → [p, x', z', q] (원본 순서). created == [x', z']
//   before None → 맨 끝
// copy_entries_into_same_bundle_duplicates       [x,y]에서 x를 before y → [x, x', y]
// copy_entries_includes_sections
// copy_preserves_tags_and_unknown_keys           태그, meta_x, 모르는 키가 든 AA와 묶음 메타를 복사한 뒤 파일을 직접 읽어 본다
// copy_is_one_undo_step                          폴더 복사 뒤 undo 한 번 → 받는 저장소가 복사 전과 같다(dirty == false)
// copy_reads_draft_of_source                     로컬 원본에서 저장 지점 없이 고친 본문이 복사본에 들어 있다
// copy_into_subscription_is_read_only            ReadOnly { key: 받는 쪽 }
// copy_wrong_destination_kind                    Bundle 원본을 CopyDest::Bundle에, Entries를 CopyDest::Folder에 → BadDestination
// copy_unknown_source_and_destination            없는 묶음·폴더·항목, 없는 놓을 곳 → 각 오류의 key가 맞는 쪽 저장소다 (Review Focus 2)
// copy_entries_all_or_nothing                    ids 중 하나가 없으면 받는 묶음이 그대로다
// copy_empty_ids_changes_nothing
// copy_invalid_name                              name "  " / "a\nb" → InvalidName
// copy_newer_format_needs_app_update             원본 묶음, 받는 묶음, 받는 저장소 매니페스트 각각
// failed_copy_leaves_destination_unchanged       실패 뒤 받는 저장소의 작업 커밋 Oid가 그대로다
// copy_json_shape
//   {"kind":"entries","bundle":"b","ids":["x"]}, {"kind":"folder","parent":null,"name":"a 사본"}, {"kind":"bundle","bundle":"b","before":null}
//   CopyOutcome → {"created":[…],"bundles":[{"from":"…","to":"…"}],"changed":true,"dirty":true,"canUndo":true,"canRedo":false}
//
// tests/scale.rs  #[ignore]
//   copy_large_folder: 묶음 1,000개에 AA 100,000개가 든 폴더 하나를 가진 구독 저장소에서 빈 로컬 저장소로 폴더 복사.
//   걸린 시간을 출력하고 10초 미만인지 본다. 이어서 undo 한 번이 1초 미만이고 children(None)이 빈다 (Review Focus 3)
```

- [ ] **Step 2: 실패를 확인한다.** `cargo test -p aa-app --test copy` → 컴파일 오류.
- [ ] **Step 3: 구현한다.** 받는 쪽은 `edit.rs`의 `Working`을 써서 건드린 파일만 쓴다(`folders.jsonl`과 새 묶음 파일, 또는 받는 묶음 하나).
- [ ] **Step 4: 통과를 확인한다.** `cargo test --workspace`, `cargo clippy --workspace -- -D warnings`, 그리고 `cargo test -p aa-app --release --test scale -- --ignored --nocapture copy_large_folder`를 한 번 돌려 두 수치를 보고에 적는다.
- [ ] **Step 5: 커밋한다.** `feat(aa-app): 폴더, 묶음, AA의 복사`

---

### Task 2: 명령과 가짜 백엔드

**Files:**
- Modify: `app/src-tauri/src/lib.rs`, `app/src/api/{types,tauri,mock,mockEdit,errors}.ts`, `app/src/i18n/ko.ts`
- Test: `app/src-tauri/src/lib.rs`의 시험, `app/src/api/mock.test.ts`, `app/src/api/errors.test.ts`

**Interfaces:**
- Consumes: Task 1의 `Library::copy`.
- Produces (`app/src/api/types.ts`):

```ts
export type CopySource =
  | { kind: "folder"; id: string }
  | { kind: "bundle"; id: string }
  | { kind: "entries"; bundle: string; ids: string[] };
export type CopyDest =
  | { kind: "folder"; parent: string | null; name: string | null }
  | { kind: "bundle"; bundle: string; before: string | null };
export interface CopyOutcome {
  created: string[];
  bundles: { from: string; to: string }[];
  changed: boolean; dirty: boolean; canUndo: boolean; canRedo: boolean;
}
// AppError에 더한다: { code: "bad_destination" }
// Api에 더한다:
//   copy(fromKey: string, source: CopySource, toKey: string, dest: CopyDest): Promise<CopyOutcome>;
```

Tauri 명령 이름은 `copy`이고 인자는 `fromKey`, `source`, `toKey`, `dest`다. 기존 명령처럼 `spawn_blocking`으로 부른다.

오류 문구: `bad_destination` "거기에는 놓을 수 없습니다".

가짜 백엔드: Task 1의 "정해 둔 동작"을 그대로 구현한다. 샘플 구독 저장소의 주소로 출처를 만든다. 복사는 받는 저장소의 실행 취소 한 단계다.

- [ ] **Step 1: 실패하는 시험을 쓴다.** `mock.test.ts`에 Task 1의 시험 가운데 다음을 같은 이름으로 옮긴다.

```ts
// copy_bundle_within_repo_gets_new_ids, copy_bundle_from_subscription_sets_source, copy_bundle_keeps_existing_source
// copy_folder_copies_subtree, copy_folder_into_itself_is_allowed
// copy_entries_to_end_and_before, copy_entries_into_same_bundle_duplicates, copy_entries_all_or_nothing
// copy_is_one_undo_step, copy_into_subscription_is_read_only, copy_wrong_destination_kind
// copy_unknown_source_and_destination (오류의 key), copy_invalid_name
// 복사 뒤 pending(받는 쪽).summary가 더한 수를 말한다(묶음 1개에 AA 2개면 bundlesAdded 1, aaAdded 2)
```

`lib.rs`: `copy` 명령이 위 JSON 모양을 받아 `CopyOutcome`을 돌려주는지, 받는 쪽이 구독이면 `{"code":"read_only","key":…}`인지 본다.

- [ ] **Step 2: 실패를 확인한다.** `npm --prefix app test -- mock`, `cargo test -p aa-library-app`
- [ ] **Step 3: 구현한다.**
- [ ] **Step 4: 통과를 확인한다.** `npm --prefix app test`, `npm --prefix app run build`, `cargo test --workspace`.
- [ ] **Step 5: 커밋한다.** `feat(app): 복사 명령과 가짜 백엔드`

---

### Task 3: 무엇을 어디에 놓는가 (`transfer/`), 담아 둔 것, 탭

**Files:**
- Create: `app/src/transfer/plan.ts`, `app/src/transfer/run.ts`, `app/src/state/clipboard.ts`
- Modify: `app/src/state/{edits,tabs}.ts`, `app/src/App.tsx`, `app/src/i18n/ko.ts`
- Test: `app/src/transfer/plan.test.ts`, `app/src/transfer/run.test.ts`, `app/src/state/clipboard.test.ts`, `app/src/state/edits.test.ts`, `app/src/state/tabs.test.ts`

**Interfaces:**
- Consumes: Task 2의 `Api.copy`; M1-3의 `useEdits`, `isEditable`, `useTabs`, `useTreeData.reveal`.
- Produces:

```ts
// transfer/plan.ts
export type Carry =
  | { repoKey: string; kind: "folder" | "bundle"; id: string }
  | { repoKey: string; kind: "entries"; bundleId: string; ids: string[] };
export type Spot =
  | { repoKey: string; kind: "repo" }
  /** path: 최상위부터 이 폴더까지의 폴더 ID(자기 자신 포함) */
  | { repoKey: string; kind: "folder"; id: string; path: string[] }
  /** parentId: 이 묶음이 든 폴더. path: 최상위부터 그 폴더까지 */
  | { repoKey: string; kind: "bundle"; id: string; parentId: string | null; path: string[] }
  /** nextId: 같은 묶음에서 이 항목 바로 다음 항목(마지막이면 null) */
  | { repoKey: string; kind: "entry"; bundleId: string; id: string; nextId: string | null };
/** drag: 끌어 놓기. copy: 복사한 것을 붙여넣기 또는 담기. cut: 잘라낸 것을 붙여넣기 또는 옮기기 */
export type How = "drag" | "copy" | "cut";
export type Plan =
  | { effect: "move"; repoKey: string; op: EditOp }
  | { effect: "copy"; from: string; source: CopySource; to: string; dest: CopyDest; thenDelete: EditOp | null };
export type Refusal = "read_only" | "wrong_place" | "into_itself";
export function planTransfer(carry: Carry, spot: Spot, how: How, repos: RepoInfo[]): Plan | Refusal;
export const isPlan = (p: Plan | Refusal): p is Plan => typeof p !== "string";
/** 같은 이름이 있으면 "이름 사본", "이름 사본 2"… 없으면 name 그대로. suffix는 문구 파일의 "사본" */
export function copyName(name: string, siblings: string[], suffix: string): string;

// transfer/run.ts
/** Plan을 돌린다. 복사본의 이름을 정하고, 끝나면 놓인 것을 탐색 패널에서 드러내 고른다. 실패는 flash로 알리고 다시 던진다 */
export function runTransfer(plan: Plan): Promise<void>;

// state/clipboard.ts
export interface Clip { carry: Carry; cut: boolean }
export interface ClipboardState { clip: Clip | null; copy(c: Carry): void; cut(c: Carry): void; clear(): void }
export function createClipboardStore(): UseBoundStore<StoreApi<ClipboardState>>;
export const useClipboard: ReturnType<typeof createClipboardStore>;
/** 저장소가 목록에서 사라지면 그 저장소의 것을 비운다. App에서 한 번 건다 */
export function clearClipOfRemovedRepos(clipboard: typeof useClipboard, library: typeof useLibrary): () => void;

// state/edits.ts에 더한다
//   copy(fromKey: string, source: CopySource, toKey: string, dest: CopyDest): Promise<CopyOutcome>;
//     받는 저장소의 차례 줄에 넣고, 바뀌었으면 그 저장소의 화면과 pending을 다시 읽는다. 실패는 flash로 알리고 다시 던진다.
// state/tabs.ts에 더한다
//   retarget(from: OpenTarget, to: OpenTarget): void;   탭의 대상을 바꾼다. 자리, 고정 여부, 활성 여부는 그대로. to의 탭이 이미 있으면 from의 탭을 닫는다
```

`planTransfer`의 규칙(설계 8.4절, 이 계획의 규칙 6, 10):

| 든 것 | 놓는 곳 | drag | copy / cut |
|---|---|---|---|
| 폴더, 묶음 | 저장소 | 최상위에 | 최상위에 |
| 폴더, 묶음 | 폴더 | 그 폴더 안에 | 그 폴더 안에 |
| 폴더, 묶음 | 묶음 | `wrong_place` | 그 묶음이 든 폴더에 |
| 폴더, 묶음 | 항목 | `wrong_place` | `wrong_place` |
| 항목 | 묶음 | 맨 끝에 | 맨 끝에 |
| 항목 | 항목 | 그 항목 **앞**에 | 그 항목 **뒤**에(`nextId` 앞) |
| 항목 | 저장소, 폴더 | `wrong_place` | `wrong_place` |

- 받는 저장소가 `isEditable`이 아니면 `read_only`.
- `drag`와 `cut`에서 두 저장소가 같으면 `effect: "move"`이고 `op`는 `move_folder`, `move_bundle`, `move_entries`다. 주는 저장소가 고칠 수 없으면(구독 안에서 끌기) `read_only`.
- `drag`에서 두 저장소가 다르면 `effect: "copy"`, `thenDelete: null`.
- `cut`에서 두 저장소가 다르면 `effect: "copy"`이고 `thenDelete`는 원본을 지우는 편집(`delete_folder`, `delete_bundle`, `delete_entries`)이다. 주는 저장소가 고칠 수 없으면 `read_only`.
- `copy`는 언제나 `effect: "copy"`, `thenDelete: null`이다(같은 저장소여도).
- 폴더를 같은 저장소에서 옮길 때 놓는 폴더의 `path`에 그 폴더가 들어 있으면 `into_itself`. 복사는 막지 않는다.
- `Plan`의 `dest.name`은 언제나 `null`이다. 이름은 `runTransfer`가 채운다.

`runTransfer`의 동작:

- `move`: `useEdits.apply(repoKey, op)`.
- `copy`: 원본이 폴더나 묶음이면 놓을 자리의 같은 종류 이름들을 `api.children(to, parent)`로 읽고 원본의 이름을 읽어 `copyName`으로 `dest.name`을 정한다(겹치지 않으면 `null` 그대로). 그다음 `useEdits.copy`. `thenDelete`가 있으면 이어서 `useEdits.apply(from, thenDelete)`.
- 저장소를 넘는 잘라내기에서 지우기가 실패하면 "복사했지만 원본을 지우지 못했습니다"를 알리고 던지지 않는다(규칙 6).
- 저장소를 넘는 잘라내기가 끝나면 `outcome.bundles`의 짝마다 원본 묶음의 탭을 새 묶음으로 `retarget`한다(설계 8.5절: 탭이 옮겨 간 쪽을 따라간다). 원본을 지울 때 `useEdits.apply`가 탭을 닫으므로, 지우기 전에 옮긴다.
- 끝나면: 놓인 것(폴더·묶음은 `created[0]`, 항목은 옮기거나 복사된 첫 항목)을 고르고, 놓인 폴더를 `useTreeData.reveal`로 펼친다. 상태 막대에 "옮겼습니다" 또는 "복사했습니다"를 띄운다. 바뀐 것이 없으면(`changed: false`) 아무것도 띄우지 않는다.
- 이동으로 열려 있던 탭은 닫히지 않는다(ID가 같다). 탭 이름과 경로는 M1-3의 다시 읽기로 맞춰진다.

실행 취소 뒤의 정리(규칙 14, M1-3이 남긴 것 1): `useEdits`의 `undo`, `redo`가 끝난 뒤, 그 저장소를 가리키는 묶음 탭과 폴더 탭 가운데 대상이 없어진 것(`unknown_bundle`, `unknown_folder`)을 닫는다. 고른 것이 폴더이고 없어졌으면 비운다(AA와 묶음은 M1-3이 이미 한다).

- [ ] **Step 1: 실패하는 시험을 쓴다.**

```ts
// plan.test.ts — 위 표의 칸마다 하나씩, 그리고:
//   같은 저장소 drag: 묶음 → 폴더 = { effect: "move", op: { op: "move_bundle", id, parent } }
//   같은 저장소 drag: 항목 → 항목 = move_entries { from, ids, to, before: spot.id }
//   같은 저장소 cut:  항목 → 항목 = move_entries { before: spot.nextId }
//   다른 저장소 drag: 묶음 → 저장소 = { effect: "copy", dest: { kind: "folder", parent: null, name: null }, thenDelete: null }
//   다른 저장소 cut:  묶음 → 폴더 = copy이고 thenDelete가 { op: "delete_bundle", id }
//   같은 저장소 copy: 폴더 → 저장소 = effect "copy" (move가 아니다)
//   구독 → 구독, 로컬 → 구독 = "read_only".  구독 안에서 drag = "read_only".  구독의 것을 cut해서 로컬에 = "read_only"
//   폴더 a를 a 안의 폴더 b에 drag = "into_itself".  같은 것을 copy로 = Plan
//   needsAppUpdate인 로컬 저장소에 놓기 = "read_only"
// copyName: ("基本", [], "사본") → "基本";  ("基本", ["基本"]) → "基本 사본";  ("基本", ["基本","基本 사본"]) → "基本 사본 2"
//           ("基本", ["基本","基本 사본","基本 사본 2"]) → "基本 사본 3";  ("a", ["A"]) → "a" (대소문자를 가린다)
// run.test.ts (가짜 백엔드)
//   같은 폴더에 묶음을 copy → 새 묶음의 제목이 "… 사본"이고 고른 것이 새 묶음, flash "복사했습니다"
//   다른 저장소로 묶음을 cut(탭이 열려 있다) → 받는 쪽에 묶음이 있고, 주는 쪽에는 없고, 그 탭의 대상이 새 묶음이며 탭 수는 그대로다
//   다른 저장소로 cut인데 지우기가 실패(api.edit이 reject) → 복사본은 남고 flash에 지우지 못했다는 문구, promise는 resolve
//   move에서 changed가 false면 flash가 없다
//   copy가 실패(unknown_bundle)하면 flash에 그 문구, promise는 reject, 받는 쪽 pending이 그대로다 (Review Focus 2)
// clipboard.test.ts
//   copy → clip.cut === false;  cut → true;  clear → null;  새로 copy하면 앞의 것을 덮는다
//   clearClipOfRemovedRepos: 담아 둔 것의 저장소가 repos에서 빠지면 clip이 null (Review Focus 2)
// edits.test.ts
//   copy: 받는 저장소의 version이 오르고 pending이 채워진다. 주는 저장소의 version은 그대로다
//   undo로 만든 묶음이 사라지면 그 묶음의 탭이 닫힌다. redo로 되살아나도 다시 열리지 않는다
//   undo로 고른 폴더가 사라지면 selection이 null
// tabs.test.ts
//   retarget: 고정된 활성 탭의 대상이 바뀌고 자리와 pinned, activeId가 따라간다. to의 탭이 이미 있으면 from의 탭만 닫힌다
```

- [ ] **Step 2~4:** 실패 확인, 구현, `npm --prefix app test`와 `npm --prefix app run build`.
- [ ] **Step 5: 커밋한다.** `feat(app): 옮기기와 복사의 판단, 담아 둔 것, 탭 따라가기`

---

### Task 4: 복사, 잘라내기, 붙여넣기, 위아래로 옮기기

**Files:**
- Modify: `app/src/actions/{registry,useShortcuts,nativeMenu,useActionState}.ts`, `app/src/shell/MenuBar.tsx`, `app/src/nav/{Tree,treeModel}.ts(x)`, `app/src/bench/BundleTab.tsx`, `app/src/i18n/ko.ts`
- Test: `app/src/actions/registry.test.ts`, `app/src/actions/useShortcuts.test.tsx`, `app/src/nav/Tree.test.tsx`, `app/src/bench/BundleTab.test.tsx`, `app/src/nav/treeModel.test.ts`

**Interfaces:**
- Consumes: Task 3의 `planTransfer`, `runTransfer`, `useClipboard`, `Carry`, `Spot`.
- Produces:

```ts
// ActionId에 더한다: "item.copy" | "item.cut" | "item.paste" | "entry.moveUp" | "entry.moveDown"
// actions/registry.ts
/** 대상 줄을 든 것으로. 저장소 줄은 null */
export function carryOf(target: Selection): Carry | null;
/** 대상 줄을 놓는 곳으로. 읽어 둔 트리와 묶음에서 path, parentId, nextId를 채운다. 알 수 없으면 null */
export function spotOf(target: Selection): Spot | null;
// treeModel.ts: folder 줄과 bundle 줄에 path: string[]을 더한다(최상위부터 그 폴더, 또는 그 묶음이 든 폴더까지)
```

| ID | 이름 | 단축키 | 쓸 수 있을 때 | 하는 일 |
|---|---|---|---|---|
| `item.copy` | 복사 | Mod+C | 대상이 폴더, 묶음, AA(어느 저장소든) | `useClipboard.copy`, 상태 막대에 "복사했습니다. 붙여 넣을 곳을 골라 주세요" |
| `item.cut` | 잘라내기 | Mod+X | 대상이 고칠 수 있는 저장소의 폴더, 묶음, AA | `useClipboard.cut` |
| `item.paste` | 붙여넣기 | Mod+V | 담아 둔 것이 있고 `planTransfer(clip.carry, spotOf(대상), clip.cut ? "cut" : "copy")`가 `Plan` | `runTransfer`. 잘라낸 것이었으면 끝난 뒤 비운다 |
| `entry.moveUp` | 위로 옮기기 | Alt+ArrowUp | 대상이 고칠 수 있는 묶음의 AA이고 첫 항목이 아님 | `move_entries`로 앞 항목의 앞에 |
| `entry.moveDown` | 아래로 옮기기 | Alt+ArrowDown | 위와 같고 마지막 항목이 아님 | `move_entries`로 다음 항목의 뒤에 |

정해 둔 동작:

- 다섯 동작은 "편집" 메뉴에 둔다. 우클릭 메뉴(설계 8.4절): AA 줄은 열기, 본문 편집, AA 본문 복사, 복사, 잘라내기, 붙여넣기, 삭제. 폴더와 묶음 줄은 열기, 복사, 잘라내기, 붙여넣기, 새 폴더, 새 묶음, 이름 바꾸기, 삭제. 저장소 줄은 지금 것에 붙여넣기를 더한다. 할 수 없는 항목은 꺼진 채로 보인다. ("옮기기…"와 "내 저장소에 담기…"는 Task 5가 더한다.)
- 키보드의 Mod+C, X, V와 Alt+위아래는 초점이 탐색 트리나 묶음 화면의 판에 있을 때만 동작한다(M1-3의 Delete와 같은 `SCOPED`). 입력란 안에서는 글자에 대한 동작이다.
- 고른 글자가 있으면(`window.getSelection()`이 접혀 있지 않으면) Mod+C와 Mod+X를 앱이 처리하지 않는다(규칙 9).
- macOS의 시스템 메뉴에는 글자용 기본 항목(잘라내기, 복사, 붙여넣기)이 이미 있어 그 키를 운영체제가 먼저 받을 수 있다. 그래서 `keydown`에 더해 문서의 `copy`, `cut`, `paste` 이벤트로도 같은 동작을 부른다. 조건(초점의 범위, 입력란, 고른 글자)은 같고, 앱이 처리했으면 `preventDefault`한다. 한 번 누른 키가 두 길로 모두 와도 동작은 한 번만 돈다. 시스템 메뉴의 기본 항목 이름은 M1-3의 실행 취소처럼 "글자 복사", "글자 잘라내기", "글자 붙여넣기"로 바꿔 앱의 항목과 구별한다.
- 붙여넣기가 `unknown_folder`, `unknown_bundle`, `unknown_entry`, `unknown_repo`로 실패하면 담아 둔 것을 비운다(Review Focus 2).
- 잘라낸 것의 줄은 탐색 패널과 묶음 화면에서 흐리게 보인다(`data-cut`). 붙여 넣거나, 다른 것을 복사하거나, Esc를 누르면(초점이 트리나 판에 있을 때) 풀린다.
- 붙여넣기로 AA가 다른 묶음에 들어가면 그 묶음의 탭은 M1-3처럼 고정된다.
- 위아래로 옮긴 뒤에도 그 AA가 고른 것이고 판으로 스크롤한다. 구획을 건너뛰지 않고 한 칸씩 옮긴다.

- [ ] **Step 1: 실패하는 시험을 쓴다.**

```ts
// treeModel: 폴더 a 안의 폴더 b 줄의 path가 [a, b], b 안의 묶음 줄의 path가 [a, b], 최상위 묶음은 []
// registry
//   item.copy: 구독 저장소의 묶음이 대상이면 enabled, 저장소 줄이면 disabled
//   item.cut: 구독 저장소의 묶음이면 disabled, 로컬이면 enabled
//   item.paste: 담아 둔 것이 없으면 disabled. 묶음을 복사하고 로컬의 폴더가 대상이면 enabled, 구독의 폴더면 disabled, AA 줄이면 disabled
//   item.paste: AA를 복사하고 묶음 줄이 대상이면 enabled, 폴더 줄이면 disabled
//   구독의 묶음을 복사 → 로컬 저장소 줄에서 붙여넣기 → 로컬 최상위에 그 묶음이 있고 source가 구독의 주소다. 한 번 더 붙여넣으면 "… 사본"
//   로컬의 AA를 잘라내기 → 같은 묶음의 다른 AA 줄에서 붙여넣기 → 그 AA 바로 뒤로 옮겨지고 ID가 같다. 담아 둔 것이 비고 한 번 더 붙여넣기는 disabled
//   AA를 복사 → 같은 AA 줄에서 붙여넣기 → 바로 뒤에 같은 본문의 새 AA
//   복사한 뒤 원본 묶음을 지우고 붙여넣기 → flash에 unknown_bundle의 문구, clip이 null (Review Focus 2)
//   entry.moveUp: [a,b,c]에서 b → [b,a,c], 고른 것은 b. 첫 항목이면 disabled. entry.moveDown도 같은 식
//   contextMenuFor("aa", 로컬)에 item.copy, item.cut, item.paste가 이 순서로 aa.copyBody 뒤에 있다
// useShortcuts
//   트리의 줄에 초점이 있을 때 Mod+C → item.copy가 돈다. textarea에 초점이 있으면 돌지 않는다
//   판의 글자를 고른 상태(getSelection을 흉내 낸다)에서 Mod+C → 돌지 않고 preventDefault도 하지 않는다 (Review Focus 1)
//   document의 copy 이벤트(초점은 트리) → item.copy가 한 번 돌고 defaultPrevented.  keydown과 copy 이벤트가 연달아 와도 clip은 한 번만 바뀐다
//   document의 paste 이벤트(초점은 input) → item.paste가 돌지 않는다
//   Alt+ArrowDown(초점은 판) → entry.moveDown
// Tree / BundleTab
//   잘라낸 묶음의 줄에 data-cut이 있고, Esc를 누르면 없어진다
//   잘라낸 AA의 판에 data-cut이 있다
```

- [ ] **Step 2~4:** 실패 확인, 구현, `npm --prefix app test`와 `npm --prefix app run build`.
- [ ] **Step 5: 커밋한다.** `feat(app): 앱 안의 복사, 잘라내기, 붙여넣기와 위아래로 옮기기`

---

### Task 5: 놓을 곳 고르기 (담기, 옮기기)

**Files:**
- Create: `app/src/transfer/PlaceDialog.tsx`, `app/src/transfer/PlaceDialog.module.css`
- Modify: `app/src/actions/{registry,DialogHost}.tsx`, `app/src/state/ui.ts`, `app/src/aa/AaPlate.tsx`, `app/src/i18n/ko.ts`
- Test: `app/src/transfer/PlaceDialog.test.tsx`, `app/src/actions/registry.test.ts`

**Interfaces:**
- Consumes: Task 3의 `planTransfer`, `runTransfer`, `Carry`, `Spot`; `useModal`, `api.children`.
- Produces:

```ts
// state/ui.ts
//   Dialog에 더한다: { kind: "place"; carry: Carry; label: string; mode: "copy" | "move" }
//   lastPlace: Spot | null;  setLastPlace(s: Spot): void;     이번 실행 동안만 기억한다
// ActionId에 더한다: "item.placeInto" | "item.moveTo"
```

| ID | 이름 | 쓸 수 있을 때 | 하는 일 |
|---|---|---|---|
| `item.placeInto` | 내 저장소에 담기… | 대상이 폴더, 묶음, AA이고 고칠 수 있는 저장소가 하나라도 있음 | `place` 대화상자(`mode: "copy"`) |
| `item.moveTo` | 옮기기… | 대상이 고칠 수 있는 저장소의 폴더, 묶음, AA | `place` 대화상자(`mode: "move"`) |

정해 둔 동작:

- 대화상자의 머리: "'{label}'{을/를} 담을 곳" 또는 "'{label}'{을/를} 옮길 곳". 가운데는 놓을 수 있는 곳의 트리, 아래는 한 줄 안내와 "담기"(또는 "옮기기"), "취소".
- 트리의 줄: `copy`에서는 고칠 수 있는 저장소 전부, `move`에서는 든 것이 있는 저장소 하나. 그 아래 폴더를 펼칠 때 `api.children`으로 읽는다. 든 것이 AA면 묶음 줄도 보이고, 폴더나 묶음이면 묶음 줄은 보이지 않는다.
- 고른 줄로 `planTransfer(carry, spot, mode === "move" ? "cut" : "copy", repos)`를 계산한다. `Plan`이 아니면 버튼이 꺼지고 안내에 이유가 보인다: `wrong_place` "AA는 묶음 안에만 놓을 수 있습니다"(든 것이 AA일 때), `into_itself` "폴더를 자기 안으로 옮길 수 없습니다".
- 열릴 때 `lastPlace`가 놓을 수 있는 곳이면 그 줄까지 펼쳐 고른 채로 연다. 끝나면 고른 곳을 `lastPlace`에 둔다. AA를 연달아 같은 묶음에 담을 때 Enter 한 번으로 끝난다.
- 키보드: 위아래로 줄을 옮기고, 오른쪽·왼쪽으로 펼치고 접고, Enter는 버튼과 같다. Esc는 닫는다. 조합 중의 키는 M1-3의 `useModal`이 거른다.
- 실행은 `runTransfer`다. 성공하면 닫고, 실패하면 열린 채로 둔다(안내는 `runTransfer`가 띄운다).
- 고칠 수 있는 저장소가 하나도 없으면 `item.placeInto`는 꺼져 있다.
- 두 동작은 "편집" 메뉴와 우클릭 메뉴에 둔다. 우클릭 메뉴에서는 붙여넣기 뒤에 온다.
- 판의 이름표에 있는 "본문 복사" 옆에 "담기" 버튼을 둔다. 고칠 수 없는 저장소의 판에서만 보인다(구독한 것을 보다가 바로 담는 길이다).

- [ ] **Step 1: 실패하는 시험을 쓴다.**

```ts
// PlaceDialog (가짜 백엔드: 로컬 "내 AA"와 구독 하나)
//   구독의 묶음으로 copy 모드 → 줄에 "내 AA"가 있고 구독 저장소는 없다. 묶음 줄은 보이지 않는다
//   "내 AA"를 고르고 담기 → 로컬 최상위에 그 묶음, 대화상자가 닫히고 flash "복사했습니다"
//   폴더를 펼쳐 그 안을 고르고 담기 → 그 폴더 안에 있다
//   구독의 AA로 copy 모드 → 묶음 줄이 보인다. 저장소 줄을 고르면 버튼이 꺼지고 "AA는 묶음 안에만 놓을 수 있습니다"
//   묶음 줄을 고르고 Enter → 그 묶음의 맨 끝에 AA가 있다
//   한 번 담은 뒤 다른 AA로 다시 열면 같은 묶음이 고른 채로 열려 있다
//   move 모드: 든 것의 저장소만 보인다. 폴더 a를 a 안의 b에 → 버튼이 꺼지고 into_itself의 안내
//   move 모드로 묶음을 폴더에 → 그 묶음의 ID가 그대로이고 parentId가 바뀌었다
//   실패(runTransfer가 reject)하면 대화상자가 남아 있다
// registry
//   item.placeInto: 로컬 저장소가 하나도 없으면 disabled
//   item.moveTo: 구독 저장소의 묶음이면 disabled
// AaPlate: 구독 저장소의 판에 "담기" 버튼이 있고 누르면 place 대화상자가 열린다. 로컬 저장소의 판에는 없다
```

- [ ] **Step 2~4:** 실패 확인, 구현, `npm --prefix app test`와 `npm --prefix app run build`.
- [ ] **Step 5: 커밋한다.** `feat(app): 놓을 곳을 골라 담기와 옮기기`

---

### Task 6: 탐색 패널의 끌어 놓기

**Files:**
- Create: `app/src/state/drag.ts`, `app/src/transfer/useDragSource.ts`, `app/src/transfer/DragGhost.tsx`, `app/src/transfer/DragGhost.module.css`
- Modify: `app/src/nav/{Tree.tsx,Tree.module.css}`, `app/src/shell/Window.tsx`(`DragGhost`를 한 번 그린다), `app/src/theme/tokens.css`, `app/src/i18n/ko.ts`
- Test: `app/src/state/drag.test.ts`, `app/src/transfer/useDragSource.test.tsx`, `app/src/nav/TreeDrag.test.tsx`

**Interfaces:**
- Consumes: Task 3의 `planTransfer`, `runTransfer`; Task 4의 `carryOf`, `spotOf`와 줄의 `path`.
- Produces:

```ts
// state/drag.ts
export interface DragState {
  /** 끌고 있는 것. 끌기 전이면 null */
  carry: Carry | null;
  label: string;
  /** 지금 포인터 아래의 놓는 곳과 그 판단. 놓는 곳이 아니면 null */
  over: { spot: Spot; plan: Plan | Refusal } | null;
  start(carry: Carry, label: string): void;
  hover(spot: Spot | null): void;
  /** over가 Plan이면 runTransfer를 돌린다. 어느 쪽이든 끌기는 끝난다 */
  drop(): Promise<void>;
  cancel(): void;
}
export const useDrag: UseBoundStore<StoreApi<DragState>>;
export const DRAG_THRESHOLD_PX = 4;
export const HOVER_EXPAND_MS = 700;
export const EDGE_SCROLL_PX = 24;

// transfer/useDragSource.ts
/** 줄이나 손잡이에 펼쳐 넣는 포인터 핸들러. 왼쪽 버튼으로 누른 채 DRAG_THRESHOLD_PX 넘게 움직이면 끌기가 시작된다 */
export function useDragSource(get: () => { carry: Carry; label: string } | null): { onPointerDown(e: React.PointerEvent): void };
/** 놓는 곳이 되는 요소에 펼쳐 넣는다. 끄는 중일 때만 hover를 부른다 */
export function dropTargetProps(spot: () => Spot | null): { onPointerEnter(): void; onPointerMove(): void };
```

정해 둔 동작:

- 끌 수 있는 줄: 폴더, 묶음, AA. 저장소 줄, 머리줄, 구획 줄, 안내 줄은 끌 수 없다. 이름을 고치는 중인 줄도 끌 수 없다.
- 놓는 곳: 저장소 줄(최상위), 폴더 줄, 묶음 줄, AA 줄. `planTransfer(carry, spot, "drag", repos)`가 판단한다.
- 표시: `Plan`이면 줄에 `data-drop="into"`(저장소·폴더·묶음: 파란 테두리) 또는 `data-drop="before"`(AA: 줄 위의 파란 선). 놓을 수 없으면 `data-drop="refused"`이고 표시는 없으며 커서가 금지 모양이다. 색은 선택의 파랑(`--accent` 계열의 기존 변수)을 쓴다.
- 포인터를 따라다니는 작은 이름표(`DragGhost`): 든 것의 이름과, 놓으면 일어날 일("옮기기" 또는 "복사"). 놓을 수 없는 곳 위에서는 흐리다. `pointer-events: none`이다.
- 끄는 동안의 `pointermove`, `pointerup`, `pointercancel`, `keydown`은 줄이 아니라 `window`에서 듣는다. 끌기 시작한 줄이 가상 스크롤에서 내려가도 끌기가 이어진다(Review Focus 5).
- 접힌 폴더, 저장소, 묶음(든 것이 AA일 때) 위에 `HOVER_EXPAND_MS` 머물면 펼친다.
- 포인터가 트리의 위아래 끝에서 `EDGE_SCROLL_PX` 안에 있으면 그쪽으로 굴린다.
- `pointerup`: `over`가 `Plan`이면 `drop()`, 아니면 `cancel()`. Esc, `pointercancel`, 창이 초점을 잃음: `cancel()`.
- 끌기가 한 번이라도 시작됐으면 뒤따르는 `click`은 삼킨다(놓인 줄이 열리지 않게). 문턱을 넘지 않은 누르기는 지금의 클릭, 두 번 누르기, 우클릭 그대로다(Review Focus 4).
- 끄는 동안 글자가 골라지지 않게 한다(`user-select: none`).
- 놓은 뒤의 고르기, 펼치기, 알림은 `runTransfer`가 한다.

- [ ] **Step 1: 실패하는 시험을 쓴다.** 끌기는 `fireEvent.pointerDown`(줄) → `fireEvent.pointerMove`(`window`, 5px 넘게) → `fireEvent.pointerEnter`/`pointerMove`(놓을 줄) → `fireEvent.pointerUp`(`window`)으로 흉내 낸다.

```ts
// drag.test.ts
//   start → carry가 있다. hover(spot) → over.plan이 planTransfer의 결과다. hover(null) → over가 null
//   drop: over가 Plan이면 그 일이 일어나고 carry가 null. Refusal이거나 over가 없으면 아무 일도 없고 carry가 null
//   cancel → carry와 over가 null
// useDragSource.test.tsx
//   3px만 움직이면 start가 불리지 않는다. 5px 움직이면 불린다
//   오른쪽 버튼으로 누르면 시작되지 않는다
//   끌기가 시작된 뒤 원래 요소를 화면에서 떼어도(unmount) window의 pointerup에서 drop이 불린다 (Review Focus 5)
//   Esc → cancel.  pointercancel → cancel.  window blur → cancel
//   끈 뒤의 click은 onClick에 닿지 않는다. 끌지 않은 click은 닿는다 (Review Focus 4)
// TreeDrag.test.tsx (가짜 백엔드)
//   로컬의 묶음을 같은 저장소의 폴더 줄에 놓기 → 그 폴더 아래에 묶음이 있고 ID가 같다. 놓기 전 폴더 줄에 data-drop="into"
//   로컬의 폴더를 저장소 줄에 놓기 → 최상위로 간다
//   구독의 묶음을 로컬 저장소 줄에 놓기 → 로컬에 복사본(ID가 다르고 source가 있다), 구독은 그대로. 이름표에 "복사"
//   AA를 같은 묶음의 다른 AA 줄에 놓기 → 그 AA 바로 앞으로. 그 줄에 data-drop="before"
//   AA를 다른 묶음 줄에 놓기 → 그 묶음의 맨 끝, ID가 같다
//   AA를 폴더 줄 위로 → data-drop="refused", 놓아도 바뀌지 않는다
//   묶음을 AA 줄 위로, 묶음을 묶음 줄 위로 → refused
//   폴더를 자기 아래 폴더로 → refused
//   구독 저장소 안에서 묶음을 폴더로 → refused
//   끌다가 Esc → 바뀐 것이 없고 api.edit과 api.copy가 불리지 않는다
//   접힌 폴더 위에 700ms(가짜 타이머) → 펼쳐진다
//   누르고 움직이지 않은 채 떼면 전처럼 미리보기 탭이 열린다. 두 번 누르면 고정된다 (Review Focus 4)
//   끄는 중에는 DragGhost가 든 것의 이름을 보이고, 끝나면 없다
```

- [ ] **Step 2~4:** 실패 확인, 구현, `npm --prefix app test`와 `npm --prefix app run build`.
- [ ] **Step 5: 커밋한다.** `feat(app): 탐색 패널에서 끌어 옮기기와 복사`

---

### Task 7: 묶음 화면의 끌어 놓기, 남은 것, 문서

**Files:**
- Modify: `app/src/bench/{BundleTab.tsx,BundleTab.module.css,ListTab.tsx}`, `app/src/aa/{AaPlate.tsx,AaPlate.module.css}`, `app/src/state/{tabs,persist}.ts`, `app/src/i18n/ko.ts`, `docs/poc-findings.md`
- Test: `app/src/bench/BundleTabDrag.test.tsx`, `app/src/bench/BundleTab.test.tsx`, `app/src/bench/ListTab.test.tsx`, `app/src/state/tabs.test.ts`, `app/src/App.test.tsx`

**Interfaces:**
- Consumes: Task 6의 `useDrag`, `useDragSource`, `dropTargetProps`; Task 3의 `Spot`.
- Produces: `state/tabs.ts`의 `Tab`에 `scrollTop: number`와 `setScroll(id: string, top: number): void`.

정해 둔 동작:

- 끄는 손잡이: 판의 이름표(번호, 제목, 크기가 있는 띠)와 구획 줄. 고칠 수 없는 묶음에서도 판은 끌 수 있다(다른 저장소의 묶음 줄에 놓아 복사). 구획은 고칠 수 있는 묶음에서만 끌 수 있다. 본문을 고치는 중인 판과 이름을 고치는 중인 구획은 끌 수 없다. 이름표 안의 버튼("본문 복사", "담기")을 누른 것은 끌기가 아니다.
- 놓는 곳: 판과 구획 줄은 `entry` 자리(그 앞), 목록 끝의 빈 곳과 "AA 추가" 버튼 둘레는 `bundle` 자리(맨 끝)다. 놓을 수 있으면 그 줄 위에 파란 선(`data-drop="before"`), 맨 끝이면 마지막 줄 아래에 선을 보인다.
- 같은 묶음 안에서 놓으면 순서가 바뀐다. 묶음 화면에서 끈 것을 탐색 패널의 묶음 줄이나 AA 줄에 놓을 수 있고, 탐색 패널에서 끈 AA를 묶음 화면의 판 사이에 놓을 수 있다(같은 `useDrag`를 쓴다).
- 목록의 위아래 끝 `EDGE_SCROLL_PX` 안에서는 그쪽으로 굴린다. 끄는 중인 판이 가상 스크롤에서 내려가도 끌기가 이어진다.
- 놓은 뒤에는 옮겨진 항목이 고른 것이고 그 판이 보이게 굴린다.
- 탭마다 스크롤 위치를 기억한다(설계 8.5절의 제안, M1-3이 넘긴 것). 탭을 떠날 때의 `scrollTop`을 두고 돌아오면 그 자리로 간다. 앱을 다시 켤 때 고정된 탭과 함께 되살린다. 고른 AA로 가라는 요청(`focusAa`)이 있으면 그쪽이 먼저다.
- 이 컴퓨터의 저장소를 연 목록 탭의 머리에는 내부 키(`@local/…`)와 "아직 새로고침하지 않았습니다"를 보이지 않는다. 그 자리에 "이 컴퓨터에만 있는 저장소"를 보인다(M1-3이 남긴 것 3).
- 문서: `docs/poc-findings.md`에 "M1-4에서 잰 것"으로 Task 1의 규모 시험 수치 둘을 적는다.

- [ ] **Step 1: 실패하는 시험을 쓴다.**

```ts
// BundleTabDrag.test.tsx (가짜 백엔드의 로컬 저장소)
//   판 c의 이름표를 끌어 판 a 위에 놓기 → 순서 [c,a,b], c가 고른 것, a의 줄에 놓기 전 data-drop="before"
//   판 a를 목록 끝의 빈 곳에 놓기 → [b,c,a]
//   판을 자기 자리에 놓기 → api.edit은 불리지만 changed가 false라 flash가 없고 노란 표시가 켜지지 않는다
//   구획 줄을 끌어 다른 판 위에 놓기 → 구획이 그 앞으로 간다
//   판의 본문에서 누르고 끌기 → 끌기가 시작되지 않는다(글자 고르기)
//   이름표의 "본문 복사" 버튼을 누르고 움직이기 → 끌기가 시작되지 않는다
//   본문을 고치는 중인 판의 이름표 → 끌 수 없다
//   구독 저장소의 묶음: 판은 끌 수 있고, 같은 묶음 안에 놓으면 refused. 구획은 끌 수 없다
//   판을 끌어 탐색 패널의 다른 묶음 줄에 놓기(로컬 안) → 그 묶음의 맨 끝으로 가고 이 묶음에서는 사라진다
//   구독의 판을 끌어 로컬 묶음 줄에 놓기 → 로컬 묶음에 복사본, 구독은 그대로
//   탐색 패널의 AA 줄을 끌어 묶음 화면의 판 위에 놓기 → 그 판 앞에 들어간다
//   끌다가 Esc → 순서가 그대로다 (Review Focus 4)
// BundleTab.test.tsx
//   탭 A에서 스크롤한 뒤 탭 B로 갔다 돌아오면 scrollTop이 그대로다
//   focusAa가 있으면 기억한 자리가 아니라 그 판으로 간다
// tabs.test.ts: setScroll이 그 탭의 scrollTop만 바꾼다. restore가 scrollTop을 되살린다
// ListTab.test.tsx: 로컬 저장소의 목록 탭에 "@local"이 보이지 않고 "이 컴퓨터에만 있는 저장소"가 보인다
// App (가짜 백엔드로 처음부터 끝까지)
//   구독의 묶음을 복사 → "내 AA"에 붙여넣기 → 그 안의 AA를 Alt+위로 옮기기 → 폴더를 만들고 묶음을 끌어 넣기
//   → 실행 취소 세 번 → "내 AA"가 처음과 같고 "저장 지점 이후 변경" 표시가 없다
```

- [ ] **Step 2~4:** 실패 확인, 구현, `npm --prefix app test`, `npm --prefix app run build`, `cargo test --workspace`, `cargo clippy --workspace -- -D warnings`.
- [ ] **Step 5: 커밋한다.** `feat(app): 묶음 화면에서 끌어 순서 바꾸기와 옮기기`

---

## 끝난 뒤

1. **화면 확인(브라우저).** `npm --prefix app run dev`로 띄워 가짜 백엔드에서 위 App 시험의 순서를 손으로 해 본다. 끄는 동안 놓을 자리 표시와 이름표가 맞는지, 목록 끝에서 굴러가는지, 200% 배율에서 판 사이의 선이 제자리에 오는지 본다.
2. **실제 앱 확인.** `npm --prefix app run tauri dev`로 켜서 다음을 본다. 자동 시험이 닿지 못하는 부분이다.
   - 탐색 패널에서 묶음을 폴더로, AA를 다른 묶음으로 끌어 옮긴다. 구독한 저장소의 묶음을 내 저장소로 끌어 복사한다.
   - 묶음 화면에서 판의 이름표를 끌어 순서를 바꾼다. 판의 본문에서는 끌어도 글자가 골라진다.
   - 줄을 고르고 Cmd+C, 다른 곳에서 Cmd+V를 누른다. macOS의 시스템 메뉴에 글자용 항목이 있어도 앱의 복사와 붙여넣기가 한 번씩만 일어나는지 본다.
   - 입력란 안에서 Cmd+C, X, V가 글자에 대해 동작한다. 판의 글자 몇 줄을 골라 Cmd+C를 누르고 다른 프로그램에 붙여 넣는다.
   - 구독한 저장소의 판에서 "담기"를 눌러 내 저장소의 묶음에 담는다. 연달아 담을 때 같은 묶음이 골라져 있다.
   - 끌다가 창 밖으로 나가서 놓는다. 아무것도 바뀌지 않고 끌기 표시가 남지 않는다.
3. **넘길 것.** 이 계획을 실행하며 계획과 다르게 정한 것을 이 문서 끝에 "실행하며 바뀐 것"으로 적는다.

## 실행하며 바뀐 것

1. 고칠 수 있는 저장소의 판단(`isEditable`)은 `app/src/api/editable.ts` 한 곳에 있다. `state/edits.ts`가 다시 내보낸다. 계획은 `transfer/plan.ts`에 따로 적었다.
2. 복사·잘라내기·붙여넣기와 놓을 곳 고르기의 도우미는 `actions/transferActions.ts`에 있다. 동작의 정의는 계획대로 `registry.ts`다. AA 줄의 이름 규칙(`aaLabel`)은 `nav/treeModel.ts` 한 곳에 있다.
3. Esc는 잘라낸 것만 푼다. 복사해 둔 것은 남는다.
4. 붙여 넣다가 "없어졌다"는 오류가 나면, 없어진 것이 담아 둔 항목일 때만 담아 둔 것을 비운다. 놓을 곳이 없어진 경우에는 남긴다.
5. 폴더에 붙여넣기는 그 폴더가 탐색 패널에 보이는 줄일 때만 켜진다. 찾기 결과에서 고른 폴더에는 꺼져 있다.
6. 다른 저장소로 잘라 붙이면 탭을 사본으로 먼저 돌린 뒤 원본을 지운다. 지우기가 실패하면 양쪽에 다 남고 탭은 사본을 가리킨다. 이름이 겹치면 옮긴 것이어도 "사본"이 붙는다.
7. 복사는 주는 저장소와 받는 저장소의 앞선 편집이 끝나기를 기다린 뒤 읽는다.
8. 끄는 중에 목록이 끝에서 굴러가면 놓을 자리를 비운다. 그대로 놓으면 아무 일도 없고, 포인터를 한 번 움직이면 다시 잡힌다. 안 보이는 줄에 놓이지 않게 하려는 것이다.
9. 누른 단추가 없는 움직임이 오면 끌기를 취소한다(놓기를 놓친 경우). 창 밖에서 놓으면 취소다.
10. 끌기 상태(`state/drag.ts`)에 계획에 없던 `point`, `move(x, y)`, `landed`가 있다. 이름표가 포인터를 따라가고, 실제로 끝난 놓기만 화면이 따라가게 하려는 것이다.
11. 탐색 패널의 줄과 놓을 곳 대화상자의 줄은 글자를 고를 수 없다(`user-select: none`). 두 번 눌러 고정한 뒤의 Ctrl+C가 글자 복사가 되는 것을 막는다. 이름 입력란은 그대로다.
12. 스크롤 자리는 묶음 탭만 기억한다. 저장소와 폴더의 목록 탭은 기억하지 않는다. 돌아온 탭은 고른 AA가 아니라 기억한 자리로 간다. `focusAa`가 있으면 그쪽이 먼저다.
13. 묶음 화면에서 놓을 수 있는 곳은 판, 구획 줄, 마지막 줄 아래, "AA 추가" 단추다. 판의 왼쪽 여백과 오른쪽 빈 곳은 아니다.
14. 대화상자의 Tab 가두기(`shell/useModal.ts`)가 `tabindex="0"`인 요소도 돈다. 놓을 곳 대화상자의 트리에 Tab으로 닿게 하려는 것이다.
15. App 시험의 되돌리기는 세 번이 아니라 네 번이다(붙여넣기, 위로 옮기기, 새 폴더, 끌어 넣기). 그 시험은 `未分類`가 아니라 `表情` 묶음을 복사한다.
16. 단축키 표시는 화살표를 ↑, ↓로 적는다.

### 알고 남겨 둔 것

1. 키 입력과 클립보드 이벤트가 같은 동작으로 100ms 안에 함께 오면 한 번만 처리한다. 시간에 기댄 방식이다. 실제 앱에서 붙여넣기가 한 번만 되는지 본다.
2. 터치와 펜 입력의 끌기는 다루지 않았다.
3. 놓을 곳 대화상자는 실패 알림을 `runTransfer`의 알림에 기댄다. 줄의 토글로 펼치다 실패한 오류 문구는 고른 줄이 바뀔 때까지 남는다.
4. `Library::copy`의 폴더 하위 훑기는 폴더 수에 비례해 느려진다. ID가 겹쳤을 때 다시 뽑는 길의 시험은 없다.
5. 가짜 백엔드는 형식 버전, 태그, 모르는 필드를 흉내 내지 않는다. Rust 시험이 맡는다.
6. `useDragSource.ts`에 끌기 시작, 놓을 자리, 클릭 삼키기, 끝에서 굴리기, 머무르면 펼치기가 함께 있다. `isPlan`을 손으로 다시 쓴 곳이 둘, AA 노드 ID 형식을 적은 곳이 둘이다.
7. 시험이 없는 것: 끝에서 굴리기의 방향과 멈춤, 놓은 뒤 판이 보이게 굴리기, 묶음 화면의 실패한 놓기.
8. 실제 웹뷰에서 확인하지 못한 것: 끌기 전체(끝에서 굴러가기, 창 밖에서 놓기, 끈 뒤의 클릭), macOS에서 Cmd+C와 Cmd+V가 한 번씩만 되는지, 200% 배율의 놓을 자리 선. "끝난 뒤" 2의 손 확인에 넣는다.

### 잰 것

묶음 1,000개(AA 100,000개)인 폴더를 구독한 저장소에서 빈 로컬 저장소로 복사: 1383 ms, 되돌리기 438 ms. 릴리스 빌드, macOS. `docs/poc-findings.md`의 "M1-4에서 잰 것"에 있다.
