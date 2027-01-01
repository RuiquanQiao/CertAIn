import { invoke, isTauri } from '@tauri-apps/api/core';
import { openExternal } from './openExternal';

/** The version this is, and the commit it was built from. */
export const BUILD = __BUILD__;

/** What goes wrong is written to a file on this computer (src-tauri/src/errors.rs) and
 *  goes nowhere from there: the user may open it, and may attach it to a report. */
const MOST = 50;
let written = 0;
const said = new Set<string>();

export function noteError(where: string, error: unknown): void {
  const text = `${where} [${BUILD}] ${error instanceof Error ? error.stack || `${error.name}: ${error.message}` : String(error)}`;
  // One fault can come back with every frame.
  if (!isTauri() || written >= MOST || said.has(text)) return;
  said.add(text);
  written++;
  void invoke('error_note', { text }).catch(() => {});
}

export function watchErrors(): void {
  window.addEventListener('error', (e) => {
    // The browser's own note that it will measure again next frame; nothing is wrong.
    if (!/ResizeObserver loop/.test(e.message)) noteError('error', e.error ?? e.message);
  });
  window.addEventListener('unhandledrejection', (e) => noteError('rejection', e.reason));
  document.addEventListener('securitypolicyviolation', (e) => noteError('policy', `${e.violatedDirective} ${e.blockedURI}`));
  if (isTauri()) void invoke('app_started', { build: BUILD }).catch(() => {});
}

/** A report begun on GitHub. Only the version is filled in: what else to tell is the user's to choose. */
export function reportProblem(t: (key: string, params: Record<string, string>) => string): void {
  void openExternal(`https://github.com/RuiquanQiao/CertAIn/issues/new?body=${encodeURIComponent(t('error.reportBody', { v: BUILD }))}`);
}

export const errorLog = (): Promise<string> => invoke<string>('error_log');
