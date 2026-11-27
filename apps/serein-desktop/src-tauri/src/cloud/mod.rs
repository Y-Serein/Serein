mod browser;
mod auth_store;
mod device;
mod lifecycle;
mod journal;
pub use lifecycle::SessionContext;
mod credentials;
mod sync;
mod workspace;
mod tasks;
pub use workspace::LocalWorkspace;
#[cfg(test)]
mod tests;

use base64::{
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
    Engine,
};
use reqwest::{
    blocking::{Client, Response},
    Method,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs,
    io::Read,
    path::PathBuf,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};

const CLIENT_ID: &str = "yserein-documents-desktop";
const REDIRECT_URI: &str = "http://127.0.0.1:43824/callback";
const MAX_FILE_BYTES: u64 = 50_000_000;
pub use tasks::TaskFailure;
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}
fn random(bytes: usize) -> Result<String, String> {
    let mut value = vec![0; bytes];
    getrandom::getrandom(&mut value).map_err(|_| "无法生成登录请求")?;
    Ok(URL_SAFE_NO_PAD.encode(value))
}
fn hash(data: &[u8]) -> String {
    format!("{:x}", Sha256::digest(data))
}

#[derive(Clone, Serialize, Deserialize)]
struct Session {
    #[serde(default)]
    device: Option<device::DeviceSession>,
    #[serde(skip)]
    epoch: u64,
    access_token: String,
    refresh_token: String,
    #[serde(default)]
    refresh_pending: bool,
    expires_at: u64,
    subject: String,
    email: String,
}
#[derive(Clone)]
struct Pending {
    request_id: String,
    attempt_token: String,
    verifier: String,
    state: String,
    expires_at: u64,
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Account {
    pub subject: String,
    pub email: String,
}
#[derive(Clone, Serialize, Deserialize, Default)]
pub struct Baseline {
    hash: String,
    etag: String,
    directory: bool,
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Binding {
    #[serde(default)]
    association: String,
    pub id: String,
    pub name: String,
    pub root: String,
    pub subject: String,
    #[serde(default)]
    pub paused: bool,
    #[serde(default)]
    pub last_sync: Option<u64>,
    #[serde(default)]
    pub error: Option<String>,
    #[serde(default)]
    pub conflicts: BTreeMap<String, String>,
    #[serde(default)]
    pub issues: BTreeMap<String, String>,
    #[serde(default, skip_serializing)]
    pub baseline: BTreeMap<String, Baseline>,
}
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum LogoutRevocation {
    Pending,
    Processed,
    Unconfirmed,
    Unavailable,
}

#[derive(Default)]
struct State {
    logout_revocation: Option<LogoutRevocation>,
    login_candidate: Option<(Session,u64)>,
    login_candidate_saved: bool,
    login_completed_generation: Option<u64>,
    login_error: Option<String>,
    candidate_can_resume: bool,
    storage_error: Option<String>,
    reauthentication: bool,
    session: Option<Session>,
    pending: Option<Pending>,
    challenge: Option<(String, u64, u64)>,
    bindings: Vec<Binding>,
    error: Option<String>,
    catalog: workspace::Catalog,
}
struct Core {
    credential_owner: Mutex<Option<credentials::Owner>>,
    device_sessions: bool,
    token_transport: Arc<dyn device::TokenTransport>,
    revision: AtomicU64,
    root: PathBuf,
    cloud_url: String,
    docs_url: String,
    http: Client,
    state: Mutex<State>,
    generation: AtomicU64,
    session_epoch: AtomicU64,
    sync_lock: Mutex<()>,
    refresh: lifecycle::RefreshGate,
    commit_gate: Mutex<()>,
    instance: String,
    connect_lock: Mutex<()>,
}
#[derive(Clone)]
pub struct CloudManager(Arc<Core>);
#[derive(Serialize)]
pub struct Snapshot {
    pub login_generation: Option<u64>,
    pub login_completed_generation: Option<u64>,
    pub login_error: Option<String>,
    pub login_pending: bool,
    pub logout_revocation: Option<LogoutRevocation>,
    pub revision: u64,
    pub reauthentication_required: bool,
    pub context: Option<SessionContext>,
    pub account: Option<Account>,
    pub bindings: Vec<Binding>,
    pub online: bool,
    pub workspaces: Vec<LocalWorkspace>,
    pub error: Option<String>,
}

fn json_response(response: Response, limit: u64) -> Result<Value, String> {
    let status = response.status();
    let mut bytes = Vec::new();
    response
        .take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "响应中断，请重试")?;
    if bytes.len() as u64 > limit {
        return Err("服务响应过大，请重试".into());
    }
    let data: Value = serde_json::from_slice(&bytes).map_err(|_| "服务响应无效，请稍后重试")?;
    if !status.is_success() {
        return Err(data
            .get("error_description")
            .or_else(|| data.get("error"))
            .and_then(Value::as_str)
            .filter(|s| s.len() < 500)
            .unwrap_or("服务未完成操作，请稍后重试")
            .to_string());
    }
    Ok(data)
}

fn valid_inline_image(value: &str, exact: Option<(u32, u32)>) -> bool {
    let Some((prefix, encoded)) = value.split_once(',') else {
        return false;
    };
    if !matches!(prefix, "data:image/png;base64" | "data:image/jpeg;base64") {
        return false;
    }
    let Ok(bytes) = STANDARD.decode(encoded) else {
        return false;
    };
    if bytes.len() > 384 << 10 {
        return false;
    }
    let dimensions = if prefix == "data:image/png;base64" {
        if bytes.len() < 24 || !bytes.starts_with(b"\x89PNG\r\n\x1a\n") || &bytes[12..16] != b"IHDR"
        {
            return false;
        }
        Some((
            u32::from_be_bytes(bytes[16..20].try_into().unwrap()),
            u32::from_be_bytes(bytes[20..24].try_into().unwrap()),
        ))
    } else {
        if !bytes.starts_with(b"\xff\xd8") {
            return false;
        }
        let mut index = 2;
        let mut size = None;
        while index + 3 < bytes.len() {
            if bytes[index] != 0xff {
                return false;
            }
            while index < bytes.len() && bytes[index] == 0xff {
                index += 1
            }
            if index >= bytes.len() {
                return false;
            }
            let marker = bytes[index];
            index += 1;
            if marker == 0xda || marker == 0xd9 {
                break;
            }
            if matches!(marker, 0x01 | 0xd0..=0xd7) {
                continue;
            }
            if index + 2 > bytes.len() {
                return false;
            }
            let length = u16::from_be_bytes([bytes[index], bytes[index + 1]]) as usize;
            if length < 2 || index + length > bytes.len() {
                return false;
            }
            if matches!(
                marker,
                0xc0 | 0xc1
                    | 0xc2
                    | 0xc3
                    | 0xc5
                    | 0xc6
                    | 0xc7
                    | 0xc9
                    | 0xca
                    | 0xcb
                    | 0xcd
                    | 0xce
                    | 0xcf
            ) {
                if length < 7 {
                    return false;
                }
                size = Some((
                    u16::from_be_bytes([bytes[index + 5], bytes[index + 6]]) as u32,
                    u16::from_be_bytes([bytes[index + 3], bytes[index + 4]]) as u32,
                ));
                break;
            }
            index += length;
        }
        size
    };
    dimensions.is_some_and(|(w, h)| {
        w > 0 && h > 0 && w <= 1024 && h <= 1024 && exact.is_none_or(|expected| expected == (w, h))
    })
}

impl CloudManager {
    pub fn new(root: PathBuf) -> Result<Self, String> {
        Self::with_session_mode(root, false)
    }
    /// Enable only after the server supports and registers the new client.
    pub fn with_device_sessions(root: PathBuf) -> Result<Self, String> {
        Self::with_session_mode(root, true)
    }
    fn with_session_mode(root: PathBuf, device_sessions: bool) -> Result<Self, String> {
        // Acquire ownership before reading a mutable credential/catalog snapshot.
        let early_owner=if device_sessions {Some(credentials::Owner::acquire(&root)?)}else{None};
        let mut state = State::default();
        match credentials::load(&root.join("session.dat")) {
            Ok(Some(bytes)) => match auth_store::load(&bytes) {
                Ok((session,candidate)) => {
                    if session.as_ref().is_some_and(|s|s.refresh_pending) {
                        state.error = Some("上次登录刷新未确认，请重新登录；本地文件和草稿已保留。".into());
                    }
                    state.session=session;state.login_candidate_saved=candidate.is_some();state.login_candidate=candidate;
                }
                Err(error) => state.error=Some(error),
            },
            Ok(None) => (),
            Err(error) => state.error = Some(error),
        }
        let manifest = root.join("bindings.json");
        if manifest.exists() {
            let bytes = fs::read(&manifest).map_err(|_| "无法读取云文件夹设置")?;
            if bytes.len() > 16 << 20 {
                return Err("云文件夹设置过大".into());
            }
            state.bindings =
                serde_json::from_slice(&bytes).map_err(|_| "云文件夹设置损坏，原文件已保留")?;
            // Baselines are loaded separately: the UI never receives their content.
            for binding in &mut state.bindings {
                let path = root.join(format!(
                    "baseline-{}.json",
                    hash(format!("{}:{}", binding.subject, binding.id).as_bytes())
                ));
                if path.exists() {
                    binding.baseline =
                        serde_json::from_slice(&fs::read(path).map_err(|_| "无法读取同步基线")?)
                            .map_err(|_| "同步基线损坏，原文件已保留")?;
                }
            }
        }
        state.catalog = workspace::load(&root, &state.bindings)?;
        let http = Client::builder()
            .connect_timeout(Duration::from_secs(8))
            .timeout(Duration::from_secs(90))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|_| "无法创建网络连接")?;
        let owner=if early_owner.is_some(){early_owner}else if state.session.as_ref().is_some_and(|s|s.device.is_some()) || state.login_candidate.is_some(){Some(credentials::Owner::acquire(&root)?)}else{None};
        let manager = Self(Arc::new(Core {
            credential_owner: Mutex::new(owner),
            device_sessions,
            token_transport: Arc::new(device::HttpTokenTransport(http.clone())),
            revision: AtomicU64::new(0),
            root,
            cloud_url: "https://cloud.yserein.com".into(),
            docs_url: "https://docs.yserein.com".into(),
            http,
            state: Mutex::new(state),
            generation: AtomicU64::new(0),
            session_epoch: AtomicU64::new(0),
            sync_lock: Mutex::new(()),
            refresh: lifecycle::RefreshGate::default(),
            commit_gate: Mutex::new(()),
            instance: random(16)?,
            connect_lock: Mutex::new(()),
        }));
        #[cfg(not(test))]
        {
            let weak = Arc::downgrade(&manager.0);
            std::thread::spawn(move || loop {
                std::thread::sleep(Duration::from_secs(30));
                let Some(core) = weak.upgrade() else { break };
                if core.state.lock().unwrap().candidate_can_resume {
                    let _=CloudManager(core.clone()).retry_login();
                }
                let eligible = {
                    let state = core.state.lock().unwrap();
                    state.catalog.online && state.session.as_ref().is_some_and(|s| {
                        state
                            .bindings
                            .iter()
                            .any(|b| b.subject == s.subject && !b.paused)
                            || state.catalog.items.iter().any(|w| w.sync_enabled && w.remote_id.is_none() && w.error.is_none() && w.subject.as_ref().is_none_or(|u| u == &s.subject))
                    })
                };
                if eligible {
                    let epoch = core.session_epoch.load(Ordering::SeqCst);
                    let manager = CloudManager(core);
                    if let Err(error) = manager.sync_all() {
                        let mut state = manager.0.state.lock().unwrap();
                        if state.session.is_some()
                            && manager.0.session_epoch.load(Ordering::SeqCst) == epoch
                        {
                            state.error = Some(error);
                        }
                    }
                }
            });
        }
        Ok(manager)
    }
    pub fn snapshot(&self) -> Snapshot {
        let state = self.0.state.lock().unwrap();
        Snapshot {
            login_generation:state.login_candidate.as_ref().map(|p|p.1),
            login_completed_generation:state.login_completed_generation,
            login_error:state.login_error.clone(),
            login_pending: state.login_candidate.is_some(),
            logout_revocation: state.logout_revocation,
            revision: self.0.revision.load(Ordering::SeqCst),
            reauthentication_required: state.reauthentication || state.session.as_ref().is_some_and(|s| s.refresh_pending)
                && !self.0.refresh.running.load(Ordering::SeqCst),
            context: state.session.as_ref().map(|s| self.context_for(s)),
            account: state.session.as_ref().map(|s| Account {
                subject: s.subject.clone(),
                email: s.email.clone(),
            }),
            bindings: state.bindings.clone(),
            online: state.catalog.online,
            workspaces: state.catalog.items.clone(),
            error: state.error.clone().or(state.storage_error.clone()),
        }
    }
    fn cancel_login_inner(&self,all:bool) -> Result<(),String> {
        let _commit=self.commit_guard()?;
        let mut state=self.0.state.lock().unwrap();
        if state.login_candidate_saved{self.save_auth(state.session.as_ref(),None)?;}
        self.0.generation.fetch_add(1,Ordering::SeqCst);
        state.login_candidate=None;state.candidate_can_resume=false;state.login_candidate_saved=false;state.challenge=None;if all{state.pending=None;}Ok(())
    }
    pub fn cancel_login(&self) -> Result<(),String> { self.cancel_login_inner(false) }
    pub fn cancel_all_login(&self) -> Result<(),String> { self.cancel_login_inner(true) }
    pub fn challenge(&self) -> Result<Value, String> {
        self.cancel_login()?;
        let generation = self.0.generation.load(Ordering::SeqCst);
        let response = self
            .0
            .http
            .get(format!("{}/v1/desktop/captcha/challenge", self.0.cloud_url))
            .timeout(Duration::from_secs(15))
            .send()
            .map_err(|_| "安全验证获取失败或超时，请换一张后重试")?;
        let mut data = json_response(response, 512 << 10)?;
        let id = data["id"]
            .as_str()
            .filter(|s| s.starts_with("cap_") && s.len() <= 128)
            .ok_or("安全验证无效，请换一张")?
            .to_string();
        if data["width"] != 300 || data["height"] != 220 || data["required"] != 3 {
            return Err("安全验证尺寸无效，请换一张".into());
        }
        if !data["image"]
            .as_str()
            .is_some_and(|image| valid_inline_image(image, Some((300, 220))))
            || !data["prompt"]
                .as_str()
                .is_some_and(|image| valid_inline_image(image, None))
        {
            return Err("安全验证图片无效，请换一张".into());
        }
        let lifetime = data["expires_in"]
            .as_u64()
            .filter(|n| (1..=900).contains(n))
            .ok_or("安全验证有效期无效")?;
        let _commit = self.commit_guard()?;
        let mut state = self.0.state.lock().unwrap();
        if self.0.generation.load(Ordering::SeqCst) != generation {
            return Err("本次安全验证已取消".into());
        }
        state.challenge = Some((id, now() + lifetime, generation));
        data.as_object_mut().unwrap().remove("id");
        data["generation"] = json!(generation);
        Ok(data)
    }
    pub fn send_code(
        &self,
        email: String,
        points: Vec<(u32, u32)>,
        generation: u64,
    ) -> Result<Value, String> {
        let email = email.trim();
        if email.len() > 254 || !email.contains('@') || email.chars().any(char::is_whitespace) {
            return Err("请输入有效的邮箱地址。".into());
        }
        if points.len() != 3 || points.iter().any(|(x, y)| *x >= 300 || *y >= 220) {
            return Err("请按提示完成全部点选。".into());
        }
        let challenge = {
            let state = self.0.state.lock().unwrap();
            state
                .challenge
                .clone()
                .filter(|(_, expires, g)| *expires > now() && *g == generation)
                .ok_or("安全验证已失效，请换一张")?
        };
        let verifier = random(48)?;
        let oauth_state = random(32)?;
        let response = self.0.http.post(format!("{}/v1/desktop/email/start", self.0.cloud_url)).timeout(Duration::from_secs(15)).json(&json!({"email":email,"captcha_id":challenge.0,"captcha_points":points.into_iter().map(|(x,y)|json!({"x":x,"y":y})).collect::<Vec<_>>(),"response_type":"code","client_id":self.oauth_client(),"redirect_uri":self.oauth_redirect(),"dpop_jkt":self.authorization_key()?,"scope":"openid profile offline_access","state":oauth_state,"code_challenge":URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes())),"code_challenge_method":"S256"})).send().map_err(|_| "验证码发送结果未知，请稍后核对或重新获取")?;
        let data = json_response(response, 65536)?;
        let pending = Pending {
            request_id: data["request_id"]
                .as_str()
                .filter(|s| s.starts_with("swor_") && s.len() <= 128)
                .ok_or("验证码请求无效")?
                .into(),
            attempt_token: data["attempt_token"]
                .as_str()
                .filter(|s| s.starts_with("yse_"))
                .ok_or("验证码请求无效")?
                .into(),
            verifier,
            state: oauth_state,
            expires_at: now()
                + data["expires_in"]
                    .as_u64()
                    .filter(|n| (1..=900).contains(n))
                    .ok_or("验证码有效期无效")?,
        };
        let _commit = self.commit_guard()?;
        let mut state = self.0.state.lock().unwrap();
        if self.0.generation.load(Ordering::SeqCst) != generation {
            return Err("本次登录请求已取消".into());
        }
        state.pending = Some(pending);
        state.challenge = None;
        Ok(
            json!({"expires_in":data["expires_in"],"resend_after":data.get("resend_after").cloned().unwrap_or(json!(60))}),
        )
    }
    fn exchange(&self, form: &[(&str, &str)]) -> Result<Value, String> {
        if self.0.device_sessions { return self.exchange_device_code(form); }
        let response = self
            .0
            .http
            .post(format!("{}/oauth/token", self.0.cloud_url))
            .timeout(Duration::from_secs(15))
            .form(form)
            .send()
            .map_err(|_| "登录请求未确认，请重新登录")?;
        json_response(response, 65536)
    }
    pub fn verify_code(&self, code: String) -> Result<Snapshot, String> {
        if code.len() != 6 || !code.bytes().all(|b| b.is_ascii_digit()) {
            return Err("请输入邮件中的 6 位数字验证码。".into());
        }
        let _guard = self.0.sync_lock.lock().unwrap();
        let generation = self.0.generation.load(Ordering::SeqCst);
        let pending = self
            .0
            .state
            .lock()
            .unwrap()
            .pending
            .clone()
            .filter(|p| p.expires_at > now())
            .ok_or("验证码请求已失效，请重新获取")?;
        let response = self.0.http.post(format!("{}/v1/desktop/email/verify", self.0.cloud_url)).timeout(Duration::from_secs(15)).json(&json!({"request_id":pending.request_id,"attempt_token":pending.attempt_token,"code":code})).send().map_err(|_| "验证码核验失败或超时，请重试")?;
        let authorized = json_response(response, 65536)?;
        if authorized["state"].as_str() != Some(&pending.state) {
            return Err("邮箱登录请求校验失败，请重新登录。".into());
        }
        let code = authorized["code"]
            .as_str()
            .filter(|s| !s.is_empty())
            .ok_or("授权码缺失，请重新登录")?;
        let data = self.exchange(&[
            ("grant_type", "authorization_code"),
            ("client_id", self.oauth_client()),
            ("redirect_uri", self.oauth_redirect()),
            ("code_verifier", &pending.verifier),
            ("code", code),
        ])?;
        self.commit_login(&data, generation)
    }
    fn commit_login(&self, data: &Value, generation: u64) -> Result<Snapshot, String> {
        let session=self.session_from_tokens(data,None)?;
        {
            let _commit=self.commit_guard()?;let mut state=self.0.state.lock().unwrap();
            if self.0.generation.load(Ordering::SeqCst)!=generation{return Err("本次登录已取消".into())}
            let saved=self.save_auth(state.session.as_ref(),Some(&(session.clone(),generation)));
            state.login_candidate=Some((session.clone(),generation));state.candidate_can_resume=true;state.login_candidate_saved=saved.is_ok();
            if let Err(error)=saved{state.storage_error=Some(error.clone());return Err(error)}
        }
        self.finish_login(session,generation)
    }
    fn session_from_tokens(
        &self,
        data: &Value,
        previous: Option<&Session>,
    ) -> Result<Session, String> {
        Ok(Session {
            device: self.device_from_response(data,previous)?,
            epoch: previous.map(|s| s.epoch).unwrap_or_default(),
            access_token: data["access_token"]
                .as_str()
                .filter(|s| !s.is_empty() && s.len() <= 4096)
                .ok_or("登录令牌无效")?
                .into(),
            refresh_token: data.get("refresh_token").and_then(Value::as_str)
                .or_else(|| if data.get("refresh_token").is_none(){previous.filter(|s|s.device.is_some()).map(|s|s.refresh_token.as_str())}else{None})
                .filter(|s| s.starts_with("yrt_") && s.len() <= 512)
                .ok_or("刷新令牌无效")?
                .into(),
            refresh_pending: false,
            expires_at: now()
                + data["expires_in"]
                    .as_u64()
                    .filter(|n| (30..=3600).contains(n))
                    .ok_or("登录有效期无效")?,
            subject: previous.map(|s| s.subject.clone()).unwrap_or_default(),
            email: previous.map(|s| s.email.clone()).unwrap_or_default(),
        })
    }
    fn profile_with(&self, token: &str) -> Result<Account, String> {
        serde_json::from_value(self.0.token_transport.profile(&format!("{}/v1/documents/me",self.0.cloud_url),token)?)
            .map_err(|_|"账号信息无效".into())
    }
    fn refresh_token_for(&self, expected: &SessionContext) -> Result<Session, String> {
        self.require_context(expected)?;
        let session = self
            .0
            .state
            .lock()
            .unwrap()
            .session
            .clone()
            .ok_or("请先在设置中登录")?;
        if &self.context_for(&session) != expected {
            return Err("登录身份已改变，请重新发起操作".into());
        }
        if session.device.is_some() {
            if self.0.state.lock().unwrap().reauthentication {return Err("此设备会话需要重新授权，本地内容已保留".into())}
            if session.expires_at > now()+45 { return Ok(session); }
            return self.refresh_device(&session);
        }
        if session.refresh_pending {
            return Err(self.0.state.lock().unwrap().error.clone().unwrap_or_else(||
                "登录刷新未确认，请重新登录；本地文件和草稿已保留。".into()));
        }
        if session.expires_at > now() + 45 {
            return Ok(session);
        }
        // Persist intent before sending: a lost response or a crash must never
        // cause this single-use refresh token to be sent again after restart.
        let mut pending = session.clone();
        pending.refresh_pending = true;
        {
            let mut state = self.0.state.lock().unwrap();
            self.require_session(&session)?;
            self.save_auth(Some(&pending),state.login_candidate.as_ref().filter(|_|state.login_candidate_saved))?;
            state.session = Some(pending);
            state.error = None;
        }
        let response = self.0.http.post(format!("{}/oauth/token", self.0.cloud_url))
            .timeout(Duration::from_secs(15)).form(&[
            ("grant_type", "refresh_token"),
            ("client_id", CLIENT_ID),
            ("refresh_token", &session.refresh_token),
        ]).send();
        let result = match response {
            Ok(response) => json_response(response, 65536)
                .and_then(|data| self.commit_refresh(&session, &data)),
            Err(error) if error.is_connect() => {
                // No connection was made, so no rotation could have occurred.
                let mut state = self.0.state.lock().unwrap();
                self.require_session(&session)?;
                if let Err(error) = self.save_auth(Some(&session),state.login_candidate.as_ref().filter(|_|state.login_candidate_saved)) {
                    let message = format!("{error}；请重新登录，本地文件和草稿已保留。");
                    state.error = Some(message.clone());
                    return Err(message);
                }
                state.session = Some(session);
                return Err("暂时无法连接登录服务，可稍后重试；本地文件和草稿已保留。".into());
            }
            Err(_) => Err("登录刷新结果未确认".into()),
        };
        if let Err(error) = result {
            let message = format!("{error}；请重新登录。本地文件和草稿已保留。");
            let mut state = self.0.state.lock().unwrap();
            self.require_session(&session)?;
            state.error = Some(message.clone());
            return Err(message);
        }
        result
    }
    fn require_session(&self, session: &Session) -> Result<(), String> {
        if self.0.session_epoch.load(Ordering::SeqCst) != session.epoch {
            return Err("此设备已退出或切换账号，本次云操作已停止".into());
        }
        Ok(())
    }
    fn commit_refresh(&self, previous: &Session, data: &Value) -> Result<Session, String> {
        let next = self.session_from_tokens(data, Some(previous))?;
        let mut state = self.0.state.lock().unwrap();
        self.require_session(previous)?;
        if !state
            .session
            .as_ref()
            .is_some_and(|session| session.epoch == previous.epoch)
        {
            return Err("登录状态已改变，请重新发起操作".into());
        }
        self.save_auth(Some(&next),state.login_candidate.as_ref().filter(|_|state.login_candidate_saved))?;
        state.session = Some(next.clone());
        Ok(next)
    }

    pub fn logout(&self) -> Result<Snapshot, String> {
        self.clear_login(None)?;
        Ok(self.snapshot())
    }

    pub fn logout_for(&self, expected: &SessionContext) -> Result<Snapshot, String> {
        let (session, epoch) = self.clear_login(Some(expected))?;
        if let Some(session) = session {
            let result = self.revoke_device_session(&session);
            let mut state = self.0.state.lock().unwrap();
            if self.0.session_epoch.load(Ordering::SeqCst) == epoch && state.session.is_none() {
                state.logout_revocation = Some(result);
                self.0.revision.fetch_add(1, Ordering::SeqCst);
            }
        }
        Ok(self.snapshot())
    }

    fn clear_login(&self, expected: Option<&SessionContext>) -> Result<(Option<Session>, u64), String> {
        let _commit = self.commit_guard()?;
        if let Some(expected) = expected {
            self.require_context(expected)?;
        }
        let mut state = self.0.state.lock().unwrap();
        self.save_auth(None, None)?;
        self.0.generation.fetch_add(1, Ordering::SeqCst);
        let epoch = self.0.session_epoch.fetch_add(1, Ordering::SeqCst).wrapping_add(1);
        let session = state.session.take();
        state.logout_revocation = expected.map(|_| LogoutRevocation::Pending);
        state.login_candidate = None;
        state.login_candidate_saved = false;
        state.login_completed_generation = None;
        state.login_error = None;
        state.candidate_can_resume = false;
        state.pending = None;
        state.challenge = None;
        state.error = None;
        state.storage_error = None;
        state.reauthentication = false;
        self.0.refresh.clear_completed();
        self.0.revision.fetch_add(1, Ordering::SeqCst);
        self.0.refresh.wake.notify_all();
        Ok((session, epoch))
    }
    fn request(
        &self,
        session: &Session,
        method: Method,
        endpoint: &str,
        query: &[(&str, &str)],
        data: Option<Vec<u8>>,
        etag: Option<&str>,
    ) -> Result<Response, String> {
        let active = self.token_for(&self.context_for(session))?;
        self.require_session(&active)?;
        let mut request = self
            .0
            .http
            .request(method, format!("{}{}", self.0.docs_url, endpoint))
            .query(query)
            .bearer_auth(&active.access_token);
        if let Some(bytes) = data {
            request = request
                .body(bytes)
                .header("Content-Type", "application/octet-stream");
        }
        if let Some(etag) = etag {
            request = if etag == "*" {
                request.header("If-None-Match", "*")
            } else {
                request.header("If-Match", etag)
            };
        }
        let response = request.send()
            .map_err(|_| "云端暂不可达，本地文件已保留，可稍后重试".to_string())?;
        self.require_session(&active)?;
        if response.status().as_u16()==401{self.observe_unauthorized(&active);}
        Ok(response)
    }
    pub fn workspaces(&self) -> Result<Value, String> {
        self.workspaces_for(&self.session_context()?)
    }
    pub fn workspaces_for(&self, expected: &SessionContext) -> Result<Value, String> {
        let _guard = self.0.sync_lock.lock().unwrap();
        let session = self.token_for(expected)?;
        let result = json_response(
            self.request(&session, Method::GET, "/v1/workspaces", &[], None, None)?,
            4 << 20,
        )?;
        self.require_session(&session)?;
        Ok(result)
    }
    pub fn workspace_action(
        &self,
        action: String,
        id: String,
        value: String,
        permission: String,
    ) -> Result<Value, String> {
        self.workspace_action_for(&self.session_context()?, action, id, value, permission)
    }
    pub fn workspace_action_for(&self, expected: &SessionContext, action: String, id: String, value: String, permission: String) -> Result<Value, String> {
        let _guard = self.0.sync_lock.lock().unwrap();
        let session = self.token_for(expected)?;
        if !id.is_empty() && !id.bytes().all(|b| b.is_ascii_digit()) {
            return Err("文件夹标识无效".into());
        }
        let (method, endpoint, body) = match action.as_str() {
            "create" => (
                Method::POST,
                "/v1/workspaces".to_string(),
                json!({"name":value}),
            ),
            "members" => (
                Method::GET,
                format!("/v1/workspaces/{id}/members"),
                Value::Null,
            ),
            "share" => (
                Method::POST,
                format!("/v1/workspaces/{id}/members"),
                json!({"email":value,"permission":permission}),
            ),
            "unshare" => {
                if !value.bytes().all(|b| b.is_ascii_digit()) || value.is_empty() {
                    return Err("共享标识无效".into());
                }
                (
                    Method::DELETE,
                    format!("/v1/workspaces/{id}/members/{value}"),
                    Value::Null,
                )
            }
            _ => return Err("操作无效".into()),
        };
        let mut request = self
            .0
            .http
            .request(method, format!("{}{}", self.0.docs_url, endpoint))
            .bearer_auth(&session.access_token);
        if !body.is_null() {
            request = request.json(&body);
        }
        self.require_session(&session)?;
        let response = request
            .send()
            .map_err(|_| "操作结果未确认，请刷新核对后重试")?;
        self.require_session(&session)?;
        if response.status().as_u16() == 204 {
            return Ok(json!({"completed":true}));
        }
        json_response(response, 1 << 20)
    }
}
