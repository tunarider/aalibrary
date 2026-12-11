import { Channel, invoke } from "@tauri-apps/api/core";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { open, save } from "@tauri-apps/plugin-dialog";
import type { Api, Progress } from "./types";

/** 진행을 받을 채널. 값을 주지 않아도 명령이 요구하므로 늘 만든다 */
function progressChannel(onProgress?: (p: Progress) => void): Channel<Progress> {
  const channel = new Channel<Progress>();
  channel.onmessage = (p) => onProgress?.(p);
  return channel;
}

// 실패한 명령은 AppError 객체 그대로 reject된다.
export const tauriApi: Api = {
  repos: () => invoke("repos"),
  subscribe: (address) => invoke("subscribe", { address }),
  unsubscribe: (key) => invoke("unsubscribe", { key }),
  refresh: (key, manual) => invoke("refresh", { key, manual: manual ?? false }),
  children: (key, parent) => invoke("children", { key, parent }),
  items: (key, bundle) => invoke("items", { key, bundle }),
  bundle: (key, bundle) => invoke("bundle", { key, bundle }),
  folder: (key, folder) => invoke("folder", { key, folder }),
  search: (query, limit) => invoke("search", { query, limit }),
  getSettings: () => invoke("get_settings"),
  setSettings: (value) => invoke("set_settings", { value }),
  createLocal: (title) => invoke("create_local", { title }),
  deleteLocal: (key) => invoke("delete_local", { key }),
  edit: (key, op) => invoke("edit", { key, op }),
  undo: (key) => invoke("undo", { key }),
  redo: (key) => invoke("redo", { key }),
  copy: (fromKey, source, toKey, dest) => invoke("copy", { fromKey, source, toKey, dest }),
  pending: (key) => invoke("pending", { key }),
  savePoint: (key, message) => invoke("save_point", { key, message }),
  history: (key, from) => invoke("history", { key, from }),
  historyPoint: (key, point) => invoke("history_point", { key, point }),
  historyItem: (key, point, id) => invoke("history_item", { key, point, id }),
  aaVersions: (key, id) => invoke("aa_versions", { key, id }),
  restore: (key, op) => invoke("restore", { key, op }),
  account: () => invoke("account"),
  loginStart: () => invoke("login_start"),
  loginWait: () => invoke("login_wait"),
  loginCancel: () => invoke("login_cancel"),
  logout: (deleteDrawer) => invoke("logout", { deleteDrawer }),
  drawerSummary: () => invoke("drawer_summary"),
  moveAnonRepos: (keys) => invoke("move_anon_repos", { keys }),
  moveRepo: (key, before) => invoke("move_repo", { key, before }),
  getView: () => invoke("get_view"),
  setView: (value) => invoke("set_view", { value }),
  openExternal: (url) => invoke("open_external", { url }),
  branches: (key) => invoke("branches", { key }),
  createBranch: (key, name, moveChanges) => invoke("create_branch", { key, name, moveChanges }),
  switchBranch: (key, name) => invoke("switch_branch", { key, name }),
  deleteBranch: (key, name) => invoke("delete_branch", { key, name }),
  discardChanges: (key) => invoke("discard_changes", { key }),
  bringDefault: (key) => invoke("bring_default", { key }),
  publishPreview: (key) => invoke("publish_preview", { key }),
  publish: (key, branch, message, allowCopy) => invoke("publish", { key, branch, message, allowCopy }),
  firstPublishCheck: (key) => invoke("first_publish_check", { key }),
  firstPublish: (key, name, pendingMessage) => invoke("first_publish", { key, name, pendingMessage }),
  proposalPreview: (key) => invoke("proposal_preview", { key }),
  sendProposal: (key, branch, message, allowCopy) => invoke("send_proposal", { key, branch, message, allowCopy }),
  withdrawProposal: (key, branch) => invoke("withdraw_proposal", { key, branch }),
  sentProposals: () => invoke("sent_proposals"),
  sentOverlap: (key, branch) => invoke("sent_overlap", { key, branch }),
  checkSent: (key) => invoke("check_sent", { key: key ?? null }),
  inbox: (key) => invoke("inbox", { key }),
  reviewOpen: (key, number) => invoke("review_open", { key, number }),
  review: (key, number, choices) => invoke("review", { key, number, choices }),
  reviewChanges: (key, number, choices, group) => invoke("review_changes", { key, number, choices, group }),
  reviewItem: (key, number, choices, bundle, id) => invoke("review_item", { key, number, choices, bundle, id }),
  acceptProposal: (key, number, head, seen, choices, reply) =>
    invoke("accept_proposal", { key, number, head, seen, choices, reply }),
  declineProposal: (key, number, reply) => invoke("decline_proposal", { key, number, reply }),
  proposalComments: (key, number) => invoke("proposal_comments", { key, number }),
  proposalActivity: () => invoke("proposal_activity"),
  addProposalComment: (key, number, body) => invoke("add_proposal_comment", { key, number, body }),
  startHere: (address) => invoke("start_here", { address }),
  startEmpty: (key) => invoke("start_empty", { key }),
  copyText: (text) => writeText(text),
  // 고르기 창은 취소하면 null이다. 여러 파일을 고르면 경로 배열이다
  pickMltFiles: async () => {
    const picked = await open({ multiple: true, filters: [{ name: "MLT", extensions: ["mlt", "txt"] }] });
    return picked && picked.length > 0 ? picked : null;
  },
  pickFolder: () => open({ directory: true }),
  pickSaveFile: (defaultName) => save({ defaultPath: defaultName, filters: [{ name: "MLT", extensions: ["mlt"] }] }),
  scanMlt: (paths, onProgress) => invoke("scan_mlt", { paths, onProgress: progressChannel(onProgress) }),
  rescanMlt: (path, encoding) => invoke("rescan_mlt", { path, encoding }),
  importMlt: (key, parent, files, onProgress) =>
    invoke("import_mlt", { key, parent, files, onProgress: progressChannel(onProgress) }),
  checkExport: (key, source, encoding) => invoke("check_export", { key, source, encoding }),
  exportMlt: (key, source, dest, encoding, onProgress) =>
    invoke("export_mlt", { key, source, dest, encoding, onProgress: progressChannel(onProgress) }),
};
