//! 원격과 주고받기. 원격은 설정에 등록하지 않고 매번 URL로 연다(익명 원격).
//! 토큰은 credentials 콜백에서만 쓰이고 설정 파일, URL, 오류 값에 남지 않는다.

use std::cell::{Cell, RefCell};
use std::sync::Once;

use git2::{Direction, FetchOptions, Oid, PushOptions, RemoteCallbacks};

use crate::{GitError, Store};

/// credentials 콜백을 이 횟수보다 많이 부르면 인증 실패로 본다(무한 재시도 방지).
const MAX_CREDENTIAL_CALLS: u32 = 2;
/// libgit2의 "얕은 저장소를 전부 받기" 깊이(GIT_FETCH_DEPTH_UNSHALLOW).
const UNSHALLOW_DEPTH: i32 = i32::MAX;
const OUTGOING_REF: &str = "refs/aalib/outgoing";
const HEADS_PREFIX: &str = "refs/heads/";
const TOKEN_USER: &str = "x-access-token";

/// 강제와 삭제, 브랜치 밖으로 올리는 것, 와일드카드(`*`)를 막는다.
fn check_push_refspec(refspec: &str) -> Result<(), GitError> {
    let ok = !refspec.starts_with('+')
        && !refspec.contains('*')
        && refspec.split_once(':').is_some_and(|(src, dst)| {
            !src.is_empty() && dst.starts_with("refs/heads/") && dst.len() > "refs/heads/".len()
        });
    if ok {
        Ok(())
    } else {
        Err(GitError::UnsafeRefspec)
    }
}

/// 인증 시도 기록. 콜백이 끝난 뒤 오류를 `GitError::Auth`로 바꿀지 정한다.
#[derive(Default)]
struct AuthState {
    calls: Cell<u32>,
    gave_up: Cell<bool>,
}

fn callbacks<'a>(token: Option<&'a str>, auth: &'a AuthState) -> RemoteCallbacks<'a> {
    let mut cb = RemoteCallbacks::new();
    cb.credentials(move |_url, _user, allowed| {
        auth.calls.set(auth.calls.get() + 1);
        let usable = allowed.contains(git2::CredentialType::USER_PASS_PLAINTEXT);
        match token {
            Some(t) if usable && auth.calls.get() <= MAX_CREDENTIAL_CALLS => {
                git2::Cred::userpass_plaintext(TOKEN_USER, t)
            }
            _ => {
                auth.gave_up.set(true);
                Err(git2::Error::from_str("인증 정보가 없거나 거부되었습니다"))
            }
        }
    });
    cb
}

/// 인증을 포기했거나 서버가 인증 오류를 돌려줬으면 `Auth`, 아니면 `classify`.
fn map_err(e: git2::Error, auth: &AuthState) -> GitError {
    if auth.gave_up.get() || e.code() == git2::ErrorCode::Auth {
        GitError::Auth
    } else {
        classify(e)
    }
}

/// 전송 오류를 나눈다: 네트워크·TLS와 시간 초과는 `Network`, HTTP 403은 `Forbidden`, 나머지는 `Git`.
fn classify(e: git2::Error) -> GitError {
    if e.code() == git2::ErrorCode::Timeout {
        return GitError::Network;
    }
    match e.class() {
        git2::ErrorClass::Net | git2::ErrorClass::Ssl => GitError::Network,
        git2::ErrorClass::Http if e.message().contains("403") => GitError::Forbidden,
        _ => GitError::Git(e),
    }
}

/// 서버가 ref 갱신을 거절한 사유를 분류한다. 원격이 앞선 경우만 `NotFastForward`다.
fn classify_rejection(status: &str) -> GitError {
    if status.contains("non-fast-forward") || status.contains("fetch first") {
        GitError::NotFastForward
    } else {
        GitError::PushDeclined {
            reason: status.to_string(),
        }
    }
}

/// 서버에 연결할 때까지 기다리는 시간(밀리초).
const CONNECT_TIMEOUT_MS: i32 = 15_000;
/// 연결한 뒤 한 번 읽거나 쓸 때까지 기다리는 시간(밀리초). 편집 잠금을 잡은 채 받거나 올리므로,
/// 반쯤 끊긴 연결이 그 저장소의 편집을 앱이 끝날 때까지 막지 않게 한다.
const SERVER_TIMEOUT_MS: i32 = 60_000;

static ISOLATE: Once = Once::new();

/// 사용자의 git 전역 설정(`~/.gitconfig`의 `insteadOf`, 프록시 등)을 읽지 않게 하고,
/// 서버 연결과 읽기·쓰기에 시간 제한을 둔다(libgit2의 기본값은 제한 없음).
/// 다른 libgit2 호출보다 먼저, 프로세스 시작 직후에 부른다. 여러 번 불러도 한 번만 실행된다.
pub fn isolate_from_user_config() -> Result<(), GitError> {
    let mut result = Ok(());
    ISOLATE.call_once(|| {
        for level in [
            git2::ConfigLevel::Global,
            git2::ConfigLevel::XDG,
            git2::ConfigLevel::System,
            git2::ConfigLevel::ProgramData,
        ] {
            // 안전 조건: 검색 경로는 libgit2 전역 상태이고 스레드 안전하지 않다.
            // 다른 스레드가 libgit2를 쓰기 전, 시작 시점에 `Once`로 한 번만 바꾼다.
            if let Err(e) = unsafe { git2::opts::set_search_path(level, "") } {
                result = Err(GitError::Git(e));
                return;
            }
        }
        // 안전 조건: 위와 같다. 시간 제한도 libgit2 전역 상태라 시작 시점에 한 번만 바꾼다.
        let timeouts = unsafe {
            git2::opts::set_server_connect_timeout_in_milliseconds(CONNECT_TIMEOUT_MS)
                .and_then(|()| git2::opts::set_server_timeout_in_milliseconds(SERVER_TIMEOUT_MS))
        };
        if let Err(e) = timeouts {
            result = Err(GitError::Git(e));
        }
    });
    result
}

/// 원격의 ref 목록 요약: (ref가 하나도 없는지, 기본 브랜치 ref 이름).
fn probe(url: &str, token: Option<&str>) -> Result<(bool, Option<String>), GitError> {
    let auth = AuthState::default();
    let mut remote = git2::Remote::create_detached(url)?;
    let conn = remote
        .connect_auth(Direction::Fetch, Some(callbacks(token, &auth)), None)
        .map_err(|e| map_err(e, &auth))?;
    let empty = conn.list()?.is_empty();
    let default = conn
        .default_branch()
        .ok()
        .and_then(|b| b.as_str().ok().map(str::to_owned));
    Ok((empty, default))
}

/// 원격의 `refs/heads/*` 요약. 이름은 `refs/heads/`를 뗀 것이고 이름순이다.
#[derive(Debug, Clone, PartialEq)]
pub struct RemoteHeads {
    pub default_branch: Option<String>,
    pub branches: Vec<(String, Oid)>,
}

/// 원격의 브랜치 목록과 기본 브랜치.
fn list_heads(url: &str, token: Option<&str>) -> Result<RemoteHeads, GitError> {
    let auth = AuthState::default();
    let mut remote = git2::Remote::create_detached(url)?;
    let conn = remote
        .connect_auth(Direction::Fetch, Some(callbacks(token, &auth)), None)
        .map_err(|e| map_err(e, &auth))?;
    let mut branches: Vec<(String, Oid)> = conn
        .list()?
        .iter()
        .filter_map(|h| Some((h.name().strip_prefix(HEADS_PREFIX)?.to_owned(), h.oid())))
        .collect();
    branches.sort();
    let default_branch = conn
        .default_branch()
        .ok()
        .and_then(|b| b.as_str().map(str::to_owned).ok())
        .and_then(|b| b.strip_prefix(HEADS_PREFIX).map(str::to_owned));
    Ok(RemoteHeads {
        default_branch,
        branches,
    })
}

/// 이름공간은 소문자 알파벳만 받는다(refspec에 끼어드는 것을 막는다).
fn check_space(space: &str) -> Result<(), GitError> {
    if !space.is_empty() && space.bytes().all(|b| b.is_ascii_lowercase()) {
        Ok(())
    } else {
        Err(GitError::UnsafeRefspec)
    }
}

/// 원격에 ref가 하나도 없으면 `true`.
pub fn remote_is_empty(url: &str, token: Option<&str>) -> Result<bool, GitError> {
    Ok(probe(url, token)?.0)
}

impl Store {
    /// `refs/heads/*`를 그대로 받는 bare 저장소를 만든다. 원격이 비어 있어도 성공한다.
    pub fn clone_bare(
        url: &str,
        path: &std::path::Path,
        depth: Option<u32>,
        token: Option<&str>,
    ) -> Result<Store, GitError> {
        let store = Store::init_bare(path)?;
        let (empty, default_branch) = probe(url, token)?;
        if empty {
            return Ok(store);
        }
        store.fetch(url, &["refs/heads/*:refs/heads/*"], depth, token)?;
        // HEAD가 원격의 기본 브랜치를 가리키게 한다.
        if let Some(branch) = default_branch
            && store.repo.find_reference(&branch).is_ok()
        {
            store.repo.set_head(&branch)?;
        }
        Ok(store)
    }

    pub fn fetch(
        &self,
        url: &str,
        refspecs: &[&str],
        depth: Option<u32>,
        token: Option<&str>,
    ) -> Result<(), GitError> {
        let depth = depth.map(|d| i32::try_from(d).unwrap_or(i32::MAX));
        self.fetch_with_depth(url, refspecs, depth, token)
    }

    /// 얕은 저장소의 기록을 전부 받는다.
    pub fn unshallow(
        &self,
        url: &str,
        refspecs: &[&str],
        token: Option<&str>,
    ) -> Result<(), GitError> {
        self.fetch_with_depth(url, refspecs, Some(UNSHALLOW_DEPTH), token)
    }

    fn fetch_with_depth(
        &self,
        url: &str,
        refspecs: &[&str],
        depth: Option<i32>,
        token: Option<&str>,
    ) -> Result<(), GitError> {
        let auth = AuthState::default();
        let mut opts = FetchOptions::new();
        opts.remote_callbacks(callbacks(token, &auth));
        if let Some(d) = depth {
            opts.depth(d);
        }
        let mut remote = self.repo.remote_anonymous(url)?;
        remote
            .fetch(refspecs, Some(&mut opts), None)
            .map_err(|e| map_err(e, &auth))
    }

    /// 강제 없이 올린다. 원격이 앞서 있으면 `NotFastForward`, 그 밖의 서버 거절은 `PushDeclined`.
    /// 전송 전에 refspec을 검사한다: `+`로 시작하거나, `*`가 들었거나, 보낼 쪽이 비었거나, 받는 쪽이
    /// `refs/heads/`가 아니면 `UnsafeRefspec`.
    pub fn push(&self, url: &str, refspec: &str, token: &str) -> Result<(), GitError> {
        check_push_refspec(refspec)?;
        let auth = AuthState::default();
        let rejected: RefCell<Option<String>> = RefCell::new(None);
        let mut cb = callbacks(Some(token), &auth);
        cb.push_update_reference(|_refname, status| {
            if let Some(reason) = status {
                *rejected.borrow_mut() = Some(reason.to_string());
            }
            Ok(())
        });
        let mut opts = PushOptions::new();
        opts.remote_callbacks(cb);
        let mut remote = self.repo.remote_anonymous(url)?;
        let result = remote.push(&[refspec], Some(&mut opts));
        let reason = rejected.borrow().clone();
        match result {
            Ok(()) => match reason {
                Some(r) => Err(classify_rejection(&r)),
                None => Ok(()),
            },
            // 로컬 전송 등 일부 전송은 비빨리감기 거절을 오류로 알린다.
            Err(e) if e.code() == git2::ErrorCode::NotFastForward => Err(GitError::NotFastForward),
            Err(e) => Err(map_err(e, &auth)),
        }
    }

    /// 원격의 `refs/heads/<branch>`를 `into_ref`로 강제로 받는다.
    /// 원격이 비었거나 그 브랜치가 없으면 `into_ref`를 건드리지 않고 `None`.
    pub fn fetch_branch(
        &self,
        url: &str,
        branch: &str,
        into_ref: &str,
        token: Option<&str>,
    ) -> Result<Option<Oid>, GitError> {
        self.fetch_ref(url, &format!("refs/heads/{branch}"), into_ref, token)
    }

    /// 원격의 `remote_ref`를 `into_ref`로 강제로 받는다. 원격에 없으면 `into_ref`를 건드리지 않고 `None`.
    fn fetch_ref(
        &self,
        url: &str,
        remote_ref: &str,
        into_ref: &str,
        token: Option<&str>,
    ) -> Result<Option<Oid>, GitError> {
        let exists = {
            let auth = AuthState::default();
            let mut remote = git2::Remote::create_detached(url)?;
            let conn = remote
                .connect_auth(Direction::Fetch, Some(callbacks(token, &auth)), None)
                .map_err(|e| map_err(e, &auth))?;
            conn.list()?.iter().any(|h| h.name() == remote_ref)
        };
        if !exists {
            return Ok(None);
        }
        self.fetch(url, &[&format!("+{remote_ref}:{into_ref}")], None, token)?;
        self.tip(into_ref)
    }

    /// 원격의 `refs/heads/*`를 `refs/remotes/<space>/*`로 강제로 받고, 원격에 없는 것은 지운다.
    /// 원격에 브랜치가 없으면 그 이름공간을 모두 지우고 빈 목록을 돌려준다.
    /// 다른 이름공간은 건드리지 않는다. `space`는 `[a-z]+`만 받는다(아니면 `UnsafeRefspec`).
    pub fn fetch_heads(
        &self,
        url: &str,
        space: &str,
        token: Option<&str>,
    ) -> Result<RemoteHeads, GitError> {
        check_space(space)?;
        let heads = list_heads(url, token)?;
        let prefix = format!("refs/remotes/{space}/");
        // 받기 전에 지운다: 원격에서 `a`가 사라지고 `a/b`가 생기면 옛 `a`가 새 ref를 막는다(반대도 같다).
        for (name, _) in self.refs_under(&prefix)? {
            if heads
                .branches
                .binary_search_by(|(b, _)| b.as_str().cmp(&name))
                .is_err()
            {
                self.delete_ref(&format!("{prefix}{name}"))?;
            }
        }
        if !heads.branches.is_empty() {
            self.fetch(url, &[&format!("+refs/heads/*:{prefix}*")], None, token)?;
        }
        Ok(heads)
    }

    /// 원격의 `refs/pull/<number>/head`를 `into_ref`로 강제로 받는다. 없으면 `into_ref`를 건드리지 않고 `None`.
    pub fn fetch_pull(
        &self,
        url: &str,
        number: u64,
        into_ref: &str,
        token: Option<&str>,
    ) -> Result<Option<Oid>, GitError> {
        self.fetch_ref(url, &format!("refs/pull/{number}/head"), into_ref, token)
    }

    /// `commit`을 임시 ref로 두고 `refs/heads/<branch>`로 강제 없이 올린다.
    /// 성공하든 실패하든 임시 ref를 지워 본다. 지우지 못해도 결과는 올리기의 것이다(올리기에 성공했는데
    /// 오류를 내면 부르는 쪽이 올라가지 않았다고 본다). 남은 임시 ref는 다음에 덮어쓴다. 오류는 `push`와 같다.
    pub fn push_commit(
        &self,
        url: &str,
        commit: Oid,
        branch: &str,
        token: &str,
    ) -> Result<(), GitError> {
        self.force_ref(OUTGOING_REF, commit)?;
        let result = self.push(url, &format!("{OUTGOING_REF}:refs/heads/{branch}"), token);
        let _ = self.delete_ref(OUTGOING_REF);
        result
    }

    pub fn is_shallow(&self) -> bool {
        self.repo.is_shallow()
    }

    /// 공통 조상. 없으면 `None`.
    pub fn merge_base(&self, a: Oid, b: Oid) -> Result<Option<Oid>, GitError> {
        match self.repo.merge_base(a, b) {
            Ok(oid) => Ok(Some(oid)),
            Err(e) if e.code() == git2::ErrorCode::NotFound => Ok(None),
            Err(e) => Err(e.into()),
        }
    }

    /// `ancestor`가 `descendant`의 조상이거나 같은 커밋이면 `true`.
    pub fn is_ancestor(&self, ancestor: Oid, descendant: Oid) -> Result<bool, GitError> {
        if ancestor == descendant {
            return Ok(true);
        }
        Ok(self.repo.graph_descendant_of(descendant, ancestor)?)
    }
}

#[cfg(test)]
mod tests {
    use super::{AuthState, classify, classify_rejection, isolate_from_user_config, map_err};
    use crate::testutil::*;
    use crate::*;
    use git2::{ErrorClass, ErrorCode};

    #[test]
    fn clone_then_read() {
        let (remote_dir, remote, c1) = remote_with_one_commit();
        let local_dir = tempfile::tempdir().unwrap();
        let local = Store::clone_bare(&url(&remote_dir), local_dir.path(), None, None).unwrap();
        assert_eq!(local.tip("refs/heads/main").unwrap(), Some(c1));
        assert_eq!(
            local.read_snapshot(c1).unwrap(),
            remote.read_snapshot(c1).unwrap()
        );
    }

    #[test]
    fn empty_remote_is_not_an_error() {
        let remote_dir = tempfile::tempdir().unwrap();
        Store::init_bare(remote_dir.path()).unwrap();
        assert!(remote_is_empty(&url(&remote_dir), None).unwrap());
        let local_dir = tempfile::tempdir().unwrap();
        let local = Store::clone_bare(&url(&remote_dir), local_dir.path(), None, None).unwrap();
        assert_eq!(local.tip("refs/heads/main").unwrap(), None);
    }

    #[test]
    fn push_first_commit_to_empty_remote() {
        let remote_dir = tempfile::tempdir().unwrap();
        let remote = Store::init_bare(remote_dir.path()).unwrap();
        let (_d, local) = local_store();
        let c = local
            .commit_snapshot("refs/heads/main", &[], &sample(), &sig(), "1")
            .unwrap();
        local
            .push(
                &url(&remote_dir),
                "refs/heads/main:refs/heads/main",
                "unused",
            )
            .unwrap();
        assert_eq!(remote.tip("refs/heads/main").unwrap(), Some(c));
        assert!(!remote_is_empty(&url(&remote_dir), None).unwrap());
    }

    #[test]
    fn push_is_rejected_when_remote_is_ahead() {
        let (remote_dir, remote, c1) = remote_with_one_commit();
        let local_dir = tempfile::tempdir().unwrap();
        let local = Store::clone_bare(&url(&remote_dir), local_dir.path(), None, None).unwrap();
        let r2 = remote
            .commit_snapshot("refs/heads/main", &[c1], &sample(), &sig(), "원격")
            .unwrap();
        let l2 = local
            .commit_snapshot("refs/heads/main", &[c1], &sample(), &sig(), "로컬")
            .unwrap();
        assert!(matches!(
            local.push(
                &url(&remote_dir),
                "refs/heads/main:refs/heads/main",
                "unused"
            ),
            Err(GitError::NotFastForward)
        ));
        assert_eq!(remote.tip("refs/heads/main").unwrap(), Some(r2));
        assert_eq!(local.tip("refs/heads/main").unwrap(), Some(l2));
    }

    #[test]
    fn fetch_branch_reads_main_into_the_named_ref() {
        init();
        let (remote_dir, _remote, c1) = remote_with_one_commit();
        let (_d, local) = local_store();
        let got = local
            .fetch_branch(&url(&remote_dir), "main", "refs/aalib/incoming", None)
            .unwrap();
        assert_eq!(got, Some(c1));
        assert_eq!(local.tip("refs/aalib/incoming").unwrap(), Some(c1));
        assert_eq!(local.tip("refs/heads/main").unwrap(), None);
    }

    #[test]
    fn fetch_branch_on_empty_remote_is_none() {
        init();
        let remote_dir = tempfile::tempdir().unwrap();
        Store::init_bare(remote_dir.path()).unwrap();
        let (_d, local) = local_store();
        let got = local
            .fetch_branch(&url(&remote_dir), "main", "refs/aalib/incoming", None)
            .unwrap();
        assert_eq!(got, None);
        assert_eq!(local.tip("refs/aalib/incoming").unwrap(), None);
    }

    #[test]
    fn fetch_branch_without_that_branch_is_none() {
        init();
        let remote_dir = tempfile::tempdir().unwrap();
        let remote = Store::init_bare(remote_dir.path()).unwrap();
        remote
            .commit_snapshot("refs/heads/dev", &[], &sample(), &sig(), "1")
            .unwrap();
        let (_d, local) = local_store();
        let got = local
            .fetch_branch(&url(&remote_dir), "main", "refs/aalib/incoming", None)
            .unwrap();
        assert_eq!(got, None);
        assert_eq!(local.tip("refs/aalib/incoming").unwrap(), None);
    }

    #[test]
    fn push_rejects_force_and_delete() {
        init();
        let (remote_dir, remote, c1) = remote_with_one_commit();
        let (_d, local) = local_store();
        local
            .commit_snapshot("refs/a", &[], &sample(), &sig(), "1")
            .unwrap();
        for spec in [
            "+refs/a:refs/heads/main",
            ":refs/heads/main",
            "refs/a:refs/tags/x",
            "refs/a:refs/heads/",
            "refs/a",
            "refs/a:refs/heads/*",
            "refs/*:refs/heads/x",
        ] {
            assert!(
                matches!(
                    local.push(&url(&remote_dir), spec, "unused"),
                    Err(GitError::UnsafeRefspec)
                ),
                "{spec}"
            );
        }
        assert_eq!(remote.tip("refs/heads/main").unwrap(), Some(c1));
        assert_eq!(remote.tip("refs/tags/x").unwrap(), None);
    }

    #[test]
    fn push_commit_to_a_proposal_branch() {
        init();
        let (remote_dir, remote, c1) = remote_with_one_commit();
        let local_dir = tempfile::tempdir().unwrap();
        let local = Store::clone_bare(&url(&remote_dir), local_dir.path(), None, None).unwrap();
        let c2 = local
            .commit_snapshot("refs/heads/work", &[c1], &sample(), &sig(), "제안")
            .unwrap();
        local
            .push_commit(&url(&remote_dir), c2, "aalib/proposal-abc", "unused")
            .unwrap();
        assert_eq!(
            remote.tip("refs/heads/aalib/proposal-abc").unwrap(),
            Some(c2)
        );
        assert_eq!(remote.tip("refs/heads/main").unwrap(), Some(c1));
    }

    #[test]
    fn push_commit_moves_remote_main_and_removes_the_temp_ref() {
        init();
        let remote_dir = tempfile::tempdir().unwrap();
        let remote = Store::init_bare(remote_dir.path()).unwrap();
        let (_d, local) = local_store();
        let c = local
            .commit_snapshot("refs/heads/work", &[], &sample(), &sig(), "1")
            .unwrap();
        local
            .push_commit(&url(&remote_dir), c, "main", "unused")
            .unwrap();
        assert_eq!(remote.tip("refs/heads/main").unwrap(), Some(c));
        assert_eq!(local.tip("refs/aalib/outgoing").unwrap(), None);
    }

    #[test]
    fn push_commit_succeeds_even_if_the_temp_ref_cannot_be_removed() {
        init();
        let remote_dir = tempfile::tempdir().unwrap();
        let remote = Store::init_bare(remote_dir.path()).unwrap();
        let (dir, local) = local_store();
        let old = local
            .commit_snapshot("refs/heads/old", &[], &sample(), &sig(), "0")
            .unwrap();
        let c = local
            .commit_snapshot("refs/heads/work", &[], &sample(), &sig(), "1")
            .unwrap();
        // 임시 ref가 packed-refs에도 있고 packed-refs가 잠겨 있으면, 느슨한 ref는 쓸 수 있지만
        // 지우기는 packed-refs를 고쳐 써야 해서 실패한다.
        let git_dir = dir.path();
        std::fs::write(
            git_dir.join("packed-refs"),
            format!("# pack-refs with: peeled fully-peeled sorted \n{old} refs/aalib/outgoing\n"),
        )
        .unwrap();
        std::fs::write(git_dir.join("packed-refs.lock"), "").unwrap();
        let result = local.push_commit(&url(&remote_dir), c, "main", "unused");
        std::fs::remove_file(git_dir.join("packed-refs.lock")).unwrap();
        // 지우기는 실패했다(임시 ref가 남았다).
        let reopened = Store::open(git_dir).unwrap();
        assert!(reopened.tip("refs/aalib/outgoing").unwrap().is_some());
        result.unwrap();
        assert_eq!(remote.tip("refs/heads/main").unwrap(), Some(c));
    }

    #[test]
    fn push_commit_behind_remote_is_not_fast_forward() {
        init();
        let (remote_dir, remote, c1) = remote_with_one_commit();
        let (_d, local) = local_store();
        local
            .fetch(
                &url(&remote_dir),
                &["+refs/heads/main:refs/heads/main"],
                None,
                None,
            )
            .unwrap();
        let r2 = remote
            .commit_snapshot("refs/heads/main", &[c1], &sample(), &sig(), "원격")
            .unwrap();
        let l2 = local
            .commit_snapshot("refs/heads/main", &[c1], &sample(), &sig(), "로컬")
            .unwrap();
        assert!(matches!(
            local.push_commit(&url(&remote_dir), l2, "main", "unused"),
            Err(GitError::NotFastForward)
        ));
        assert_eq!(local.tip("refs/aalib/outgoing").unwrap(), None);
        assert_eq!(remote.tip("refs/heads/main").unwrap(), Some(r2));
    }

    #[test]
    fn classify_rejection_separates_ahead_from_declined() {
        assert!(matches!(
            classify_rejection("non-fast-forward"),
            GitError::NotFastForward
        ));
        assert!(matches!(
            classify_rejection("fetch first"),
            GitError::NotFastForward
        ));
        assert!(matches!(
            classify_rejection("protected branch hook declined"),
            GitError::PushDeclined { reason } if reason == "protected branch hook declined"
        ));
        let gh = "GH006: Protected branch update failed for refs/heads/main.";
        assert!(matches!(
            classify_rejection(gh),
            GitError::PushDeclined { reason } if reason == gh
        ));
    }

    #[test]
    fn isolate_from_user_config_can_be_called_twice() {
        isolate_from_user_config().unwrap();
        isolate_from_user_config().unwrap();
        let cfg = git2::Config::open_default().unwrap();
        assert!(cfg.get_entry("user.name").is_err());
    }

    #[test]
    fn fetch_into_tracking_ref_then_merge_commit_fast_forwards_remote() {
        // 6단계의 축소판: 원격의 다른 브랜치를 받아 부모 둘짜리 커밋을 만들어 올린다
        let (remote_dir, remote, c1) = remote_with_one_commit();
        let pr = remote
            .commit_snapshot("refs/heads/proposal", &[c1], &sample(), &sig(), "제안")
            .unwrap();
        let local_dir = tempfile::tempdir().unwrap();
        let local = Store::clone_bare(&url(&remote_dir), local_dir.path(), None, None).unwrap();
        local
            .fetch(
                &url(&remote_dir),
                &["refs/heads/proposal:refs/aalib/incoming/1"],
                None,
                None,
            )
            .unwrap();
        assert_eq!(local.tip("refs/aalib/incoming/1").unwrap(), Some(pr));
        let m = local
            .commit_snapshot("refs/heads/main", &[c1, pr], &sample(), &sig(), "수락")
            .unwrap();
        local
            .push(
                &url(&remote_dir),
                "refs/heads/main:refs/heads/main",
                "unused",
            )
            .unwrap();
        assert_eq!(remote.parents(m).unwrap(), vec![c1, pr]);
        assert!(remote.is_ancestor(pr, m).unwrap());
    }

    #[test]
    #[ignore = "얕은 받기는 https에서만 확인"]
    fn shallow_clone_then_unshallow() {
        let (remote_dir, remote, c1) = remote_with_one_commit();
        let c2 = remote
            .commit_snapshot("refs/heads/main", &[c1], &sample(), &sig(), "2")
            .unwrap();
        let local_dir = tempfile::tempdir().unwrap();
        let local = Store::clone_bare(&url(&remote_dir), local_dir.path(), Some(1), None).unwrap();
        assert!(local.is_shallow());
        assert_eq!(local.tip("refs/heads/main").unwrap(), Some(c2));
        assert!(local.read_snapshot(c1).is_err());
        local
            .unshallow(&url(&remote_dir), &["refs/heads/*:refs/heads/*"], None)
            .unwrap();
        assert!(!local.is_shallow());
        assert!(local.read_snapshot(c1).is_ok());
    }

    fn net_err(class: ErrorClass, msg: &str) -> git2::Error {
        git2::Error::new(ErrorCode::GenericError, class, msg)
    }

    #[test]
    fn classify_separates_network_forbidden_and_other() {
        let e = net_err(ErrorClass::Net, "failed to resolve address");
        assert!(matches!(classify(e), GitError::Network));
        let e = net_err(ErrorClass::Ssl, "handshake");
        assert!(matches!(classify(e), GitError::Network));
        let e = net_err(ErrorClass::Http, "unexpected http status code: 403");
        assert!(matches!(classify(e), GitError::Forbidden));
        let e = net_err(ErrorClass::Http, "unexpected http status code: 500");
        assert!(matches!(classify(e), GitError::Git(_)));
        let e = git2::Error::new(ErrorCode::NotFound, ErrorClass::Reference, "x");
        assert!(matches!(classify(e), GitError::Git(_)));
    }

    #[test]
    fn timeout_is_a_network_error() {
        // libgit2는 소켓 시간 초과를 GIT_TIMEOUT 코드로 알린다. 분류(class)와 상관없이 네트워크 오류다.
        let e = git2::Error::new(
            ErrorCode::Timeout,
            ErrorClass::Net,
            "could not read from socket: timed out",
        );
        assert!(matches!(classify(e), GitError::Network));
        let e = git2::Error::new(ErrorCode::Timeout, ErrorClass::Http, "timed out");
        assert!(matches!(classify(e), GitError::Network));
        let e = git2::Error::new(ErrorCode::Timeout, ErrorClass::None, "timed out");
        assert!(matches!(
            map_err(e, &AuthState::default()),
            GitError::Network
        ));
    }

    #[test]
    fn isolate_sets_server_timeouts() {
        init();
        // 안전 조건: 값을 읽기만 한다.
        let (connect, server) = unsafe {
            (
                git2::opts::get_server_connect_timeout_in_milliseconds().unwrap(),
                git2::opts::get_server_timeout_in_milliseconds().unwrap(),
            )
        };
        assert_eq!(connect, 15_000);
        assert_eq!(server, 60_000);
    }

    fn sig_of(email: &str) -> Signature {
        Signature {
            name: "t".into(),
            email: email.into(),
        }
    }

    /// `base` 위에 `emails` 순서대로 커밋을 쌓고 끝 커밋을 돌려준다(ref는 `refs/heads/work`).
    fn stack(store: &Store, base: Oid, emails: &[&str]) -> Oid {
        store.delete_ref("refs/heads/work").unwrap();
        let mut tip = base;
        for (i, e) in emails.iter().enumerate() {
            tip = store
                .commit_snapshot(
                    "refs/heads/work",
                    &[tip],
                    &sample(),
                    &sig_of(e),
                    &i.to_string(),
                )
                .unwrap();
        }
        tip
    }

    #[test]
    fn fetch_heads_mirrors_into_namespace_and_prunes() {
        let (remote_dir, remote, m) = remote_with_one_commit();
        remote.set_head("refs/heads/main").unwrap();
        let t = remote
            .commit_snapshot("refs/heads/주제/하나", &[m], &sample(), &sig(), "2")
            .unwrap();
        let (_d, local) = local_store();
        let heads = local
            .fetch_heads(&url(&remote_dir), "origin", None)
            .unwrap();
        assert_eq!(
            heads.branches,
            vec![("main".to_string(), m), ("주제/하나".to_string(), t)]
        );
        assert_eq!(heads.default_branch.as_deref(), Some("main"));
        assert_eq!(local.tip("refs/remotes/origin/주제/하나").unwrap(), Some(t));
        assert_eq!(local.tip("refs/remotes/origin/main").unwrap(), Some(m));
        assert_eq!(local.tip("refs/heads/main").unwrap(), None);

        remote.delete_ref("refs/heads/주제/하나").unwrap();
        let heads = local
            .fetch_heads(&url(&remote_dir), "origin", None)
            .unwrap();
        assert_eq!(heads.branches, vec![("main".to_string(), m)]);
        assert_eq!(local.tip("refs/remotes/origin/주제/하나").unwrap(), None);
        assert_eq!(local.tip("refs/remotes/origin/main").unwrap(), Some(m));
    }

    #[test]
    fn fetch_heads_of_empty_remote_clears_namespace() {
        let (remote_dir, remote, _m) = remote_with_one_commit();
        let (_d, local) = local_store();
        local
            .fetch_heads(&url(&remote_dir), "origin", None)
            .unwrap();
        assert_eq!(local.refs_under("refs/remotes/origin/").unwrap().len(), 1);
        remote.delete_ref("refs/heads/main").unwrap();
        let heads = local
            .fetch_heads(&url(&remote_dir), "origin", None)
            .unwrap();
        assert!(heads.branches.is_empty());
        assert!(local.refs_under("refs/remotes/origin/").unwrap().is_empty());
    }

    #[test]
    fn fetch_heads_keeps_other_namespaces() {
        let (remote_dir, _remote, m) = remote_with_one_commit();
        let (fork_dir, fork, f) = remote_with_one_commit();
        let (_d, local) = local_store();
        local
            .fetch_heads(&url(&remote_dir), "origin", None)
            .unwrap();
        local.fetch_heads(&url(&fork_dir), "fork", None).unwrap();
        drop(fork);
        assert_eq!(local.tip("refs/remotes/origin/main").unwrap(), Some(m));
        assert_eq!(local.tip("refs/remotes/fork/main").unwrap(), Some(f));
    }

    #[test]
    fn fetch_heads_rejects_unsafe_space() {
        let (remote_dir, _remote, _m) = remote_with_one_commit();
        let (_d, local) = local_store();
        for space in ["../x", "", "Origin", "a/b", "o1"] {
            assert!(matches!(
                local.fetch_heads(&url(&remote_dir), space, None),
                Err(GitError::UnsafeRefspec)
            ));
        }
    }

    #[test]
    fn fetch_pull_reads_pull_head() {
        let (remote_dir, remote, m) = remote_with_one_commit();
        let p = remote
            .commit_snapshot("refs/pull/7/head", &[m], &sample(), &sig(), "p")
            .unwrap();
        let (_d, local) = local_store();
        let got = local
            .fetch_pull(&url(&remote_dir), 7, "refs/aalib/proposal", None)
            .unwrap();
        assert_eq!(got, Some(p));
        assert_eq!(local.tip("refs/aalib/proposal").unwrap(), Some(p));
    }

    #[test]
    fn fetch_pull_missing_is_none() {
        let (remote_dir, _remote, _m) = remote_with_one_commit();
        let (_d, local) = local_store();
        let got = local
            .fetch_pull(&url(&remote_dir), 8, "refs/aalib/proposal", None)
            .unwrap();
        assert_eq!(got, None);
        assert_eq!(local.tip("refs/aalib/proposal").unwrap(), None);
    }

    #[test]
    fn refs_under_strips_prefix_and_sorts() {
        let (_d, s) = local_store();
        let a = s
            .commit_snapshot("refs/heads/b", &[], &sample(), &sig(), "1")
            .unwrap();
        s.force_ref("refs/t/z", a).unwrap();
        s.force_ref("refs/t/a/b", a).unwrap();
        s.force_ref("refs/other/x", a).unwrap();
        assert_eq!(
            s.refs_under("refs/t/").unwrap(),
            vec![("a/b".to_string(), a), ("z".to_string(), a)]
        );
        assert!(s.refs_under("refs/none/").unwrap().is_empty());
    }

    #[test]
    fn ahead_counts_only_new_commits() {
        let (_d, store, base) = remote_with_one_commit();
        let tip = stack(&store, base, &["a@x", "a@x"]);
        assert_eq!(store.ahead(tip, base).unwrap(), 2);
        assert_eq!(store.ahead(base, base).unwrap(), 0);
        assert_eq!(store.ahead(base, tip).unwrap(), 0);
    }

    #[test]
    fn only_authored_by_checks_every_new_commit() {
        let (_d, store, base) = remote_with_one_commit();
        let all_a = stack(&store, base, &["a@x", "a@x"]);
        assert!(store.only_authored_by(all_a, base, "a@x", 10).unwrap());
        let mixed = stack(&store, base, &["a@x", "b@x"]);
        assert!(!store.only_authored_by(mixed, base, "a@x", 10).unwrap());
        assert!(!store.only_authored_by(base, base, "a@x", 10).unwrap());
        // 새 커밋이 limit보다 많으면 false
        assert!(!store.only_authored_by(all_a, base, "a@x", 1).unwrap());
        assert!(store.only_authored_by(all_a, base, "a@x", 2).unwrap());
    }

    #[test]
    fn fetch_heads_handles_branch_turning_into_directory_and_back() {
        let (remote_dir, remote, m) = remote_with_one_commit();
        let (_d, local) = local_store();
        remote.force_ref("refs/heads/a", m).unwrap();
        local
            .fetch_heads(&url(&remote_dir), "origin", None)
            .unwrap();
        remote.delete_ref("refs/heads/a").unwrap();
        remote.force_ref("refs/heads/a/b", m).unwrap();
        let heads = local
            .fetch_heads(&url(&remote_dir), "origin", None)
            .unwrap();
        assert_eq!(heads.branches.len(), 2);
        assert_eq!(local.tip("refs/remotes/origin/a/b").unwrap(), Some(m));
        assert_eq!(local.tip("refs/remotes/origin/a").unwrap(), None);
        remote.delete_ref("refs/heads/a/b").unwrap();
        remote.force_ref("refs/heads/a", m).unwrap();
        local
            .fetch_heads(&url(&remote_dir), "origin", None)
            .unwrap();
        assert_eq!(local.tip("refs/remotes/origin/a").unwrap(), Some(m));
        assert_eq!(local.tip("refs/remotes/origin/a/b").unwrap(), None);
    }

    #[test]
    fn fetch_pull_overwrites_existing_into_ref() {
        let (remote_dir, remote, m) = remote_with_one_commit();
        let p = remote
            .commit_snapshot("refs/pull/7/head", &[m], &sample(), &sig(), "p")
            .unwrap();
        let (_d, local) = local_store();
        local
            .fetch(
                &url(&remote_dir),
                &["+refs/heads/main:refs/aalib/proposal"],
                None,
                None,
            )
            .unwrap();
        assert_eq!(local.tip("refs/aalib/proposal").unwrap(), Some(m));
        let got = local
            .fetch_pull(&url(&remote_dir), 7, "refs/aalib/proposal", None)
            .unwrap();
        assert_eq!(got, Some(p));
        assert_eq!(local.tip("refs/aalib/proposal").unwrap(), Some(p));
    }
}
