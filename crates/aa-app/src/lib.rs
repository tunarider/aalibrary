//! 화면이 부르는 응용 계층. 화면 없이 시험할 수 있도록 Tauri에 기대지 않는다.

mod account;
mod address;
mod branch;
mod bring;
mod copy;
mod draft;
mod edit;
mod error;
mod export;
mod first_publish;
mod history;
mod import;
mod inbox;
mod library;
mod local;
mod outbox;
mod pending;
mod profile;
mod publish;
mod refs;
mod registry;
mod restore;
mod settings;
mod start;
mod sync;
mod view;

pub use account::{Credentials, Me};
pub use address::{RepoAddr, parse_address};
pub use branch::RemoteBranch;
pub use copy::{CopyDest, CopyOutcome, CopySource, IdPair};
pub use edit::{EditOp, EditOutcome};
pub use error::{AppError, DamageReason};
pub use export::{ExportCheck, ExportOutcome, ExportSource, Unmappable, file_stem};
pub use first_publish::{FirstPublishCheck, clean_repo_name};
pub use history::{HISTORY_PAGE, VERSION_SCAN};
pub use import::{
    ImportFile, ImportOutcome, MAX_MLT_BYTES, Progress, ScanResult, ScannedFile, SkipReason,
    Skipped,
};
pub use library::{Library, RemoteResolver};
pub use local::{LOCAL_OWNER, local_signature};
pub use profile::{
    DrawerSummary, MergedRepo, MoveReport, ProfileId, RenamedBranch, delete_profile, profile_dir,
};
pub use publish::INCOMING_REF;
pub use refs::{
    FORK, LOCAL_DEFAULT, ORIGIN, brought_ref, clean_branch_name, draft_ref, head_ref, pull_ref,
    pushed_ref, remote_ref,
};
pub use registry::{Registry, RepoEntry};
pub use restore::{RestoreOp, SavedTarget};
pub use settings::{load_settings, save_settings};
pub use sync::{RefreshNote, RefreshOutcome};
pub use view::{
    AaVersion, AcceptOutcome, BranchInfo, BranchProposal, BringOutcome, BundleInfo, BundleView,
    ChangeView, Children, Choice, ChoiceKey, ConflictView, EntryView, FolderInfo, HistoryPage,
    HitKind, Incoming, ItemAt, ItemInfo, ItemKind, Located, PendingView, Place, PointDetail,
    PointInfo, ProposalHead, ProposalPreview, PublishOutcome, PublishPreview, RepoInfo,
    ReviewConflict, ReviewGroup, ReviewView, SearchHit, SentProposal, SentState, SummaryView,
    Versions,
};
