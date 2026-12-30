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

/** `url` as an address on the open internet, or null. Addresses come from pages
 *  and models as well as from the user; none of them may point into the user's
 *  own computer or network. */
export function publicAddress(url: unknown): string | null {
  try {
    const u = new URL(String(url));
    const h = u.hostname.toLowerCase().replace(/\.$/, '');
    if (!/^https?:$/.test(u.protocol) || u.username || u.password) return null;
    // Without a dot (`localhost`, a router's name) or as a bare number.
    if (!h.includes('.') || h.startsWith('[') || /\.(local|localhost|internal|lan|home|corp|test)$/.test(h)) return null;
    if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) {
      const [a, b] = h.split('.').map(Number) as [number, number];
      if (a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b < 128)) return null;
    }
    return u.href;
  } catch {
    return null;
  }
}

export interface Page {
  status: number;
  /** Where it ended up after redirects. */
  url: string;
  text: string;
  etag?: string;
  modified?: string;
}
const PAGE_CAP = 12_000_000; // some feeds carry every article whole
/** A page as it is, or null when it does not answer. With what the server said
 *  last time, it may answer 304: nothing new. */
export async function getPage(address: string, since: { etag?: string; modified?: string } = {}): Promise<Page | null> {
  const url = publicAddress(address);
  if (!url) return null;
  try {
    const res = await httpFetch(url, {
      headers: {
        'User-Agent': 'CertAIn-Agent/1.0',
        Accept: 'application/rss+xml,application/atom+xml,application/xml;q=0.9,text/html;q=0.8,*/*;q=0.5',
        ...(since.etag ? { 'If-None-Match': since.etag } : {}),
        ...(since.modified ? { 'If-Modified-Since': since.modified } : {}),
      },
      signal: AbortSignal.timeout(20_000),
    });
    const at = publicAddress(res.url || url);
    if (res.status === 304) return { status: 304, url, text: '' };
    if (!res.ok || !at) return null;
    const text = await res.text();
    if (text.length > PAGE_CAP) return null;
    return { status: res.status, url: at, text, etag: res.headers.get('etag') ?? undefined, modified: res.headers.get('last-modified') ?? undefined };
  } catch {
    return null;
  }
}

/** Emblems, avatars and cards made of the title: no picture of the matter. */
const NO_PICTURE = /changelog-social|\/og\/|\/cards?\/|open-?graph[-_]?image|og[-_]?(?:image|default)|social[-_]?(?:card|share|preview)|logo|avatar|favicon|placeholder|default[-_.]|\bicon|opengraph\.githubassets|gravatar|\.svg(?:$|\?)/i;
/** The picture a page names for being shared with, out of its markup. */
export function pictureIn(html: string, base: string): string | null {
  const metas = (html.slice(0, 400_000).match(/<meta\s[^>]*>/gi) ?? []).flatMap((tag) => {
    const get = (name: string) => tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i'))?.slice(1).find((x) => x !== undefined);
    const key = (get('property') ?? get('name') ?? '').toLowerCase();
    const src = get('content');
    return /^(?:og:image(?::secure_url|:url)?|twitter:image(?::src)?)$/.test(key) && src ? [src.replace(/&amp;/g, '&').trim()] : [];
  });
  for (const m of metas) {
    let url: string | null = null;
    try {
      url = publicAddress(new URL(m, base).href.replace(/^http:/, 'https:'));
    } catch { /* not an address */ }
    if (url && !NO_PICTURE.test(url)) return url;
  }
  return null;
}
export async function pagePicture(url: string): Promise<string | null> {
  const page = await getPage(url);
  return page && pictureIn(page.text, page.url);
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
  if (!publicAddress(parsed.href)) return `[fetch_url] not a public address: ${url}`;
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
  // 202 is its page asking for proof of a human: it wants no programs now.
  if (res.status !== 200) throw new Error(`DuckDuckGo ${res.status}`);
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

/** Two that are open to programs, for when the general search turns them away:
 *  an encyclopedia, and what was posted and argued about on Hacker News. */
export async function searchOpen(query: string, limit: number): Promise<SearchHit[]> {
  const get = async (url: string) => {
    const res = await httpFetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(String(res.status));
    return res.json() as Promise<{ query?: { search?: Array<{ title: string; snippet: string }> }; hits?: Array<{ title?: string; url?: string; points?: number; created_at?: string }> }>;
  };
  const plain = (x: string) => x.replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#0?39;/g, "'");
  const wiki = `https://${/\p{Script=Han}/u.test(query) ? 'zh' : 'en'}.wikipedia.org`;
  const q = encodeURIComponent(query);
  const [a, b] = await Promise.allSettled([
    get(`https://hn.algolia.com/api/v1/search?tags=story&hitsPerPage=${limit}&query=${q}`),
    get(`${wiki}/w/api.php?action=query&list=search&format=json&origin=*&srlimit=3&srsearch=${q}`),
  ]);
  if (a.status === 'rejected' && b.status === 'rejected') throw new Error('no search service answered');
  return [
    ...(a.status === 'fulfilled' ? a.value.hits ?? [] : []).flatMap((h) => (h.title && h.url ? [{ title: h.title, url: h.url, snippet: `Hacker News, ${h.created_at?.slice(0, 10) ?? ''}, ${h.points ?? 0} points` }] : [])),
    ...(b.status === 'fulfilled' ? b.value.query?.search ?? [] : []).map((h) => ({ title: h.title, url: `${wiki}/wiki/${encodeURIComponent(h.title.replace(/ /g, '_'))}`, snippet: plain(h.snippet) })),
  ].slice(0, limit + 3);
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
      backend = 'duckduckgo';
      hits = await searchDuckDuckGo(q, cap).catch(() => []);
      if (!hits.length) {
        backend = 'Hacker News, Wikipedia; the general search is not answering, few plain keywords work best here';
        hits = await searchOpen(q, cap);
      }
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
