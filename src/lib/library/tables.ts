import { store } from '@/db';
import type { Task } from '@/types/domain';
import { buildTaskTreeIndex } from '@/lib/taskTree';
import { DICT } from '@/lib/i18n';

/** RFC 4180, with a BOM so Excel reads it as UTF-8. A cell starting like a
 *  formula is prefixed with a quote so opening the file never runs anything. */
export function toCsv(rows: Array<Array<string | number | undefined>>): string {
  const cell = (v: string | number | undefined) => {
    if (v === undefined) return '';
    if (typeof v === 'number') return String(v);
    const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return `\ufeff${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
}

const when = (ms: number | undefined) => {
  if (ms === undefined) return undefined;
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};
const minutes = (ms: number) => Math.round(ms / 600) / 100;

function labels(key: string): Map<string, string> {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '[]') as Array<{ id: string; label?: string }>;
    return new Map((Array.isArray(v) ? v : []).map((x) => [x.id, x.label || x.id]));
  } catch {
    return new Map();
  }
}

/** Tasks and tracked time as spreadsheets: for reading, not for importing. */
export async function exportTables(t: (k: string) => string): Promise<Array<{ name: string; csv: string }>> {
  const [tasks, relations, blocks] = await Promise.all([store.listTasks(), store.listRelations(), store.listTimeBlocks()]);
  const index = buildTaskTreeIndex(tasks, relations);
  const byId = new Map(tasks.map((x) => [x.id, x] as const));
  const types = labels('certain.taskTypes.v1');
  const statuses = labels('certain.taskStatuses.v1');
  for (const [id, label] of statuses) if (DICT[`status.${id}`]?.en === label) statuses.set(id, t(`status.${id}`));
  const path = (id: string) => {
    const names: string[] = [];
    for (let p = index.parentOf.get(id), n = 0; p !== undefined && n < 100; p = index.parentOf.get(p), n++)
      names.unshift(byId.get(p)?.title ?? p);
    return names.join(' / ');
  };
  const own = new Map<string, number>();
  const now = Date.now();
  for (const b of blocks) own.set(b.taskId, (own.get(b.taskId) ?? 0) + (b.endedAt ?? now) - b.startedAt);
  const type = (x: Task | undefined) => (x?.type ? (types.get(x.type) ?? x.type) : undefined);
  return [
    {
      name: t('library.csv.tasks'),
      csv: toCsv([
        ['title', 'parent', 'type', 'status', 'estimate', 'actual', 'deadline', 'completed', 'created', 'archived', 'notes'].map((k) => t(`library.csv.${k}`)),
        ...tasks.map((x) => [
          x.title, path(x.id), type(x), statuses.get(x.status) ?? x.status, x.estimateMinutes, minutes(own.get(x.id) ?? 0),
          when(x.deadline), when(x.completedAt), when(x.createdAt), when(x.archivedAt), x.description,
        ]),
      ]),
    },
    {
      name: t('library.csv.time'),
      csv: toCsv([
        ['title', 'parent', 'type', 'start', 'end', 'actual'].map((k) => t(`library.csv.${k}`)),
        ...[...blocks].sort((a, b) => a.startedAt - b.startedAt).map((b) => [
          byId.get(b.taskId)?.title ?? b.taskId, path(b.taskId), type(byId.get(b.taskId)),
          when(b.startedAt), when(b.endedAt), minutes((b.endedAt ?? now) - b.startedAt),
        ]),
      ]),
    },
  ];
}
