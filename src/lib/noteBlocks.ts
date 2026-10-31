/**
 * The notes field's block model — the pure half of the Notion-style editor in
 * `TaskDetailPanel`.
 *
 * Notes are stored as ONE Markdown string (`task.description`) so the AI agent
 * and every other reader stay untouched. The editor only *projects* that string
 * into editable blocks and back. Everything in here is a pure function so the
 * projection can be pinned down by tests (`noteBlocks.test.ts`) — the
 * round-trip `parse → serialize → parse` is the contract the editor lives or
 * dies by: whatever you see on screen has to come back identically after a
 * reload. See `docs/relation-graph.md` 第七部分 (N0–N4).
 */

import { nanoid } from 'nanoid';

export interface Block {
  id: string;
  /** The block's Markdown, decoded. May span several lines — see “soft line
   *  breaks” below; the `\` continuation markers live only in the serialised
   *  form, never in here, so the textarea never shows them. */
  text: string;
  /** Indent level (Notion-style). Stored separately from `text`; serialised
   *  back to leading 2-space groups on the block's FIRST line so it round-trips
   *  through the Markdown string. Applied as a left margin on the whole block
   *  row — content AND gutter shift together, and it survives the
   *  render→edit→render cycle (unlike literal leading spaces, which only nest
   *  inside a Markdown list). */
  indent: number;
}

/** Pixels of left margin per indent level. */
export const INDENT_PX = 24;
/** Markdown encoding of one indent level. */
const INDENT_UNIT = '  ';
/** Hard cap so a runaway Tab can't push a block off-screen. */
export const MAX_INDENT = 10;

const FENCE = /^\s*```/;

/** Does this block's text open a fenced code block? Fences are the one shape
 *  that owns its newlines outright — no continuation encoding, interior
 *  whitespace verbatim. */
function isFenced(text: string): boolean {
  return FENCE.test(text);
}

// — Soft line breaks (Shift+Enter) ————————————————————————————————
//
// A block can hold several lines. Markdown has no "this is still the same
// block" marker of its own, so we lean on the one thing it does have: a line
// ending in a backslash is a HARD LINE BREAK, and the line after it continues
// the same paragraph / quote / list item (CommonMark lazy continuation).
//
// So `> 第一行\` + `第二行` is, to any Markdown renderer on earth — the agent's
// included — one blockquote with a line break inside. And it parses back into
// exactly the one block the user was looking at.
//
// Without that marker the newline was ambiguous: `serializeBlocks` joined
// blocks with "\n" too, so on reload a Shift+Enter'd quote came back as
// `> 第一行` plus two ORPHAN paragraph blocks — the quote bar collapsed onto
// its first line. That bug is what these two functions exist to kill.
//
// A literal trailing backslash the user typed is escaped by doubling (`\\`),
// which is also how Markdown itself escapes one, so an odd run of trailing
// backslashes always means "continues", an even run always means "literal".

/** Length of the run of backslashes at the end of `line`. */
function trailingBackslashes(line: string): number {
  const m = line.match(/\\+$/);
  return m ? m[0].length : 0;
}

/** Does this serialised line hand over to the next one? */
function isContinued(line: string): boolean {
  return trailingBackslashes(line) % 2 === 1;
}

/** Serialised line → block text: drop the continuation marker (if any) and
 *  un-double the escaped backslashes. */
function decodeLine(line: string): string {
  const run = trailingBackslashes(line);
  if (run === 0) return line;
  return line.slice(0, line.length - run) + '\\'.repeat(Math.floor(run / 2));
}

/** Block text → serialised line: double any trailing backslashes so they stay
 *  literal, then add the marker when another line of the same block follows. */
function encodeLine(line: string, continued: boolean): string {
  const run = trailingBackslashes(line);
  const body = run === 0 ? line : line.slice(0, line.length - run);
  return body + '\\'.repeat(run * 2) + (continued ? '\\' : '');
}

/** Split a line into its indent level (leading 2-space groups) and the
 *  remaining content. A lone trailing space doesn't count as a level. */
function splitIndent(line: string): { indent: number; rest: string } {
  let indent = 0;
  let i = 0;
  while (line.startsWith(INDENT_UNIT, i) && indent < MAX_INDENT) {
    indent += 1;
    i += INDENT_UNIT.length;
  }
  return { indent, rest: line.slice(i) };
}

export function parseBlocks(md: string): Block[] {
  if (!md) return [{ id: nanoid(), text: '', indent: 0 }];
  const lines = md.split('\n');
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (FENCE.test(line)) {
      // Code fence: keep the whole block verbatim (interior indentation is
      // meaningful), no structural indent.
      const buf = [line];
      i++;
      while (i < lines.length) {
        const inner = lines[i] ?? '';
        buf.push(inner);
        i++;
        if (FENCE.test(inner)) break;
      }
      out.push({ id: nanoid(), text: buf.join('\n'), indent: 0 });
    } else {
      // Only the block's FIRST line carries the indent; continuation lines are
      // content and are taken verbatim.
      const { indent, rest } = splitIndent(line);
      let cur = rest;
      let text = '';
      for (;;) {
        text += decodeLine(cur);
        const next = lines[i + 1];
        // A fence always starts a new block — Markdown doesn't let a paragraph
        // run into one either, and swallowing it would mangle the code.
        if (!isContinued(cur) || next === undefined || FENCE.test(next)) break;
        text += '\n';
        i++;
        cur = next;
      }
      out.push({ id: nanoid(), text, indent });
      i++;
    }
  }
  if (out.length === 0) out.push({ id: nanoid(), text: '', indent: 0 });
  return out;
}

/** Paste: a multi-line clipboard payload is a DOCUMENT, not a run of
 *  characters. Every line of it becomes a block of its own — exactly as if it
 *  had been typed with Enter between the lines — and a fenced code block comes
 *  in whole. In other words a paste goes through the SAME projection as text
 *  read back from the store, which is the only way a pasted document and a
 *  saved one can end up as the same blocks.
 *
 *  Dropping the whole payload into one block instead (the textarea's own
 *  default) turned every line break into a Shift+Enter soft break: a dozen
 *  paragraphs from another editor arrived as one giant paragraph, and — worse —
 *  the `\` continuation markers got written onto lines that were really inside
 *  a ``` fence, so backslashes showed up in the pasted code.
 *
 *  Returns the blocks that REPLACE `block`, which of them the caret lands in,
 *  and where in that block it goes. */
export function pasteIntoBlock(
  block: Block,
  start: number,
  end: number,
  pasted: string,
): { blocks: Block[]; focusIndex: number; caret: number } {
  // Windows clipboards carry \r\n; trailing blank lines are the copy's own
  // padding, not content the user asked for.
  const text = pasted.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  const before = block.text.slice(0, start);
  const after = block.text.slice(end);
  const parts = parseBlocks(text);
  const first = parts[0]!;
  const last = parts[parts.length - 1]!;
  // Pasted nesting rides on top of the block it lands in, never below it.
  const nest = (i: number) => Math.min(MAX_INDENT, block.indent + i);
  if (parts.length === 1) {
    return {
      blocks: [{ ...block, text: before + first.text + after }],
      focusIndex: 0,
      caret: before.length + first.text.length,
    };
  }
  return {
    blocks: [
      { ...block, text: before + first.text },
      ...parts.slice(1, -1).map((p) => ({ ...p, indent: nest(p.indent) })),
      { id: last.id, text: last.text + after, indent: nest(last.indent) },
    ],
    focusIndex: parts.length - 1,
    caret: last.text.length,
  };
}

export function serializeBlocks(blocks: Block[]): string {
  return blocks
    .map((b) => {
      const pad = INDENT_UNIT.repeat(b.indent);
      if (isFenced(b.text)) return pad + b.text;
      const lines = b.text.split('\n');
      return lines
        .map((ln, i) => (i === 0 ? pad : '') + encodeLine(ln, i < lines.length - 1))
        .join('\n');
    })
    .join('\n');
}

// A block's text goes to the Markdown renderer AS IS — no hard-break rewriting.
// Markdown would normally collapse a bare newline into a space, but every
// paragraph in the app renders under `.markdown-body p { white-space: pre-wrap }`
// (`src/styles.css`), so the newline already shows as the line break the user
// typed. Promoting it to a Markdown hard break instead emits `<br>\n`, and
// pre-wrap then renders BOTH — double-spaced lines. The persisted form still
// carries a real hard break (the `\`), so outside readers see one break too.

/** When the user hits Enter inside a list item, the next block inherits the
 *  marker (bullets repeat, ordered items increment, checkboxes reset to
 *  unchecked) — matching Notion. Returns '' for non-list lines. */
export function listContinuation(line: string): string {
  const task = line.match(/^(\s*)([-*+]) \[[ xX]\] /);
  if (task) return `${task[1]}${task[2]} [ ] `;
  const bullet = line.match(/^(\s*)([-*+]) /);
  if (bullet) return `${bullet[1]}${bullet[2]} `;
  const ordered = line.match(/^(\s*)(\d+)\. /);
  if (ordered) return `${ordered[1]}${Number(ordered[2]) + 1}. `;
  return '';
}

/** A list item that has a marker but no content — hitting Enter here exits the
 *  list (Notion behaviour) instead of spawning another empty bullet. */
export function isEmptyListItem(line: string): boolean {
  return (
    /^(\s*)([-*+]) \[[ xX]\] $/.test(line) ||
    /^(\s*)([-*+]) $/.test(line) ||
    /^(\s*)(\d+)\. $/.test(line)
  );
}

/** Matches the leading block marker (heading / quote / bullet / ordered /
 *  checkbox), capturing the indentation separately. Used to strip one marker
 *  level on Backspace-at-start, so a checkbox becomes plain text in one press
 *  rather than exposing its raw `- [ ]` source. */
const LEADING_MARKER = /^(\s*)(#{1,6} |> ?|[-*+] \[[ xX]\] |[-*+] |\d+\. )/;

/** Strip the leading block marker (and its indentation) from `text`, or return
 *  null when there's nothing to strip. */
export function stripBlockMarker(text: string): string | null {
  const m = text.match(LEADING_MARKER);
  if (!m) return null;
  return text.slice(m[0].length);
}

/** Flip a checkbox block's marker `[ ]`↔`[x]`. No-op for non-checkbox text. */
export function toggleCheckboxText(text: string): string {
  if (/^(\s*[-*+] )\[ \]/.test(text)) return text.replace(/^(\s*[-*+] )\[ \]/, '$1[x]');
  if (/^(\s*[-*+] )\[[xX]\]/.test(text)) return text.replace(/^(\s*[-*+] )\[[xX]\]/, '$1[ ]');
  return text;
}

/** A block's marker decomposed for inline editing: the rendered prefix stays a
 *  real UI element (checkbox / bullet / number / quote bar / heading size) and
 *  only `label` is edited in the textarea — so the checkbox doesn't drop to its
 *  raw `- [ ]` source while you type. Returns null for plain text / code /
 *  divider, which edit as their full raw text.
 *
 *  The label is matched with `[\s\S]*`, NOT `.*`: a block that holds a soft
 *  line break is still a quote / heading / bullet. Matching with `.` used to
 *  drop a Shift+Enter'd quote out of this branch entirely, which is why the
 *  editor suddenly showed its raw `> ` source and lost the quote bar. */
export type EditableMarker =
  | { kind: 'todo'; prefix: string; label: string; checked: boolean }
  | { kind: 'bulleted'; prefix: string; label: string }
  | { kind: 'numbered'; prefix: string; label: string; num: string }
  | { kind: 'heading'; prefix: string; label: string; level: number }
  | { kind: 'quote'; prefix: string; label: string };

export function parseEditableMarker(text: string): EditableMarker | null {
  let m: RegExpMatchArray | null;
  if ((m = text.match(/^([-*+] \[([ xX])\] )([\s\S]*)$/))) {
    return { kind: 'todo', prefix: m[1]!, label: m[3]!, checked: m[2]!.toLowerCase() === 'x' };
  }
  if ((m = text.match(/^(\d+)\. ([\s\S]*)$/))) {
    return { kind: 'numbered', prefix: `${m[1]}. `, num: m[1]!, label: m[2]! };
  }
  if ((m = text.match(/^([-*+] )([\s\S]*)$/))) {
    return { kind: 'bulleted', prefix: m[1]!, label: m[2]! };
  }
  // Four levels, not three: `####` used to fall through to the raw branch and
  // render via `.markdown-body h4`, which made it SMALLER and dimmer than body
  // text — a heading that reads as less important than the paragraph under it.
  if ((m = text.match(/^(#{1,4}) ([\s\S]*)$/))) {
    return { kind: 'heading', prefix: `${m[1]} `, label: m[2]!, level: m[1]!.length };
  }
  if ((m = text.match(/^(> ?)([\s\S]*)$/))) {
    return { kind: 'quote', prefix: m[1]!, label: m[2]! };
  }
  return null;
}

/** Length of the leading Markdown marker the renderer hides from a block's
 *  visible text (heading `#`, quote `>`, bullets, ordered, checkboxes). Lets us
 *  translate a DOM offset (measured over rendered text) back into the source. */
export function leadingMarkerLen(text: string): number {
  const m = text.match(/^(\s*)(#{1,6} |> ?|[-*+] \[[ xX]\] |[-*+] |\d+\. )/);
  return m ? m[0].length : 0;
}
