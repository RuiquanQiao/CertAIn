//! Commits the library where its folder is kept in a git repository
//! (docs/library.md).
use regex::Regex;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::Command;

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
  let key = Regex::new(r"(?m)^\+.*(\bsk-[A-Za-z0-9_-]{16}|\bre_[A-Za-z0-9]{16}|gh[pousr]_[A-Za-z0-9]{20}|github_pat_|AIza[A-Za-z0-9_-]{30}|AKIA[A-Z0-9]{16}|-----BEGIN [A-Z ]*PRIVATE KEY)").unwrap();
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
  use std::fs;

  fn scratch(name: &str) -> PathBuf {
    let d = Path::new(env!("CARGO_MANIFEST_DIR")).join("target").join("library-git-test").join(name);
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
    // The address of an article is not a key ("…-risk-…", "…-task-…").
    library(&home.join("我的 资料库"), "a\nhttps://example.org/elevated-risk-of-failures-in-orbit\n");
    assert_eq!(library_commit(lib.clone(), "day 3".into()).unwrap(), "pushed");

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
}
