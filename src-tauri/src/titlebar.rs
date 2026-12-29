//! Snap layouts for the maximise button the page draws (Windows 11).
//!
//! Windows shows the layouts when the pointer rests on something that answers
//! WM_NCHITTEST with HTMAXBUTTON. The page lives in a child window that never
//! says so, therefore a small child window that paints nothing lies over the
//! button and does. It also gets the pointer there, so it tells the page about
//! hovering and pressing (`titlebar-max`) and carries out the click itself.

/// Where the page's maximise button is, in CSS pixels.
#[tauri::command]
pub fn titlebar_max_button(window: tauri::WebviewWindow, x: f64, y: f64, width: f64, height: f64) {
  #[cfg(windows)]
  {
    let target = window.clone();
    let _ = window.run_on_main_thread(move || win::place(&target, x, y, width, height));
  }
  #[cfg(not(windows))]
  let _ = (window, x, y, width, height);
}

#[cfg(windows)]
mod win {
  use tauri::{Emitter, WebviewWindow};
  use windows::core::{w, PCWSTR};
  use windows::Win32::Foundation::{HINSTANCE, HWND, LPARAM, LRESULT, WPARAM};
  use windows::Win32::Graphics::Gdi::ValidateRect;
  use windows::Win32::System::LibraryLoader::GetModuleHandleW;
  use windows::Win32::UI::Controls::WM_MOUSELEAVE;
  use windows::Win32::UI::Input::KeyboardAndMouse::{TrackMouseEvent, TME_LEAVE, TME_NONCLIENT, TRACKMOUSEEVENT};
  use windows::Win32::UI::WindowsAndMessaging::*;

  const CLASS: PCWSTR = w!("CERTAIN_MAX_BUTTON");

  struct State {
    window: WebviewWindow,
    over: bool,
    down: bool,
  }

  impl State {
    fn tell(&self) {
      let said = match (self.over, self.down) {
        (false, _) => "out",
        (true, false) => "over",
        (true, true) => "down",
      };
      let _ = self.window.emit("titlebar-max", said);
    }
  }

  pub fn place(window: &WebviewWindow, x: f64, y: f64, width: f64, height: f64) {
    let Ok(parent) = window.hwnd() else { return };
    let parent = HWND(parent.0 as _);
    let scale = window.scale_factor().unwrap_or(1.0);
    let px = |v: f64| (v * scale).round() as i32;
    unsafe {
      let cover = FindWindowExW(Some(parent), None, CLASS, None).or_else(|_| create(parent, window));
      if let Ok(cover) = cover {
        let _ = SetWindowPos(cover, Some(HWND_TOP), px(x), px(y), px(width), px(height), SWP_NOACTIVATE | SWP_NOOWNERZORDER);
      }
    }
  }

  unsafe fn create(parent: HWND, window: &WebviewWindow) -> windows::core::Result<HWND> {
    let module = HINSTANCE(GetModuleHandleW(None)?.0);
    let class = WNDCLASSEXW {
      cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
      lpfnWndProc: Some(proc),
      hInstance: module,
      hCursor: LoadCursorW(None, IDC_ARROW)?,
      lpszClassName: CLASS,
      ..Default::default()
    };
    // Fails when it is registered already, which is as good.
    RegisterClassExW(&class);
    let state = Box::into_raw(Box::new(State { window: window.clone(), over: false, down: false }));
    let made = CreateWindowExW(
      WINDOW_EX_STYLE::default(),
      CLASS,
      PCWSTR::null(),
      WS_CHILD | WS_VISIBLE | WS_CLIPSIBLINGS,
      0,
      0,
      0,
      0,
      Some(parent),
      None,
      Some(module),
      None,
    );
    match made {
      Ok(hwnd) => {
        SetWindowLongPtrW(hwnd, GWLP_USERDATA, state as isize);
        Ok(hwnd)
      }
      Err(e) => {
        drop(Box::from_raw(state));
        Err(e)
      }
    }
  }

  unsafe extern "system" fn proc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    let state = GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *mut State;
    match msg {
      WM_NCHITTEST => return LRESULT(HTMAXBUTTON as isize),
      WM_ERASEBKGND => return LRESULT(1),
      WM_PAINT => {
        let _ = ValidateRect(Some(hwnd), None);
        return LRESULT(0);
      }
      _ if state.is_null() => {}
      WM_NCMOUSEMOVE => {
        let s = &mut *state;
        if !s.over {
          s.over = true;
          let mut track = TRACKMOUSEEVENT {
            cbSize: std::mem::size_of::<TRACKMOUSEEVENT>() as u32,
            dwFlags: TME_LEAVE | TME_NONCLIENT,
            hwndTrack: hwnd,
            dwHoverTime: 0,
          };
          let _ = TrackMouseEvent(&mut track);
          s.tell();
        }
      }
      WM_NCMOUSELEAVE | WM_MOUSELEAVE => {
        let s = &mut *state;
        s.over = false;
        s.down = false;
        s.tell();
      }
      // Not passed on: the system would start its own button handling.
      WM_NCLBUTTONDOWN | WM_NCLBUTTONDBLCLK => {
        let s = &mut *state;
        s.over = true;
        s.down = true;
        s.tell();
        return LRESULT(0);
      }
      WM_NCLBUTTONUP => {
        let s = &mut *state;
        if s.down {
          s.down = false;
          // The button is about to move from under the pointer; if it does not,
          // the next move says so.
          s.over = false;
          s.tell();
          if let Ok(parent) = GetParent(hwnd) {
            let command = if IsZoomed(parent).as_bool() { SC_RESTORE } else { SC_MAXIMIZE };
            let _ = PostMessageW(Some(parent), WM_SYSCOMMAND, WPARAM(command as usize), LPARAM(0));
          }
        }
        return LRESULT(0);
      }
      WM_NCRBUTTONDOWN | WM_NCRBUTTONUP => return LRESULT(0),
      WM_NCDESTROY => {
        SetWindowLongPtrW(hwnd, GWLP_USERDATA, 0);
        drop(Box::from_raw(state));
      }
      _ => {}
    }
    DefWindowProcW(hwnd, msg, wparam, lparam)
  }
}
