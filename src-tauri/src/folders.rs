//! What the app does with git and with folders the user linked to a goal
//! (docs/ai-agent.md 2.14): looks at a folder without changing it, and commits
//! the library where its folder is kept in a git repository of its own.
use regex::Regex;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::UNIX_EPOCH;

const README_CHARS: usize = 4000;
/// Folders full of files nobody wrote by hand.
const SKIP: [&str; 9] = ["node_modules", "target", "dist", "build", "out", "venv", "__pycache__", "vendor", "coverage"];

fn git(dir: &Path, args: &[&str]) -> Option<String> {
  let mut c = Command::new("git");
  c.arg("-c").arg("core.quotepath=false").arg("-C").arg(dir).args(args);
  // Never a window or a prompt: this runs while the user is doing something else.
  c.env("GIT_TERMINAL_PROMPT", "0").env("GCM_INTERACTIVE", "never").env("GIT_OPTIONAL_LOCKS", "0");
  c.stdin(std::process::Stdio::null());
  #[cfg(windows)]
  {
    use std::os::windows::process::CommandExt;
    c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
  }
  let out = c.output().ok()?;
  out.status.success().then(|| String::from_utf8_lossy(&out.stdout).trim().to_string())
}

fn folder(dir: &str) -> Result<PathBuf, String> {
  let p = PathBuf::from(dir);
  if p.is_absolute() && p.is_dir() { Ok(p) } else { Err("notFolder".into()) }
}

#[derive(Serialize)]
pub struct FolderLook {
  readme: Option<String>,
  log: Vec<String>,
  files: Vec<(String, u64)>,
}

/// Names only, except for the readme: file contents stay where they are.
#[tauri::command(async)]
pub fn folder_look(dir: String) -> Result<FolderLook, String> {
  let root = folder(&dir)?;
  let readme = fs::read_dir(&root).map_err(|e| e.to_string())?.flatten().find_map(|e| {
    let name = e.file_name().to_string_lossy().to_lowercase();
    let is = matches!(name.as_str(), "readme.md" | "readme.txt" | "readme" | "readme.markdown") && e.path().is_file();
    is.then(|| fs::read(e.path()).ok()).flatten().map(|b| String::from_utf8_lossy(&b).chars().take(README_CHARS).collect())
  });
  let log = git(&root, &["log", "-20", "--date=short", "--pretty=format:%ad %s", "--", "."])
    .map(|s| s.lines().map(str::to_string).collect())
    .unwrap_or_default();
  let mut files = Vec::new();
  let mut left = 20_000;
  walk(&root, &root, 0, &mut left, &mut files);
  files.sort_by(|a: &(String, u64), b| b.1.cmp(&a.1));
  files.truncate(25);
  Ok(FolderLook { readme, log, files })
}

fn walk(root: &Path, at: &Path, depth: u8, left: &mut u32, out: &mut Vec<(String, u64)>) {
  let Ok(entries) = fs::read_dir(at) else { return };
  for e in entries.flatten() {
    if *left == 0 {
      return;
    }
    *left -= 1;
    let name = e.file_name().to_string_lossy().to_string();
    let Ok(kind) = e.file_type() else { continue };
    if name.starts_with('.') || kind.is_symlink() {
      continue;
    }
    if kind.is_dir() {
      if depth < 5 && !SKIP.contains(&name.as_str()) {
        walk(root, &e.path(), depth + 1, left, out);
      }
    } else if let Some(t) = e.metadata().ok().and_then(|m| m.modified().ok()).and_then(|t| t.duration_since(UNIX_EPOCH).ok()) {
      let rel = e.path().strip_prefix(root).map(|p| p.to_string_lossy().replace('\\', "/")).unwrap_or(name);
      out.push((rel, t.as_millis() as u64));
    }
  }
}

#[derive(Serialize)]
pub struct LibraryRepo {
  /// Nothing but libraries in it: made to keep them, so the app may commit.
  only_libraries: bool,
  /// When the library was last committed, in seconds; `null` = never.
  last: Option<i64>,
  /// Commits not yet on the remote.
  ahead: bool,
}

struct Repo {
  root: PathBuf,
  /// The library's folder as git names it from the root.
  rel: String,
}
fn repo_of(lib: &Path) -> Option<Repo> {
  if !lib.join("library.json").is_file() {
    return None;
  }
  let root = PathBuf::from(git(lib, &["rev-parse", "--show-toplevel"])?);
  let rel = git(lib, &["rev-parse", "--show-prefix"])?;
  let rel = rel.trim_end_matches('/').to_string();
  Some(Repo { root, rel: if rel.is_empty() { ".".into() } else { rel } })
}
fn only_libraries(r: &Repo) -> bool {
  if r.rel == "." {
    return true;
  }
  // Judged by what git keeps: folders it ignores do not matter.
  !r.rel.contains('/')
    && git(&r.root, &["ls-files"]).is_some_and(|all| {
      all.lines().filter_map(|f| f.split_once('/')).all(|(top, _)| top.starts_with('.') || r.root.join(top).join("library.json").is_file())
    })
}
fn upstream(r: &Repo) -> Option<String> {
  git(&r.root, &["rev-parse", "--abbrev-ref", "@{upstream}"])
}
fn ahead(r: &Repo) -> bool {
  upstream(r).is_some() && git(&r.root, &["rev-list", "--count", "@{upstream}..HEAD"]).is_some_and(|n| n != "0")
}

/// The git repository the library's folder is in, or `null`.
#[tauri::command(async)]
pub fn library_repo(dir: String) -> Result<Option<LibraryRepo>, String> {
  Ok(repo_of(&folder(&dir)?).map(|r| LibraryRepo {
    only_libraries: only_libraries(&r),
    last: git(&r.root, &["log", "-1", "--format=%ct", "--", &r.rel]).and_then(|s| s.parse().ok()),
    ahead: ahead(&r),
  }))
}

/// Things people paste into notes that must not leave the computer. The same
/// list as scripts/save-libraries.ps1.
fn holds_key(diff: &str) -> bool {
  let key = Regex::new(r"(?m)^\+.*(sk-[A-Za-z0-9_-]{16}|\bre_[A-Za-z0-9]{16}|gh[pousr]_[A-Za-z0-9]{20}|github_pat_|AIza[A-Za-z0-9_-]{30}|AKIA[A-Z0-9]{16}|-----BEGIN [A-Z ]*PRIVATE KEY)").unwrap();
  key.is_match(diff)
}

/// Commit this library, and push where a remote is set up. Returns `same`,
/// `committed` (no remote), `pushed`, `key` (committed, not pushed: a note holds
/// something like a key), `pushFailed` or `commitFailed`.
#[tauri::command(async)]
pub fn library_commit(dir: String, message: String) -> Result<String, String> {
  let r = repo_of(&folder(&dir)?).ok_or("notRepo")?;
  let changed = git(&r.root, &["status", "--porcelain", "--", &r.rel]).ok_or("notRepo")?;
  if !changed.is_empty() {
    let done = git(&r.root, &["add", "--", &r.rel]).is_some() && git(&r.root, &["commit", "-q", "-m", &message, "--", &r.rel]).is_some();
    if !done {
      return Ok("commitFailed".into());
    }
  }
  if upstream(&r).is_none() {
    return Ok(if changed.is_empty() { "same" } else { "committed" }.into());
  }
  if !ahead(&r) {
    return Ok("same".into());
  }
  match git(&r.root, &["log", "-p", "--no-color", "--no-textconv", "@{upstream}..HEAD"]) {
    Some(diff) if !holds_key(&diff) => {}
    _ => return Ok("key".into()),
  }
  Ok(if git(&r.root, &["push", "-q"]).is_some() { "pushed" } else { "pushFailed" }.into())
}

#[cfg(test)]
mod tests {
  use super::*;

  fn scratch(name: &str) -> PathBuf {
    let d = Path::new(env!("CARGO_MANIFEST_DIR")).join("target").join("folders-test").join(name);
    let _ = fs::remove_dir_all(&d);
    fs::create_dir_all(&d).unwrap();
    d
  }
  fn set_up(d: &Path) {
    git(d, &["init", "-q", "-b", "main"]).unwrap();
    for (k, v) in [("user.name", "Test"), ("user.email", "test@example.com"), ("commit.gpgsign", "false")] {
      git(d, &["config", k, v]).unwrap();
    }
  }
  fn library(at: &Path, text: &str) -> String {
    fs::create_dir_all(at.join("data")).unwrap();
    fs::write(at.join("library.json"), "{}").unwrap();
    fs::write(at.join("data/tasks.jsonl"), text).unwrap();
    at.to_string_lossy().to_string()
  }

  #[test]
  fn commits_and_pushes_the_library_and_nothing_else() {
    let top = scratch("commit");
    let (remote, home) = (top.join("remote"), top.join("home"));
    fs::create_dir_all(&remote).unwrap();
    fs::create_dir_all(&home).unwrap();
    git(&remote, &["init", "-q", "--bare", "-b", "main"]).unwrap();
    set_up(&home);
    let lib = library(&home.join("我的 资料库"), "a\n");
    fs::write(home.join("stray.txt"), "x").unwrap();
    // No remote yet: kept here.
    assert_eq!(library_commit(lib.clone(), "day 1".into()).unwrap(), "committed");
    assert!(git(&home, &["status", "--porcelain"]).unwrap().contains("stray.txt"));
    assert_eq!(library_commit(lib.clone(), "again".into()).unwrap(), "same");
    git(&home, &["remote", "add", "origin", &remote.to_string_lossy()]).unwrap();
    git(&home, &["push", "-q", "-u", "origin", "main"]).unwrap();
    library(&home.join("我的 资料库"), "a\nb\n");
    assert_eq!(library_commit(lib.clone(), "day 2".into()).unwrap(), "pushed");
    let r = library_repo(lib.clone()).unwrap().unwrap();
    assert!(r.only_libraries && !r.ahead && r.last.is_some());
    // Something like a key stays on this computer.
    library(&home.join("我的 资料库"), &format!("a\nsk-{}\n", "A1b2C3d4E5f6G7h8"));
    assert_eq!(library_commit(lib.clone(), "day 3".into()).unwrap(), "key");
    assert!(library_repo(lib.clone()).unwrap().unwrap().ahead);
    // A project that merely has a library inside is not the app's to commit.
    fs::create_dir_all(home.join("src")).unwrap();
    fs::write(home.join("src/a.rs"), "").unwrap();
    assert!(library_repo(lib.clone()).unwrap().unwrap().only_libraries);
    git(&home, &["add", "src"]).unwrap();
    assert!(!library_repo(lib).unwrap().unwrap().only_libraries);
  }

  #[test]
  fn looks_at_a_folder_without_reading_other_files() {
    let d = scratch("look");
    fs::write(d.join("README.md"), "# 项目\n").unwrap();
    fs::write(d.join(".env"), "SECRET=1").unwrap();
    fs::create_dir_all(d.join("node_modules")).unwrap();
    fs::write(d.join("node_modules/x.js"), "").unwrap();
    fs::create_dir_all(d.join("src")).unwrap();
    fs::write(d.join("src/main.rs"), "secret text").unwrap();
    set_up(&d);
    git(&d, &["add", "README.md"]).unwrap();
    git(&d, &["commit", "-q", "-m", "first step"]).unwrap();
    let l = folder_look(d.to_string_lossy().to_string()).unwrap();
    assert_eq!(l.readme.as_deref(), Some("# 项目\n"));
    assert!(l.log.len() == 1 && l.log[0].ends_with("first step"));
    let mut names: Vec<_> = l.files.iter().map(|f| f.0.as_str()).collect();
    names.sort();
    assert_eq!(names, ["README.md", "src/main.rs"]);
    assert!(folder_look("relative".into()).is_err());
  }
}
