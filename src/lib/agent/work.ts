import { useSyncExternalStore } from 'react';
import { Channel, invoke } from '@tauri-apps/api/core';
import { allowWork, linkedAt, loadLinked, noteJob, theLinked, type Job, type Linked } from './linked';

/**
 * Work the assistant hands to the user's own Claude Code, with the skills they
 * installed (docs/ai-agent.md 4.10).
 *
 * The conversation itself never gets a shell or a file to write to: it knows the
 * user's affairs and reads the web. Such work is a run of its own, in one folder
 * the user agreed to, told nothing but what is to be done. It takes minutes, so
 * nobody waits for it: how it ended is written into the conversation.
 */
type Event = { kind: 'line'; text: string } | { kind: 'exit'; code: number | null; stderr: string };
export type OpenWork = (folder: string, onEvent: (e: Event) => void) => Promise<{ send(line: string): Promise<void>; stop(): void }>;

const openNative: OpenWork = async (folder, onEvent) => {
  const id = crypto.randomUUID();
  const channel = new Channel<Event>();
  channel.onmessage = onEvent;
  await invoke('claude_work', { id, folder, onEvent: channel });
  return { send: (line) => invoke('claude_send', { id, line }), stop: () => void invoke('claude_stop', { id }) };
};

export interface Working {
  folder: Linked;
  job: Job;
  /** Waiting for the one before it. */
  waiting: boolean;
  stop: () => void;
}
/** What has come of it: told to the conversation by whoever listens (chats.ts). */
export type Report = (key: string, outcome: NonNullable<Job['outcome']>, folder: string, ask: string, text: string) => void;
let tell: Report = () => {};
export const onWorkEnded = (r: Report) => void (tell = r);

let working: Working[] = [];
const listeners = new Set<() => void>();
const set = (next: Working[]) => {
  working = next;
  for (const l of listeners) l();
};
export const theWork = () => working;
export const useWork = () => useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), theWork);

const BRIEF = (ask: string) =>
  `${ask}\n\n（由 CertAIn 转达，用户不在旁边，无法回答提问：需要取舍时采用稳妥的做法，并在结果中说明。用得上某个 skill 时用它。全部完成后再结束，不留下后台任务。最后用用户的语言写出结果，不超过八行：直接回答或结论、做了什么、在哪里查看（完整链接或路径）、没有完成的部分。）`;

const reported = (x: Linked, job: Job, outcome: NonNullable<Job['outcome']>, text: string) =>
  noteJob(x.id, { ...job, ended: Date.now(), outcome }).catch(() => {}).then(() => tell(`work:${job.at}`, outcome, x.name, job.ask, text));

let line: Promise<unknown> = Promise.resolve();
/** Begin, in the folder at `path`; to ask for it is to agree to work there. */
export async function startWork(path: string, ask: string, open: OpenWork = openNative): Promise<void> {
  await loadLinked();
  const x = linkedAt(path);
  if (!x?.folder) throw new Error('the folder is not one the assistant may look into');
  if (!x.work) await allowWork(x.id, true);
  const at = Math.max(Date.now(), ...working.map((w) => w.job.at + 1));
  const job: Job = { at, ask };
  const stopped = new AbortController();
  await noteJob(x.id, job);
  set([...working, { folder: x, job, waiting: working.length > 0, stop: () => stopped.abort() }]);
  // One at a time: two in one folder would write over each other.
  line = line.then(async () => {
    set(working.map((w) => (w.job === job ? { ...w, waiting: false } : w)));
    const [outcome, text] = stopped.signal.aborted ? (['stopped', ''] as const) : await perform(x.path, ask, stopped.signal, open);
    set(working.filter((w) => w.job !== job));
    await reported(x, job, outcome, text);
  });
}

async function perform(folder: string, ask: string, signal: AbortSignal, open: OpenWork): Promise<readonly [NonNullable<Job['outcome']>, string]> {
  let settle!: (r: readonly [NonNullable<Job['outcome']>, string]) => void;
  const done = new Promise<readonly [NonNullable<Job['outcome']>, string]>((r) => (settle = r));
  signal.addEventListener('abort', () => settle(['stopped', '']));
  let proc: Awaited<ReturnType<OpenWork>> | undefined;
  try {
    proc = await open(folder, (e) => {
      if (e.kind === 'exit') return settle(['failed', e.stderr.slice(-400)]);
      let m: { type?: string; subtype?: string; is_error?: boolean; result?: string; errors?: string[] };
      try {
        m = JSON.parse(e.text);
      } catch {
        return;
      }
      if (m.type === 'result') settle(!m.is_error && m.subtype === 'success' ? ['done', (m.result ?? '').trim()] : ['failed', m.result || m.errors?.join('\n') || m.subtype || '']);
    });
    await proc.send(JSON.stringify({ type: 'user', session_id: '', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'text', text: BRIEF(ask) }] } }));
    return await done;
  } catch (e) {
    return ['failed', e instanceof Error ? e.message : String(e)];
  } finally {
    proc?.stop();
  }
}

/** Work the app was closed in the middle of did not end by itself: say so. */
export async function settleWork(): Promise<void> {
  await loadLinked();
  const cut = theLinked().flatMap((x) => (x.jobs ?? []).filter((j) => !j.ended && !working.some((w) => w.job.at === j.at)).map((j) => [x, j] as const));
  for (const [x, j] of cut) await reported(x, j, 'stopped', '');
}

/** Only for tests. */
export const workSettled = () => line;
