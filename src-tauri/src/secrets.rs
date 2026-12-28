//! API keys, kept by the system's own credential store (Windows Credential
//! Manager, macOS Keychain, the Secret Service on Linux), never in a file or
//! in the page's storage.

use keyring::{Entry, Error};

fn entry(app: &tauri::AppHandle, id: &str) -> Result<Entry, String> {
  if id.is_empty() || id.len() > 64 || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
    return Err("bad id".into());
  }
  // The identifier keeps a test copy's keys apart from the installed app's.
  Entry::new(&format!("{}.api-key", app.config().identifier), id).map_err(|e| e.to_string())
}

fn read(e: &Entry) -> Result<Option<String>, String> {
  match e.get_password() {
    Ok(s) => Ok(Some(s)),
    Err(Error::NoEntry) => Ok(None),
    Err(e) => Err(e.to_string()),
  }
}

fn remove(e: &Entry) -> Result<(), String> {
  match e.delete_credential() {
    Ok(()) | Err(Error::NoEntry) => Ok(()),
    Err(e) => Err(e.to_string()),
  }
}

#[tauri::command]
pub async fn secret_get(app: tauri::AppHandle, id: String) -> Result<Option<String>, String> {
  read(&entry(&app, &id)?)
}

#[tauri::command]
pub async fn secret_set(app: tauri::AppHandle, id: String, value: String) -> Result<(), String> {
  entry(&app, &id)?.set_password(&value).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn secret_delete(app: tauri::AppHandle, id: String) -> Result<(), String> {
  remove(&entry(&app, &id)?)
}

#[cfg(all(test, windows))]
mod tests {
  use super::*;

  #[test]
  fn a_key_is_kept_replaced_and_removed() {
    let e = Entry::new("ai.certain.test.api-key", &format!("t-{}", std::process::id())).unwrap();
    assert_eq!(read(&e).unwrap(), None);
    e.set_password("one").unwrap();
    e.set_password("two").unwrap();
    assert_eq!(read(&e).unwrap().as_deref(), Some("two"));
    remove(&e).unwrap();
    remove(&e).unwrap();
    assert_eq!(read(&e).unwrap(), None);
  }
}
