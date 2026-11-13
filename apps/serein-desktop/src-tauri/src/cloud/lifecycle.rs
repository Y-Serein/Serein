use super::*;
use std::sync::{Condvar, MutexGuard};
use std::time::Instant;

/// A consistency handle, never an authorization credential. The command bridge
/// must pass the context captured when the user initiated the operation.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub struct SessionContext {
    manager: String,
    epoch: u64,
    subject: String,
}

#[derive(Default)]
struct Flight {
    running: bool,
    completed: Option<(SessionContext, Instant, Result<Session, String>)>,
}

#[derive(Default)]
pub(super) struct RefreshGate {
    state: Mutex<Flight>,
    pub(super) wake: Condvar,
    pub running: std::sync::atomic::AtomicBool,
}
impl RefreshGate {
    pub(super) fn clear_completed(&self) {
        self.state.lock().unwrap_or_else(|e|e.into_inner()).completed=None;
        self.wake.notify_all();
    }
}

struct FlightOwner<'a>(&'a RefreshGate);
impl Drop for FlightOwner<'_> {
    fn drop(&mut self) {
        // Also release waiters if a worker unwinds. Never leave an infinite
        // in-flight flag after an unrelated panic.
        let mut flight = self.0.state.lock().unwrap_or_else(|e| e.into_inner());
        flight.running = false;
        self.0.running.store(false, Ordering::SeqCst);
        self.0.wake.notify_all();
    }
}

impl CloudManager {
    pub fn retry_session(&self) -> Result<Snapshot,String> {
        self.retry_session_for(&self.session_context()?)
    }
    pub fn retry_session_for(&self, expected:&SessionContext)->Result<Snapshot,String>{
        self.require_context(expected)?;
        self.0.refresh.clear_completed();
        self.token_for(&expected)?;
        Ok(self.snapshot())
    }
    pub fn session_context(&self) -> Result<SessionContext, String> {
        let state = self.0.state.lock().unwrap();
        let session = state.session.as_ref().ok_or("请先在设置中登录")?;
        Ok(self.context_for(session))
    }

    pub(super) fn context_for(&self, session: &Session) -> SessionContext {
        SessionContext {
            manager: self.0.instance.clone(),
            epoch: session.epoch,
            subject: session.subject.clone(),
        }
    }

    pub(crate) fn require_context(&self, context: &SessionContext) -> Result<(), String> {
        if context.manager != self.0.instance
            || context.epoch != self.0.session_epoch.load(Ordering::SeqCst)
        {
            return Err("此设备已退出或切换账号，请在当前账号重新发起操作".into());
        }
        Ok(())
    }

    pub(super) fn token(&self) -> Result<Session, String> {
        let context = self.session_context()?;
        self.token_for(&context)
    }

    pub(super) fn token_for(&self, context: &SessionContext) -> Result<Session, String> {
        let gate = &self.0.refresh;
        let deadline = Instant::now() + Duration::from_secs(25);
        let mut flight = gate.state.lock().map_err(|_| "登录恢复未完成，请重试")?;
        loop {
            self.require_context(context)?;
            if !flight.running { break; }
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                return Err("登录恢复仍在处理中，可稍后重试；本地内容已保留".into());
            }
            let (next, _) = gate.wake.wait_timeout(flight, remaining)
                .map_err(|_| "登录恢复未完成，请重试")?;
            flight = next;
        }
        if let Some((owner, until, result)) = &flight.completed {
            if owner == context && *until > Instant::now() {
                return result.clone();
            }
        }
        flight.running = true;
        gate.running.store(true, Ordering::SeqCst);
        drop(flight);
        let owner = FlightOwner(gate);
        let result = self.refresh_token_for(context);
        let result = self.require_context(context).and(result);
        {
            let mut flight = gate.state.lock().map_err(|_| "登录恢复未完成，请重试")?;
            flight.completed = Some((context.clone(), Instant::now() + Duration::from_secs(2), result.clone()));
        }
        drop(owner);
        result
    }

    pub(super) fn observe_unauthorized(&self, previous:&Session) {
        let mut state=self.0.state.lock().unwrap();
        if self.require_session(previous).is_err(){return}
        if let Some(current)=state.session.as_mut().filter(|s|s.epoch==previous.epoch&&s.access_token==previous.access_token){
            current.expires_at=0;
            state.error=Some("登录连接需要恢复，请重试；本地内容已保留".into());
            self.0.revision.fetch_add(1,Ordering::SeqCst);
            drop(state);self.0.refresh.clear_completed();
        }
    }

    /// Lifecycle changes and final local sync commits share this exact gate.
    /// Never wait for HTTP or refresh completion while holding it.
    pub(super) fn commit_guard(&self) -> Result<MutexGuard<'_, ()>, String> {
        self.0.commit_gate.lock().map_err(|_| "本次同步提交未完成，请重试".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    struct LocalFixture { root: PathBuf, manager: CloudManager }
    impl LocalFixture {
        fn new() -> Self {
            let root = std::env::temp_dir().join(format!("serein-lifecycle-test-{}", random(12).unwrap()));
            fs::create_dir_all(root.join("files")).unwrap();
            let manager = CloudManager::new(root.join("state")).unwrap();
            let mut state = manager.0.state.lock().unwrap();
            state.session = Some(Session { device: None, epoch: 0, access_token: "fixture-access".into(), refresh_token: "yrt_fixture".into(), refresh_pending: false, expires_at: now()+3600, subject: "account-a".into(), email: "fixture@example.invalid".into() });
            state.catalog.online = true;
            state.bindings.push(Binding { association: "association-a".into(), id: "10".into(), name: "fixture".into(), root: root.join("files").to_string_lossy().into(), subject: "account-a".into(), paused: false, last_sync: None, error: None, conflicts: BTreeMap::new(), issues: BTreeMap::new(), baseline: BTreeMap::new() });
            drop(state);
            Self { root, manager }
        }
    }
    impl Drop for LocalFixture { fn drop(&mut self) { fs::remove_dir_all(&self.root).unwrap(); } }

    #[test]
    fn queued_task_never_borrows_a_new_accounts_credentials() {
        let f=LocalFixture::new();
        let context=f.manager.session_context().unwrap();
        let _commit=f.manager.commit_guard().unwrap();
        {
            let mut state=f.manager.0.state.lock().unwrap();
            let b=state.session.as_mut().unwrap();b.epoch=1;b.subject="account-b".into();b.access_token="fixture-b".into();
            f.manager.0.session_epoch.store(1,Ordering::SeqCst);
        }
        let error=f.manager.task_request_for(context,"POST".into(),"/tasks/123/comment".into(),Some(json!({"body":"belongs-to-a"})),"fixture-operation-a".into()).err().unwrap();
        assert!(error.contains("切换账号"));
        assert_eq!(f.manager.session_context().unwrap().subject,"account-b");
    }

    #[test]
    fn context_from_another_manager_is_never_accepted() {
        let a=LocalFixture::new();let b=LocalFixture::new();
        assert!(b.manager.token_for(&a.manager.session_context().unwrap()).is_err());
    }

    #[test]
    fn logout_wakes_refresh_waiters_without_waiting_for_the_network_worker() {
        let f=LocalFixture::new();let context=f.manager.session_context().unwrap();
        f.manager.0.refresh.state.lock().unwrap().running=true;
        let manager=f.manager.clone();let (started,ready)=mpsc::channel();
        let thread=std::thread::spawn(move||{started.send(()).unwrap();manager.token_for(&context).err().unwrap()});
        ready.recv_timeout(Duration::from_secs(2)).unwrap();
        f.manager.logout().unwrap();
        assert!(thread.join().unwrap().contains("切换账号"));
    }

    #[test]
    fn stopped_binding_cannot_replace_or_delete_local_files() {
        let f=LocalFixture::new();let session=f.manager.token().unwrap();
        let binding=f.manager.snapshot().bindings[0].clone();let root=f.root.join("files");
        fs::write(root.join("a.md"),b"original").unwrap();
        f.manager.binding_action("10".into(),"pause".into()).unwrap();
        for replacement in [Some(b"cloud".as_slice()),None] {
            assert!(f.manager.apply_bound_download(&session,&binding,&root,"a.md",Some(&hash(b"original")),replacement).is_err());
            assert_eq!(fs::read(root.join("a.md")).unwrap(),b"original");
        }
        f.manager.binding_action("10".into(),"resume".into()).unwrap();
        // A resume creates a new association; the old worker stays invalid.
        assert!(f.manager.apply_bound_download(&session,&binding,&root,"a.md",Some(&hash(b"original")),Some(b"cloud")).is_err());
        let current=f.manager.snapshot().bindings[0].clone();
        f.manager.apply_bound_download(&session,&current,&root,"a.md",Some(&hash(b"original")),Some(b"cloud")).unwrap();
        assert_eq!(fs::read(root.join("a.md")).unwrap(),b"cloud");
    }

    #[test]
    fn lifecycle_success_waits_for_the_final_commit_boundary() {
        let f=LocalFixture::new();let guard=f.manager.commit_guard().unwrap();
        let manager=f.manager.clone();let (started,ready)=mpsc::channel();let (done,completion)=mpsc::channel();
        let thread=std::thread::spawn(move||{started.send(()).unwrap();let result=manager.binding_action("10".into(),"pause".into());done.send(result.is_ok()).unwrap();});
        ready.recv_timeout(Duration::from_secs(2)).unwrap();
        assert!(completion.try_recv().is_err());
        drop(guard);
        assert!(completion.recv_timeout(Duration::from_secs(2)).unwrap());thread.join().unwrap();
        assert!(f.manager.snapshot().bindings[0].paused);
    }
}
