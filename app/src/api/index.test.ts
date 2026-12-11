import { beforeEach, describe, expect, it, vi } from "vitest";
import { pickBackend } from "./index";
import { tauriApi } from "./tauri";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a), Channel: class {} }));
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({ writeText: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), save: vi.fn() }));

describe("pickBackend", () => {
  it("Tauri 안이면 실제 백엔드", () => {
    expect(pickBackend(true, false)).toBe("tauri");
    expect(pickBackend(true, true)).toBe("tauri");
  });
  it("Tauri 밖에서는 개발 중일 때만 가짜 백엔드", () => {
    expect(pickBackend(false, true)).toBe("mock");
    expect(pickBackend(false, false)).toBe("none");
  });
});

describe("tauriApi의 계정과 게시 명령", () => {
  beforeEach(() => invoke.mockReset());
  it("Rust의 이름과 인자로 부른다", async () => {
    await tauriApi.account();
    await tauriApi.loginStart();
    await tauriApi.loginWait();
    await tauriApi.loginCancel();
    await tauriApi.logout(true);
    await tauriApi.openExternal("https://github.com/login/device");
    await tauriApi.publishPreview("a/b");
    await tauriApi.publish("a/b", "주제", "메시지", false);
    await tauriApi.firstPublishCheck("@local/x");
    await tauriApi.firstPublish("@local/x", "my-aa", "처음");
    await tauriApi.refresh("a/b", true);
    expect(invoke.mock.calls).toEqual([
      ["account"],
      ["login_start"],
      ["login_wait"],
      ["login_cancel"],
      ["logout", { deleteDrawer: true }],
      ["open_external", { url: "https://github.com/login/device" }],
      ["publish_preview", { key: "a/b" }],
      ["publish", { key: "a/b", branch: "주제", message: "메시지", allowCopy: false }],
      ["first_publish_check", { key: "@local/x" }],
      ["first_publish", { key: "@local/x", name: "my-aa", pendingMessage: "처음" }],
      ["refresh", { key: "a/b", manual: true }],
    ]);
  });
});

describe("tauriApi의 서랍, 브랜치, 제안 명령", () => {
  beforeEach(() => invoke.mockReset());
  it("Rust의 이름과 인자로 부른다", async () => {
    const choice = { target: "item", id: "a", field: "body", extra: null, resolution: "other" } as const;
    const key = { target: "item", id: "a", field: "body", extra: null } as const;
    await tauriApi.drawerSummary();
    await tauriApi.moveAnonRepos(null);
    await tauriApi.moveAnonRepos(["x/y"]);
    await tauriApi.moveRepo("a/b", null);
    await tauriApi.getView();
    await tauriApi.setView({ pinned: [] });
    await tauriApi.branches("a/b");
    await tauriApi.createBranch("a/b", "주제", true);
    await tauriApi.switchBranch("a/b", "주제");
    await tauriApi.deleteBranch("a/b", "주제");
    await tauriApi.discardChanges("a/b");
    await tauriApi.bringDefault("a/b");
    await tauriApi.proposalPreview("a/b");
    await tauriApi.sendProposal("a/b", "주제", "제안", true);
    await tauriApi.withdrawProposal("a/b", "주제");
    await tauriApi.sentProposals();
    await tauriApi.sentOverlap("a/b", "주제");
    await tauriApi.checkSent();
    await tauriApi.inbox("a/b");
    await tauriApi.reviewOpen("a/b", 3);
    await tauriApi.review("a/b", 3, [choice]);
    await tauriApi.reviewChanges("a/b", 3, [], "g");
    await tauriApi.reviewItem("a/b", 3, [], "g", "a");
    await tauriApi.acceptProposal("a/b", 3, "abc", [key], [choice], "고맙습니다");
    await tauriApi.declineProposal("a/b", 3, "");
    expect(invoke.mock.calls).toEqual([
      ["drawer_summary"],
      ["move_anon_repos", { keys: null }],
      ["move_anon_repos", { keys: ["x/y"] }],
      ["move_repo", { key: "a/b", before: null }],
      ["get_view"],
      ["set_view", { value: { pinned: [] } }],
      ["branches", { key: "a/b" }],
      ["create_branch", { key: "a/b", name: "주제", moveChanges: true }],
      ["switch_branch", { key: "a/b", name: "주제" }],
      ["delete_branch", { key: "a/b", name: "주제" }],
      ["discard_changes", { key: "a/b" }],
      ["bring_default", { key: "a/b" }],
      ["proposal_preview", { key: "a/b" }],
      ["send_proposal", { key: "a/b", branch: "주제", message: "제안", allowCopy: true }],
      ["withdraw_proposal", { key: "a/b", branch: "주제" }],
      ["sent_proposals"],
      ["sent_overlap", { key: "a/b", branch: "주제" }],
      ["check_sent", { key: null }],
      ["inbox", { key: "a/b" }],
      ["review_open", { key: "a/b", number: 3 }],
      ["review", { key: "a/b", number: 3, choices: [choice] }],
      ["review_changes", { key: "a/b", number: 3, choices: [], group: "g" }],
      ["review_item", { key: "a/b", number: 3, choices: [], bundle: "g", id: "a" }],
      ["accept_proposal", { key: "a/b", number: 3, head: "abc", seen: [key], choices: [choice], reply: "고맙습니다" }],
      ["decline_proposal", { key: "a/b", number: 3, reply: "" }],
    ]);
  });
});
