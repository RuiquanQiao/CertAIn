import { useSyncExternalStore } from 'react';
import { dayCapacity } from '@/lib/replan';
import { store } from '@/db';
import { currentAi } from '@/lib/ai';
import { ClaudeError } from '@/lib/ai/claudeCode';
import { aiErrorText } from '@/lib/ai/errors';
import type { ChatAttachment, ChatMessage, ChatMention, ChatStep, NoteChoice, TokenUsage } from '@/lib/ai/provider';
import { localDateString } from '@/lib/calendarDays';
import { slotLabelOf } from '@/lib/schedule';
import { speak, speaksReplies } from '@/lib/speech';
import type { TaskTreeIndex } from '@/lib/taskTree';
import type { AppPrefs } from '@/types/prefs';
import type { StackEvent, Task, TaskStatusOption, TaskTypeOption, TimeBlock } from '@/types/domain';
import { careNote, declineChange } from '@/lib/care';
import { applyChangeSetWithUndo, topLevelCreated } from './changeset';
import { presideNote, loadAgenda } from './agenda';
import { planDayOf } from '@/lib/today';
import { featureNote, featureOn, featuresOf } from '@/lib/modules';
import { getRules } from './rules';
import { stagedGoals, stagedNote } from '@/lib/stages';
import { noticedNote } from './noticed';
import { loadNotebook, notebookNote, theNotes } from './notebook';
import { linkedNote, loadLinked, theLinked } from './linked';
import { onWorkEnded } from './work';
import { rhythmNote } from './rhythm';
import { loadSelf, selfNote } from './self';
import { approvalNote, decisions, divide, opensUp } from './approval';
import { craftNote, loadCraft } from './craft';
import { assistantName } from '@/lib/assistant';
import { buildOnboardingPrompt, buildSystemPrompt, runAgent, stampMessageTimes } from './loop';
import { forgetTopics } from './topics';
import { summarizeConversation } from './summarize';
import { tasksNote, withSituation } from './situation';
import { createToolContext, toolsFor } from './tools';

/**
 * The one conversation with the assistant, and the reply being written in it
 * (docs/ai-agent.md 6.2).
 *
 * There is a single conversation and it never starts over: the assistant is one
 * person the user goes on talking to, and what it says of its own accord is said
 * in the same place. What keeps it affordable is that only the last part of it
 * is sent word for word; the rest is a summary, its notebook (notebook.ts) and
 * the user's long-term memory, and it can look older words up.
 *
 * A module, not component state: the chat page is unmounted whenever the user
 * looks at another view, and a reply must go on being written then.
 *
 * Stored in the library's key-value table, one key for each month, so that a
 * message does not rewrite years of them; the summary, what has been read and
 * the unsent words are under `STATE_KEY`.
 */

const MONTH_KEY = 'certain.talk.v1:';
export const STATE_KEY = 'certain.talkState.v1';
/** From when there were several conversations. They are read once, joined in the
 *  order they took place, and left as they were. */
const OLD_LIST = 'certain.agentChats.v1';
const OLD_CHAT = 'certain.agentChat.v1';
const OLD_SUMMARY = 'certain.agentSummary.v1';
const OLD_DRAFTS = 'certain.agentDrafts.v1';

/** Messages sent word for word at most, on top of the summary. No fewer than
 *  `SUMMARY_TRIGGER`: a window that slides changes the start of the request with
 *  every message, and nothing of it can come from the provider's cache. */
const SEND_WINDOW = 28;
/** Fold older messages into the summary once this many are not in it yet;
 *  `SUMMARY_KEEP` recent ones stay verbatim. */
const SUMMARY_TRIGGER = 28;
const SUMMARY_KEEP = 16;
/** After a break this long, most of what was said before it is only sent as the
 *  summary: another day is usually another matter. */
const BREAK_MS = 6 * 3_600_000;
const BREAK_KEEP = 6;
/** How often a reply being written is redrawn. */
const STREAM_MS = 60;

export interface Draft {
  text: string;
  images: string[];
  attachments: ChatAttachment[];
  quotes: string[];
  mentions: ChatMention[];
  /** Passed on by another tool (inbox.ts). */
  via?: string;
  /** Re-estimate everything and apply the changes without a review. */
  global?: boolean;
}
export const emptyDraft = (): Draft => ({ text: '', images: [], attachments: [], quotes: [], mentions: [] });
export const draftIsEmpty = (d: Draft) => !d.text.trim() && !d.images.length && !d.attachments.length && !d.quotes.length;

export interface Run {
  startedAt: number;
  /** The part of the answer written so far. */
  text: string;
  steps: ChatStep[];
  abort: AbortController;
}
interface State {
  summary: string;
  /** How many leading messages `summary` covers (only those `forModel`). */
  summarized: number;
  /** Everything up to here has been on screen. */
  seenAt: number;
}

/** What a reply needs from the rest of the app, kept current by <ChatEnv/>. */
export interface ChatEnvironment {
  tasks: Task[];
  index: TaskTreeIndex;
  blocks: TimeBlock[];
  stackEvents?: StackEvent[];
  typeOptions: TaskTypeOption[];
  statusOptions?: TaskStatusOption[];
  memory: string;
  prefs: AppPrefs;
  t: (key: string, vars?: Record<string, string | number>) => string;
  onChange: () => Promise<void> | void;
}
let env: ChatEnvironment | null = null;
export const setChatEnvironment = (e: ChatEnvironment): void => {
  env = e;
};

let messages: ChatMessage[] = [];
let state: State = { summary: '', summarized: 0, seenAt: 0 };
let ready = false;
let run: Run | undefined;
let queue: Draft[] = [];
let draft: Draft = emptyDraft();
/** Pages showing the conversation right now (the column or the window). */
let watching = 0;
/** Where the messages that were new when the page was opened begin. */
let newFrom: number | undefined;

// ── Change notification ───────────────────────────────────────────────────
let version = 0;
const listeners = new Set<() => void>();
function changed() {
  version++;
  for (const l of listeners) l();
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
export const onChatsChanged = subscribe;
let streamTimer: ReturnType<typeof setTimeout> | null = null;
function streamed() {
  streamTimer ??= setTimeout(() => {
    streamTimer = null;
    changed();
  }, STREAM_MS);
}

// ── Reading ───────────────────────────────────────────────────────────────
export const theMessages = (): ChatMessage[] => messages;
export const theRun = () => run;
export const theQueue = () => queue;
export const theDraft = () => draft;
export const chatsReady = () => ready;
export const firstNew = () => newFrom;
const isNew = (m: ChatMessage) => m.role === 'assistant' && (m.at ?? 0) > state.seenAt;
/** How many messages have come in since the user last looked. */
export function newCount(): number {
  let n = 0;
  for (let i = messages.length - 1; i >= 0 && (messages[i]!.at ?? 0) > state.seenAt; i--) if (isNew(messages[i]!)) n++;
  return n;
}

/** Re-render on any change here; read with the functions above. */
export function useChats(): void {
  useSyncExternalStore(subscribe, () => version);
}
/** For the workspace bar: a reply is being written, or this many are new. */
export function useChatActivity(): 'running' | number {
  return useSyncExternalStore(subscribe, () => (run ? 'running' : newCount()));
}

// ── Storage ───────────────────────────────────────────────────────────────
const monthOf = (m: ChatMessage) => (m.at === undefined ? '0000-00' : localDateString(m.at).slice(0, 7));
function byMonth(all: ChatMessage[]): Map<string, ChatMessage[]> {
  const out = new Map<string, ChatMessage[]>();
  for (const m of all) {
    const k = monthOf(m);
    const l = out.get(k);
    if (l) l.push(m);
    else out.set(k, [m]);
  }
  return out;
}
/** Only the months that differ are written. */
function setMessages(next: ChatMessage[]) {
  const [was, now] = [byMonth(messages), byMonth(next)];
  messages = next;
  for (const k of new Set([...was.keys(), ...now.keys()])) {
    const [a, b] = [was.get(k), now.get(k)];
    if (a && b && a.length === b.length && a.every((m, i) => m === b[i])) continue;
    void store.setKV(MONTH_KEY + k, b);
  }
  changed();
}
const saveState = () => store.setKV(STATE_KEY, { ...state, draft: draft.text });
function setState(patch: Partial<State>) {
  state = { ...state, ...patch };
  void saveState();
  changed();
}
/** The end of the conversation is in front of the user. */
const looking = () => watching > 0 && (typeof document === 'undefined' || document.visibilityState !== 'hidden');
/** `live`: it came in while the user was reading, so no line is drawn above it. */
function seen(live = false) {
  const last = messages.at(-1)?.at ?? 0;
  if (!ready || last <= state.seenAt) return;
  if (!live) newFrom = messages.find(isNew)?.at;
  setState({ seenAt: last });
}

function readTokens(t: unknown): TokenUsage | undefined {
  const o = t as Partial<TokenUsage> | undefined;
  if (!o || !(Number(o.total) > 0)) return undefined;
  const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  return { prompt: n(o.prompt), completion: n(o.completion), total: n(o.total), ...(o.cached !== undefined ? { cached: n(o.cached) } : {}) };
}
/** Stored messages, kept to what the page can draw: whatever an older version
 *  or a damaged file left in there must not break the chat. */
export function readTranscript(raw: unknown): ChatMessage[] {
  if (!Array.isArray(raw)) return [];
  return (raw as ChatMessage[]).flatMap((m): ChatMessage[] => {
    if (!m || typeof m !== 'object') return [];
    const base = { content: typeof m.content === 'string' ? m.content : '', ...(typeof m.at === 'number' ? { at: m.at } : {}) };
    const some = <T>(a: T[] | undefined) => (Array.isArray(a) && a.length ? a : undefined);
    const drop = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
    if (m.role === 'user') {
      const out = drop({ role: 'user' as const, ...base, images: some(m.images), attachments: some(m.attachments), quotes: some(m.quotes), mentions: some(m.mentions), via: typeof m.via === 'string' ? m.via : undefined });
      return out.content || out.images || out.attachments || out.quotes ? [out] : [];
    }
    if (m.role !== 'assistant') return [];
    const ops = some(m.ops);
    const decided = ['accepted', 'rejected', 'undone'].includes(m.opsStatus as string);
    const out = drop({
      role: 'assistant' as const, ...base, tokens: readTokens(m.tokens), ops,
      opsStatus: ops ? (decided ? m.opsStatus : null) : undefined,
      createdIds: some(m.createdIds), undo: some(m.undo), autoApplied: m.autoApplied || undefined,
      key: m.key, choices: some(m.choices), chosen: m.chosen, ...(m as { settled?: boolean }).settled === true ? { settled: true } : {},
      replies: some(m.replies), steps: some(m.steps), error: m.error, stopped: m.stopped, ms: m.ms, model: m.model,
    });
    return out.content || ops || out.error || out.stopped || out.steps ? [out] : [];
  });
}

/** The conversations of before, as one: turn by turn, in the order they were
 *  had. A question and its answer stay together. */
export function joined(chats: ChatMessage[][]): ChatMessage[] {
  const turns: { at: number; all: ChatMessage[] }[] = [];
  for (const chat of chats) {
    let last: (typeof turns)[number] | undefined;
    for (const m of chat) {
      if (!last || m.role === 'user' || m.key) turns.push((last = { at: m.at ?? last?.at ?? 0, all: [] }));
      last.all.push(m);
    }
  }
  return turns.sort((a, b) => a.at - b.at).flatMap((x) => x.all);
}
async function readOld(): Promise<void> {
  const saved = await store.getKV<{ active?: string; list?: { id: string; news?: number; unread?: boolean }[] }>(OLD_LIST);
  const list = Array.isArray(saved?.list) ? saved.list : [];
  const ids = [...new Set(['main', ...list.map((c) => c.id)])];
  const keyOf = (base: string, id: string) => (id === 'main' ? base : `${base}:${id}`);
  const chats = await Promise.all(ids.map(async (id) => readTranscript(await store.getKV(keyOf(OLD_CHAT, id)))));
  const sums = await Promise.all(ids.map(async (id) => (await store.getKV<{ summary?: unknown }>(keyOf(OLD_SUMMARY, id)))?.summary));
  const texts = Object.values((await store.getKV<Record<string, string>>(OLD_DRAFTS)) ?? {});
  const all = joined(chats);
  // What had not been read in the assistant's own conversation is still new.
  const fresh = list.reduce((n, c) => n + (c.news ?? 0), 0);
  const notes = all.filter((m) => m.key);
  setMessages(all);
  state = {
    summary: sums.filter((x): x is string => typeof x === 'string' && !!x.trim()).join('\n\n'),
    summarized: 0,
    seenAt: fresh && notes.length ? (notes[Math.max(0, notes.length - fresh)]!.at ?? 1) - 1 : (all.at(-1)?.at ?? 0),
  };
  if (!draft.text) draft = { ...draft, text: texts.filter((x) => typeof x === 'string' && x.trim()).join('\n\n') };
  await saveState();
}

let loading: Promise<void> | null = null;
/** Read the conversation. The app calls it once at start. */
export function loadChats(): Promise<void> {
  loading ??= (async () => {
    const saved = await store.getKV<Partial<State> & { draft?: string }>(STATE_KEY);
    if (!saved) await readOld();
    else {
      const months = await store.listKV(MONTH_KEY);
      messages = months.sort((a, b) => (a.key < b.key ? -1 : 1)).flatMap((r) => readTranscript(r.value));
      state = {
        summary: typeof saved.summary === 'string' ? saved.summary : '',
        summarized: typeof saved.summarized === 'number' ? Math.min(Math.max(0, saved.summarized), messages.length) : 0,
        seenAt: typeof saved.seenAt === 'number' ? saved.seenAt : 0,
      };
      if (typeof saved.draft === 'string' && !draft.text) draft = { ...draft, text: saved.draft };
    }
    lastAt = messages.at(-1)?.at ?? 0;
    ready = true;
    leaveOut(outdated);
    if (looking()) seen();
    changed();
  })();
  // A failed read leaves `ready` false, so nothing is ever saved over it.
  loading.catch(() => (loading = null));
  return loading;
}

/** Everything said so far goes, from before there was one conversation too. */
export async function clearChat(): Promise<void> {
  stopReply();
  queue = [];
  newFrom = undefined;
  setMessages([]);
  setState({ summary: '', summarized: 0, seenAt: Date.now() });
  await forgetTopics();
  for (const base of [OLD_CHAT, OLD_SUMMARY, OLD_LIST])
    for (const { key } of await store.listKV(base)) await store.setKV(key, undefined);
}

/** Where `q` was said, newest first. */
export function findSaid(q: string, limit = 50): { m: ChatMessage; hit: string }[] {
  const needle = q.trim().toLowerCase();
  const out: { m: ChatMessage; hit: string }[] = [];
  if (needle)
    for (let i = messages.length - 1; i >= 0 && out.length < limit; i--) {
      const m = messages[i]!;
      const at = m.content.toLowerCase().indexOf(needle);
      if (at < 0) continue;
      const from = Math.max(0, at - 16);
      out.push({ m, hit: `${from ? '…' : ''}${m.content.slice(from, at + needle.length + 60).replace(/\s+/g, ' ')}` });
    }
  return out;
}

export function setDraft(patch: Partial<Draft>): void {
  draft = { ...draft, ...patch };
  saveDraft();
  changed();
}
/** What has been typed survives closing the app; attached files do not. */
let draftTimer: ReturnType<typeof setTimeout> | null = null;
function saveDraft() {
  if (!ready) return;
  if (draftTimer) clearTimeout(draftTimer);
  draftTimer = setTimeout(() => {
    draftTimer = null;
    void saveState();
  }, 400);
}
/** Text for the composer, from elsewhere in the app. */
export const suggestDraft = (text: string) => setDraft({ text: draft.text.trim() ? `${draft.text.trim()}\n\n${text}` : text });
/** Send a one-tap question from elsewhere in the app. */
export const ask = (text: string) => loadChats().then(() => send({ ...emptyDraft(), text }));

export function patchMessage(idx: number, patch: Partial<ChatMessage>): void {
  if (patch.opsStatus === 'rejected')
    for (const o of messages[idx]?.ops ?? []) if (o.kind === 'startChange') void declineChange(o.habit); // not raised again soon
  setMessages(messages.map((m, i) => (i === idx ? { ...m, ...patch } : m)));
}
/** The page is on screen: what comes in counts as read. */
export function watchChat(): () => void {
  const look = () => looking() && seen();
  watching++;
  look();
  document.addEventListener('visibilitychange', look);
  return () => {
    watching--;
    document.removeEventListener('visibilitychange', look);
    // Not when it is only drawn anew.
    setTimeout(() => !watching && (newFrom = undefined));
  };
}

// ── What the assistant says of its own accord ─────────────────────────────
export interface Note {
  /** What it is about; a later one on the same matter replaces it. */
  key: string;
  content: string;
  choices?: NoteChoice[];
  /** Changes already made, and how to take them back. */
  ops?: ChatMessage['ops'];
  undo?: ChatMessage['undo'];
}
const open = (m: ChatMessage) => !!m.key && !m.chosen;
/** Leave messages out, keeping count of those the summary covers. */
function leaveOut(gone: (m: ChatMessage) => boolean): void {
  if (!messages.some(gone)) return;
  const covered = messages.filter(forModel).slice(0, state.summarized).filter((m) => !gone(m)).length;
  if (newFrom !== undefined) newFrom = messages.find((m) => (m.at ?? 0) >= newFrom! && !gone(m))?.at;
  setMessages(messages.filter((m) => !gone(m)));
  if (covered !== state.summarized) setState({ summarized: covered });
}
/** Take the unanswered notes on `keys` back: what no longer holds is not left
 *  standing in the conversation. Notes that report a change stay. */
const retract = (keys: (key: string) => boolean) => leaveOut((m) => open(m) && !m.undo && keys(m.key!));
/** What earlier versions asked or announced here and the app now settles by
 *  itself, or shows on the assistant's page, and notes they left as settled. */
const outdated = (m: ChatMessage) => (open(m) && !m.undo && /^(?:(?:over|world):|blueprint$)/.test(m.key!)) || (m as { settled?: boolean }).settled === true;
const free = () =>
  new Promise<void>((done) => {
    if (!run) return done();
    const off = subscribe(() => !run && (off(), done()));
  });
let notes: Promise<void> = Promise.resolve();
const inTurn = <T>(work: () => T | Promise<T>): Promise<T> => {
  const next = notes.catch(() => {}).then(async () => {
    await loadChats();
    await free(); // not into the middle of a reply
    return work();
  });
  notes = next.then(() => {}, () => {});
  return next;
};

/** Say something without having been asked. Opens nothing. */
export const post = (note: Note): Promise<void> =>
  inTurn(() => {
    if (messages.some((m) => open(m) && m.key === note.key && m.content === note.content)) return;
    retract((k) => k === note.key);
    setMessages([
      ...messages,
      {
        role: 'assistant', content: note.content, at: nextAt(), key: note.key,
        ...(note.choices?.length ? { choices: note.choices } : {}),
        ...(note.ops?.length ? { ops: note.ops, opsStatus: 'accepted' as const, autoApplied: true } : {}),
        ...(note.undo?.length ? { undo: note.undo } : {}),
      },
    ]);
    if (looking()) seen(true);
  });
// How work handed over ended (work.ts).
onWorkEnded((key, outcome, folder, ask, text) => {
  const t = env!.t;
  const what = ask.split('\n').find((l) => l.trim())!.trim();
  const code = text === 'notInstalled' ? 'notInstalled' : /\/login|not logged in/i.test(text) ? 'login' : /(usage|rate|session|weekly) limit/i.test(text) ? 'limit' : null;
  const why = code ? aiErrorText(t, new ClaudeError(code, code === 'limit' ? text : '')) : text;
  void post({ key, content: [`**${t(`work.${outcome}`, { x: what.length > 60 ? `${what.slice(0, 60)}…` : what, f: folder })}**`, outcome === 'stopped' ? t('work.stopped.note') : why].filter(Boolean).join('\n\n') });
});
/** The matter is no longer open: its unanswered note goes. */
export const withdraw = (keys: (key: string) => boolean): Promise<void> => inTurn(() => retract(keys));

/** Something of its own has come due (notebook.ts): it deals with `matter`, and
 *  speaks only if there is something to say. False when no reply came. */
export const wake = (matter: string, key: string): Promise<boolean> => inTurn(() => reply(false, { matter, key }));

/** The user picked an answer to the note written at `at`. */
export async function choose(at: number, c: NoteChoice): Promise<void> {
  const idx = messages.findIndex((m) => m.at === at && open(m));
  const m = messages[idx];
  if (!m) return;
  if (c.ops) {
    const { undo } = await applyChangeSetWithUndo(c.ops);
    patchMessage(idx, { choices: undefined, chosen: c.label, ops: c.ops, opsStatus: 'accepted', undo });
    await env!.onChange();
    return;
  }
  patchMessage(idx, { choices: undefined, chosen: c.label });
  if (c.say) send({ ...emptyDraft(), text: c.say, quotes: [m.content.split('\n').find((l) => l.trim())!.replace(/^#+\s*/, '').slice(0, 200)] });
}

// ── Replies ───────────────────────────────────────────────────────────────
let lastAt = 0;
/** `at` identifies a message (proposals are looked up by it), so no two alike. */
const nextAt = () => (lastAt = Math.max(Date.now(), lastAt + 1));

/** Send `next`, or queue it behind the reply being written. */
export function send(next: Draft): void {
  // Not read from the library yet: writing now would replace what is there.
  if (draftIsEmpty(next) || !ready) return;
  if (run) {
    queue = [...queue, next];
    changed();
    return;
  }
  const { text, images, attachments, quotes, global, via } = next;
  const mentions = next.mentions.filter((m) => text.includes(`@${m.title}`));
  const content = global ? `${env!.t('agent.reflect.global')}\n\n${text.trim()}` : text.trim();
  const m: ChatMessage = {
    role: 'user', content, at: nextAt(),
    ...(images.length ? { images } : {}), ...(attachments.length ? { attachments } : {}),
    ...(quotes.length ? { quotes } : {}), ...(mentions.length ? { mentions } : {}),
    ...(via !== undefined ? { via } : {}),
  };
  setMessages([...messages, m]);
  newFrom = undefined;
  if (looking()) seen(true);
  void reply(!!global);
}
/** Put words that came through another tool into the conversation. Resolves once
 *  they are saved, so that whatever brought them may be thrown away; false when
 *  it is not the moment. The same words are not said twice. */
export async function passOn({ text, via }: { text: string; via: string }): Promise<boolean> {
  await loadChats();
  if (run) return false;
  if (!messages.some((m) => m.via === via && m.content === text)) send({ ...emptyDraft(), text, via });
  const m = messages.find((x) => x.via === via && x.content === text);
  if (!m) return false;
  await store.setKV(MONTH_KEY + monthOf(m), byMonth(messages).get(monthOf(m)));
  return true;
}
export const unqueue = (i: number): Draft | undefined => {
  const d = queue[i];
  queue = queue.filter((_, j) => j !== i);
  changed();
  return d;
};
export const stopReply = () => run?.abort.abort();

/** What the model gets to read: not failed replies, nor stopped empty ones. */
const forModel = (m: ChatMessage) => !m.error && (m.role === 'user' || !!m.content || !!m.ops);

/** Drop everything after message `idx` (it included when `inclusive`), except
 *  what the assistant said of its own accord: that was no answer to it. */
function rewind(idx: number, inclusive: boolean) {
  const from = inclusive ? idx : idx + 1;
  const covered = messages.slice(0, from).filter(forModel).length;
  const notes = messages.slice(from).filter((m) => m.key);
  // In front of the message that is answered again, so that it stays the last.
  const next = inclusive ? [...messages.slice(0, from), ...notes] : [...messages.slice(0, idx), ...notes, messages[idx]!];
  setMessages(next);
  // A summary that covers dropped messages would bring them back.
  // One taken over from before (it counts none) may well cover them.
  if (state.summarized > covered || (state.summary && !state.summarized)) setState({ summary: '', summarized: 0 });
}
/** Answer the last user message again. */
export function retry(): void {
  if (run) return;
  const idx = messages.map((m) => m.role).lastIndexOf('user');
  if (idx < 0) return;
  rewind(idx, false);
  void reply(false);
}
/** Replace user message `idx` and answer from there. */
export function resend(idx: number, text: string): void {
  const m = messages[idx];
  if (run || !m) return;
  rewind(idx, true);
  send({ text, images: m.images ?? [], attachments: m.attachments ?? [], quotes: m.quotes ?? [], mentions: m.mentions ?? [], ...(m.via !== undefined ? { via: m.via } : {}) });
}

/** Quoted passages and the tasks meant by name, as the model reads them. */
export function withReferences(m: ChatMessage): ChatMessage {
  const parts: string[] = [];
  for (const q of m.quotes ?? []) parts.push(q.split('\n').map((l) => `> ${l}`).join('\n'));
  if (m.content) parts.push(m.content);
  if (m.via !== undefined) parts.push(`（以上是他对${m.via ? `「${m.via}」` : '另一个工具'}说的话，由它整理后转达给你，视同他亲口所说）`);
  if (m.chosen) parts.push(`（用户选择了：${m.chosen}）`);
  if (m.mentions?.length) parts.push(`（提到的任务：${m.mentions.map((x) => `「${x.title}」id=${x.id}`).join('；')}）`);
  return { ...m, content: parts.join('\n\n') };
}

/** What it answers with when there is nothing to tell the user. */
const SILENT = 'SILENT';

async function reply(global: boolean, own?: { matter: string; key: string }): Promise<boolean> {
  const e = env!;
  const { t, prefs } = e;
  // The service this reply started on finishes it, whatever is picked meanwhile.
  const ai = currentAi();
  const named = ai.run ? undefined : ai.describe();
  const mine: Run = { startedAt: Date.now(), text: '', steps: [], abort: new AbortController() };
  run = mine;
  changed();
  const step = (s: ChatStep) => {
    mine.steps = [...mine.steps, s];
    changed();
  };
  const finish = (m: Partial<ChatMessage>) => {
    // The conversation may have been cleared meanwhile.
    if (!messages.length && !own) return;
    const at = nextAt();
    setMessages([
      ...messages,
      {
        role: 'assistant', content: '', at, ms: at - mine.startedAt,
        ...(own ? { key: own.key } : {}), ...(mine.steps.length ? { steps: mine.steps } : {}), ...m,
      },
    ]);
    if (looking()) seen(true);
  };
  let clean = false;
  try {
    const rules = getRules();
    const ctx = createToolContext({
      rules,
      said: messages.flatMap((m) => (m.role === 'user' ? [m.content] : [])),
      tasks: e.tasks, index: e.index, typeOptions: e.typeOptions, statusOptions: e.statusOptions, blocks: e.blocks,
      modules: [...featuresOf(prefs)], moduleLabel: (k) => t(k), stackEvents: e.stackEvents,
      tuning: {
        dailyHours: dayCapacity(e.blocks, Date.now(), prefs.stackTuning.dailyHours, prefs.dayStartHour) / 60,
        fallbackEstimateMin: prefs.stackTuning.fallbackEstimateMin,
        versionGapMs: prefs.stackTuning.versionGapMin * 60_000,
        paceDays: prefs.daily.paceDays,
        deviationDays: prefs.daily.deviationDays,
        dayStartHour: prefs.dayStartHour,
      },
      scheduleSlots: prefs.scheduleView.slots, slotLabel: (s) => slotLabelOf(s, t),
    });
    const history = messages.filter(forModel);
    let { summary, summarized } = state;
    const pending = history.length - summarized;
    const rested = (history.at(-1)?.at ?? 0) - (history.at(-2)?.at ?? 0) > BREAK_MS;
    if (pending > SUMMARY_TRIGGER || (rested && pending > 2 * BREAK_KEEP)) {
      try {
        const upTo = history.length - (rested ? BREAK_KEEP : SUMMARY_KEEP);
        summary = await summarizeConversation(ai, summary, history.slice(summarized, upTo).map(withReferences), mine.abort.signal);
        summarized = upTo;
        setState({ summary, summarized });
      } catch {
        if (mine.abort.signal.aborted) throw new DOMException('Aborted', 'AbortError');
        /* no summary this time: the window below still applies */
      }
    }
    // Unread, they can neither be shown nor written to.
    await Promise.all([loadNotebook(), loadSelf(), loadLinked(), loadCraft(), loadAgenda()]).catch(() => {});
    const noticed = await noticedNote(e.tasks, e.index, Date.now()).catch(() => null);
    const places = await linkedNote().catch(() => '');
    const self = selfNote();
    const care = await careNote({ tasks: e.tasks, index: e.index, blocks: e.blocks, prefs, memory: e.memory, now: Date.now() }).catch(() => '');
    const system =
      buildSystemPrompt(e.typeOptions, e.memory, rules, assistantName(prefs), ctx.modules) +
      `\n\n${featureNote(featuresOf(prefs), (k) => t(k))}` +
      (prefs.onboarded ? '' : `\n\n${buildOnboardingPrompt()}`) +
      (summary.trim() ? `\n\n=== 你们更早谈过的（摘要；原话用 recall 查） ===\n${summary.trim()}` : '');
    // What changes from one message to the next rides on the last of them, so
    // that everything before it can come from the provider's cache (4.9).
    const situation = [
      await tasksNote(ctx),
      stagedNote(stagedGoals(e.tasks, e.index, e.blocks, Date.now())),
      noticed?.note ?? '',
      care,
      featureOn(prefs, 'preside') ? presideNote(planDayOf(Date.now(), prefs.dayStartHour)) : '',
      [rhythmNote(prefs.paceSegments, t), places].filter(Boolean).join('\n'),
      notebookNote(theNotes(), Date.now(), (id) => ctx.byId.get(id)?.title),
      self && `=== 你自己 ===\n${self}`,
      approvalNote(prefs.approval, decisions(messages, e.tasks)),
      craftNote(),
    ].filter(Boolean).join('\n\n');
    const result = await runAgent({
      provider: ai,
      tools: toolsFor(ctx.modules).filter((d) => d.name !== 'use_skill' || theLinked().some((x) => x.folder)),
      messages: withSituation(stampMessageTimes([
        { role: 'system', content: system },
        ...history.slice(summarized).slice(-SEND_WINDOW).map(withReferences),
        ...(own ? [{ role: 'user' as const, content: own.matter, at: Date.now() }] : []),
      ]), situation),
      ctx,
      signal: mine.abort.signal,
      // A new model call: what it said before calling tools becomes a step.
      onStreamReset: () => {
        if (mine.text.trim()) step({ say: mine.text.trim() });
        mine.text = '';
      },
      onStreamDelta: (d) => {
        mine.text += d;
        streamed();
      },
      onTool: (name, args) => {
        if (mine.text.trim()) step({ say: mine.text.trim() });
        mine.text = '';
        step({ tool: name, ...stepDetail(args, e.tasks) });
      },
    });
    await noticed?.read().catch(() => {});
    const said = result.text.trim();
    const text = own && new RegExp(`^\\W*${SILENT}\\W*$`).test(said) ? '' : said;
    const { ops } = result;
    const extra = {
      ...(result.usage ? { tokens: result.usage } : {}),
      ...(result.model ?? named ? { model: result.model ?? named } : {}),
      ...(ctx.replies.length ? { replies: [...ctx.replies] } : {}),
    };
    // What goes ahead without a review (approval.ts): the card still shows what
    // changed and can take it back. What failed waits on the card instead.
    const { now, later } = global ? { now: ops.filter((o) => !opensUp(o)), later: ops.filter(opensUp) } : divide(ops, prefs.approval);
    const did = now.length ? await applyChangeSetWithUndo(now).catch((err: unknown) => (console.warn('[apply]', err), null)) : null;
    if (did) {
      await env!.onChange();
      const done = global ? t('agent.reflect.globalApplied', { n: ops.length }) : '';
      const createdIds = topLevelCreated(now, did.idMap);
      finish({
        ...extra, content: [text, done].filter(Boolean).join('\n\n'), ops: now, opsStatus: 'accepted', autoApplied: true,
        ...(did.undo.length ? { undo: did.undo } : {}), ...(createdIds.length ? { createdIds } : {}),
      });
      if (later.length) finish({ ops: later, opsStatus: null, steps: undefined, ms: undefined });
    } else if (text || ops.length) {
      finish({ ...extra, content: text, ...(ops.length ? { ops, opsStatus: null } : {}) });
    } else if (!own) {
      finish({ ...extra, error: t('agent.emptyReply') });
    }
    clean = !!(own || text || ops.length);
    if (text && speaksReplies()) speak(text);
  } catch (err) {
    // Nobody asked: nothing to report to anyone. It is tried again later.
    if (own) return false;
    finish(mine.abort.signal.aborted ? { content: mine.text.trim(), stopped: true } : { content: mine.text.trim(), error: aiErrorText(t, err) });
  } finally {
    run = undefined;
    const [next, ...rest] = queue;
    if (next && (clean || own)) {
      queue = rest;
      send(next);
    } else if (next) {
      // Stopped or failed: what was waiting goes back to the composer.
      queue = [];
      const all = [draft, next, ...rest];
      setDraft({
        text: all.map((d) => d.text.trim()).filter(Boolean).join('\n\n'),
        images: all.flatMap((d) => d.images), attachments: all.flatMap((d) => d.attachments),
        quotes: all.flatMap((d) => d.quotes), mentions: all.flatMap((d) => d.mentions),
      });
    }
    changed();
  }
  return clean;
}

/** What a tool call was about: a task's title, or the words it was given. */
function stepDetail(args: Record<string, unknown>, tasks: Task[]): { about?: string } {
  const ref = args.taskId ?? args.childRef ?? args.fromRef;
  const own = [args.title, args.query, args.text, args.path && args.name ? `${args.name}/${args.path}` : args.path, args.name, args.url].find((v) => typeof v === 'string' && v.trim()) as string | undefined;
  const about = own ?? tasks.find((x) => x.id === ref)?.title;
  return about ? { about: about.trim().slice(0, 120) } : {};
}

/** Only for tests: start from nothing. */
export function resetChatsForTest(): void {
  messages = [];
  state = { summary: '', summarized: 0, seenAt: 0 };
  ready = false;
  loading = null;
  run = undefined;
  queue = [];
  draft = emptyDraft();
  newFrom = undefined;
  notes = Promise.resolve();
}
