import type { ChatMessage } from '@/lib/ai/provider';
import { picksOf, planDayOf } from '@/lib/today';
import { isTerminalStatus } from '@/types/domain';
import { executeTool, type ToolContext } from './tools';

/**
 * How things stand at this moment, sent along with the last message and never
 * kept (docs/ai-agent.md 4.9). Everything before it stays word for word what it
 * was a message ago, so providers serve it from their cache at a fraction of
 * the price; and most turns need no call to look the tasks up first, a call
 * being the whole request over again.
 */

/** Room for the list of tasks: what a library in everyday use comes to. */
const ROOM = 3200;

/** The tasks in hand with their ids: all of them while they are few, otherwise
 *  the goals and what today holds. */
export async function tasksNote(ctx: ToolContext): Promise<string> {
  const now = ctx.now();
  const open = ctx.tasks.filter((t) => t.archivedAt === undefined && !isTerminalStatus(t.status));
  if (!open.length) return '=== 任务 ===\n任务库里没有未完成的任务。';
  const all = await executeTool({ id: '', name: 'list_tasks', arguments: {} }, ctx);
  if (all.length <= ROOM) return `=== 任务（完整列表，与 list_tasks 相同） ===\n${all}`;
  const line = (t: (typeof open)[number]) => `- [${t.id}] ${t.title}（${t.status}${t.estimateMinutes ? `，估${t.estimateMinutes}m` : ''}${t.doneWhen ? `，完成标准：${t.doneWhen}` : ''}）`;
  const picks = picksOf(ctx.tasks, planDayOf(now, ctx.tuning.dayStartHour));
  const top = open.filter((t) => !ctx.index.parentOf.has(t.id)).sort((a, b) => b.updatedAt - a.updatedAt);
  const lines: string[] = [];
  let room = ROOM;
  for (const t of top) {
    const s = line(t);
    if ((room -= s.length + 1) < 0) break;
    lines.push(s);
  }
  return [
    '=== 任务（节选；其余用 list_tasks，可用 rootId 只看一棵） ===',
    `今天：${picks.length ? '' : '尚未安排'}`, ...picks.map(line),
    `未完成的顶层任务，近期改动的在前${lines.length < top.length ? `（共 ${top.length} 个）` : ''}：`, ...lines,
  ].join('\n');
}

/** The messages with `situation` on the last thing the user said. */
export function withSituation(messages: ChatMessage[], situation: string): ChatMessage[] {
  const last = messages.map((m) => m.role).lastIndexOf('user');
  return situation ? messages.map((m, i) => (i === last ? { ...m, situation } : m)) : messages;
}
