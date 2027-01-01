/** Where words quoted from a text stand in what is on the screen. The quotation
 *  was taken from the source, the screen shows it laid out, so marks and spaces
 *  do not count (docs/ai-agent.md 6.2). */
const COUNTS = /[\p{L}\p{N}]/u;

export function findPassage(root: Element, said: string): Range | null {
  const want = [...said.toLowerCase()].filter((c) => COUNTS.test(c)).join('');
  if (!want) return null;
  const doc = root.ownerDocument;
  const walk = doc.createTreeWalker(root, 4 /* text */);
  const at: [Text, number, number][] = [];
  let text = '';
  for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
    let i = 0;
    for (const c of n.data) {
      if (COUNTS.test(c)) for (const low of c.toLowerCase()) {
        if (!COUNTS.test(low)) continue;
        text += low;
        for (let k = 0; k < low.length; k++) at.push([n, i, i + c.length]);
      }
      i += c.length;
    }
  }
  const from = text.indexOf(want);
  if (from < 0) return null;
  const range = doc.createRange();
  range.setStart(at[from]![0], at[from]![1]);
  range.setEnd(at[from + want.length - 1]![0], at[from + want.length - 1]![2]);
  return range;
}

const NAME = 'chat-passage';
/** Marked without touching the document, so nothing drawn by React changes. */
export function markPassage(range: Range | null): void {
  if (typeof CSS === 'undefined' || !('highlights' in CSS)) return;
  if (range) CSS.highlights.set(NAME, new Highlight(range));
  else CSS.highlights.delete(NAME);
}
