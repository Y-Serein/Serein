use super::*;
use ring::{rand::SystemRandom, signature::{self, KeyPair}};

pub(super) const DEVICE_CLIENT: &str = "yserein-documents-desktop-v2";
pub(super) const DEVICE_REDIRECT: &str = "http://127.0.0.1:43824/device-callback";
const MODE: &str = "serein-dpop-v1";

// Never serialize this type into Snapshot, IPC results, Debug, or logs. The
// containing session is saved through the existing OS-protected credential store.
#[derive(Clone,Serialize,Deserialize)]
pub(super) struct DeviceSession {
    pub(super) key: String,
    pub session_id: String,
    pub(super) nonce: Option<String>,
}

pub(super) struct TokenReply { pub status:u16,pub nonce:Option<String>,pub body:Vec<u8> }
pub(super) trait TokenTransport: Send+Sync {
    fn exchange(&self,endpoint:&str,form:&[(&str,&str)],proof:&str)->Result<TokenReply,String>;
    fn revoke(&self, endpoint: &str, form: &[(&str, &str)], proof: &str) -> Result<TokenReply, String> {
        self.exchange(endpoint, form, proof)
    }
    fn profile(&self,_endpoint:&str,_token:&str)->Result<Value,String>{Err("账号资料暂不可达".into())}
}
pub(super) struct HttpTokenTransport(pub Client);
impl TokenTransport for HttpTokenTransport {
    fn profile(&self,endpoint:&str,token:&str)->Result<Value,String>{
        let reply=self.0.get(endpoint).bearer_auth(token).timeout(Duration::from_secs(10)).send().map_err(|_|"账号信息暂不可达，本地文件仍可编辑")?;
        json_response(reply,65536)
    }
    fn exchange(&self, endpoint: &str, form: &[(&str, &str)], proof: &str) -> Result<TokenReply, String> {
        self.post(endpoint, form, proof, Duration::from_secs(10))
    }

    fn revoke(&self, endpoint: &str, form: &[(&str, &str)], proof: &str) -> Result<TokenReply, String> {
        self.post(endpoint, form, proof, Duration::from_secs(4))
    }
}

impl HttpTokenTransport {
    fn post(&self, endpoint: &str, form: &[(&str, &str)], proof: &str, timeout: Duration) -> Result<TokenReply, String> {
        let response=self.0.post(endpoint).timeout(timeout).header("DPoP",proof).form(form).send()
            .map_err(|_|"暂时无法恢复登录连接，本地内容已保留".to_string())?;
        let status=response.status().as_u16();let nonce=response.headers().get("DPoP-Nonce").and_then(|v|v.to_str().ok()).filter(|v|v.len()<=1024).map(str::to_string);
        let mut body=Vec::new();response.take(65537).read_to_end(&mut body).map_err(|_|"登录响应中断，可稍后自动恢复".to_string())?;
        if body.len()>65536{return Err("登录响应超过限制，可稍后重试".into())}
        Ok(TokenReply{status,nonce,body})
    }
}
pub(super) struct DeviceFailure {pub terminal:bool,pub message:String}
impl DeviceFailure {fn retry(message:impl Into<String>)->Self{Self{terminal:false,message:message.into()}}}

fn keypair(encoded:&str)->Result<signature::EcdsaKeyPair,String>{
    let der=URL_SAFE_NO_PAD.decode(encoded).map_err(|_|"本机设备密钥格式无效")?;
    signature::EcdsaKeyPair::from_pkcs8(&signature::ECDSA_P256_SHA256_FIXED_SIGNING,&der,&SystemRandom::new()).map_err(|_|"无法读取本机设备密钥，请检查凭据存储".into())
}
pub(super) fn generate_key()->Result<String,String>{
    let key=signature::EcdsaKeyPair::generate_pkcs8(&signature::ECDSA_P256_SHA256_FIXED_SIGNING,&SystemRandom::new()).map_err(|_|"无法生成本机设备密钥")?;
    Ok(URL_SAFE_NO_PAD.encode(key.as_ref()))
}
fn jwk(encoded:&str)->Result<Value,String>{let key=keypair(encoded)?;let public=key.public_key().as_ref();Ok(json!({"kty":"EC","crv":"P-256","x":URL_SAFE_NO_PAD.encode(&public[1..33]),"y":URL_SAFE_NO_PAD.encode(&public[33..65])}))}
fn thumbprint(encoded:&str)->Result<String,String>{
    let public=jwk(encoded)?;
    let canonical=format!("{{\"crv\":\"P-256\",\"kty\":\"EC\",\"x\":\"{}\",\"y\":\"{}\"}}",public["x"].as_str().unwrap(),public["y"].as_str().unwrap());
    Ok(URL_SAFE_NO_PAD.encode(Sha256::digest(canonical.as_bytes())))
}
fn proof(encoded:&str,endpoint:&str,nonce:Option<&str>)->Result<String,String>{
    let key=keypair(encoded)?;
    let header=URL_SAFE_NO_PAD.encode(serde_json::to_vec(&json!({"typ":"dpop+jwt","alg":"ES256","jwk":jwk(encoded)?})).map_err(|_|"设备证明编码失败")?);
    let mut claims=json!({"jti":random(24)?,"htm":"POST","htu":endpoint,"iat":now()});if let Some(nonce)=nonce{claims["nonce"]=json!(nonce)}
    let body=URL_SAFE_NO_PAD.encode(serde_json::to_vec(&claims).map_err(|_|"设备证明编码失败")?);
    let input=format!("{header}.{body}");let signature=key.sign(&SystemRandom::new(),input.as_bytes()).map_err(|_|"设备证明签署失败")?;
    Ok(format!("{input}.{}",URL_SAFE_NO_PAD.encode(signature.as_ref())))
}

impl CloudManager {
    pub(super) fn oauth_client(&self)->&'static str{if self.0.device_sessions{DEVICE_CLIENT}else{CLIENT_ID}}
    pub(super) fn oauth_redirect(&self)->&'static str{if self.0.device_sessions{DEVICE_REDIRECT}else{REDIRECT_URI}}
    pub(super) fn authorization_key(&self)->Result<String,String>{
        if !self.0.device_sessions{return Ok(String::new())}
        let _commit=self.commit_guard()?;
        let key=self.device_key(true)?;thumbprint(&key)
    }
    fn device_key(&self,create:bool)->Result<String,String>{
        let path=self.0.root.join("device-key.dat");
        if let Some(bytes)=credentials::load(&path)?{let key=String::from_utf8(bytes).map_err(|_|"本机设备密钥无效")?;keypair(&key)?;return Ok(key)}
        if !create{return Err("本机设备密钥缺失，请重新授权此设备".into())}
        let key=generate_key()?;credentials::save(&path,key.as_bytes())?;Ok(key)
    }
    pub(super) fn device_from_response(&self,data:&Value,previous_session:Option<&Session>)->Result<Option<DeviceSession>,String>{
        let previous=previous_session.and_then(|s|s.device.as_ref());
        if data["session_mode"].is_null() && previous.is_none(){
            if previous_session.is_none()&&self.0.device_sessions{return Err("服务端未确认设备绑定，登录结果已拒绝".into())}
            return Ok(None)
        }
        if data["session_mode"]!=MODE||data["token_type"]!="Bearer"||data["scope"]!="openid profile offline_access"{return Err("登录会话模式校验失败".into())}
        let id=data["session_id"].as_str().filter(|s|s.starts_with("sds_")&&s.len()<=128).ok_or("登录会话标识无效")?;
        if let Some(previous)=previous{if previous.session_id!=id{return Err("登录响应不属于本次设备会话".into())}return Ok(Some(previous.clone()))}
        if !self.0.device_sessions{return Err("此客户端尚未选择设备会话".into())}
        Ok(Some(DeviceSession{key:self.device_key(false)?,session_id:id.into(),nonce:None}))
    }
    pub(super) fn device_exchange(&self,key:&str,mut nonce:Option<String>,form:&[(&str,&str)])->Result<(Value,Option<String>),DeviceFailure>{
        let endpoint=format!("{}/oauth/token",self.0.cloud_url);
        // At most one nonce challenge; a transport failure does not consume the
        // stable refresh credential. Later callers share the retry cooldown.
        for attempt in 0..2 {
            let signed=proof(key,&endpoint,nonce.as_deref()).map_err(DeviceFailure::retry)?;
            let reply=self.0.token_transport.exchange(&endpoint,form,&signed).map_err(DeviceFailure::retry)?;
            let data:Value=serde_json::from_slice(&reply.body).map_err(|_|DeviceFailure::retry("登录响应不完整，可稍后恢复"))?;
            if (200..300).contains(&reply.status){return Ok((data,reply.nonce.or(nonce)))}
            if attempt==0&&data["error"]=="use_dpop_nonce"&&reply.nonce.is_some(){nonce=reply.nonce;continue}
            return Err(DeviceFailure{terminal:data["error"]=="invalid_grant",message:if data["error"]=="invalid_grant"{"此设备会话已到期或撤销，请重新登录".into()}else if reply.status==429{"登录恢复请求较多，可稍后重试".into()}else{"登录服务暂不可用，可稍后自动恢复".into()}})
        }
        Err(DeviceFailure::retry("设备安全证明未完成，可稍后重试"))
    }
    pub(super) fn revoke_device_session(&self, session: &Session) -> LogoutRevocation {
        let Some(device) = session.device.as_ref() else {
            return LogoutRevocation::Unavailable;
        };
        let endpoint = format!("{}/oauth/revoke", self.0.cloud_url);
        let form = [("client_id", DEVICE_CLIENT), ("token", session.refresh_token.as_str())];
        let mut nonce = device.nonce.clone();
        for attempt in 0..2 {
            let Ok(signed) = proof(&device.key, &endpoint, nonce.as_deref()) else {
                return LogoutRevocation::Unconfirmed;
            };
            let Ok(reply) = self.0.token_transport.revoke(&endpoint, &form, &signed) else {
                return LogoutRevocation::Unconfirmed;
            };
            if reply.status == 200 && reply.body.is_empty() {
                return LogoutRevocation::Processed;
            }
            if attempt == 0 && reply.status == 400 && reply.nonce.is_some()
                && serde_json::from_slice::<Value>(&reply.body)
                    .is_ok_and(|data| data["error"] == "use_dpop_nonce")
            {
                nonce = reply.nonce;
                continue;
            }
            return LogoutRevocation::Unconfirmed;
        }
        LogoutRevocation::Unconfirmed
    }

    pub(super) fn exchange_device_code(&self,form:&[(&str,&str)])->Result<Value,String>{
        let key=self.device_key(false)?;
        self.device_exchange(&key,None,form).map(|v|v.0).map_err(|e|e.message)
    }
    pub(super) fn refresh_device(&self,previous:&Session)->Result<Session,String>{
        let device=previous.device.as_ref().ok_or("设备会话缺少密钥")?;
        match self.device_exchange(&device.key,device.nonce.clone(),&[("grant_type","refresh_token"),("client_id",DEVICE_CLIENT),("refresh_token",&previous.refresh_token)]) {
            Ok((data,nonce))=>{
                let mut next=self.session_from_tokens(&data,Some(previous))?;
                if next.refresh_token!=previous.refresh_token{return Err("设备刷新响应改变了长期凭据，原凭据已保留".into())}
                next.device.as_mut().ok_or("设备会话模式缺失")?.nonce=nonce;
                let _commit=self.commit_guard()?;let mut state=self.0.state.lock().unwrap();self.require_session(previous)?;
                state.storage_error=self.save_auth(Some(&next),state.login_candidate.as_ref().filter(|_|state.login_candidate_saved)).err();
                state.session=Some(next.clone());state.reauthentication=false;state.error=None;self.0.revision.fetch_add(1,Ordering::SeqCst);Ok(next)
            }
            Err(error)=>{let mut state=self.0.state.lock().unwrap();self.require_session(previous)?;state.reauthentication=error.terminal;state.error=Some(error.message.clone());Err(error.message)}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;

    struct Transport { calls:AtomicUsize, lose_first:bool, challenge:bool, proofs:Mutex<Vec<String>> }
    impl TokenTransport for Transport {
        fn revoke(&self, endpoint: &str, form: &[(&str, &str)], signed: &str) -> Result<TokenReply, String> {
            assert!(endpoint.ends_with("/oauth/revoke"));
            assert_eq!(form, &[("client_id", DEVICE_CLIENT), ("token", "yrt_fixture-stable")]);
            self.proofs.lock().unwrap().push(signed.into());
            let count = self.calls.fetch_add(1, Ordering::SeqCst);
            if self.lose_first && count == 0 {
                return Err("fixture lost response".into());
            }
            if self.challenge && count == 0 {
                return Ok(TokenReply {
                    status: 400, nonce: Some("fixture-nonce".into()),
                    body: br#"{"error":"use_dpop_nonce"}"#.to_vec(),
                });
            }
            Ok(TokenReply { status: 200, nonce: None, body: Vec::new() })
        }

        fn exchange(&self,_:&str,_:&[(&str,&str)],signed:&str)->Result<TokenReply,String>{
            self.proofs.lock().unwrap().push(signed.into());
            let count=self.calls.fetch_add(1,Ordering::SeqCst);
            if self.lose_first&&count==0{return Err("fixture lost response".into())}
            if self.challenge&&count==0{return Ok(TokenReply{status:400,nonce:Some("fixture-nonce".into()),body:br#"{"error":"use_dpop_nonce"}"#.to_vec()})}
            Ok(TokenReply{status:200,nonce:None,body:serde_json::to_vec(&json!({"access_token":"fixture-new-access","refresh_token":"yrt_fixture-stable","expires_in":900,"token_type":"Bearer","scope":"openid profile offline_access","session_id":"sds_fixture","session_mode":MODE})).unwrap()})
        }
    }
    struct Fixture {root:PathBuf,manager:CloudManager,transport:Arc<Transport>}
    impl Fixture {
        fn new(lose_first:bool,challenge:bool)->Self {
            let root=std::env::temp_dir().join(format!("serein-device-test-{}",random(12).unwrap()));
            let mut manager=CloudManager::new(root.clone()).unwrap();
            let transport=Arc::new(Transport{calls:AtomicUsize::new(0),lose_first,challenge,proofs:Mutex::new(Vec::new())});
            Arc::get_mut(&mut manager.0).unwrap().token_transport=transport.clone();
            manager.0.state.lock().unwrap().session=Some(Session{epoch:0,device:Some(DeviceSession{key:generate_key().unwrap(),session_id:"sds_fixture".into(),nonce:None}),access_token:"fixture-expired".into(),refresh_token:"yrt_fixture-stable".into(),refresh_pending:false,expires_at:0,subject:"fixture-account".into(),email:"fixture@example.invalid".into()});
            let session=manager.0.state.lock().unwrap().session.clone().unwrap();
            manager.save_auth(Some(&session),None).unwrap();
            Self{root,manager,transport}
        }
    }
    impl Drop for Fixture {fn drop(&mut self){self.manager.0.credential_owner.lock().unwrap().take();fs::remove_dir_all(&self.root).unwrap();}}

    #[test]
    fn logout_revokes_the_original_device_and_handles_a_nonce_challenge() {
        let f = Fixture::new(false, true);
        let context = f.manager.session_context().unwrap();
        let result = f.manager.logout_for(&context).unwrap();
        assert!(result.account.is_none());
        assert_eq!(result.logout_revocation, Some(LogoutRevocation::Processed));
        assert!(!f.root.join("session.dat").exists());
        assert!(f.manager.logout_for(&context).is_err());
        assert_eq!(f.transport.calls.load(Ordering::SeqCst), 2);
        let proofs = f.transport.proofs.lock().unwrap();
        assert_ne!(proofs[0], proofs[1]);
        let decoded = URL_SAFE_NO_PAD.decode(proofs[1].split('.').nth(1).unwrap()).unwrap();
        let claims: Value = serde_json::from_slice(&decoded).unwrap();
        assert_eq!(claims["nonce"], "fixture-nonce");
        assert_eq!(claims["htu"], "https://cloud.yserein.com/oauth/revoke");
    }

    #[test]
    fn logout_stays_local_after_a_lost_cloud_response() {
        let f = Fixture::new(true, false);
        let result = f.manager.logout_for(&f.manager.session_context().unwrap()).unwrap();
        assert!(result.account.is_none());
        assert_eq!(result.logout_revocation, Some(LogoutRevocation::Unconfirmed));
        assert_eq!(f.transport.calls.load(Ordering::SeqCst), 1);
        let reopened = CloudManager::new(f.root.clone()).unwrap();
        assert!(reopened.snapshot().account.is_none());
    }

    #[test]
    fn logout_reports_a_local_storage_error_before_sending_revocation() {
        let f = Fixture::new(false, false);
        let path = f.root.join("session.dat");
        fs::remove_file(&path).unwrap();
        fs::create_dir(&path).unwrap();
        assert!(f.manager.logout_for(&f.manager.session_context().unwrap()).is_err());
        assert!(f.manager.snapshot().account.is_some());
        assert_eq!(f.transport.calls.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn lost_refresh_response_is_recoverable_without_consuming_credentials(){
        let f=Fixture::new(true,false);
        assert!(f.manager.token().is_err());assert!(!f.manager.snapshot().reauthentication_required);
        assert!(!f.manager.0.state.lock().unwrap().session.as_ref().unwrap().refresh_pending);
        f.manager.retry_session().unwrap();
        assert_eq!(f.manager.token().unwrap().access_token,"fixture-new-access");
        assert_eq!(f.transport.calls.load(Ordering::SeqCst),2);
        let proofs=f.transport.proofs.lock().unwrap();assert_ne!(proofs[0],proofs[1]);
    }
    #[test]
    fn restart_after_lost_response_keeps_the_same_device_key_and_refresh_credential(){
        let mut f=Fixture::new(true,false);assert!(f.manager.token().is_err());
        f.manager=CloudManager::new(f.root.join("retired")).unwrap();
        let mut restored=CloudManager::new(f.root.clone()).unwrap();
        Arc::get_mut(&mut restored.0).unwrap().token_transport=f.transport.clone();
        let session=restored.token().unwrap();assert_eq!(session.refresh_token,"yrt_fixture-stable");assert_eq!(session.device.unwrap().session_id,"sds_fixture");
        assert!(!restored.snapshot().reauthentication_required);
    }
    #[test]
    fn nonce_challenge_uses_a_new_proof_and_is_bounded(){
        let f=Fixture::new(false,true);f.manager.token().unwrap();
        assert_eq!(f.transport.calls.load(Ordering::SeqCst),2);
        let proofs=f.transport.proofs.lock().unwrap();let decoded=URL_SAFE_NO_PAD.decode(proofs[1].split('.').nth(1).unwrap()).unwrap();let claims:Value=serde_json::from_slice(&decoded).unwrap();assert_eq!(claims["nonce"],"fixture-nonce");assert_ne!(proofs[0],proofs[1]);
    }
    #[test]
    fn failed_access_token_save_preserves_memory_and_durable_refresh_credentials(){
        let mut f=Fixture::new(false,false);let original=fs::read(f.root.join("session.dat")).unwrap();
        // A directory at the final path deterministically fails atomic replacement.
        fs::remove_file(f.root.join("session.dat")).unwrap();fs::create_dir(f.root.join("session.dat")).unwrap();
        let result=f.manager.token().unwrap();assert_eq!(result.access_token,"fixture-new-access");assert!(!f.manager.snapshot().reauthentication_required);assert!(f.manager.0.state.lock().unwrap().storage_error.is_some());
        fs::remove_dir(f.root.join("session.dat")).unwrap();credentials::write_private(&f.root.join("session.dat"),&original).unwrap();
        // The previous durable record contains the same stable credential/key,
        // so losing the cached access token is recoverable on restart.
        f.manager=CloudManager::new(f.root.join("retired")).unwrap();
        let mut reopened=CloudManager::new(f.root.clone()).unwrap();Arc::get_mut(&mut reopened.0).unwrap().token_transport=f.transport.clone();assert_eq!(reopened.token().unwrap().access_token,"fixture-new-access");
    }
    #[test]
    fn simultaneous_consumers_share_a_single_refresh(){
        let f=Fixture::new(false,false);let start=Arc::new(std::sync::Barrier::new(9));
        let threads=(0..8).map(|_|{let manager=f.manager.clone();let start=start.clone();std::thread::spawn(move||{start.wait();manager.token().is_ok()})}).collect::<Vec<_>>();start.wait();for thread in threads{assert!(thread.join().unwrap())}assert_eq!(f.transport.calls.load(Ordering::SeqCst),1);
    }
    #[test]
    fn fixed_length_es256_signature_verifies_with_the_emitted_public_key(){
        let key=generate_key().unwrap();let encoded=proof(&key,"https://fixture.invalid/oauth/token",None).unwrap();let parts:Vec<_>=encoded.split('.').collect();let signature=URL_SAFE_NO_PAD.decode(parts[2]).unwrap();assert_eq!(signature.len(),64);
        let pair=keypair(&key).unwrap();signature::UnparsedPublicKey::new(&signature::ECDSA_P256_SHA256_FIXED,pair.public_key().as_ref()).verify(format!("{}.{}",parts[0],parts[1]).as_bytes(),&signature).unwrap();assert_eq!(thumbprint(&key).unwrap().len(),43);
    }
    #[test]
    #[ignore = "requires explicitly started disposable Go device fixture"]
    fn native_device_protocol_recovers_lost_refresh_and_restart(){
        let origin=std::env::var("SEREIN_DEVICE_NATIVE_ORIGIN").expect("explicit fixture origin");
        assert_eq!(origin,"http://100.64.0.5:19611");
        let root=std::env::temp_dir().join(format!("serein-native-device-{}",random(12).unwrap()));
        let mut manager=CloudManager::with_device_sessions(root.clone()).unwrap();
        Arc::get_mut(&mut manager.0).unwrap().cloud_url=origin.clone();
        manager.authorization_key().unwrap();
        let tokens=manager.exchange(&[("grant_type","authorization_code"),("client_id",DEVICE_CLIENT),("redirect_uri",DEVICE_REDIRECT),("code_verifier",&"v".repeat(64)),("code","yac_fixture")]).unwrap();
        manager.commit_login(&tokens,0).unwrap();
        assert_eq!(manager.snapshot().account.unwrap().subject,"u_fixture");
        let stable=manager.0.state.lock().unwrap().session.as_ref().unwrap().refresh_token.clone();
        manager.0.state.lock().unwrap().session.as_mut().unwrap().expires_at=0;
        assert!(manager.token().is_err());
        assert!(!manager.snapshot().reauthentication_required);
        manager.0.refresh.clear_completed();
        assert_eq!(manager.token().unwrap().refresh_token,stable);
        drop(manager);
        let mut restored=CloudManager::with_device_sessions(root.clone()).unwrap();
        Arc::get_mut(&mut restored.0).unwrap().cloud_url=origin.clone();
        restored.0.state.lock().unwrap().session.as_mut().unwrap().expires_at=0;
        assert_eq!(restored.token().unwrap().refresh_token,stable);
        restored.0.state.lock().unwrap().session.as_mut().unwrap().expires_at=0;
        restored.0.refresh.clear_completed();restored.token().unwrap();
        assert!(restored.0.http.get(format!("{origin}/fixture/done")).send().unwrap().status().is_success());
        restored.logout().unwrap();drop(restored);fs::remove_dir_all(root).unwrap();
    }

}
