/**
 * Browsing / search helpers for the agent.
 *
 * The agent has two web tools — `fetch_url` and `web_search` — defined in
 * tools.ts. Their implementations live here so the tool dispatch stays a
 * thin switch.
 *
 * Networking
 * ----------
 * Inside the Tauri desktop build we route through `@tauri-apps/plugin-http`,
 * which talks to a Rust HTTP client and is therefore unbothered by the
 * webview's CORS rules — without that, almost every search backend (including
 * DuckDuckGo's own HTML endpoint) would be blocked. In the Vite dev preview
 * there's no Tauri runtime; we fall back to `window.fetch`, which works for
 * any URL that happens to allow cross-origin.
 *
 * Search backend
 * --------------
 * If `VITE_TAVILY_API_KEY` is set we use Tavily (results are pre-chewed for
 * agent consumption — clean snippets, no markup). Otherwise we scrape
 * DuckDuckGo's HTML endpoint, which needs no key and is the only zero-config
 * option that returns usable real-world results.
 *
 * Output shape
 * ------------
 * Both helpers return short Markdown blocks — that's what `executeTool` is
 * expected to hand back to the model.
 */

/** Hard cap on extracted page text per `fetch_url` call so a 5 MB Wikipedia
 *  article doesn't blow out the context window. */
const FETCH_CHAR_CAP = 8_000;

/** Tauri 2 sets this global on the window when the app is running inside the
 *  desktop shell. Outside (dev preview, ordinary browser) it's absent and we
 *  drop back to the webview's fetch. */
function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

async function httpFetch(url: string, init?: RequestInit): Promise<Response> {
  if (isTauri()) {
    const { fetch: tauriFetch } = await import('@tauri-apps/plugin-http');
    return tauriFetch(url, init);
  }
  return window.fetch(url, init);
}

/** Extract human-readable text from an HTML document. Strips script / style
 *  / nav-ish chrome and falls back to body when there's no `<main>` or
 *  `<article>`. Normalises whitespace so consecutive blank lines collapse. */
function extractReadableText(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  for (const sel of ['script', 'style', 'noscript', 'svg', 'nav', 'footer', 'aside', 'header']) {
    for (const el of Array.from(doc.querySelectorAll(sel))) el.remove();
  }
  const root =
    doc.querySelector('main') ??
    doc.querySelector('article') ??
    doc.body;
  const text = (root?.textContent ?? '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n');
  return text.trim();
}

function truncate(text: string, cap: number): string {
  if (text.length <= cap) return text;
  return text.slice(0, cap) + `\n\n[... truncated at ${cap.toLocaleString()} chars]`;
}

/** A page that is certainly not there. One that turns programs away, or cannot
 *  be asked about from a browser, is given the benefit of the doubt. */
export async function linkIsDead(url: string): Promise<boolean> {
  if (!isTauri()) return false;
  try {
    const res = await httpFetch(url, { headers: { 'User-Agent': 'CertAIn-Agent/1.0' }, signal: AbortSignal.timeout(15_000) });
    void res.body?.cancel().catch(() => {});
    return res.status === 404 || res.status === 410;
  } catch (e) {
    return !(e instanceof DOMException && e.name === 'TimeoutError');
  }
}

/** Fetch a URL and return its readable text (or raw body for non-HTML). The
 *  Markdown header announces the source so the model can cite it. */
export async function fetchUrl(url: string, maxChars: number = FETCH_CHAR_CAP): Promise<string> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return `[fetch_url] invalid URL: ${url}`;
  }
  if (!/^https?:$/.test(parsed.protocol)) {
    return `[fetch_url] unsupported scheme: ${parsed.protocol} (only http/https)`;
  }
  let res: Response;
  try {
    res = await httpFetch(parsed.toString(), {
      headers: {
        // Bare-bones default UA — many sites 403 without one.
        'User-Agent': 'CertAIn-Agent/1.0',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
    });
  } catch (e) {
    return `[fetch_url] network error: ${e instanceof Error ? e.message : String(e)}`;
  }
  if (!res.ok) {
    return `[fetch_url] ${res.status} ${res.statusText} for ${url}`;
  }
  const ctype = (res.headers.get('content-type') ?? '').toLowerCase();
  const raw = await res.text();
  const body =
    ctype.includes('html') || /^\s*<!doctype html/i.test(raw) || /<html[\s>]/i.test(raw)
      ? extractReadableText(raw)
      : raw;
  return [
    `# ${parsed.toString()}`,
    `*content-type: ${ctype || 'unknown'}*`,
    '',
    truncate(body, maxChars),
  ].join('\n');
}

/** One search hit, normalised across backends. */
interface SearchHit {
  title: string;
  url: string;
  snippet: string;
}

function tavilyKey(): string | null {
  const k = (import.meta.env.VITE_TAVILY_API_KEY as string | undefined)?.trim();
  return k && k.length > 0 ? k : null;
}

/** Tavily's search API: high-quality, pre-snipped results aimed at agent
 *  consumption. Costs ~$0.005/call; opt-in via env. */
async function searchTavily(query: string, key: string, limit: number): Promise<SearchHit[]> {
  const res = await httpFetch('https://api.tavily.com/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      api_key: key,
      query,
      max_results: limit,
      search_depth: 'basic',
    }),
  });
  if (!res.ok) throw new Error(`Tavily ${res.status} ${res.statusText}`);
  const json = (await res.json()) as { results?: Array<{ title?: string; url?: string; content?: string }> };
  return (json.results ?? []).slice(0, limit).map((r) => ({
    title: r.title ?? r.url ?? '(untitled)',
    url: r.url ?? '',
    snippet: (r.content ?? '').trim(),
  }));
}

/** Scrape DuckDuckGo's HTML endpoint — zero config, no key. Their markup is
 *  stable-ish: each result is an `<a class="result__a">` with the title, and
 *  the snippet sits in the sibling `.result__snippet`. */
async function searchDuckDuckGo(query: string, limit: number): Promise<SearchHit[]> {
  const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  const res = await httpFetch(url, {
    headers: { 'User-Agent': 'CertAIn-Agent/1.0' },
  });
  if (!res.ok) throw new Error(`DuckDuckGo ${res.status} ${res.statusText}`);
  const html = await res.text();
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const hits: SearchHit[] = [];
  for (const a of Array.from(doc.querySelectorAll('a.result__a'))) {
    let href = (a as HTMLAnchorElement).getAttribute('href') ?? '';
    // DDG wraps targets in a redirect; the real URL is in the `uddg` param.
    try {
      const u = new URL(href, 'https://duckduckgo.com');
      const real = u.searchParams.get('uddg');
      if (real) href = decodeURIComponent(real);
    } catch {
      /* keep the raw href */
    }
    const title = (a.textContent ?? '').trim();
    const snippet = (a
      .closest('.result')
      ?.querySelector('.result__snippet')?.textContent ?? '').trim();
    if (!title || !href) continue;
    hits.push({ title, url: href, snippet });
    if (hits.length >= limit) break;
  }
  return hits;
}

/** Run a web search and return a Markdown-formatted result block. The model
 *  reads the snippets to decide which URLs are worth a follow-up
 *  `fetch_url`. */
export async function webSearch(query: string, limit: number = 5): Promise<string> {
  const q = query.trim();
  if (!q) return '[web_search] empty query';
  const cap = Math.max(1, Math.min(10, Math.round(limit)));
  const key = tavilyKey();
  let hits: SearchHit[] = [];
  let backend: string;
  try {
    if (key) {
      hits = await searchTavily(q, key, cap);
      backend = 'tavily';
    } else {
      hits = await searchDuckDuckGo(q, cap);
      backend = 'duckduckgo';
    }
  } catch (e) {
    return `[web_search] ${e instanceof Error ? e.message : String(e)}`;
  }
  if (hits.length === 0) return `[web_search] no results for "${q}" (backend=${backend})`;
  const lines = [`# Search results for "${q}"  *(via ${backend})*`, ''];
  hits.forEach((h, i) => {
    lines.push(`${i + 1}. **${h.title}**  \n   ${h.url}`);
    if (h.snippet) lines.push(`   > ${h.snippet}`);
    lines.push('');
  });
  return lines.join('\n').trimEnd();
}
