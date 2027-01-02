//! Running the user's own Claude Code (docs/ai-runtime.md 1.1).
//!
//! The app starts the `claude` the user installed, signed in as they already
//! are; it never reads or keeps their credentials. One process answers one
//! message. The page supplies the conversation and a model name. Everything
//! that decides what the process may do is fixed here: no built-in tools
//! except web search, none of the machine's own Claude configuration, nothing
//! saved as a session.
//!
//! Work handed over with a skill (`claude_work`) is the other kind: it changes
//! files, so it is the user's Claude Code as they set it up, with their skills,
//! instructions and permission rules, in one folder they agreed to.
use serde::Serialize;
use std::collections::HashMap;
use std::env;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::ipc::Channel;
use tauri::{Manager, State};

type Running = Arc<Mutex<Child>>;

struct Run {
  child: Running,
  stdin: ChildStdin,
  /// Waiting for the browser, rather than answering a message.
  login: bool,
}
#[derive(Default)]
pub struct Runs(Mutex<HashMap<String, Run>>);

/// How long one that was told to stop may take to finish by itself.
const GRACE: Duration = Duration::from_secs(15);

impl Run {
  /// End it, by asking. An access token lasts some hours; once it has run out,
  /// whichever `claude` starts next trades the refresh token for a new pair and
  /// the old one is void from then on. Killed between the two, it leaves the
  /// void one on disk, and the user has to sign in again. So it is told to
  /// stop and its input closed, on which it leaves by itself.
  fn end(self) {
    let Run { child, mut stdin, login } = self;
    if login {
      if let Ok(mut c) = child.lock() {
        let _ = c.kill();
      }
      return;
    }
    let _ = stdin.write_all(INTERRUPT).and_then(|_| stdin.flush());
    drop(stdin);
    std::thread::spawn(move || {
      wait(&child, GRACE);
    });
  }
}
const INTERRUPT: &[u8] = b"{\"type\":\"control_request\",\"request_id\":\"stop\",\"request\":{\"subtype\":\"interrupt\"}}\n";

/// Wait for it to leave, and make it once `patience` runs out.
fn wait(child: &Running, patience: Duration) -> Option<i32> {
  let since = Instant::now();
  loop {
    {
      let mut c = child.lock().ok()?;
      if let Ok(Some(s)) = c.try_wait() {
        return s.code();
      }
      if since.elapsed() > patience {
        let _ = c.kill();
        return c.wait().ok().and_then(|s| s.code());
      }
    }
    std::thread::sleep(Duration::from_millis(50));
  }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum ClaudeEvent {
  Line { text: String },
  Exit { code: Option<i32>, stderr: String },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeStatus {
  installed: bool,
  logged_in: bool,
  /// "max", "pro", … when signed in with a subscription.
  plan: Option<String>,
}

fn find_claude() -> Option<PathBuf> {
  let mut dirs: Vec<PathBuf> = env::var_os("PATH").map(|p| env::split_paths(&p).collect()).unwrap_or_default();
  // A desktop app does not always get the PATH a terminal has.
  if let Some(home) = env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from) {
    dirs.push(home.join(".local").join("bin"));
    dirs.push(home.join(".claude").join("local"));
    dirs.push(home.join(".npm-global").join("bin"));
  }
  if let Some(data) = env::var_os("APPDATA") {
    dirs.push(PathBuf::from(data).join("npm"));
  }
  if !cfg!(windows) {
    dirs.push("/opt/homebrew/bin".into());
    dirs.push("/usr/local/bin".into());
  }
  for d in dirs.iter().filter(|d| d.is_absolute()) {
    // npm puts a .cmd on the PATH; the program itself is run instead, so no
    // argument ever passes through cmd.exe.
    let candidates = if cfg!(windows) {
      vec![d.join("claude.exe"), d.join("node_modules/@anthropic-ai/claude-code/bin/claude.exe")]
    } else {
      vec![d.join("claude")]
    };
    if let Some(p) = candidates.into_iter().find(|p| p.is_file()) {
      return Some(p);
    }
  }
  None
}

/// A folder of the app's own, so no project's instructions are picked up.
fn own_folder(app: &tauri::AppHandle) -> PathBuf {
  app.path().app_local_data_dir().ok().filter(|d| d.is_dir()).unwrap_or_else(env::temp_dir)
}

fn command(exe: &PathBuf) -> Command {
  let mut c = Command::new(exe);
  // Set when CertAIn itself was started from inside a Claude session: this is
  // a separate one.
  for k in ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SESSION_ID", "CLAUDE_CODE_CHILD_SESSION"] {
    c.env_remove(k);
  }
  #[cfg(windows)]
  {
    use std::os::windows::process::CommandExt;
    c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
  }
  c
}

/// For questions Claude Code answers from this computer alone. With no way out
/// it cannot begin to renew the sign-in, which `auth status` would otherwise
/// begin and not wait for (see `Run::end`); that it cannot reach the service
/// leaves the sign-in as it is.
fn offline(c: &mut Command) -> &mut Command {
  for k in ["HTTPS_PROXY", "HTTP_PROXY", "https_proxy", "http_proxy"] {
    c.env(k, "http://127.0.0.1:9");
  }
  for k in ["NO_PROXY", "no_proxy"] {
    c.env_remove(k);
  }
  c
}

#[tauri::command(async)]
pub fn claude_status() -> ClaudeStatus {
  let mut out = ClaudeStatus { installed: false, logged_in: false, plan: None };
  let Some(exe) = find_claude() else { return out };
  out.installed = true;
  if let Ok(o) = offline(&mut command(&exe)).args(["auth", "status"]).stdin(Stdio::null()).output() {
    if let Ok(v) = serde_json::from_slice::<serde_json::Value>(&o.stdout) {
      out.logged_in = v["loggedIn"].as_bool().unwrap_or(false);
      out.plan = v["subscriptionType"].as_str().map(str::to_owned);
    }
  }
  out
}

fn args(model: &str, effort: &str, web: bool) -> Result<Vec<String>, String> {
  let mut a: Vec<String> = [
    "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
    "--include-partial-messages", "--no-session-persistence", "--disable-slash-commands",
    "--setting-sources", "", "--strict-mcp-config",
    "--mcp-config", r#"{"mcpServers":{"certain":{"type":"sdk","name":"certain"}}}"#,
    "--allowedTools", "mcp__certain__*,WebSearch,WebFetch",
    "--tools", if web { "WebSearch,WebFetch" } else { "" },
  ]
  .map(String::from)
  .to_vec();
  if !model.is_empty() {
    // The value is a model name and nothing that could read as another option.
    let ok = |c: char| c.is_ascii_alphanumeric() || "-._[]".contains(c);
    if model.starts_with('-') || !model.chars().all(ok) {
      return Err("model".into());
    }
    a.extend(["--model".into(), model.into()]);
  }
  if !effort.is_empty() {
    if !["low", "medium", "high", "xhigh", "max"].contains(&effort) {
      return Err("effort".into());
    }
    a.extend(["--effort".into(), effort.into()]);
  }
  Ok(a)
}

/// For work with a skill. Files in the folder may be changed; what commands may
/// run is up to the rules the user gave Claude Code, and what those would ask
/// about is refused, since nobody is there to answer.
fn work_args() -> Vec<String> {
  [
    "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
    "--no-session-persistence", "--strict-mcp-config", "--permission-mode", "acceptEdits",
    "--disallowedTools", "AskUserQuestion",
  ]
  .map(String::from)
  .to_vec()
}

/// A folder that is there, given in full, and no whole drive.
fn work_folder(path: &str) -> Result<PathBuf, String> {
  let p = PathBuf::from(path);
  if p.is_absolute() && p.parent().is_some() && p.is_dir() { Ok(p) } else { Err("folder".into()) }
}

#[tauri::command(async)]
pub fn claude_work(
  app: tauri::AppHandle, runs: State<'_, Runs>, id: String, folder: String, on_event: Channel<ClaudeEvent>,
) -> Result<(), String> {
  let exe = find_claude().ok_or("notInstalled")?;
  let mut cmd = command(&exe);
  cmd.args(work_args()).current_dir(work_folder(&folder)?);
  run(app, &runs, id, cmd, on_event)
}

#[tauri::command(async)]
pub fn claude_start(
  app: tauri::AppHandle, runs: State<'_, Runs>, id: String, model: String, effort: String, web: bool,
  ask_only: Option<bool>, on_event: Channel<ClaudeEvent>,
) -> Result<(), String> {
  let exe = find_claude().ok_or("notInstalled")?;
  let mut cmd = command(&exe);
  if ask_only == Some(true) {
    offline(&mut cmd);
  }
  cmd.args(args(&model, &effort, web)?).current_dir(own_folder(&app));
  run(app, &runs, id, cmd, on_event)
}

fn run(app: tauri::AppHandle, runs: &Runs, id: String, mut cmd: Command, on_event: Channel<ClaudeEvent>) -> Result<(), String> {
  let mut child = cmd
    .stdin(Stdio::piped())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped())
    .spawn()
    .map_err(|e| e.to_string())?;
  let (Some(stdin), Some(stdout), Some(mut stderr)) = (child.stdin.take(), child.stdout.take(), child.stderr.take())
  else {
    return Err("pipes".into());
  };
  let child: Running = Arc::new(Mutex::new(child));
  runs.0.lock().map_err(|e| e.to_string())?.insert(id.clone(), Run { child: child.clone(), stdin, login: false });
  let errors = std::thread::spawn(move || {
    let mut b = Vec::new();
    let _ = stderr.read_to_end(&mut b);
    String::from_utf8_lossy(&b).trim().to_string()
  });
  std::thread::spawn(move || {
    for line in BufReader::new(stdout).split(b'\n').map_while(Result::ok) {
      let text = String::from_utf8_lossy(&line).trim().to_string();
      // The page is gone: nobody is left to answer.
      if !text.is_empty() && on_event.send(ClaudeEvent::Line { text }).is_err() {
        break;
      }
    }
    if let Ok(mut r) = app.state::<Runs>().0.lock() {
      r.remove(&id); // also closes its input
    }
    let code = wait(&child, GRACE);
    let _ = on_event.send(ClaudeEvent::Exit { code, stderr: errors.join().unwrap_or_default() });
  });
  Ok(())
}

/// Sign in with Claude Code's own command, which opens the browser and waits
/// for the user to confirm there. Resolves once it is over: the sign-in is
/// between Claude Code and the browser, and nothing of it passes through here.
/// `claude_stop` with the same id calls it off (the error is then "cancelled").
#[tauri::command]
pub async fn claude_login(app: tauri::AppHandle, id: String) -> Result<(), String> {
  tauri::async_runtime::spawn_blocking(move || {
    let exe = find_claude().ok_or("notInstalled")?;
    login(command(&exe).args(["auth", "login"]).current_dir(own_folder(&app)), &app.state::<Runs>(), id)
  })
  .await
  .map_err(|e| e.to_string())?
}

fn login(cmd: &mut Command, runs: &Runs, id: String) -> Result<(), String> {
  // Its input stays open: it also listens there, for a code typed by hand.
  let mut child = cmd.stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::piped()).spawn().map_err(|e| e.to_string())?;
  let (Some(stdin), Some(mut stderr)) = (child.stdin.take(), child.stderr.take()) else {
    return Err("pipes".into());
  };
  let child: Running = Arc::new(Mutex::new(child));
  runs.0.lock().map_err(|e| e.to_string())?.insert(id.clone(), Run { child: child.clone(), stdin, login: true });
  let (said, errors) = std::sync::mpsc::channel();
  std::thread::spawn(move || {
    let mut b = Vec::new();
    let _ = stderr.read_to_end(&mut b);
    let _ = said.send(String::from_utf8_lossy(&b).trim().to_string());
  });
  // Asked now and then rather than waited for, so that it can be stopped.
  let status = loop {
    if let Some(s) = child.lock().map_err(|e| e.to_string())?.try_wait().map_err(|e| e.to_string())? {
      break s;
    }
    std::thread::sleep(Duration::from_millis(150));
  };
  // Whoever stops it takes it off the list first.
  if runs.0.lock().map_err(|e| e.to_string())?.remove(&id).is_none() {
    return Err("cancelled".into());
  }
  if status.success() {
    return Ok(());
  }
  // The browser it opened may hold the other end; do not wait for that.
  Err(errors.recv_timeout(Duration::from_secs(1)).unwrap_or_default())
}

#[tauri::command(async)]
pub fn claude_send(runs: State<'_, Runs>, id: String, line: String) -> Result<(), String> {
  let mut r = runs.0.lock().map_err(|e| e.to_string())?;
  let stdin = &mut r.get_mut(&id).ok_or("ended")?.stdin;
  stdin.write_all(line.as_bytes()).and_then(|_| stdin.write_all(b"\n")).and_then(|_| stdin.flush()).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn claude_stop(runs: State<'_, Runs>, id: String) {
  let run = runs.0.lock().ok().and_then(|mut r| r.remove(&id));
  if let Some(run) = run {
    run.end();
  }
}

/// A reload of the page (switching libraries) forgets the runs it had, and a
/// closed app has no use for them: end them.
pub fn stop_all(runs: &Runs) {
  if let Ok(mut r) = runs.0.lock() {
    for (_, run) in r.drain() {
      run.end();
    }
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  /// Stands in for `claude auth login`.
  fn script(line: &str) -> Command {
    let mut c = Command::new(if cfg!(windows) { "cmd" } else { "sh" });
    c.args([if cfg!(windows) { "/c" } else { "-c" }, line]);
    c
  }

  #[test]
  fn a_login_reports_how_it_ended() {
    let runs = Runs::default();
    assert_eq!(login(&mut script("exit 0"), &runs, "a".into()), Ok(()));
    assert_eq!(login(&mut script("echo Login failed: no network>&2&& exit 1"), &runs, "b".into()), Err("Login failed: no network".into()));
    assert!(runs.0.lock().unwrap().is_empty());
  }

  #[test]
  fn a_login_can_be_called_off() {
    let runs = Arc::new(Runs::default());
    let r = runs.clone();
    // Waits on its input, as the real one does.
    let waiting = std::thread::spawn(move || login(&mut script(if cfg!(windows) { "set /p x=" } else { "read x" }), &r, "a".into()));
    while runs.0.lock().unwrap().is_empty() {
      std::thread::sleep(Duration::from_millis(20));
    }
    stop_all(&runs);
    assert_eq!(waiting.join().unwrap(), Err("cancelled".into()));
  }

  /// Stopped while it is renewing the sign-in, it still gets to write the new
  /// one down.
  #[test]
  fn a_run_finishes_what_it_is_writing() {
    let to = env::temp_dir().join(format!("certain-end-{}", std::process::id()));
    let _ = std::fs::remove_file(&to);
    let line = if cfg!(windows) {
      format!("ping -n 2 127.0.0.1 >nul & echo new>{}", to.display())
    } else {
      format!("sleep 1; echo new>{}", to.display())
    };
    let mut child = script(&line).stdin(Stdio::piped()).spawn().unwrap();
    let stdin = child.stdin.take().unwrap();
    let child: Running = Arc::new(Mutex::new(child));
    Run { child: child.clone(), stdin, login: false }.end();
    assert_eq!(wait(&child, GRACE), Some(0));
    assert!(to.is_file());
    let _ = std::fs::remove_file(&to);
  }

  #[test]
  fn one_that_will_not_leave_is_made_to() {
    let line = if cfg!(windows) { "ping -n 30 127.0.0.1 >nul" } else { "sleep 30" };
    let child: Running = Arc::new(Mutex::new(script(line).spawn().unwrap()));
    let since = Instant::now();
    wait(&child, Duration::from_millis(200));
    assert!(since.elapsed() < Duration::from_secs(10));
  }

  #[test]
  fn the_page_cannot_add_options() {
    assert!(args("--dangerously-skip-permissions", "", true).is_err());
    assert!(args("opus --tools Bash", "", true).is_err());
    assert!(args("", "--tools", true).is_err());
    assert_eq!(args("claude-opus-5-6[1m]", "", false).unwrap().last().unwrap(), "claude-opus-5-6[1m]");
  }

  #[test]
  fn work_is_done_in_a_folder_and_by_the_users_rules() {
    let here = env::temp_dir();
    assert!(work_folder(&here.display().to_string()).is_ok());
    let root = here.ancestors().last().unwrap().display().to_string();
    for bad in ["", "works", "..", root.as_str(), "/certain/not/there"] {
      assert!(work_folder(bad).is_err(), "{bad}");
    }
    let a = work_args();
    assert!(!a.iter().any(|x| x.contains("dangerously") || x == "bypassPermissions" || x == "--allowedTools" || x == "--setting-sources"));
  }

  #[test]
  fn no_file_or_shell_tools() {
    for web in [true, false] {
      let a = args("", "high", web).unwrap();
      let tools = &a[a.iter().position(|x| x == "--tools").unwrap() + 1];
      assert_eq!(tools, if web { "WebSearch,WebFetch" } else { "" });
    }
  }
}
