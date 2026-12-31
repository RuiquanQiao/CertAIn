import type { Task } from '@/types/domain';
import type { TaskTreeIndex } from '@/lib/taskTree';

/**
 * A goal ends; a project goes on for as long as there is something to add to it
 * (docs/ai-agent.md 2.6). So a project is not a goal but a name on tasks,
 * whichever goal they are done for. What a task holds belongs to its project
 * unless it says otherwise.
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
