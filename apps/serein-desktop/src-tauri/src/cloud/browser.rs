use super::*;
use std::{
    io::{BufRead, BufReader, Write},
    net::TcpListener,
    time::Instant,
};

impl CloudManager {
    // Same loopback Authorization Code + PKCE flow as Swarm. The callback is
    // client-specific; neither Cloud browser cookies nor tokens enter the UI.
    pub fn browser_login(&self) -> Result<String, String> {self.browser_login_start().map(|v|v.0)}
    pub fn browser_login_start(&self)->Result<(String,u64),String>{
        self.cancel_all_login()?;
        self.0.state.lock().unwrap().login_error = None;
        let generation = self.0.generation.load(Ordering::SeqCst);
        let listener = TcpListener::bind("127.0.0.1:43824")
            .map_err(|_| "无法监听本机登录回调端口 43824，请关闭占用程序后重试，或使用邮箱登录")?;
        listener
            .set_nonblocking(true)
            .map_err(|_| "无法初始化本机登录回调")?;
        let verifier = random(64)?;
        let state = random(32)?;
        let mut url = reqwest::Url::parse(&format!("{}/oauth/authorize", self.0.cloud_url))
            .map_err(|_| "登录地址无效")?;
        url.query_pairs_mut().extend_pairs([
            ("response_type", "code"),
            ("client_id", self.oauth_client()),
            ("redirect_uri", self.oauth_redirect()),
            ("scope", "openid profile offline_access"),
            ("state", &state),
            (
                "code_challenge",
                &URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes())),
            ),
            ("code_challenge_method", "S256"),
        ]);
        let binding=self.authorization_key()?;
        if !binding.is_empty(){url.query_pairs_mut().append_pair("dpop_jkt",&binding);}
        let callback_path=reqwest::Url::parse(self.oauth_redirect()).map_err(|_|"登录回调地址无效")?.path().to_string()+"?";
        let manager = self.clone();
        std::thread::spawn(move || {
            let deadline = Instant::now() + Duration::from_secs(900);
            while Instant::now() < deadline
                && manager.0.generation.load(Ordering::SeqCst) == generation
            {
                let (mut stream, _) = match listener.accept() {
                    Ok(s) => s,
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        std::thread::sleep(Duration::from_millis(50));
                        continue;
                    }
                    Err(_) => break,
                };
                let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
                let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
                let mut line = String::new();
                let parsed = (|| {
                    let mut reader = BufReader::new((&mut stream).take(8193));
                    reader.read_line(&mut line).map_err(|_| ())?;
                    let parts: Vec<_> = line.split_whitespace().collect();
                    if parts.len() != 3
                        || parts[0] != "GET"
                        || !parts[1].starts_with(&callback_path)
                        || parts[1].len() > 4096
                    {
                        return Err(());
                    }
                    let mut host = String::new();
                    let mut size = line.len();
                    loop {
                        let mut header = String::new();
                        let n = reader.read_line(&mut header).map_err(|_| ())?;
                        size += n;
                        if size > 8192 || n == 0 {
                            return Err(());
                        }
                        if header == "\r\n" {
                            break;
                        }
                        if let Some((name, value)) = header.split_once(':') {
                            if name.eq_ignore_ascii_case("Host") {
                                if !host.is_empty() {
                                    return Err(());
                                }
                                host = value.trim().into();
                            }
                        }
                    }
                    if host != "127.0.0.1:43824" {
                        return Err(());
                    }
                    let url = reqwest::Url::parse(&format!("http://127.0.0.1:43824{}", parts[1]))
                        .map_err(|_| ())?;
                    let values = url.query_pairs().collect::<Vec<_>>();
                    if values.iter().filter(|(k, _)| k == "state").count() != 1
                        || values
                            .iter()
                            .find(|(k, _)| k == "state")
                            .map(|(_, v)| v.as_ref())
                            != Some(state.as_str())
                    {
                        return Err(());
                    }
                    if values.iter().any(|(k, _)| k == "error") {
                        return Ok(None);
                    }
                    if values.iter().filter(|(k, _)| k == "code").count() != 1 {
                        return Err(());
                    }
                    Ok(Some(
                        values
                            .iter()
                            .find(|(k, _)| k == "code")
                            .map(|(_, v)| v.to_string())
                            .filter(|v| !v.is_empty() && v.len() <= 1024)
                            .ok_or(())?,
                    ))
                })();
                match parsed {
                    Err(()) => {
                        let _=stream.write_all(b"HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
                        continue;
                    }
                    Ok(code) => {
                        let result = if let Some(code) = code {
                            let _guard = manager.0.sync_lock.lock().unwrap();
                            if manager.0.generation.load(Ordering::SeqCst) != generation {
                                Err("本次登录已取消".into())
                            } else {
                                manager
                                    .exchange(&[
                                        ("grant_type", "authorization_code"),
                                        ("client_id", manager.oauth_client()),
                                        ("redirect_uri", manager.oauth_redirect()),
                                        ("code_verifier", &verifier),
                                        ("code", &code),
                                    ])
                                    .and_then(|tokens| manager.commit_login(&tokens, generation))
                                    .map(|_| ())
                            }
                        } else {
                            Err("浏览器授权已取消，请返回 Serein 重新登录".into())
                        };
                        // Fixed text only: no callback parameters, account or credentials.
                        let reply = browser_response(result.is_ok());
                        let _ = stream.write_all(reply.as_bytes());
                        if let Err(error) = result {
                            let mut s = manager.0.state.lock().unwrap();
                            if manager.0.generation.load(Ordering::SeqCst) == generation {
                                s.login_error = Some(error);
                            }
                        }
                        return;
                    }
                }
            }
            let mut s = manager.0.state.lock().unwrap();
            if manager.0.generation.load(Ordering::SeqCst) == generation {
                s.login_error = Some("浏览器登录已超时，请重新登录".into());
            }
        });
        Ok((url.into(),generation))
    }
}

pub(super) fn browser_response(success: bool) -> String {
    let (title, class, message) = if success {
        (
            "已返回 Serein",
            "success",
            "登录成功。可以关闭此页面，返回 Serein 继续使用。",
        )
    } else {
        (
            "登录未完成",
            "error",
            "请返回 Serein 查看具体状态并重新登录。本地写作仍可继续使用。",
        )
    };
    // Ported from Swarm's _sendBrowserResponse; only fixed product copy changes.
    let body = format!(
        r#"<!doctype html><html lang=zh-CN><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>{title}</title><style>:root{{color-scheme:light}}*{{box-sizing:border-box}}body{{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:#f6f7f5;color:#171917;font:15px/1.65 system-ui,-apple-system,'Segoe UI',sans-serif}}.card{{width:min(100%,520px);padding:36px;border:1px solid #dfe3de;border-radius:18px;background:#fff;box-shadow:0 28px 80px rgba(24,31,24,.1)}}.brand{{font-weight:600}}.state{{display:inline-flex;margin-top:28px;padding:5px 9px;border-radius:999px;font-size:12px}}.success{{background:#eef6d2;color:#405219}}.error{{background:#fff0ee;color:#8c2e28}}h1{{margin:14px 0 8px;font-size:28px;line-height:1.25}}p{{margin:0;color:#676d67}}</style></head><body><main class=card><div class=brand>YSerein Cloud</div><span class="state {class}">{title}</span><h1>{title}</h1><p>{message}</p></main></body></html>"#
    );
    format!("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Disposition: inline\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nContent-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{}",body.len(),body)
}
