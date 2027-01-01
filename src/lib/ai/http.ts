import { isTauri } from '@tauri-apps/api/core';

/** An API that refused or could not be reached. */
export class ApiError extends Error {
  /** `status` 0: no answer at all. */
  constructor(
    readonly status: number,
    readonly service: string,
    detail: string,
    /** When the service says it may be asked again, in ms. */
    readonly after?: number,
  ) {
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
  if (!res.ok) {
    const after = Number(res.headers.get('retry-after')) * 1000;
    throw new ApiError(res.status, service, errorDetail(await res.text().catch(() => '')) || res.statusText, after > 0 ? after : undefined);
  }
  return res;
}

const PASSING = new Set([0, 408, 429, 500, 502, 503, 504, 529]);
const SPENT = /quota|balance|billing|credit|余额|额度|欠费/i;
const WAITS = [1000, 4000];
/** Longer than this, the user would rather be told than wait. */
const PATIENCE = 20_000;
/** Ask, and ask again when the trouble is of the passing kind: a turn of many
 *  calls should not be lost to one that the service was too busy for. */
export async function persistently<T>(ask: () => Promise<T>, signal?: AbortSignal, waits: readonly number[] = WAITS): Promise<T> {
  for (let n = 0; ; n++) {
    try {
      return await ask();
    } catch (e) {
      const wait = e instanceof ApiError && PASSING.has(e.status) && !SPENT.test(e.message) && n < waits.length ? Math.max(waits[n]!, e.after ?? 0) : Infinity;
      if (wait > PATIENCE || signal?.aborted) throw e;
      await new Promise<void>((resolve, reject) => {
        const stop = () => (clearTimeout(timer), reject(new DOMException('Aborted', 'AbortError')));
        const timer = setTimeout(() => (signal?.removeEventListener('abort', stop), resolve()), wait);
        signal?.addEventListener('abort', stop, { once: true });
      });
    }
  }
}
