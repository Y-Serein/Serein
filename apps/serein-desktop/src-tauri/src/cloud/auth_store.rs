use super::*;

const FORMAT: &str = "serein-session-v2";
#[derive(Serialize,Deserialize)]
struct AuthRecord {
    format: String,
    active: Option<Session>,
    candidate: Option<Session>,
}

pub(super) fn load(bytes:&[u8])->Result<(Option<Session>,Option<(Session,u64)>),String>{
    let value:Value=serde_json::from_slice(bytes).map_err(|_|"登录状态无效，原记录已保留")?;
    if value.get("format").is_some(){
        let record:AuthRecord=serde_json::from_value(value).map_err(|_|"登录状态版本无效，原记录已保留")?;
        if record.format!=FORMAT{return Err("此登录记录需要兼容版本，原记录已保留".into())}
        return Ok((record.active,record.candidate.map(|s|(s,0))))
    }
    Ok((Some(serde_json::from_value(value).map_err(|_|"登录状态无效，原记录已保留")?),None))
}

impl CloudManager {
    pub(super) fn save_auth(&self,active:Option<&Session>,candidate:Option<&(Session,u64)>)->Result<(),String>{
        if candidate.is_some()||active.is_some_and(|s|s.device.is_some()){
            let mut owner=self.0.credential_owner.lock().map_err(|_|"本机登录状态正在恢复")?;
            if owner.is_none(){*owner=Some(credentials::Owner::acquire(&self.0.root)?);}
        }
        let path=self.0.root.join("session.dat");
        if active.is_none()&&candidate.is_none(){
            return match fs::remove_file(path){Ok(())=>Ok(()),Err(e)if e.kind()==std::io::ErrorKind::NotFound=>Ok(()),Err(_)=>Err("退出未完成，无法清除本机登录状态".into())}
        }
        // Preserve the old flat format for legacy-only sessions. New device
        // sessions and pending login results use one atomic protected record.
        let bytes=if candidate.is_none()&&active.is_some_and(|s|s.device.is_none()){
            serde_json::to_vec(active.unwrap())
        }else{
            serde_json::to_vec(&AuthRecord{format:FORMAT.into(),active:active.cloned(),candidate:candidate.map(|p|p.0.clone())})
        }.map_err(|_|"无法保存登录状态")?;
        credentials::save(&path,&bytes)
    }

    pub fn retry_login(&self)->Result<Snapshot,String>{
        self.0.state.lock().unwrap().candidate_can_resume=true;
        let _guard=self.0.sync_lock.try_lock().map_err(|_|"已有云操作正在收束，可稍后恢复登录")?;
        let (mut session,generation)=self.0.state.lock().unwrap().login_candidate.clone().ok_or("没有待恢复的登录")?;
        if session.expires_at<=now()+30 {
            let device=session.device.as_ref().ok_or("本次登录尚未完成且授权已到期，请重新授权")?;
            let (data,nonce)=self.device_exchange(&device.key,device.nonce.clone(),&[("grant_type","refresh_token"),("client_id",device::DEVICE_CLIENT),("refresh_token",&session.refresh_token)]).map_err(|e|{let mut state=self.0.state.lock().unwrap();if state.login_candidate.as_ref().is_some_and(|p|p.1==generation){state.login_error=Some(e.message.clone());if e.terminal{state.candidate_can_resume=false;}}e.message})?;
            let next=self.session_from_tokens(&data,Some(&session))?;
            if next.refresh_token!=session.refresh_token{return Err("登录恢复凭据校验失败".into())}
            session=next;session.device.as_mut().ok_or("设备会话缺失")?.nonce=nonce;
            let _commit=self.commit_guard()?;let mut state=self.0.state.lock().unwrap();
            if self.0.generation.load(Ordering::SeqCst)!=generation||state.login_candidate.as_ref().is_none_or(|p|p.1!=generation){return Err("本次登录已取消".into())}
            self.save_auth(state.session.as_ref(),Some(&(session.clone(),generation)))?;state.login_candidate=Some((session.clone(),generation));state.login_candidate_saved=true;
        }
        self.finish_login(session,generation)
    }

    pub(super) fn finish_login(&self,mut session:Session,generation:u64)->Result<Snapshot,String>{
        let profile=match self.profile_with(&session.access_token){Ok(p)=>p,Err(error)=>{let mut state=self.0.state.lock().unwrap();if self.0.generation.load(Ordering::SeqCst)==generation{state.login_error=Some(error.clone())}return Err(error)}};
        if profile.subject.is_empty()||profile.subject.len()>200||!profile.email.contains('@'){return Err("账号信息无效".into())}
        session.subject=profile.subject;session.email=profile.email;
        let _commit=self.commit_guard()?;let mut state=self.0.state.lock().unwrap();
        if self.0.generation.load(Ordering::SeqCst)!=generation||state.login_candidate.as_ref().is_none_or(|p|p.1!=generation||p.0.refresh_token!=session.refresh_token){return Err("本次登录已取消".into())}
        session.epoch=self.0.session_epoch.load(Ordering::SeqCst).wrapping_add(1);
        self.save_auth(Some(&session),None)?;
        self.0.session_epoch.store(session.epoch,Ordering::SeqCst);self.0.revision.fetch_add(1,Ordering::SeqCst);
        state.login_completed_generation=Some(generation);state.login_error=None;state.candidate_can_resume=false;state.session=Some(session);state.login_candidate=None;state.login_candidate_saved=false;state.pending=None;state.error=None;state.storage_error=None;state.reauthentication=false;
        state.logout_revocation = None;
        self.0.refresh.clear_completed();drop(state);Ok(self.snapshot())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;
    struct Profile {calls:AtomicUsize}
    impl device::TokenTransport for Profile {
        fn exchange(&self,_:&str,_:&[(&str,&str)],_:&str)->Result<device::TokenReply,String>{Err("unexpected token exchange".into())}
        fn profile(&self,_:&str,_:&str)->Result<Value,String>{if self.calls.fetch_add(1,Ordering::SeqCst)==0{Err("fixture profile outage".into())}else{Ok(json!({"subject":"verified-b","email":"fixture@example.invalid"}))}}
    }
    fn fixture()->(PathBuf,CloudManager,Arc<Profile>){
        let root=std::env::temp_dir().join(format!("serein-auth-store-test-{}",random(12).unwrap()));
        let mut manager=CloudManager::new(root.clone()).unwrap();let profile=Arc::new(Profile{calls:AtomicUsize::new(0)});Arc::get_mut(&mut manager.0).unwrap().token_transport=profile.clone();(root,manager,profile)
    }
    fn tokens()->Value{json!({"access_token":"fixture-access","refresh_token":"yrt_fixture","expires_in":900})}
    #[test]
    fn profile_failure_retains_credentials_and_recovers_after_restart(){
        let (root,manager,profile)=fixture();assert!(manager.commit_login(&tokens(),0).is_err());assert!(manager.snapshot().login_pending);assert!(manager.snapshot().account.is_none());drop(manager);
        let mut restored=CloudManager::new(root.clone()).unwrap();assert!(restored.snapshot().login_pending);Arc::get_mut(&mut restored.0).unwrap().token_transport=profile.clone();assert_eq!(restored.retry_login().unwrap().account.unwrap().subject,"verified-b");assert_eq!(profile.calls.load(Ordering::SeqCst),2);drop(restored);
        let restored=CloudManager::new(root.clone()).unwrap();assert!(!restored.snapshot().login_pending);assert_eq!(restored.snapshot().account.unwrap().subject,"verified-b");drop(restored);fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn cancelled_candidate_never_resurrects_after_restart(){
        let (root,manager,_)=fixture();assert!(manager.commit_login(&tokens(),0).is_err());manager.cancel_all_login().unwrap();assert!(!manager.snapshot().login_pending);drop(manager);let restored=CloudManager::new(root.clone()).unwrap();assert!(restored.snapshot().account.is_none());assert!(!restored.snapshot().login_pending);drop(restored);fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn unfinished_switch_keeps_old_account_and_logout_removes_both(){
        let(root,manager,_)=fixture();let mut old=manager.session_from_tokens(&tokens(),None).unwrap();old.subject="verified-a".into();old.email="fixture-a@example.invalid".into();manager.0.state.lock().unwrap().session=Some(old);
        assert!(manager.commit_login(&tokens(),0).is_err());assert_eq!(manager.snapshot().account.unwrap().subject,"verified-a");manager.logout().unwrap();drop(manager);let restored=CloudManager::new(root.clone()).unwrap();assert!(restored.snapshot().account.is_none());assert!(!restored.snapshot().login_pending);drop(restored);fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn same_credential_directory_has_one_device_session_owner(){
        let root=std::env::temp_dir().join(format!("serein-owner-test-{}",random(12).unwrap()));let first=CloudManager::with_device_sessions(root.clone()).unwrap();assert!(CloudManager::with_device_sessions(root.clone()).is_err());drop(first);let next=CloudManager::with_device_sessions(root.clone()).unwrap();drop(next);fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn active_owner_is_checked_before_loading_mutable_records(){
        let root=std::env::temp_dir().join(format!("serein-owner-order-{}",random(12).unwrap()));
        let first=CloudManager::with_device_sessions(root.clone()).unwrap();
        fs::write(root.join("bindings.json"),b"incomplete record owned by the first manager").unwrap();
        let error=CloudManager::with_device_sessions(root.clone()).err().unwrap();
        assert!(error.contains("另一个进程"));
        drop(first);fs::remove_dir_all(root).unwrap();
    }

}
