import { persistDisposable } from '@/lib/persistedPrefs';

/**
 * Persisted caches of MEASURED node heights.
 *
 * Two of them, for the same reason: a box's real height is only knowable once
 * it has been rendered, but plenty of code needs a height when nothing is
 * rendered — the view-independent settle (`graphSettle.ts`) runs while the graph
 * isn't mounted, and virtualisation culls off-screen nodes so they have no DOM
 * at all. Both read the last value the graph measured and stored here.
 *
 *   - **title bars** (containers): the bar wraps for long titles, and children
 *     sit below it, so the whole subtree depends on this number.
 *   - **leaf content**: a leaf's height is otherwise DERIVED from a canvas
 *     text measurement against `G.LEAF_CHROME_W`, a hand-maintained constant
 *     standing in for "everything in the title row that isn't title text".
 *     That constant is a guess, and a guess that runs low builds the box
 *     SHORTER than the text it holds — text spills out (2026-08-22). The
 *     measured value is the truth, and the layout takes `max(derived, measured)`
 *     so the box can never be shorter than its content whatever ends up in the
 *     row. **Text must never leave its box, under any change, automatic or
 *     manual** — that invariant is enforced here, by measurement, not by
 *     keeping a constant in sync by hand.
 */

function loadCache(key: string): Map<string, number> {
  const map = new Map<string, number>();
  try {
    const raw = JSON.parse(window.localStorage.getItem(key) ?? 'null') as Record<
      string,
      unknown
    > | null;
    if (raw && typeof raw === 'object') {
      for (const [k, v] of Object.entries(raw)) if (typeof v === 'number') map.set(k, v);
    }
  } catch {
    /* swallow */
  }
  return map;
}

/** Debounced writer per key — the graph reports heights in bursts as nodes
 *  mount and titles reflow. */
function makeSaver(key: string) {
  let timer: number | null = null;
  let pending: Map<string, number> | null = null;
  return (map: Map<string, number>) => {
    pending = map;
    if (timer !== null) return;
    timer = window.setTimeout(() => {
      timer = null;
      const m = pending;
      pending = null;
      if (!m) return;
      persistDisposable(key, Object.fromEntries(m));
    }, 500);
  };
}

const TITLE_KEY = 'certain.graphTitleHeights.v1';
const LEAF_KEY = 'certain.graphLeafHeights.v2';

export const loadTitleHeightCache = () => loadCache(TITLE_KEY);
export const saveTitleHeightCache = makeSaver(TITLE_KEY);

/** A height holds for the title and the width it was measured at, and for no
 *  other: kept by task alone, it left a box too tall for its shortened title. */
export const leafKey = (id: string, title: string, w: number): string => {
  let h = 0;
  for (let i = 0; i < title.length; i++) h = (h * 31 + title.charCodeAt(i)) | 0;
  return `${id}|${Math.round(w)}|${(h >>> 0).toString(36)}`;
};
export const loadLeafHeightCache = () => loadCache(LEAF_KEY);
/** One measurement per task: the newest. */
export const withLeafHeight = (map: Map<string, number>, key: string, h: number): Map<string, number> => {
  if (map.get(key) === h) return map;
  const id = key.slice(0, key.indexOf('|') + 1);
  return new Map([...map].filter(([k]) => !k.startsWith(id))).set(key, h);
};
export const saveLeafHeightCache = makeSaver(LEAF_KEY);
