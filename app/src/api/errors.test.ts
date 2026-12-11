import { describe, expect, it } from "vitest";
import { errorDetail, errorMessage, repoErrorMessage } from "./errors";
import { isAppError } from "./index";
import type { AppError } from "./types";

const samples: AppError[] = [
  { code: "bad_address" },
  { code: "already_added", key: "a/b" },
  { code: "unknown_repo", key: "a/b" },
  { code: "unknown_bundle", key: "a/b", bundle: "x" },
  { code: "not_found_or_private" },
  { code: "network" },
  { code: "not_aa_repo" },
  { code: "needs_app_update" },
  { code: "damaged", file: "bundles/a.jsonl", line: 3, reason: "json" },
  { code: "busy", key: "a/b" },
  { code: "read_only", key: "a/b" },
  { code: "invalid_name" },
  { code: "unknown_folder", key: "a/b", folder: "f" },
  { code: "unknown_entry", key: "a/b", bundle: "x", entry: "e" },
  { code: "folder_cycle" },
  { code: "bad_destination" },
  { code: "unknown_point", key: "a/b", point: "p" },
  { code: "not_empty" },
  { code: "already_exists" },
  { code: "io", path: "/가짜/MLT/기본.mlt" },
  { code: "internal", detail: "boom" },
  { code: "login_required" },
  { code: "login_expired" },
  { code: "login_unavailable" },
  { code: "login_denied" },
  { code: "login_timeout" },
  { code: "wrong_account", owner: "someone" },
  { code: "name_taken" },
  { code: "remote_replaced" },
  { code: "busy_remote" },
  { code: "no_permission" },
  { code: "push_declined", reason: "protected branch" },
  { code: "can_start", address: "a/b" },
  { code: "nothing_to_send" },
  { code: "copy_not_ready" },
  { code: "duplicate_ids" },
  { code: "unknown_branch", key: "a/b", branch: "주제" },
  { code: "invalid_branch_name" },
  { code: "branch_exists" },
  { code: "branch_in_use" },
  { code: "branch_published" },
  { code: "branch_delete_refused" },
  { code: "copy_needed" },
  { code: "copy_name_taken" },
  { code: "proposal_changed" },
  { code: "review_changed" },
  { code: "proposal_closed" },
  { code: "drawer_busy" },
  { code: "branch_changed" },
  { code: "rate_limited", retryAt: Math.floor(Date.now() / 1000) + 300 },
];

describe("errorMessage", () => {
  it("모든 code에 서로 다른 문구가 있다", () => {
    const messages = samples.map(errorMessage);
    expect(new Set(messages).size).toBe(samples.length);
    for (const m of messages) expect(m.length).toBeGreaterThan(0);
  });
  it("needs_app_update는 앱을 업데이트하라는 문구", () => {
    expect(errorMessage({ code: "needs_app_update" })).toBe("앱을 업데이트하면 이 저장소를 볼 수 있습니다");
    expect(isAppError({ code: "needs_app_update" })).toBe(true);
  });
  it("편집 오류의 문구", () => {
    expect(errorMessage({ code: "read_only", key: "a/b" })).toBe("이 저장소는 고칠 수 없습니다");
    expect(errorMessage({ code: "invalid_name" })).toBe("이름을 한 글자 이상 넣어 주세요. 줄바꿈은 쓸 수 없습니다");
    expect(errorMessage({ code: "unknown_folder", key: "a/b", folder: "f" })).toBe("그 폴더가 없어졌습니다");
    expect(errorMessage({ code: "unknown_entry", key: "a/b", bundle: "x", entry: "e" })).toBe("그 항목이 없어졌습니다");
    expect(errorMessage({ code: "folder_cycle" })).toBe("폴더를 자기 안으로 옮길 수 없습니다");
    for (const code of ["read_only", "invalid_name", "unknown_folder", "unknown_entry", "folder_cycle"])
      expect(isAppError({ code })).toBe(true);
  });
  it("push_declined의 GitHub 글은 자세히로 따로 낸다", () => {
    expect(errorDetail({ code: "push_declined", reason: "protected branch" })).toBe("protected branch");
    expect(errorDetail({ code: "network" })).toBeNull();
    expect(errorDetail(new Error("x"))).toBeNull();
  });
  it("복사 오류의 문구", () => {
    expect(errorMessage({ code: "bad_destination" })).toBe("거기에는 놓을 수 없습니다");
    expect(isAppError({ code: "bad_destination" })).toBe(true);
  });
  it("계정과 게시 오류의 문구", () => {
    expect(errorMessage({ code: "login_required" })).toBe("로그인이 필요합니다");
    expect(errorMessage({ code: "wrong_account", owner: "someone" })).toBe("이 저장소는 someone 계정의 것입니다. 그 계정으로 로그인해 주세요");
    expect(errorMessage({ code: "push_declined", reason: "protected branch" })).toBe("원격 저장소가 받지 않았습니다.");
    expect(errorMessage({ code: "rate_limited", retryAt: Math.floor(Date.now() / 1000) + 300 })).toBe("원격 저장소 요청이 잠시 막혔습니다. 5분 뒤에 다시 시도해 주세요");
    expect(errorMessage({ code: "rate_limited", retryAt: 0 })).toContain("1분");
    for (const code of ["login_required", "login_expired", "login_unavailable", "login_denied", "login_timeout", "name_taken", "remote_replaced", "busy_remote", "no_permission"])
      expect(isAppError({ code })).toBe(true);
    expect(isAppError({ code: "wrong_account", owner: "x" })).toBe(true);
  });
  it("제안 오류의 문구와 넘겨받은 문구", () => {
    expect(errorMessage({ code: "copy_not_ready" })).toBe("사본을 준비하는 중입니다. 잠시 뒤 다시 해 주세요");
    expect(errorMessage({ code: "duplicate_ids" })).toBe("저장소에 같은 ID가 둘 이상 있어 합칠 수 없습니다. 저장소를 관리하는 사람에게 알려 주세요.");
    expect(errorMessage({ code: "remote_replaced" })).toContain("이 컴퓨터에서 뺀 뒤 다시 등록해 주세요.");
    expect(errorMessage({ code: "no_permission" })).toContain("GitHub에서 이 저장소에 쓸 수 있는 계정인지 확인해 주세요.");
    for (const code of ["can_start", "nothing_to_send", "copy_not_ready", "duplicate_ids"]) expect(isAppError({ code })).toBe(true);
  });
  it("화면의 오류 문구에 '서랍'이라는 말이 없다", () => {
    for (const e of samples) expect(errorMessage(e)).not.toContain("서랍");
  });

  it("브랜치와 서랍, 검토 오류의 문구", () => {
    expect(errorMessage({ code: "branch_exists" })).toBe("같은 이름의 브랜치가 이미 있습니다");
    expect(errorMessage({ code: "copy_needed" })).toContain("사본");
    expect(errorMessage({ code: "proposal_changed" })).toContain("다시 검토해 주세요");
    expect(errorMessage({ code: "branch_delete_refused" })).toBe("원격 저장소에서 이 브랜치를 지우지 못하게 막아 두었습니다. 지운 것은 없습니다");
    for (const code of ["invalid_branch_name", "branch_exists", "branch_in_use", "branch_published", "branch_delete_refused", "copy_needed",
      "copy_name_taken", "proposal_changed", "review_changed", "proposal_closed", "drawer_busy", "branch_changed"])
      expect(isAppError({ code })).toBe(true);
    expect(isAppError({ code: "unknown_branch", key: "a/b", branch: "x" })).toBe(true);
    // 제안 쓰기 모드가 없어져 그 오류도 없다
    expect(isAppError({ code: "not_proposing" })).toBe(false);
  });
  it("저장소에 남은 오류는 그 코드의 문구, 없으면 빈 글", () => {
    expect(repoErrorMessage({ lastError: null })).toBe("");
    expect(repoErrorMessage({ lastError: { code: "remote_replaced" } })).toBe(errorMessage({ code: "remote_replaced" }));
  });
  it("io는 경로를 담는다", () => {
    expect(errorMessage({ code: "io", path: "/가짜/MLT/기본.mlt" })).toBe("파일을 읽거나 쓸 수 없습니다: /가짜/MLT/기본.mlt");
    expect(isAppError({ code: "io", path: "/x" })).toBe(true);
  });
  it("damaged는 파일과 줄을 담는다", () => {
    const m = errorMessage({ code: "damaged", file: "bundles/a.jsonl", line: 3, reason: "json" });
    expect(m).toBe("bundles/a.jsonl의 3번째 줄이 손상되어 읽을 수 없습니다");
  });
  it("줄이 없는 damaged도 문구가 나온다", () => {
    const m = errorMessage({ code: "damaged", file: "x.jsonl", line: null, reason: "missing" });
    expect(m).toBe("x.jsonl 파일이 손상되어 읽을 수 없습니다");
  });
  it("internal은 상세를 문구에 넣지 않는다", () => {
    expect(errorMessage({ code: "internal", detail: "SECRET-DETAIL" })).not.toContain("SECRET-DETAIL");
  });
  it("AppError가 아니면 일반 오류 문구", () => {
    expect(errorMessage(new Error("x"))).toBe(errorMessage({ code: "internal", detail: "" }));
    expect(errorMessage(null)).toBe(errorMessage({ code: "internal", detail: "" }));
  });
  it("isAppError", () => {
    expect(isAppError({ code: "network" })).toBe(true);
    expect(isAppError({ code: "nope" })).toBe(false);
    expect(isAppError("network")).toBe(false);
    expect(isAppError(null)).toBe(false);
  });
});
