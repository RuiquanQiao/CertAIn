import { isTauri } from '@tauri-apps/api/core';

/** An API that refused or could not be reached. */
export class ApiError extends Error {
  /** `status` 0: no answer at all. */
  constructor(readonly status: number, readonly service: string, detail: string) {
    super(detail);
    this.name = 'ApiError';
  }
}

/** The readable part of an error answer: vendors wrap it differently. */
export function errorDetail(text: string): string {
  try {
    const j = JSON.parse(text) as Record<string, any>;
    const d = (Array.isArray(j) ? j[0] : j) as Record<string, any>;
    const m = d.error?.message ?? d.message ?? d.detail ?? d.error;
    if (typeof m === 'string') return m.slice(0, 240);
  } catch {
    /* not JSON */
  }
  return text.trim().startsWith('<') ? '' : text.trim().slice(0, 240);
}

/**
 * fetch to an API. Some vendors do not answer web pages (no CORS headers);
 * the desktop app then asks from outside the page. The browser stops such a
 * request before it is sent, so nothing is asked twice.
 */
export async function apiFetch(service: string, url: string, init: RequestInit): Promise<Response> {
  let res: Response;
  try {
    try {
      res = await fetch(url, init);
    } catch (e) {
      if (!isTauri() || init.signal?.aborted || !(e instanceof TypeError)) throw e;
      const { fetch: native } = await import('@tauri-apps/plugin-http');
      res = await native(url, init);
    }
  } catch (e) {
    if (init.signal?.aborted || (e instanceof DOMException && e.name === 'AbortError')) throw e;
    throw new ApiError(0, service, e instanceof Error ? e.message : String(e));
  }
  if (!res.ok) throw new ApiError(res.status, service, errorDetail(await res.text().catch(() => '')) || res.statusText);
  return res;
}
