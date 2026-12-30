import { useSyncExternalStore } from 'react';
import { store } from '@/db';
import { feedLinks, likelyFeeds, looksLikeFeed, pageItems, pageTitle, parseFeed, readOpml, type FeedItem } from '@/lib/feeds';
import { getPage, publicAddress } from './webTools';

/**
 * The places the assistant keeps an eye on for the user (docs/ai-agent.md 2.14):
 * the first of the two layers of news from outside. Asking them what is new is
 * plain code and costs no tokens; only what is new goes on to be judged
 * (sift.ts).
 */
export interface Source {
  id: string;
  name: string;
  /** The page a person would open. */
  url: string;
  /** Its feed; without one the page's own links are compared. */
  feed?: string;
  why?: string;
  goals: string[];
  by: 'assistant' | 'user';
  addedAt: number;
  /** When it last answered. */
  okAt?: number;
  /** When it was last asked, and how often in a row it has not answered. */
  askedAt?: number;
  failed?: number;
  /** What the server said to hand back, so that it can answer "nothing new". */
  etag?: string;
  modified?: string;
  /** Items known already. */
  known: string[];
  /** The newest item's day. */
  newestAt?: number;
  /** How many have come in, and how many of those were worth telling. */
  came: number;
  told: number;
}
/** Something new, waiting to be judged. */
export interface NewItem extends FeedItem {
  source: string;
  foundAt: number;
}
interface Saved {
  sources: Source[];
  inbox: NewItem[];
}

const KEY = 'certain.sources.v1';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export const EVERY_MS = 3 * HOUR;
/** Not answering for this many times in a row: asked once a day from then on. */
const TIRED = 4;
/** What the assistant adds by itself stops here; the user may go on. */
const MOST_BY_ASSISTANT = 40;
const KNOWN = 400;
const INBOX = 200;
/** An item can wait this long to be judged; then it is no longer news. */
const STALE = 14 * DAY;

let data: Saved = { sources: [], inbox: [] };
let ready = false;
const listeners = new Set<() => void>();
export const theSources = () => data.sources;
export const inbox = () => data.inbox;
export const useSources = () => useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), theSources);

let loading: Promise<void> | null = null;
export function loadSources(): Promise<void> {
  loading ??= store.getKV<Partial<Saved>>(KEY).then((raw) => {
    data = {
      sources: (Array.isArray(raw?.sources) ? raw.sources : []).filter((s) => s && typeof s.id === 'string' && !!publicAddress(s.url))
        .map((s) => ({ ...s, goals: s.goals ?? [], known: s.known ?? [], came: s.came ?? 0, told: s.told ?? 0 })),
      inbox: Array.isArray(raw?.inbox) ? raw.inbox : [],
    };
    ready = true;
    for (const l of listeners) l();
  });
  loading.catch(() => (loading = null));
  return loading;
}
async function save(next: Partial<Saved>): Promise<void> {
  if (!ready) throw new Error('the sources have not been read');
  data = { ...data, ...next };
  for (const l of listeners) l();
  await store.setKV(KEY, data);
}
const patch = (id: string, p: Partial<Source>) => save({ sources: data.sources.map((s) => (s.id === id ? { ...s, ...p } : s)) });

// ── Finding out how to follow a page ──────────────────────────────────────
interface Way {
  url: string;
  feed?: string;
  title: string;
  items: FeedItem[];
}
/** How to follow `address`: the feed it is, names or keeps in the usual place,
 *  else its own links. Null when there is neither. */
export async function findWay(address: string): Promise<Way | null> {
  const page = await getPage(address);
  const at = page?.url ?? address;
  if (page && looksLikeFeed(page.text)) {
    const f = parseFeed(page.text, at)!;
    return { url: new URL(at).origin, feed: at, title: f.title, items: f.items };
  }
  const tryFeed = async (url: string): Promise<Way | null> => {
    const p = await getPage(url);
    const f = p && parseFeed(p.text, p.url);
    return f && f.items.length ? { url: address, feed: url, title: f.title, items: f.items } : null;
  };
  for (const url of [...new Set([...(page ? feedLinks(page.text, at) : []).slice(0, 3), ...likelyFeeds(at)])]) {
    const way = await tryFeed(url);
    if (way) return way;
  }
  const items = page ? pageItems(page.text, at) : [];
  return items.length >= 3 ? { url: address, title: pageTitle(page!.text), items } : null;
}

const same = (a: string, b: string) => {
  const key = (x: string) => x.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '').toLowerCase();
  return key(a) === key(b);
};
export interface Wanted {
  url: string;
  name?: string;
  why?: string;
  goal?: string;
  by: Source['by'];
}
export type Followed = { source: Source; already?: true } | { failed: 'address' | 'unreadable' | 'full' };
/** Follow a page. What is on it now counts as known: only what comes after is news. */
export async function follow(w: Wanted, now = Date.now()): Promise<Followed> {
  await loadSources();
  const address = publicAddress(/^[a-z]+:\/\//i.test(w.url) ? w.url : `https://${w.url}`);
  if (!address) return { failed: 'address' };
  const known = async (s: Source): Promise<Followed> => {
    if (w.goal && !s.goals.includes(w.goal)) await patch(s.id, { goals: [...s.goals, w.goal] });
    return { source: data.sources.find((x) => x.id === s.id)!, already: true };
  };
  const had = data.sources.find((s) => same(s.url, address) || (s.feed && same(s.feed, address)));
  if (had) return known(had);
  if (w.by === 'assistant' && data.sources.filter((s) => s.by === 'assistant').length >= MOST_BY_ASSISTANT) return { failed: 'full' };
  const way = await findWay(address);
  if (!way) return { failed: 'unreadable' };
  const twin = way.feed && data.sources.find((s) => s.feed && same(s.feed, way.feed!));
  if (twin) return known(twin);
  const source: Source = {
    id: crypto.randomUUID().slice(0, 8), name: (w.name || way.title || new URL(address).hostname).slice(0, 60), url: way.url,
    ...(way.feed ? { feed: way.feed } : {}), ...(w.why ? { why: w.why.slice(0, 160) } : {}), goals: w.goal ? [w.goal] : [], by: w.by, addedAt: now,
    okAt: now, askedAt: now, known: way.items.map((i) => i.id), came: 0, told: 0, ...newest(way.items, undefined),
  };
  await save({ sources: [...data.sources, source] });
  return { source };
}
export const unfollow = async (id: string): Promise<void> => {
  await loadSources();
  await save({ sources: data.sources.filter((s) => s.id !== id), inbox: data.inbox.filter((i) => i.source !== id) });
};
/** Follow everything in an OPML file, unless it does not answer. */
export async function followAll(opml: string, tell?: (done: number, of: number) => void): Promise<{ added: number; already: number; failed: string[] }> {
  const list = readOpml(opml);
  const out = { added: 0, already: 0, failed: [] as string[] };
  let done = 0;
  await some(list, async (o) => {
    const r = await follow({ ...o, by: 'user' }).catch((): Followed => ({ failed: 'unreadable' }));
    if ('failed' in r) out.failed.push(o.name);
    else if (r.already) out.already++;
    else out.added++;
    tell?.(++done, list.length);
  });
  return out;
}

// ── Asking what is new ────────────────────────────────────────────────────
const newest = (items: FeedItem[], was: number | undefined) => {
  const at = Math.max(was ?? 0, ...items.map((i) => i.at ?? 0).filter((x) => x <= Date.now() + DAY));
  return at ? { newestAt: at } : {};
};
/** A few at a time. */
async function some<T>(list: T[], work: (x: T) => Promise<unknown>, at = 4): Promise<void> {
  const rest = [...list];
  await Promise.all(Array.from({ length: at }, async () => {
    for (let x = rest.shift(); x !== undefined; x = rest.shift()) await work(x);
  }));
}
export const sourcesDue = (now: number): Source[] =>
  data.sources.filter((s) => now - (s.askedAt ?? 0) >= ((s.failed ?? 0) >= TIRED ? DAY : EVERY_MS));

/** Ask those that are due. What is new waits in the inbox. */
export async function askSources(now: number, list = sourcesDue(now)): Promise<number> {
  let came = 0;
  await some(list, async (s) => {
    const page = await getPage(s.feed ?? s.url, { etag: s.etag, modified: s.modified });
    if (!data.sources.some((x) => x.id === s.id)) return; // taken off meanwhile
    if (page?.status === 304) return patch(s.id, { askedAt: now, okAt: now, failed: undefined });
    const items = page && (s.feed ? parseFeed(page.text, page.url)?.items : pageItems(page.text, page.url));
    // A page that has turned into something else is as good as gone.
    if (!items || (!items.length && s.known.length)) return patch(s.id, { askedAt: now, failed: (s.failed ?? 0) + 1 });
    const known = new Set(s.known);
    // An old item can turn up again under another address: a date settles it.
    const fresh = items.filter((i) => !known.has(i.id) && !(i.at && i.at < Math.max(s.addedAt - DAY, now - STALE)));
    came += fresh.length;
    const waiting = new Set(data.inbox.map((i) => i.url));
    await save({
      sources: data.sources.map((x) =>
        x.id !== s.id ? x : {
          ...x, askedAt: now, okAt: now, failed: undefined, etag: page.etag, modified: page.modified, came: x.came + fresh.length,
          known: [...new Set([...items.map((i) => i.id), ...x.known])].slice(0, Math.max(KNOWN, items.length)), ...newest(items, x.newestAt),
        }),
      inbox: [...data.inbox, ...fresh.filter((i) => !waiting.has(i.url)).map((i) => ({ ...i, source: s.id, foundAt: now }))]
        .filter((i) => now - i.foundAt < STALE).slice(-INBOX),
    });
  });
  return came;
}
/** Judged: out of the inbox, and counted for the sources that were right. */
export const judged = (items: NewItem[], told: NewItem[]): Promise<void> => {
  const gone = new Set(items.map((i) => i.url));
  return save({
    inbox: data.inbox.filter((i) => !gone.has(i.url)),
    sources: data.sources.map((s) => {
      const n = told.filter((i) => i.source === s.id).length;
      return n ? { ...s, told: s.told + n } : s;
    }),
  });
};

/** For the assistant, when it looks for more: what is followed, and what came of it. */
export const sourcesNote = (all: Source[]): string =>
  all.map((s) => `- ${s.name}（${s.url}）：收到 ${s.came} 条，其中 ${s.told} 条值得告知${(s.failed ?? 0) >= TIRED ? '；最近无法读取' : ''}`).join('\n');

/** Only for tests. */
export const resetSourcesForTest = () => {
  data = { sources: [], inbox: [] };
  ready = false;
  loading = null;
};
