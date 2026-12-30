//! Is it the user sitting here? Windows Hello and Touch ID, for opening the
//! diary without typing its password. What comes back is a secret that can only
//! be had after the user has been recognised; the page wraps the diary's key
//! with it (src/lib/diary/presence.ts). The password goes on working beside it.
//!
//! Errors are codes: `cancelled`, `missing` (nothing was set up here), or the
//! system's own words.

fn name(app: &tauri::AppHandle, id: &str) -> Result<String, String> {
  if id.is_empty() || id.len() > 64 || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
    return Err("bad id".into());
  }
  Ok(format!("{}.{id}", app.config().identifier))
}

/// `hello`, `touchid`, or nothing when this computer has neither set up.
#[tauri::command]
pub async fn presence_kind() -> Option<&'static str> {
  tauri::async_runtime::spawn_blocking(system::kind).await.ok().flatten()
}

/// Asks the user to show who they are. `create`: set it up, replacing what was
/// there. The same `id` and `challenge` give the same secret every time.
#[tauri::command]
pub async fn presence_key(app: tauri::AppHandle, id: String, challenge: Vec<u8>, reason: String, create: bool) -> Result<Vec<u8>, String> {
  let name = name(&app, &id)?;
  tauri::async_runtime::spawn_blocking(move || system::key(&name, &challenge, &reason, create)).await.map_err(|e| e.to_string())?
}

/// The key pair lives in the TPM and signs only after Windows Hello; the
/// signature (RSA PKCS #1 v1.5, the same every time) is the secret.
#[cfg(windows)]
mod system {
  use std::sync::atomic::{AtomicBool, Ordering};
  use std::sync::Arc;
  use windows::core::{Array, HSTRING};
  use windows::Security::Credentials::{KeyCredentialCreationOption, KeyCredentialManager, KeyCredentialStatus};
  use windows::Security::Cryptography::CryptographicBuffer;
  use windows::Win32::UI::WindowsAndMessaging::{AllowSetForegroundWindow, FindWindowW, SetForegroundWindow, ASFW_ANY};

  pub fn kind() -> Option<&'static str> {
    KeyCredentialManager::IsSupportedAsync().and_then(|o| o.get()).unwrap_or(false).then_some("hello")
  }

  fn check(s: KeyCredentialStatus) -> Result<(), String> {
    match s {
      KeyCredentialStatus::Success => Ok(()),
      KeyCredentialStatus::UserCanceled | KeyCredentialStatus::UserPrefersPassword => Err("cancelled".into()),
      KeyCredentialStatus::NotFound => Err("missing".into()),
      s => Err(format!("Windows Hello: {}", s.0)),
    }
  }

  /// Windows opens its prompt behind the window that asked for it. The user has
  /// just pressed a button here, so the prompt may come to the front.
  struct InFront(Arc<AtomicBool>);
  impl InFront {
    fn new() -> Self {
      let going = Arc::new(AtomicBool::new(true));
      let still = going.clone();
      let _ = unsafe { AllowSetForegroundWindow(ASFW_ANY) };
      std::thread::spawn(move || {
        for _ in 0..50 {
          if !still.load(Ordering::Relaxed) {
            return;
          }
          if let Ok(w) = unsafe { FindWindowW(&HSTRING::from("Credential Dialog Xaml Host"), None) } {
            let _ = unsafe { SetForegroundWindow(w) };
            return;
          }
          std::thread::sleep(std::time::Duration::from_millis(100));
        }
      });
      InFront(going)
    }
  }
  impl Drop for InFront {
    fn drop(&mut self) {
      self.0.store(false, Ordering::Relaxed);
    }
  }

  pub fn key(name: &str, challenge: &[u8], _reason: &str, create: bool) -> Result<Vec<u8>, String> {
    let e = |e: windows::core::Error| e.message();
    let name = HSTRING::from(name);
    let got = if create {
      let _front = InFront::new();
      KeyCredentialManager::RequestCreateAsync(&name, KeyCredentialCreationOption::ReplaceExisting).and_then(|o| o.get()).map_err(e)?
    } else {
      KeyCredentialManager::OpenAsync(&name).and_then(|o| o.get()).map_err(e)?
    };
    check(got.Status().map_err(e)?)?;
    let what = CryptographicBuffer::CreateFromByteArray(challenge).map_err(e)?;
    let _front = InFront::new();
    let signed = got.Credential().and_then(|c| c.RequestSignAsync(&what)).and_then(|o| o.get()).map_err(e)?;
    check(signed.Status().map_err(e)?)?;
    let mut out = Array::<u8>::new();
    CryptographicBuffer::CopyToByteArray(&signed.Result().map_err(e)?, &mut out).map_err(e)?;
    if out.is_empty() {
      return Err("Windows Hello: empty".into());
    }
    Ok(out.to_vec())
  }

  #[cfg(test)]
  mod tests {
    /// Asks nothing of the user: a name that was never set up is not found.
    #[test]
    fn what_was_never_set_up_is_missing() {
      if super::kind().is_some() {
        assert_eq!(super::key("ai.certain.test.never", b"x", "", false), Err("missing".into()));
      }
    }
  }
}

/// Touch ID (or the login password, which macOS offers by itself), then a random
/// secret kept in the Keychain.
#[cfg(target_os = "macos")]
mod system {
  use block2::RcBlock;
  use objc2::runtime::Bool;
  use objc2_foundation::{NSError, NSString};
  use objc2_local_authentication::{LAContext, LAPolicy};
  use std::sync::mpsc;

  pub fn kind() -> Option<&'static str> {
    let context = unsafe { LAContext::new() };
    unsafe { context.canEvaluatePolicy_error(LAPolicy::DeviceOwnerAuthenticationWithBiometrics) }.is_ok().then_some("touchid")
  }

  fn ask(reason: &str) -> Result<(), String> {
    let (tell, told) = mpsc::channel();
    let context = unsafe { LAContext::new() };
    let answer = RcBlock::new(move |ok: Bool, _: *mut NSError| {
      let _ = tell.send(ok.as_bool());
    });
    unsafe { context.evaluatePolicy_localizedReason_reply(LAPolicy::DeviceOwnerAuthentication, &NSString::from_str(reason), &answer) };
    if told.recv().unwrap_or(false) { Ok(()) } else { Err("cancelled".into()) }
  }

  pub fn key(name: &str, challenge: &[u8], reason: &str, create: bool) -> Result<Vec<u8>, String> {
    let kept = keyring::Entry::new(&format!("{name}.presence"), "diary").map_err(|e| e.to_string())?;
    ask(reason)?;
    if create {
      // The challenge is random and used once, so it serves as the secret.
      kept.set_secret(challenge).map_err(|e| e.to_string())?;
    }
    match kept.get_secret() {
      Ok(s) => Ok(s),
      Err(keyring::Error::NoEntry) => Err("missing".into()),
      Err(e) => Err(e.to_string()),
    }
  }
}

#[cfg(not(any(windows, target_os = "macos")))]
mod system {
  pub fn kind() -> Option<&'static str> {
    None
  }
  pub fn key(_: &str, _: &[u8], _: &str, _: bool) -> Result<Vec<u8>, String> {
    Err("missing".into())
  }
}
