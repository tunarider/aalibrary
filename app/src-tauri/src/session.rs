//! 세션: 지금 보는 서랍과 그 서고. 로그인하면 계정의 서랍(`u<계정 번호>`)으로, 로그아웃하면 로그인 안 함
//! 서랍(`anon`)으로 갈아 끼운다. 지금 서랍은 `<데이터 폴더>/session.json`에 적어 둔다.
//!
//! 서고는 늘 `profile_dir`에서 연다. 데이터 폴더 뿌리의 옛 파일은 읽지도 옮기지도 않는다.
//! 명령은 시작할 때 받은 서고(`Arc<Library>`)에만 쓰므로, 도중에 서랍이 바뀌어도 다른 서랍에 쓰지 않는다.
//! 같은 서랍을 두 번 열지 않는다(아직 쓰는 명령이 있으면 그 서고를 다시 쓴다).

use crate::account::{Account, Accounts};
use aa_app::{
    AppError, Library, Me, MoveReport, ProfileId, Registry, delete_profile, load_settings,
    profile_dir, save_settings,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, Weak};

const SESSION_FILE: &str = "session.json";
const SETTINGS_FILE: &str = "settings.json";

/// 화면에 주는 지금 세션.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SessionView {
    /// 토큰이 있는 로그인.
    pub account: Option<Account>,
    /// `"anon"` 또는 `"u<계정 번호>"`.
    pub profile: String,
    /// 서랍 주인의 로그인 이름(만료돼도 남는다).
    pub login: Option<String>,
    /// 계정의 서랍인데 로그인이 없다.
    pub expired: bool,
    /// 로그인 안 함 서랍의 저장소 수(계정의 서랍을 보고 있을 때만 센다).
    pub anon_repos: usize,
    /// 서랍이 바뀔 때마다 1 는다.
    pub epoch: u64,
}

/// 서고를 열 때마다 원격 주소 풀이를 새로 만든다. None이면 `Library::open`(실제 GitHub 주소). 테스트가 임시 원격을 꽂는 데 쓴다.
pub type RemoteFactory = Arc<dyn Fn() -> aa_app::RemoteResolver + Send + Sync>;

/// `session.json`의 모양.
#[derive(Serialize, Deserialize)]
struct SessionFile {
    profile: String,
    login: Option<String>,
}

/// 지금 서랍과 열어 둔 서고들.
struct Current {
    profile: ProfileId,
    /// 서랍 주인의 로그인 이름. anon이면 None.
    login: Option<String>,
    /// 지금 서랍의 서고. 열기에 실패했으면 그 오류(다음 `library`가 다시 열어 본다).
    opened: Result<Arc<Library>, AppError>,
    epoch: u64,
    /// 서랍 이름마다 열어 둔 서고. 아직 쥔 곳이 있으면 다시 열지 않고 그것을 쓴다.
    alive: HashMap<String, Weak<Library>>,
}

pub struct Session {
    data_dir: Result<PathBuf, AppError>,
    accounts: Arc<Accounts>,
    remote: Option<RemoteFactory>,
    current: Mutex<Current>,
    /// `settings.json`을 쓰는 동안 잡는다(임시 파일이 겹치지 않게).
    settings_lock: Mutex<()>,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// 계정의 서랍이고 주인의 이름을 알면 그 계정.
fn me_of(profile: &ProfileId, login: &Option<String>) -> Option<Me> {
    match (profile, login) {
        (ProfileId::User(id), Some(login)) => Some(Me {
            login: login.clone(),
            id: *id,
        }),
        _ => None,
    }
}

/// 없거나 읽을 수 없으면 None.
fn read_session(data: &Path) -> Option<(ProfileId, Option<String>)> {
    let bytes = std::fs::read(data.join(SESSION_FILE)).ok()?;
    let file: SessionFile = serde_json::from_slice(&bytes).ok()?;
    let profile = ProfileId::parse(&file.profile)?;
    let login = match profile {
        ProfileId::Anon => None,
        ProfileId::User(_) => file.login,
    };
    Some((profile, login))
}

fn write_session(data: &Path, profile: &ProfileId, login: &Option<String>) -> Result<(), AppError> {
    let file = SessionFile {
        profile: profile.dir_name(),
        login: login.clone(),
    };
    let value = serde_json::to_value(file).map_err(crate::internal)?;
    save_settings(&data.join(SESSION_FILE), &value)
}

impl Session {
    /// `session.json`의 서랍을 연다. 없거나 읽을 수 없으면 anon. 로그인한 계정이 있고 그 서랍이 아니면
    /// 계정의 서랍으로 맞춘다. 계정이 없고 서랍이 계정의 것이면 그대로 둔다(`expired`).
    /// 서고 열기에 실패해도 세션은 만들어지고, 다음 `library`가 다시 열어 본다.
    pub fn open(
        data_dir: Result<PathBuf, AppError>,
        accounts: Arc<Accounts>,
        remote: Option<RemoteFactory>,
    ) -> Session {
        let (mut profile, mut login) = data_dir
            .as_ref()
            .ok()
            .and_then(|d| read_session(d))
            .unwrap_or((ProfileId::Anon, None));
        if let Ok(Some(a)) = accounts.current() {
            let (want, name) = (ProfileId::User(a.id), Some(a.login));
            if (&want, &name) != (&profile, &login) {
                profile = want;
                login = name;
                // 적지 못해도 다음에 켤 때 다시 맞춘다.
                if let Ok(d) = &data_dir {
                    let _ = write_session(d, &profile, &login);
                }
            }
        }
        let session = Session {
            data_dir,
            accounts,
            remote,
            current: Mutex::new(Current {
                profile: profile.clone(),
                login,
                opened: Err(crate::internal("서고를 아직 열지 않았습니다")),
                epoch: 0,
                alive: HashMap::new(),
            }),
            settings_lock: Mutex::new(()),
        };
        {
            let mut cur = lock(&session.current);
            let me = me_of(&cur.profile, &cur.login);
            cur.opened = session.open_drawer(&mut cur, &profile, me);
        }
        session
    }

    pub fn accounts(&self) -> &Arc<Accounts> {
        &self.accounts
    }

    fn data(&self) -> Result<&Path, AppError> {
        self.data_dir.as_deref().map_err(|e| e.clone())
    }

    /// 그 서랍의 서고. 쥔 곳이 있는 서고가 있으면 그것을(주인을 `me`로 맞춰), 없으면 새로 연다.
    fn open_drawer(
        &self,
        cur: &mut Current,
        profile: &ProfileId,
        me: Option<Me>,
    ) -> Result<Arc<Library>, AppError> {
        let name = profile.dir_name();
        if let Some(lib) = cur.alive.get(&name).and_then(Weak::upgrade) {
            lib.set_me(me);
            return Ok(lib);
        }
        let dir = profile_dir(self.data()?, profile);
        let lib = Arc::new(match &self.remote {
            Some(factory) => Library::open_with(&dir, me, factory())?,
            None => Library::open(&dir, me)?,
        });
        cur.alive.retain(|_, w| w.strong_count() > 0);
        cur.alive.insert(name, Arc::downgrade(&lib));
        Ok(lib)
    }

    /// 지금 서랍. 열기에 실패했으면 다시 열어 본다.
    pub fn library(&self) -> Result<Arc<Library>, AppError> {
        let mut cur = lock(&self.current);
        self.current_library(&mut cur)
    }

    fn current_library(&self, cur: &mut Current) -> Result<Arc<Library>, AppError> {
        if cur.opened.is_err() {
            let (profile, me) = (cur.profile.clone(), me_of(&cur.profile, &cur.login));
            cur.opened = self.open_drawer(cur, &profile, me);
        }
        cur.opened.clone()
    }

    /// 서랍을 바꾼다. 같은 서랍이면 바뀐 이름만 적는다. 바꿨으면 그 전 서랍의 서고를 돌려준다(열려 있었으면).
    /// `session.json`을 먼저 쓰고, 쓰지 못하면 아무것도 바꾸지 않는다.
    fn switch(
        &self,
        cur: &mut Current,
        profile: ProfileId,
        login: Option<String>,
    ) -> Result<Option<Arc<Library>>, AppError> {
        let data = self.data()?;
        if cur.profile == profile {
            if cur.login != login {
                write_session(data, &profile, &login)?;
                cur.login = login;
                if let Ok(lib) = &cur.opened {
                    lib.set_me(me_of(&cur.profile, &cur.login));
                }
            }
            return Ok(None);
        }
        write_session(data, &profile, &login)?;
        let me = me_of(&profile, &login);
        let opened = self.open_drawer(cur, &profile, me);
        cur.profile = profile;
        cur.login = login;
        cur.epoch += 1;
        Ok(std::mem::replace(&mut cur.opened, opened).ok())
    }

    /// 로그인한 계정(`account`, 잠그기 전에 읽은 것)과 서랍이 어긋나 있으면 계정의 서랍으로 맞춘다.
    fn reconcile(&self, cur: &mut Current, account: &Option<Account>) -> Result<(), AppError> {
        if let Some(a) = account {
            self.switch(cur, ProfileId::User(a.id), Some(a.login.clone()))?;
        }
        Ok(())
    }

    fn make_view(&self, cur: &Current, account: Option<Account>) -> Result<SessionView, AppError> {
        let user = matches!(cur.profile, ProfileId::User(_));
        Ok(SessionView {
            expired: user && account.is_none(),
            account,
            profile: cur.profile.dir_name(),
            login: cur.login.clone(),
            anon_repos: if user { self.anon_repos(cur) } else { 0 },
            epoch: cur.epoch,
        })
    }

    /// 로그인 안 함 서랍의 저장소 수. 열려 있으면 그 서고에서, 아니면 목록 파일에서 센다(열지 않는다).
    /// 목록을 읽을 수 없으면 0이다(계정의 서랍을 보는 데 걸림이 되지 않게).
    fn anon_repos(&self, cur: &Current) -> usize {
        if let Some(lib) = cur
            .alive
            .get(&ProfileId::Anon.dir_name())
            .and_then(Weak::upgrade)
        {
            return lib.entries().len();
        }
        let Ok(data) = self.data() else {
            return 0;
        };
        let path = profile_dir(data, &ProfileId::Anon).join("library.json");
        if !path.exists() {
            return 0;
        }
        Registry::load(&path).map_or(0, |r| r.entries().len())
    }

    /// 지금 세션. 로그인한 계정과 서랍이 어긋나 있으면 계정의 서랍으로 맞춘다.
    /// 키체인은 세션을 잠그기 전에 읽는다(키체인이 기다리게 해도 다른 명령이 멈추지 않게).
    pub fn view(&self) -> Result<SessionView, AppError> {
        self.data()?;
        let account = self.accounts.current()?;
        let mut cur = lock(&self.current);
        self.reconcile(&mut cur, &account)?;
        self.make_view(&cur, account)
    }

    /// 계정의 서랍으로 바꾼다. 같은 서랍이면 이름만 맞춘다(`epoch`는 그대로).
    pub fn on_login(&self, account: &Account) -> Result<SessionView, AppError> {
        let current = self.accounts.current()?;
        let mut cur = lock(&self.current);
        self.switch(
            &mut cur,
            ProfileId::User(account.id),
            Some(account.login.clone()),
        )?;
        self.make_view(&cur, current)
    }

    /// 지금 서랍의 서고와 그 서랍의 세대(`epoch`)를 함께 돌려준다.
    pub fn drawer(&self) -> Result<(Arc<Library>, u64), AppError> {
        let mut cur = lock(&self.current);
        let lib = self.current_library(&mut cur)?;
        Ok((lib, cur.epoch))
    }

    /// 로그아웃하고 anon으로 바꾼다. `delete_drawer`면 그 전 서랍을 지운다. 그 서고를 아직 쓰는 명령이 있으면
    /// 지우지 않고 `DrawerBusy`를 돌려준다(로그아웃과 서랍 바꾸기는 이미 끝난 채로 둔다).
    /// anon을 보고 있으면 토큰만 지운다.
    /// 키체인은 세션을 잠그기 전에 지운다.
    pub fn logout(&self, delete_drawer: bool) -> Result<SessionView, AppError> {
        if let Err(e) = self.accounts.logout() {
            // 남은 토큰을 지우지 못해도 로그아웃 상태로 읽히면 계속한다.
            if !matches!(self.accounts.current(), Ok(None)) {
                return Err(e);
            }
        }
        let mut cur = lock(&self.current);
        let ProfileId::User(_) = cur.profile else {
            return self.make_view(&cur, None);
        };
        let old_profile = cur.profile.clone();
        let old = self.switch(&mut cur, ProfileId::Anon, None)?;
        if delete_drawer {
            drop(old);
            // 새 서고는 이 잠금 안에서만 생기므로, 여기서 아무도 쥐고 있지 않으면 지우는 동안에도 아무도 쥐지 않는다.
            let name = old_profile.dir_name();
            if cur.alive.get(&name).is_some_and(|w| w.strong_count() > 0) {
                return Err(AppError::DrawerBusy);
            }
            cur.alive.remove(&name);
            delete_profile(self.data()?, &old_profile)?;
        }
        self.make_view(&cur, None)
    }

    /// 로그인 안 함 서랍의 저장소를 지금(계정의) 서랍으로 옮긴다. anon을 보고 있으면 `LoginRequired`.
    pub fn move_from_anon(&self, keys: Option<Vec<String>>) -> Result<MoveReport, AppError> {
        let (target, anon) = {
            let mut cur = lock(&self.current);
            if cur.profile == ProfileId::Anon {
                return Err(AppError::LoginRequired);
            }
            let target = self.current_library(&mut cur)?;
            let anon = self.open_drawer(&mut cur, &ProfileId::Anon, None)?;
            (target, anon)
        };
        // 옮기는 동안 세션을 잠그지 않는다. 그사이 서랍이 바뀌어도 두 서고는 같은 것을 쓴다.
        target.adopt_from(&anon, keys.as_deref())
    }

    /// 데이터 폴더의 전역 설정.
    pub fn settings(&self) -> Result<serde_json::Value, AppError> {
        load_settings(&self.data()?.join(SETTINGS_FILE))
    }

    pub fn set_settings(&self, value: &serde_json::Value) -> Result<(), AppError> {
        let path = self.data()?.join(SETTINGS_FILE);
        let _guard = lock(&self.settings_lock);
        save_settings(&path, value)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::account::{MemorySecrets, Secrets};
    use serde_json::json;
    use std::path::Path;

    const TOKEN: &str = "gho_secret_token_value";

    /// 시험이 키체인을 들여다보고 비울 수 있게 나눠 쥔다.
    struct Shared(Arc<MemorySecrets>);
    impl Secrets for Shared {
        fn get(&self) -> Result<Option<String>, AppError> {
            self.0.get()
        }
        fn set(&self, t: &str) -> Result<(), AppError> {
            self.0.set(t)
        }
        fn clear(&self) -> Result<(), AppError> {
            self.0.clear()
        }
    }

    struct Env {
        data: tempfile::TempDir,
        secrets: Arc<MemorySecrets>,
        accounts: Arc<Accounts>,
    }

    impl Env {
        fn new() -> Env {
            aa_git::isolate_from_user_config().unwrap();
            let data = tempfile::tempdir().unwrap();
            let secrets = Arc::new(MemorySecrets::default());
            let accounts = Arc::new(Accounts::new(
                data.path().to_path_buf(),
                Box::new(Shared(secrets.clone())),
                aa_github::Endpoints::default(),
                None,
            ));
            Env {
                data,
                secrets,
                accounts,
            }
        }

        fn open(&self) -> Session {
            Session::open(
                Ok(self.data.path().to_path_buf()),
                self.accounts.clone(),
                None,
            )
        }

        fn path(&self, rest: &str) -> PathBuf {
            self.data.path().join(rest)
        }

        /// 키체인과 `account.json`에 로그인을 두고 세션에 알린다.
        fn login(&self, session: &Session, login: &str, id: u64) -> SessionView {
            self.accounts.sign_in_for_test(login, id, TOKEN);
            session
                .on_login(&Account {
                    login: login.into(),
                    id,
                })
                .unwrap()
        }
    }

    fn titles(session: &Session) -> Vec<String> {
        let mut t: Vec<String> = session
            .library()
            .unwrap()
            .repos()
            .unwrap()
            .into_iter()
            .map(|r| r.title)
            .collect();
        t.sort();
        t
    }

    fn read_json(path: &Path) -> serde_json::Value {
        serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap()
    }

    #[test]
    fn starts_in_anon_without_session_file() {
        let env = Env::new();
        let session = env.open();
        let view = session.view().unwrap();
        assert_eq!(view.profile, "anon");
        assert!(!view.expired);
        assert_eq!(view.account, None);
        assert_eq!(view.login, None);
        assert_eq!(view.anon_repos, 0);
        assert!(env.path("profiles/anon").is_dir());
        // 로그인 안 함 서랍에서는 옮겨 올 곳이 없다.
        assert_eq!(session.move_from_anon(None), Err(AppError::LoginRequired));
        // 읽을 수 없는 session.json도 anon이다.
        drop(session);
        std::fs::write(env.path("session.json"), b"{not json").unwrap();
        assert_eq!(env.open().view().unwrap().profile, "anon");
        std::fs::write(
            env.path("session.json"),
            br#"{"profile":"../x","login":null}"#,
        )
        .unwrap();
        assert_eq!(env.open().view().unwrap().profile, "anon");
    }

    #[test]
    fn login_switches_to_account_drawer_and_bumps_epoch() {
        let env = Env::new();
        let session = env.open();
        let before = session.view().unwrap().epoch;
        let view = env.login(&session, "tuna", 7);
        assert_eq!(view.profile, "u7");
        assert_eq!(view.login.as_deref(), Some("tuna"));
        assert_eq!(
            view.account,
            Some(Account {
                login: "tuna".into(),
                id: 7
            })
        );
        assert!(!view.expired);
        assert_eq!(view.epoch, before + 1);
        assert_eq!(
            read_json(&env.path("session.json")),
            json!({"profile":"u7","login":"tuna"})
        );
        // 서고는 계정의 서랍에 열린다(빈 목록은 쓰지 않으므로 library.json 대신 색인으로 본다).
        assert!(env.path("profiles/u7/index.sqlite").exists());
        assert!(session.library().unwrap().me().is_some_and(|me| me.id == 7));
        // 같은 서랍이면 epoch는 그대로이고, 바뀐 이름만 적는다.
        let view = env.login(&session, "tuna2", 7);
        assert_eq!(view.epoch, before + 1);
        assert_eq!(view.login.as_deref(), Some("tuna2"));
        assert_eq!(
            session.library().unwrap().me().map(|me| me.login),
            Some("tuna2".to_string())
        );
        assert_eq!(
            read_json(&env.path("session.json")),
            json!({"profile":"u7","login":"tuna2"})
        );
    }

    #[test]
    fn restart_returns_to_the_same_drawer() {
        let env = Env::new();
        let session = env.open();
        env.login(&session, "tuna", 7);
        session.library().unwrap().create_local("내 AA").unwrap();
        drop(session);
        let session = env.open();
        let view = session.view().unwrap();
        assert_eq!(view.profile, "u7");
        assert!(!view.expired);
        assert_eq!(view.login.as_deref(), Some("tuna"));
        assert_eq!(titles(&session), ["내 AA"]);
    }

    #[test]
    fn start_follows_the_logged_in_account() {
        // 로그인은 있는데 session.json이 없거나 다른 서랍을 가리킨다.
        let env = Env::new();
        env.accounts.sign_in_for_test("tuna", 7, TOKEN);
        let view = env.open().view().unwrap();
        assert_eq!(view.profile, "u7");
        assert_eq!(view.login.as_deref(), Some("tuna"));
        assert_eq!(
            read_json(&env.path("session.json")),
            json!({"profile":"u7","login":"tuna"})
        );
        // anon 서랍은 열지 않았다.
        assert!(!env.path("profiles/anon").exists());
    }

    #[test]
    fn missing_token_keeps_the_drawer_and_reports_expired() {
        let env = Env::new();
        let session = env.open();
        env.login(&session, "tuna", 7);
        drop(session);
        env.secrets.clear().unwrap();
        let session = env.open();
        let view = session.view().unwrap();
        assert_eq!(view.profile, "u7");
        assert!(view.expired);
        assert_eq!(view.account, None);
        assert_eq!(view.login.as_deref(), Some("tuna"));
    }

    #[test]
    fn other_account_gets_its_own_drawer() {
        let env = Env::new();
        let session = env.open();
        env.login(&session, "tuna", 7);
        session.library().unwrap().create_local("u7의 것").unwrap();
        let view = env.login(&session, "other", 9);
        assert_eq!(view.profile, "u9");
        assert!(session.library().unwrap().repos().unwrap().is_empty());
        assert!(env.path("profiles/u7").exists());
    }

    #[test]
    fn logout_keeping_drawer_returns_everything_on_relogin() {
        let env = Env::new();
        let session = env.open();
        env.login(&session, "tuna", 7);
        session.library().unwrap().create_local("내 AA").unwrap();
        let view = session.logout(false).unwrap();
        assert_eq!(view.profile, "anon");
        assert_eq!(view.account, None);
        assert_eq!(view.login, None);
        assert!(!view.expired);
        assert_eq!(env.accounts.current().unwrap(), None);
        assert_eq!(env.secrets.get().unwrap(), None);
        assert!(titles(&session).is_empty());
        assert_eq!(
            read_json(&env.path("session.json")),
            json!({"profile":"anon","login":null})
        );
        env.login(&session, "tuna", 7);
        assert_eq!(titles(&session), ["내 AA"]);
    }

    #[test]
    fn logout_deleting_drawer_removes_it() {
        let env = Env::new();
        let session = env.open();
        env.login(&session, "tuna", 7);
        session.library().unwrap().create_local("내 AA").unwrap();
        assert_eq!(session.logout(true).unwrap().profile, "anon");
        assert!(!env.path("profiles/u7").exists());
        env.login(&session, "tuna", 7);
        assert!(titles(&session).is_empty());
    }

    #[test]
    fn busy_drawer_is_not_deleted() {
        let env = Env::new();
        let session = env.open();
        env.login(&session, "tuna", 7);
        session.library().unwrap().create_local("내 AA").unwrap();
        let held = session.library().unwrap();
        assert_eq!(session.logout(true), Err(AppError::DrawerBusy));
        // 로그아웃과 서랍 바꾸기는 이미 끝났다.
        assert_eq!(session.view().unwrap().profile, "anon");
        assert_eq!(env.accounts.current().unwrap(), None);
        assert!(env.path("profiles/u7").exists());
        assert_eq!(held.repos().unwrap().len(), 1);
        drop(held);
        env.login(&session, "tuna", 7);
        assert_eq!(titles(&session), ["내 AA"]);
    }

    #[test]
    fn command_started_before_a_swap_stays_in_its_drawer() {
        let env = Env::new();
        let session = env.open();
        let first = env.login(&session, "tuna", 7).epoch;
        // u7에서 시작한 명령이 서고를 쥐고 있는 사이 로그아웃한다.
        let held = session.library().unwrap();
        let view = session.logout(false).unwrap();
        assert_eq!(view.epoch, first + 1);
        held.create_local("늦은 것").unwrap();
        assert!(titles(&session).is_empty());
        // 다시 로그인하면 쥐고 있던 서고를 그대로 쓴다(같은 서랍을 두 번 열지 않는다).
        let view = env.login(&session, "tuna", 7);
        assert_eq!(view.epoch, first + 2);
        assert!(Arc::ptr_eq(&held, &session.library().unwrap()));
        assert_eq!(titles(&session), ["늦은 것"]);
    }

    #[test]
    fn anon_repos_are_counted_and_moved() {
        let env = Env::new();
        let session = env.open();
        let anon = session.library().unwrap();
        anon.create_local("하나").unwrap();
        anon.create_local("둘").unwrap();
        assert_eq!(session.view().unwrap().anon_repos, 0);
        drop(anon);
        let view = env.login(&session, "tuna", 7);
        assert_eq!(view.anon_repos, 2);
        let report = session.move_from_anon(None).unwrap();
        assert_eq!(report.moved.len(), 2);
        assert_eq!(session.view().unwrap().anon_repos, 0);
        assert_eq!(titles(&session), ["둘", "하나"]);
        // 다시 켜도 anon 서랍은 비어 있다.
        drop(session);
        let session = env.open();
        assert_eq!(session.view().unwrap().anon_repos, 0);
    }

    #[test]
    fn settings_are_global_and_view_is_per_drawer() {
        let env = Env::new();
        let session = env.open();
        session.set_settings(&json!({"zoom": 2})).unwrap();
        session
            .library()
            .unwrap()
            .set_view_state(&json!({"tabs": ["anon"]}))
            .unwrap();
        env.login(&session, "tuna", 7);
        assert_eq!(session.settings().unwrap(), json!({"zoom": 2}));
        assert_eq!(session.library().unwrap().view_state().unwrap(), json!({}));
        session
            .library()
            .unwrap()
            .set_view_state(&json!({"tabs": ["u7"]}))
            .unwrap();
        session.logout(false).unwrap();
        assert_eq!(session.settings().unwrap(), json!({"zoom": 2}));
        assert_eq!(
            session.library().unwrap().view_state().unwrap(),
            json!({"tabs": ["anon"]})
        );
        assert_eq!(read_json(&env.path("settings.json")), json!({"zoom": 2}));
        assert!(!env.path("view.json").exists());
    }

    #[test]
    fn old_root_files_are_left_alone() {
        let env = Env::new();
        let old = br#"{"version":1,"repos":[{"key":"a/b","owner":"a","name":"b","kind":"subscription"}]}"#;
        std::fs::write(env.path("library.json"), old).unwrap();
        let session = env.open();
        session
            .library()
            .unwrap()
            .create_local("anon의 것")
            .unwrap();
        env.login(&session, "tuna", 7);
        session.library().unwrap().create_local("u7의 것").unwrap();
        session.logout(true).unwrap();
        drop(session);
        env.open().view().unwrap();
        assert_eq!(std::fs::read(env.path("library.json")).unwrap(), old);
        assert!(!env.path("repos").exists());
        assert!(!env.path("index.sqlite").exists());
    }

    #[test]
    fn unknown_data_dir_is_returned_by_every_call() {
        let env = Env::new();
        let err = AppError::Internal {
            detail: "data dir".into(),
        };
        let session = Session::open(Err(err.clone()), env.accounts.clone(), None);
        assert_eq!(session.library().err(), Some(err.clone()));
        assert_eq!(session.view().err(), Some(err.clone()));
        assert_eq!(session.settings().err(), Some(err));
    }

    #[test]
    fn failed_open_is_retried_by_the_next_call() {
        let env = Env::new();
        // 서랍 폴더를 만들 수 없게 한다(같은 이름의 파일).
        std::fs::create_dir_all(env.path("profiles")).unwrap();
        std::fs::write(env.path("profiles/anon"), b"x").unwrap();
        let session = env.open();
        assert!(session.library().is_err());
        assert!(session.library().is_err());
        std::fs::remove_file(env.path("profiles/anon")).unwrap();
        assert!(session.library().unwrap().repos().unwrap().is_empty());
    }

    /// 시험용 키체인: 읽히거나 지워질 때마다 세션의 잠금이 비어 있었는지 적는다.
    struct Watching {
        inner: Arc<MemorySecrets>,
        session: Arc<std::sync::OnceLock<std::sync::Weak<Session>>>,
        locked_reads: Arc<std::sync::atomic::AtomicUsize>,
    }
    impl Watching {
        fn watch(&self) {
            if let Some(s) = self.session.get().and_then(std::sync::Weak::upgrade)
                && s.current.try_lock().is_err()
            {
                self.locked_reads
                    .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            }
        }
    }
    impl Secrets for Watching {
        fn get(&self) -> Result<Option<String>, AppError> {
            self.watch();
            self.inner.get()
        }
        fn set(&self, t: &str) -> Result<(), AppError> {
            self.inner.set(t)
        }
        fn clear(&self) -> Result<(), AppError> {
            self.watch();
            self.inner.clear()
        }
    }

    #[test]
    fn view_reads_the_keychain_without_holding_the_session_lock() {
        aa_git::isolate_from_user_config().unwrap();
        let data = tempfile::tempdir().unwrap();
        let cell = Arc::new(std::sync::OnceLock::new());
        let locked_reads = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let accounts = Arc::new(Accounts::new(
            data.path().to_path_buf(),
            Box::new(Watching {
                inner: Arc::new(MemorySecrets::default()),
                session: cell.clone(),
                locked_reads: locked_reads.clone(),
            }),
            aa_github::Endpoints::default(),
            None,
        ));
        accounts.sign_in_for_test("tuna", 7, TOKEN);
        let session = Arc::new(Session::open(
            Ok(data.path().to_path_buf()),
            accounts.clone(),
            None,
        ));
        cell.set(Arc::downgrade(&session)).unwrap();
        assert_eq!(session.view().unwrap().profile, "u7");
        session
            .on_login(&Account {
                login: "tuna".into(),
                id: 7,
            })
            .unwrap();
        session.logout(false).unwrap();
        assert_eq!(session.view().unwrap().profile, "anon");
        assert_eq!(locked_reads.load(std::sync::atomic::Ordering::SeqCst), 0);
    }

    #[test]
    fn broken_anon_list_counts_as_no_repos() {
        let env = Env::new();
        std::fs::create_dir_all(env.path("profiles/anon")).unwrap();
        // 이 앱보다 새 형식이라 읽을 수 없는 목록.
        std::fs::write(
            env.path("profiles/anon/library.json"),
            br#"{"version":99,"repos":[]}"#,
        )
        .unwrap();
        env.accounts.sign_in_for_test("tuna", 7, TOKEN);
        let session = env.open();
        let view = session.view().unwrap();
        assert_eq!(view.profile, "u7");
        assert_eq!(view.anon_repos, 0);
    }

    #[test]
    fn remote_factory_is_used_for_every_opened_drawer() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        let env = Env::new();
        let made = Arc::new(AtomicUsize::new(0));
        let counter = made.clone();
        let factory: RemoteFactory = Arc::new(move || {
            counter.fetch_add(1, Ordering::SeqCst);
            Box::new(|a| format!("file:///nowhere/{}", a.key()))
        });
        let session = Session::open(
            Ok(env.data.path().to_path_buf()),
            env.accounts.clone(),
            Some(factory),
        );
        assert_eq!(made.load(Ordering::SeqCst), 1);
        let addr = aa_app::parse_address("a/b").unwrap();
        assert_eq!(
            session.library().unwrap().remote_url_of(&addr),
            "file:///nowhere/a/b"
        );
        env.login(&session, "tuna", 7);
        assert_eq!(made.load(Ordering::SeqCst), 2);
    }
}
