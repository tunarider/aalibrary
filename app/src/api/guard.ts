import type { AppError } from "./types";

// AppError["code"]와 어긋나면 컴파일되지 않는다
const CODE_SET = {
  bad_address: true, already_added: true, unknown_repo: true, unknown_bundle: true,
  not_found_or_private: true, network: true, not_aa_repo: true, needs_app_update: true, damaged: true, busy: true,
  internal: true, read_only: true, invalid_name: true, unknown_folder: true, unknown_entry: true, folder_cycle: true, bad_destination: true, unknown_point: true, not_empty: true, already_exists: true, io: true,
  login_required: true, login_expired: true, login_unavailable: true, login_denied: true, login_timeout: true,
  wrong_account: true, name_taken: true, remote_replaced: true, busy_remote: true, no_permission: true, push_declined: true, rate_limited: true,
  can_start: true, nothing_to_send: true, copy_not_ready: true, duplicate_ids: true,
  unknown_branch: true, invalid_branch_name: true, branch_exists: true, branch_in_use: true, branch_published: true, branch_delete_refused: true,
  copy_needed: true, copy_name_taken: true, proposal_changed: true, review_changed: true, proposal_closed: true, drawer_busy: true, branch_changed: true,
} satisfies Record<AppError["code"], true>;
const CODES: string[] = Object.keys(CODE_SET);

export function isAppError(e: unknown): e is AppError {
  return (
    typeof e === "object" && e !== null && "code" in e &&
    typeof e.code === "string" && CODES.includes(e.code)
  );
}
