import { useSyncExternalStore } from 'react';
import { store } from '@/db';
import { currentAi } from '@/lib/ai';
import { aiErrorText } from '@/lib/ai/errors';
import type { ChatAttachment, ChatMessage, ChatMention, ChatStep, NoteChoice, TokenUsage } from '@/lib/ai/provider';
import { slotLabelOf } from '@/lib/schedule';
import { speak, speaksReplies } from '@/lib/speech';
import type { TaskTreeIndex } from '@/lib/taskTree';
import type { AppPrefs } from '@/types/prefs';
import type { StackEvent, Task, TaskStatusOption, TaskTypeOption, TimeBlock } from '@/types/domain';
import { careNote, declineChange } from '@/lib/care';
import { applyChangeSetWithUndo } from './changeset';
import { featureNote, featuresOf } from '@/lib/modules';
import { getRules } from './rules';
import { buildOnboardingPrompt, buildSystemPrompt, runAgent, stampMessageTimes } from './loop';
import { summarizeConversation } from './summarize';
import { createToolContext } from './tools';

/**
 * The conversations, and the replies being written in them (docs/ai-agent.md 4.4).
 *
 * A module, not component state: the chat page is unmounted whenever the user
 * looks at another view, and a reply must go on being written then. Several
 * conversations can have a reply under way at once. The page only draws what
 * is here and calls the actions below.
 *
 * Stored in the library's key-value table: the list under `LIST_KEY`, each
 * conversation's messages and rolling summary under keys of their own. The
 * first conversation keeps the keys there were when there was only one.
 */

export const CHAT_KEY = 'certain.agentChat.v1';
export const SUMMARY_KEY = 'certain.agentSummary.v1';
const LIST_KEY = 'certain.agentChats.v1';
const DRAFTS_KEY = 'certain.agentDrafts.v1';
const FIRST = 'main';
/** The assistant's own conversation: always there, on top of the list. What the
 *  app has to say by itself is written here (docs/ai-agent.md 2.14). */
export const DESK = 'assistant';
const keyOf = (base: string, id: string) => (id === FIRST ? base : `${base}:${id}`);

/** Messages sent word for word at most, on top of the summary. */
const SEND_WINDOW = 24;
/** Fold older messages into the summary once this many are not in it yet;
 *  `SUMMARY_KEEP` recent ones stay verbatim. */
const SUMMARY_TRIGGER = 28;
const SUMMARY_KEEP = 16;
/** How often a reply being written is redrawn. */
const STREAM_MS = 60;

export interface ChatInfo {
  id: string;
  /** The user's own name for it; without one it goes by its first message. */
  title?: string;
  /** First words of the conversation, kept here so the list needs no messages. */
  lead?: string;
  updatedAt: number;
  /** A reply arrived while the user was elsewhere. */
  unread?: boolean;
  /** How many, in the assistant's own conversation. */
  news?: number;
}
export interface Draft {
  text: string;
  images: string[];
  attachments: ChatAttachment[];
  quotes: string[];
  mentions: ChatMention[];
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
interface Body {
  messages: ChatMessage[];
  summary: string;
  /** How many leading messages `summary` covers (only those `forModel`). */
  summarized: number;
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

const startList = (): ChatInfo[] => [{ id: FIRST, updatedAt: 0 }, { id: DESK, updatedAt: 0 }];
let list: ChatInfo[] = startList();
let activeId = FIRST;
let ready = false;
const bodies = new Map<string, Body>();
const runs = new Map<string, Run>();
const queues = new Map<string, Draft[]>();
const drafts = new Map<string, Draft>();
/** Conversations on screen right now (the page or the floating window). */
let watching = 0;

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
const NO_BODY: Body = { messages: [], summary: '', summarized: 0 };
const NO_QUEUE: Draft[] = [];
export const chatList = () => list;
export const activeChat = (): ChatInfo => list.find((c) => c.id === activeId) ?? list[0]!;
export const deskInfo = (): ChatInfo => list.find((c) => c.id === DESK)!;
export const messagesOf = (id: string): ChatMessage[] => (bodies.get(id) ?? NO_BODY).messages;
export const runOf = (id: string) => runs.get(id);
export const queueOf = (id: string) => queues.get(id) ?? NO_QUEUE;
export const chatsReady = () => ready;
const EMPTY_DRAFT = emptyDraft();
export const draftOf = (id: string) => drafts.get(id) ?? EMPTY_DRAFT;

/** Re-render on any change here; read with the functions above. */
export function useChats(): void {
  useSyncExternalStore(subscribe, () => version);
}
/** For the sidebar: is a reply being written, or waiting to be read? */
export function useChatActivity(): 'running' | 'unread' | null {
  return useSyncExternalStore(subscribe, () =>
    runs.size ? 'running' : list.some((c) => c.unread) ? 'unread' : null,
  );
}

// ── Storage ───────────────────────────────────────────────────────────────
const saveList = () => void store.setKV(LIST_KEY, { active: activeId, list });
function setBody(id: string, patch: Partial<Body>) {
  const next = { ...(bodies.get(id) ?? NO_BODY), ...patch };
  bodies.set(id, next);
  if (patch.messages) void store.setKV(keyOf(CHAT_KEY, id), next.messages);
  if (patch.summary !== undefined || patch.summarized !== undefined)
    void store.setKV(keyOf(SUMMARY_KEY, id), { summary: next.summary, count: next.summarized });
  changed();
}
function setInfo(id: string, patch: Partial<ChatInfo>) {
  list = list.map((c) => (c.id === id ? { ...c, ...patch } : c));
  saveList();
  changed();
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
      const out = drop({ role: 'user' as const, ...base, images: some(m.images), attachments: some(m.attachments), quotes: some(m.quotes), mentions: some(m.mentions) });
      return out.content || out.images || out.attachments || out.quotes ? [out] : [];
    }
    if (m.role !== 'assistant') return [];
    const ops = some(m.ops);
    const decided = ['accepted', 'rejected', 'undone'].includes(m.opsStatus as string);
    const out = drop({
      role: 'assistant' as const, ...base, tokens: readTokens(m.tokens), ops,
      opsStatus: ops ? (decided ? m.opsStatus : null) : undefined,
      createdIds: some(m.createdIds), undo: some(m.undo), autoApplied: m.autoApplied || undefined,
      key: m.key, choices: some(m.choices), chosen: m.chosen, settled: m.settled,
      replies: some(m.replies), steps: some(m.steps), error: m.error, stopped: m.stopped, ms: m.ms, model: m.model,
    });
    return out.content || ops || out.error || out.stopped || out.steps ? [out] : [];
  });
}

async function loadBody(id: string): Promise<void> {
  if (bodies.has(id)) return;
  let messages = await store.getKV<unknown>(keyOf(CHAT_KEY, id));
  let sum = await store.getKV<{ summary?: unknown; count?: unknown }>(keyOf(SUMMARY_KEY, id));
  // The very first version kept the conversation in localStorage.
  if (id === FIRST && !messages && typeof window !== 'undefined') {
    const raw = window.localStorage.getItem(CHAT_KEY);
    const rawSum = window.localStorage.getItem(SUMMARY_KEY);
    if (raw) {
      messages = readTranscript(JSON.parse(raw));
      await store.setKV(CHAT_KEY, messages);
      window.localStorage.removeItem(CHAT_KEY);
    }
    if (rawSum) {
      sum = JSON.parse(rawSum) as typeof sum;
      await store.setKV(SUMMARY_KEY, sum);
      window.localStorage.removeItem(SUMMARY_KEY);
    }
  }
  if (bodies.has(id)) return; // written to while this was reading
  const msgs = readTranscript(messages);
  bodies.set(id, {
    messages: msgs,
    summary: typeof sum?.summary === 'string' ? sum.summary : '',
    summarized: typeof sum?.count === 'number' ? Math.min(Math.max(0, sum.count), msgs.length) : 0,
  });
}

let loading: Promise<void> | null = null;
/** Read the list and the open conversation. The app calls it once at start. */
export function loadChats(): Promise<void> {
  loading ??= (async () => {
    const saved = await store.getKV<{ active?: string; list?: ChatInfo[] }>(LIST_KEY);
    if (Array.isArray(saved?.list) && saved.list.length) {
      list = saved.list;
      if (!list.some((c) => c.id === DESK)) list = [...list, { id: DESK, updatedAt: 0 }];
      activeId = list.some((c) => c.id === saved.active) ? saved.active! : list[0]!.id;
    }
    const texts = (await store.getKV<Record<string, string>>(DRAFTS_KEY)) ?? {};
    for (const [id, text] of Object.entries(texts))
      if (typeof text === 'string' && !drafts.has(id) && list.some((c) => c.id === id)) drafts.set(id, { ...emptyDraft(), text });
    await loadBody(activeId);
    const first = messagesOf(FIRST);
    if (activeId === FIRST && first.length && !activeChat().lead) {
      list = list.map((c) => (c.id === FIRST ? { ...c, lead: leadOf(first), updatedAt: first.at(-1)?.at ?? 0 } : c));
    }
    ready = true;
    changed();
  })();
  // A failed read leaves `ready` false, so nothing is ever saved over it.
  loading.catch(() => (loading = null));
  return loading;
}
/** For searching: every conversation's messages. */
export async function loadAllChats(): Promise<void> {
  await Promise.all(list.map((c) => loadBody(c.id)));
  changed();
}

// ── Conversations ─────────────────────────────────────────────────────────
const leadOf = (messages: ChatMessage[]) => {
  const m = messages.find((x) => x.role === 'user');
  return m ? (m.content || m.quotes?.[0] || m.attachments?.[0]?.name || '').trim().split('\n')[0]!.slice(0, 80) : undefined;
};

const READ = { unread: undefined, news: undefined };
export async function openChat(id: string): Promise<void> {
  await loadBody(id);
  activeId = id;
  setInfo(id, READ);
}
export function newChat(): string {
  // One empty conversation is enough.
  const blank = list.find((c) => c.id !== DESK && bodies.has(c.id) && !messagesOf(c.id).length && !runs.has(c.id) && !c.title);
  const id = blank?.id ?? crypto.randomUUID().slice(0, 8);
  if (!blank) {
    bodies.set(id, NO_BODY);
    list = [{ id, updatedAt: Date.now() }, ...list];
  }
  activeId = id;
  saveList();
  changed();
  return id;
}
export const renameChat = (id: string, title: string) => setInfo(id, { title: title.trim() || undefined });
/** The assistant's own conversation is emptied, never removed. */
export async function deleteChat(id: string): Promise<void> {
  stopReply(id);
  queues.delete(id);
  drafts.delete(id);
  saveDrafts();
  bodies.delete(id);
  list = id === DESK ? list.map((c) => (c.id === DESK ? { id: DESK, updatedAt: 0 } : c)) : list.filter((c) => c.id !== id);
  if (list.every((c) => c.id === DESK)) list = [{ id: crypto.randomUUID().slice(0, 8), updatedAt: Date.now() }, ...list];
  if (activeId === id && id !== DESK) activeId = list.filter((c) => c.id !== DESK).sort((a, b) => b.updatedAt - a.updatedAt)[0]!.id;
  await loadBody(activeId);
  saveList();
  await store.setKV(keyOf(CHAT_KEY, id), undefined);
  await store.setKV(keyOf(SUMMARY_KEY, id), undefined);
  changed();
}
/** A new conversation holding this one up to and including message `idx`. */
export function forkChat(id: string, idx: number): void {
  // Proposals stay with the original: accepted twice, they would do it twice.
  const messages = messagesOf(id)
    .slice(0, idx + 1)
    .map(({ undo: _undo, replies: _replies, choices: _choices, key: _key, ...m }) => (m.ops && !m.opsStatus ? { ...m, opsStatus: 'rejected' as const } : m));
  const from = list.find((c) => c.id === id);
  const next = crypto.randomUUID().slice(0, 8);
  list = [{ id: next, title: from?.title, lead: leadOf(messages), updatedAt: Date.now() }, ...list];
  activeId = next;
  setBody(next, { messages });
  saveList();
}

export function setDraft(id: string, patch: Partial<Draft>): void {
  drafts.set(id, { ...draftOf(id), ...patch });
  saveDrafts();
  changed();
}
/** What has been typed survives closing the app; attached files do not. */
let draftTimer: ReturnType<typeof setTimeout> | null = null;
function saveDrafts() {
  if (!ready) return;
  if (draftTimer) clearTimeout(draftTimer);
  draftTimer = setTimeout(() => {
    draftTimer = null;
    const texts = Object.fromEntries([...drafts].flatMap(([id, d]) => (d.text.trim() ? [[id, d.text]] : [])));
    void store.setKV(DRAFTS_KEY, texts);
  }, 400);
}
/** Text for the composer of the open conversation, from elsewhere in the app. */
export const suggestDraft = (text: string) => {
  const had = draftOf(activeId).text.trim();
  setDraft(activeId, { text: had ? `${had}\n\n${text}` : text });
};
/** Send a one-tap question from elsewhere in the app. */
export const ask = (text: string) => loadChats().then(() => send(activeId, { ...emptyDraft(), text }));

export function patchMessage(id: string, idx: number, patch: Partial<ChatMessage>): void {
  if (patch.opsStatus === 'rejected')
    for (const o of messagesOf(id)[idx]?.ops ?? []) if (o.kind === 'startChange') void declineChange(o.habit); // not raised again soon
  setBody(id, { messages: messagesOf(id).map((m, i) => (i === idx ? { ...m, ...patch } : m)) });
}
/** The page is on screen: replies to the open conversation count as read. */
export function watchChat(): () => void {
  watching++;
  if (activeChat().unread) setInfo(activeId, READ);
  return () => void watching--;
}

// ── Notes the app writes by itself ────────────────────────────────────────
export interface Note {
  /** What it is about; a later note on the same matter replaces this one. */
  key: string;
  content: string;
  choices?: NoteChoice[];
  /** Changes already made, and how to take them back. */
  ops?: ChatMessage['ops'];
  undo?: ChatMessage['undo'];
}
const open = (m: ChatMessage) => !!m.key && !m.chosen && !m.settled;
/** Take the unanswered notes on `keys` back: gone if the user has not seen
 *  them, otherwise marked as settled. Notes that report a change stay. */
function retract(keys: (key: string) => boolean): void {
  const messages = messagesOf(DESK);
  const covered = bodies.get(DESK)?.summarized ?? 0;
  const unseen = messages.length - (deskInfo().news ?? 0);
  let gone = 0;
  const next = messages.flatMap((m, i) => {
    if (!open(m) || m.undo || !keys(m.key!)) return [m];
    if (i >= unseen && i >= covered) return gone++, [];
    return [{ ...m, settled: true, choices: undefined }];
  });
  if (next.every((m, i) => m === messages[i]) && !gone) return;
  setBody(DESK, { messages: next });
  const news = (deskInfo().news ?? 0) - gone;
  if (gone) setInfo(DESK, news > 0 ? { news } : READ);
}
const deskFree = () =>
  new Promise<void>((done) => {
    if (!runs.has(DESK)) return done();
    const off = subscribe(() => !runs.has(DESK) && (off(), done()));
  });
let notes: Promise<void> = Promise.resolve();
const inTurn = (work: () => void): Promise<void> =>
  (notes = notes.catch(() => {}).then(async () => {
    await loadChats();
    await loadBody(DESK);
    await deskFree(); // not into the middle of a reply
    work();
  }));

/** Say something in the assistant's own conversation. Opens nothing. */
export const post = (note: Note): Promise<void> =>
  inTurn(() => {
    if (messagesOf(DESK).some((m) => open(m) && m.key === note.key && m.content === note.content)) return;
    retract((k) => k === note.key);
    const at = nextAt();
    setBody(DESK, {
      messages: [
        ...messagesOf(DESK),
        {
          role: 'assistant', content: note.content, at, key: note.key,
          ...(note.choices?.length ? { choices: note.choices } : {}),
          ...(note.ops?.length ? { ops: note.ops, opsStatus: 'accepted' as const, autoApplied: true } : {}),
          ...(note.undo?.length ? { undo: note.undo } : {}),
        },
      ],
    });
    const seen = watching && activeId === DESK;
    setInfo(DESK, { updatedAt: at, ...(seen ? {} : { unread: true, news: (deskInfo().news ?? 0) + 1 }) });
  });
/** The matter is no longer open: its unanswered note goes. */
export const withdraw = (keys: (key: string) => boolean): Promise<void> => inTurn(() => retract(keys));

/** The user picked an answer to the note written at `at`. */
export async function choose(at: number, c: NoteChoice): Promise<void> {
  const idx = messagesOf(DESK).findIndex((m) => m.at === at && open(m));
  const m = messagesOf(DESK)[idx];
  if (!m) return;
  if (c.ops) {
    const { undo } = await applyChangeSetWithUndo(c.ops);
    patchMessage(DESK, idx, { choices: undefined, chosen: c.label, ops: c.ops, opsStatus: 'accepted', undo });
    await env!.onChange();
    return;
  }
  patchMessage(DESK, idx, { choices: undefined, chosen: c.label });
  if (c.say) send(DESK, { ...emptyDraft(), text: c.say, quotes: [m.content.split('\n').find((l) => l.trim())!.replace(/^#+\s*/, '').slice(0, 200)] });
}

// ── Replies ───────────────────────────────────────────────────────────────
let lastAt = 0;
/** `at` identifies a message (proposals are looked up by it), so no two alike. */
const nextAt = () => (lastAt = Math.max(Date.now(), lastAt + 1));

/** Send what is in `draft`, or queue it behind the reply being written. */
export function send(id: string, draft: Draft): void {
  // Not read from the library yet: writing now would replace what is there.
  if (draftIsEmpty(draft) || !ready || !bodies.has(id)) return;
  if (runs.has(id)) {
    queues.set(id, [...queueOf(id), draft]);
    changed();
    return;
  }
  const { text, images, attachments, quotes, global } = draft;
  const mentions = draft.mentions.filter((m) => text.includes(`@${m.title}`));
  const content = global ? `${env!.t('agent.reflect.global')}\n\n${text.trim()}` : text.trim();
  const m: ChatMessage = {
    role: 'user', content, at: nextAt(),
    ...(images.length ? { images } : {}), ...(attachments.length ? { attachments } : {}),
    ...(quotes.length ? { quotes } : {}), ...(mentions.length ? { mentions } : {}),
  };
  const messages = [...messagesOf(id), m];
  setBody(id, { messages });
  setInfo(id, { updatedAt: m.at!, lead: leadOf(messages) });
  void reply(id, !!global);
}
export const unqueue = (id: string, i: number): Draft | undefined => {
  const q = [...queueOf(id)];
  const [d] = q.splice(i, 1);
  queues.set(id, q);
  changed();
  return d;
};
export const stopReply = (id: string) => runs.get(id)?.abort.abort();

/** What the model gets to read: not failed replies, nor stopped empty ones. */
const forModel = (m: ChatMessage) => !m.error && (m.role === 'user' || !!m.content || !!m.ops);

/** Drop everything after message `idx` (it included when `inclusive`). */
function rewind(id: string, idx: number, inclusive: boolean) {
  const b = bodies.get(id) ?? NO_BODY;
  const messages = b.messages.slice(0, inclusive ? idx : idx + 1);
  // A summary that covers dropped messages would bring them back.
  setBody(id, b.summarized > messages.filter(forModel).length ? { messages, summary: '', summarized: 0 } : { messages });
}
/** Answer the last user message again. */
export function retry(id: string): void {
  if (runs.has(id)) return;
  const idx = messagesOf(id).map((m) => m.role).lastIndexOf('user');
  if (idx < 0) return;
  rewind(id, idx, false);
  void reply(id, false);
}
/** Replace user message `idx` and answer from there. */
export function resend(id: string, idx: number, text: string): void {
  const m = messagesOf(id)[idx];
  if (runs.has(id) || !m) return;
  rewind(id, idx, true);
  send(id, {
    text, images: m.images ?? [], attachments: m.attachments ?? [], quotes: m.quotes ?? [], mentions: m.mentions ?? [],
  });
}

/** Quoted passages and the tasks meant by name, as the model reads them. */
export function withReferences(m: ChatMessage): ChatMessage {
  const parts: string[] = [];
  for (const q of m.quotes ?? []) parts.push(q.split('\n').map((l) => `> ${l}`).join('\n'));
  if (m.content) parts.push(m.content);
  if (m.mentions?.length) parts.push(`（提到的任务：${m.mentions.map((x) => `「${x.title}」id=${x.id}`).join('；')}）`);
  return { ...m, content: parts.join('\n\n') };
}

const DESK_NOTE =
  '\n\n=== 当前对话 ===\n这是「助手」对话。其中不对应用户提问的消息，是 app 根据任务变化或定期查找的外界动态主动写下的；用户引用某条时，针对那一条处理。';

async function reply(id: string, global: boolean): Promise<void> {
  const e = env!;
  const { t, prefs } = e;
  // The service this reply started on finishes it, whatever is picked meanwhile.
  const ai = currentAi();
  const named = ai.run ? undefined : ai.describe();
  const run: Run = { startedAt: Date.now(), text: '', steps: [], abort: new AbortController() };
  runs.set(id, run);
  changed();
  const step = (s: ChatStep) => {
    run.steps = [...run.steps, s];
    changed();
  };
  const finish = (m: Partial<ChatMessage>) => {
    // The conversation may have been deleted meanwhile.
    if (!list.some((c) => c.id === id)) return;
    const at = nextAt();
    setBody(id, {
      messages: [
        ...messagesOf(id),
        { role: 'assistant', content: '', at, ms: at - run.startedAt, ...(run.steps.length ? { steps: run.steps } : {}), ...m },
      ],
    });
    setInfo(id, { updatedAt: at, ...(watching && activeId === id ? {} : { unread: true }) });
  };
  let clean = false;
  try {
    const rules = getRules();
    const ctx = createToolContext({
      rules,
      said: messagesOf(id).flatMap((m) => (m.role === 'user' ? [m.content] : [])),
      tasks: e.tasks, index: e.index, typeOptions: e.typeOptions, statusOptions: e.statusOptions, blocks: e.blocks,
      modules: [...featuresOf(prefs)], moduleLabel: (k) => t(k), stackEvents: e.stackEvents,
      tuning: {
        dailyHours: prefs.stackTuning.dailyHours,
        fallbackEstimateMin: prefs.stackTuning.fallbackEstimateMin,
        versionGapMs: prefs.stackTuning.versionGapMin * 60_000,
        paceDays: prefs.daily.paceDays,
        deviationDays: prefs.daily.deviationDays,
        dayStartHour: prefs.dayStartHour,
      },
      scheduleSlots: prefs.scheduleView.slots, slotLabel: (s) => slotLabelOf(s, t),
    });
    const history = messagesOf(id).filter(forModel);
    let { summary, summarized } = bodies.get(id) ?? NO_BODY;
    if (history.length - summarized > SUMMARY_TRIGGER) {
      try {
        const upTo = history.length - SUMMARY_KEEP;
        summary = await summarizeConversation(ai, summary, history.slice(summarized, upTo).map(withReferences), run.abort.signal);
        summarized = upTo;
        setBody(id, { summary, summarized });
      } catch {
        if (run.abort.signal.aborted) throw new DOMException('Aborted', 'AbortError');
        /* no summary this time: the window below still applies */
      }
    }
    const care = await careNote({ tasks: e.tasks, index: e.index, blocks: e.blocks, prefs, memory: e.memory, now: Date.now() }).catch(() => '');
    const system =
      buildSystemPrompt(e.typeOptions, e.memory, rules) +
      `\n\n${featureNote(featuresOf(prefs), (k) => t(k))}` +
      (prefs.onboarded ? '' : `\n\n${buildOnboardingPrompt()}`) +
      (care && `\n\n${care}`) +
      (id === DESK ? DESK_NOTE : '') +
      (summary.trim() ? `\n\n=== 这段对话更早部分的摘要 ===\n${summary.trim()}` : '');
    const result = await runAgent({
      provider: ai,
      messages: stampMessageTimes([
        { role: 'system', content: system },
        ...history.slice(summarized).slice(-SEND_WINDOW).map(withReferences),
      ]),
      ctx,
      signal: run.abort.signal,
      // A new model call: what it said before calling tools becomes a step.
      onStreamReset: () => {
        if (run.text.trim()) step({ say: run.text.trim() });
        run.text = '';
      },
      onStreamDelta: (d) => {
        run.text += d;
        streamed();
      },
      onTool: (name, args) => {
        if (run.text.trim()) step({ say: run.text.trim() });
        run.text = '';
        step({ tool: name, ...stepDetail(args, e.tasks) });
      },
    });
    const text = result.text.trim();
    const { ops } = result;
    const extra = {
      ...(result.usage ? { tokens: result.usage } : {}),
      ...(result.model ?? named ? { model: result.model ?? named } : {}),
      ...(ctx.replies.length ? { replies: [...ctx.replies] } : {}),
    };
    if (ops.length && global) {
      // The user asked for this one without a review; the card still shows
      // what changed and can take it back.
      const { undo } = await applyChangeSetWithUndo(ops);
      await env!.onChange();
      const done = t('agent.reflect.globalApplied', { n: ops.length });
      finish({ ...extra, content: text ? `${text}\n\n${done}` : done, ops, opsStatus: 'accepted', autoApplied: true, ...(undo.length ? { undo } : {}) });
    } else if (text || ops.length) {
      finish({ ...extra, content: text, ...(ops.length ? { ops, opsStatus: null } : {}) });
    } else {
      finish({ ...extra, error: t('agent.emptyReply') });
    }
    clean = !!(text || ops.length);
    if (speaksReplies()) speak(text);
  } catch (err) {
    finish(run.abort.signal.aborted ? { content: run.text.trim(), stopped: true } : { content: run.text.trim(), error: aiErrorText(t, err) });
  } finally {
    runs.delete(id);
    const [next, ...rest] = queueOf(id);
    if (next && clean) {
      queues.set(id, rest);
      send(id, next);
    } else if (next) {
      // Stopped or failed: what was waiting goes back to the composer.
      queues.delete(id);
      const all = [draftOf(id), next, ...rest];
      setDraft(id, {
        text: all.map((d) => d.text.trim()).filter(Boolean).join('\n\n'),
        images: all.flatMap((d) => d.images), attachments: all.flatMap((d) => d.attachments),
        quotes: all.flatMap((d) => d.quotes), mentions: all.flatMap((d) => d.mentions),
      });
    }
    changed();
  }
}

/** What a tool call was about: a task's title, or the words it was given. */
function stepDetail(args: Record<string, unknown>, tasks: Task[]): { about?: string } {
  const ref = args.taskId ?? args.childRef ?? args.fromRef;
  const own = [args.title, args.query, args.url].find((v) => typeof v === 'string' && v.trim()) as string | undefined;
  const about = own ?? tasks.find((x) => x.id === ref)?.title;
  return about ? { about: about.trim().slice(0, 120) } : {};
}

/** Only for tests: start from nothing. */
export function resetChatsForTest(): void {
  list = startList();
  activeId = FIRST;
  ready = false;
  loading = null;
  for (const m of [bodies, runs, queues, drafts]) m.clear();
}
