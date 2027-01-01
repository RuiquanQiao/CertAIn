import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { AppPrefsProvider } from '@/hooks/useAppPrefs';
import { TaskTypesProvider } from '@/hooks/useTaskTypes';
import { TaskStatusesProvider } from '@/hooks/useTaskStatuses';
import { recoverPrefsFromDb } from '@/lib/prefsVault';
import { adoptLibraryPrefs } from '@/lib/library/prefs';
import { startLibrarySync } from '@/lib/library/sync';
import { TipLayer } from '@/components/ui/TipLayer';
import { WindowControls } from '@/components/WindowControls';
import { ConfirmProvider } from '@/components/ui/ConfirmProvider';
import { useTimeZone } from '@/hooks/useTimeZone';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { watchErrors } from '@/lib/errors';
import { DEMO } from '@/demo/demo';
import { DemoBar } from '@/demo/DemoBar';
import './styles.css';
import './looks.css';

watchErrors();

// Suppress the platform's native context menu app-wide (WebView2 in Tauri
// otherwise shows its dev "返回 / 刷新 / 检查" menu, and browsers show their
// own page menu). Views that want a custom right-click menu still work —
// they preventDefault + stopPropagation in their own React handlers, which
// fire before this listener.
document.addEventListener('contextmenu', (e) => e.preventDefault());

// Tapping the Alt key by itself puts the WebView2 host into the Win32 menu-
// mnemonic loop (it's trying to focus a window menu bar that doesn't exist).
// While in that loop the webview stops processing mouse-wheel events, so the
// whole app appears to "freeze scrolling" until Alt / Esc / a click dismisses
// it — and it happens in every view. We use Alt for nothing, so cancel its
// default action app-wide. Alt+<key> combos are unaffected: the letter's own
// keydown still fires carrying `altKey`, should we ever want one.
const swallowLoneAlt = (e: KeyboardEvent) => {
  if (e.key === 'Alt') e.preventDefault();
};
window.addEventListener('keydown', swallowLoneAlt);
window.addEventListener('keyup', swallowLoneAlt);

// Fill any gap in the localStorage cache from the database's durable copy
// BEFORE the first render, so every store's synchronous read sees the repaired
// value. A failure here must never block startup — the stores fall back to
// defaults exactly as they would have.
const unsaved = await adoptLibraryPrefs().catch(() => false);
await recoverPrefsFromDb().catch(() => []);
if (!DEMO) void startLibrarySync(unsaved);

/** The app, remounted whenever the time zone changes (you landed somewhere
 *  with it open) so every view recomputes its days in the new zone at once
 *  instead of mixing old-zone keys with new-zone lookups (hooks/useTimeZone). */
function ZoneKeyedApp() {
  const zone = useTimeZone();
  if (DEMO) {
    // Website demo build: a notice strip above the unchanged app (src/demo/).
    return (
      <div className="flex h-full w-full flex-col">
        <DemoBar />
        <div className="min-h-0 flex-1">
          <App key={zone} />
        </div>
      </div>
    );
  }
  return <App key={zone} />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppPrefsProvider>
      <TaskTypesProvider>
        <TaskStatusesProvider>
          {/* Every hover hint in the app is drawn by this one layer (see
           *  components/ui/tip.ts), and every yes/no question by this one
           *  dialog — so nothing falls back to the OS's own grey tooltip or
           *  its `window.confirm` box. */}
          <ConfirmProvider>
            {/* Last resort: each view, panel and dialog has its own boundary
             *  (App.tsx); this one only catches the shell itself (sidebar…). */}
            <ErrorBoundary name="CertAIn">
              <ZoneKeyedApp />
            </ErrorBoundary>
          </ConfirmProvider>
          <WindowControls />
          <TipLayer />
        </TaskStatusesProvider>
      </TaskTypesProvider>
    </AppPrefsProvider>
  </StrictMode>,
);
