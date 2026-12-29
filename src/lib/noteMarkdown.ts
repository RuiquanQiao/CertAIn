/**
 * Notes (`task.description`) are ordinary Markdown, one block per paragraph.
 *
 * Until 2026-12-29 the notes editor wrote one block per LINE, with a level of
 * indent as two leading spaces. Read as Markdown, two such lines are one
 * paragraph, so everything written before then would run together. Text pasted
 * from elsewhere, or written by the assistant, often has the same shape.
 *
 * `toStandardMarkdown` puts the missing blank lines in and lines nested items up
 * with their parent. Text that already is standard comes back unchanged, so it
 * runs on every open and nothing is stored until the user edits
 * (docs/relation-graph.md, part 7).
 */

const FENCE = /^(\s*)(`{3,}|~{3,})(.*)$/;
const ITEM = /^([-*+]|\d{1,9}[.)])(\s+|$)/;
const RULE = /^([-*_])(\s*\1){2,}\s*$/;
/** What an indented line without a list above it starts with: Markdown drops
 *  leading spaces (or reads four as code), and keeps these. */
export const INDENT = '\u2003\u2003';

type Kind = 'item' | 'quote' | 'text' | 'own';

interface Open {
  /** Where the item's marker stood in the source. */
  src: number;
  /** Where its text stands in the result. */
  text: number;
}

/** A line break inside a block: an odd number of `\` at the end of the line. */
const continues = (line: string) => (/\\+$/.exec(line)?.[0].length ?? 0) % 2 === 1;
const widthOf = (space: string) => [...space].reduce((n, ch) => n + (ch === '\t' ? 4 : 1), 0);

/** The second line of a table, with or without bars at its ends. */
const DELIMITERS = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)+\|?\s*$/;

export function toStandardMarkdown(md: string): string {
  const src = md.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  const open: Open[] = [];
  let prev: Kind | null = null;
  const push = (kind: Kind, ...lines: string[]) => {
    const together = prev === kind && (kind === 'item' || kind === 'quote');
    if (prev !== null && !together) out.push('');
    out.push(...lines);
    prev = kind;
  };
  /** The list item a line at this column belongs to, if any. */
  const parentOf = (at: number) => {
    while (open.length && at < open[open.length - 1]!.src + 2) open.pop();
    return open[open.length - 1];
  };

  for (let i = 0; i < src.length; i++) {
    const line = src[i]!;
    if (!line.trim()) {
      out.push(line);
      prev = null;
      continue;
    }
    const lead = /^\s*/.exec(line)![0].replace(/\u2003|\u3000/g, '');
    const at = widthOf(lead);
    const body = line.slice(lead.length);

    const fence = FENCE.exec(line);
    if (fence && !(fence[2]![0] === '`' && fence[3]!.includes('`'))) {
      const inner: string[] = [];
      const end = new RegExp(`^\\s*${fence[2]![0]}{${fence[2]!.length},}\\s*$`);
      while (i + 1 < src.length) {
        inner.push(src[++i]!);
        if (end.test(src[i]!)) break;
      }
      const pad = ' '.repeat(parentOf(at)?.text ?? 0);
      // The old editor indented only the opening line; the code itself was as typed.
      const lined = inner.every((l) => !l.trim() || l.startsWith(pad));
      push('own', pad + body, ...inner.map((l) => (lined || !l.trim() ? l : pad + l)));
      continue;
    }

    const table = body.startsWith('|') || (body.includes('|') && DELIMITERS.test(src[i + 1] ?? ''));
    if (body.startsWith('<') || body.startsWith('$$') || table) {
      // HTML and tables run to the next blank line, an equation to its closing mark.
      const math = body.startsWith('$$');
      const run = [line];
      if (!(math && body.trim().length > 4 && body.trim().endsWith('$$'))) {
        while (i + 1 < src.length && (math || src[i + 1]!.trim())) {
          run.push(src[++i]!);
          if (math && src[i]!.trim().endsWith('$$')) break;
        }
      }
      push('own', ...run);
      continue;
    }

    const parent = parentOf(at);
    const pad = parent ? ' '.repeat(parent.text) : '';
    const item = RULE.test(body) ? null : ITEM.exec(body);
    let kind: Kind;
    let first: string;
    if (item) {
      const gap = item[2]!.length;
      open.push({ src: at, text: pad.length + item[1]!.length + (gap >= 1 && gap <= 4 ? gap : 1) });
      kind = 'item';
      first = pad + body;
    } else if (RULE.test(body)) {
      kind = 'own';
      // `---` on the first line would open front matter and hide what follows it.
      first = pad + (out.length === 0 ? '***' : body);
    } else {
      kind = body.startsWith('>') ? 'quote' : 'text';
      const plain = kind === 'text' && !/^#{1,6}(\s|$)/.test(body);
      first = parent || !plain ? pad + body : INDENT.repeat(Math.floor(at / 2)) + body;
    }
    const lines = [first];
    while (continues(src[i]!) && i + 1 < src.length && src[i + 1]!.trim() && !FENCE.test(src[i + 1]!)) lines.push(src[++i]!);
    push(kind, ...lines);
  }
  return out.join('\n');
}
