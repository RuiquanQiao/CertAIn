import { store } from '@/db';
import type { ChatMessage } from '@/lib/ai/provider';
import type { Outlook } from '@/lib/blueprint';
import { goalIds, type TaskTreeIndex } from '@/lib/taskTree';
import { STATUS_ONHOLD, isOutOfPlay, type Task } from '@/types/domain';

/**
 * Whether the plan holds together (docs/ai-agent.md 2.6): every goal leads to
 * something that lasts, and is a stretch of work of its own; and nothing waits
 * in it that is too big for a day, which the days would pass over in silence.
 *
 * Rules in the prompt see to what is made from now on. What was there before,
 * or has come about by hand, is found here by code, and the assistant is asked
 * to put it right once: proposals like any other, and not again if declined.
 */
export type Gap =
  /** A goal that is no stage of a greater one: what it is for in the end is not said. */
  | 'lone'
  /** Hours of work in one piece: it cannot be laid on any day. */
  | 'whole'
  /** A goal whose steps come to much less than a stretch. */
  | 'thin';
export interface Found { task: Task; gap: Gap; min: number }
/** A goal is about thirty hours; under a third of that it is hardly one. */
const THIN_MIN = 10 * 60;
/** One thing of a few hours is a task by itself, and need not be a stage of anything. */
const GOAL_MIN = 5 * 60;
const MOST = 8;

export function gaps(tasks: readonly Task[], index: TaskTreeIndex, plan: Outlook): Found[] {
  const byId = new Map(tasks.map((t) => [t.id, t] as const));
  const live = (t: Task) => !isOutOfPlay(t) && t.status !== STATUS_ONHOLD && t.archivedAt === undefined && !!t.title.trim();
  const size = (id: string, seen = new Set<string>()): number => {
    if (seen.has(id)) return 0;
    seen.add(id);
    const t = byId.get(id);
    if (!t || t.archivedAt !== undefined) return 0;
    return Math.max(t.estimateMinutes ?? 0, (index.childrenOf.get(id) ?? []).reduce((n, c) => n + size(c, seen), 0));
  };
  const out: Found[] = plan.whole.flatMap(({ id, leftMin }) => (byId.has(id) ? [{ task: byId.get(id)!, gap: 'whole' as const, min: leftMin }] : []));
  for (const id of goalIds(index)) {
    const t = byId.get(id);
    if (!t || !live(t)) continue;
    const min = size(id);
    const steps = index.childrenOf.get(id)?.length ?? 0;
    if (!steps && min <= GOAL_MIN) continue;
    if (!index.parentOf.has(id)) out.push({ task: t, gap: 'lone', min });
    if (steps && min > 0 && min < THIN_MIN) out.push({ task: t, gap: 'thin', min });
  }
  return out.slice(0, MOST * 2);
}

// ── Once each ─────────────────────────────────────────────────────────────
interface Saved {
  /** `${gap}:${task id}` → when it was gone into. */
  asked: Record<string, number>;
}
const KEY = 'certain.structure.v1';
const keyOf = (f: Found) => `${f.gap}:${f.task.id}`;
const DAY_MS = 86_400_000;
/** Nobody is in the middle of saying something. */
const REST_MS = 10 * 60_000;
const askedOf = async (): Promise<Record<string, number>> => ((await store.getKV<Saved>(KEY))?.asked ?? {});

/** What there is to go into now; empty while the user is talking, has a
 *  proposal before him, or was given one of these within the day. */
export async function toMend(found: readonly Found[], messages: readonly ChatMessage[], now: number): Promise<Found[]> {
  // Before anything has been said it knows nothing to judge by.
  const last = messages.at(-1)?.at;
  if (!found.length || last === undefined || now - last < REST_MS || messages.slice(-20).some((m) => m.ops?.length && !m.opsStatus)) return [];
  const asked = await askedOf();
  if (Object.values(asked).some((at) => now - at < DAY_MS)) return [];
  return found.filter((f) => !(keyOf(f) in asked)).slice(0, MOST);
}
export async function mended(found: readonly Found[], now: number): Promise<void> {
  await store.setKV<Saved>(KEY, { asked: { ...(await askedOf()), ...Object.fromEntries(found.map((f) => [keyOf(f), now])) } });
}

const hours = (min: number) => `${Math.round(min / 6) / 10} 小时`;
export function MEND(found: readonly Found[]): string {
  const of = (g: Gap) => found.filter((f) => f.gap === g).map((f) => `  - 「${f.task.title}」（id ${f.task.id}，${f.min ? `合计约 ${hours(f.min)}` : '未估时'}）`);
  const [lone, whole, thin] = [of('lone'), of('whole'), of('thin')];
  return [
    '（应用提示：应用检查了任务的结构，以下几处需要你整理。依据你对他的认识、他说过的话和允许查看的文件夹作判断，一次提议到位，由他同意；不为此向他提问。）',
    lone.length ? `1. **没有说明最终为了什么的目标**：\n${lone.join('\n')}\n  逐个想清楚：做完它，是为了哪个几个月以上的结果？属于已有的长远目标的，用 link_subtask 挂到它之下，成为它的一个阶段；没有合适的，先用 create_task 建一个最上层的目标（标题写那件事，doneWhen 写长远结果，deadlineIso 写日期），再把它挂进去。几个目标其实为了同一个结果的，挂在同一个之下，不一个一个地另建。长远结果取自他自己说过的志向，不替他发明；本来就到此为止的，保持原样。` : '',
    whole.length ? `2. **一大块没有拆开的工作**，因此排不进任何一天：\n${whole.join('\n')}\n  先弄清还剩什么（有文件夹可看的先看），再用 create_task（parentRef 填它的 id）拆出眼前的一至三件：每件几小时内做得完，有 doneWhen、估时和日期，做完能松一口气。已经做完的部分不再建；剩余的量明显不符的，改正它的估时。他说过先不排日子、先商量的，不拆，日期也不改。` : '',
    thin.length ? `3. **合计不足十小时的目标**（一个目标约三十小时）：\n${thin.join('\n')}\n  对照它的完成标准：达到那个结果还缺哪些实在的步骤，补上缺的那一两件；步骤已经齐全、本来就是小事的，保持原样，不为凑时间加任务。` : '',
    '最后用一两句话说明改了什么、依据是什么；有保持原样的，说明为什么。不评价他。',
  ].filter(Boolean).join('\n');
}
