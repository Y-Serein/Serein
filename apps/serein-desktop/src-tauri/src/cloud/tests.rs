use super::*;
use std::{
    io::{BufRead, BufReader, Write},
    net::TcpListener,
    path::Path,
    sync::atomic::AtomicBool,
};

struct Fixture {
    root: PathBuf,
    manager: CloudManager,
    files: Arc<Mutex<BTreeMap<String, (Vec<u8>, String, bool)>>>,
    read_only: Arc<AtomicBool>,
    workspace_names: Arc<Mutex<BTreeMap<String, String>>>,
    creates: Arc<std::sync::atomic::AtomicUsize>,
    lose_create_response: Arc<AtomicBool>,
    stop: Arc<AtomicBool>,
}
impl Fixture {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!("serein-doc-test-{}", random(12).unwrap()));
        fs::create_dir_all(root.join("files")).unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        listener.set_nonblocking(true).unwrap();
        let files: Arc<Mutex<BTreeMap<String, (Vec<u8>, String, bool)>>> = Arc::default();
        let read_only = Arc::new(AtomicBool::new(false));
        let stop = Arc::new(AtomicBool::new(false));
        let workspace_names: Arc<Mutex<BTreeMap<String, String>>> = Arc::default();
        let creates = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let lose_create_response = Arc::new(AtomicBool::new(false));
        let (remote_workspaces, create_count, lose_response) = (workspace_names.clone(), creates.clone(), lose_create_response.clone());
        let (data, deny, done) = (files.clone(), read_only.clone(), stop.clone());
        std::thread::spawn(move || {
            while !done.load(Ordering::SeqCst) {
                let (mut socket, _) = match listener.accept() {
                    Ok(s) => s,
                    Err(_) => {
                        std::thread::sleep(Duration::from_millis(5));
                        continue;
                    }
                };
                // Windows can inherit the listener's nonblocking mode. The
                // fixture protocol uses blocking reads with a bounded timeout.
                socket.set_nonblocking(false).unwrap();
                socket
                    .set_read_timeout(Some(Duration::from_secs(2)))
                    .unwrap();
                let mut reader = BufReader::new(&mut socket);
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                let parts = line.split_whitespace().collect::<Vec<_>>();
                let method = parts[0].to_string();
                let uri = parts[1].to_string();
                let mut headers = BTreeMap::new();
                loop {
                    let mut h = String::new();
                    reader.read_line(&mut h).unwrap();
                    if h == "\r\n" {
                        break;
                    }
                    if let Some((k, v)) = h.split_once(':') {
                        headers.insert(k.to_ascii_lowercase(), v.trim().to_string());
                    }
                }
                let length = headers
                    .get("content-length")
                    .and_then(|n| n.parse().ok())
                    .unwrap_or(0);
                let mut body = vec![0; length];
                reader.read_exact(&mut body).unwrap();
                drop(reader);
                let url = reqwest::Url::parse(&format!("http://fixture{uri}")).unwrap();
                let p = url
                    .query_pairs()
                    .find(|(k, _)| k == "path")
                    .map(|(_, v)| v.to_string())
                    .unwrap_or_default();
                let mut files = data.lock().unwrap();
                let mut status = 200;
                let mut etag = String::new();
                let response;
                if url.path() == "/v1/workspaces" && method == "GET" {
                    let entries = remote_workspaces.lock().unwrap().iter().map(|(id,name)|json!({"id":id,"name":name,"owner":true,"permissions":"RDNVW"})).collect::<Vec<_>>();
                    response = json!({"workspaces":entries}).to_string().into_bytes();
                } else if url.path() == "/v1/workspaces" && method == "POST" {
                    create_count.fetch_add(1, Ordering::SeqCst);
                    let body: Value = serde_json::from_slice(&body).unwrap();
                    remote_workspaces.lock().unwrap().insert("10".into(), body["name"].as_str().unwrap().into());
                    if lose_response.swap(false, Ordering::SeqCst) { continue; }
                    status = 201;
                    response = json!({"name":body["name"]}).to_string().into_bytes();
                } else if deny.load(Ordering::SeqCst) && method != "GET" {
                    status = 403;
                    response = json!({"error":"没有编辑权限"}).to_string().into_bytes();
                } else if url.path().ends_with("/files") {
                    let entries=files.iter().filter(|(name,_)|Path::new(name).parent().unwrap_or(Path::new(""))==Path::new(&p)).map(|(name,(bytes,version,dir))|json!({"path":name,"directory":dir,"etag":version,"size":bytes.len()})).collect::<Vec<_>>();
                    response = json!({"files":entries}).to_string().into_bytes();
                } else if url.path().ends_with("/directory") {
                    files.insert(p, (vec![], "\"dir\"".into(), true));
                    response = json!({"created":true}).to_string().into_bytes();
                } else if method == "GET" {
                    if let Some((bytes, version, _)) = files.get(&p) {
                        response = bytes.clone();
                        etag = version.clone();
                    } else {
                        status = 404;
                        response = b"{\"error\":\"missing\"}".to_vec();
                    }
                } else {
                    let existing = files.get(&p).map(|(_, v, _)| v.as_str());
                    let matches = if headers.get("if-none-match").is_some_and(|s| s == "*") {
                        existing.is_none()
                    } else {
                        existing == headers.get("if-match").map(|s| s.as_str())
                    };
                    if !matches {
                        status = 409;
                        response = b"{\"error\":\"conflict\"}".to_vec();
                    } else if method == "DELETE" {
                        files.remove(&p);
                        status = 204;
                        response = vec![];
                    } else {
                        etag = format!("\"{}\"", hash(&body));
                        files.insert(p, (body, etag.clone(), false));
                        response = json!({"etag":etag}).to_string().into_bytes();
                    }
                }
                let head=format!("HTTP/1.1 {status} Fixture\r\nConnection: close\r\nContent-Length: {}\r\nETag: {etag}\r\nContent-Type: application/json\r\n\r\n",response.len());
                let _ = socket.write_all(head.as_bytes());
                let _ = socket.write_all(&response);
            }
        });
        let mut manager = CloudManager::new(root.join("state")).unwrap();
        Arc::get_mut(&mut manager.0).unwrap().docs_url = base;
        manager.0.state.lock().unwrap().catalog.online = true;
        manager.0.state.lock().unwrap().session = Some(Session { device: None,
            epoch: 0,
            subject: "u_test".into(),
            email: "fixture@example.invalid".into(),
            access_token: "fixture".into(),
            refresh_token: "yrt_fixture".into(),
            refresh_pending: false,
            expires_at: now() + 3600,
        });
        Self {
            root,
            manager,
            files,
            read_only,
            workspace_names,
            creates,
            lose_create_response,
            stop,
        }
    }
    fn binding(&self) -> Binding {
        Binding {
            association: "fixture-association".into(),
            id: "10".into(),
            name: "fixture".into(),
            root: fs::canonicalize(self.root.join("files"))
                .unwrap()
                .to_string_lossy()
                .into(),
            subject: "u_test".into(),
            paused: false,
            last_sync: None,
            error: None,
            conflicts: BTreeMap::new(),
            issues: BTreeMap::new(),
            baseline: BTreeMap::new(),
        }
    }
    fn prepare_binding(&self, b: &Binding) {
        self.manager.0.state.lock().unwrap().bindings = vec![b.clone()];
    }
    fn sync(&self, b: &mut Binding) {
        self.prepare_binding(b);
        let s = self.manager.token().unwrap();
        self.manager.sync_binding(&s, b).unwrap();
    }
    fn remote(&self, p: &str, bytes: &[u8]) {
        self.files.lock().unwrap().insert(
            p.into(),
            (bytes.to_vec(), format!("\"{}\"", hash(bytes)), false),
        );
    }
    fn read(&self, p: &str) -> Vec<u8> {
        fs::read(self.root.join("files").join(p)).unwrap()
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        let _ = fs::remove_dir_all(&self.root);
    }
}

#[test]
fn initial_local_use_is_signed_out_and_does_not_create_state_files() {
    let path = std::env::temp_dir().join(format!("serein-signed-out-{}", random(12).unwrap()));
    let m = CloudManager::new(path.clone()).unwrap();
    assert!(m.snapshot().account.is_none());
    assert!(m.workspaces().is_err());
    assert!(!path.exists());
}
#[test]
fn cancellation_preserves_existing_email_attempt_but_full_cancel_clears_it() {
    let f = Fixture::new();
    f.manager.0.state.lock().unwrap().pending = Some(Pending {
        request_id: "req".into(),
        attempt_token: "attempt".into(),
        verifier: "verifier".into(),
        state: "state".into(),
        expires_at: now() + 100,
    });
    f.manager.cancel_login().unwrap();
    assert!(f.manager.0.state.lock().unwrap().pending.is_some());
    f.manager.cancel_all_login().unwrap();
    assert!(f.manager.0.state.lock().unwrap().pending.is_none());
}
#[test]
fn upload_download_conflict_resolution_and_deletion_keep_user_data() {
    let f = Fixture::new();
    let mut b = f.binding();
    fs::write(f.root.join("files/a.md"), b"one").unwrap();
    f.sync(&mut b);
    assert!(b.conflicts.is_empty());
    assert_eq!(f.files.lock().unwrap()["a.md"].0, b"one");
    f.remote("a.md", b"cloud change");
    f.sync(&mut b);
    assert_eq!(f.read("a.md"), b"cloud change");
    assert!(fs::read_dir(f.root.join("state/backups")).unwrap().count() > 0);
    fs::write(f.root.join("files/a.md"), b"local change").unwrap();
    f.remote("a.md", b"other cloud change");
    f.sync(&mut b);
    assert!(b.conflicts.contains_key("a.md"));
    assert_eq!(f.read("a.md"), b"local change");
    f.manager.0.state.lock().unwrap().bindings = vec![b];
    let snapshot = f
        .manager
        .resolve("10".into(), "a.md".into(), "remote".into())
        .unwrap();
    let mut b = snapshot.bindings[0].clone();
    assert!(b.conflicts.is_empty());
    assert_eq!(f.read("a.md"), b"other cloud change");
    f.files.lock().unwrap().remove("a.md");
    f.sync(&mut b);
    assert!(!f.root.join("files/a.md").exists());
    assert!(!b.baseline.contains_key("a.md"));
    fs::write(f.root.join("files/b.md"), b"delete me").unwrap();
    f.sync(&mut b);
    fs::remove_file(f.root.join("files/b.md")).unwrap();
    f.sync(&mut b);
    assert!(!f.files.lock().unwrap().contains_key("b.md"));
}
#[test]
fn initial_conflict_and_delete_edit_conflict_are_non_destructive() {
    let f = Fixture::new();
    let mut b = f.binding();
    fs::write(f.root.join("files/a.md"), b"local").unwrap();
    f.remote("a.md", b"remote");
    f.sync(&mut b);
    assert!(b.conflicts.contains_key("a.md"));
    assert_eq!(f.read("a.md"), b"local");
    f.remote("a.md", b"local");
    f.sync(&mut b);
    assert!(b.conflicts.is_empty());
    fs::remove_file(f.root.join("files/a.md")).unwrap();
    f.remote("a.md", b"new cloud");
    f.sync(&mut b);
    assert!(b.conflicts.contains_key("a.md"));
    assert_eq!(f.files.lock().unwrap()["a.md"].0, b"new cloud");
}
#[test]
fn permission_failure_retains_files_and_recovers_after_grant() {
    let f = Fixture::new();
    let mut b = f.binding();
    fs::write(f.root.join("files/a.md"), b"local").unwrap();
    f.read_only.store(true, Ordering::SeqCst);
    f.sync(&mut b);
    assert!(b.issues.contains_key("a.md"));
    assert!(b.conflicts.is_empty());
    assert_eq!(f.read("a.md"), b"local");
    assert!(f.files.lock().unwrap().is_empty());
    f.read_only.store(false, Ordering::SeqCst);
    f.sync(&mut b);
    assert!(b.conflicts.is_empty());
    assert!(b.issues.is_empty());
}
#[test]
fn changed_local_file_is_not_overwritten_by_late_download() {
    let f = Fixture::new();
    let path = f.root.join("files/a.md");
    fs::write(&path, b"new local").unwrap();
    assert!(f
        .manager
        .apply_download(
            &f.root.join("files"),
            "a.md",
            Some(&hash(b"old local")),
            Some(b"remote")
        )
        .is_err());
    assert_eq!(f.read("a.md"), b"new local");
}
#[test]
fn persisted_baseline_survives_restart_and_ui_snapshot_hides_hashes() {
    let f = Fixture::new();
    let mut b = f.binding();
    fs::write(f.root.join("files/a.md"), b"local").unwrap();
    f.sync(&mut b);
    f.manager.0.state.lock().unwrap().bindings = vec![b];
    f.manager.persist_bindings().unwrap();
    let restored = CloudManager::new(f.root.join("state")).unwrap();
    assert!(restored.snapshot().bindings[0]
        .baseline
        .contains_key("a.md"));
    let json = serde_json::to_value(restored.snapshot()).unwrap();
    assert!(json["bindings"][0].get("baseline").is_none());
    assert!(json.get("access_token").is_none());
}
#[test]
fn portable_paths_and_case_collisions_prevent_writes() {
    for p in [
        "../a",
        "/a",
        "a//b",
        "a/CON.txt",
        "LPT1",
        "a.",
        "a\\b",
        "a:\\b",
        "a\u{1}b",
    ] {
        assert!(sync::valid_path(p).is_err(), "{p}");
    }
    let f = Fixture::new();
    fs::write(f.root.join("files/a.md"), b"local").unwrap();
    f.remote("A.md", b"remote");
    let mut b = f.binding();
    f.prepare_binding(&b);
    assert!(f
        .manager
        .sync_binding(&f.manager.token().unwrap(), &mut b)
        .is_err());
    assert_eq!(f.read("a.md"), b"local");
    assert_eq!(f.files.lock().unwrap().len(), 1);
}
#[cfg(any(unix, windows))]
#[test]
fn linked_subtree_is_skipped_without_deleting_cloud_files_or_blocking_other_files() {
    let f = Fixture::new();
    let directory = f.root.join("files").join("linked");
    fs::create_dir_all(directory.join("deep")).unwrap();
    fs::write(directory.join("deep/kept.md"), b"keep cloud").unwrap();
    let mut b = f.binding();
    f.sync(&mut b);
    let old = b.baseline["linked/deep/kept.md"].clone();
    fs::remove_dir_all(&directory).unwrap();
    let outside = f.root.join("outside");
    fs::create_dir_all(&outside).unwrap();
    fs::write(outside.join("private.md"), b"never upload").unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(&outside, &directory).unwrap();
    #[cfg(windows)]
    {
        let link = std::process::Command::new("cmd.exe").args(["/C", "mklink", "/J"])
            .arg(&directory).arg(&outside).output().unwrap();
        assert!(link.status.success(), "junction fixture: {}", String::from_utf8_lossy(&link.stderr));
    }
    fs::write(f.root.join("files/healthy.md"), b"upload healthy").unwrap();
    f.remote("incoming.md", b"download healthy");
    f.sync(&mut b);
    assert!(b.issues["linked"].contains("链接"));
    assert!(b.error.is_none());
    assert!(b.last_sync.is_some());
    assert_eq!(b.baseline["linked/deep/kept.md"].hash, old.hash);
    let remote = f.files.lock().unwrap();
    assert_eq!(remote["linked/deep/kept.md"].0, b"keep cloud");
    assert_eq!(remote["healthy.md"].0, b"upload healthy");
    assert!(!remote.contains_key("linked/private.md"));
    drop(remote);
    assert_eq!(f.read("incoming.md"), b"download healthy");
    assert_eq!(fs::read(outside.join("private.md")).unwrap(), b"never upload");
    assert!(!outside.join("deep").exists());
    // Restoring a real directory makes the previously skipped item retryable.
    #[cfg(unix)]
    fs::remove_file(&directory).unwrap();
    #[cfg(windows)]
    fs::remove_dir(&directory).unwrap();
    fs::create_dir_all(directory.join("deep")).unwrap();
    fs::write(directory.join("deep/kept.md"), b"keep cloud").unwrap();
    fs::write(directory.join("new.md"), b"now sync").unwrap();
    f.sync(&mut b);
    assert!(b.issues.is_empty());
    assert_eq!(f.files.lock().unwrap()["linked/new.md"].0, b"now sync");
}
#[cfg(unix)]
#[test]
fn linked_file_keeps_its_cloud_baseline_and_does_not_read_the_target() {
    let f = Fixture::new();
    fs::write(f.root.join("files/linked.md"), b"original").unwrap();
    let mut b = f.binding();
    f.sync(&mut b);
    fs::remove_file(f.root.join("files/linked.md")).unwrap();
    let outside = f.root.join("private.md");
    fs::write(&outside, b"private").unwrap();
    std::os::unix::fs::symlink(&outside, f.root.join("files/linked.md")).unwrap();
    f.sync(&mut b);
    assert!(b.issues.contains_key("linked.md"));
    assert_eq!(f.files.lock().unwrap()["linked.md"].0, b"original");
    assert_eq!(fs::read(outside).unwrap(), b"private");
}
#[test]
fn credentials_round_trip_is_private_and_logout_keeps_local_documents() {
    let f = Fixture::new();
    let file = f.root.join("state/session.dat");
    credentials::save(&file, b"fixture only").unwrap();
    assert_eq!(credentials::load(&file).unwrap().unwrap(), b"fixture only");
    fs::write(f.root.join("files/a.md"), b"keep local").unwrap();
    f.manager.logout().unwrap();
    assert!(!file.exists());
    assert!(f.manager.snapshot().account.is_none());
    assert_eq!(f.read("a.md"), b"keep local");
}

#[test]
fn inline_captcha_images_require_bounded_dimensions_and_matching_mime() {
    let png = |w: u32, h: u32| {
        let mut b = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
        b.extend(w.to_be_bytes());
        b.extend(h.to_be_bytes());
        format!("data:image/png;base64,{}", STANDARD.encode(b))
    };
    assert!(valid_inline_image(&png(300, 220), Some((300, 220))));
    assert!(!valid_inline_image(&png(30000, 30000), None));
    assert!(!valid_inline_image(&png(1, 1), Some((300, 220))));
    assert!(!valid_inline_image(
        "data:image/svg+xml;base64,PHN2Zy8+",
        None
    ));
    assert!(!valid_inline_image("data:image/png;base64,AA==", None));
}

#[test]
fn an_oversized_file_does_not_block_other_files_or_delete_its_remote_copy() {
    let f = Fixture::new();
    let mut b = f.binding();
    fs::write(f.root.join("files/a.md"), b"original").unwrap();
    f.sync(&mut b);
    fs::OpenOptions::new()
        .write(true)
        .open(f.root.join("files/a.md"))
        .unwrap()
        .set_len(MAX_FILE_BYTES + 1)
        .unwrap();
    fs::write(f.root.join("files/b.md"), b"other file").unwrap();
    f.sync(&mut b);
    assert!(b.issues.contains_key("a.md"));
    assert!(b.conflicts.is_empty());
    assert_eq!(f.files.lock().unwrap()["a.md"].0, b"original");
    assert_eq!(f.files.lock().unwrap()["b.md"].0, b"other file");
}

#[test]
fn logout_does_not_wait_for_a_sync_batch_and_late_refresh_cannot_restore_login() {
    let f = Fixture::new();
    let previous = f.manager.token().unwrap();
    let guard = f.manager.0.sync_lock.lock().unwrap();
    let manager = f.manager.clone();
    let (tx, rx) = std::sync::mpsc::channel();
    let thread = std::thread::spawn(move || {
        let result = manager.logout();
        tx.send(result.is_ok()).unwrap();
    });
    let immediate = rx.recv_timeout(Duration::from_secs(1));
    drop(guard);
    thread.join().unwrap();
    assert_eq!(immediate.unwrap(), true);
    assert!(f
        .manager
        .request(&previous, Method::GET, "/v1/workspaces", &[], None, None)
        .is_err());
    assert!(f
        .manager
        .commit_refresh(
            &previous,
            &json!({"access_token":"fixture-access","refresh_token":"yrt_fixture","expires_in":900})
        )
        .is_err());
    assert!(f.manager.snapshot().account.is_none());
    assert!(!f.root.join("state/session.dat").exists());
}

#[test]
fn browser_login_uses_swarm_pkce_and_rejects_a_wrong_callback_state() {
    use std::net::TcpStream;
    let f = Fixture::new();
    f.manager.0.state.lock().unwrap().session = None;
    let authorize = f.manager.browser_login().unwrap();
    let parsed = reqwest::Url::parse(&authorize).unwrap();
    let params = parsed.query_pairs().collect::<BTreeMap<_, _>>();
    assert_eq!(params.get("client_id").unwrap(), CLIENT_ID);
    assert_eq!(params.get("redirect_uri").unwrap(), REDIRECT_URI);
    assert_eq!(params.get("code_challenge_method").unwrap(), "S256");
    assert_eq!(params.get("code_challenge").unwrap().len(), 43);
    let mut stream = TcpStream::connect("127.0.0.1:43824").unwrap();
    stream
        .set_read_timeout(Some(Duration::from_secs(3)))
        .unwrap();
    stream
        .write_all(
            b"GET /callback?code=fixture&state=wrong HTTP/1.1\r\nHost: 127.0.0.1:43824\r\n\r\n",
        )
        .unwrap();
    let mut reply = String::new();
    stream.read_to_string(&mut reply).unwrap();
    assert!(reply.starts_with("HTTP/1.1 400"));
    assert!(f.manager.snapshot().account.is_none());
    f.manager.cancel_all_login().unwrap();
    for success in [true, false] {
        let reply = super::browser::browser_response(success);
        assert!(reply.contains("<main class=card>"));
        assert!(reply.contains("Cache-Control: no-store"));
        assert!(reply.contains("frame-ancestors 'none'"));
    }
}

#[test]
fn pausing_and_unlinking_remain_available_during_an_inflight_sync_batch() {
    let f = Fixture::new();
    let b = f.binding();
    f.prepare_binding(&b);
    let session = f.manager.token().unwrap();
    let guard = f.manager.0.sync_lock.lock().unwrap();
    let manager = f.manager.clone();
    let (tx, rx) = std::sync::mpsc::channel();
    let worker = std::thread::spawn(move || {
        let paused = manager.binding_action("10".into(), "pause".into()).unwrap();
        tx.send(paused.bindings[0].paused).unwrap();
    });
    let immediate = rx.recv_timeout(Duration::from_secs(1));
    drop(guard);
    worker.join().unwrap();
    assert!(immediate.unwrap());
    assert!(f.manager.require_binding(&session, &b).is_err());
    f.manager
        .binding_action("10".into(), "resume".into())
        .unwrap();
    assert!(f.manager.require_binding(&session, &b).is_err());
    let resumed = f.manager.snapshot().bindings[0].clone();
    assert!(f.manager.require_binding(&session, &resumed).is_ok());
    f.manager
        .binding_action("10".into(), "detach".into())
        .unwrap();
    assert!(f.manager.require_binding(&session, &b).is_err());
    let mut rebound = b.clone();
    rebound.association = "new-association".into();
    f.prepare_binding(&rebound);
    assert!(f.manager.require_binding(&session, &b).is_err());
}

#[test]
fn binding_never_syncs_the_application_credentials_or_internal_state_tree() {
    let f = Fixture::new();
    fs::create_dir_all(f.root.join("state/child")).unwrap();
    for root in [
        f.root.clone(),
        f.root.join("state"),
        f.root.join("state/child"),
    ] {
        let error = f
            .manager
            .bind("10".into(), "fixture".into(), root.to_string_lossy().into())
            .err()
            .unwrap();
        assert!(error.contains("同步状态"));
    }
    assert!(f.manager.snapshot().bindings.is_empty());
    assert!(f.files.lock().unwrap().is_empty());
}

#[test]
fn workspace_can_be_created_offline_signed_out_and_restored_without_network() {
    let f = Fixture::new();
    f.manager.logout().unwrap();
    f.manager.set_online(false).unwrap();
    let s = f.manager.add_workspace(f.root.to_string_lossy().into(), "new workspace".into(), true, true).unwrap();
    assert!(s.account.is_none()); assert!(!s.online);
    assert!(Path::new(&s.workspaces[0].root).is_dir());
    assert!(s.workspaces[0].sync_enabled);
    assert!(f.manager.sync_all().is_err());
    assert_eq!(f.creates.load(Ordering::SeqCst), 0);
    let restored = CloudManager::new(f.root.join("state")).unwrap().snapshot();
    assert_eq!(restored.workspaces[0].id, s.workspaces[0].id);
    assert!(!restored.online);
}

#[test]
fn existing_nonempty_workspace_is_kept_local_until_user_selects_sync() {
    let f = Fixture::new();
    fs::write(f.root.join("files/keep.md"), "keep").unwrap();
    let root = f.root.join("files").to_string_lossy().to_string();
    let s = f.manager.add_workspace(root.clone(), "notes".into(), false, false).unwrap();
    let repeated = f.manager.add_workspace(root, "other".into(), false, true).unwrap();
    assert_eq!(repeated.workspaces.len(), 1);
    assert!(!repeated.workspaces[0].sync_enabled);
    f.manager.connect_pending();
    assert_eq!(f.creates.load(Ordering::SeqCst), 0);
    let s = f.manager.workspace_setting(s.workspaces[0].id.clone(), "sync".into()).unwrap();
    f.manager.connect_workspace(s.workspaces[0].id.clone(), None).unwrap();
    f.manager.sync_all().unwrap();
    assert_eq!(f.files.lock().unwrap()["keep.md"].0, b"keep");
}

#[test]
fn removing_workspace_preserves_local_cloud_files_and_can_be_added_again() {
    let f = Fixture::new();
    fs::write(f.root.join("files/keep.md"), "keep").unwrap();
    f.remote("remote.md", b"remote");
    let s = f.manager.add_workspace(f.root.join("files").to_string_lossy().into(), "notes".into(), false, true).unwrap();
    let s = f.manager.connect_workspace(s.workspaces[0].id.clone(), None).unwrap();
    f.manager.workspace_setting(s.workspaces[0].id.clone(), "remove".into()).unwrap();
    assert!(f.manager.snapshot().workspaces.is_empty());
    assert!(f.manager.snapshot().bindings.is_empty());
    assert_eq!(f.read("keep.md"), b"keep");
    assert!(f.files.lock().unwrap().contains_key("remote.md"));
}

#[test]
fn offline_mode_and_quick_off_on_invalidate_an_inflight_binding() {
    let f = Fixture::new();
    let b = f.binding(); f.prepare_binding(&b);
    let session = f.manager.token().unwrap();
    let guard = f.manager.0.sync_lock.lock().unwrap();
    f.manager.set_online(false).unwrap();
    assert!(f.manager.require_binding(&session, &b).is_err());
    f.manager.set_online(true).unwrap();
    assert!(f.manager.require_binding(&session, &b).is_err());
    drop(guard);
}

#[test]
fn legacy_bindings_migrate_without_changing_their_pause_choice_or_deleting_files() {
    let f = Fixture::new(); let mut b = f.binding(); b.paused = true;
    f.prepare_binding(&b); f.manager.persist_bindings().unwrap();
    let s = CloudManager::new(f.root.join("state")).unwrap().snapshot();
    assert_eq!(s.workspaces.len(), 1); assert!(!s.workspaces[0].sync_enabled);
    assert_eq!(s.workspaces[0].remote_id.as_deref(), Some("10"));
    assert!(!s.online);
}

#[test]
fn lost_remote_create_response_is_recovered_without_repeating_post() {
    let f = Fixture::new();
    let s = f.manager.add_workspace(f.root.join("files").to_string_lossy().into(), "notes".into(), false, true).unwrap();
    let id = s.workspaces[0].id.clone();
    f.lose_create_response.store(true, Ordering::SeqCst);
    assert!(f.manager.connect_workspace(id.clone(), None).is_err());
    assert!(f.manager.snapshot().workspaces[0].creation_pending);
    f.manager.connect_pending();
    assert_eq!(f.creates.load(Ordering::SeqCst), 1);
    let s = f.manager.connect_workspace(id, None).unwrap();
    assert_eq!(s.bindings.len(), 1);
    assert_eq!(f.creates.load(Ordering::SeqCst), 1);
    assert!(s.workspaces[0].error.is_none());
}

#[test]
fn same_name_cloud_workspace_requires_explicit_selection_before_linking() {
    let f = Fixture::new();
    f.workspace_names.lock().unwrap().insert("10".into(), "notes".into());
    let s = f.manager.add_workspace(f.root.join("files").to_string_lossy().into(), "notes".into(), false, true).unwrap();
    let id = s.workspaces[0].id.clone();
    assert!(f.manager.connect_workspace(id.clone(), None).is_err());
    assert!(f.manager.snapshot().bindings.is_empty());
    f.manager.connect_workspace(id, Some("10".into())).unwrap();
    assert_eq!(f.creates.load(Ordering::SeqCst), 0);
}

#[test]
fn local_workspace_is_kept_when_remote_binding_rejects_a_private_state_directory() {
    let f = Fixture::new();
    fs::create_dir_all(f.root.join("state")).unwrap();
    let s = f.manager.add_workspace(f.root.join("state").to_string_lossy().into(), "local".into(), false, true).unwrap();
    assert_eq!(s.workspaces.len(), 1);
    assert!(f.manager.connect_workspace(s.workspaces[0].id.clone(), None).is_err());
    assert_eq!(f.manager.snapshot().workspaces.len(), 1);
    assert!(f.manager.snapshot().bindings.is_empty());
}

#[test]
fn explicit_workspace_sync_does_not_transfer_another_workspaces_files() {
    let f = Fixture::new();
    let other = f.root.join("other");
    fs::create_dir_all(&other).unwrap();
    fs::write(f.root.join("files/first.md"), "first").unwrap();
    fs::write(other.join("second.md"), "second").unwrap();
    let first = f.manager.add_workspace(f.root.join("files").to_string_lossy().into(), "first".into(), false, true).unwrap().workspaces[0].clone();
    f.manager.add_workspace(other.to_string_lossy().into(), "second".into(), false, true).unwrap();
    let a = f.binding(); let mut b = a.clone();
    b.id = "20".into(); b.root = fs::canonicalize(&other).unwrap().to_string_lossy().into();
    f.manager.0.state.lock().unwrap().bindings = vec![a, b];
    f.manager.sync_workspace(first.id).unwrap();
    assert!(f.files.lock().unwrap().contains_key("first.md"));
    assert!(!f.files.lock().unwrap().contains_key("second.md"));
    assert_eq!(fs::read(other.join("second.md")).unwrap(), b"second");
}

#[test]
fn changing_a_cloud_workspace_location_preserves_old_files_and_downloads_into_its_own_folder() {
    let f = Fixture::new();
    f.workspace_names.lock().unwrap().insert("10".into(), "TF001".into());
    let old_root = f.root.join("files");
    fs::write(old_root.join("test.txt"), b"preserved cloud content").unwrap();
    let first = f.manager.add_workspace(old_root.to_string_lossy().into(), "TF001".into(), false, true).unwrap();
    let old_id = first.workspaces[0].id.clone();
    f.manager.connect_workspace(old_id.clone(), Some("10".into())).unwrap();
    f.manager.sync_workspace(old_id.clone()).unwrap();
    let saved = f.manager.add_workspace(old_root.to_string_lossy().into(), "TF001".into(), true, false).unwrap();
    let new_id = saved.workspaces.iter().find(|w| w.id != old_id).unwrap().id.clone();
    f.manager.binding_action("10".into(), "detach".into()).unwrap();
    f.manager.connect_workspace(new_id.clone(), Some("10".into())).unwrap();
    let linked = f.manager.snapshot();
    assert_eq!(linked.bindings.len(), 1);
    assert!(linked.bindings[0].baseline.is_empty());
    assert!(!linked.workspaces.iter().find(|w| w.id == old_id).unwrap().sync_enabled);
    f.manager.sync_workspace(new_id).unwrap();
    assert_eq!(fs::read(old_root.join("test.txt")).unwrap(), b"preserved cloud content");
    assert_eq!(fs::read(old_root.join("TF001").join("test.txt")).unwrap(), b"preserved cloud content");
    assert_eq!(f.files.lock().unwrap()["test.txt"].0, b"preserved cloud content");
}

#[test]
fn explicit_cloud_target_enables_a_prepared_local_folder_without_creating_an_alias_workspace() {
    let f = Fixture::new();
    f.workspace_names.lock().unwrap().insert("10".into(), "TF001".into());
    let root = f.root.join("files").to_string_lossy().to_string();
    let prepared = f.manager.add_workspace(root, "My local alias".into(), false, false).unwrap();
    let id = prepared.workspaces[0].id.clone();
    f.manager.connect_pending();
    assert_eq!(f.creates.load(Ordering::SeqCst), 0);
    let connected = f.manager.connect_workspace(id.clone(), Some("10".into())).unwrap();
    assert!(connected.workspaces[0].sync_enabled);
    assert_eq!(connected.workspaces[0].remote_id.as_deref(), Some("10"));
    assert_eq!(connected.bindings.len(), 1);
    f.manager.binding_action("10".into(), "pause".into()).unwrap();
    let resumed = f.manager.connect_workspace(id, Some("10".into())).unwrap();
    assert!(!resumed.bindings[0].paused);
    f.manager.connect_pending();
    assert_eq!(f.creates.load(Ordering::SeqCst), 0);
}

#[test]
fn binary_task_transfer_roundtrip_readonly_and_size_boundary(){
 let mut f=Fixture::new();
 let origin=f.manager.0.docs_url.clone();
 Arc::get_mut(&mut f.manager.0).unwrap().cloud_url=origin;
 let path="/workspaces/10/file?path=binary.bin".to_string();
 let bytes=vec![7;33_554_433];
 let receipt=f.manager.task_transfer("PUT".into(),path.clone(),bytes.clone(),"*".into()).unwrap();
 assert!(serde_json::from_slice::<Value>(&receipt).unwrap()["etag"].is_string());
 assert_eq!(f.manager.task_transfer("GET".into(),path.clone(),vec![],String::new()).unwrap(),bytes);
 f.read_only.store(true,Ordering::SeqCst);
 let err=f.manager.task_transfer("PUT".into(),path.clone(),vec![1],"*".into()).unwrap_err();assert_eq!(err.status,403);
 assert!(f.manager.task_transfer("PUT".into(),path,vec![0;50_000_001],"*".into()).is_err());
 f.manager.logout().unwrap();assert!(f.manager.task_transfer("GET".into(),"/workspaces/10/file?path=binary.bin".into(),vec![],String::new()).is_err());
}


// Exercise the actual token exchange with synthetic loopback responses.
fn refresh_server(f: &mut Fixture, response: Option<(&str, &str)>) -> Arc<std::sync::atomic::AtomicUsize> {
 let listener=TcpListener::bind("127.0.0.1:0").unwrap();
 Arc::get_mut(&mut f.manager.0).unwrap().cloud_url=format!("http://{}",listener.local_addr().unwrap());
 listener.set_nonblocking(true).unwrap();
 f.manager.0.state.lock().unwrap().session.as_mut().unwrap().expires_at=0;
 let calls=Arc::new(std::sync::atomic::AtomicUsize::new(0));let count=calls.clone();let done=f.stop.clone();
 let reply=response.map(|(status,body)|(status.to_string(),body.to_string()));
 std::thread::spawn(move||{
  while !done.load(Ordering::SeqCst){
   let (mut socket,_)=match listener.accept(){Ok(s)=>s,Err(_)=>{std::thread::sleep(Duration::from_millis(2));continue}};
   socket.set_nonblocking(false).unwrap();socket.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
   let mut reader=BufReader::new(&mut socket);let mut line=String::new();reader.read_line(&mut line).unwrap();assert!(line.starts_with("POST /oauth/token "));
   let mut length=0;loop{line.clear();reader.read_line(&mut line).unwrap();if line=="\r\n"{break}if let Some((name,value))=line.split_once(':'){if name.eq_ignore_ascii_case("content-length"){length=value.trim().parse().unwrap()}}}
   let mut body=vec![0;length];reader.read_exact(&mut body).unwrap();drop(reader);count.fetch_add(1,Ordering::SeqCst);
   if let Some((status,body))=&reply{let head=format!("HTTP/1.1 {status} Fixture\r\nConnection: close\r\nContent-Length: {}\r\nContent-Type: application/json\r\n\r\n",body.len());let _=socket.write_all(head.as_bytes());let _=socket.write_all(body.as_bytes());}
  }
 });calls
}

#[test]
fn refresh_lost_response_is_not_replayed_even_after_restart_and_keeps_files() {
 let mut f=Fixture::new();f.remote("local.md",b"local work");fs::write(f.root.join("files/local.md"),b"draft").unwrap();
 let calls=refresh_server(&mut f,None);
 assert!(f.manager.token().err().unwrap().contains("重新登录"));
 assert!(f.manager.snapshot().reauthentication_required);
 f.manager.0.state.lock().unwrap().error=None;
 assert!(f.manager.snapshot().reauthentication_required);
 for _ in 0..3{assert!(f.manager.token().is_err())}
 assert_eq!(calls.load(Ordering::SeqCst),1);
 let reopened=CloudManager::new(f.root.join("state")).unwrap();assert!(reopened.snapshot().reauthentication_required);assert!(reopened.token().is_err());
 assert_eq!(fs::read(f.root.join("files/local.md")).unwrap(),b"draft");
 assert_eq!(calls.load(Ordering::SeqCst),1);
}

#[test]
fn refresh_replay_error_offers_login_and_does_not_repeat_refresh() {
 let mut f=Fixture::new();let calls=refresh_server(&mut f,Some(("400",r#"{"error":"invalid_grant","error_description":"检测到刷新令牌重放，该登录会话已撤销"}"#)));
 let error=f.manager.token().err().unwrap();assert!(error.contains("重新登录"));assert!(error.contains("重放"));assert!(f.manager.snapshot().reauthentication_required);
 assert!(f.manager.token().is_err());assert_eq!(calls.load(Ordering::SeqCst),1);
}

#[test]
fn concurrent_refresh_uses_one_rotation_and_persists_replacement() {
 let mut f=Fixture::new();let calls=refresh_server(&mut f,Some(("200",r#"{"access_token":"fixture-next","refresh_token":"yrt_fixture_next","expires_in":900}"#)));
 let threads=(0..8).map(|_|{let manager=f.manager.clone();std::thread::spawn(move||manager.token().is_ok())}).collect::<Vec<_>>();
 for thread in threads{assert!(thread.join().unwrap())}
 assert_eq!(calls.load(Ordering::SeqCst),1);assert!(!f.manager.snapshot().reauthentication_required);
 let reopened=CloudManager::new(f.root.join("state")).unwrap();assert!(!reopened.snapshot().reauthentication_required);assert_eq!(reopened.token().unwrap().access_token,"fixture-next");
}

#[test]
fn refresh_connect_failure_remains_retryable_and_does_not_require_login() {
 let mut f=Fixture::new();let listener=TcpListener::bind("127.0.0.1:0").unwrap();let url=format!("http://{}",listener.local_addr().unwrap());drop(listener);
 Arc::get_mut(&mut f.manager.0).unwrap().cloud_url=url;f.manager.0.state.lock().unwrap().session.as_mut().unwrap().expires_at=0;
 for _ in 0..2{assert!(f.manager.token().err().unwrap().contains("稍后重试"));assert!(!f.manager.snapshot().reauthentication_required);}
 let session:Session=serde_json::from_slice(&credentials::load(&f.root.join("state/session.dat")).unwrap().unwrap()).unwrap();assert!(!session.refresh_pending);
}

#[test]
fn fresh_login_recovers_an_unconfirmed_refresh_and_preserves_local_files() {
    let mut f = Fixture::new();
    fs::write(f.root.join("files/draft.md"), b"draft kept").unwrap();
    let calls = refresh_server(&mut f, None);
    assert!(f.manager.token().is_err());
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    Arc::get_mut(&mut f.manager.0).unwrap().cloud_url = format!("http://{}", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        let (mut socket, _) = listener.accept().unwrap();
        socket.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
        let mut reader = BufReader::new(&mut socket);
        let mut line = String::new();
        reader.read_line(&mut line).unwrap();
        assert!(line.starts_with("GET /v1/documents/me "));
        loop { line.clear(); reader.read_line(&mut line).unwrap(); if line == "\r\n" { break; } }
        drop(reader);
        let body = r#"{"subject":"u_test","email":"fixture@example.invalid"}"#;
        write!(socket, "HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{}", body.len(), body).unwrap();
    });
    let snapshot = f.manager.commit_login(&json!({"access_token":"fixture-login","refresh_token":"yrt_new_login","expires_in":900}), 0).unwrap();
    assert!(!snapshot.reauthentication_required);
    assert_eq!(f.manager.token().unwrap().access_token, "fixture-login");
    let reopened = CloudManager::new(f.root.join("state")).unwrap();
    assert!(!reopened.snapshot().reauthentication_required);
    assert_eq!(fs::read(f.root.join("files/draft.md")).unwrap(), b"draft kept");
    assert_eq!(calls.load(Ordering::SeqCst), 1);
}
