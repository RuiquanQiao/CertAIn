//! Reading and writing a library folder (see src/lib/library/format.ts).
//!
//! The webview may only touch the file names a library is made of, so even a
//! compromised page cannot use these commands to write anything else.
use serde::Serialize;
use std::collections::BTreeMap;
use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use tauri::Manager;

const MANIFEST: &str = "library.json";

fn err<E: std::fmt::Display>(e: E) -> String {
  e.to_string()
}

fn allowed(rel: &str) -> bool {
  let p = Path::new(rel);
  if rel.contains('\\') || rel.contains(':') || !p.components().all(|c| matches!(c, Component::Normal(_))) {
    return false;
  }
  if rel == MANIFEST {
    return true;
  }
  match rel.split_once('/') {
    Some(("data", f)) => f.ends_with(".jsonl") && !f.contains('/'),
    Some(("backups", f)) => f.ends_with(".certain") && !f.contains('/'),
    Some(("tables", f)) => f.ends_with(".csv") && !f.contains('/'),
    _ => false,
  }
}

fn absolute(dir: &str) -> Result<PathBuf, String> {
  let p = PathBuf::from(dir);
  if p.is_absolute() { Ok(p) } else { Err("notAbsolute".into()) }
}

/// The library's own files, or `null` when the folder holds no library.
#[tauri::command(async)]
pub fn library_read(dir: String) -> Result<Option<BTreeMap<String, String>>, String> {
  let root = absolute(&dir)?;
  if !root.join(MANIFEST).is_file() {
    return Ok(None);
  }
  let mut out = BTreeMap::new();
  out.insert(MANIFEST.to_string(), fs::read_to_string(root.join(MANIFEST)).map_err(err)?);
  let data = root.join("data");
  if data.is_dir() {
    for e in fs::read_dir(&data).map_err(err)? {
      let e = e.map_err(err)?;
      let rel = format!("data/{}", e.file_name().to_string_lossy());
      if allowed(&rel) && e.path().is_file() {
        out.insert(rel, fs::read_to_string(e.path()).map_err(err)?);
      }
    }
  }
  Ok(Some(out))
}

/// Write files into the folder, creating it. Every file is fully written and
/// flushed beside its target first, then moved into place, the manifest last.
#[tauri::command(async)]
pub fn library_write(dir: String, files: BTreeMap<String, String>) -> Result<(), String> {
  let root = absolute(&dir)?;
  if let Some(bad) = files.keys().find(|k| !allowed(k)) {
    return Err(format!("not a library file: {bad}"));
  }
  let mut staged = Vec::new();
  for (rel, text) in &files {
    let to = root.join(rel);
    fs::create_dir_all(to.parent().ok_or("no parent")?).map_err(err)?;
    let tmp = to.with_extension("tmp");
    let mut f = fs::File::create(&tmp).map_err(err)?;
    f.write_all(text.as_bytes()).map_err(err)?;
    f.sync_all().map_err(err)?;
    staged.push((rel == MANIFEST, tmp, to));
  }
  staged.sort_by_key(|s| s.0);
  for (_, tmp, to) in staged {
    fs::rename(&tmp, &to).map_err(err)?;
  }
  Ok(())
}

/// Messages other tools have left for the assistant (src/lib/agent/inbox.ts):
/// text files in `inbox/`, the oldest name first.
#[tauri::command(async)]
pub fn inbox_list(dir: String) -> Result<Vec<Message>, String> {
  let at = absolute(&dir)?.join("inbox");
  let mut out = Vec::new();
  for e in fs::read_dir(&at).into_iter().flatten().flatten() {
    let name = e.file_name().to_string_lossy().to_string();
    let Ok(m) = e.metadata() else { continue };
    // Still being written, perhaps.
    let fresh = m.modified().ok().and_then(|t| t.elapsed().ok()).is_some_and(|d| d.as_secs() < 2);
    if !message(&name) || !m.is_file() || m.len() > 200_000 || fresh {
      continue;
    }
    if let Ok(text) = fs::read_to_string(e.path()) {
      out.push(Message { name, text });
    }
  }
  out.sort_by(|a, b| a.name.cmp(&b.name));
  Ok(out)
}

/// It is in the conversation now, and the file is no longer needed.
#[tauri::command(async)]
pub fn inbox_done(dir: String, name: String) -> Result<(), String> {
  if !message(&name) {
    return Err("notAMessage".into());
  }
  fs::remove_file(absolute(&dir)?.join("inbox").join(name)).map_err(err)
}

fn message(name: &str) -> bool {
  !name.starts_with('.') && !name.contains(['/', '\\', ':']) && (name.ends_with(".md") || name.ends_with(".txt"))
}

#[derive(Serialize)]
pub struct Message {
  name: String,
  text: String,
}

#[derive(Serialize)]
pub struct FolderEntry {
  name: String,
  path: String,
  library: bool,
}
#[derive(Serialize)]
pub struct FolderList {
  path: String,
  parent: Option<String>,
  library: bool,
  empty: bool,
  folders: Vec<FolderEntry>,
  /// The documents in it, for linking one (linked.rs).
  files: Vec<FileEntry>,
}

#[derive(Serialize)]
pub struct FileEntry {
  name: String,
  path: String,
}

/// Folders inside `path`, for the in-app folder picker. `""` lists the drives.
#[tauri::command(async)]
pub fn library_browse(path: String) -> Result<FolderList, String> {
  if path.is_empty() {
    let roots: Vec<String> = if cfg!(windows) {
      (b'A'..=b'Z').map(|c| format!("{}:\\", c as char)).filter(|r| Path::new(r).is_dir()).collect()
    } else {
      vec!["/".into()]
    };
    let folders = roots.into_iter().map(|r| FolderEntry { name: r.clone(), path: r, library: false }).collect();
    return Ok(FolderList { path, parent: None, library: false, empty: false, folders, files: vec![] });
  }
  let root = absolute(&path)?;
  let mut folders = Vec::new();
  let mut files = Vec::new();
  let mut empty = true;
  for e in fs::read_dir(&root).map_err(err)?.flatten() {
    empty = false;
    let name = e.file_name().to_string_lossy().to_string();
    let p = e.path();
    if p.is_file() && crate::linked::readable(&p) && !is_hidden(&e) {
      files.push(FileEntry { path: p.to_string_lossy().to_string(), name });
      continue;
    }
    if !p.is_dir() || name.starts_with('.') || name.starts_with('$') || is_hidden(&e) {
      continue;
    }
    folders.push(FolderEntry { library: p.join(MANIFEST).is_file(), path: p.to_string_lossy().to_string(), name });
  }
  folders.sort_by_key(|f| f.name.to_lowercase());
  files.sort_by_key(|f| f.name.to_lowercase());
  Ok(FolderList {
    parent: Some(root.parent().map(|p| p.to_string_lossy().to_string()).unwrap_or_default()),
    library: root.join(MANIFEST).is_file(),
    empty,
    folders,
    files,
    path,
  })
}

#[cfg(windows)]
pub fn is_hidden(e: &fs::DirEntry) -> bool {
  use std::os::windows::fs::MetadataExt;
  e.metadata().map(|m| m.file_attributes() & 0x6 != 0).unwrap_or(true)
}
#[cfg(not(windows))]
pub fn is_hidden(_: &fs::DirEntry) -> bool {
  false
}

/// `<Documents>/CertAIn`, where a new library is suggested to live.
#[tauri::command]
pub fn library_home(app: tauri::AppHandle) -> Result<String, String> {
  // Test copies keep their libraries out of the user's Documents.
  if let Ok(dir) = std::env::var("CERTAIN_LIBRARY_HOME") {
    return Ok(dir);
  }
  Ok(app.path().document_dir().map_err(err)?.join("CertAIn").to_string_lossy().to_string())
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn only_library_files_are_writable() {
    for ok in ["library.json", "data/tasks.jsonl", "backups/a b.certain", "tables/任务.csv"] {
      assert!(allowed(ok), "{ok}");
    }
    for bad in ["", "x.exe", "../library.json", "data/../../x.jsonl", "/library.json", "C:/data/x.jsonl", "data\\..\\x.jsonl", "data/a/b.jsonl", "data/x.jsonl:ads", "data/x.txt"] {
      assert!(!allowed(bad), "{bad}");
    }
  }

  #[test]
  fn only_messages_are_taken_from_the_inbox() {
    for bad in ["../library.json", "a/b.md", "a\\b.md", "C:x.md", "x.json", ".md"] {
      assert!(!message(bad) && inbox_done("C:\\".into(), bad.into()).is_err(), "{bad}");
    }
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("target").join("inbox-test");
    fs::create_dir_all(dir.join("inbox")).unwrap();
    fs::write(dir.join("inbox/2.md"), "乙").unwrap();
    fs::write(dir.join("inbox/1.md"), "甲").unwrap();
    let d = dir.to_string_lossy().to_string();
    assert!(inbox_list(d.clone()).unwrap().is_empty());
    std::thread::sleep(std::time::Duration::from_millis(2100));
    assert_eq!(inbox_list(d.clone()).unwrap().iter().map(|m| m.text.as_str()).collect::<String>(), "甲乙");
    inbox_done(d.clone(), "1.md".into()).unwrap();
    assert_eq!(inbox_list(d).unwrap().len(), 1);
  }

  #[test]
  fn writes_then_reads_back_and_leaves_no_temp_files() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("target").join("library-test").join("中文 资料库");
    let _ = fs::remove_dir_all(&dir);
    let d = dir.to_string_lossy().to_string();
    assert!(library_read(d.clone()).unwrap().is_none());
    let mut files = BTreeMap::new();
    files.insert("library.json".to_string(), "{}".to_string());
    files.insert("data/tasks.jsonl".to_string(), "{\"id\":\"换\"}\n".to_string());
    library_write(d.clone(), files.clone()).unwrap();
    library_write(d.clone(), files.clone()).unwrap();
    assert_eq!(library_read(d.clone()).unwrap().unwrap(), files);
    assert_eq!(fs::read_dir(dir.join("data")).unwrap().count(), 1);
    let l = library_browse(d).unwrap();
    assert!(l.library && !l.empty && l.folders.len() == 1);
    assert!(library_read("relative".into()).is_err());
  }
}
