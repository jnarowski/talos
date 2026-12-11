//! JSON document store with database-style guarantees:
//! - atomic, durable writes (temp file + fsync + rename)
//! - optimistic concurrency: every write names the revision it was based on; stale writes are rejected
//! - rolling backups on startup, and recovery from the newest valid backup if the file is corrupt
//!
//! The document's schema is owned (and migrated) by the frontend; Rust only guarantees it is valid JSON.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;

const MAX_BACKUPS: usize = 10;

#[derive(Clone, Debug, Serialize)]
pub struct Snapshot {
    pub rev: u64,
    pub json: Option<String>,
}

pub struct Store {
    dir: PathBuf,
    inner: Mutex<Snapshot>,
}

/// One-time copy of a pre-rename data dir (e.g. `com.sourceborn.dashboard` -> `com.sourceborn.talos`).
/// Does nothing if `new` already exists or `old` doesn't, so it only ever runs on first launch.
/// Copies rather than moves so the old app keeps working until it's removed.
pub fn migrate_dir(old: &Path, new: &Path) -> std::io::Result<()> {
    if new.exists() || !old.is_dir() {
        return Ok(());
    }
    let tmp = new.with_extension("migrating");
    let _ = fs::remove_dir_all(&tmp);
    copy_dir(old, &tmp)?;
    fs::rename(&tmp, new)
}

fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let dest = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_dir(&entry.path(), &dest)?;
        } else {
            fs::copy(entry.path(), dest)?;
        }
    }
    Ok(())
}

fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn read_valid(path: &Path) -> Option<String> {
    let s = fs::read_to_string(path).ok()?;
    serde_json::from_str::<serde_json::Value>(&s).ok()?;
    Some(s)
}

fn write_atomic(path: &Path, contents: &str) -> std::io::Result<()> {
    let tmp = path.with_extension("json.tmp");
    let mut f = fs::File::create(&tmp)?;
    f.write_all(contents.as_bytes())?;
    f.sync_all()?;
    fs::rename(&tmp, path)
}

impl Store {
    pub fn open(dir: PathBuf) -> std::io::Result<Self> {
        fs::create_dir_all(dir.join("backups"))?;
        let store = Store { dir, inner: Mutex::new(Snapshot { rev: 0, json: None }) };
        let json = store.load()?;
        if let Some(j) = &json {
            store.backup(j)?;
        }
        store.inner.lock().unwrap().json = json;
        Ok(store)
    }

    fn path(&self) -> PathBuf {
        self.dir.join("state.json")
    }

    fn backups(&self) -> Vec<PathBuf> {
        let mut files: Vec<PathBuf> = fs::read_dir(self.dir.join("backups"))
            .map(|rd| rd.filter_map(|e| e.ok().map(|e| e.path())).collect())
            .unwrap_or_default();
        files.sort(); // names embed a zero-padded timestamp, so this is oldest → newest
        files
    }

    /// Load state.json; if it exists but is unreadable, set it aside and recover from backups.
    fn load(&self) -> std::io::Result<Option<String>> {
        let path = self.path();
        if !path.exists() {
            return Ok(None);
        }
        if let Some(s) = read_valid(&path) {
            return Ok(Some(s));
        }
        let corrupt = self.dir.join(format!("state.corrupt-{}.json", now_secs()));
        eprintln!("state.json is invalid; moved to {}", corrupt.display());
        fs::rename(&path, &corrupt)?;
        for b in self.backups().iter().rev() {
            if let Some(s) = read_valid(b) {
                eprintln!("recovered state from {}", b.display());
                write_atomic(&path, &s)?;
                return Ok(Some(s));
            }
        }
        // Nothing valid anywhere: refuse to silently start empty over user data.
        Err(std::io::Error::other(format!(
            "state.json is corrupt and no valid backup exists (kept at {})",
            corrupt.display()
        )))
    }

    fn backup(&self, json: &str) -> std::io::Result<()> {
        let name = format!("state-{:012}.json", now_secs());
        write_atomic(&self.dir.join("backups").join(name), json)?;
        let files = self.backups();
        for old in files.iter().take(files.len().saturating_sub(MAX_BACKUPS)) {
            let _ = fs::remove_file(old);
        }
        Ok(())
    }

    pub fn get(&self) -> Snapshot {
        self.inner.lock().unwrap().clone()
    }

    /// Compare-and-swap: succeeds only if `base_rev` is the current revision.
    pub fn set(&self, json: String, base_rev: u64) -> Result<Snapshot, String> {
        serde_json::from_str::<serde_json::Value>(&json).map_err(|e| format!("invalid json: {e}"))?;
        let mut inner = self.inner.lock().unwrap();
        if inner.rev != base_rev {
            return Err("conflict".into());
        }
        write_atomic(&self.path(), &json).map_err(|e| e.to_string())?;
        inner.rev += 1;
        inner.json = Some(json);
        Ok(inner.clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmpdir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("talos-store-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn migrate_dir_copies_once() {
        let old = tmpdir("migrate-old");
        let new = tmpdir("migrate-new");
        fs::create_dir_all(old.join("backups")).unwrap();
        fs::write(old.join("state.json"), "{}").unwrap();
        fs::write(old.join("backups/1.json"), "{}").unwrap();

        migrate_dir(&old, &new).unwrap();
        assert_eq!(fs::read_to_string(new.join("backups/1.json")).unwrap(), "{}");
        assert!(old.join("state.json").exists(), "old dir is left intact");

        // Existing new dir is never overwritten.
        fs::write(new.join("state.json"), r#"{"kept":1}"#).unwrap();
        migrate_dir(&old, &new).unwrap();
        assert_eq!(fs::read_to_string(new.join("state.json")).unwrap(), r#"{"kept":1}"#);

        // Missing old dir is a no-op.
        migrate_dir(&tmpdir("migrate-none"), &tmpdir("migrate-none-new")).unwrap();
        assert!(!tmpdir("migrate-none-new").exists());
    }

    #[test]
    fn cas_rejects_stale_writes() {
        let s = Store::open(tmpdir("cas")).unwrap();
        assert_eq!(s.set(r#"{"a":1}"#.into(), 0).unwrap().rev, 1);
        assert_eq!(s.set(r#"{"a":2}"#.into(), 0).unwrap_err(), "conflict");
        assert_eq!(s.get().json.as_deref(), Some(r#"{"a":1}"#));
    }

    #[test]
    fn rejects_invalid_json() {
        let s = Store::open(tmpdir("invalid")).unwrap();
        assert!(s.set("{nope".into(), 0).is_err());
        assert_eq!(s.get().rev, 0);
    }

    #[test]
    fn persists_and_backs_up_across_reopen() {
        let dir = tmpdir("reopen");
        Store::open(dir.clone()).unwrap().set(r#"{"a":1}"#.into(), 0).unwrap();
        let s = Store::open(dir.clone()).unwrap();
        assert_eq!(s.get().json.as_deref(), Some(r#"{"a":1}"#));
        assert_eq!(s.backups().len(), 1);
    }

    #[test]
    fn recovers_from_backup_when_corrupt() {
        let dir = tmpdir("corrupt");
        Store::open(dir.clone()).unwrap().set(r#"{"a":1}"#.into(), 0).unwrap();
        Store::open(dir.clone()).unwrap(); // creates a backup of {"a":1}
        fs::write(dir.join("state.json"), "{truncated").unwrap();
        let s = Store::open(dir.clone()).unwrap();
        assert_eq!(s.get().json.as_deref(), Some(r#"{"a":1}"#));
        assert!(
            fs::read_dir(&dir).unwrap().any(|e| e.unwrap().file_name().to_string_lossy().starts_with("state.corrupt-"))
        );
    }

    #[test]
    fn refuses_to_start_empty_over_corrupt_data() {
        let dir = tmpdir("nobackup");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("state.json"), "{truncated").unwrap();
        assert!(Store::open(dir).is_err());
    }
}
