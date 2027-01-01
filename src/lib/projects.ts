import { useSyncExternalStore } from 'react';
import { store } from '@/db';
import { isOutOfPlay, type Task, type TimeBlock } from '@/types/domain';
import { fromDayKey, localDateString } from '@/lib/calendarDays';
import type { TaskTreeIndex } from '@/lib/taskTree';

/**
 * A goal ends; a project goes on for as long as there is something to add to it
 * (docs/ai-agent.md 2.6). So a project is not a goal but a name on tasks,
 * whichever goal they are done for. What a task holds belongs to its project
 * unless it says otherwise. What is done for it is one stage after another, each
 * a task without a parent, of a size that comes to an end within weeks.
 */
export function projectOf(id: string, byId: ReadonlyMap<string, Task>, index: TaskTreeIndex): string | undefined {
  const seen = new Set<string>();
  for (let cur: string | undefined = id; cur && !seen.has(cur); cur = index.parentOf.get(cur)) {
    seen.add(cur);
    const p = byId.get(cur)?.project;
    if (p) return p;
  }
  return undefined;
}

/** Every project in use, the one touched last first. */
export function projectNames(tasks: readonly Task[]): string[] {
  const at = new Map<string, number>();
  for (const t of tasks) if (t.project) at.set(t.project, Math.max(at.get(t.project) ?? 0, t.updatedAt));
  return [...at].sort((a, b) => b[1] - a[1]).map(([p]) => p);
}

/** As it is already written, if it is: "certain" and "CertAIn " are one project. */
export function tidyProject(raw: string, known: readonly string[]): string {
  const name = raw.replace(/\s+/g, ' ').trim().slice(0, 60);
  return known.find((k) => k.toLowerCase() === name.toLowerCase()) ?? name;
}

// ── What a project is after ───────────────────────────────────────────────
/** What it is to come to in the end, and by when. It is not a task: a box of
 *  hundreds of hours would sit in the present week of the graph for months and
 *  leave the weeks behind it empty. Its stages are the tasks. */
export interface ProjectAim {
  aim: string;
  /** Day key. */
  by?: number;
}
const KEY = 'certain.projects.v1';
let aims: Record<string, ProjectAim> = {};
let ready = false;
const listeners = new Set<() => void>();
const theAims = () => aims;
export const hasAim = (name: string): boolean => name in aims;
export const useProjectAims = () => useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), theAims);
let loading: Promise<void> | null = null;
export function loadProjects(): Promise<void> {
  loading ??= store.getKV<Record<string, ProjectAim>>(KEY).then((raw) => {
    aims = Object.fromEntries(Object.entries(raw && typeof raw === 'object' ? raw : {}).filter(([k, v]) => k && typeof v?.aim === 'string'));
    ready = true;
    for (const l of listeners) l();
  });
  // Not read: nothing may be written over it.
  loading.catch(() => (loading = null));
  return loading;
}
/** An empty aim takes it away; the name on the tasks stays. */
export async function setProjectAim(name: string, to: ProjectAim): Promise<void> {
  await loadProjects();
  if (!ready) return;
  const { [name]: _, ...rest } = aims;
  const aim = to.aim.replace(/\s+/g, ' ').trim().slice(0, 120);
  aims = aim ? { ...rest, [name]: { aim, ...(to.by ? { by: to.by } : {}) } } : rest;
  for (const l of listeners) l();
  await store.setKV(KEY, aims);
}

export interface ProjectState {
  name: string;
  aim?: ProjectAim;
  /** Minutes put into it, all its tasks ever. */
  spentMin: number;
  /** Its stages still open: tasks with no parent. */
  open: Task[];
}
/** Every project in hand: with an aim, or with something open. */
export function projectStates(tasks: readonly Task[], index: TaskTreeIndex, blocks: readonly TimeBlock[], now: number, of: Record<string, ProjectAim> = aims): ProjectState[] {
  const byId = new Map(tasks.map((t) => [t.id, t] as const));
  const spent = new Map<string, number>();
  for (const b of blocks) {
    const p = projectOf(b.taskId, byId, index);
    if (p) spent.set(p, (spent.get(p) ?? 0) + Math.max(0, (b.endedAt ?? now) - b.startedAt) / 60_000);
  }
  const names = projectNames(tasks);
  return [...names, ...Object.keys(of).filter((n) => !names.includes(n))].flatMap((name) => {
    const open = tasks.filter((t) => t.project === name && !index.parentOf.has(t.id) && !isOutOfPlay(t));
    return of[name] || open.length ? [{ name, ...(of[name] ? { aim: of[name] } : {}), spentMin: spent.get(name) ?? 0, open }] : [];
  });
}
/** The same for the assistant. */
export function projectsNote(list: readonly ProjectState[]): string {
  return list.length
    ? `=== 长期项目 ===\n${list.map((p) => `- ${p.name}：${p.aim ? `最终要「${p.aim.aim}」${p.aim.by ? `（${localDateString(fromDayKey(p.aim.by))} 前）` : ''}` : '最终目标未写明'}；已投入 ${Math.round(p.spentMin / 6) / 10} 小时；在办的阶段：${p.open.map((t) => `「${t.title}」`).join('、') || '无，宜与他商定下一段'}`).join('\n')}`
    : '';
}
/** Only for tests. */
export const resetProjectsForTest = () => {
  aims = {};
  ready = false;
  loading = null;
};
