/**
 * One reply as the messages a person would have sent (docs/ai-agent.md 6.2):
 * a paragraph each. What only makes sense whole stays whole: a short list with
 * the line that introduces it, and anything laid out to be taken in at a glance
 * (headings, tables, three points or more), which would fall to pieces.
 */
const MOST = 5;
const DOCUMENT = /^(?: {0,3}(?:#{1,6}\s|```|~~~)|\s*\|.*\|\s*$|\s*\$\$)/m;
const JOINS = /^(?:\s*(?:[-*+]|\d+[.)])\s|>|\s{2,})/;

const POINT = /^\s{0,3}(?:[-*+]|\d+[.)])\s/gm;
export const laidOut = (text: string): boolean => DOCUMENT.test(text) || (text.match(POINT)?.length ?? 0) >= 3;

export function bubbles(content: string): string[] {
  const text = content.trim();
  if (!text) return [];
  if (laidOut(text)) return [text];
  const out: string[] = [];
  for (const part of text.split(/\n[ \t]*\n+/).filter((p) => p.trim())) {
    if (out.length && JOINS.test(part)) out[out.length - 1] += `\n\n${part}`;
    else out.push(part);
  }
  return out.length > MOST ? [text] : out;
}

/** Of a reply still being written, only what is finished is shown, as from
 *  anyone who is typing, and only once it is long enough to be read meanwhile. */
const LONG = 280;
export function finished(text: string): string[] {
  if (text.length < LONG) return [];
  if (laidOut(text)) return [text];
  const end = text.lastIndexOf('\n\n');
  return end < 0 ? (text.length > 2 * LONG ? [text] : []) : bubbles(text.slice(0, end));
}
