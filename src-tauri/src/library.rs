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
    return Ok(FolderList { path, parent: None, library: false, empty: false, folders });
  }
  let root = absolute(&path)?;
  let mut folders = Vec::new();
  let mut empty = true;
  for e in fs::read_dir(&root).map_err(err)?.flatten() {
    empty = false;
    let name = e.file_name().to_string_lossy().to_string();
    let p = e.path();
    if !p.is_dir() || name.starts_with('.') || name.starts_with('$') || is_hidden(&e) {
      continue;
    }
    folders.push(FolderEntry { library: p.join(MANIFEST).is_file(), path: p.to_string_lossy().to_string(), name });
  }
  folders.sort_by_key(|f| f.name.to_lowercase());
  Ok(FolderList {
    parent: Some(root.parent().map(|p| p.to_string_lossy().to_string()).unwrap_or_default()),
    library: root.join(MANIFEST).is_file(),
    empty,
    folders,
    path,
  })
}

#[cfg(windows)]
fn is_hidden(e: &fs::DirEntry) -> bool {
  use std::os::windows::fs::MetadataExt;
  e.metadata().map(|m| m.file_attributes() & 0x6 != 0).unwrap_or(true)
}
#[cfg(not(windows))]
fn is_hidden(_: &fs::DirEntry) -> bool {
  false
}

#[derive(Serialize)]
pub struct InboxFile {
  name: String,
  modified: u64,
  text: String,
}
const INBOX_MAX_BYTES: u64 = 1 << 20;

/// Text files lying directly in the folder the phone saves to, for the diary.
/// Read only: nothing there is changed or removed. A file that cannot be read
/// yet (still coming down from the cloud) is left for the next look.
#[tauri::command(async)]
pub fn diary_inbox(dir: String) -> Result<Vec<InboxFile>, String> {
  let mut out = Vec::new();
  for e in fs::read_dir(absolute(&dir)?).map_err(err)?.flatten() {
    let p = e.path();
    let text_file = p.extension().and_then(|x| x.to_str()).is_some_and(|x| x.eq_ignore_ascii_case("txt") || x.eq_ignore_ascii_case("md"));
    let Ok(meta) = e.metadata() else { continue };
    if !text_file || !meta.is_file() || meta.len() > INBOX_MAX_BYTES {
      continue;
    }
    let Ok(text) = fs::read_to_string(&p) else { continue };
    let modified = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64);
    out.push(InboxFile { name: e.file_name().to_string_lossy().to_string(), modified, text: text.trim_start_matches('\u{feff}').to_string() });
  }
  Ok(out)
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
  fn the_inbox_reads_text_files_and_leaves_them() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("target").join("inbox-test");
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(dir.join("sub.txt")).unwrap();
    fs::write(dir.join("说的话.txt"), "\u{feff}今天").unwrap();
    fs::write(dir.join("B.MD"), "b").unwrap();
    fs::write(dir.join("photo.jpg"), "x").unwrap();
    fs::write(dir.join("broken.txt"), [0xff, 0xfe, 0x00]).unwrap();
    let mut got: Vec<_> = diary_inbox(dir.to_string_lossy().to_string()).unwrap().into_iter().map(|f| (f.name, f.text, f.modified > 0)).collect();
    got.sort();
    assert_eq!(got, vec![("B.MD".into(), "b".into(), true), ("说的话.txt".into(), "今天".into(), true)]);
    assert!(dir.join("说的话.txt").is_file());
    assert!(diary_inbox("relative".into()).is_err());
    assert!(diary_inbox(dir.join("none").to_string_lossy().to_string()).is_err());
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
