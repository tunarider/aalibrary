//! 저장 지점의 이력 읽기.
//!
//! 이력은 지금 브랜치의 바탕(`Work::base`)에서 첫 부모만 따라간 사슬이다. 초안은 이력에 없다(정한 것 25). 저장 지점 하나를 볼 때는 부모와 blob이 다른 묶음만 읽는다.

use crate::error::AppError;
use crate::library::{Library, lock};
use crate::pending::{changed_bundles, describe, partial_snapshots};
use crate::view::{
    AaVersion, HistoryPage, ItemAt, Located, PointDetail, PointInfo, SummaryView, Versions,
};
use aa_format::{Aa, Bundle, Entry, Snapshot};
use aa_git::{Oid, Store};
use aa_merge::Change;

/// `history`가 한 번에 내는 저장 지점 수.
pub const HISTORY_PAGE: usize = 30;
/// `aa_versions`가 끝에서부터 훑는 저장 지점 수.
pub const VERSION_SCAN: usize = 200;

/// 저장 지점 하나와 그 첫 부모의 차이. 양쪽 스냅샷은 바뀐 묶음만 든 부분 스냅샷이다.
struct Point {
    commit: Oid,
    parent: Option<Oid>,
    old: Snapshot,
    new: Snapshot,
    changes: Vec<Change>,
}

impl Point {
    fn read(store: &Store, commit: Oid) -> Result<Point, AppError> {
        let parent = store.parents(commit)?.first().copied();
        let (old, new) = partial_snapshots(store, parent, commit)?;
        let changes = aa_merge::diff(&old, &new);
        Ok(Point {
            commit,
            parent,
            old,
            new,
            changes,
        })
    }

    fn info(&self, store: &Store) -> Result<PointInfo, AppError> {
        header_info(
            store,
            self.commit,
            self.parent,
            SummaryView::from(aa_merge::summarize(&self.changes)),
            false,
        )
    }
}

/// 커밋 머리(ID, 시각, 설명, 부모)만으로 채우는 부분과 받은 요약으로 `PointInfo`를 만든다.
fn header_info(
    store: &Store,
    commit: Oid,
    parent: Option<Oid>,
    summary: SummaryView,
    unreadable: bool,
) -> Result<PointInfo, AppError> {
    Ok(PointInfo {
        id: commit.to_string(),
        time: store.time(commit)?,
        // git 명령으로 만든 커밋은 설명 끝에 줄바꿈이 붙는다.
        message: store
            .message(commit)?
            .trim_end_matches(['\n', '\r'])
            .to_string(),
        first: parent.is_none(),
        summary,
        unreadable,
    })
}

/// 그 저장 지점의 내용 때문에 난 오류인가: 깨진 묶음, 폴더, 매니페스트, 앱보다 새 형식, AA 저장소가 아님.
/// git 객체를 찾지 못한 것 같은 다른 오류는 `Internal`이라 여기에 들지 않는다.
fn is_content_error(e: &AppError) -> bool {
    matches!(
        e,
        AppError::Damaged { .. } | AppError::NeedsAppUpdate | AppError::NotAaRepo
    )
}

/// 이력 한 줄. 내용을 읽을 수 없는 지점은 머리만 채우고 `unreadable`로 표시한다.
fn row(store: &Store, commit: Oid) -> Result<PointInfo, AppError> {
    match Point::read(store, commit) {
        Ok(p) => p.info(store),
        Err(e) if is_content_error(&e) => {
            let parent = store.parents(commit)?.first().copied();
            header_info(
                store,
                commit,
                parent,
                SummaryView::from(aa_merge::Summary::default()),
                true,
            )
        }
        Err(e) => Err(e),
    }
}

fn unknown_point(key: &str, point: &str) -> AppError {
    AppError::UnknownPoint {
        key: key.into(),
        point: point.into(),
    }
}

/// `id`인 항목(구획 포함)을 묶음 ID순으로 찾아 처음 것을 낸다. 같은 ID가 겹치면 diff처럼 처음 것만 본다.
pub(crate) fn find_entry<'a>(bundles: &'a [Bundle], id: &str) -> Option<(&'a Bundle, &'a Entry)> {
    bundles
        .iter()
        .find_map(|b| b.entries.iter().find(|e| e.id() == id).map(|e| (b, e)))
}

pub(crate) fn located(bundle: &Bundle, entry: &Entry) -> Located {
    Located {
        bundle_id: bundle.meta.id.clone(),
        bundle_title: bundle.meta.title.clone(),
        entry: entry.clone().into(),
    }
}

/// 구획은 AA가 아니므로 없는 것으로 본다.
fn find_aa<'a>(bundles: &'a [Bundle], id: &str) -> Option<(&'a Bundle, &'a Aa)> {
    match find_entry(bundles, id)? {
        (b, Entry::Aa(a)) => Some((b, a)),
        (_, Entry::Section(_)) => None,
    }
}

fn located_aa(bundle: &Bundle, aa: &Aa) -> Located {
    located(bundle, &Entry::Aa(aa.clone()))
}

/// 두 모습 사이에서 바뀐 묶음만 보고 판단한 그 AA의 뒤쪽 자리. 후 쪽에 있으면 그 자리, 전 쪽에만 있으면
/// 지워진 것(`Some(None)`), 어느 쪽에도 없으면 이 차이로는 모른다(`None`).
fn seen_after(old: &[Bundle], new: &[Bundle], id: &str) -> Option<Option<Located>> {
    if let Some((b, a)) = find_aa(new, id) {
        return Some(Some(located_aa(b, a)));
    }
    find_aa(old, id).map(|_| None)
}

/// 커밋의 묶음을 묶음 ID순으로 하나씩 읽어 그 AA를 찾는다. 모든 묶음을 읽을 수도 있는 느린 길이다:
/// 훑은 저장 지점과 초안 어디에서도 그 AA를 보지 못했을 때(훑는 범위보다 오래 손대지 않았거나 모르는 ID)만 쓴다.
fn search_aa(store: &Store, commit: Oid, id: &str) -> Result<Option<Located>, AppError> {
    for (bundle_id, blob) in store.bundle_blobs(commit)? {
        let bundle = store.read_bundle_at(blob, &aa_format::bundle_path(&bundle_id))?;
        if let Some((b, e)) = find_entry(std::slice::from_ref(&bundle), id) {
            return Ok(match e {
                Entry::Aa(a) => Some(located_aa(b, a)),
                Entry::Section(_) => None,
            });
        }
    }
    Ok(None)
}

impl Library {
    /// 저장소와 저장된 모습의 끝. 기록이 없으면 끝은 `None`.
    fn saved_tip(&self, key: &str) -> Result<(Store, Option<Oid>), AppError> {
        let entry = self.entry(key)?;
        let store = Store::open(&self.entry_path(&entry)?)?;
        let tip = self.work(&entry, &store)?.base;
        Ok((store, tip))
    }

    /// `point`가 이력 위의 저장 지점이면 그 커밋. 끝에서 첫 부모를 따라 찾으며 찾는 즉시 멈춘다.
    /// 부를 때마다 끝에서 다시 걷는다: 깊이만큼 커밋 머리를 읽고(O(깊이)) 트리나 blob은 읽지 않는다.
    /// 저장 지점이 수만 개까지는 문제가 없다.
    /// ID는 커밋의 16진 40자 그대로여야 한다(짧은 ID나 대문자는 받지 않는다).
    pub(crate) fn locate(
        &self,
        key: &str,
        store: &Store,
        tip: Option<Oid>,
        point: &str,
    ) -> Result<Oid, AppError> {
        let unknown = || unknown_point(key, point);
        let target = Oid::from_str(point)
            .ok()
            .filter(|o| o.to_string() == point)
            .ok_or_else(unknown)?;
        let mut next = tip;
        while let Some(commit) = next {
            if commit == target {
                return Ok(commit);
            }
            next = store.parents(commit)?.first().copied();
        }
        Err(unknown())
    }

    /// `from`이 없으면 끝에서, 있으면 그 저장 지점부터 `HISTORY_PAGE`개. 최근 것이 먼저다.
    ///
    /// 저장 지점은 부모와 견주는 데 읽어야 하는 것(양쪽의 매니페스트와 폴더, 양쪽에서 blob이 다른 묶음)을
    /// 하나라도 읽을 수 없으면 `unreadable`이다. 그래서 그 지점 자신의 모습이 깨졌을 때도, 부모의 모습 중
    /// 이 지점이 바꾼 파일이 깨졌을 때도 표시된다. 그런 줄도 머리(ID, 시각, 설명, `first`)는 채워 내고
    /// 요약은 모두 0이며, `next`는 평소처럼 이어진다. 저장소를 모르거나 커밋을 걷지 못하면 호출이 실패한다.
    pub fn history(&self, key: &str, from: Option<&str>) -> Result<HistoryPage, AppError> {
        let (store, tip) = self.saved_tip(key)?;
        let start = match from {
            Some(point) => self.locate(key, &store, tip, point)?,
            None => match tip {
                Some(tip) => tip,
                None => {
                    return Ok(HistoryPage {
                        points: Vec::new(),
                        next: None,
                    });
                }
            },
        };
        // 하나 더 읽어 다음 쪽이 있는지 안다.
        let mut chain = store.first_parents(start, HISTORY_PAGE + 1)?;
        let next = if chain.len() > HISTORY_PAGE {
            chain.pop().map(|c| c.to_string())
        } else {
            None
        };
        let points = chain
            .into_iter()
            .map(|c| row(&store, c))
            .collect::<Result<_, _>>()?;
        Ok(HistoryPage { points, next })
    }

    /// 저장 지점과 첫 부모의 차이를 `pending`과 같은 모양, 같은 순서로 낸다.
    /// 읽을 수 없는 지점이면 그 오류(`Damaged` 등)를 그대로 낸다.
    pub fn history_point(&self, key: &str, point: &str) -> Result<PointDetail, AppError> {
        let (store, tip) = self.saved_tip(key)?;
        let commit = self.locate(key, &store, tip, point)?;
        let p = Point::read(&store, commit)?;
        let (changes, _) = describe(&p.changes, &p.old, &p.new);
        Ok(PointDetail {
            point: p.info(&store)?,
            parent: p.parent.map(|c| c.to_string()),
            changes,
        })
    }

    /// 그 저장 지점에서 `id`의 전(부모에서의 모습)과 후. 바뀐 묶음 안에서만 찾는다.
    /// 어느 쪽에도 없으면 `UnknownEntry`(어느 묶음인지 모르므로 `bundle`은 빈 문자열).
    pub fn history_item(&self, key: &str, point: &str, id: &str) -> Result<ItemAt, AppError> {
        let (store, tip) = self.saved_tip(key)?;
        let commit = self.locate(key, &store, tip, point)?;
        let parent = store.parents(commit)?.first().copied();
        let (old, new) = crate::pending::changed_bundles(&store, parent, commit)?;
        let before = find_entry(&old, id).map(|(b, e)| located(b, e));
        let after = find_entry(&new, id).map(|(b, e)| located(b, e));
        if before.is_none() && after.is_none() {
            return Err(AppError::UnknownEntry {
                key: key.into(),
                bundle: String::new(),
                entry: id.into(),
            });
        }
        Ok(ItemAt { before, after })
    }

    /// 끝에서 `VERSION_SCAN`개까지 훑어 그 AA가 생겼거나 내용이 바뀌었거나 지워진 저장 지점만 모은다.
    ///
    /// 항목이 생기거나 지워지거나 내용이 바뀌거나 다른 묶음으로 옮겨지면 그 항목이 든 묶음은 양쪽 다 blob이
    /// 바뀐다. 그래서 저장 지점마다 바뀐 묶음만 읽어 양쪽에서 찾으면 되고, 끝에서 AA가 어디 있는지 미리 알
    /// 필요가 없다(색인은 초안을 담으므로 쓰지 않는다). 양쪽 다 없으면 그 지점에서 바뀌지 않은 것이다.
    /// 읽을 수 없는 지점(`history`의 `unreadable`과 같은 규칙)은 건너뛰고 `unreadable`에 센다.
    ///
    /// `current`는 지금(초안 포함) 그 AA의 자리와 모습이다. 훑으며 그 AA를 처음(가장 최근에) 본 지점의 후 쪽이
    /// 저장된 끝에서의 자리다(내용이 같아 목록에 들지 않는 옮김도 포함). 전 쪽에만 있으면 그때 지워졌다.
    /// 그 위에 초안과 저장된 끝의 차이를 같은 규칙으로 얹는다. 둘 다로 정하지 못하면(그 AA를 보기 전에 읽을 수
    /// 없는 지점을 만났거나, 훑은 범위와 초안 어디에도 없으면) 지금 모습을 직접 찾는다.
    /// 지금 모습을 읽을 수 없으면 그 오류를 낸다.
    pub fn aa_versions(&self, key: &str, id: &str) -> Result<Versions, AppError> {
        let entry = self.entry(key)?;
        let store = Store::open(&self.entry_path(&entry)?)?;
        // 저장된 끝과 초안을 한 쌍으로 읽는다(편집 중이 아닌 순간의 것)
        let (tip, draft) = {
            let edit_lock = self.edit_lock(key);
            let _serial = lock(&edit_lock);
            let work = self.work(&self.entry(key)?, &store)?;
            (work.base, store.tip(&work.draft_ref)?)
        };
        let Some(tip) = tip else {
            return Ok(Versions {
                versions: Vec::new(),
                truncated: false,
                unreadable: 0,
                current: None,
            });
        };
        let mut chain = store.first_parents(tip, VERSION_SCAN + 1)?;
        let truncated = chain.len() > VERSION_SCAN;
        chain.truncate(VERSION_SCAN);
        let mut versions = Vec::new();
        let mut unreadable = 0;
        // 저장된 끝에서의 자리. 바깥 None은 아직 모른다는 뜻이다
        let mut saved: Option<Option<Located>> = None;
        // 그 AA를 보기 전에 읽을 수 없는 지점을 지났으면 훑은 것으로는 자리를 정할 수 없다
        let mut unsure = false;
        for commit in chain {
            let parent = store.parents(commit)?.first().copied();
            let (old, new) = match partial_snapshots(&store, parent, commit) {
                Ok(pair) => pair,
                Err(e) if is_content_error(&e) => {
                    unreadable += 1;
                    if saved.is_none() {
                        unsure = true;
                    }
                    continue;
                }
                Err(e) => return Err(e),
            };
            if saved.is_none() && !unsure {
                saved = seen_after(&old.bundles, &new.bundles, id);
            }
            let before = find_aa(&old.bundles, id);
            let after = find_aa(&new.bundles, id);
            let changed = match (before, after) {
                (None, None) => false,
                // 제목, 태그, 본문, 모르는 키. 위치와 묶음은 보지 않는다.
                (Some((_, o)), Some((_, n))) => o != n,
                _ => true,
            };
            if !changed {
                continue;
            }
            let at = after.map(|(b, a)| located(b, &Entry::Aa(a.clone())));
            let changes = aa_merge::diff(&old, &new);
            let p = Point {
                commit,
                parent,
                old,
                new,
                changes,
            };
            versions.push(AaVersion {
                point: p.info(&store)?,
                at,
            });
        }
        let mut current = if unsure { None } else { saved };
        let working = draft.unwrap_or(tip);
        if working != tip {
            let (old, new) = changed_bundles(&store, Some(tip), working)?;
            if let Some(seen) = seen_after(&old, &new, id) {
                current = Some(seen);
            }
        }
        let current = match current {
            Some(c) => c,
            None => search_aa(&store, working, id)?,
        };
        Ok(Versions {
            versions,
            truncated,
            unreadable,
            current,
        })
    }
}
