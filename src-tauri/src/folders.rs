//! Looking, never writing, into a folder the user has let the assistant see
//! (src/lib/agent/linked.ts). Everything is named from that folder down, and
//! nothing outside it can be reached, by a link inside it either.
use crate::linked::{readable, Document};
use serde::Serialize;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

/// Made by tools, not by people.
const SKIP: [&str; 10] = ["node_modules", "target", "dist", "build", "out", "venv", "env", "__pycache__", "vendor", "obj"];
const MOST: usize = 400;
const COMMITS: usize = 12;

#[derive(Serialize)]
pub struct Commit {
  at: u64,
  message: String,
}
#[derive(Serialize)]
pub struct Entry {
  name: String,
  dir: bool,
  /// Last changed, in milliseconds; of a folder, whatever directly in it changed last.
  at: u64,
  /// A document that can be opened.
  readable: bool,
  /// The newest commits, when it is a repository.
  commits: Vec<Commit>,
}
#[derive(Serialize)]
pub struct Listing {
  entries: Vec<Entry>,
  /// How many more there are.
  more: usize,
  commits: Vec<Commit>,
}

fn skipped(name: &str) -> bool {
  name.starts_with('.') || name.starts_with('$') || SKIP.contains(&name.to_lowercase().as_str())
}

fn within(root: &str, rel: &str) -> Result<PathBuf, String> {
  let base = Path::new(root);
  if !base.is_absolute() {
    return Err("notAbsolute".into());
  }
  let down = Path::new(rel);
  let plain = |c: Component| match c {
    Component::Normal(n) => !skipped(&n.to_string_lossy()),
    Component::CurDir => true,
    _ => false,
  };
  if rel.contains(':') || !down.components().all(plain) {
    return Err("outside".into());
  }
  let base = fs::canonicalize(base).map_err(|e| e.to_string())?;
  let real = fs::canonicalize(base.join(down)).map_err(|e| e.to_string())?;
  // Where it really is counts, and under every name on the way there.
  let rest = real.strip_prefix(&base).map_err(|_| "outside".to_string())?;
  if rest.components().all(plain) { Ok(real) } else { Err("outside".into()) }
}

fn changed(p: &Path) -> u64 {
  let at = |m: fs::Metadata| m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64);
  let own = fs::metadata(p).map(at).unwrap_or(0);
  if !p.is_dir() {
    return own;
  }
  let inside = fs::read_dir(p).into_iter().flatten().flatten().take(MOST);
  inside.filter(|e| !skipped(&e.file_name().to_string_lossy())).filter_map(|e| e.metadata().ok().map(at)).max().unwrap_or(own)
}

/// What was committed here, from git's own record: no git is run, so nothing a
/// repository has set up is run either. Neither names nor addresses are kept.
fn commits(dir: &Path) -> Vec<Commit> {
  let log = fs::read(dir.join(".git").join("logs").join("HEAD")).unwrap_or_default();
  let text = String::from_utf8_lossy(&log);
  text
    .lines()
    .rev()
    .filter_map(|l| {
      let (who, what) = l.split_once('\t')?;
      let message = what.strip_prefix("commit")?.split_once(": ")?.1;
      let at: u64 = who.rsplit(' ').nth(1)?.parse().ok()?;
      Some(Commit { at: at * 1000, message: message.chars().take(120).collect() })
    })
    .take(COMMITS)
    .collect()
}

#[tauri::command(async)]
pub fn folder_list(root: String, rel: String) -> Result<Listing, String> {
  let dir = within(&root, &rel)?;
  let mut entries: Vec<Entry> = fs::read_dir(&dir)
    .map_err(|e| e.to_string())?
    .flatten()
    .filter_map(|e| {
      let name = e.file_name().to_string_lossy().to_string();
      let p = e.path();
      if skipped(&name) || crate::library::is_hidden(&e) {
        return None;
      }
      let dir = p.is_dir();
      Some(Entry { at: changed(&p), readable: !dir && readable(&p), commits: if dir { commits(&p) } else { vec![] }, dir, name })
    })
    .collect();
  // What was touched last is what matters most, should there be too many.
  entries.sort_by(|a, b| b.at.cmp(&a.at));
  let more = entries.len().saturating_sub(MOST);
  entries.truncate(MOST);
  Ok(Listing { entries, more, commits: commits(&dir) })
}

#[tauri::command(async)]
pub fn folder_read(root: String, rel: String) -> Result<Document, String> {
  crate::linked::document(&within(&root, &rel)?)
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn nothing_outside_the_folder_or_hidden_in_it() {
    let base = Path::new(env!("CARGO_MANIFEST_DIR")).join("target").join("folder-test");
    let _ = fs::remove_dir_all(&base);
    let root = base.join("作品");
    fs::create_dir_all(root.join("app/.git/logs")).unwrap();
    fs::create_dir_all(root.join("app/node_modules")).unwrap();
    fs::write(root.join("app/README.md"), "说明").unwrap();
    fs::write(root.join("app/.env"), "KEY=1").unwrap();
    fs::write(root.join("app/credentials.json"), "{}").unwrap();
    fs::write(base.join("other.md"), "不可读").unwrap();
    fs::write(root.join("app/.git/logs/HEAD"), "0 1 A B <a@example.org> 1700000000 +0800\tcommit (initial): first\n1 2 A B <a@example.org> 1700000100 +0800\tcheckout: moving\n1 3 A B <a@example.org> 1700000200 +0800\tcommit: feat: 二\n").unwrap();
    let r = root.to_string_lossy().to_string();
    let top = folder_list(r.clone(), "".into()).unwrap();
    assert_eq!(top.entries.len(), 1);
    let said: Vec<_> = top.entries[0].commits.iter().map(|c| (c.at, c.message.as_str())).collect();
    assert_eq!(said, [(1700000200000, "feat: 二"), (1700000000000, "first")]);
    let app = folder_list(r.clone(), "app".into()).unwrap();
    let names: Vec<_> = app.entries.iter().map(|e| (e.name.as_str(), e.readable)).collect();
    assert!(names.contains(&("README.md", true)) && names.contains(&("credentials.json", false)) && names.len() == 2);
    assert!(folder_read(r.clone(), "app/README.md".into()).is_ok());
    for bad in ["../other.md", "app/../../other.md", "app/.env", "app/credentials.json", "app/.git/logs/HEAD", "C:/Windows/win.ini", "/other.md"] {
      assert!(folder_read(r.clone(), bad.into()).is_err(), "{bad}");
    }
    assert!(folder_list("作品".into(), "".into()).is_err());
  }
}
