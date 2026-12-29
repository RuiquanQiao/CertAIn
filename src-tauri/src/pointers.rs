//! The app's own pointers where the page has no say (Windows): the window's
//! resizing edges and the native part over the maximise button (titlebar.rs).
//!
//! The main window answers WM_SETCURSOR for itself and for the button, whose
//! default handling asks the parent first. Tauri's window over the edges does
//! not ask, so it gets the same answer of its own.
//! The pictures come from the page (src/lib/cursors.ts), so there is one set.

#[derive(serde::Deserialize)]
#[cfg_attr(not(windows), allow(dead_code))]
pub struct Picture {
  name: String,
  size: i32,
  x: u32,
  y: u32,
  rgba: Vec<u8>,
}

/// Replaces the pictures; an empty list gives the system's pointers back.
#[tauri::command]
pub fn window_pointers(window: tauri::WebviewWindow, pictures: Vec<Picture>) {
  #[cfg(windows)]
  {
    let target = window.clone();
    let _ = window.run_on_main_thread(move || win::take(&target, &pictures));
  }
  #[cfg(not(windows))]
  let _ = (window, pictures);
}

#[cfg(windows)]
mod win {
  use super::Picture;
  use std::cell::RefCell;
  use std::collections::HashMap;
  use tauri::WebviewWindow;
  use windows::core::{w, PCWSTR};
  use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
  use windows::Win32::Graphics::Gdi::{CreateBitmap, CreateDIBSection, DeleteObject, BITMAPINFO, BITMAPINFOHEADER, DIB_RGB_COLORS};
  use windows::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
  use windows::Win32::UI::WindowsAndMessaging::*;

  thread_local! {
    // Only the window's own thread makes them and shows them.
    static SHOWN: RefCell<HashMap<String, HCURSOR>> = RefCell::default();
  }

  pub fn take(window: &WebviewWindow, pictures: &[Picture]) {
    let Ok(hwnd) = window.hwnd() else { return };
    let made = pictures.iter().filter_map(|p| Some((p.name.clone(), make(p)?))).collect();
    let old = SHOWN.with(|s| s.replace(made));
    unsafe {
      let main = HWND(hwnd.0 as _);
      let _ = SetWindowSubclass(main, Some(proc), 1, 0); // again is harmless
      if let Ok(edges) = FindWindowExW(Some(main), None, w!("TAURI_DRAG_RESIZE_BORDERS"), PCWSTR::null()) {
        let _ = SetWindowSubclass(edges, Some(proc), 1, 0);
      }
      for (_, cursor) in old {
        let _ = DestroyCursor(cursor);
      }
    }
  }

  /// A pointer with an alpha channel out of straight RGBA pixels.
  pub fn make(p: &Picture) -> Option<HCURSOR> {
    let area = usize::try_from(p.size).ok().filter(|s| (1..=256).contains(s))?.pow(2);
    if p.rgba.len() != area * 4 {
      return None;
    }
    let info = BITMAPINFO {
      bmiHeader: BITMAPINFOHEADER {
        biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
        biWidth: p.size,
        biHeight: -p.size, // top row first
        biPlanes: 1,
        biBitCount: 32,
        ..Default::default()
      },
      ..Default::default()
    };
    unsafe {
      let mut bits = std::ptr::null_mut();
      let colour = CreateDIBSection(None, &info, DIB_RGB_COLORS, &mut bits, None, 0).ok()?;
      let out = std::slice::from_raw_parts_mut(bits as *mut u8, area * 4);
      for (to, from) in out.chunks_exact_mut(4).zip(p.rgba.chunks_exact(4)) {
        to.copy_from_slice(&[from[2], from[1], from[0], from[3]]);
      }
      let mask = CreateBitmap(p.size, p.size, 1, 1, None);
      let icon = ICONINFO { fIcon: false.into(), xHotspot: p.x, yHotspot: p.y, hbmMask: mask, hbmColor: colour };
      let made = CreateIconIndirect(&icon).ok().map(|i| HCURSOR(i.0));
      let _ = DeleteObject(mask.into());
      let _ = DeleteObject(colour.into());
      made
    }
  }

  pub fn name(hit: u32) -> Option<&'static str> {
    Some(match hit {
      HTMAXBUTTON => "default",
      HTLEFT | HTRIGHT => "ew-resize",
      HTTOP | HTBOTTOM => "ns-resize",
      HTTOPLEFT | HTBOTTOMRIGHT => "nwse-resize",
      HTTOPRIGHT | HTBOTTOMLEFT => "nesw-resize",
      _ => return None, // the page's
    })
  }

  unsafe extern "system" fn proc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM, _: usize, _: usize) -> LRESULT {
    if msg == WM_SETCURSOR {
      let own = name((lparam.0 & 0xffff) as u32).and_then(|n| SHOWN.with(|s| s.borrow().get(n).copied()));
      if let Some(cursor) = own {
        SetCursor(Some(cursor));
        return LRESULT(1);
      }
    }
    DefSubclassProc(hwnd, msg, wparam, lparam)
  }
}

#[cfg(all(test, windows))]
mod tests {
  use super::*;
  use windows::Win32::UI::WindowsAndMessaging::{DestroyCursor, HTCLIENT, HTLEFT, HTMAXBUTTON};

  #[test]
  fn makes_a_pointer_only_from_a_whole_picture() {
    let picture = |size: i32, bytes: usize| Picture { name: "default".into(), size, x: 1, y: 1, rgba: vec![128; bytes] };
    let made = win::make(&picture(48, 48 * 48 * 4)).expect("a pointer");
    unsafe { DestroyCursor(made).unwrap() };
    assert!(win::make(&picture(48, 10)).is_none());
    assert!(win::make(&picture(0, 0)).is_none());
    assert!(win::make(&picture(-4, 64)).is_none());
  }

  #[test]
  fn answers_for_the_frame_and_leaves_the_page_alone() {
    assert_eq!(win::name(HTLEFT), Some("ew-resize"));
    assert_eq!(win::name(HTMAXBUTTON), Some("default"));
    assert_eq!(win::name(HTCLIENT), None);
  }
}
