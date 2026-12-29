//! Running the user's own Claude Code (docs/ai-agent.md, "Claude Code").
//!
//! The app starts the `claude` the user installed, signed in as they already
//! are; it never reads or keeps their credentials. One process answers one
//! message. The page supplies the conversation and a model name. Everything
//! that decides what the process may do is fixed here: no built-in tools
//! except web search, none of the machine's own Claude configuration, nothing
//! saved as a session.
use serde::Serialize;
use std::collections::HashMap;
use std::env;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::{Manager, State};

type Running = Arc<Mutex<Child>>;

#[derive(Default)]
pub struct Runs(Mutex<HashMap<String, (Running, ChildStdin)>>);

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

#[tauri::command(async)]
pub fn claude_status() -> ClaudeStatus {
  let mut out = ClaudeStatus { installed: false, logged_in: false, plan: None };
  let Some(exe) = find_claude() else { return out };
  out.installed = true;
  if let Ok(o) = command(&exe).args(["auth", "status"]).stdin(Stdio::null()).output() {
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

#[tauri::command(async)]
pub fn claude_start(
  app: tauri::AppHandle, runs: State<'_, Runs>, id: String, model: String, effort: String, web: bool,
  on_event: Channel<ClaudeEvent>,
) -> Result<(), String> {
  let exe = find_claude().ok_or("notInstalled")?;
  let mut child = command(&exe)
    .args(args(&model, &effort, web)?)
    .current_dir(own_folder(&app))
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
  runs.0.lock().map_err(|e| e.to_string())?.insert(id.clone(), (child.clone(), stdin));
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
    let code = child.lock().ok().and_then(|mut c| {
      let _ = c.kill();
      c.wait().ok()
    });
    let _ = on_event.send(ClaudeEvent::Exit { code: code.and_then(|s| s.code()), stderr: errors.join().unwrap_or_default() });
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
  runs.0.lock().map_err(|e| e.to_string())?.insert(id.clone(), (child.clone(), stdin));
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
  let (_, stdin) = r.get_mut(&id).ok_or("ended")?;
  stdin.write_all(line.as_bytes()).and_then(|_| stdin.write_all(b"\n")).and_then(|_| stdin.flush()).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn claude_stop(runs: State<'_, Runs>, id: String) {
  let run = runs.0.lock().ok().and_then(|mut r| r.remove(&id));
  if let Some((child, _)) = run {
    if let Ok(mut c) = child.lock() {
      let _ = c.kill();
    }
  }
}

/// A reload of the page (switching libraries) forgets the runs it had, and a
/// closed app has no use for them: end them.
pub fn stop_all(runs: &Runs) {
  if let Ok(mut r) = runs.0.lock() {
    for (_, (child, _)) in r.drain() {
      if let Ok(mut c) = child.lock() {
        let _ = c.kill();
      }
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

  #[test]
  fn the_page_cannot_add_options() {
    assert!(args("--dangerously-skip-permissions", "", true).is_err());
    assert!(args("opus --tools Bash", "", true).is_err());
    assert!(args("", "--tools", true).is_err());
    assert_eq!(args("claude-opus-5-6[1m]", "", false).unwrap().last().unwrap(), "claude-opus-5-6[1m]");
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
