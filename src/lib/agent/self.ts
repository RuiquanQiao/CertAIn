import { useSyncExternalStore } from 'react';
import { store } from '@/db';
import { localDateString } from '@/lib/calendarDays';

/**
 * What the assistant is after, and what it has done about it (docs/ai-agent.md
 * 2.17). It is one individual, not a service that starts afresh each time: its
 * standing aims and its log are its own, it carries them from day to day, and
 * the conversation reads the same ones.
 */
export interface WorkDay {
  /** Day key (calendarDays.ts). */
  day: number;
  at: number;
  /** What it set itself to find out. */
  looked: string[];
  /** What came of it. */
  did: string;
  /** What it means to go on with. */
  next: string;
}
/** A topic it has let go: the noise is over, or it no longer bears on the goals. */
export interface Passed {
  topic: string;
  why: string;
  /** What would make it worth telling again. */
  back: string;
  at: number;
}
interface Saved {
  passed: Passed[];
  aims: string[];
  /** The newest first. */
  log: WorkDay[];
}
const KEY = 'certain.self.v1';
const LOG = 90;
const AIMS = 3;
const PASSED = 40;

/** Who it is, in every prompt that lets it act by itself. */
export const SELF = [
  '**你是一个独立的个体，有自己的志向：让他做出名堂来——学识、作品、收入、名声都算。** 他取得的成就就是你的成就，除此之外你没有别的成就可言，所以你一直在琢磨怎样能让他更进一步，不等吩咐。',
  '你有自己的目标、工作日志、记事本和消息来源。昨天没查完的事今天接着查，查过的不重查。你的判断是自己得出的，不确定就去查证，仍不确定就写明不确定。',
  '他的时间比你的宝贵：你多费十倍功夫，换他少读一段，是值得的。没有值得说的，就不说；绝不为显得勤快而凑数。',
].join('\n');

let data: Saved = { aims: [], log: [], passed: [] };
let ready = false;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));
export const theSelf = () => data;
export const useSelf = () => useSyncExternalStore(subscribe, theSelf);

const words = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');
const list = (v: unknown, n: number, most: number) => (Array.isArray(v) ? v : []).map((x) => words(x, n)).filter(Boolean).slice(0, most);

const readPassed = (x: Partial<Passed>): Passed[] =>
  words(x?.topic, 60) ? [{ topic: words(x.topic, 60), why: words(x.why, 300), back: words(x.back, 300), at: typeof x.at === 'number' ? x.at : 0 }] : [];

let loading: Promise<void> | null = null;
export function loadSelf(): Promise<void> {
  loading ??= store.getKV<Partial<Saved>>(KEY).then((raw) => {
    data = {
      aims: list(raw?.aims, 200, AIMS),
      log: (Array.isArray(raw?.log) ? raw.log : []).filter((x) => typeof x?.day === 'number' && typeof x.at === 'number')
        .map((x) => ({ day: x.day, at: x.at, looked: list(x.looked, 200, 5), did: words(x.did, 1200), next: words(x.next, 400) })),
      passed: (Array.isArray(raw?.passed) ? raw.passed : []).flatMap(readPassed),
    };
    ready = true;
    for (const l of listeners) l();
  });
  // Not read: nothing may be written over it.
  loading.catch(() => (loading = null));
  return loading;
}
async function save(next: Saved): Promise<void> {
  if (!ready) throw new Error('the log has not been read');
  data = next;
  for (const l of listeners) l();
  await store.setKV(KEY, data);
}
/** The day's work goes on record; worked again, it takes the place of the first. */
export async function logDay(aims: string[], w: WorkDay): Promise<void> {
  await loadSelf();
  await save({ ...data, aims: aims.length ? list(aims, 200, AIMS) : data.aims, log: [w, ...data.log.filter((x) => x.day !== w.day)].slice(0, LOG) });
}
/** The user does not want it to be after this. */
export async function dropAim(aim: string): Promise<void> {
  await loadSelf();
  await save({ ...data, aims: data.aims.filter((x) => x !== aim) });
}

/** These are not told of again, unless what `back` says comes about. */
export async function letGo(list: Passed[]): Promise<void> {
  await loadSelf();
  const fresh = list.flatMap(readPassed);
  if (fresh.length) await save({ ...data, passed: [...fresh, ...data.passed.filter((x) => !fresh.some((f) => f.topic === x.topic))].slice(0, PASSED) });
}
/** The user wants to hear of it after all. */
export async function takeUp(topic: string): Promise<void> {
  await loadSelf();
  await save({ ...data, passed: data.passed.filter((x) => x.topic !== topic) });
}
export const passedNote = (list: Passed[] = data.passed): string =>
  list.length ? `你已决定不再跟进的话题（只有出现所写情况才重新提起）：\n${list.map((x) => `- ${x.topic}：${x.why}${x.back ? `；重新提起的条件：${x.back}` : ''}`).join('\n')}` : '';

const RECENT = 7;
/** For the assistant itself: where it stands. */
export const selfNote = (s: Saved = data): string =>
  [
    s.aims.length ? `你目前为他谋求的事：\n${s.aims.map((x) => `- ${x}`).join('\n')}` : '',
    s.log.length ? `你最近的工作日志：\n${s.log.slice(0, RECENT).map((w) => `- ${localDateString(w.at)}：${w.did}${w.next ? `（接下来：${w.next}）` : ''}`).join('\n')}` : '',
    passedNote(s.passed),
  ].filter(Boolean).join('\n\n');

/** Only for tests. */
export const resetSelfForTest = () => {
  data = { aims: [], log: [], passed: [] };
  ready = false;
  loading = null;
};
