/**
 * What a page newly says once one fact has changed, in pieces that can be
 * compared with what another page says: a date is the same date and a length of
 * time the same length however each page writes it. This is what makes an
 * overlap measurable: two pages that answer a change with the same pieces tell
 * the same thing, whether it is stored or worked out.
 */

/** Something changed there that is none of the kinds below: a colour, a place, a fixed word. */
export const LOOKS = '~';

const DATE = /(?:(\d{4})[-/年])?(\d{1,2})(?:\/| ?月 ?|-)(\d{1,2}) ?日?(?!\d)/g;
const LENGTH = /(?:(\d+(?:\.\d+)?) ?(?:小时|h)(?![a-z]))? ?(?:(\d+) ?(?:分钟|分|min|m)(?![a-z\d]))?/g;
const SHARE = /(\d+(?:\.\d+)?)%/g;

/** The dates, lengths of time, shares, and words of the world in one text. */
export function pieces(text: string, words: readonly string[]): string[] {
  const out: string[] = [];
  let rest = text;
  const take = (re: RegExp, name: (m: RegExpExecArray) => string | undefined) => {
    for (const m of text.matchAll(re)) { const n = m[0].trim() && name(m as RegExpExecArray); if (n) { out.push(n); rest = rest.replace(m[0], ' '); } }
  };
  take(DATE, (m) => (Number(m[2]) <= 12 && Number(m[3]) <= 31 ? `日期 ${Number(m[2])}/${Number(m[3])}` : undefined));
  take(LENGTH, (m) => (m[1] || m[2] ? `时长 ${Math.round(Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0))} 分钟` : undefined));
  take(SHARE, (m) => `比例 ${Math.round(Number(m[1]))}%`);
  // The longest first: a title is not also counted as the shorter one within it.
  for (const w of [...words].sort((a, b) => b.length - a.length)) if (rest.includes(w)) { out.push(`「${w}」`); rest = rest.split(w).join(' '); }
  return out;
}

const count = (xs: string[]) => xs.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<string, number>());

/** What `after` says that `before` did not; if it only says less, what is gone. */
export function newly(before: string[], after: string[], words: readonly string[]): string[] {
  const [b, a] = [before, after].map((t) => count(t.flatMap((x) => pieces(x, words)))) as [Map<string, number>, Map<string, number>];
  const more = [...a].filter(([k, n]) => n > (b.get(k) ?? 0)).map(([k]) => k);
  const less = [...b].filter(([k, n]) => n > (a.get(k) ?? 0)).map(([k]) => `不再有 ${k}`);
  const all = more.length ? more : less;
  return all.length ? all.sort() : [LOOKS];
}

/** Every word a person put into a world: names and sentences, not ids and kinds. */
export function wordsOf(x: unknown): string[] {
  const out = new Set<string>();
  const walk = (v: unknown): void => {
    if (typeof v === 'string') {
      if (/^[[{]/.test(v)) { try { return walk(JSON.parse(v)); } catch { /* not that kind */ } }
      for (const line of v.split('\n')) { const s = line.replace(/^[#\-\s]+/, '').trim(); if (/[\u4e00-\u9fff]{2}/.test(s)) out.add(s); }
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') for (const [k, y] of Object.entries(v)) { if (/[\u4e00-\u9fff]{2}/.test(k)) out.add(k); walk(y); }
  };
  walk(x);
  return [...out];
}
