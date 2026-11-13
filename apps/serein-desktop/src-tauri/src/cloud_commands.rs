use crate::cloud::{CloudManager, Snapshot, SessionContext};
use serde_json::Value;
use std::sync::Mutex;
use tauri::{AppHandle, Manager};

#[derive(Default)]
pub struct CloudRuntime(Mutex<Option<CloudManager>>);
fn manager(app: &AppHandle) -> Result<CloudManager, String> {
    let state = app.state::<CloudRuntime>();
    let mut state = state.0.lock().unwrap();
    if let Some(manager) = state.as_ref() {
        return Ok(manager.clone());
    }
    let root = app
        .path()
        .app_data_dir()
        .map_err(|_| "无法读取本机设置目录")?
        .join("cloud-documents");
    let manager = CloudManager::with_device_sessions(root)?;
    *state = Some(manager.clone());
    Ok(manager)
}
async fn run<T: Send + 'static>(
    app: AppHandle,
    action: impl FnOnce(CloudManager) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || action(manager(&app)?))
        .await
        .map_err(|_| "云操作未完成，请重试".to_string())?
}
#[tauri::command]
pub async fn cloud_snapshot(app: AppHandle) -> Result<Snapshot, String> {
    run(app, |m| Ok(m.snapshot())).await
}
#[tauri::command]
pub async fn cloud_challenge(app: AppHandle) -> Result<Value, String> {
    run(app, |m| m.challenge()).await
}
#[tauri::command]
pub async fn cloud_send_code(
    app: AppHandle,
    email: String,
    points: Vec<(u32, u32)>,
    generation: u64,
) -> Result<Value, String> {
    run(app, move |m| m.send_code(email, points, generation)).await
}
#[tauri::command]
pub async fn cloud_verify_code(app: AppHandle, code: String) -> Result<Snapshot, String> {
    run(app, move |m| m.verify_code(code)).await
}
#[tauri::command]
pub async fn cloud_cancel_login(app: AppHandle, all: bool) -> Result<(), String> {
    run(app, move |m| if all { m.cancel_all_login() } else { m.cancel_login() }).await
}
#[tauri::command]
pub async fn cloud_retry_login(app: AppHandle) -> Result<Snapshot, String> {
    run(app, |m| m.retry_login()).await
}
#[tauri::command]
pub async fn cloud_retry_session(app: AppHandle, expected: SessionContext) -> Result<Snapshot, String> {
    run(app, move |m| m.retry_session_for(&expected)).await
}
#[tauri::command]
pub async fn cloud_logout(app: AppHandle, expected: SessionContext) -> Result<Snapshot, String> {
    run(app, move |m| m.logout_for(&expected)).await
}
#[tauri::command]
pub async fn cloud_workspaces(app: AppHandle, expected: SessionContext) -> Result<Value, String> {
    run(app, move |m| m.workspaces_for(&expected)).await
}
#[tauri::command]
pub async fn cloud_workspace_action(
    app: AppHandle,
    expected: SessionContext,
    action: String,
    id: String,
    value: String,
    permission: String,
) -> Result<Value, String> {
    run(app, move |m| {
        m.workspace_action_for(&expected, action, id, value, permission)
    })
    .await
}
#[tauri::command]
pub async fn cloud_bind(
    app: AppHandle,
    expected: SessionContext,
    id: String,
    name: String,
    root: String,
) -> Result<Snapshot, String> {
    run(app, move |m| {
        m.require_context(&expected)?;
        m.add_workspace(root.clone(), name.clone(), false, true)?;
        m.bind_for(expected.clone(), id, name, root)?;
        m.register_binding_for(&expected)?;
        Ok(m.snapshot())
    })
    .await
}
#[tauri::command]
pub async fn cloud_binding_action(
    app: AppHandle,
    expected: SessionContext,
    id: String,
    action: String,
) -> Result<Snapshot, String> {
    run(app, move |m| m.binding_action_for(&expected, id, action)).await
}
#[tauri::command]
pub async fn cloud_sync(app: AppHandle, expected: SessionContext, id: Option<String>) -> Result<Snapshot, String> {
    run(app, move |m| m.sync_for(&expected, id.as_deref())).await
}
#[tauri::command]
pub async fn cloud_resolve(
    app: AppHandle,
    expected: SessionContext,
    id: String,
    path: String,
    choice: String,
) -> Result<Snapshot, String> {
    run(app, move |m| m.resolve_for(expected, id, path, choice)).await
}

#[tauri::command]
pub async fn cloud_browser_login(app: AppHandle) -> Result<u64, String> {
    run(app, |m| {
        let (url, generation) = m.browser_login_start()?;
        if let Err(error) = crate::commands::open_external_target(url) {
            m.cancel_all_login()?;
            return Err(error);
        }
        Ok(generation)
    })
    .await
}

pub fn restore_background(app: AppHandle) {
    tauri::async_runtime::spawn_blocking(move || {
        // A new installation does not instantiate the network runtime. Saved
        // accounts resume in a worker; failure never blocks the editor startup.
        if let Ok(root) = app.path().app_data_dir() {
            if root.join("cloud-documents/session.dat").is_file() {
                let _ = manager(&app);
            }
        }
    });
}

#[tauri::command]
pub async fn workspace_online(app: AppHandle, online: bool) -> Result<Snapshot, String> {
    run(app, move |m| m.set_online(online)).await
}
#[tauri::command]
pub async fn workspace_add(
    app: AppHandle,
    root: String,
    name: String,
    create: bool,
    sync_enabled: bool,
) -> Result<Snapshot, String> {
    run(app, move |m| {
        m.add_workspace(root, name, create, sync_enabled)
    })
    .await
}
#[tauri::command]
pub async fn workspace_setting(
    app: AppHandle,
    id: String,
    action: String,
) -> Result<Snapshot, String> {
    run(app, move |m| m.workspace_setting(id, action)).await
}
#[tauri::command]
pub async fn workspace_connect(
    app: AppHandle,
    expected: SessionContext,
    id: String,
    remote_id: Option<String>,
) -> Result<Snapshot, String> {
    run(app, move |m| m.connect_workspace_for(expected, id, remote_id)).await
}

#[tauri::command]
pub async fn cloud_task_request(app:AppHandle,expected:SessionContext,method:String,path:String,body:Option<Value>,operation:String,deadline:u64)->Result<Value,String>{
    run(app,move|m|m.task_request_until(expected,method,path,body,operation,deadline)).await
}
#[tauri::command]
pub async fn cloud_task_document(app:AppHandle,expected:SessionContext,workspace_id:String,relative:String)->Result<String,String>{
    run(app,move|m|m.task_document_for(expected,workspace_id,relative)).await
}

// Binary IPC avoids expanding file bytes into JSON number arrays or base64.
#[tauri::command]
pub async fn cloud_task_transfer(app:AppHandle,request:tauri::ipc::Request<'_>)->Result<tauri::ipc::Response,crate::cloud::TaskFailure>{
 let header=|key|request.headers().get(key).and_then(|v|v.to_str().ok()).unwrap_or("").to_string();
 use base64::Engine;
 let encoded=header("x-serein-session");
 let expected:SessionContext=base64::engine::general_purpose::STANDARD.decode(encoded).ok().and_then(|bytes|serde_json::from_slice(&bytes).ok()).ok_or_else(||crate::cloud::TaskFailure{status:0,detail:"账号上下文已过期，请重新发起操作".into()})?;
 let deadline=header("x-serein-deadline").parse::<u64>().map_err(|_|crate::cloud::TaskFailure{status:0,detail:"请求期限缺失，请重新发起操作".into()})?;
 let method=header("x-serein-method");let path=header("x-serein-path");let condition=header("x-serein-condition");
 let bytes=match request.body(){tauri::ipc::InvokeBody::Raw(data)=>data.clone(),_=>return Err(crate::cloud::TaskFailure{status:0,detail:"文件数据无效".into()})};
 let manager=manager(&app).map_err(|detail|crate::cloud::TaskFailure{status:0,detail})?;
 let result=tauri::async_runtime::spawn_blocking(move||manager.task_transfer_until(expected,method,path,bytes,condition,deadline)).await.map_err(|_|crate::cloud::TaskFailure{status:0,detail:"文件操作未完成".into()})??;
 Ok(tauri::ipc::Response::new(result))
}
#[tauri::command]
pub async fn cloud_save_download(request:tauri::ipc::Request<'_>)->Result<(),String>{
 use base64::Engine;
 let encoded=request.headers().get("x-serein-destination").and_then(|v|v.to_str().ok()).ok_or("请选择保存位置")?;
 let path=String::from_utf8(base64::engine::general_purpose::STANDARD.decode(encoded).map_err(|_|"保存位置无效")?).map_err(|_|"保存位置无效")?;
 let path=std::path::PathBuf::from(path);if !path.is_absolute(){return Err("请选择完整保存位置".into())}
 let bytes=match request.body(){tauri::ipc::InvokeBody::Raw(data)=>data.clone(),_=>return Err("文件数据无效".into())};
 if bytes.len()>50_000_000{return Err("文件超过50 MB".into())}
 tauri::async_runtime::spawn_blocking(move||crate::safe_fs::atomic_write(&path,&bytes)).await.map_err(|_|"文件未保存，请保留原文件重试".to_string())?
}
