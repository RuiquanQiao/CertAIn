import type { ChatMessage } from '@/lib/ai/provider';
import type { ChangeOp } from './changeset';
import type { Rule } from './rules';

/** The last look at a proposal before the user sees it: is it a book's contents
 *  page turned into tasks (docs/ai-agent.md 4.2)? The prompt says not to; a
 *  model still does it now and then, so it is counted here. */
const NUM = '[\\d一二三四五六七八九十百]+';
/** One chapter: "第2章", "Chapter 2"; not "前两章" or "第1、2章". */
const ONE = new RegExp(`第\\s*(${NUM})\\s*(?:章|讲|节|单元)|\\b(?:chapter|lecture|unit)\\s+(\\d+)\\b`, 'i');
const flat = (s: string) => s.replace(/\s+/g, '').toLowerCase();

/** Names of the chapters the user listed: "第2章 感知机" gives "感知机". */
export function chapterNames(text: string): string[] {
  const re = new RegExp(`(?:第\\s*${NUM}\\s*(?:章|讲|节|单元)|\\b(?:chapter|lecture|unit)\\s+\\d+)[\\s：:.、]*([^、，,。；;\\n第]{2,40})`, 'gi');
  return [...text.matchAll(re)].map((m) => flat(m[1]!).replace(/法$/, '')).filter((s) => s.length > 1);
}

/** "2.1", "2.2": one stretch of work cut into slices, none of which is a relief
 *  to finish. Those with a date of their own from outside are separate matters. */
function slicedThin(ops: ChangeOp[]): boolean {
  const slices = new Map<string, number>();
  for (const o of ops) {
    if (o.kind !== 'createTask' || (o.deadline && !o.flexible)) continue;
    const found = o.title.match(/(?<![\d.vV])\d{1,2}\.\d{1,2}(?![\d.])(?!\s*(?:版|分|小时|万|亿|%|[xX]))/g);
    if (found?.length === 1) slices.set(o.parentRef ?? '', (slices.get(o.parentRef ?? '') ?? 0) + 1);
  }
  return [...slices.values()].some((n) => n > 1);
}

export function copiesContents(ops: ChangeOp[], messages: ChatMessage[], rules: Rule[]): boolean {
  if (rules.some((r) => r.over === 'results') || ops.some((o) => o.kind === 'setRule' && o.over === 'results')) return false;
  const names = chapterNames(messages.flatMap((m) => (m.role === 'user' && typeof m.content === 'string' ? [m.content] : [])).join('\n'));
  if (slicedThin(ops)) return true;
  const hit = new Set<string>();
  for (const o of ops) {
    if (o.kind !== 'createTask') continue;
    const named = names.filter((n) => flat(o.title).includes(n));
    const m = ONE.exec(o.title);
    // A title over several chapters is a stretch of work, not an entry.
    if (named.length === 1) hit.add(named[0]!);
    else if (!named.length && m) hit.add((m[1] ?? m[2])!);
  }
  return hit.size >= 3;
}

export const REDO =
  '【CertAIn 自动检查，不是用户说的话】刚才的提议把教材目录、或同一段进度里的各个小节逐条建成了任务，做完其中一条没有完成一件事的感觉，已全部撤回，用户没有看到。请重新给出完整的提议和回复，不要提到这次检查：\n' +
  '- 一般情况：目标之下只留眼前这一两件一周内做得完的事（如「啃完前两章」），其余的量计入目标自己的估时；他要求过照目录建的，按规则 13 讲清理由并用 suggest_replies 给两条。\n' +
  '- 接下来几天要连着做完的几节合成一件，标题写这一段的终点（如「赶上这周的进度」），各节写进 doneWhen 或进度清单。\n' +
  '- 他听过理由后仍坚持，或这些是老师布置、各有期限的：照原来的重新提议；他坚持的，同时用 update_rule 记下（over=results）。';
