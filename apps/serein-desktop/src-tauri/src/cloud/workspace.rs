use super::*;
use std::path::Path;

#[derive(Clone, Serialize, Deserialize)]
pub struct LocalWorkspace {
    pub id: String,
    pub name: String,
    pub root: String,
    pub sync_enabled: bool,
    pub remote_id: Option<String>,
    pub subject: Option<String>,
    pub error: Option<String>,
    // Persist before creating a remote folder. An interrupted POST is never
    // automatically repeated; a later attempt first looks up its actual result.
    #[serde(default)]
    pub creation_pending: bool,
}

#[derive(Clone, Default, Serialize, Deserialize)]
pub(super) struct Catalog {
    #[serde(default)]
    pub online: bool,
    #[serde(default)]
    pub items: Vec<LocalWorkspace>,
}

pub(super) fn load(root: &Path, bindings: &[Binding]) -> Result<Catalog, String> {
    let path = root.join("workspaces.json");
    let mut catalog: Catalog = if path.exists() {
        let bytes = fs::read(&path).map_err(|_| "无法读取工作区列表，原文件已保留")?;
        if bytes.len() > 16 << 20 {
            return Err("工作区列表过大，原文件已保留".into());
        }
        serde_json::from_slice(&bytes).map_err(|_| "工作区列表损坏，原文件已保留")?
    } else {
        Catalog::default()
    };
    for b in bindings {
        if !catalog.items.iter().any(|w| w.root == b.root) {
            catalog.items.push(LocalWorkspace {
                id: random(16)?,
                name: b.name.clone(),
                root: b.root.clone(),
                sync_enabled: !b.paused,
                remote_id: Some(b.id.clone()),
                subject: Some(b.subject.clone()),
                error: None,
                creation_pending: false,
            });
        }
    }
    Ok(catalog)
}

impl CloudManager {
    pub(super) fn save_catalog(&self, state: &State) -> Result<(), String> {
        credentials::write_private(
            &self.0.root.join("workspaces.json"),
            &serde_json::to_vec(&state.catalog).map_err(|_| "无法保存工作区设置")?,
        )
    }

    pub(crate) fn register_binding_for(&self,expected:&SessionContext) -> Result<(), String> {
        let _commit=self.commit_guard()?;
        self.require_context(expected)?;
        let mut state = self.0.state.lock().unwrap();
        let bindings = state.bindings.clone();
        for b in bindings {
            if let Some(w) = state.catalog.items.iter_mut().find(|w| w.root == b.root) {
                w.remote_id = Some(b.id);
                w.subject = Some(b.subject);
                w.sync_enabled = !b.paused;
                w.error = None;
                w.creation_pending = false;
            } else {
                state.catalog.items.push(LocalWorkspace {
                    id: random(16)?,
                    name: b.name,
                    root: b.root,
                    sync_enabled: !b.paused,
                    remote_id: Some(b.id),
                    subject: Some(b.subject),
                    error: None,
                    creation_pending: false,
                });
            }
        }
        self.save_catalog(&state)
    }

    pub fn set_online(&self, online: bool) -> Result<Snapshot, String> {
        let _commit = self.commit_guard()?;
        let mut state = self.0.state.lock().unwrap();
        let previous = state.catalog.clone();
        state.catalog.online = online;
        if let Err(e) = self.save_catalog(&state) {
            state.catalog = previous;
            return Err(e);
        }
        // Invalidate a batch already reading files, including an off/on race.
        for b in &mut state.bindings {
            b.association = random(16)?;
        }
        drop(state);
        Ok(self.snapshot())
    }

    pub fn add_workspace(
        &self,
        root: String,
        name: String,
        create: bool,
        sync_enabled: bool,
    ) -> Result<Snapshot, String> {
        let name = name.trim().to_string();
        let path = if create {
            sync::valid_path(&name)?;
            if name.contains('/') {
                return Err("工作区名称不能包含路径分隔符".into());
            }
            let parent = fs::canonicalize(&root).map_err(|_| "请选择可访问的上级文件夹")?;
            let path = parent.join(&name);
            fs::create_dir(&path)
                .map_err(|e| format!("无法新建文件夹：{e}。可选择打开已有文件夹"))?;
            path
        } else {
            fs::canonicalize(&root).map_err(|_| "本地文件夹暂不可访问，请检查位置后重试")?
        };
        if !path.is_dir() {
            return Err("请选择本地文件夹".into());
        }
        let path = path.to_string_lossy().to_string();
        let mut state = self.0.state.lock().unwrap();
        if state.catalog.items.iter().any(|w| w.root == path) {
            drop(state);
            return Ok(self.snapshot());
        }
        let name = if name.is_empty() {
            Path::new(&path)
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .to_string()
        } else {
            name
        };
        let previous = state.catalog.clone();
        state.catalog.items.push(LocalWorkspace {
            id: random(16)?,
            name,
            root: path,
            sync_enabled,
            remote_id: None,
            subject: None,
            error: None,
            creation_pending: false,
        });
        if let Err(e) = self.save_catalog(&state) {
            state.catalog = previous;
            return Err(e);
        }
        drop(state);
        Ok(self.snapshot())
    }

    pub fn workspace_setting(&self, id: String, action: String) -> Result<Snapshot, String> {
        let _commit = self.commit_guard()?;
        let mut state = self.0.state.lock().unwrap();
        let previous = state.catalog.clone();
        let w = state
            .catalog
            .items
            .iter_mut()
            .find(|w| w.id == id)
            .ok_or("工作区不在列表中")?;
        match action.as_str() {
            "local" => w.sync_enabled = false,
            "sync" => {
                w.sync_enabled = true;
                w.error = None;
            }
            "remove" => (),
            _ => return Err("工作区操作无效".into()),
        }
        let root = w.root.clone();
        if action == "remove" {
            state.catalog.items.retain(|w| w.id != id);
        }
        if let Err(e) = self.save_catalog(&state) {
            state.catalog = previous;
            return Err(e);
        }
        for b in state.bindings.iter_mut().filter(|b| b.root == root) {
            b.paused = action != "sync";
            b.association = random(16)?;
        }
        if action == "remove" {
            state.bindings.retain(|b| b.root != root);
        }
        drop(state);
        self.persist_bindings()?;
        Ok(self.snapshot())
    }

    pub(super) fn connect_pending(&self) {
        if let Ok(expected)=self.session_context(){self.connect_pending_for(&expected)}
    }
    pub(super) fn connect_pending_for(&self,expected:&SessionContext){
        if self.require_context(expected).is_err(){return;}
        let ids: Vec<String> = {
            let state = self.0.state.lock().unwrap();
            if !state.catalog.online || state.session.is_none() {
                return;
            }
            let subject = &state.session.as_ref().unwrap().subject;
            state
                .catalog
                .items
                .iter()
                .filter(|w| {
                    w.sync_enabled
                        && w.remote_id.is_none()
                        && w.error.is_none()
                        && w.subject.as_ref().is_none_or(|u| u == subject)
                })
                .map(|w| w.id.clone())
                .collect()
        };
        for id in ids {
            let _ = self.connect_workspace_for(expected.clone(),id,None);
        }
    }

    pub fn connect_workspace(
        &self,
        id: String,
        remote: Option<String>,
    ) -> Result<Snapshot, String> {
        self.connect_workspace_for(self.session_context()?,id,remote)
    }
    pub fn connect_workspace_for(&self,expected:SessionContext,id:String,remote:Option<String>)->Result<Snapshot,String>{
        self.require_context(&expected)?;
        // Separate from the transfer mutex, so no two workers can create the
        // same remote folder. No lock is held by local/offline actions.
        let _connect = self
            .0
            .connect_lock
            .try_lock()
            .map_err(|_| "云端连接正在处理，本地工作区可继续使用")?;
        let explicit_target = remote.is_some();
        let session = self.token_for(&expected)?;
        let w = {
            let state = self.0.state.lock().unwrap();
            if !state.catalog.online {
                return Err("当前为离线模式，工作区已保存在本地；切换在线后连接".into());
            }
            state
                .catalog
                .items
                .iter()
                .find(|w| w.id == id)
                .cloned()
                .ok_or("工作区已移出列表")?
        };
        if !w.sync_enabled && !explicit_target {
            return Err("此工作区选择了仅本地，可在工作区设置中启用同步".into());
        }
        if w.subject.as_ref().is_some_and(|u| u != &session.subject) {
            return Err("云端关联属于其他账号；本地文件可继续使用，请切换账号".into());
        }
        let result: Result<(), String> = (|| {
            let remote_id = if let Some(remote) = remote.or(w.remote_id.clone()) {
                remote
            } else {
                // Recover a POST whose response was lost, without resending it.
                let mut list = self.workspaces_for(&expected)?;
                let find = |list: &Value| -> Option<String> {
                    let items = list["workspaces"].as_array()?;
                    let mut matching = items
                        .iter()
                        .filter(|v| v["name"] == w.name && v["owner"] == true);
                    let first = matching.next()?;
                    if matching.next().is_some() {
                        return None;
                    }
                    first["id"].as_str().map(str::to_string)
                };
                if !w.creation_pending {
                    if find(&list).is_some() {
                        return Err("云端已有同名工作区，请从云端列表选择要关联的工作区".into());
                    }
                    {
                        let _commit=self.commit_guard()?;
                        self.require_context(&expected)?;
                        let mut state = self.0.state.lock().unwrap();
                        let online = state.catalog.online;
                        let current = state
                            .catalog
                            .items
                            .iter_mut()
                            .find(|v| v.id == id)
                            .ok_or("工作区已移出列表")?;
                        if !online || !current.sync_enabled {
                            return Err("同步选择已改变，本地文件已保留".into());
                        }
                        current.creation_pending = true;
                        current.subject = Some(session.subject.clone());
                        self.save_catalog(&state)?;
                    }
                    self.workspace_action_for(&expected, "create".into(), "".into(), w.name.clone(), "".into())?;
                    list = self.workspaces_for(&expected)?;
                }
                find(&list)
                    .ok_or("云端创建结果尚未确认，请刷新云端列表核对后选择关联；不会自动重复创建")?
            };
            let already_linked = {
                let state = self.0.state.lock().unwrap();
                if let Some(b) = state.bindings.iter().find(|b| b.root == w.root) {
                    if b.id != remote_id || b.subject != session.subject {
                        return Err("该本地目录已关联其他云端工作区，请先在同步详情中解除原关联；文件会保留".into());
                    }
                    true
                } else { false }
            };
            self.require_session(&session)?;
            {
                let _commit=self.commit_guard()?;
                self.require_context(&expected)?;
                let mut state = self.0.state.lock().unwrap();
                let online = state.catalog.online;
                let current = state
                    .catalog
                    .items
                    .iter_mut()
                    .find(|v| v.id == id)
                    .ok_or("工作区已移出列表，本地和云端文件均保留")?;
                if !online || (!current.sync_enabled && !explicit_target) {
                    return Err("同步选择已改变，本地和云端文件均保留".into());
                }
                // An explicit remote target records the intent and enables sync
                // together. Background auto-connect never sees an enabled local
                // entry with no target and cannot create a folder from its alias.
                if explicit_target { current.sync_enabled = true; }
                current.error = None;
                current.remote_id = Some(remote_id.clone());
                current.subject = Some(session.subject.clone());
                current.creation_pending = false;
                self.save_catalog(&state)?;
            }
            if already_linked {
                if explicit_target {
                    let _commit=self.commit_guard()?;
                    self.require_context(&expected)?;
                    let mut state = self.0.state.lock().unwrap();
                    if let Some(b) = state.bindings.iter_mut().find(|b| b.root == w.root && b.id == remote_id && b.subject == session.subject) {
                        b.paused = false;
                        b.association = random(16)?;
                    }
                    drop(state);
                    self.persist_bindings()?;
                }
            } else {
                self.bind_for(expected.clone(),remote_id,w.name.clone(),w.root.clone())?;
            }
            Ok(())
        })();
        if let Err(error) = result {
            let _commit=self.commit_guard()?;
            self.require_context(&expected)?;
            let mut state = self.0.state.lock().unwrap();
            if let Some(current) = state.catalog.items.iter_mut().find(|v| v.id == id) {
                current.error = Some(error.clone());
                self.save_catalog(&state)?;
            }
            return Err(error);
        }
        Ok(self.snapshot())
    }
}
