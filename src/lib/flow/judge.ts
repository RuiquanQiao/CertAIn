/**
 * What is wrong with a set of pages, worked out from what each of them was
 * measured to show (measured.json). It knows nothing of this app: pages in,
 * verdicts out, so the same rules judge the app as it is, as it was, and as it
 * would be with a page hidden or two made one (docs/information-flow.html).
 */
export interface PageOf { id: string; name: string; en: string; asks: string; /** Another way of seeing that page; off by default. */ another?: string }
/** One change, and the pages that answer it: in words, by the pieces new on
 *  them (atoms.ts), or only by looking different. */
export interface Told { fact: string; what: string; of?: string; says: Record<string, string[]>; looks: string[] }
/** One quantity as several pages give it. */
export interface Value { what: string; /** After which change; none for the world as it is. */ when?: string; pages: Record<string, string> }
export interface Live { act: string; /** Pages that only came right after the app was opened again. */ late: string[] }
export interface Measured { told: Told[]; values: Value[]; live: Live[] }
export interface Model extends Measured { pages: PageOf[] }

export type Rule = 'overlap' | 'lost' | 'clash' | 'late';
export interface Finding { rule: Rule; /** Settled: known, and answered for by being off by default. */ settled?: true; pages: string[]; told: number[]; share?: number; same?: number; value?: Value; live?: Live }

/** Above this share of what a page answers to, another page answers to as well
 *  and the page has too little of its own to stand. Set between what was
 *  measured on pages known to overlap (92 to 100 %) and on pages known not to
 *  (83 % at most); judge.test.ts holds it there. */
export const TOO_MUCH = 0.88;

export const answers = (t: Told, page: string) => page in t.says || t.looks.includes(page);
export const answered = (m: Measured, page: string) => m.told.flatMap((t, i) => (answers(t, page) ? [i] : []));

export interface Overlap { /** Indexes into `told`. */ both: number[]; only: number[]; /** Of what the page answers to, how much the other does too. */ share: number; /** And how much of it in the same words, dates and numbers. */ same: number }
/** How much of `page` the page `other` tells as well. */
export function overlap(m: Measured, page: string, other: string): Overlap {
  const mine = answered(m, page);
  const both = mine.filter((i) => answers(m.told[i]!, other));
  const same = both.reduce((n, i) => {
    const [a, b] = [m.told[i]!.says[page], m.told[i]!.says[other]];
    return n + (!a || (a.length === 1 && a[0] === '~') ? 1 : b ? a.filter((x) => b.includes(x)).length / a.length : 0);
  }, 0);
  return { both, only: mine.filter((i) => !both.includes(i)), share: mine.length ? both.length / mine.length : 0, same: mine.length ? same / mine.length : 0 };
}

export function judge(m: Model): Finding[] {
  const out: Finding[] = [];
  const main = m.pages.filter((p) => !p.another);
  // Too much alike: the smaller of the two is the one to give up.
  for (const p of m.pages) {
    const most = m.pages.filter((o) => o.id !== p.id && (p.another || !o.another) && answered(m, o.id).length >= answered(m, p.id).length)
      .map((o) => ({ o, ...overlap(m, p.id, o.id) })).filter((x) => x.share >= TOO_MUCH).sort((a, b) => b.share - a.share || Number(!!a.o.another) - Number(!!b.o.another));
    const x = most[0];
    if (x) out.push({ rule: 'overlap', ...(p.another ? { settled: true as const } : {}), pages: [p.id, x.o.id], told: x.only, share: x.share, same: x.same });
  }
  // Told on no page that is there from the start. What belongs to one way of seeing things goes with it.
  const lost = m.told.flatMap((t, i) => (main.some((p) => answers(t, p.id)) ? [] : [i]));
  const own = lost.filter((i) => m.pages.some((p) => p.another && answers(m.told[i]!, p.id)));
  const nowhere = lost.filter((i) => !own.includes(i));
  if (nowhere.length) out.push({ rule: 'lost', pages: [], told: nowhere });
  if (own.length) out.push({ rule: 'lost', settled: true, pages: [...new Set(own.flatMap((i) => m.pages.filter((p) => answers(m.told[i]!, p.id)).map((p) => p.id)))], told: own });
  const here = (ids: string[]) => ids.filter((id) => m.pages.some((p) => p.id === id));
  for (const v of m.values) {
    const on = here(Object.keys(v.pages));
    if (new Set(on.map((p) => v.pages[p])).size > 1) out.push({ rule: 'clash', pages: on, told: [], value: v });
  }
  for (const l of m.live) if (here(l.late).length) out.push({ rule: 'late', pages: here(l.late), told: [], live: l });
  return out;
}
export const problems = (m: Model) => judge(m).filter((f) => !f.settled);

/** The same app with a page taken away. */
export const without = (m: Model, id: string): Model => ({ ...m, pages: m.pages.filter((p) => p.id !== id) });
/** The same app with one page's contents moved onto another. */
export function merged(m: Model, from: string, into: string): Model {
  const swap = <T>(r: Record<string, T>, join: (a: T, b: T) => T): Record<string, T> => {
    if (!(from in r)) return r;
    const { [from]: a, ...rest } = r;
    return { ...rest, [into]: into in rest ? join(rest[into]!, a!) : a! };
  };
  return {
    ...without(m, from),
    told: m.told.map((t) => ({ ...t, says: swap(t.says, (a, b) => [...new Set([...a, ...b])]), looks: [...new Set(t.looks.map((p) => (p === from ? into : p)))] })),
    values: m.values.map((v) => ({ ...v, pages: swap(v.pages, (a) => a) })),
    live: m.live.map((l) => ({ ...l, late: [...new Set(l.late.map((p) => (p === from ? into : p)))] })),
  };
}
