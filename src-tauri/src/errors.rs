//! What goes wrong, in a file on this computer. Nothing is ever sent from here.
use std::path::PathBuf;
use tauri::{plugin::TauriPlugin, AppHandle, Manager, Runtime};
use tauri_plugin_log::{Builder, RotationStrategy, Target, TargetKind, TimezoneStrategy};

const NAME: &str = "certain";
const MOST: usize = 4000;

pub fn plugin<R: Runtime>() -> TauriPlugin<R> {
  std::panic::set_hook(Box::new(|p| log::error!("panic {p}")));
  Builder::default()
    .clear_targets()
    .target(Target::new(TargetKind::LogDir { file_name: Some(NAME.into()) }))
    .timezone_strategy(TimezoneStrategy::UseLocal)
    .max_file_size(1_000_000)
    .rotation_strategy(RotationStrategy::KeepOne)
    .level(log::LevelFilter::Error)
    .level_for("app_lib", log::LevelFilter::Info)
    .build()
}

#[tauri::command]
pub fn app_started(build: String) {
  log::info!("started {} on {}", clip(&build), std::env::consts::OS);
}

#[tauri::command]
pub fn error_note(text: String) {
  log::error!("{}", clip(&text));
}

/// Where the file is, for showing it in its folder.
#[tauri::command]
pub fn error_log(app: AppHandle) -> Result<PathBuf, String> {
  Ok(app.path().app_log_dir().map_err(|e| e.to_string())?.join(format!("{NAME}.log")))
}

fn clip(s: &str) -> String {
  s.chars().take(MOST).collect()
}

#[cfg(test)]
mod tests {
  #[test]
  fn a_long_note_is_cut_between_characters() {
    assert_eq!(super::clip(&"错".repeat(5000)).chars().count(), super::MOST);
    assert_eq!(super::clip("short"), "short");
  }
}
