import { useSyncExternalStore } from 'react';
import { store } from '@/db';
import type { AIProvider, ChatMessage } from '@/lib/ai/provider';
import { askJson } from '@/lib/ai/json';
import { localDateString } from '@/lib/calendarDays';
import type { Task } from '@/types/domain';
import { addNote, theNotes } from './notebook';
import { describeOp, makeRefTitleResolver } from './changeset';
import { hear, type Heard, type Landed } from './heard';
import { MEMORY_SECTIONS, factsOf, getMemory, setMemory, withFact } from './memory';

/**
 * Keeping what is known of the user true (docs/ai-agent.md 4.1).
 *
 * The assistant changes the long-term memory by itself, and every change goes on
 * record with what the user said, so that each can be looked at and taken back.
 * Noticing something in the middle of a reply is left to chance, so once a
 * conversation has come to rest it is read again for this alone (`review`), from
 * where the last reading ended: closed or offline meanwhile, nothing is skipped.
 */
export interface Learned {
  id: string;
  at: number;
  /** What it said before; without it, the fact is new. */
  was?: string;
  /** What it says now; without it, the fact is gone. */
  now?: string;
  section?: string;
  /** The user's own words it rests on. */
  said?: string;
}
interface Saved {
  log: Learned[];
  /** What was said up to here has been read. */
  readTo?: number;
}
const KEY = 'certain.learned.v1';
const LOG = 200;
/** How many messages are read at a time, and how far back the first time. */
const BATCH = 40;
const FIRST_MS = 30 * 86_400_000;
/** The conversation has come to rest, or this much has been said. */
const REST_MS = 3 * 60_000;
const PLENTY = 12;

let data: Saved = { log: [] };
let ready = false;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));
export const theLearned = () => data.log;
export const useLearned = () => useSyncExternalStore(subscribe, theLearned);

const words = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');
let loading: Promise<void> | null = null;
export function loadLearned(): Promise<void> {
  loading ??= store.getKV<Partial<Saved>>(KEY).then((raw) => {
    const log = (Array.isArray(raw?.log) ? raw.log : []).filter((x) => x && typeof x.id === 'string' && typeof x.at === 'number' && (typeof x.was === 'string' || typeof x.now === 'string'));
    data = { log, ...(typeof raw?.readTo === 'number' ? { readTo: raw.readTo } : {}) };
    ready = true;
    for (const l of listeners) l();
  });
  // Not read: nothing may be written over it.
  loading.catch(() => (loading = null));
  return loading;
}
async function save(next: Saved): Promise<void> {
  if (!ready) throw new Error('what was learned has not been read');
  data = { ...next, log: next.log.slice(0, LOG) };
  for (const l of listeners) l();
  await store.setKV(KEY, data);
}

export interface Change { was?: string; now?: string; section?: string; said?: string }
/** Make these changes and put them on record. Those that change nothing, or
 *  whose fact the user has meanwhile rewritten, are left out. */
export async function learn(changes: Change[], at = Date.now()): Promise<Learned[]> {
  await loadLearned();
  const done: Learned[] = [];
  let memory = getMemory();
  for (const c of changes) {
    const next = withFact(memory, c);
    if (next === null || next === memory) continue;
    memory = next;
    done.push({ id: crypto.randomUUID().slice(0, 8), at, ...Object.fromEntries(Object.entries(c).filter(([, v]) => v)) });
  }
  if (!done.length) return done;
  setMemory(memory);
  await save({ ...data, log: [...done.reverse(), ...data.log] });
  return done;
}
/** Put it back as it was. False when the fact has changed again since. */
export async function unlearn(id: string): Promise<boolean> {
  await loadLearned();
  const x = data.log.find((l) => l.id === id);
  if (!x) return false;
  const next = withFact(getMemory(), { was: x.now, now: x.was, section: x.section });
  if (next === null) return false;
  setMemory(next);
  await save({ ...data, log: data.log.filter((l) => l !== x) });
  return true;
}

/** What has been said since the last reading, when it is time to read it. */
export function toReview(all: ChatMessage[], now: number, readTo = data.readTo): ChatMessage[] {
  const from = readTo ?? now - FIRST_MS;
  const fresh = all.filter((m) => (m.at ?? 0) > from && !m.error);
  const said = fresh.filter((m) => m.role === 'user' || m.chosen);
  if (!said.length || (said.length < PLENTY && now - (fresh.at(-1)!.at ?? 0) < REST_MS)) return [];
  return fresh.slice(0, BATCH);
}

const flat = (s: string) => s.replace(/[\s\p{P}]+/gu, '').toLowerCase();
const saidIn = (list: ChatMessage[]) => list.map((m) => (m.role === 'user' ? [m.content, ...(m.quotes ?? [])].join('\n') : (m.chosen ?? ''))).join('\n');

/** What the answer comes to: only what rests on the user's own words, or takes
 *  away a fact that is there twice. */
export function readChanges(raw: unknown, facts: { text: string; section?: string }[], said: string): Change[] {
  const ground = flat(said);
  const gone = new Set<number>();
  return (Array.isArray(raw) ? raw : []).flatMap((x: Record<string, unknown> | null): Change[] => {
    const n = Number(x?.n) - 1;
    const old = Number.isInteger(n) ? facts[n] : undefined;
    if (x?.n !== undefined && x.n !== null && (!old || gone.has(n))) return [];
    const now = words(x?.text, 200) || undefined;
    if (!old && !now) return [];
    const quote = words(x?.said, 200);
    const twice = Number(x?.same) - 1;
    const double = !!old && !now && twice !== n && !!facts[twice] && !gone.has(twice);
    if (!double && (!flat(quote) || !ground.includes(flat(quote)))) return [];
    if (old) gone.add(n);
    const section = MEMORY_SECTIONS.find((s) => s === x?.section) ?? old?.section;
    return [{ was: old?.text, now, section, said: double ? undefined : quote }];
  });
}

/** Where a matter may have gone, by the mark the model knows it by. */
function places(list: ChatMessage[], tasks: Task[]): { lines: string[]; at: Map<string, Landed> } {
  const at = new Map<string, Landed>([['known', { kind: 'known' }], ['said', { kind: 'said' }]]);
  const lines: string[] = [];
  const add = (mark: string, to: Landed, words: string) => (at.set(mark, to), lines.push(`${mark} ${words}`));
  const titles = new Map(tasks.map((t) => [t.id, t.title] as const));
  const open = tasks.filter((t) => t.status !== 'archived' && t.status !== 'done').sort((a, b) => b.createdAt - a.createdAt);
  open.slice(0, 150).forEach((t, i) => add(`T${i + 1}`, { kind: 'task', id: t.id }, `任务：${t.title}`));
  theNotes().filter((e) => !e.doneAt).slice(-60).forEach((e, i) => add(`N${i + 1}`, { kind: 'note', id: e.id }, `你的记事：${e.text}`));
  list.filter((m) => m.ops?.length && m.at !== undefined && !(m.autoApplied && m.key)).forEach((m, i) => {
    const titleOf = makeRefTitleResolver(m.ops!, (id) => titles.get(id));
    add(`P${i + 1}`, { kind: 'proposal', at: m.at! }, `你的提议${m.opsStatus === 'accepted' ? '（他已同意）' : m.opsStatus ? '（他未采纳）' : '（等他确认）'}：${m.ops!.slice(0, 30).map((o) => describeOp(o, titleOf).text).join('；').slice(0, 1500)}`);
  });
  return { lines, at };
}
/** What he said that is to be acted on, each resting on his own words. */
export function readHeard(raw: unknown, at: ReadonlyMap<string, Landed>, list: ChatMessage[]): { text: string; said: string; at: number; to?: Landed }[] {
  return (Array.isArray(raw) ? raw : []).flatMap((x: Record<string, unknown> | null) => {
    const text = words(x?.text, 160);
    const said = words(x?.said, 200);
    const m = flat(said) ? list.find((y) => flat(saidIn([y])).includes(flat(said))) : undefined;
    if (!text || !m) return [];
    return [{ text, said, at: m.at!, to: at.get(String(x?.to ?? '')) }];
  });
}

const HOW = [
  '你是用户的私人助手。你们的一段对话刚告一段落，现在只做一件事：核对你对他的认识是否仍然准确、完整，把需要改动的列出来。这份认识每次对话都会带给你，写错或过时，你就会一直误解他。',
  '',
  '**该记的**：他最终想得到什么、为什么（志向）；处境；眼前的目标；能力与基础；作息与节奏；怎样相处他才舒服、他对你的期望；正在办的事及其结果；哪些事由别的应用管理。顺带一提的、用比喻说的也算，照他的原意写。',
  '**不记的**：一次性的琐事和单个任务的细节（任务库里有）；一时的情绪；你的猜测、评语、诊断；密码、证件号、账号；他人的隐私；他引述别人的话、贴进来的资料、假设和玩笑。',
  '**改动的方式**：',
  '- 与现有某条说的是同一件事，而情况变了、说得更准了、办妥了：改写那一条（n + text），不要另加一条互相矛盾的。',
  '- 现有某条已不成立又没有新的说法：删除（只写 n，text 留空）。两条重复：删除其中一条，并用 same 写明与第几条重复。',
  '- 现有的都没有提到：新增（不写 n）。',
  '- 只是换个说法、没有新内容的，不改。**没有需要改的，就回答空列表，这很常见。**',
  '- 他这次只说了一部分，不等于其余的不成立：没有被他否定的条目一律保留。改写时保留原条目里仍然成立的内容。',
  '- 会过去的事写明日期，用绝对日期，不写「明天」「最近」。',
  '- 每条一句话，写具体，不超过 80 字；省略主语「他」，提到你自己时写「助手」，不用「我」「你」；用这份认识现有的语言；还没有内容时用他说话的语言。',
  `- said：依据，从他自己的话里逐字摘一小段；摘不出来就不要改。section 从这几节里选：${MEMORY_SECTIONS.join('、')}。`,
  '',
  '**另外，核对他交代的事有没有落到实处**（heard）。把他这次说的、需要有下文的事逐件列出：要你做的、他想做或打算做的、要你今后留意的。',
  '- 一件不漏：顺带一提的、夹在长段话里的都算。同一件事只列一次；他为此说明的理由不单列。闲聊、感受、只是回答你的问题，不列。',
  '- text：这件事是什么，一句话，用他说话的语言，写到日后一看就懂。said：他的原话，逐字摘一小段。',
  '- to：它现在落在哪里。从「可能的落点」里选编号，须确实说的是这件事；已在你对他的认识里（或这次正要写进去）且不需要再做什么的，写 known；你当场已经答完、做完的，写 said；**哪里都没有的写 null**，应用会记进你的记事本，以免遗漏。没有这样的事就回答空列表。',
  '',
  '只输出 JSON：{"heard":[{"text":"想在秋天前办一次展览","said":"他的原话","to":"T3"},{"text":"……","said":"他的原话","to":null}],"changes":[{"n":3,"text":"改写后的内容","section":"目标","said":"他的原话"},{"text":"新增的内容","section":"志向","said":"他的原话"},{"n":5,"text":"","said":"他的原话"},{"n":6,"text":"","same":2}]}',
].join('\n');

/** Read what was said and bring the memory up to date. Throws when there was no
 *  answer: the same messages are then read again next time. */
export async function review(provider: AIProvider, list: ChatMessage[], tasks: Task[] = []): Promise<Learned[]> {
  await loadLearned();
  const last = list.at(-1)?.at;
  if (last === undefined) return [];
  const facts = factsOf(getMemory());
  const line = (m: ChatMessage) => {
    const day = localDateString(m.at!);
    if (m.role === 'user') return `[${day}] 他：${[...(m.quotes ?? []).map((q) => `（引用：${q.slice(0, 200)}）`), m.content.slice(0, 16_000)].join('')}`;
    return `[${day}] 你：${m.content.slice(0, 300)}${m.chosen ? `\n[${day}] 他选择了：${m.chosen}` : ''}`;
  };
  let section: string | undefined;
  const known = facts.map((f, i) => {
    const head = f.section !== section ? `${f.section ?? '（未归类）'}：\n` : '';
    section = f.section;
    return `${head}${i + 1}. ${f.text}`;
  });
  const landed = places(list, tasks);
  const r = await askJson(provider, [
    { role: 'system', content: HOW },
    { role: 'user', content: `=== 你现在对他的认识 ===\n${known.join('\n') || '（空）'}\n\n=== 可能的落点 ===\n${landed.lines.join('\n') || '（空）'}\n\n=== 刚才的对话 ===\n${list.map(line).join('\n')}` },
  ]);
  if (!Array.isArray(r.changes)) throw new Error('no list of changes');
  const done = await learn(readChanges(r.changes, facts, saidIn(list)));
  const heard: Omit<Heard, 'id'>[] = [];
  for (const h of readHeard(r.heard, landed.at, list)) {
    // Found nowhere: written down here, so that it is not lost.
    const note = h.to ? undefined : await addNote({ text: h.text });
    heard.push({ at: h.at, text: h.text, said: h.said, to: h.to ?? { kind: 'note', id: note!.id } });
  }
  await hear(heard);
  await save({ ...data, readTo: last });
  return done;
}

/** Only for tests. */
export const resetLearnedForTest = () => {
  data = { log: [] };
  ready = false;
  loading = null;
};
