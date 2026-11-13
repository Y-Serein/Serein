use super::*;
use std::{
    collections::BTreeSet,
    path::{Component, Path},
};

#[derive(Clone, Deserialize)]
struct Remote {
    path: String,
    directory: bool,
    etag: String,
    size: u64,
}
#[derive(Clone)]
struct Local {
    directory: bool,
    hash: String,
    problem: Option<String>,
}
pub(super) fn valid_path(path: &str) -> Result<(), String> {
    if path.is_empty()
        || path.len() > 2048
        || path
            .chars()
            .any(|c| c < ' ' || matches!(c, '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'))
        || path.starts_with('/')
    {
        return Err("文件路径不适用于同步".into());
    }
    if path.split('/').any(|part| {
        let stem = part.split('.').next().unwrap_or("").to_ascii_uppercase();
        matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
            || (stem.len() == 4
                && (stem.starts_with("COM") || stem.starts_with("LPT"))
                && matches!(stem.as_bytes()[3], b'1'..=b'9'))
    }) {
        return Err("文件名不适用于 Windows 同步".into());
    }
    if path
        .split('/')
        .any(|part| part.is_empty() || part == "." || part == ".." || part.ends_with([' ', '.']))
    {
        return Err("文件路径不适用于同步".into());
    }
    if Path::new(path)
        .components()
        .any(|part| !matches!(part, Component::Normal(_)))
    {
        return Err("文件路径无效".into());
    }
    Ok(())
}
fn ignored(name: &str) -> bool {
    name.starts_with('.')
        || matches!(
            name,
            "node_modules" | "target" | "build" | "dist" | "out" | "__pycache__"
        )
        || name.contains(".serein-tmp-")
}
fn included(path: &str) -> bool {
    !path.split('/').any(ignored)
}
pub(super) fn target(root: &Path, relative: &str) -> Result<PathBuf, String> {
    valid_path(relative)?;
    let mut path = root.to_path_buf();
    for component in relative.split('/') {
        path.push(component);
        match fs::symlink_metadata(&path) {
            Ok(meta) if meta.file_type().is_symlink() => {
                return Err("同步路径包含符号链接，未执行写入".into())
            }
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
                return Err("无法检查同步路径".into())
            }
            _ => (),
        }
    }
    Ok(path)
}
pub(super) fn read_local(path: &Path) -> Result<Vec<u8>, String> {
    let file = fs::File::open(path).map_err(|_| "本地文件暂不可读")?;
    let mut bytes = Vec::new();
    file.take(MAX_FILE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "本地文件读取未完成")?;
    if bytes.len() as u64 > MAX_FILE_BYTES {
        return Err("文件超过 50 MB，请缩小文件后重试；本地内容已保留".into());
    }
    Ok(bytes)
}
fn scan_local(
    root: &Path,
    mut check: impl FnMut() -> Result<(), String>,
) -> Result<BTreeMap<String, Local>, String> {
    let mut result = BTreeMap::new();
    let mut folders = vec![String::new()];
    while let Some(folder) = folders.pop() {
        let base = if folder.is_empty() {
            root.to_path_buf()
        } else {
            target(root, &folder)?
        };
        for entry in fs::read_dir(base).map_err(|_| "本地目录暂不可读，未执行云端删除")?
        {
            check()?;
            let entry = entry.map_err(|_| "本地目录读取不完整，未执行云端删除")?;
            let name = entry
                .file_name()
                .into_string()
                .map_err(|_| "存在无法同步的文件名")?;
            if ignored(&name) {
                continue;
            }
            let relative = if folder.is_empty() {
                name
            } else {
                format!("{folder}/{name}")
            };
            valid_path(&relative)?;
            let metadata =
                fs::symlink_metadata(entry.path()).map_err(|_| "本地文件状态暂不可读")?;
            if metadata.file_type().is_symlink() {
                // Keep a marker for this path: omitting it would make an old
                // synced subtree look deleted and could remove cloud files.
                result.insert(relative, Local {
                    directory: false,
                    hash: String::new(),
                    problem: Some("此项是文件或文件夹链接，未跟随链接目标；其他文件继续同步。若要同步目标内容，可将实际文件夹另建为工作区。".into()),
                });
                if result.len() > 10000 {
                    return Err("所选文件夹超过 10000 项，请缩小同步范围".into());
                }
                continue;
            }
            if metadata.is_dir() {
                if relative.split('/').count() > 64 {
                    return Err("目录层级超过同步范围".into());
                }
                folders.push(relative.clone());
                result.insert(
                    relative,
                    Local {
                        directory: true,
                        hash: String::new(),
                        problem: None,
                    },
                );
            } else if metadata.is_file() {
                let contents = if metadata.len() > MAX_FILE_BYTES {
                    Err("文件超过 50 MB，请缩小文件后重试；本地内容已保留".into())
                } else {
                    read_local(&entry.path())
                };
                let entry = match contents {
                    Ok(bytes) => Local {
                        directory: false,
                        hash: hash(&bytes),
                        problem: None,
                    },
                    Err(error) => Local {
                        directory: false,
                        hash: String::new(),
                        problem: Some(error),
                    },
                };
                result.insert(relative, entry);
            } else {
                return Err("本地目录包含不支持的文件类型".into());
            }
            if result.len() > 10000 {
                return Err("所选文件夹超过 10000 项，请缩小同步范围".into());
            }
        }
    }
    Ok(result)
}

impl CloudManager {
    pub(super) fn persist_bindings(&self) -> Result<(), String> {
        let state = self.0.state.lock().unwrap();
        fs::create_dir_all(&self.0.root).map_err(|_| "无法保存同步设置")?;
        for binding in &state.bindings {
            let name = format!(
                "baseline-{}.json",
                hash(format!("{}:{}", binding.subject, binding.id).as_bytes())
            );
            let bytes = serde_json::to_vec(&binding.baseline).map_err(|_| "无法保存同步基线")?;
            super::credentials::write_private(&self.0.root.join(name), &bytes)?;
        }
        super::credentials::write_private(
            &self.0.root.join("bindings.json"),
            &serde_json::to_vec(&state.bindings).map_err(|_| "无法保存同步设置")?,
        )
    }
    pub fn bind(&self, id: String, name: String, root: String) -> Result<Snapshot, String> {
        self.bind_for(self.session_context()?,id,name,root)
    }
    pub fn bind_for(&self,expected:SessionContext,id:String,name:String,root:String)->Result<Snapshot,String>{
        let _guard = self.0.sync_lock.lock().unwrap();
        if id.is_empty() || !id.bytes().all(|b| b.is_ascii_digit()) {
            return Err("云文件夹标识无效".into());
        }
        let session = self.token_for(&expected)?;
        let root = fs::canonicalize(root).map_err(|_| "请选择已存在的本地文件夹")?;
        if !root.is_dir() {
            return Err("请选择文件夹".into());
        }
        let private_root =
            fs::canonicalize(&self.0.root).map_err(|_| "无法核对本机同步状态目录")?;
        if root.starts_with(&private_root) || private_root.starts_with(&root) {
            return Err(
                "所选目录包含应用的同步状态，请选择实际文档目录，避免同步登录凭据或内部设置".into(),
            );
        }
        let listing = json_response(
            self.request(&session, Method::GET, "/v1/workspaces", &[], None, None)?,
            4 << 20,
        )?;
        if !listing["workspaces"]
            .as_array()
            .is_some_and(|items| items.iter().any(|item| item["id"] == id))
        {
            return Err("云文件夹不存在或访问权已撤销".into());
        }
        // Creating a local workspace never depends on a full directory scan.
        // Enumeration and content checks happen in the sync worker.
        let _commit=self.commit_guard()?;
        self.require_session(&session)?;
        let mut state = self.0.state.lock().unwrap();
        if !state.catalog.online || !state.catalog.items.iter().any(|w| w.root == root.to_string_lossy() && w.sync_enabled) {
            return Err("工作区同步选择已改变，本地和云端文件均保留".into());
        }
        for b in &state.bindings {
            let old = Path::new(&b.root);
            if root.starts_with(old) || old.starts_with(&root) {
                return Err("该目录与现有同步文件夹重叠，请先解除旧关联".into());
            }
        }
        self.require_session(&session)?;
        state.bindings.push(Binding {
            association: random(16)?,
            id,
            name,
            root: root.to_string_lossy().into(),
            subject: session.subject,
            paused: false,
            last_sync: None,
            error: None,
            conflicts: BTreeMap::new(),
            issues: BTreeMap::new(),
            baseline: BTreeMap::new(),
        });
        drop(state);
        self.persist_bindings()?;
        Ok(self.snapshot())
    }
    pub fn binding_action(&self, id: String, action: String) -> Result<Snapshot, String> {
        self.binding_action_for(&self.session_context()?,id,action)
    }
    pub fn binding_action_for(&self,expected:&SessionContext,id:String,action:String)->Result<Snapshot,String>{
        let _commit = self.commit_guard()?;
        self.require_context(expected)?;
        let subject = self
            .0
            .state
            .lock()
            .unwrap()
            .session
            .as_ref()
            .map(|s| s.subject.clone())
            .ok_or("请先登录")?;
        let mut state = self.0.state.lock().unwrap();
        let linked_root = state.bindings.iter().find(|b| b.id == id && b.subject == subject).map(|b| b.root.clone());
        if action == "detach" {
            state
                .bindings
                .retain(|b| b.id != id || b.subject != subject);
        } else {
            let binding = state
                .bindings
                .iter_mut()
                .find(|b| b.id == id && b.subject == subject)
                .ok_or("同步关联不存在")?;
            match action.as_str() {
                "pause" => binding.paused = true,
                "resume" => binding.paused = false,
                _ => return Err("操作无效".into()),
            }
            binding.association = random(16)?;
        }
        if let Some(root) = linked_root {
            if let Some(w) = state.catalog.items.iter_mut().find(|w| w.root == root) {
                w.sync_enabled = action == "resume";
                if action == "detach" {
                    w.remote_id = None; w.subject = None; w.creation_pending = false; w.error = None;
                }
            }
            self.save_catalog(&state)?;
        }
        drop(state);
        self.persist_bindings()?;
        Ok(self.snapshot())
    }
    fn remote_tree(&self, session: &Session, id: &str) -> Result<BTreeMap<String, Remote>, String> {
        let mut result = BTreeMap::new();
        let mut folders = vec![String::new()];
        while let Some(folder) = folders.pop() {
            let data = json_response(
                self.request(
                    session,
                    Method::GET,
                    &format!("/v1/workspaces/{id}/files"),
                    &[("path", &folder)],
                    None,
                    None,
                )?,
                4 << 20,
            )?;
            let files = data["files"].as_array().ok_or("云端目录数据不完整")?;
            for item in files {
                let remote: Remote =
                    serde_json::from_value(item.clone()).map_err(|_| "云端文件属性无效")?;
                valid_path(&remote.path)?;
                if !included(&remote.path) {
                    continue;
                }
                if remote.etag.is_empty() {
                    return Err("云端文件缺少版本，未执行同步".into());
                }
                if remote.directory {
                    if remote.path.split('/').count() > 64 {
                        return Err("云端目录层级过深".into());
                    }
                    folders.push(remote.path.clone());
                }
                if result.insert(remote.path.clone(), remote).is_some() {
                    return Err("云端目录含重复路径".into());
                }
                if result.len() > 10000 {
                    return Err("云端文件夹超过同步范围".into());
                }
            }
        }
        Ok(result)
    }
    fn download(&self, session: &Session, id: &str, p: &str) -> Result<(Vec<u8>, String), String> {
        let response = self.request(
            session,
            Method::GET,
            &format!("/v1/workspaces/{id}/file"),
            &[("path", p)],
            None,
            None,
        )?;
        if !response.status().is_success() {
            return json_response(response, 65536).and_then(|_| Err("文件下载失败".into()));
        }
        let length = response
            .content_length()
            .filter(|n| *n <= MAX_FILE_BYTES)
            .ok_or("下载大小未知或过大")?;
        let etag = response
            .headers()
            .get("ETag")
            .and_then(|v| v.to_str().ok())
            .filter(|s| !s.is_empty())
            .ok_or("下载版本缺失")?
            .to_string();
        let mut bytes = Vec::new();
        response
            .take(MAX_FILE_BYTES + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| "下载中断，本地文件未改动")?;
        if bytes.len() as u64 != length {
            return Err("下载不完整，本地文件未改动".into());
        }
        self.require_session(session)?;
        Ok((bytes, etag))
    }
    fn backup(&self, path: &Path) -> Result<(), String> {
        if !path.exists() {
            return Ok(());
        }
        let folder = self.0.root.join("backups");
        fs::create_dir_all(&folder).map_err(|_| "无法备份本地文件，未执行替换")?;
        let name = format!(
            "{}-{}-{}",
            now(),
            random(9)?,
            path.file_name().unwrap_or_default().to_string_lossy()
        );
        fs::copy(path, folder.join(name)).map_err(|_| "本地备份失败，未执行替换")?;
        Ok(())
    }
    #[cfg(test)]
    pub(super) fn apply_bound_download(&self, session: &Session, binding: &Binding, root: &Path, p: &str, expected: Option<&str>, bytes: Option<&[u8]>) -> Result<(), String> {
        let _commit = self.commit_guard()?;
        let _disk = crate::file_mutation::lock();
        self.require_binding(session, binding)?;
        self.apply_download_locked(root, p, expected, bytes)
    }
    #[cfg(test)]
    pub(super) fn apply_download(&self, root: &Path, p: &str, expected: Option<&str>, bytes: Option<&[u8]>) -> Result<(), String> {
        let _disk = crate::file_mutation::lock();
        self.apply_download_locked(root, p, expected, bytes)
    }
    pub(super) fn apply_download_locked(
        &self,
        root: &Path,
        p: &str,
        expected: Option<&str>,
        bytes: Option<&[u8]>,
    ) -> Result<(), String> {
        let path = target(root, p)?;
        let actual = if path.is_file() {
            Some(hash(&read_local(&path)?))
        } else {
            None
        };
        if actual.as_deref() != expected {
            return Err("本地文件在同步期间发生变化，已保留修改，请再次同步".into());
        }
        self.backup(&path)?;
        match bytes {
            Some(bytes) => {
                fs::create_dir_all(path.parent().ok_or("文件路径无效")?)
                    .map_err(|_| "无法创建本地目录")?;
                crate::safe_fs::atomic_write(&path, bytes)
            }
            None => fs::remove_file(path).map_err(|_| "无法移除已在云端删除的文件".to_string()),
        }
    }
    fn upload(
        &self,
        session: &Session,
        id: &str,
        root: &Path,
        p: &str,
        expected: &str,
        etag: Option<&str>,
    ) -> Result<Baseline, String> {
        let bytes = {
            let _disk = crate::file_mutation::lock();
            let path = target(root, p)?;
            let bytes = read_local(&path)?;
            if hash(&bytes) != expected {
                return Err("本地文件已更新，请再次同步".into());
            }
            bytes
        };
        let data = json_response(
            self.request(
                session,
                Method::PUT,
                &format!("/v1/workspaces/{id}/file"),
                &[("path", p)],
                Some(bytes),
                Some(etag.unwrap_or("*")),
            )?,
            65536,
        )?;
        let etag = data["etag"]
            .as_str()
            .filter(|s| !s.is_empty())
            .ok_or("上传版本尚未确认，请刷新核对")?;
        Ok(Baseline {
            hash: expected.into(),
            etag: etag.into(),
            directory: false,
        })
    }
    pub(super) fn require_binding(
        &self,
        session: &Session,
        binding: &Binding,
    ) -> Result<(), String> {
        self.require_session(session)?;
        let state = self.0.state.lock().unwrap();
        if !state.catalog.online {
            return Err("已选择离线模式，本地文件已保留".into());
        }
        if !state.bindings.iter().any(|b| {
            b.id == binding.id
                && b.subject == binding.subject
                && b.association == binding.association
                && !b.paused
        }) {
            return Err("此文件夹已暂停同步或解除关联".into());
        }
        Ok(())
    }
    pub(super) fn sync_binding(&self, session: &Session, b: &mut Binding) -> Result<(), String> {
        self.require_binding(session, b)?;
        let root =
            fs::canonicalize(&b.root).map_err(|_| "本地同步目录不存在，请恢复目录或重新关联")?;
        if root != Path::new(&b.root)
            || fs::symlink_metadata(&b.root)
                .map_err(|_| "本地目录状态不可读")?
                .file_type()
                .is_symlink()
        {
            return Err("本地目录已被重定向，请恢复目录或重新关联".into());
        }
        b.conflicts.clear();
        let interrupted=self.recover_downloads(session,b)?;
        let local = scan_local(&root, || self.require_binding(session, b))?;
        self.require_binding(session, b)?;
        let remote = self.remote_tree(session, &b.id)?;
        b.issues.clear();
        let blocked: Vec<_> = local.iter().filter_map(|(p, entry)| {
            entry.problem.as_ref().map(|reason| (p.clone(), reason.clone()))
        }).collect();
        let blocked_prefixes: BTreeSet<_> = blocked.iter().map(|(p, _)| {
            if cfg!(windows) { p.to_lowercase() } else { p.clone() }
        }).collect();
        let blocked_path = |p: &str| {
            let value = if cfg!(windows) { p.to_lowercase() } else { p.to_string() };
            let mut parent = value.as_str();
            loop {
                if blocked_prefixes.contains(parent) { return true; }
                match parent.rsplit_once('/') {
                    Some((next, _)) => parent = next,
                    None => return false,
                }
            }
        };
        for (p, reason) in &blocked {
            b.issues.insert(p.clone(), reason.clone());
        }
        let mut names = BTreeMap::new();
        for p in local.keys().chain(remote.keys()) {
            if blocked_path(p) { continue; }
            if names
                .insert(p.to_lowercase(), p)
                .is_some_and(|old| old != p)
            {
                return Err("本地与云端存在仅大小写不同的文件名，请先重命名以保留两边内容".into());
            }
        }
        // Directory creation is ordered before file uploads. Enumeration above
        // is complete; an unreadable directory is never interpreted as deletion.
        for (p, entry) in &remote {
            self.require_binding(session, b)?;
            if blocked_path(p) { continue; }
            if entry.directory && !local.contains_key(p) {
                let _commit = self.commit_guard()?;
                let _disk = crate::file_mutation::lock();
                self.require_binding(session, b)?;
                fs::create_dir_all(target(&root, p)?).map_err(|_| "无法创建本地目录")?;
            }
        }
        for (p, entry) in &local {
            self.require_binding(session, b)?;
            if blocked_path(p) { continue; }
            if entry.directory && !remote.contains_key(p) {
                let response = self.request(
                    session,
                    Method::POST,
                    &format!("/v1/workspaces/{}/directory", b.id),
                    &[("path", p)],
                    None,
                    None,
                )?;
                json_response(response, 65536)?;
            }
        }
        let paths: BTreeSet<_> = local
            .keys()
            .chain(remote.keys())
            .chain(b.baseline.keys())
            .cloned()
            .collect();
        for p in paths {
            self.require_binding(session, b)?;
            // Preserve both sides and the old baseline for every skipped path,
            // including descendants of a directory replaced by a link.
            if blocked_path(&p) || interrupted.contains(&p) { continue; }
            let l = local.get(&p);
            let r = remote.get(&p);
            let old = b.baseline.get(&p).cloned();
            if let Some(problem) = l.and_then(|entry| entry.problem.as_ref()) {
                b.issues.insert(p, problem.clone());
                continue;
            }
            if r.is_some_and(|entry| !entry.directory && entry.size > MAX_FILE_BYTES) {
                b.issues
                    .insert(p, "云端文件超过 50 MB，其他文件继续同步".into());
                continue;
            }
            if l.is_some_and(|x| x.directory) || r.is_some_and(|x| x.directory) {
                if l.is_some_and(|x| !x.directory) || r.is_some_and(|x| !x.directory) {
                    b.issues.insert(
                        p,
                        "本地与云端的文件、目录类型不同，请重命名其中一项后重试".into(),
                    );
                    continue;
                }
                if let Some(r) = r {
                    b.baseline.insert(
                        p,
                        Baseline {
                            hash: String::new(),
                            etag: r.etag.clone(),
                            directory: true,
                        },
                    );
                }
                continue;
            }
            if old.as_ref().is_some_and(|base| base.directory) && (l.is_some() || r.is_some()) {
                b.issues
                    .insert(p, "目录已改为文件，请先重命名以保留两边内容".into());
                continue;
            }
            let mut content_conflict = false;
            let outcome: Result<Option<Baseline>, String> = (|| match (l, r, old.as_ref()) {
                (Some(l), Some(r), Some(base)) if l.hash == base.hash && r.etag == base.etag => {
                    Ok(Some(base.clone()))
                }
                (Some(l), Some(r), Some(base)) if r.etag == base.etag => self
                    .upload(session, &b.id, &root, &p, &l.hash, Some(&r.etag))
                    .map(Some),
                (Some(l), Some(_), base) => {
                    let (bytes, etag) = self.download(session, &b.id, &p)?;
                    self.require_binding(session, b)?;
                    let cloud_hash = hash(&bytes);
                    if l.hash == cloud_hash {
                        return Ok(Some(Baseline {
                            hash: cloud_hash,
                            etag,
                            directory: false,
                        }));
                    }
                    if base.is_some_and(|base| l.hash == base.hash) {
                        self.apply_download_commit(session, b, &root, &p, Some(&l.hash), Some(&bytes), Some(&etag))?;
                        Ok(Some(Baseline {
                            hash: cloud_hash,
                            etag,
                            directory: false,
                        }))
                    } else {
                        content_conflict = true;
                        Err("本地与云端均有修改。保留本机会覆盖云端文件；采用云端会先备份再替换本机文件".into())
                    }
                }
                (Some(l), None, None) => self
                    .upload(session, &b.id, &root, &p, &l.hash, None)
                    .map(Some),
                (None, Some(_), None) => {
                    let (bytes, etag) = self.download(session, &b.id, &p)?;
                    self.require_binding(session, b)?;
                    self.apply_download_commit(session, b, &root, &p, None, Some(&bytes), Some(&etag))?;
                    Ok(Some(Baseline {
                        hash: hash(&bytes),
                        etag,
                        directory: false,
                    }))
                }
                (Some(l), None, Some(base)) if l.hash == base.hash => {
                    self.apply_download_commit(session, b, &root, &p, Some(&l.hash), None, None)?;
                    Ok(None)
                }
                (None, Some(r), Some(base)) if r.etag == base.etag => {
                    if target(&root, &p)?.exists() {
                        return Err("本地文件已重新出现，请再次同步".into());
                    }
                    let response = self.request(
                        session,
                        Method::DELETE,
                        &format!("/v1/workspaces/{}/file", b.id),
                        &[("path", &p)],
                        None,
                        Some(&r.etag),
                    )?;
                    if response.status().as_u16() != 204 {
                        json_response(response, 65536)?;
                    }
                    Ok(None)
                }
                (None, None, _) => Ok(None),
                _ => {
                    content_conflict = true;
                    Err(if l.is_none() {
                        "本机已删除、云端有新修改。保留本机会删除云端文件；采用云端会恢复本机文件"
                    } else {
                        "云端已删除、本机有新修改。保留本机会重新上传；采用云端会备份后移除本机文件"
                    }
                    .into())
                }
            })();
            match outcome {
                Ok(Some(base)) => {
                    b.baseline.insert(p, base);
                }
                Ok(None) => {
                    b.baseline.remove(&p);
                }
                Err(error) => {
                    if content_conflict {
                        b.conflicts.insert(p, error);
                    } else {
                        b.issues.insert(p, error);
                    }
                }
            }
        }
        b.last_sync = Some(now());
        Ok(())
    }
    pub fn sync_all(&self) -> Result<Snapshot, String> {
        self.sync_selected(None)
    }
    pub fn sync_workspace(&self, id: String) -> Result<Snapshot, String> {
        self.sync_selected(Some(&id))
    }
    fn sync_selected(&self,id:Option<&str>)->Result<Snapshot,String>{
        self.sync_for(&self.session_context()?,id)
    }
    pub fn sync_for(&self,expected:&SessionContext,id:Option<&str>)->Result<Snapshot,String>{
        self.require_context(expected)?;
        if !self.0.state.lock().unwrap().catalog.online {
            return Err("已选择离线模式，可切换在线后同步；本地编辑不受影响".into());
        }
        if id.is_none() { self.connect_pending_for(expected); }
        let _guard = self
            .0
            .sync_lock
            .try_lock()
            .map_err(|_| "同步正在进行，请稍候")?;
        let session = self.token_for(&expected)?;
        let bindings = {
            let state = self.0.state.lock().unwrap();
            let selected = id.map(|id| state.catalog.items.iter().find(|w| w.id == id).ok_or("工作区不在列表中")).transpose()?;
            state.bindings.iter().filter(|b| selected.is_none_or(|w| w.root == b.root)).cloned().collect::<Vec<_>>()
        };
        for mut binding in bindings {
            if binding.paused || binding.subject != session.subject {
                continue;
            }
            binding.error = self.sync_binding(&session, &mut binding).err();
            let _commit = self.commit_guard()?;
            self.require_session(&session)?;
            if self.require_binding(&session, &binding).is_err() { continue; }
            let mut state = self.0.state.lock().unwrap();
            if let Some(current) = state.bindings.iter_mut().find(|b| {
                b.subject == binding.subject
                    && b.id == binding.id
                    && b.association == binding.association
            }) {
                binding.paused = current.paused;
                if current.paused {
                    binding.error = None;
                }
                *current = binding;
            }
            drop(state);
            self.persist_bindings()?;
        }
        let _commit = self.commit_guard()?;
        self.require_context(&expected)?;
        self.0.state.lock().unwrap().error = None;
        Ok(self.snapshot())
    }
    pub fn resolve(&self, id: String, p: String, choice: String) -> Result<Snapshot, String> {
        self.resolve_for(self.session_context()?,id,p,choice)
    }
    pub fn resolve_for(&self,expected:SessionContext,id:String,p:String,choice:String)->Result<Snapshot,String>{
        valid_path(&p)?;
        let _guard = self.0.sync_lock.lock().unwrap();
        let session = self.token_for(&expected)?;
        let mut binding = self
            .0
            .state
            .lock()
            .unwrap()
            .bindings
            .iter()
            .find(|b| b.id == id && b.subject == session.subject)
            .cloned()
            .ok_or("同步关联不存在")?;
        self.recover_downloads(&session,&mut binding)?;
        if !binding.conflicts.contains_key(&p) {
            return Err("该文件没有待处理冲突".into());
        }
        let root = fs::canonicalize(&binding.root).map_err(|_| "本地目录不存在")?;
        if root != Path::new(&binding.root) {
            return Err("本地目录已被重定向，请重新关联".into());
        }
        self.require_binding(&session, &binding)?;
        let remote = self.remote_tree(&session, &id)?;
        self.require_binding(&session, &binding)?;
        let r = remote.get(&p);
        if r.is_some_and(|r| r.directory) || target(&root, &p)?.is_dir() {
            return Err("文件与目录类型冲突，请先重命名其中一项后重新同步".into());
        }
        let local = {
            let _disk = crate::file_mutation::lock();
            let path = target(&root, &p)?;
            if path.is_file() {
                Some(hash(&read_local(&path)?))
            } else {
                None
            }
        };
        let baseline = match choice.as_str() {
            "local" => match local.as_deref() {
                Some(h) => {
                    Some(self.upload(&session, &id, &root, &p, h, r.map(|r| r.etag.as_str()))?)
                }
                None => {
                    if let Some(r) = r {
                        let response = self.request(
                            &session,
                            Method::DELETE,
                            &format!("/v1/workspaces/{id}/file"),
                            &[("path", &p)],
                            None,
                            Some(&r.etag),
                        )?;
                        if response.status().as_u16() != 204 {
                            json_response(response, 65536)?;
                        }
                    }
                    None
                }
            },
            "remote" => match r {
                Some(_) => {
                    let (bytes, etag) = self.download(&session, &id, &p)?;
                    self.require_binding(&session, &binding)?;
                    self.apply_download_commit(&session, &mut binding, &root, &p, local.as_deref(), Some(&bytes), Some(&etag))?;
                    Some(Baseline {
                        hash: hash(&bytes),
                        etag,
                        directory: false,
                    })
                }
                None => {
                    if local.is_some() {
                        self.apply_download_commit(&session, &mut binding, &root, &p, local.as_deref(), None, None)?;
                    }
                    None
                }
            },
            _ => return Err("请选择本机或云端版本".into()),
        };
        if let Some(base) = baseline {
            binding.baseline.insert(p.clone(), base);
        } else {
            binding.baseline.remove(&p);
        }
        binding.conflicts.remove(&p);
        let _commit = self.commit_guard()?;
        self.require_binding(&session, &binding)?;
        let mut state = self.0.state.lock().unwrap();
        if let Some(current) = state.bindings.iter_mut().find(|b| {
            b.id == id && b.subject == session.subject && b.association == binding.association
        }) {
            *current = binding.clone();
        }
        drop(state);
        self.persist_bindings()?;
        self.clear_download_journal(&binding,&p)?;
        Ok(self.snapshot())
    }
}
