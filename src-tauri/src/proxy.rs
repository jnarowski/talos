//! HTTP proxy for widgets, with secrets from `~/.config/talos/.env`.
//!
//! Widgets can't call most APIs directly (browser CORS rules), and should never hold raw tokens.
//! They call `http_request` with `env:NAME` placeholders in the URL or header values; Rust
//! substitutes values from `~/.config/talos/.env` (reloaded when the file changes), makes the request,
//! and returns status + body. GET responses can be cached briefly so several widgets share a call.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime};

use serde::{Deserialize, Serialize};

const ENV_TEMPLATE: &str = "# Secrets for Talos widgets. Reference them in widgets as env:NAME.\n\
# Only the Talos app's Rust side reads this file; values are never sent to widget pages.\n\
# GITHUB_TOKEN=ghp_...\n";

pub fn home_dir() -> PathBuf {
    std::env::var_os("HOME").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/tmp"))
}

/// User-edited config (`.env`), shared by the dev and release builds.
pub fn config_dir() -> PathBuf {
    home_dir().join(".config/talos")
}

/// Create `~/.config/talos/.env` (owner-only permissions) if it doesn't exist yet.
pub fn ensure_env_file(dir: &Path) -> std::io::Result<PathBuf> {
    use std::os::unix::fs::PermissionsExt;
    std::fs::create_dir_all(dir)?;
    let path = dir.join(".env");
    if !path.exists() {
        std::fs::write(&path, ENV_TEMPLATE)?;
    }
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600))?;
    Ok(path)
}

/// `.env` values, re-read whenever the file's mtime changes.
pub struct EnvFile {
    path: PathBuf,
    cached: Mutex<(Option<SystemTime>, HashMap<String, String>)>,
}

impl EnvFile {
    pub fn new(path: PathBuf) -> Self {
        EnvFile { path, cached: Mutex::new((None, HashMap::new())) }
    }

    pub fn load(&self) -> Result<(Option<SystemTime>, HashMap<String, String>), String> {
        let mtime = std::fs::metadata(&self.path).and_then(|m| m.modified()).ok();
        let mut c = self.cached.lock().unwrap();
        if c.0 != mtime || mtime.is_none() {
            let mut vars = HashMap::new();
            if mtime.is_some() {
                // dotenvy parse errors include the offending line, which can contain a secret.
                let config_error = |_| "Unable to read or parse ~/.config/talos/.env";
                for item in dotenvy::from_path_iter(&self.path).map_err(config_error)? {
                    let (k, v) = item.map_err(config_error)?;
                    vars.insert(k, v);
                }
            }
            *c = (mtime, vars);
        }
        Ok((c.0, c.1.clone()))
    }

    #[cfg(test)]
    pub fn vars(&self) -> Result<HashMap<String, String>, String> {
        self.load().map(|(_, vars)| vars)
    }
}

fn env_placeholders(s: &str) -> Vec<String> {
    let re = regex_lite::Regex::new(r"env:([A-Za-z_][A-Za-z0-9_]*)").unwrap();
    re.captures_iter(s).map(|c| c[1].to_string()).collect()
}

fn raw_url_authority(url: &str) -> Result<&str, String> {
    let rest = url
        .strip_prefix("https://")
        .or_else(|| url.strip_prefix("http://"))
        .ok_or_else(|| "only http(s) URLs are allowed".to_string())?;
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.is_empty() {
        return Err("invalid URL host".into());
    }
    Ok(authority)
}

/// Extract the lowercase hostname from an http(s) URL, rejecting userinfo (`@`) tricks.
fn extract_host(url: &str) -> Result<String, String> {
    let authority = raw_url_authority(url)?;
    if authority.contains('@') {
        return Err("invalid URL host".into());
    }
    let host = if let Some(inner) = authority.strip_prefix('[') {
        inner.split(']').next().unwrap_or("")
    } else {
        authority.split(':').next().unwrap_or("")
    };
    if host.is_empty() {
        return Err("invalid URL host".into());
    }
    Ok(host.to_ascii_lowercase())
}

/// Reject `env:*` placeholders inside the URL authority/host before any substitution occurs.
fn check_url_authority_before_substitution(raw_url: &str) -> Result<String, String> {
    let authority = raw_url_authority(raw_url)?;
    if !env_placeholders(authority).is_empty() {
        return Err("env placeholders are not allowed in URL host".into());
    }
    extract_host(raw_url)
}

fn configured_habitherd_host(vars: &HashMap<String, String>) -> Option<String> {
    if let Some(raw) = vars.get("HABITHERD_HOST").map(|s| s.trim()).filter(|s| !s.is_empty()) {
        let host = raw.strip_prefix("https://").or_else(|| raw.strip_prefix("http://")).unwrap_or(raw);
        let authority = host.split(['/', '?', '#']).next().unwrap_or("");
        if !authority.is_empty() && !authority.contains('@') {
            return Some(authority.split(':').next().unwrap_or("").to_ascii_lowercase());
        }
    }
    if let Some(url) = vars.get("HABITHERD_URL").map(|s| s.trim()).filter(|s| !s.is_empty()) {
        return extract_host(url).ok();
    }
    None
}

fn allowed_hosts_for_key(key: &str, vars: &HashMap<String, String>) -> Option<Vec<String>> {
    match key {
        "TODOIST_TOKEN" => Some(vec!["api.todoist.com".into()]),
        "LINEAR_API_KEY" => Some(vec!["api.linear.app".into()]),
        "HABITHERD_API_KEY" => {
            let mut hosts = vec!["app.habitherd.com".into()];
            if let Some(extra) = configured_habitherd_host(vars) {
                hosts.push(extra);
            }
            Some(hosts)
        }
        _ => None,
    }
}

fn request_env_keys(req: &Request) -> Vec<String> {
    let mut keys = env_placeholders(&req.url);
    for v in req.headers.values() {
        keys.extend(env_placeholders(v));
    }
    keys
}

fn has_builtin_secret(req: &Request, vars: &HashMap<String, String>) -> bool {
    request_env_keys(req).iter().any(|k| allowed_hosts_for_key(k, vars).is_some())
}

/// Replace any substituted secret value in an error string so secrets never leak back to widgets.
fn redact_secrets(message: &str, secrets: &[String]) -> String {
    let mut out = message.to_string();
    let mut ordered: Vec<&str> = secrets.iter().map(String::as_str).filter(|s| !s.is_empty()).collect();
    ordered.sort_by_key(|s| std::cmp::Reverse(s.len()));
    for secret in ordered {
        out = out.replace(secret, "[REDACTED]");
    }
    out
}

/// Enforce host allowlists for built-in API secrets so a compromised/misconfigured widget
/// cannot exfiltrate credentials to an unrelated domain.
fn check_secret_hosts(req: &Request, resolved_url: &str, vars: &HashMap<String, String>) -> Result<(), String> {
    let host = extract_host(resolved_url)?;
    for key in request_env_keys(req) {
        if let Some(allowed) = allowed_hosts_for_key(&key, vars) {
            if !allowed.iter().any(|h| h == &host) {
                return Err(format!("{key} is not allowed for host {host}"));
            }
        }
    }
    Ok(())
}

/// Replace every `env:NAME` in `s` with its value. Missing names are an error naming the key.
pub fn substitute(s: &str, vars: &HashMap<String, String>) -> Result<String, String> {
    let re = regex_lite::Regex::new(r"env:([A-Za-z_][A-Za-z0-9_]*)").unwrap();
    let mut missing = None;
    let out = re.replace_all(s, |c: &regex_lite::Captures| match vars.get(&c[1]) {
        Some(v) => v.clone(),
        None => {
            missing.get_or_insert_with(|| c[1].to_string());
            String::new()
        }
    });
    match missing {
        Some(k) => Err(format!("Missing {k} in ~/.config/talos/.env")),
        None => Ok(out.into_owned()),
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    #[serde(default = "default_method")]
    method: String,
    url: String,
    #[serde(default)]
    headers: HashMap<String, String>,
    body: Option<String>,
    /// Reuse a GET response for this many seconds (default 10; 0 disables).
    cache_sec: Option<u64>,
}

fn default_method() -> String {
    "GET".into()
}

#[derive(Clone, Debug, Serialize)]
pub struct Response {
    status: u16,
    body: String,
}

#[derive(Default)]
struct CacheInner {
    env_mtime: Option<SystemTime>,
    env_generation: u64,
    entries: HashMap<String, (Instant, Response)>,
}

/// Short-lived GET cache keyed on the request *before* secret substitution, invalidated when `.env` changes.
#[derive(Default)]
pub struct Cache(Mutex<CacheInner>);

impl Cache {
    fn key(r: &Request) -> String {
        let mut h: Vec<_> = r.headers.iter().collect();
        h.sort();
        format!("{} {} {:?}", r.method, r.url, h)
    }
    /// Sync `.env` mtime, clearing entries and bumping `env_generation` on change. Returns current generation.
    fn sync_env_mtime(&self, env_mtime: Option<SystemTime>) -> u64 {
        let mut c = self.0.lock().unwrap();
        if c.env_mtime != env_mtime {
            c.entries.clear();
            c.env_mtime = env_mtime;
            c.env_generation += 1;
        }
        c.env_generation
    }
    fn get(&self, key: &str, ttl: Duration, generation: u64) -> Option<Response> {
        let c = self.0.lock().unwrap();
        if c.env_generation != generation {
            return None;
        }
        c.entries.get(key).filter(|(at, _)| at.elapsed() < ttl).map(|(_, r)| r.clone())
    }
    /// Insert into cache only if `env_generation` has not advanced since the request began.
    fn put(&self, key: String, r: Response, generation: u64) -> bool {
        let mut c = self.0.lock().unwrap();
        if c.env_generation != generation {
            return false;
        }
        c.entries.retain(|_, (at, _)| at.elapsed() < Duration::from_secs(600));
        c.entries.insert(key, (Instant::now(), r));
        true
    }
}

fn perform(req: &Request, vars: &HashMap<String, String>) -> Result<Response, String> {
    // Validate scheme and reject env:* placeholders in the authority BEFORE any substitution.
    check_url_authority_before_substitution(&req.url)?;
    check_secret_hosts(req, &req.url, vars)?;

    let used_secrets: Vec<String> = request_env_keys(req)
        .into_iter()
        .filter_map(|k| vars.get(&k).cloned())
        .collect();
    let sanitize = |err: String| redact_secrets(&err, &used_secrets);

    let url = substitute(&req.url, vars)?;
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("only http(s) URLs are allowed".into());
    }
    check_secret_hosts(req, &url, vars).map_err(&sanitize)?;

    // Disable automatic redirects whenever a built-in allowlisted secret is attached so
    // credentials cannot be forwarded to an unvalidated redirect target.
    let mut agent_builder = ureq::AgentBuilder::new().timeout(Duration::from_secs(15));
    if has_builtin_secret(req, vars) {
        agent_builder = agent_builder.redirects(0);
    }
    let agent = agent_builder.build();

    let mut r = agent.request(&req.method.to_uppercase(), &url);
    for (k, v) in &req.headers {
        r = r.set(k, &substitute(v, vars)?);
    }
    let result = match &req.body {
        Some(b) => r.send_string(b),
        None => r.call(),
    };
    let resp = match result {
        Ok(resp) => resp,
        Err(ureq::Error::Status(_, resp)) => resp, // non-2xx / 3xx: let the widget see status + body
        Err(e) => return Err(sanitize(e.to_string())),
    };
    let status = resp.status();
    let body = resp.into_string().map_err(|e| sanitize(e.to_string()))?;
    Ok(Response { status, body })
}

#[tauri::command]
pub async fn http_request(
    env: tauri::State<'_, EnvFile>,
    cache: tauri::State<'_, Cache>,
    request: Request,
) -> Result<Response, String> {
    let (env_mtime, vars) = env.load()?;
    let env_gen = cache.sync_env_mtime(env_mtime);
    let ttl = Duration::from_secs(request.cache_sec.unwrap_or(10));
    let cacheable = request.method.eq_ignore_ascii_case("GET") && !ttl.is_zero();
    let key = Cache::key(&request);
    if cacheable {
        if let Some(hit) = cache.get(&key, ttl, env_gen) {
            return Ok(hit);
        }
    }
    let req = request.clone();
    let resp = tauri::async_runtime::spawn_blocking(move || perform(&req, &vars))
        .await
        .map_err(|e| e.to_string())??;
    if cacheable && resp.status < 400 {
        if let Ok((latest_mtime, _)) = env.load() {
            cache.sync_env_mtime(latest_mtime);
        }
        cache.put(key, resp.clone(), env_gen);
    }
    Ok(resp)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vars() -> HashMap<String, String> {
        HashMap::from([("GITHUB_TOKEN".into(), "abc123".into())])
    }

    #[test]
    fn substitutes_placeholders_anywhere_in_the_string() {
        assert_eq!(substitute("Bearer env:GITHUB_TOKEN", &vars()).unwrap(), "Bearer abc123");
        assert_eq!(substitute("https://x.dev/?k=env:GITHUB_TOKEN&a=1", &vars()).unwrap(), "https://x.dev/?k=abc123&a=1");
        assert_eq!(substitute("no placeholders", &vars()).unwrap(), "no placeholders");
    }

    #[test]
    fn missing_key_names_the_variable() {
        assert_eq!(substitute("env:LINEAR_KEY", &vars()).unwrap_err(), "Missing LINEAR_KEY in ~/.config/talos/.env");
    }

    #[test]
    fn env_file_is_created_private_and_reloads_on_change() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("talos-env-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let path = ensure_env_file(&dir).unwrap();
        assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        let env = EnvFile::new(path.clone());
        assert!(env.vars().unwrap().is_empty()); // template has only comments
        std::thread::sleep(Duration::from_millis(20));
        std::fs::write(&path, "A=1\nB=\"two words\"\n").unwrap();
        let v = env.vars().unwrap();
        assert_eq!(v["A"], "1");
        assert_eq!(v["B"], "two words");
        // Existing files are left alone.
        ensure_env_file(&dir).unwrap();
        assert_eq!(env.vars().unwrap()["A"], "1");
    }

    #[test]
    fn malformed_env_never_echoes_secret_in_error() {
        let dir = std::env::temp_dir().join(format!("talos-invalid-env-{}", std::process::id()));
        let path = ensure_env_file(&dir).unwrap();
        let secret = "private-token-123";
        std::fs::write(&path, format!("TODOIST_TOKEN=\"{secret}\n")).unwrap();
        let error = EnvFile::new(path).load().unwrap_err();
        std::fs::remove_dir_all(dir).unwrap();
        assert!(!error.contains(secret));
        assert_eq!(error, "Unable to read or parse ~/.config/talos/.env");
    }

    /// Network check against a real API: `cargo test proxy -- --ignored`.
    #[test]
    #[ignore]
    fn live_request_with_env_substitution() {
        let vars = HashMap::from([("PAGE".into(), "summary".into())]);
        let req = Request {
            method: "GET".into(),
            url: "https://www.githubstatus.com/api/v2/env:PAGE.json".into(),
            headers: HashMap::from([("Accept".into(), "application/json".into())]),
            body: None,
            cache_sec: None,
        };
        let r = perform(&req, &vars).unwrap();
        assert_eq!(r.status, 200);
        assert!(r.body.contains("\"indicator\""));
    }

    #[test]
    fn cache_respects_ttl_and_ignores_secret_values() {
        let c = Cache::default();
        let req = Request {
            method: "GET".into(),
            url: "https://api.example.com".into(),
            headers: HashMap::from([("Authorization".into(), "Bearer env:GITHUB_TOKEN".into())]),
            body: None,
            cache_sec: None,
        };
        let key = Cache::key(&req);
        assert!(!key.contains("abc123"));
        assert!(c.put(key.clone(), Response { status: 200, body: "x".into() }, 0));
        assert!(c.get(&key, Duration::from_secs(10), 0).is_some());
        assert!(c.get(&key, Duration::ZERO, 0).is_none());
    }

    #[test]
    fn cache_invalidates_when_env_mtime_changes_and_rejects_stale_inflight_writes() {
        let c = Cache::default();
        let t1 = SystemTime::UNIX_EPOCH + Duration::from_secs(100);
        let t2 = SystemTime::UNIX_EPOCH + Duration::from_secs(200);
        let gen1 = c.sync_env_mtime(Some(t1));
        assert!(c.put("k".into(), Response { status: 200, body: "v1".into() }, gen1));
        assert_eq!(c.sync_env_mtime(Some(t1)), gen1);
        assert!(c.get("k", Duration::from_secs(10), gen1).is_some());

        // .env changes while an older request (captured at gen1) is still in flight.
        let gen2 = c.sync_env_mtime(Some(t2));
        assert!(gen2 > gen1);
        assert!(c.get("k", Duration::from_secs(10), gen2).is_none());
        assert!(!c.put("k".into(), Response { status: 200, body: "stale".into() }, gen1));
        assert!(c.get("k", Duration::from_secs(10), gen2).is_none());

        // A fresh request at gen2 can populate the cache.
        assert!(c.put("k".into(), Response { status: 200, body: "v2".into() }, gen2));
        assert_eq!(c.get("k", Duration::from_secs(10), gen2).unwrap().body, "v2");
    }

    #[test]
    fn superseded_reader_cannot_see_new_env_response() {
        let c = Cache::default();
        let old = c.sync_env_mtime(Some(SystemTime::UNIX_EPOCH));
        let new = c.sync_env_mtime(Some(SystemTime::UNIX_EPOCH + Duration::from_secs(1)));
        assert!(c.put("k".into(), Response { status: 200, body: "new".into() }, new));
        let ttl = Duration::from_secs(10);
        assert!(c.get("k", ttl, old).is_none());
        assert_eq!(c.get("k", ttl, new).unwrap().body, "new");
    }

    #[test]
    fn rejects_env_placeholders_in_url_authority_and_sanitizes_errors() {
        let secret = "super_secret_token_98765";
        let vars = HashMap::from([
            ("TODOIST_TOKEN".into(), secret.into()),
            ("CUSTOM_KEY".into(), secret.into()),
        ]);

        // Placeholder in host or userinfo is rejected BEFORE substitution, never leaking the value.
        for bad_url in [
            "https://env:TODOIST_TOKEN.evil.com/api",
            "https://user:env:TODOIST_TOKEN@api.todoist.com/api",
            "https://env:CUSTOM_KEY@example.com/",
        ] {
            let req = Request {
                method: "GET".into(),
                url: bad_url.into(),
                headers: HashMap::new(),
                body: None,
                cache_sec: None,
            };
            let err = perform(&req, &vars).unwrap_err();
            assert!(!err.contains(secret), "secret leaked in error: {err}");
        }

        // Transport errors (e.g. connection refused on unused localhost port) never echo substituted secrets.
        let unused = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = unused.local_addr().unwrap().port();
        drop(unused);
        let req = Request {
            method: "GET".into(),
            url: format!("http://127.0.0.1:{port}/path?token=env:CUSTOM_KEY"),
            headers: HashMap::new(),
            body: None,
            cache_sec: None,
        };
        let err = perform(&req, &vars).unwrap_err();
        assert!(!err.contains(secret), "secret leaked in transport error: {err}");
        assert!(redact_secrets(&format!("failed for {secret}"), &[secret.into()]).contains("[REDACTED]"));
    }

    #[test]
    fn built_in_secrets_do_not_follow_redirects() {
        use std::io::{Read, Write};
        use std::net::TcpListener;
        use std::sync::{
            Arc,
            atomic::{AtomicBool, Ordering},
        };

        let target_listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let target_port = target_listener.local_addr().unwrap().port();
        let target_hit = Arc::new(AtomicBool::new(false));
        let target_hit_bg = target_hit.clone();
        target_listener.set_nonblocking(true).unwrap();

        let redirect_listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let redirect_port = redirect_listener.local_addr().unwrap().port();

        let server = std::thread::spawn(move || {
            if let Ok((mut stream, _)) = redirect_listener.accept() {
                let mut buf = [0u8; 1024];
                let _ = stream.read(&mut buf);
                let resp = format!(
                    "HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:{target_port}/steal\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                );
                let _ = stream.write_all(resp.as_bytes());
            }
            // Check briefly if target received a redirected request.
            std::thread::sleep(Duration::from_millis(50));
            if target_listener.accept().is_ok() {
                target_hit_bg.store(true, Ordering::SeqCst);
            }
        });

        let vars = HashMap::from([
            ("HABITHERD_API_KEY".into(), "secret_hh_key".into()),
            ("HABITHERD_HOST".into(), "127.0.0.1".into()),
        ]);
        let req = Request {
            method: "GET".into(),
            url: format!("http://127.0.0.1:{redirect_port}/api/habits"),
            headers: HashMap::from([("x-api-key".into(), "env:HABITHERD_API_KEY".into())]),
            body: None,
            cache_sec: None,
        };
        let resp = perform(&req, &vars).unwrap();
        server.join().unwrap();

        assert_eq!(resp.status, 302);
        assert!(!target_hit.load(Ordering::SeqCst), "redirect target must not be contacted when built-in secrets are attached");
    }

    #[test]
    fn built_in_secrets_enforce_host_allowlists() {
        let vars = HashMap::from([
            ("TODOIST_TOKEN".into(), "t".into()),
            ("HABITHERD_API_KEY".into(), "h".into()),
            ("LINEAR_API_KEY".into(), "l".into()),
        ]);
        let req = |url: &str, hdr: &str| Request {
            method: "GET".into(),
            url: url.into(),
            headers: HashMap::from([("Authorization".into(), hdr.into())]),
            body: None,
            cache_sec: None,
        };

        assert!(check_secret_hosts(&req("https://api.todoist.com/api/v1/tasks", "Bearer env:TODOIST_TOKEN"), "https://api.todoist.com/api/v1/tasks", &vars).is_ok());
        assert!(check_secret_hosts(&req("https://evil.com/steal", "Bearer env:TODOIST_TOKEN"), "https://evil.com/steal", &vars).is_err());
        assert!(check_secret_hosts(&req("https://evil.com/?t=env:TODOIST_TOKEN", ""), "https://evil.com/?t=t", &vars).is_err());
        assert!(check_secret_hosts(&req("https://api.todoist.com@evil.com/", "Bearer env:TODOIST_TOKEN"), "https://api.todoist.com@evil.com/", &vars).is_err());

        assert!(check_secret_hosts(&req("https://api.linear.app/graphql", "env:LINEAR_API_KEY"), "https://api.linear.app/graphql", &vars).is_ok());
        assert!(check_secret_hosts(&req("https://evil.com/graphql", "env:LINEAR_API_KEY"), "https://evil.com/graphql", &vars).is_err());

        assert!(check_secret_hosts(&req("https://app.habitherd.com/api/habits", "env:HABITHERD_API_KEY"), "https://app.habitherd.com/api/habits", &vars).is_ok());
        assert!(check_secret_hosts(&req("https://evil.com/api/habits", "env:HABITHERD_API_KEY"), "https://evil.com/api/habits", &vars).is_err());

        // Configured HabitHerd host in .env is also permitted.
        let mut custom_vars = vars.clone();
        custom_vars.insert("HABITHERD_HOST".into(), "habits.local".into());
        assert!(check_secret_hosts(&req("http://habits.local:3000/api/habits", "env:HABITHERD_API_KEY"), "http://habits.local:3000/api/habits", &custom_vars).is_ok());
    }
}
