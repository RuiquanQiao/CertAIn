//! Turning speech into text on this computer (src/lib/voice.ts). The recogniser
//! (sherpa-onnx) and its model (SenseVoice) are not part of the app: they are
//! fetched once, when the user asks for it, from the project's own releases,
//! checked against the sums below and kept in the app's data folder. What is
//! said never leaves the computer.
use base64::Engine;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use tauri::ipc::Channel;
use tauri::Manager;
use tauri_plugin_http::reqwest;

struct Part {
  url: &'static str,
  sha256: &'static str,
  bytes: u64,
  /// How many leading folders the archive has, and what is wanted from it.
  strip: &'static str,
  want: &'static [&'static str],
}
const PARTS: [Part; 2] = [
  Part {
    url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.4/sherpa-onnx-v2.0.4-win-x64-shared-MT-Release-no-tts.tar.bz2",
    sha256: "156c0bc9d11c2e487988af145b1884e52b407930e4fbe5f0ff16fb65c7a639a8",
    bytes: 32_427_158,
    strip: "--strip-components=2",
    want: &["*/bin/sherpa-onnx-offline.exe", "*/bin/*.dll"],
  },
  Part {
    url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17.tar.bz2",
    sha256: "7d1efa2138a65b0b488df37f8b89e3d91a60676e416f515b952358d83dfd347e",
    bytes: 163_002_883,
    strip: "--strip-components=1",
    want: &["*/model.int8.onnx", "*/tokens.txt", "*/LICENSE"],
  },
];
const EXE: &str = "sherpa-onnx-offline.exe";
/// Written last: everything before it is there and whole.
const READY: &str = "ready";

static BUSY: AtomicBool = AtomicBool::new(false);
static STOP: AtomicBool = AtomicBool::new(false);
static COUNT: AtomicU64 = AtomicU64::new(0);

fn folder(app: &tauri::AppHandle) -> Result<PathBuf, String> {
  Ok(app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("voice"))
}
fn quiet(exe: &Path) -> Command {
  #[allow(unused_mut)]
  let mut c = Command::new(exe);
  #[cfg(windows)]
  {
    use std::os::windows::process::CommandExt;
    c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
  }
  c
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceStatus {
  /// There is a recogniser for this kind of computer.
  possible: bool,
  ready: bool,
  /// What there is to fetch.
  bytes: u64,
}
#[tauri::command]
pub fn voice_status(app: tauri::AppHandle) -> VoiceStatus {
  VoiceStatus {
    possible: cfg!(all(windows, target_arch = "x86_64")),
    ready: folder(&app).map(|d| d.join(READY).is_file()).unwrap_or(false),
    bytes: PARTS.iter().map(|p| p.bytes).sum(),
  }
}

async fn fetch(part: &Part, to: &Path, before: u64, on_progress: &Channel<u64>) -> Result<(), String> {
  let mut got = reqwest::get(part.url).await.and_then(|r| r.error_for_status()).map_err(|e| e.to_string())?;
  let mut file = fs::File::create(to).map_err(|e| e.to_string())?;
  let mut sum = Sha256::new();
  let (mut n, mut told) = (0u64, 0u64);
  while let Some(chunk) = got.chunk().await.map_err(|e| e.to_string())? {
    if STOP.load(Ordering::Relaxed) {
      return Err("stopped".into());
    }
    n += chunk.len() as u64;
    if n > part.bytes {
      return Err("checksum".into());
    }
    sum.update(&chunk);
    file.write_all(&chunk).map_err(|e| e.to_string())?;
    if n - told > 1_000_000 {
      told = n;
      let _ = on_progress.send(before + n);
    }
  }
  let hex: String = sum.finalize().iter().map(|b| format!("{b:02x}")).collect();
  if hex != part.sha256 {
    return Err("checksum".into());
  }
  Ok(())
}
fn unpack(part: &Part, archive: &Path, to: &Path) -> Result<(), String> {
  // Part of Windows since version 10.
  let root = std::env::var_os("SystemRoot").map(PathBuf::from).unwrap_or_else(|| "C:\\Windows".into());
  let out = quiet(&root.join("System32").join("tar.exe")).arg("-xf").arg(archive).arg("-C").arg(to).arg(part.strip).args(part.want).output().map_err(|e| e.to_string())?;
  if out.status.success() { Ok(()) } else { Err(String::from_utf8_lossy(&out.stderr).chars().take(300).collect()) }
}
async fn install(dir: &Path, on_progress: &Channel<u64>) -> Result<(), String> {
  let _ = fs::remove_dir_all(dir);
  fs::create_dir_all(dir).map_err(|e| e.to_string())?;
  let mut before = 0;
  for part in &PARTS {
    let archive = dir.join("part.tar.bz2");
    fetch(part, &archive, before, on_progress).await?;
    unpack(part, &archive, dir)?;
    fs::remove_file(&archive).map_err(|e| e.to_string())?;
    before += part.bytes;
    let _ = on_progress.send(before);
  }
  if !dir.join(EXE).is_file() || !dir.join("model.int8.onnx").is_file() || !dir.join("tokens.txt").is_file() {
    return Err("incomplete".into());
  }
  fs::write(dir.join(READY), PARTS[0].url).map_err(|e| e.to_string())
}
#[tauri::command]
pub async fn voice_install(app: tauri::AppHandle, on_progress: Channel<u64>) -> Result<(), String> {
  if !cfg!(all(windows, target_arch = "x86_64")) {
    return Err("unsupported".into());
  }
  if BUSY.swap(true, Ordering::SeqCst) {
    return Err("busy".into());
  }
  STOP.store(false, Ordering::Relaxed);
  let dir = folder(&app);
  let done = match &dir {
    Ok(d) => install(d, &on_progress).await,
    Err(e) => Err(e.clone()),
  };
  // Nothing half fetched is left behind.
  if let (Err(_), Ok(d)) = (&done, &dir) {
    let _ = fs::remove_dir_all(d);
  }
  BUSY.store(false, Ordering::SeqCst);
  done
}
#[tauri::command]
pub fn voice_install_stop() {
  STOP.store(true, Ordering::Relaxed);
}
/// Take the recogniser and its model off this computer again.
#[tauri::command]
pub fn voice_remove(app: tauri::AppHandle) -> Result<(), String> {
  if BUSY.load(Ordering::SeqCst) {
    return Err("busy".into());
  }
  let dir = folder(&app)?;
  if dir.exists() { fs::remove_dir_all(dir).map_err(|e| e.to_string()) } else { Ok(()) }
}

/// The text of each recording: 16 kHz mono WAV files in base64, each short
/// enough to be recognised in one go.
#[tauri::command]
pub async fn voice_text(app: tauri::AppHandle, wavs: Vec<String>) -> Result<Vec<String>, String> {
  let dir = folder(&app)?;
  if !dir.join(READY).is_file() {
    return Err("absent".into());
  }
  tauri::async_runtime::spawn_blocking(move || recognise(&dir, &wavs)).await.map_err(|e| e.to_string())?
}
fn recognise(dir: &Path, wavs: &[String]) -> Result<Vec<String>, String> {
  let n = COUNT.fetch_add(1, Ordering::Relaxed);
  let mut files: Vec<PathBuf> = vec![];
  let result = (|| {
    for (i, w) in wavs.iter().enumerate() {
      let bytes = base64::engine::general_purpose::STANDARD.decode(w).map_err(|e| e.to_string())?;
      let path = dir.join(format!("said-{}-{n}-{i}.wav", std::process::id()));
      files.push(path.clone());
      fs::write(&path, bytes).map_err(|e| e.to_string())?;
    }
    let names = files.iter().map(|f| f.file_name().unwrap_or_default());
    let threads = std::thread::available_parallelism().map(|n| (n.get() / 2).clamp(1, 4)).unwrap_or(2);
    // From its own folder, with plain names: the folder may hold characters the program cannot read.
    let out = quiet(&dir.join(EXE))
      .current_dir(dir)
      .args(["--tokens=tokens.txt", "--sense-voice-model=model.int8.onnx", "--sense-voice-use-itn=1"])
      .arg(format!("--num-threads={threads}"))
      .args(names)
      .output()
      .map_err(|e| e.to_string())?;
    let said = format!("{}\n{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    let texts = texts(&said);
    if texts.len() != wavs.len() {
      return Err(format!("recogniser: {}", said.trim().chars().rev().take(300).collect::<Vec<_>>().into_iter().rev().collect::<String>()));
    }
    Ok(texts)
  })();
  for f in files {
    let _ = fs::remove_file(f);
  }
  result
}
/// One line of JSON for each recording, among other output.
fn texts(out: &str) -> Vec<String> {
  out.lines().filter_map(|l| serde_json::from_str::<serde_json::Value>(l.trim()).ok()).filter_map(|v| v.get("text").and_then(|t| t.as_str()).map(|t| t.trim().to_string())).collect()
}

/// The microphone, for the app's own page, without the browser's own question:
/// it is only ever asked for by the user pressing the button to record, and
/// Windows' privacy settings still have the last word.
#[cfg(windows)]
pub fn may_listen(window: &tauri::WebviewWindow) -> tauri::Result<()> {
  use webview2_com::{take_pwstr, Microsoft::Web::WebView2::Win32::*, PermissionRequestedEventHandler};
  window.with_webview(|w| unsafe {
    let Ok(view) = w.controller().CoreWebView2() else { return };
    let mut token = 0;
    let _ = view.add_PermissionRequested(
      &PermissionRequestedEventHandler::create(Box::new(|_, args| {
        let Some(args) = args else { return Ok(()) };
        let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
        args.PermissionKind(&mut kind)?;
        let mut uri = windows::core::PWSTR::null();
        args.Uri(&mut uri)?;
        if kind == COREWEBVIEW2_PERMISSION_KIND_MICROPHONE && own_page(&take_pwstr(uri)) {
          args.SetState(COREWEBVIEW2_PERMISSION_STATE_ALLOW)?;
        }
        Ok(())
      })),
      &mut token,
    );
  })
}
#[cfg(any(windows, test))]
fn own_page(uri: &str) -> bool {
  let host = uri.strip_prefix("http://").unwrap_or("").split('/').next().unwrap_or("");
  host == "tauri.localhost" || (cfg!(debug_assertions) && host.starts_with("localhost:"))
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn reads_one_text_a_recording() {
    let out = "Creating recognizer ...\n{\"lang\": \"<|zh|>\", \"text\": \" 洗衣服花了半个小时。\", \"tokens\":[\"洗\"]}\n----\n{\"text\": \"Hi.\"}\nElapsed seconds: 0.2\n{not json}";
    assert_eq!(texts(out), ["洗衣服花了半个小时。", "Hi."]);
  }

  #[test]
  fn only_the_apps_own_page_may_listen() {
    assert!(own_page("http://tauri.localhost/"));
    assert!(!own_page("https://tauri.localhost.evil.example/"));
    assert!(!own_page("http://tauri.localhost.evil.example/"));
  }
}
