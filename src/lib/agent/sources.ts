import { useSyncExternalStore } from 'react';
import { store } from '@/db';
import { feedLinks, likelyFeeds, logItems, looksLikeFeed, pageItems, pageTitle, parseFeed, publishedAt, readOpml, type FeedItem } from '@/lib/feeds';
import { SHELF, onShelf } from './shelf';
import { readTags, sortOut, type Tags } from './facets';
import type { AIProvider } from '@/lib/ai/provider';
import type { Kind } from './kinds';
import { getPage, publicAddress } from './webTools';

/**
 * The places the assistant keeps an eye on for the user (docs/ai-agent.md 5.1):
 * the first of the two layers of news from outside. Asking them what is new is
 * plain code and costs no tokens; only what is new goes on to be judged and
 * written up (brief.ts).
 */
export interface Source {
  id: string;
  name: string;
  /** The page a person would open. */
  url: string;
  /** Its feed; without one the page itself is compared. */
  feed?: string;
  /** Without a feed: the page is a list of changes, by day or version. */
  log?: true;
  why?: string;
  /** What it is like (facets.ts); none = nobody has said yet. */
  tags?: Tags;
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
  /** Items known already: their ids, and for a page without a feed their
   *  headlines too, so that new addresses alone are not taken for news. */
  known: string[];
  /** The site was rebuilt then, and compared afresh from there. */
  rebuiltAt?: number;
  /** The newest item's day. */
  newestAt?: number;
  /** How many have come in, and how many of those were worth telling. */
  came: number;
  told: number;
}
/** Why an item was worth telling. */
export interface Verdict {
  what: string;
  effect: string;
  goal?: string;
}
/** What came in, kept for the user to look through. */
export interface Received {
  id: string;
  title: string;
  url: string;
  /** Where from, as it was called then. */
  from: string;
  at?: number;
  foundAt: number;
  verdict?: Verdict;
  summary?: string;
  /** Worth opening, worth a line, or neither; none = not judged yet. */
  tier?: 'read' | 'know' | 'skip';
}
/** One matter in a brief: the day's main one, one told in a few words, or a line. */
export interface Story {
  size: 'lead' | 'story' | 'line';
  /** Empty for a line. */
  title: string;
  /** Paragraphs, with an empty line between them. */
  text: string;
  refs: { url: string; from: string; title?: string; minutes?: number }[];
  topic?: string;
  task?: string;
  /** What sort of news it is (kinds.ts). */
  kind?: Kind;
  /** It has been on the screen. */
  seenAt?: number;
  /** Its source was opened, or it was taken to the conversation. */
  openedAt?: number;
  /** Not seen in its day, and judged anew since: not shown any more. */
  folded?: true;
}
/** What tells one matter of an edition from another. */
export const storyKey = (s: Pick<Story, 'title' | 'text' | 'refs'>): string => `${s.refs[0]?.url ?? ''} ${s.title || s.text.slice(0, 80)}`;
/** The brief of one day (brief.ts). */
export interface Edition {
  /** Day key (calendarDays.ts). */
  day: number;
  at: number;
  /** How the day compares with others; the length goes by it. */
  weight: 'quiet' | 'usual' | 'big' | 'landmark';
  headline: string;
  overview: string;
  /** In the order to read them. */
  stories: Story[];
  /** How many had come in. */
  total: number;
  /** Never looked at, and taken up in a later one: not shown any more. */
  folded?: true;
}
/** An edition as it is kept, from when every one had the same two lists too. */
function readEdition(raw: unknown): Edition[] {
  const e = raw as Partial<Edition> & {
    read?: { url: string; from: string; title: string; headline: string; points: string[]; minutes?: number; task?: string }[];
    know?: { topic: string; lines: { text: string; refs: Story['refs'] }[] }[];
  };
  if (typeof e?.day !== 'number' || typeof e.at !== 'number') return [];
  const stories: Story[] = Array.isArray(e.stories) ? e.stories : [
    ...(e.read ?? []).map((r): Story => ({
      size: 'story', title: r.headline, text: r.points.join('\n\n'), refs: [{ url: r.url, from: r.from, title: r.title, ...(r.minutes ? { minutes: r.minutes } : {}) }], ...(r.task ? { task: r.task } : {}),
    })),
    ...(e.know ?? []).flatMap((k) => k.lines.map((l): Story => ({ size: 'line', title: '', text: l.text, refs: l.refs, topic: k.topic }))),
  ];
  return [{ day: e.day, at: e.at, weight: e.weight ?? 'usual', headline: e.headline ?? '', overview: e.overview ?? '', stories, total: e.total ?? 0, ...(e.folded ? { folded: true as const } : {}) }];
}
interface Saved {
  sources: Source[];
  received: Received[];
  /** The newest first. */
  editions: Edition[];
  /** Kinds of thing to see less of. */
  less: string[];
  /** When the assistant last chose sources by itself, and whether it found any. */
  chosen?: { at: number; n: number };
  /** The page was last looked at. */
  lookedAt?: number;
  /** Whether each matter was seen is kept by itself. */
  each?: true;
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
const RECEIVED = 400;
const EDITIONS = 60;
/** So many new items at once on a page without a feed look like a new design. */
const SUSPECT = 6;
/** An item can wait this long to be judged; then it is no longer news. */
const STALE = 14 * DAY;

const EMPTY: Saved = { sources: [], received: [], editions: [], less: [] };
let data = EMPTY;
let ready = false;
const listeners = new Set<() => void>();
export const theSources = () => data.sources;
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));
export const useSources = () => useSyncExternalStore(subscribe, theSources);
export const theReceived = () => data.received;
export const useReceived = () => useSyncExternalStore(subscribe, theReceived);
export const chosenLast = () => data.chosen;
export const useChosenLast = () => useSyncExternalStore(subscribe, chosenLast);
export const theEditions = () => data.editions;
export const useEditions = () => useSyncExternalStore(subscribe, theEditions);
export const theLess = () => data.less;
export const useLess = () => useSyncExternalStore(subscribe, theLess);
/** How many matters the newest brief tells of, if it has not been looked at. */
export const useUnlooked = () => useSyncExternalStore(subscribe, () => {
  const e = data.editions[0];
  // Opening it is enough: which of its matters were read is for the assistant
  // to go by, not a count for the user to clear.
  return e && e.at > (data.lookedAt ?? 0) ? e.stories.filter((s) => s.size !== 'line' && !s.seenAt).length : 0;
});
/** What was written on other days than `day` and has not been seen. */
export const unread = (day: number): Edition[] =>
  data.editions.flatMap((e) => {
    if (e.day >= day || e.folded) return [];
    const stories = e.stories.filter((s) => !s.seenAt && !s.folded);
    return stories.length ? [{ ...e, stories }] : [];
  });
/** Not judged yet, the newest first. */
export const unjudged = (now: number): Received[] =>
  data.received.filter((r) => !r.tier && now - r.foundAt < STALE).sort((a, b) => (b.at ?? b.foundAt) - (a.at ?? a.foundAt));

let loading: Promise<void> | null = null;
export function loadSources(): Promise<void> {
  loading ??= store.getKV<Partial<Saved>>(KEY).then((raw) => {
    data = {
      sources: (Array.isArray(raw?.sources) ? raw.sources : []).filter((s) => s && typeof s.id === 'string' && !!publicAddress(s.url))
        .map((s) => ({ ...s, ...(s.tags ?? onShelf(s)?.tags ? { tags: readTags(s.tags ?? onShelf(s)!.tags) } : {}), goals: s.goals ?? [], known: s.known ?? [], came: s.came ?? 0, told: s.told ?? 0 })),
      received: Array.isArray(raw?.received) ? raw.received : [],
      editions: (Array.isArray(raw?.editions) ? raw.editions : []).flatMap(readEdition)
        .map((e) => (raw?.each || e.at > (raw?.lookedAt ?? 0) ? e : { ...e, stories: e.stories.map((s) => ({ ...s, seenAt: raw!.lookedAt! })) })),
      each: true,
      less: Array.isArray(raw?.less) ? raw.less : [],
      ...(raw?.chosen ? { chosen: raw.chosen } : {}),
      ...(raw?.lookedAt ? { lookedAt: raw.lookedAt } : {}),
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
export const choseSources = (at: number, n: number) => save({ chosen: { at, n } });
export const lookedAtNews = async (now = Date.now()): Promise<void> => {
  await loadSources();
  if ((data.editions[0]?.at ?? 0) > (data.lookedAt ?? 0)) await save({ lookedAt: now });
};
/** These have been on the screen, or were gone into. */
export async function markStories(day: number, keys: ReadonlySet<string>, how: 'seenAt' | 'openedAt', now = Date.now()): Promise<void> {
  await loadSources();
  const news = (s: Story) => keys.has(storyKey(s)) && (!s.seenAt || !s[how]);
  if (!data.editions.some((e) => e.day === day && e.stories.some(news))) return;
  await save({ editions: data.editions.map((e) => (e.day !== day ? e : { ...e, stories: e.stories.map((s) => (news(s) ? { ...s, seenAt: s.seenAt ?? now, [how]: now } : s)) })) });
}
export const seeLess = (topic: string) => save({ less: [...data.less.filter((x) => x !== topic), topic].slice(-30) });
export const seeAgain = (topic: string) => save({ less: data.less.filter((x) => x !== topic) });
/** Found by looking for it rather than on a source: goes with the rest. */
export const receive = (list: Received[]): Promise<void> => {
  const had = new Set(data.received.map((r) => r.id));
  return save({ received: [...data.received, ...list.filter((r) => !had.has(r.id)).map((r) => ({ ...r, tier: 'read' as const }))].slice(-RECEIVED) });
};
const patch = (id: string, p: Partial<Source>) => save({ sources: data.sources.map((s) => (s.id === id ? { ...s, ...p } : s)) });

// ── Finding out how to follow a page ──────────────────────────────────────
interface Way {
  url: string;
  feed?: string;
  log?: true;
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
  if (!page) return null;
  const log = logItems(page.text, at);
  if (log.length) return { url: address, log: true, title: pageTitle(page.text), items: log };
  const items = pageItems(page.text, at);
  return items.length >= 3 ? { url: address, title: pageTitle(page.text), items } : null;
}
const headline = (i: FeedItem) => `t:${i.title.toLowerCase()}`;
const marks = (items: FeedItem[], feed: boolean) => items.flatMap((i) => (feed ? [i.id] : [i.id, headline(i)]));

const same = (a: string, b: string) => {
  const key = (x: string) => x.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '').toLowerCase();
  return key(a) === key(b);
};
export interface Wanted {
  url: string;
  name?: string;
  why?: string;
  tags?: Tags;
  goal?: string;
  /** The page to open, where `url` is a feed. */
  home?: string;
  by: Source['by'];
  /** Take in what has come out since then, for a page that is not empty on the first day. */
  since?: number;
}
export type Followed = { source: Source; already?: true } | { failed: 'address' | 'unreadable' | 'full' };
/** From one source, of what came out before it was followed. */
const FIRST = 4;
/** Follow a page. What is on it now counts as known: only what comes after is
 *  news, unless `since` asks for the last days as well. */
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
  // The front page of a site that is on the shelf: what is there is known to work.
  const host = (u: string) => new URL(u).hostname.replace(/^www\./, '');
  const shelved = new URL(address).pathname === '/' && SHELF.find((x) => host(x.home ?? x.url) === host(address) || host(x.url) === host(address));
  const way = (shelved && (await findWay(shelved.url))) || (await findWay(address));
  if (!way) return { failed: 'unreadable' };
  const twin = way.feed && data.sources.find((s) => s.feed && same(s.feed, way.feed!));
  if (twin) return known(twin);
  const source: Source = {
    id: crypto.randomUUID().slice(0, 8), name: (w.name || way.title || new URL(address).hostname).slice(0, 60), url: w.home ?? way.url,
    ...(way.feed ? { feed: way.feed } : {}), ...(way.log ? { log: true as const } : {}), ...(w.why ? { why: w.why.slice(0, 160) } : {}), goals: w.goal ? [w.goal] : [], by: w.by, addedAt: now,
    okAt: now, askedAt: now, known: marks(way.items, !!way.feed), came: 0, told: 0, ...newest(way.items, undefined),
  };
  const recent = w.since ? (await withDates(way.items.slice(0, way.feed || way.log ? 50 : 6), !way.feed && !way.log)).filter((i) => i.at && i.at >= w.since! && i.at <= now + DAY).slice(0, FIRST) : [];
  source.came = recent.length;
  const tags = onShelf(source)?.tags ?? (w.tags && Object.keys(w.tags).length ? w.tags : undefined);
  if (tags) source.tags = tags;
  await save({ sources: [...data.sources, source], ...taken(recent, source, now) });
  return { source };
}
export const unfollow = async (id: string): Promise<void> => {
  await loadSources();
  await save({ sources: data.sources.filter((s) => s.id !== id) });
};
/** Have those sorted that nobody has said anything about. */
export async function sortSources(provider: AIProvider): Promise<void> {
  await loadSources();
  const tags = await sortOut(provider, data.sources.filter((s) => !s.tags).slice(0, 40));
  if (tags.size) await save({ sources: data.sources.map((s) => (tags.has(s.id) ? { ...s, tags: tags.get(s.id)! } : s)) });
}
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
/** Links carry no day; the article does. */
async function withDates(items: FeedItem[], ask: boolean): Promise<FeedItem[]> {
  if (!ask) return items;
  const dated = new Map<string, number>();
  await some(items.slice(0, 12), async (i) => {
    const article = await getPage(i.url);
    const at = article && publishedAt(article.text);
    if (at) dated.set(i.id, at);
  });
  return items.map((i) => (dated.has(i.id) ? { ...i, at: dated.get(i.id)! } : i));
}
/** On record, to be judged. */
const taken = (fresh: FeedItem[], s: Source, now: number): Pick<Saved, 'received'> => {
  const had = new Set(data.received.map((r) => r.id));
  return {
    received: [...data.received, ...fresh.filter((i) => !had.has(i.id)).map((i): Received => ({ id: i.id, title: i.title, url: i.url, from: s.name, foundAt: now, ...(i.at ? { at: i.at } : {}), ...(i.summary ? { summary: i.summary.slice(0, 200) } : {}) }))].slice(-RECEIVED),
  };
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

/** Ask those that are due. What is new waits to be judged. */
export async function askSources(now: number, list = sourcesDue(now)): Promise<number> {
  let came = 0;
  await some(list, async (s) => {
    const page = await getPage(s.feed ?? s.url, { etag: s.etag, modified: s.modified });
    if (!data.sources.some((x) => x.id === s.id)) return; // taken off meanwhile
    if (page?.status === 304) return patch(s.id, { askedAt: now, okAt: now, failed: undefined });
    const items = page && (s.feed ? parseFeed(page.text, page.url)?.items : s.log ? logItems(page.text, page.url) : pageItems(page.text, page.url));
    // A page that has turned into something else is as good as gone.
    if (!items || (!items.length && s.known.length)) return patch(s.id, { askedAt: now, failed: (s.failed ?? 0) + 1 });
    const known = new Set(s.known);
    // An old item can turn up again under another address: a date settles it.
    const old = (at: number | undefined) => !!at && at < Math.max(s.addedAt - DAY, now - STALE);
    let fresh = items.filter((i) => !known.has(i.id) && !(!s.feed && known.has(headline(i))) && !old(i.at));
    const rebuilt = !s.feed && fresh.length >= SUSPECT && fresh.length > items.length / 2;
    if (!s.feed && !s.log && fresh.length) {
      // After a new design only those that say they are recent count.
      fresh = (await withDates(fresh, true)).filter((i) => !(rebuilt ? !i.at || old(i.at) : old(i.at)));
    } else if (rebuilt) fresh = fresh.filter((i) => i.at);
    if (!data.sources.some((x) => x.id === s.id)) return;
    came += fresh.length;
    await save({
      sources: data.sources.map((x) =>
        x.id !== s.id ? x : {
          ...x, askedAt: now, okAt: now, failed: undefined, etag: page.etag, modified: page.modified, came: x.came + fresh.length,
          known: [...new Set([...marks(items, !!s.feed), ...x.known])].slice(0, Math.max(KNOWN, items.length * 2)), ...newest(s.feed || s.log ? items : fresh, x.newestAt),
          ...(rebuilt ? { rebuiltAt: now } : {}),
        }),
      ...taken(fresh, s, now),
    });
  });
  return came;
}
/** Judged from the headlines. */
export const judged = (tiers: ReadonlyMap<string, NonNullable<Received['tier']>>): Promise<void> =>
  save({ received: data.received.map((r) => (tiers.has(r.id) ? { ...r, tier: tiers.get(r.id)! } : r)) });
/** A day has one brief: written again, it takes the place of the one before. */
export const publish = (e: Edition): Promise<void> => {
  const again = data.editions.some((x) => x.day === e.day);
  const by = new Map<string, number>();
  if (!again) for (const s of e.stories) for (const from of new Set(s.refs.map((r) => r.from))) by.set(from, (by.get(from) ?? 0) + 1);
  // Written again the same day: what was seen stays seen.
  const was = new Map(data.editions.find((x) => x.day === e.day)?.stories.map((s) => [storyKey(s), s]));
  const fresh = { ...e, stories: e.stories.map((s) => ({ ...s, ...(was.get(storyKey(s))?.seenAt ? { seenAt: was.get(storyKey(s))!.seenAt } : {}) })) };
  // What went unread is taken up in this one: one brief is waiting, never a row
  // of them, nor a leftover in each.
  const settled = (x: Edition): Edition =>
    x.day >= e.day ? x
      : x.at > (data.lookedAt ?? 0) && !x.stories.some((s) => s.seenAt) ? { ...x, folded: true }
      : { ...x, stories: x.stories.map((s) => (s.seenAt ? s : { ...s, folded: true as const })) };
  return save({
    editions: [fresh, ...data.editions.filter((x) => x.day !== e.day).map(settled)].slice(0, EDITIONS),
    sources: data.sources.map((s) => (by.has(s.name) ? { ...s, told: s.told + by.get(s.name)! } : s)),
  });
};
const TRIED = 30 * DAY;
const TRIED_ITEMS = 15;
/** Sources the assistant chose that have brought nothing worth telling, or
 *  whose goals are all over, are dropped without asking. Returns their names. */
export async function retire(now: number, alive: (goal: string) => boolean): Promise<string[]> {
  const out = data.sources.filter((s) => s.by === 'assistant' && now - s.addedAt > TRIED && ((s.came >= TRIED_ITEMS && !s.told) || (s.goals.length > 0 && !s.goals.some(alive))));
  if (out.length) await save({ sources: data.sources.filter((s) => !out.includes(s)) });
  return out.map((s) => s.name);
}
/** Kept by triage since the brief before today's, and how many came in altogether. */
export function forBrief(day: number): { items: Received[]; total: number } {
  const since = data.editions.find((e) => e.day < day)?.at ?? 0;
  const all = data.received.filter((r) => r.foundAt > since);
  return { items: all.filter((r) => r.verdict || r.tier === 'read' || r.tier === 'know'), total: all.length };
}

/** For the assistant, when it looks for more: what is followed, and what came of it. */
export const sourcesNote = (all: Source[]): string =>
  all.map((s) => `- ${s.name}（${s.url}）：收到 ${s.came} 条，其中 ${s.told} 条值得告知${(s.failed ?? 0) >= TIRED ? '；最近无法读取' : ''}`).join('\n');

/** Only for tests. */
export const resetSourcesForTest = () => {
  data = EMPTY;
  ready = false;
  loading = null;
};
