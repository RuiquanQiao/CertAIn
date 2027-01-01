mod claude;
mod folders;
mod library_git;
mod linked;
mod library;
mod pointers;
mod presence;
mod secrets;
mod titlebar;
mod voice;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    // `tauri-plugin-http` lets the agent's `fetch_url` / `web_search` tools
    // make cross-origin requests from Rust, bypassing the webview's CORS
    // restrictions (which were blocking every search backend).
    .plugin(tauri_plugin_http::init())
    // `tauri-plugin-opener` opens external URLs (e.g. links in a task's notes)
    // in the system browser — a plain `<a target="_blank">` does nothing in the
    // webview.
    .plugin(tauri_plugin_opener::init())
    .invoke_handler(tauri::generate_handler![
      library::library_read,
      library::library_write,
      library::library_browse,
      library::library_home,
      library::inbox_list,
      library::inbox_done,
      folders::folder_list,
      folders::folder_read,
      linked::linked_read,
      library_git::library_repo,
      library_git::library_commit,
      presence::presence_kind,
      presence::presence_key,
      secrets::secret_get,
      secrets::secret_set,
      secrets::secret_delete,
      claude::claude_status,
      claude::claude_start,
      claude::claude_login,
      claude::claude_send,
      claude::claude_stop,
      titlebar::titlebar_max_button,
      pointers::window_pointers,
      voice::voice_status,
      voice::voice_install,
      voice::voice_install_stop,
      voice::voice_remove,
      voice::voice_text
    ])
    .manage(claude::Runs::default())
    .on_page_load(|webview, payload| {
      if payload.event() == tauri::webview::PageLoadEvent::Started {
        claude::stop_all(&webview.state::<claude::Runs>());
      }
    })
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      #[cfg(windows)]
      if let Some(main) = app.get_webview_window("main") {
        voice::may_listen(&main)?;
      }
      Ok(())
    })
    .build(tauri::generate_context!())
    .expect("error while running tauri application")
    .run(|app, event| {
      if let tauri::RunEvent::Exit = event {
        claude::stop_all(&app.state::<claude::Runs>());
      }
    });
}
