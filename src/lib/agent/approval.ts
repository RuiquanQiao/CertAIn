import type { ChatMessage } from '@/lib/ai/provider';
import type { Task } from '@/types/domain';
import { localDateString } from '@/lib/calendarDays';
import { describeOp, makeRefTitleResolver, type ChangeOp } from './changeset';

/**
 * What needs the user's say before it takes effect, and what their say so far
 * teaches (docs/ai-agent.md 6.3, 4.8).
 *
 * Two ways of working, the user's to pick: every proposal waits for them, or it
 * takes effect at once and can be taken back. What they dictated as a record
 * (a game away from the desk, a diary entry, time worked) is done at once in
 * both: a card asking whether they meant it would be one more thing to do. What
 * opens something up, cannot be taken back, or changes how the assistant itself
 * is to behave waits in both.
 */
export type Approval = 'ask' | 'auto';
const DICTATED: ReadonlySet<ChangeOp['kind']> = new Set<ChangeOp['kind']>(['addGame', 'rate', 'writeDiary', 'timer', 'addTime', 'addNote', 'editNote', 'setting']);
const ALWAYS_ASKED: ReadonlySet<ChangeOp['kind']> = new Set<ChangeOp['kind']>(['linkFolder', 'deleteTask', 'setRule', 'setModules', 'removeGame', 'removeTime', 'removeNote']);

/** Agreeing to this lets Claude Code change files in a folder from now on. */
export const opensUp = (o: ChangeOp) => o.kind === 'useSkill' && !!o.first;

/** `now` takes effect at once, `later` waits on a card. */
export function divide(ops: ChangeOp[], mode: Approval): { now: ChangeOp[]; later: ChangeOp[] } {
  const made = new Set(ops.flatMap((o) => (o.kind === 'createTask' ? [o.tempId] : [])));
  const at = (o: ChangeOp) =>
    !ALWAYS_ASKED.has(o.kind) &&
    !opensUp(o) &&
    // A record of a task that is itself still waiting waits with it.
    (mode === 'auto' || (DICTATED.has(o.kind) && !('taskId' in o && typeof o.taskId === 'string' && made.has(o.taskId))));
  return { now: ops.filter(at), later: ops.filter((o) => !at(o)) };
}

/** The lines the user took off a card before accepting it. */
export function leftOut(all: ChangeOp[], chosen: ChangeOp[], tasks: Task[]): string[] {
  const titles = new Map(tasks.map((t) => [t.id, t.title] as const));
  const titleOf = makeRefTitleResolver(all, (id) => titles.get(id));
  const kept = new Set(chosen.map((o) => describeOp(o, titleOf).text));
  return all.map((o) => describeOp(o, titleOf).text).filter((x) => !kept.has(x));
}

export type Outcome = 'whole' | 'part' | 'rejected' | 'undone';
export interface Decision {
  at: number;
  outcome: Outcome;
  /** What was not wanted, or was changed afterwards. */
  lines: string[];
}
const SHOWN = 6;
/** The user's decisions on what was proposed, the newest first. Those on what
 *  went ahead by itself count only when they were taken back. */
export function decisions(messages: ChatMessage[], tasks: Task[]): Decision[] {
  const byId = new Map(tasks.map((t) => [t.id, t] as const));
  return messages.flatMap((m): Decision[] => {
    if (m.role !== 'assistant' || !m.ops?.length || !m.opsStatus || m.at === undefined || m.key?.startsWith('blueprint')) return [];
    const titleOf = makeRefTitleResolver(m.ops, (id) => byId.get(id)?.title);
    const all = () => m.ops!.map((o) => describeOp(o, titleOf).text).slice(0, SHOWN);
    if (m.opsStatus !== 'accepted') return [{ at: m.at, outcome: m.opsStatus, lines: all() }];
    const changed = m.autoApplied ? [] : changedSince(m, byId);
    if (m.left?.length) return [{ at: m.at, outcome: 'part', lines: [...m.left.slice(0, SHOWN).map((x) => `没有采纳：${x}`), ...changed] }];
    return m.autoApplied ? [] : [{ at: m.at, outcome: 'whole', lines: changed }];
  }).reverse();
}
/** Of the tasks it made: those renamed or thrown away since. */
function changedSince(m: ChatMessage, byId: Map<string, Task>): string[] {
  const made = (m.undo ?? []).flatMap((s) => (s.kind === 'deleteTask' ? [s.id] : []));
  const asked = m.ops!.filter((o): o is Extract<ChangeOp, { kind: 'createTask' }> => o.kind === 'createTask' && !m.left?.some((l) => l.startsWith(`新建任务「${o.title}」`)));
  if (made.length !== asked.length) return [];
  return asked.flatMap((o, i) => {
    const now = byId.get(made[i]!);
    if (!now) return [`后来删除了「${o.title}」`];
    return now.title !== o.title ? [`把标题「${o.title}」改成了「${now.title}」`] : [];
  }).slice(0, SHOWN);
}

/** So many in a row accepted as they stood: it may be trusted to go ahead. */
export const TRUSTED = 8;
export const trusted = (list: Decision[]): boolean => list.length >= TRUSTED && list.slice(0, TRUSTED).every((d) => d.outcome === 'whole' && !d.lines.length);

const NAMES: Record<Outcome, string> = { whole: '原样同意', part: '部分同意', rejected: '没有同意', undone: '同意后撤销' };
const RECENT = 12;
export function approvalNote(mode: Approval, list: Decision[]): string {
  const telling = list.filter((d) => d.lines.length).slice(0, RECENT);
  return [
    mode === 'auto'
      ? '=== 权限：自动执行 ===\n他授权你直接改动：你提出的改动在这一轮结束时立即生效，附有撤销。**因此只做有把握的**：他的意思不明确、或牵动他已有安排的，先问一句再动手。删除、查看文件夹、首次在某个文件夹中使用 skill、开关功能、改变对你的要求，仍会等他同意。回复里说「已经……」，不说「请你同意」。这一条优先于规则 1。'
      : '=== 权限：逐项审批 ===\n你提出的改动等他同意才生效。例外：他口述的记录（课外对局、胜负、日记、计时与补记时间、课表记录）和他要求更改的设置立即生效，附有撤销，回复里说「已记下」，不说「等你同意」。',
    telling.length ? `他最近对你提议的处理（照此改进，不要重犯，也不要向他提起这份记录）：\n${telling.map((d) => `- ${localDateString(d.at)} ${NAMES[d.outcome]}：${d.lines.join('；')}`).join('\n')}` : '',
  ].filter(Boolean).join('\n\n');
}
