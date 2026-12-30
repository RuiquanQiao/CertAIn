/**
 * Reading a website for what is new on it: its feed (RSS or Atom) where it has
 * one, and otherwise the links on the page. Plain text in, plain data out, with
 * nothing of the app or the browser needed, so it can be used elsewhere as it is.
 */
export interface FeedItem {
  /** What tells it from the others: its guid, or its address. */
  id: string;
  title: string;
  url: string;
  /** Milliseconds; absent when the feed gives none. */
  at?: number;
  summary?: string;
}
export interface Feed {
  title: string;
  items: FeedItem[];
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s: string) =>
  s.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (all, e: string) => {
    if (e[0] !== '#') return NAMED[e.toLowerCase()] ?? all;
    const n = e[1]!.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
  });
const untag = (s: string) => s.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' ');
/** The words in a piece of XML or HTML. Feeds escape their HTML once more, so
 *  tags may only show after decoding. */
const words = (s: string, max: number) => {
  const raw = s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  return decode(untag(decode(untag(raw)))).replace(/\s+/g, ' ').trim().slice(0, max);
};
const inner = (xml: string, tag: string) => new RegExp(`<(${tag})(?:\\s[^>]*)?>([\\s\\S]*?)</\\1>`, 'i').exec(xml)?.[2];
const attr = (tag: string, name: string) => {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return m ? decode(m[2] ?? m[3] ?? m[4] ?? '') : undefined;
};
const address = (href: string | undefined, base: string): string | null => {
  if (!href?.trim()) return null;
  try {
    const u = new URL(href.trim(), base);
    return /^https?:$/.test(u.protocol) ? u.href : null;
  } catch {
    return null;
  }
};

export const looksLikeFeed = (s: string) => /<(rss|feed|rdf:RDF)[\s>]/i.test(s.slice(0, 3000));

export function parseFeed(xml: string, base: string): Feed | null {
  if (!looksLikeFeed(xml)) return null;
  const items: FeedItem[] = [];
  for (const [, , body] of xml.matchAll(/<(item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi)) {
    const links = [...body!.matchAll(/<link\b([^>]*)>/gi)].map((m) => m[1]!);
    const own = links.find((l) => attr(l, 'href') && (attr(l, 'rel') ?? 'alternate') === 'alternate') ?? links.find((l) => attr(l, 'href'));
    const url = address(own ? attr(own, 'href') : words(inner(body!, 'link') ?? '', 2000) || undefined, base)
      ?? address(words(inner(body!, 'guid') ?? '', 2000) || undefined, 'x:');
    const title = words(inner(body!, 'title') ?? '', 200);
    const summary = words(inner(body!, 'description|summary|media:description|content:encoded|content') ?? '', 400);
    const id = words(inner(body!, 'guid|id') ?? '', 500) || url;
    if (!url || !id || !(title || summary)) continue;
    const at = Date.parse(words(inner(body!, 'pubDate|published|updated|dc:date') ?? '', 60));
    items.push({ id, url, title: title || summary.slice(0, 80), ...(Number.isFinite(at) ? { at } : {}), ...(summary ? { summary } : {}) });
  }
  const head = xml.split(/<(?:item|entry)[\s>]/i)[0]!;
  return { title: words(inner(head, 'title') ?? '', 80), items };
}

/** The feeds a page names in its head. */
export function feedLinks(html: string, base: string): string[] {
  return [...html.matchAll(/<link\b([^>]*)>/gi)].flatMap(([, t]) => {
    if (!/\balternate\b/i.test(attr(t!, 'rel') ?? '') || !/application\/(rss|atom)\+xml/i.test(attr(t!, 'type') ?? '')) return [];
    // A site's comments are not its news.
    if (/comment|评论/i.test(`${attr(t!, 'title') ?? ''} ${attr(t!, 'href') ?? ''}`)) return [];
    return address(attr(t!, 'href'), base) ?? [];
  });
}

export const pageTitle = (html: string) => words(inner(html, 'title') ?? '', 80);

/** Where sites that have a feed but do not name it usually keep it. */
export function likelyFeeds(url: string): string[] {
  const u = new URL(url);
  const parts = u.pathname.split('/').filter(Boolean);
  if (u.hostname === 'github.com') return parts.length >= 2 ? [`${u.origin}/${parts[0]}/${parts[1]}/releases.atom`] : parts.length ? [`${u.origin}/${parts[0]}.atom`] : [];
  const here = u.origin + u.pathname.replace(/\/$/, '');
  return [...new Set([`${here}/feed`, `${here}/rss.xml`, `${u.origin}/feed`, `${u.origin}/rss.xml`, `${u.origin}/feed.xml`, `${u.origin}/atom.xml`, `${u.origin}/index.xml`, `${u.origin}/news/rss.xml`, `${u.origin}/blog/rss.xml`])];
}

const MONTH = '(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.?';
const DATED = new RegExp(`\\b20\\d\\d\\s?[-/.年]\\s?\\d{1,2}(?:\\s?[-/.月]\\s?\\d{1,2})?|\\b${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+20\\d\\d|\\b\\d{1,2}\\s+${MONTH}\\s+20\\d\\d|\\b${MONTH}\\s+20\\d\\d`, 'i');
const VERSION = /^(?:version\s+|release\s+)?v?\d+\.\d+(?:\.\d+)*\b/i;
const dayOf = (s: string): number | undefined => {
  const at = Date.parse(s.replace(/[年月/.]/g, (c) => (c === '.' ? ' ' : '-')).replace(/(\d)(?:st|nd|rd|th)\b/, '$1').replace(/-\s*$/, ''));
  return Number.isFinite(at) ? at : undefined;
};
/** A page that is itself a list of changes: its headings are days or versions,
 *  and new ones appear on the same address, so links would never tell. */
export function logItems(html: string, base: string): FeedItem[] {
  const body = html.replace(/<(script|style|nav|footer)\b[\s\S]*?<\/\1>/gi, ' ');
  const heads = [...body.matchAll(/<h([1-4])\b([^>]*)>([\s\S]*?)<\/h\1>/gi)].flatMap((m) => {
    const text = words(m[3]!, 160).replace(/[#¶\u200b]/g, '').trim();
    const day = DATED.exec(text)?.[0];
    return day || VERSION.test(text) ? [{ text, day, id: attr(m[2]!, 'id'), from: m.index, to: m.index + m[0].length }] : [];
  });
  if (heads.length < 3) return [];
  const page = base.replace(/#.*$/, '');
  const seen = new Map<string, number>();
  return heads.map((h, i) => {
    const n = (seen.get(h.text) ?? 0) + 1;
    seen.set(h.text, n);
    const said = words(body.slice(h.to, heads[i + 1]?.from ?? h.to + 4000), 300);
    const at = h.day ? dayOf(h.day) : undefined;
    // The address repeats for headings without an id: the words tell them apart.
    return { id: `${page}#${h.text.toLowerCase()}${n > 1 ? `~${n}` : ''}`, url: h.id ? `${page}#${h.id}` : page, title: said && h.text.replace(h.day ?? VERSION, '').replace(/^\W*date\W*|\W/gi, '').length < 4 ? `${h.day ?? h.text}: ${said.slice(0, 90)}` : h.text, ...(said ? { summary: said } : {}), ...(at ? { at } : {}) };
  }).slice(0, 80);
}

/** The day an article says it was published. */
export function publishedAt(html: string): number | undefined {
  for (const re of [
    /<meta\b[^>]*(?:article:published_time|datePublished|publish[-_]?date|["']date["'])[^>]*>/i,
    /"datePublished"\s*:\s*"([^"]+)"/i,
    /<time\b[^>]*\bdatetime\s*=\s*["']([^"']+)["']/i,
  ]) {
    const m = re.exec(html);
    const at = m && Date.parse(m[1] ?? attr(m[0], 'content') ?? '');
    if (at && Number.isFinite(at)) return at;
  }
  const day = DATED.exec(words(html.replace(/^[\s\S]*?<h1\b/i, '<h1').replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' '), 600))?.[0];
  return day ? dayOf(day) : undefined;
}

/** For a page without a feed: its links that read like headlines, below the
 *  page's own address where there are such. */
export function pageItems(html: string, base: string): FeedItem[] {
  const body = html.replace(/<(script|style|nav|footer|header)\b[\s\S]*?<\/\1>/gi, ' ');
  const here = new URL(base);
  const seen = new Map<string, FeedItem>();
  for (const [, tag, text] of body.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const url = address(attr(tag!, 'href'), base)?.replace(/#.*$/, '');
    const title = words(text!, 200);
    // A headline has several words, or several Chinese characters.
    if (!url || url === here.href.replace(/#.*$/, '') || (title.length < 12 && !/[㐀-鿿]{6}/.test(title))) continue;
    if (new URL(url).hostname !== here.hostname) continue;
    const had = seen.get(url);
    if (!had || had.title.length < title.length) seen.set(url, { id: url, url, title });
  }
  const all = [...seen.values()];
  const root = here.pathname.replace(/\/[^/]*\.[^/]*$/, '').replace(/\/$/, '');
  const below = all.filter((i) => new URL(i.url).pathname.startsWith(`${root}/`));
  return (root && below.length >= 3 ? below : all).slice(0, 80);
}

/** The addresses in an OPML file, the format feed readers exchange lists in. */
export function readOpml(xml: string): { name: string; url: string }[] {
  return [...xml.matchAll(/<outline\b([^>]*?)\/?>/gi)].flatMap(([, t]) => {
    const url = address(attr(t!, 'xmlUrl'), 'x:');
    return url ? [{ url, name: attr(t!, 'title') || attr(t!, 'text') || new URL(url).hostname }] : [];
  });
}
