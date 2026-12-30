//! File and web helpers for widgets: markdown/text file IO with conflict detection,
//! an "can this URL be embedded?" check, opening links in the default browser, and opening
//! Obsidian `[[wikilinks]]`.

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;

/// Widgets may only read/write plain-text note files.
const ALLOWED_EXT: &[&str] = &["md", "markdown", "txt"];

fn check_path(path: &str) -> Result<&Path, String> {
    let p = Path::new(path);
    if !p.is_absolute() {
        return Err("path must be absolute".into());
    }
    let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    if !ALLOWED_EXT.contains(&ext.as_str()) {
        return Err(format!("only {} files are allowed", ALLOWED_EXT.join("/")));
    }
    Ok(p)
}

fn mtime_ms(p: &Path) -> Result<u64, String> {
    let m = fs::metadata(p).and_then(|m| m.modified()).map_err(|e| e.to_string())?;
    Ok(m.duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0))
}

#[derive(Serialize)]
pub struct TextFile {
    content: String,
    mtime: u64,
}

#[tauri::command]
pub fn read_text_file(path: String) -> Result<TextFile, String> {
    let p = check_path(&path)?;
    let content = fs::read_to_string(p).map_err(|e| e.to_string())?;
    Ok(TextFile { content, mtime: mtime_ms(p)? })
}

/// Data files local Claude skills write for widgets, in `~/.config/talos/`. Fixed names, so
/// `.json` stays out of `ALLOWED_EXT` and widgets can't reach any other JSON on disk.
const CONFIG_FILES: &[&str] = &["meeting-prep.json", "quarterly-focus.json", "pulse.json", "feed.json", "week.json", "knowledge.json"];

fn config_file_path(dir: &Path, name: &str) -> Result<PathBuf, String> {
    if !CONFIG_FILES.contains(&name) {
        return Err(format!("unknown config file: {name}"));
    }
    Ok(dir.join(name))
}

fn read_text_at(p: &Path) -> Result<Option<TextFile>, String> {
    if !p.exists() {
        return Ok(None);
    }
    let content = fs::read_to_string(p).map_err(|e| e.to_string())?;
    Ok(Some(TextFile { content, mtime: mtime_ms(p)? }))
}

/// A config data file, or None if it doesn't exist yet.
#[tauri::command]
pub fn read_config_file(name: String) -> Result<Option<TextFile>, String> {
    read_text_at(&config_file_path(&crate::proxy::config_dir(), &name)?)
}

/// Atomic write of a config data file, with the same conflict check as `write_text_file`.
#[tauri::command]
pub fn write_config_file(name: String, content: String, expected_mtime: Option<u64>) -> Result<u64, String> {
    write_text_at(&config_file_path(&crate::proxy::config_dir(), &name)?, &content, expected_mtime)
}

/// Current modification time, or None if the file doesn't exist (e.g. deleted/moved).
#[tauri::command]
pub fn file_mtime(path: String) -> Result<Option<u64>, String> {
    let p = check_path(&path)?;
    Ok(if p.exists() { Some(mtime_ms(p)?) } else { None })
}

/// Atomic write. If `expected_mtime` is given and the file changed on disk since then,
/// fails with "conflict" so the caller can ask before overwriting someone else's edit.
#[tauri::command]
pub fn write_text_file(path: String, content: String, expected_mtime: Option<u64>) -> Result<u64, String> {
    write_text_at(check_path(&path)?, &content, expected_mtime)
}

static TMP_COUNTER: AtomicU64 = AtomicU64::new(0);

fn temp_path_for(p: &Path) -> PathBuf {
    let n = TMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let pid = std::process::id();
    let ts = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let name = p.file_name().and_then(|s| s.to_str()).unwrap_or("file");
    p.with_file_name(format!(".{name}.talos-tmp-{pid}-{ts}-{n}"))
}

fn write_text_at(p: &Path, content: &str, expected_mtime: Option<u64>) -> Result<u64, String> {
    if let Some(expected) = expected_mtime {
        if p.exists() && mtime_ms(p)? != expected {
            return Err("conflict".into());
        }
    }
    let tmp = temp_path_for(p);
    let write_res = (|| -> Result<(), String> {
        let mut f = OpenOptions::new().write(true).create_new(true).open(&tmp).map_err(|e| e.to_string())?;
        f.write_all(content.as_bytes()).map_err(|e| e.to_string())?;
        f.sync_all().map_err(|e| e.to_string())?;
        fs::rename(&tmp, p).map_err(|e| e.to_string())?;
        Ok(())
    })();
    if let Err(e) = write_res {
        let _ = fs::remove_file(&tmp);
        return Err(e);
    }
    mtime_ms(p)
}

fn check_http(url: &str) -> Result<(), String> {
    if url.starts_with("https://") || url.starts_with("http://") {
        Ok(())
    } else {
        Err("only http(s) URLs are allowed".into())
    }
}

/// Whether a page allows being shown in a frame (X-Frame-Options / CSP frame-ancestors).
/// Runs off the main thread; network errors count as embeddable so the iframe can show them.
#[tauri::command]
pub async fn check_embeddable(url: String) -> Result<bool, String> {
    check_http(&url)?;
    tauri::async_runtime::spawn_blocking(move || {
        let resp = match ureq::get(&url).timeout(std::time::Duration::from_secs(8)).call() {
            Ok(r) => r,
            Err(ureq::Error::Status(_, r)) => r,
            Err(_) => return Ok(true),
        };
        let xfo = resp.header("x-frame-options").unwrap_or("").to_lowercase();
        if xfo.contains("deny") || xfo.contains("sameorigin") {
            return Ok(false);
        }
        let csp = resp.header("content-security-policy").unwrap_or("").to_lowercase();
        if let Some(fa) = csp.split(';').map(str::trim).find(|d| d.starts_with("frame-ancestors")) {
            let sources: Vec<&str> = fa.split_whitespace().skip(1).collect();
            // Only a wildcard or a bare scheme allows arbitrary embedders like us; host lists don't.
            if !sources.iter().any(|s| matches!(*s, "*" | "https:" | "http:")) {
                return Ok(false);
            }
        }
        Ok(true)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Desktop-app links widgets may open besides web links: Todoist tasks, Fantastical days, Obsidian notes.
const APP_SCHEMES: &[&str] = &["todoist://", "x-fantastical3://", "obsidian://"];

fn is_local_markdown_path(target: &str) -> bool {
    let p = Path::new(target);
    if !p.is_absolute() {
        return false;
    }
    if p.components().any(|c| matches!(c, Component::ParentDir)) {
        return false;
    }
    p.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("md"))
}

fn check_external(url: &str) -> Result<(), String> {
    if APP_SCHEMES.iter().any(|s| url.starts_with(s)) || is_local_markdown_path(url) {
        Ok(())
    } else {
        check_http(url)
    }
}

/// Spawn macOS `open` and reap the child on a lightweight thread so it never lingers as a zombie.
fn spawn_open(target: &str) -> Result<(), String> {
    let mut child = std::process::Command::new("open").arg(target).spawn().map_err(|e| e.to_string())?;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

#[tauri::command]
pub fn open_external(url: String) -> Result<(), String> {
    check_external(&url)?;
    spawn_open(&url)
}

/// Name of the Obsidian vault containing `path`: the nearest ancestor folder holding `.obsidian/`.
fn obsidian_vault(path: &Path) -> Option<String> {
    path.ancestors()
        .skip(1)
        .find(|d| d.join(".obsidian").is_dir())
        .and_then(|d| d.file_name())
        .map(|n| n.to_string_lossy().into_owned())
}

/// Percent-encode a URI query value (everything but RFC 3986 unreserved characters).
fn encode_query(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

/// Open an Obsidian `[[target]]` link found in the note at `from`, in that note's vault.
#[tauri::command]
pub fn open_wikilink(from: String, target: String) -> Result<(), String> {
    let vault = obsidian_vault(check_path(&from)?).ok_or("not inside an Obsidian vault")?;
    let url = format!("obsidian://open?vault={}&file={}", encode_query(&vault), encode_query(&target));
    spawn_open(&url)
}

/// Obsidian's registry of vaults it knows about.
fn obsidian_registry() -> PathBuf {
    let home = std::env::var("HOME").unwrap_or_default();
    Path::new(&home).join("Library/Application Support/obsidian/obsidian.json")
}

/// Vault folders listed in Obsidian's registry `registry`; empty if it's missing or unreadable.
fn known_vaults(registry: &Path) -> Vec<PathBuf> {
    let Ok(text) = fs::read_to_string(registry) else { return vec![] };
    let Ok(json) = serde_json::from_str::<serde_json::Value>(&text) else { return vec![] };
    let Some(vaults) = json.get("vaults").and_then(|v| v.as_object()) else { return vec![] };
    vaults
        .values()
        .filter_map(|v| v.get("path")?.as_str().map(PathBuf::from))
        .filter(|p| p.is_dir())
        .collect()
}

/// Markdown notes under `dir`, as paths relative to `root` without `.md`. Skips dot-folders.
fn walk_notes(root: &Path, dir: &Path, out: &mut Vec<String>) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let name = e.file_name();
        let name = name.to_string_lossy();
        if name.starts_with('.') {
            continue;
        }
        let path = e.path();
        let Ok(ft) = e.file_type() else { continue };
        if ft.is_dir() {
            walk_notes(root, &path, out);
        } else if ft.is_file() && name.to_lowercase().ends_with(".md") {
            if let Ok(rel) = path.strip_prefix(root) {
                let rel = rel.to_string_lossy();
                out.push(rel[..rel.len() - 3].to_string());
            }
        }
    }
}

#[derive(Serialize)]
pub struct ObsidianNote {
    vault: String,
    path: String,
}

fn vault_name(v: &Path) -> String {
    v.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
}

/// Every note in every vault Obsidian knows about, for `[[` link search.
#[tauri::command]
pub async fn list_obsidian_notes() -> Vec<ObsidianNote> {
    let mut notes = vec![];
    for v in known_vaults(&obsidian_registry()) {
        let mut paths = vec![];
        walk_notes(&v, &v, &mut paths);
        let vault = vault_name(&v);
        notes.extend(paths.into_iter().map(|path| ObsidianNote { vault: vault.clone(), path }));
    }
    notes
}

/// The vault holding `target` (a relative path or a bare note name), else the first vault.
fn vault_for(vaults: &[PathBuf], target: &str) -> Option<PathBuf> {
    let note = target.split('#').next().unwrap_or(target);
    let file = format!("{note}.md");
    let has = |v: &PathBuf| {
        if v.join(&file).is_file() {
            return true;
        }
        let mut paths = vec![];
        walk_notes(v, v, &mut paths);
        paths.iter().any(|p| p.rsplit('/').next() == Some(note))
    };
    vaults.iter().find(|v| has(v)).or(vaults.first()).cloned()
}

/// Open an Obsidian `[[target]]` link from a sticky that isn't a file in a vault.
#[tauri::command]
pub fn open_obsidian_note(target: String) -> Result<(), String> {
    let vault = vault_for(&known_vaults(&obsidian_registry()), &target).ok_or("no Obsidian vault found")?;
    let url = format!("obsidian://open?vault={}&file={}", encode_query(&vault_name(&vault)), encode_query(&target));
    spawn_open(&url)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn external_links_allow_web_and_known_apps_only() {
        assert!(check_external("https://example.com").is_ok());
        assert!(check_external("todoist://task?id=1").is_ok());
        assert!(check_external("x-fantastical3://show/calendar/2026-11-03").is_ok());
        assert!(check_external("obsidian://open?vault=Notes&file=Daily").is_ok());
        assert!(check_external("/Users/alex/notes/today.md").is_ok());
        assert!(check_external("/Users/alex/notes/TODAY.MD").is_ok());
        assert!(check_external("relative/today.md").is_err());
        assert!(check_external("/Users/alex/../etc/passwd.md").is_err());
        assert!(check_external("/Users/alex/script.sh").is_err());
        assert!(check_external("file:///etc/passwd").is_err());
        assert!(check_external("x-other://thing").is_err());
    }

    #[test]
    fn temp_paths_are_unique_per_write() {
        let p = Path::new("/tmp/talos-unique-note.md");
        let a = temp_path_for(p);
        let b = temp_path_for(p);
        assert_ne!(a, b);
        assert_eq!(a.parent(), p.parent());
        assert_eq!(b.parent(), p.parent());
    }

    fn tmp(name: &str) -> String {
        let d = std::env::temp_dir().join(format!("talos-files-{}", std::process::id()));
        fs::create_dir_all(&d).unwrap();
        d.join(name).to_string_lossy().into_owned()
    }

    #[test]
    fn rejects_non_text_and_relative_paths() {
        assert!(read_text_file("/etc/passwd".into()).is_err());
        assert!(read_text_file("notes.md".into()).is_err());
        assert!(write_text_file(tmp("x.sh"), "x".into(), None).is_err());
    }

    #[test]
    fn round_trips_and_detects_external_changes() {
        let path = tmp("note.md");
        let m1 = write_text_file(path.clone(), "# one".into(), None).unwrap();
        assert_eq!(read_text_file(path.clone()).unwrap().content, "# one");
        // Someone else edits the file after we loaded it.
        std::thread::sleep(std::time::Duration::from_millis(20));
        fs::write(&path, "# theirs").unwrap();
        assert_eq!(write_text_file(path.clone(), "# mine".into(), Some(m1)).unwrap_err(), "conflict");
        assert_eq!(read_text_file(path.clone()).unwrap().content, "# theirs");
        let m2 = file_mtime(path.clone()).unwrap().unwrap();
        write_text_file(path.clone(), "# mine".into(), Some(m2)).unwrap();
        assert_eq!(read_text_file(path).unwrap().content, "# mine");
    }

    #[test]
    fn config_files_are_limited_to_known_names() {
        let dir = Path::new("/tmp/talos");
        assert!(config_file_path(dir, "meeting-prep.json").is_ok());
        assert!(config_file_path(dir, "quarterly-focus.json").is_ok());
        assert!(config_file_path(dir, "pulse.json").is_ok());
        assert!(config_file_path(dir, "feed.json").is_ok());
        assert!(config_file_path(dir, "week.json").is_ok());
        assert!(config_file_path(dir, "knowledge.json").is_ok());
        assert!(config_file_path(dir, "other.json").is_err());
        assert!(config_file_path(dir, "../meeting-prep.json").is_err());
        assert!(config_file_path(dir, "../week.json").is_err());
        assert!(config_file_path(dir, "/etc/meeting-prep.json").is_err());
    }

    #[test]
    fn config_file_reads_missing_as_none_and_detects_conflicts() {
        let d = std::env::temp_dir().join(format!("talos-config-{}", std::process::id()));
        fs::create_dir_all(&d).unwrap();
        let p = config_file_path(&d, "meeting-prep.json").unwrap();
        let _ = fs::remove_file(&p);
        assert!(read_text_at(&p).unwrap().is_none());
        let m1 = write_text_at(&p, "{}\n", None).unwrap();
        assert_eq!(read_text_at(&p).unwrap().unwrap().content, "{}\n");
        std::thread::sleep(std::time::Duration::from_millis(20));
        fs::write(&p, "theirs").unwrap();
        assert_eq!(write_text_at(&p, "mine", Some(m1)).unwrap_err(), "conflict");
    }

    #[test]
    fn rejects_non_http_urls() {
        assert!(open_external("file:///etc/passwd".into()).is_err());
    }

    #[test]
    fn finds_enclosing_obsidian_vault() {
        let root = std::env::temp_dir().join(format!("talos-vault-{}", std::process::id())).join("My Vault");
        fs::create_dir_all(root.join(".obsidian")).unwrap();
        fs::create_dir_all(root.join("sub")).unwrap();
        assert_eq!(obsidian_vault(&root.join("sub/note.md")).as_deref(), Some("My Vault"));
        assert_eq!(obsidian_vault(&std::env::temp_dir().join("loose.md")), None);
    }

    #[test]
    fn encodes_query_values() {
        assert_eq!(encode_query("a b/c#d&é"), "a%20b%2Fc%23d%26%C3%A9");
    }

    #[test]
    fn lists_vault_notes_and_resolves_their_vault() {
        let base = std::env::temp_dir().join(format!("talos-notes-{}", std::process::id()));
        let (a, b) = (base.join("A"), base.join("B"));
        for d in [a.join(".obsidian"), a.join("sub"), b.join(".obsidian"), b.join(".trash")] {
            fs::create_dir_all(d).unwrap();
        }
        fs::write(a.join("Home.md"), "").unwrap();
        fs::write(a.join("sub/Deep Note.md"), "").unwrap();
        fs::write(a.join("sub/pic.png"), "").unwrap();
        fs::write(a.join(".obsidian/x.md"), "").unwrap();
        fs::write(b.join("Other.md"), "").unwrap();
        fs::write(b.join(".trash/Gone.md"), "").unwrap();

        let mut notes = vec![];
        walk_notes(&a, &a, &mut notes);
        notes.sort();
        assert_eq!(notes, vec!["Home", "sub/Deep Note"]);

        let registry = base.join("obsidian.json");
        let json = format!(r#"{{"vaults":{{"1":{{"path":"{}"}},"2":{{"path":"{}"}},"3":{{"path":"/nope"}}}}}}"#, a.display(), b.display());
        fs::write(&registry, json).unwrap();
        let vaults = known_vaults(&registry);
        assert_eq!(vaults.len(), 2);
        assert_eq!(vault_for(&vaults, "Other"), Some(b.clone()));
        assert_eq!(vault_for(&vaults, "sub/Deep Note"), Some(a.clone()));
        assert_eq!(vault_for(&vaults, "Deep Note#Heading"), Some(a.clone()));
        assert!(vault_for(&vaults, "Missing").is_some());
        assert!(known_vaults(&base.join("missing.json")).is_empty());
    }
}
