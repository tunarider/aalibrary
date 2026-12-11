//! 화면에 넘기는 값. 모두 JSON으로 나간다.

use crate::error::AppError;
use aa_index::{BundleRow, FolderRow, ItemKind as RowKind, ItemRow};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoInfo {
    pub key: String,
    pub owner: String,
    pub name: String,
    /// 매니페스트의 제목. 빈 저장소는 `name`.
    pub title: String,
    /// 기록이 하나도 없다.
    pub empty: bool,
    /// 저장소 형식이 이 앱이 아는 것보다 높다.
    pub needs_app_update: bool,
    /// GitHub의 저장소와 이어져 있다.
    pub linked: bool,
    /// 연동돼 있고 주인이 로그인한 계정이다.
    pub owned: bool,
    /// 주인이 나이거나 마지막으로 확인한 쓸 권한이 있다.
    pub can_push: bool,
    pub default_branch: String,
    /// 지금 보는 브랜치.
    pub branch: String,
    /// 지금 브랜치를 고칠 수 있다.
    pub editable: bool,
    /// 지금 브랜치에 게시하지 않은 변경(초안)이 있다.
    pub dirty: bool,
    /// 지금 브랜치의 게시하지 않은 변경의 건수. `dirty`가 아니면 0.
    pub pending: usize,
    /// 받은 제안의 수(마지막 목록).
    pub inbox: usize,
    pub refreshed_at: Option<i64>,
    pub last_error: Option<AppError>,
}

/// 브랜치를 게시하면 올라가는 곳.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Place {
    /// 연동되지 않은 저장소.
    Local,
    /// 주인이 나인 그 저장소.
    Origin,
    /// 내 사본.
    Fork,
}

/// 보낸 제안의 상태.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SentState {
    Open,
    Accepted,
    Declined,
    Withdrawn,
}

/// 브랜치에서 보낸 제안.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchProposal {
    pub number: u64,
    pub state: SentState,
    pub url: String,
    pub reply: Option<String>,
}

/// 보낸 제안의 기록 하나(`proposals.json`의 항목). 저장소와 브랜치마다 가장 최근 것 하나만 둔다.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SentProposal {
    pub key: String,
    pub branch: String,
    pub number: u64,
    pub title: String,
    /// 보낸 시각(유닉스 초).
    pub sent_at: i64,
    /// 제안을 받은 저장소.
    pub target_owner: String,
    pub target_name: String,
    pub state: SentState,
    pub url: String,
    /// 받은 쪽이 남긴 답변.
    pub reply: Option<String>,
}

/// 지금 브랜치를 제안으로 보내기 전에 보여 줄 것.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProposalPreview {
    /// 브랜치가 올라가 있는(올라갈) 곳.
    pub place: Place,
    /// 보내기 전에 먼저 게시될 변경. 올릴 것이 없으면 None
    pub publish: Option<PublishPreview>,
    /// 기본 브랜치와의 차이(게시하지 않은 변경을 넣은 지금 모습 기준). 기본 브랜치가 앞서 간 것은 넣지 않는다.
    pub diff: SummaryView,
    /// 기본 브랜치보다 뒤처진 게시(커밋)의 수.
    pub behind: usize,
    /// 이 브랜치에서 보내 기다리는 제안.
    pub open: Option<BranchProposal>,
}

/// 셸이 제안을 열 때 쓰는 값.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProposalHead {
    pub branch: String,
    /// 받는 쪽의 브랜치(기본 브랜치).
    pub base: String,
    /// 브랜치가 올라가 있는 저장소의 주인: 주인이 나면 그 저장소의 주인, 아니면 사본의 주인.
    pub head_owner: String,
    pub title: String,
    pub body: String,
}

/// 브랜치 목록의 한 줄.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchInfo {
    pub name: String,
    pub is_default: bool,
    /// 기본 브랜치가 아니고 이 서랍이 고칠 수 있는 브랜치(`refs/heads/<b>`)다.
    pub mine: bool,
    pub editable: bool,
    /// 게시하면 올라가는 곳. 연동되지 않았으면 `Local`.
    pub place: Place,
    /// 지금 원격에 있다.
    pub published: bool,
    /// 원격에 있었는데 지워졌다.
    pub gone: bool,
    /// 원격의 같은 브랜치가 통째로 바뀌었다.
    pub replaced: bool,
    /// 게시하지 않은 변경의 건수.
    pub pending: usize,
    /// 기본 브랜치보다 뒤처진 게시(커밋)의 수.
    pub behind: usize,
    pub proposal: Option<BranchProposal>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderInfo {
    pub id: String,
    pub name: String,
    pub parent_id: Option<String>,
}

impl From<FolderRow> for FolderInfo {
    fn from(r: FolderRow) -> Self {
        FolderInfo {
            id: r.id,
            name: r.name,
            parent_id: r.parent_id,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BundleInfo {
    pub id: String,
    pub title: String,
    pub parent_id: Option<String>,
    pub tags: Vec<String>,
    pub source: Option<String>,
    pub aa_count: usize,
}

impl From<BundleRow> for BundleInfo {
    fn from(r: BundleRow) -> Self {
        BundleInfo {
            id: r.id,
            title: r.title,
            parent_id: r.parent_id,
            tags: r.tags,
            source: r.source,
            aa_count: r.aa_count,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Children {
    pub folders: Vec<FolderInfo>,
    pub bundles: Vec<BundleInfo>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ItemKind {
    Aa,
    Section,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemInfo {
    pub id: String,
    pub position: usize,
    pub kind: ItemKind,
    pub title: Option<String>,
    pub preview: String,
    pub tags: Vec<String>,
}

impl From<ItemRow> for ItemInfo {
    fn from(r: ItemRow) -> Self {
        ItemInfo {
            id: r.id,
            position: r.position,
            kind: match r.kind {
                RowKind::Aa => ItemKind::Aa,
                RowKind::Section => ItemKind::Section,
            },
            title: r.title,
            preview: r.preview,
            tags: r.tags,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum EntryView {
    Aa {
        id: String,
        title: Option<String>,
        tags: Vec<String>,
        body: String,
    },
    Section {
        id: String,
        title: String,
    },
}

impl From<aa_format::Entry> for EntryView {
    fn from(e: aa_format::Entry) -> Self {
        match e {
            aa_format::Entry::Aa(a) => EntryView::Aa {
                id: a.id,
                title: a.title,
                tags: a.tags,
                body: a.body,
            },
            aa_format::Entry::Section(s) => EntryView::Section {
                id: s.id,
                title: s.title,
            },
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BundleView {
    pub info: BundleInfo,
    /// 최상위부터 이 묶음이 든 폴더까지.
    pub folders: Vec<FolderInfo>,
    pub entries: Vec<EntryView>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum HitKind {
    Folder,
    Bundle,
    Aa,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub repo_key: String,
    pub repo_title: String,
    pub kind: HitKind,
    pub id: String,
    /// AA일 때 든 묶음.
    pub bundle_id: Option<String>,
    pub bundle_title: Option<String>,
    pub title: String,
    pub tags: Vec<String>,
    /// 최상위부터 이것이 든 폴더까지. 폴더 자신은 넣지 않는다.
    pub folders: Vec<FolderInfo>,
}

/// `aa_merge::Summary`의 필드를 camelCase로 그대로 옮긴 것.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SummaryView {
    pub manifest_modified: bool,
    pub aa_added: usize,
    pub aa_modified: usize,
    pub aa_removed: usize,
    pub aa_moved: usize,
    pub sections_changed: usize,
    pub bundles_added: usize,
    pub bundles_modified: usize,
    pub bundles_removed: usize,
    pub folders_added: usize,
    pub folders_modified: usize,
    pub folders_removed: usize,
}

impl From<aa_merge::Summary> for SummaryView {
    fn from(s: aa_merge::Summary) -> Self {
        SummaryView {
            manifest_modified: s.manifest_modified,
            aa_added: s.aa_added,
            aa_modified: s.aa_modified,
            aa_removed: s.aa_removed,
            aa_moved: s.aa_moved,
            sections_changed: s.sections_changed,
            bundles_added: s.bundles_added,
            bundles_modified: s.bundles_modified,
            bundles_removed: s.bundles_removed,
            folders_added: s.folders_added,
            folders_modified: s.folders_modified,
            folders_removed: s.folders_removed,
        }
    }
}

/// 저장 지점 이후 바뀐 것 하나. 이름과 제목은 화면에 바로 쓸 수 있게 담는다.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum ChangeView {
    RepoModified,
    FolderAdded {
        id: String,
        name: String,
    },
    FolderRemoved {
        id: String,
        name: String,
    },
    FolderModified {
        id: String,
        name: String,
    },
    BundleAdded {
        id: String,
        title: String,
    },
    BundleRemoved {
        id: String,
        title: String,
    },
    BundleModified {
        id: String,
        title: String,
    },
    BundleReordered {
        id: String,
        title: String,
    },
    /// `label`은 제목, 없으면 본문의 비어 있지 않은 첫 줄. `section`이면 구획이다.
    ItemAdded {
        bundle_id: String,
        id: String,
        label: String,
        section: bool,
    },
    /// `bundle_id`는 지워지기 전의 묶음.
    ItemRemoved {
        bundle_id: String,
        id: String,
        label: String,
        section: bool,
    },
    ItemModified {
        bundle_id: String,
        id: String,
        label: String,
        section: bool,
    },
    /// `bundle_id`는 옮겨 간 묶음.
    ItemMoved {
        bundle_id: String,
        id: String,
        label: String,
        section: bool,
    },
}

impl ChangeView {
    /// 검토에서 이 변경이 드는 무리(`ReviewGroup.id`): 묶음과 항목의 변경은 그 묶음의 ID, 저장소와 폴더의
    /// 변경은 "".
    pub(crate) fn group(&self) -> &str {
        match self {
            ChangeView::RepoModified
            | ChangeView::FolderAdded { .. }
            | ChangeView::FolderRemoved { .. }
            | ChangeView::FolderModified { .. } => "",
            ChangeView::BundleAdded { id, .. }
            | ChangeView::BundleRemoved { id, .. }
            | ChangeView::BundleModified { id, .. }
            | ChangeView::BundleReordered { id, .. } => id,
            ChangeView::ItemAdded { bundle_id, .. }
            | ChangeView::ItemRemoved { bundle_id, .. }
            | ChangeView::ItemModified { bundle_id, .. }
            | ChangeView::ItemMoved { bundle_id, .. } => bundle_id,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingView {
    pub summary: SummaryView,
    pub changes: Vec<ChangeView>,
    /// 내용이나 메타가 바뀐 묶음의 ID(새로 만든 것 포함, 지운 것 제외), 오름차순.
    pub bundles: Vec<String>,
    pub can_undo: bool,
    pub can_redo: bool,
}

/// 이력의 저장 지점 하나.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PointInfo {
    /// 커밋 ID(16진 40자).
    pub id: String,
    /// 만든 시각(유닉스 초).
    pub time: i64,
    pub message: String,
    /// 부모가 없다(저장소를 만든 지점). `summary`는 빈 저장소와의 차이다.
    pub first: bool,
    /// 첫 부모와의 차이. `unreadable`이면 모두 0이다.
    pub summary: SummaryView,
    /// 이 지점이나 그 부모의 모습을 읽을 수 없어 차이를 내지 못했다(`history`에서만 참이 될 수 있다).
    pub unreadable: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryPage {
    /// 최근 것이 먼저다.
    pub points: Vec<PointInfo>,
    /// 이어 읽을 저장 지점의 ID. 더 없으면 `None`.
    pub next: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PointDetail {
    pub point: PointInfo,
    /// 첫 부모의 ID.
    pub parent: Option<String>,
    /// `pending`과 같은 모양, 같은 순서.
    pub changes: Vec<ChangeView>,
}

/// 어느 저장 지점에서 항목이 있던 곳과 그 모습.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Located {
    pub bundle_id: String,
    pub bundle_title: String,
    pub entry: EntryView,
}

/// 저장 지점에서 항목의 전(부모에서의 모습)과 후.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemAt {
    pub before: Option<Located>,
    pub after: Option<Located>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AaVersion {
    pub point: PointInfo,
    /// 그 저장 지점에서의 모습. `None`이면 그때 지워졌다.
    pub at: Option<Located>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Versions {
    /// 최근 것이 먼저다.
    pub versions: Vec<AaVersion>,
    /// 훑은 범위 너머에 이력이 더 있다.
    pub truncated: bool,
    /// 훑은 저장 지점 중 읽을 수 없어 견주지 못하고 건너뛴 수.
    pub unreadable: usize,
    /// 지금(초안 포함) 그 AA가 있는 묶음과 그 모습. 지금 없으면 `None`.
    pub current: Option<Located>,
}

/// 게시하며 겹친 것 하나와 묻지 않고 고른 해결.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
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

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishPreview {
    /// 올라갈 변경(합친 뒤의 내용과 원격의 차이)
    pub outgoing: SummaryView,
    /// 먼저 받아 합칠 변경(main과 원격의 차이). 원격이 그대로면 None
    pub incoming: Option<SummaryView>,
    pub conflicts: Vec<ConflictView>,
    /// 병합이 구조를 바로잡은 건수(맨 위로 옮김 등)
    pub cleanups: usize,
    /// 게시하면 새로 올라가는 것이 있다(처음 게시, 가져온 기본 브랜치만 올리는 경우 포함).
    pub publishes: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishOutcome {
    /// 원격에 새 커밋을 올렸다.
    pub published: bool,
    /// 원격이 앞서 있어 받아 합친 뒤 올렸다.
    pub merged: bool,
    /// 합치며 겹친 것의 수(모두 기본값으로 풀었다).
    pub conflicts: usize,
    /// 게시한 브랜치.
    pub branch: String,
    /// 올라간 곳.
    pub place: Place,
}

/// 기본 브랜치의 변경 가져오기의 결과.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BringOutcome {
    /// 가져온 것이 있어 게시하지 않은 변경이 바뀌었다.
    pub changed: bool,
    /// 합치며 겹친 것과 묻지 않고 고른 해결.
    pub conflicts: Vec<ConflictView>,
}

/// 받은 제안 하나(`inbox.json`의 항목). 셸이 GitHub에서 받아 넘긴다.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Incoming {
    pub number: u64,
    pub title: String,
    /// 보낸 사람의 로그인 이름.
    pub author: String,
    /// 연 시각(유닉스 초).
    pub created_at: i64,
    pub body: String,
    /// 제안의 끝 커밋(16진 40자).
    pub head_sha: String,
    pub url: String,
    /// 내가 보낸 제안.
    pub mine: bool,
    /// 앱에서 검토할 수 없다(내용을 받아 본 뒤에 안다).
    pub unreadable: bool,
}

/// 겹친 것 하나를 가리키는 키. `aa_merge::ConflictKey`와 하나씩 맞는다.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChoiceKey {
    /// "manifest" | "folder" | "bundle" | "item"
    pub target: String,
    /// 매니페스트는 None.
    pub id: Option<String>,
    /// `ConflictView.field`와 같은 문자열.
    pub field: String,
    /// `field`가 "extra"일 때 그 키의 이름.
    pub extra: Option<String>,
}

/// 겹친 것에 고른 해결.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Choice {
    #[serde(flatten)]
    pub key: ChoiceKey,
    /// "published" | "other" | "keep_both" | "delete" | "keep"
    pub resolution: String,
}

/// 검토에서 겹친 것 하나. "published"는 기본 브랜치, "other"는 제안이다.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewConflict {
    #[serde(flatten)]
    pub key: ChoiceKey,
    /// 화면에 보일 이름. 매니페스트는 None
    pub label: Option<String>,
    /// 지금 적용한 해결.
    pub resolution: String,
    /// 고를 수 있는 해결. 첫째가 기본값이다.
    pub options: Vec<String>,
}

/// 검토의 변경을 묶음마다 모은 무리.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewGroup {
    /// 묶음 ID. 저장소와 폴더의 변경은 "".
    pub id: String,
    /// 묶음 제목. 저장소와 폴더의 변경은 "".
    pub title: String,
    /// 최상위부터 그 묶음이 든 폴더까지의 이름.
    pub path: Vec<String>,
    /// 그 무리의 변경 건수.
    pub count: usize,
}

/// 받은 제안의 검토: 기본 브랜치(전)와 제안을 합친 결과(후)의 차이.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewView {
    pub number: u64,
    /// 검토한 제안의 끝.
    pub head: String,
    /// 기본 브랜치의 끝.
    pub base: String,
    pub summary: SummaryView,
    /// 변경의 건수.
    pub total: usize,
    /// 폴더 경로순, 그 안에서 묶음 제목순.
    pub groups: Vec<ReviewGroup>,
    pub conflicts: Vec<ReviewConflict>,
}

/// 제안 수락의 결과.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AcceptOutcome {
    /// 기본 브랜치에 올린 커밋.
    pub commit: String,
    /// 합치며 겹친 것의 수.
    pub conflicts: usize,
}
