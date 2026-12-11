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

    pub fn vars(&self) -> Result<HashMap<String, String>, String> {
        let mtime = std::fs::metadata(&self.path).and_then(|m| m.modified()).ok();
        let mut c = self.cached.lock().unwrap();
        if c.0 != mtime || mtime.is_none() {
            let mut vars = HashMap::new();
            if mtime.is_some() {
                for item in dotenvy::from_path_iter(&self.path).map_err(|e| format!(".env: {e}"))? {
                    let (k, v) = item.map_err(|e| format!(".env: {e}"))?;
                    vars.insert(k, v);
                }
            }
            *c = (mtime, vars);
        }
        Ok(c.1.clone())
    }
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

/// Short-lived GET cache keyed on the request *before* secret substitution.
#[derive(Default)]
pub struct Cache(Mutex<HashMap<String, (Instant, Response)>>);

impl Cache {
    fn key(r: &Request) -> String {
        let mut h: Vec<_> = r.headers.iter().collect();
        h.sort();
        format!("{} {} {:?}", r.method, r.url, h)
    }
    fn get(&self, key: &str, ttl: Duration) -> Option<Response> {
        let c = self.0.lock().unwrap();
        c.get(key).filter(|(at, _)| at.elapsed() < ttl).map(|(_, r)| r.clone())
    }
    fn put(&self, key: String, r: Response) {
        let mut c = self.0.lock().unwrap();
        c.retain(|_, (at, _)| at.elapsed() < Duration::from_secs(600));
        c.insert(key, (Instant::now(), r));
    }
}

/// Only http(s), and secrets from .env travel only over https.
fn check_scheme(url: &str, secrets: bool) -> Result<(), String> {
    if url.starts_with("http://") && secrets {
        return Err("env: secrets are only sent to https URLs".into());
    }
    if url.starts_with("https://") || url.starts_with("http://") {
        Ok(())
    } else {
        Err("only http(s) URLs are allowed".into())
    }
}

fn perform(req: &Request, vars: &HashMap<String, String>) -> Result<Response, String> {
    let url = substitute(&req.url, vars)?;
    let secrets = std::iter::once(&req.url).chain(req.headers.values()).any(|s| s.contains("env:"));
    check_scheme(&url, secrets)?;
    let mut r = ureq::request(&req.method.to_uppercase(), &url).timeout(Duration::from_secs(15));
    for (k, v) in &req.headers {
        r = r.set(k, &substitute(v, vars)?);
    }
    let result = match &req.body {
        Some(b) => r.send_string(b),
        None => r.call(),
    };
    let resp = match result {
        Ok(resp) => resp,
        Err(ureq::Error::Status(_, resp)) => resp, // non-2xx: let the widget see status + body
        Err(e) => return Err(e.to_string()),
    };
    let status = resp.status();
    let body = resp.into_string().map_err(|e| e.to_string())?;
    Ok(Response { status, body })
}

#[tauri::command]
pub async fn http_request(
    env: tauri::State<'_, EnvFile>,
    cache: tauri::State<'_, Cache>,
    request: Request,
) -> Result<Response, String> {
    let vars = env.vars()?;
    let ttl = Duration::from_secs(request.cache_sec.unwrap_or(10));
    let cacheable = request.method.eq_ignore_ascii_case("GET") && !ttl.is_zero();
    let key = Cache::key(&request);
    if cacheable {
        if let Some(hit) = cache.get(&key, ttl) {
            return Ok(hit);
        }
    }
    let req = request.clone();
    let resp =
        tauri::async_runtime::spawn_blocking(move || perform(&req, &vars)).await.map_err(|e| e.to_string())??;
    if cacheable && resp.status < 400 {
        cache.put(key, resp.clone());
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
        assert_eq!(
            substitute("https://x.dev/?k=env:GITHUB_TOKEN&a=1", &vars()).unwrap(),
            "https://x.dev/?k=abc123&a=1"
        );
        assert_eq!(substitute("no placeholders", &vars()).unwrap(), "no placeholders");
    }

    #[test]
    fn secrets_only_go_over_https() {
        assert!(check_scheme("https://api.x.dev", true).is_ok());
        assert!(check_scheme("http://localhost:8080", false).is_ok());
        assert_eq!(check_scheme("http://api.x.dev", true).unwrap_err(), "env: secrets are only sent to https URLs");
        assert!(check_scheme("file:///etc/passwd", false).is_err());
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
        c.put(key.clone(), Response { status: 200, body: "x".into() });
        assert!(c.get(&key, Duration::from_secs(10)).is_some());
        assert!(c.get(&key, Duration::ZERO).is_none());
    }
}
