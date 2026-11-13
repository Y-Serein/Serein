use super::*;

fn task_route(path: &str, method: &str) -> bool {
    if !matches!(method, "GET" | "POST") || path.contains('#') { return false; }
    let route = path.split('?').next().unwrap_or("");
    let parts: Vec<_> = route.trim_start_matches('/').split('/').collect();
    if parts.iter().any(|p| p.is_empty() || !p.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')) { return false; }
    match parts.as_slice() {
        ["workspace"] | ["documents", "workspaces"] | ["notifications","summary"] => method == "GET",
        ["workflow"] => method == "GET",
        ["planning"] => matches!(method,"GET"|"POST"),
        ["planning","history",_,_] => method=="GET",
        ["planning","links",_,"refresh"] => method=="POST",
        ["workflow", "approve"|"cancel", _] => method == "POST",
        ["jobs", _, "deliverables"] => method == "GET",
        ["jobs", _, "terminal-ticket"] => method == "POST",
        ["tasks"] => method == "POST",
        ["workspaces"] => matches!(method,"GET"|"POST"),
        ["workspaces", _, "members"|"files"|"storage"|"member-candidates"] => method=="GET" || (method=="POST" && matches!(parts[2],"members"|"directory")),
        ["workspaces", _, "rename"|"archive"|"directory"|"file-action"] | ["workspaces", _, "members", "remove"] => method=="POST",
        ["tasks", _] => method == "GET",
        ["teams", _, "members"] | ["teams", _, "members", "remove"] => method == "POST",
        ["tasks", _, action] => method == "POST" && matches!(*action,"verify_history"|"publish"|"reopen"|"edit"|"accept"|"block"|"resume"|"submit"|"return"|"complete"|"cancel"|"comment"|"read"|"comment_edit"|"comment_withdraw"|"event_react"|"event_pin"),
        ["notifications", _, "read"] => method == "POST",
        _ => false,
    }
}
#[derive(Serialize, Debug)]
pub struct TaskFailure { pub status:u16,pub detail:String }
impl TaskFailure {fn local(detail:impl Into<String>)->Self{Self{status:0,detail:detail.into()}}}
fn task_file_route(path:&str,method:&str)->bool{
 if path.len()>5000 || path.contains('#') || !matches!(method,"GET"|"PUT"){return false}
 let route=path.split('?').next().unwrap_or("");
 let p:Vec<_>=route.trim_start_matches('/').split('/').collect();
 if p.iter().any(|s|s.is_empty()||!s.bytes().all(|c|c.is_ascii_alphanumeric()||c==b'_'||c==b'-')){return false}
 (matches!(p.as_slice(),["workspaces",_,"file"]|["tasks",_,"attachments",_]) || method=="GET" && matches!(p.as_slice(),["jobs",_,"delivery"]))
}
fn task_remaining(deadline:u64,limit:u64)->Result<Duration,String>{
 let now_ms=std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(|_|"本机时间无效")?.as_millis() as u64;
 let remaining=deadline.saturating_sub(now_ms);
 if remaining==0{return Err("请求等待已结束，未继续发送；已发出的操作请核对结果".into())}
 Ok(Duration::from_millis(remaining.min(limit)))
}
fn task_deadline(limit:u64)->u64{(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64).saturating_add(limit)}
impl CloudManager {
 pub fn task_transfer(&self,method:String,path:String,bytes:Vec<u8>,condition:String)->Result<Vec<u8>,TaskFailure>{
  let expected=self.session_context().map_err(TaskFailure::local)?;
  self.task_transfer_for(expected,method,path,bytes,condition)
 }
 pub fn task_transfer_for(&self,expected:SessionContext,method:String,path:String,bytes:Vec<u8>,condition:String)->Result<Vec<u8>,TaskFailure>{
  self.task_transfer_until(expected,method,path,bytes,condition,task_deadline(90000))
 }
 pub fn task_transfer_until(&self,expected:SessionContext,method:String,path:String,bytes:Vec<u8>,condition:String,deadline:u64)->Result<Vec<u8>,TaskFailure>{
  let transfer_limit=if method=="GET"{600000}else{90000};
  task_remaining(deadline,transfer_limit).map_err(TaskFailure::local)?;
  if !task_file_route(&path,&method)||bytes.len()as u64>MAX_FILE_BYTES{return Err(TaskFailure::local("文件路径无效或超过50 MB"))}
  let session=self.token_for(&expected).map_err(TaskFailure::local)?;self.require_session(&session).map_err(TaskFailure::local)?;
  let mut request=self.0.http.request(if method=="PUT"{Method::PUT}else{Method::GET},format!("{}/v1/serein{}",self.0.cloud_url,path)).bearer_auth(&session.access_token).timeout(task_remaining(deadline,transfer_limit).map_err(TaskFailure::local)?);
  if method=="PUT"{request=request.header("Content-Type","application/octet-stream");if condition=="*"{request=request.header("If-None-Match","*")}else if !condition.is_empty(){request=request.header("If-Match",condition.as_str())}request=request.body(bytes)}
  if method=="GET" && !condition.is_empty(){request=request.header("If-Match",condition.as_str())}
  let response=request.send().map_err(|_|TaskFailure::local("文件请求未确认，请保留原文件并核对后重试"))?;
  let status=response.status().as_u16();if status==401{self.observe_unauthorized(&session);}
  let mut data=Vec::new();
  let limit=if status>=400{64<<10}else if method=="GET"{MAX_FILE_BYTES}else{4<<20};
  response.take(limit+1).read_to_end(&mut data).map_err(|_|TaskFailure::local("文件响应中断，结果待确认"))?;
  self.require_session(&session).map_err(TaskFailure::local)?;
  if data.len()as u64>limit{return Err(TaskFailure::local("文件响应超过限制"))}
  if !(200..300).contains(&status){let v:Value=serde_json::from_slice(&data).unwrap_or(json!({}));return Err(TaskFailure{status,detail:v["detail"].as_str().or_else(||v["error"].as_str()).unwrap_or("文件操作未完成").into()})}
  task_remaining(deadline,transfer_limit).map_err(TaskFailure::local)?;
  Ok(data)
 }

    pub fn task_request(&self, method: String, path: String, body: Option<Value>, operation: String) -> Result<Value,String> {
        self.task_request_for(self.session_context()?,method,path,body,operation)
    }
    pub fn task_request_for(&self,expected:SessionContext,method:String,path:String,body:Option<Value>,operation:String)->Result<Value,String>{
        self.task_request_until(expected,method,path,body,operation,task_deadline(20000))
    }
    pub fn task_request_until(&self,expected:SessionContext,method:String,path:String,body:Option<Value>,operation:String,deadline:u64)->Result<Value,String>{
        task_remaining(deadline,18000)?;
        if path.len()>5000 || !task_route(&path,&method) { return Err("任务请求路径无效".into()); }
        if method=="POST" && (operation.len()<16 || operation.len()>100 || !operation.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'-'||b==b'_')) { return Err("任务请求需要有效的操作编号".into()); }
        let session=self.token_for(&expected)?;
        self.require_session(&session)?;
        let verb=Method::from_bytes(method.as_bytes()).map_err(|_|"任务请求方式无效")?;
        let mut request=self.0.http.request(verb,format!("{}/v1/serein{}",self.0.cloud_url,path))
            .bearer_auth(&session.access_token).timeout(task_remaining(deadline,18000)?);
        if method=="POST" {
            let payload=serde_json::to_vec(&body.unwrap_or(json!({}))).map_err(|_|"任务内容无效")?;
            let payload_limit=if path.split('?').next()==Some("/planning"){2<<20}else{64<<10};
            if payload.len()>payload_limit {return Err("任务内容过长，请缩短后重试".into());}
            request=request.header("Content-Type","application/json").header("Idempotency-Key",operation).body(payload);
        }
        let response=request.send().map_err(|_|"任务服务暂不可达，结果待确认；草稿已保留，可恢复原请求")?;
        let status=response.status().as_u16();if status==401{self.observe_unauthorized(&session);}
        let mut bytes=Vec::new();
        response.take((4<<20)+1).read_to_end(&mut bytes).map_err(|_|"任务响应中断，结果待确认；请恢复原请求")?;
        self.require_session(&session)?;
        if bytes.len()>4<<20{return Err("任务响应过大，请缩小查询范围".into());}
        task_remaining(deadline,18000)?;
        let data:Value=serde_json::from_slice(&bytes).map_err(|_|"任务响应无效，结果待确认；请恢复原请求")?;
        Ok(json!({"status":status,"data":data}))
    }
    pub fn task_document(&self, workspace_id: String, relative: String) -> Result<String,String> {
        self.task_document_for(self.session_context()?,workspace_id,relative)
    }
    pub fn task_document_for(&self,expected:SessionContext,workspace_id:String,relative:String)->Result<String,String>{
        sync::valid_path(&relative)?;
        let state=self.0.state.lock().unwrap();
        self.require_context(&expected)?;
        let session=state.session.as_ref().ok_or("请先登录当前工作区账号")?;
        let binding=state.bindings.iter().find(|b|b.id==workspace_id&&b.subject==session.subject).ok_or("此云工作区尚未关联本地文件夹，请在工作区管理中关联后打开")?;
        let path=sync::target(std::path::Path::new(&binding.root),&relative)?;
        let root=std::fs::canonicalize(&binding.root).map_err(|_|"本地工作区不可读取")?;
        let canonical=std::fs::canonicalize(&path).map_err(|_|"关联文档尚未同步到本地，请先同步工作区")?;
        if !canonical.starts_with(root)||!canonical.is_file(){return Err("关联文档不在当前本地工作区内".into());}
        Ok(path.to_string_lossy().into_owned())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn expired_task_budget_never_starts_a_network_operation(){
        assert!(task_remaining(1,18000).is_err());
        assert!(task_remaining(task_deadline(500),18000).unwrap()<=Duration::from_millis(500));
    }
    #[test]
    fn task_file_transport_only_accepts_file_routes(){
      for p in ["/workspaces/w/file?path=a.txt","/tasks/t/attachments/attachment-00000001"]{assert!(task_file_route(p,"GET"));assert!(task_file_route(p,"PUT"));assert!(!task_file_route(p,"DELETE"));}
      for p in ["https://other/file","//other/file","/workspaces/../file","/oauth/token","/tasks/t/attachments/a/extra"]{assert!(!task_file_route(p,"GET"));}
      assert!(task_route("/workspaces/w/storage","GET"));assert!(task_route("/workspaces/w/member-candidates","GET"));assert!(task_route("/workspaces/w/directory","POST"));
    }
    #[test]
    fn task_transport_only_accepts_task_routes() {
        assert!(task_route("/planning?workspace=x","GET"));assert!(task_route("/planning","POST"));assert!(task_route("/planning/history/spj_x/2","GET"));assert!(!task_route("/planning/history/spj_x/2","POST"));assert!(task_route("/planning/links/link_x/refresh","POST"));assert!(!task_route("/planning/links/link_x/refresh","GET"));
        for path in ["/workspace?team=abc&search=%E6%96%87%E6%A1%A3","/tasks/stk_a","/documents/workspaces"] {assert!(task_route(path,"GET"));}
        for path in ["//other/host","/tasks/../me","/oauth/token","https://other/workspace","/tasks/stk_a/erase"] {assert!(!task_route(path,"POST"));}
        assert!(task_route("/tasks/stk_a/read","POST"));assert!(!task_route("/tasks/stk_a/read","GET"));assert!(task_route("/tasks/stk_a/submit","POST"));assert!(!task_route("/tasks/stk_a/submit","GET"));
    }

    #[test]
    #[ignore = "requires explicitly started isolated Cloud/PG fixture"]
    fn task_native_transport_live_workflow() {
        let origin=std::env::var("SEREIN_TASKS_LIVE_ORIGIN").expect("isolated fixture origin required");
        assert_eq!(origin,"http://127.0.0.1:19584");
        let root=std::env::temp_dir().join(format!("serein-task-live-{}",random(12).unwrap()));
        std::fs::create_dir_all(&root).unwrap();
        let mut manager=CloudManager::new(root.clone()).unwrap();
        Arc::get_mut(&mut manager.0).unwrap().cloud_url=origin.clone();
        let login=|actor:&str|{
            let identity:Value=manager.0.http.get(format!("{origin}/__qa/token/{actor}")).send().unwrap().json().unwrap();
            let epoch=manager.0.session_epoch.fetch_add(1,Ordering::SeqCst)+1;
            manager.0.state.lock().unwrap().session=Some(Session{device:None,epoch,access_token:identity["token"].as_str().unwrap().into(),refresh_token:"unused-fixture-refresh".into(),refresh_pending:false,expires_at:now()+1800,subject:actor.into(),email:format!("{actor}@example.invalid")});
        };
        let call=|method:&str,path:String,body:Option<Value>|{
            let response=manager.task_request(method.into(),path,body,format!("native-live-{}",random(12).unwrap())).unwrap();
            assert_eq!(response["status"],200,"task service rejected native request");response["data"].clone()
        };
        login("sowner");
        let workspace=call("POST","/workspaces".into(),Some(json!({"name":"原生二进制验收"})));
        let team=workspace["workspace"]["id"].as_str().unwrap();
        for id in ["smember1","smember2"]{call("POST",format!("/workspaces/{team}/members"),Some(json!({"email":format!("{id}@example.invalid"),"permission":"write"})));}
        let result=call("POST","/tasks".into(),Some(json!({"workspace_id":team,"title":"原生传输闭环","assignee_id":"smember1","collaborators":["smember2"]})));
        let id=result["task_id"].as_str().unwrap();
        login("smember1");
        let attachment=format!("native-attachment-{}",random(12).unwrap());
        let path=format!("/tasks/{id}/attachments/{attachment}?name=delivery.txt");
        let bytes=b"Native binary attachment".to_vec();
        let receipt:Value=serde_json::from_slice(&manager.task_transfer("PUT".into(),path,bytes.clone(),String::new()).unwrap()).unwrap();
        assert_eq!(receipt["id"],attachment);
        let r=call("POST",format!("/tasks/{id}/comment"),Some(json!({"revision":1,"attachment_ids":[attachment]})));
        login("smember2");assert_eq!(manager.task_transfer("GET".into(),format!("/tasks/{id}/attachments/{attachment}"),vec![],String::new()).unwrap(),bytes);
        login("smember1");let r=call("POST",format!("/tasks/{id}/accept"),Some(json!({"revision":r["revision"]})));
        login("smember2");let r=call("POST",format!("/tasks/{id}/accept"),Some(json!({"revision":r["revision"]})));
        login("smember1");let r=call("POST",format!("/tasks/{id}/submit"),Some(json!({"revision":r["revision"],"body":"原生 Rust 请求已提交成果"})));
        login("sowner");call("POST",format!("/tasks/{id}/complete"),Some(json!({"revision":r["revision"]})));
        let detail=call("GET",format!("/tasks/{id}"),None);assert_eq!(detail["task"]["status"],"completed");
        manager.logout().unwrap();assert!(manager.task_request("GET".into(),"/workspace".into(),None,String::new()).is_err());
        drop(manager);std::fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn discussion_actions_and_file_management_keep_route_boundaries(){
        for action in ["comment_edit","comment_withdraw","event_react","event_pin"] {
            assert!(task_route(&format!("/tasks/stk_one/{action}"),"POST"));
            assert!(!task_route(&format!("/tasks/stk_one/{action}"),"GET"));
        }
        assert!(task_route("/workspaces/sws_one/file-action","POST"));
        assert!(!task_route("/workspaces/sws_one/file-action","GET"));
        assert!(!task_route("/workspaces/sws_one/file-action/extra","POST"));
        assert!(!task_route("/tasks/stk_one/comment_edit#escape","POST"));
    }
}
