import { isTauri } from '@tauri-apps/api/core';

/**
 * True where the app draws its own title bar: the desktop app on Windows, whose
 * window is made without the system's (src-tauri/tauri.windows.conf.json). A
 * browser tab has no window to control; macOS and Linux keep their own frame.
 */
export const OWN_TITLE_BAR = isTauri() && /Windows/.test(navigator.userAgent);
