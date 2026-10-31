/**
 * Normalise AI-emitted markdown so the math-block edge cases render the way
 * users expect. `remark-math` v6 follows the CommonMark math syntax strictly:
 * to be a *display* block, `$$...$$` must occupy its own multi-line section
 * (`$$\n…\n$$`). Most LLMs, though, emit it on one line:
 *
 *     一些前文。
 *
 *     $$y = w_0 + w_1 x$$
 *
 *     一些后文。
 *
 * which `remark-math` parses as inline math sitting inside a `<p>` — visually
 * indistinguishable from `$…$`. That looks wrong inside an agent transcript.
 *
 * This helper rewrites *standalone* single-line `$$…$$` paragraphs into the
 * multi-line form so they render as proper centred display blocks. Inline
 * `$…$` and mid-sentence `$$…$$` are left untouched.
 */
export function normaliseDisplayMath(src: string): string {
  // ^ ... $ in multiline mode = beginning / end of line. Capture lines whose
  // entire visible content is `$$…$$`. The body group is non-greedy so we don't
  // accidentally swallow across two adjacent blocks on the same line (rare but
  // possible when the model joins paragraphs with a literal `\n`).
  return src.replace(/^[ \t]*\$\$([^\n]+?)\$\$[ \t]*$/gm, '$$$$\n$1\n$$$$');
}
