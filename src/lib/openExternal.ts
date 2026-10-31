import { openUrl } from '@tauri-apps/plugin-opener';

/** True inside the Tauri desktop webview (vs. a plain browser tab). */
function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/**
 * Open a URL in the system browser. In the Tauri webview a plain
 * `<a target="_blank">` does nothing (no external navigation), so route through
 * the opener plugin; in a plain browser (dev / web build) fall back to
 * `window.open`. Safe to call from a link's onClick after preventDefault.
 */
export async function openExternal(url: string): Promise<void> {
  if (!url) return;
  if (isTauri()) {
    try {
      await openUrl(url);
      return;
    } catch (err) {
      // Surface the reason instead of silently doing nothing: usually means the
      // running binary predates `tauri-plugin-opener` (needs a full `tauri:dev`
      // Rust rebuild) or the `opener:*` capability is missing. Then try the
      // browser fallback (a no-op in a locked-down webview, but harmless).
      console.error('[openExternal] Tauri opener failed for', url, err);
    }
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}
