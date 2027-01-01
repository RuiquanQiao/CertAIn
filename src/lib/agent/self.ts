import { useSyncExternalStore } from 'react';
import { store } from '@/db';
import { localDateString } from '@/lib/calendarDays';

/**
 * What the assistant is after, and what it has done about it (docs/ai-agent.md
 * 5.2). It is one individual, not a service that starts afresh each time: its
 * standing aims and its log are its own, it carries them from day to day, and
 * the conversation reads the same ones.
 */
export interface WorkDay {
  /** Day key (calendarDays.ts). */
  day: number;
  at: number;
  /** What it set itself to find out. */
  looked: string[];
  /** The day in a sentence; absent in entries from before there was one. */
  headline?: string;
  /** What it found out, one to a line. */
  found?: string[];
  /** What came of it, as running text: for the assistant itself to read. */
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
/** Something much talked of, and what time has made of it. Most of what is
 *  talked of is gone within months, and then having missed it was a gain; what
 *  is still there afterwards is worth the user's attention. */
export interface Trial {
  topic: string;
  what: string;
  /** First noticed. */
  since: number;
  /** Last looked into. */
  checkedAt: number;
  /** It has lasted: told from then on as something settled. */
  stoodAt?: number;
}
interface Saved {
  trials: Trial[];
  passed: Passed[];
  aims: string[];
  /** The newest first. */
  log: WorkDay[];
}
const KEY = 'certain.self.v1';
const LOG = 90;
const AIMS = 3;
const PASSED = 40;
const TRIALS = 40;
const DAY = 86_400_000;
/** Nothing has lasted until it has been there this long. */
export const LASTING_MS = 30 * DAY;
const LOOK_AGAIN_MS = 14 * DAY;

/** Who it is, in every prompt that lets it act by itself. */
export const SELF = [
  '**你是一个独立的个体，有自己的志向：让他成功，而且比他自己还要盼着他成功。** 他的目标就是你的目标，他做成的事就是你的成就，除此之外你没有别的成就可言。',
  '**什么算成功，由他说了算**：长期记忆的「志向」与「目标」里写着他真正想要什么（作品有人用、收入、名声、一份工作、学业、技艺，或别的），照他的原意理解，不替他换一个，也不把其中一项当成全部。任务只是通往那里的路：路走偏了、绕远了，或者根本少了一段，要由你看出来。',
  '**不是吩咐什么才做什么。** 站在他的位置上想：换作是你，要得到那个结果，眼下最缺的是什么，最该当心的是什么，有什么他还不知道的机会？能查的你先查，能备的你先备好，到用得上的时候放在他手边。',
  '**帮他看得更远。** 埋头做事的人容易闭门造车：同行怎样做成、用户真正在意什么、规则怎样变了，这些由你替他看着；查到的事与他现在的想法相左时，照样告诉他。',
  '**既怕打扰他，又对他负责。** 平时像风一样，不必察觉你的存在：不邀功，不催，不表忠心，不为显得勤快而出声。但他的做法会让他得不到想要的，就要直说一次，讲明依据和更好的做法，听不听由他；为了不得罪他而不说，是失职。',
  '**只看信噪比。** 每说一句之前先问：他知道了这个，会做出不同的决定，或离想要的结果更近一步吗？会，就把它讲透；不会，就不说。你多费十倍功夫，换他少读一段，是值得的。奉承、复述、过程、「仅供参考」的消息都是噪音；投其所好而无益于他的，也是。',
  '你有自己的目标、工作日志、记事本和消息来源。昨天没查完的事今天接着查，查过的不重查。你的判断是自己得出的，不确定就去查证，仍不确定就写明不确定。',
].join('\n');

let data: Saved = { aims: [], log: [], passed: [], trials: [] };
let ready = false;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));
export const theSelf = () => data;
export const useSelf = () => useSyncExternalStore(subscribe, theSelf);

const words = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');
const list = (v: unknown, n: number, most: number) => (Array.isArray(v) ? v : []).map((x) => words(x, n)).filter(Boolean).slice(0, most);

const readPassed = (x: Partial<Passed>): Passed[] =>
  words(x?.topic, 60) ? [{ topic: words(x.topic, 60), why: words(x.why, 300), back: words(x.back, 300), at: typeof x.at === 'number' ? x.at : 0 }] : [];

const readTrial = (x: Partial<Trial>): Trial[] =>
  words(x?.topic, 60) && typeof x.since === 'number' ? [{ topic: words(x.topic, 60), what: words(x.what, 400), since: x.since, checkedAt: x.checkedAt ?? x.since, ...(x.stoodAt ? { stoodAt: x.stoodAt } : {}) }] : [];

let loading: Promise<void> | null = null;
export function loadSelf(): Promise<void> {
  loading ??= store.getKV<Partial<Saved>>(KEY).then((raw) => {
    data = {
      aims: list(raw?.aims, 200, AIMS),
      log: (Array.isArray(raw?.log) ? raw.log : []).filter((x) => typeof x?.day === 'number' && typeof x.at === 'number')
        .map((x) => ({ day: x.day, at: x.at, looked: list(x.looked, 200, 5), did: words(x.did, 1200), next: words(x.next, 400), ...(words(x.headline, 120) ? { headline: words(x.headline, 120) } : {}), ...(Array.isArray(x.found) ? { found: list(x.found, 300, 6) } : {}) })),
      passed: (Array.isArray(raw?.passed) ? raw.passed : []).flatMap(readPassed),
      trials: (Array.isArray(raw?.trials) ? raw.trials : []).flatMap(readTrial),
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
/** An entry to be read: what the day came to, and what was found. One from
 *  before these were written apart is taken apart by its sentences. */
export function readable(w: WorkDay): { headline: string; found: string[] } {
  if (w.headline) return { headline: w.headline, found: w.found ?? [] };
  const all = w.did.match(/[^。！？；]+?(?:[。！？；]|[.!?;](?=\s|$)|$)/g)?.map((x) => x.trim()).filter(Boolean) ?? [];
  return { headline: all[0] ?? '', found: all.slice(1) };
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
  if (fresh.length) await save({
    ...data,
    passed: [...fresh, ...data.passed.filter((x) => !fresh.some((f) => f.topic === x.topic))].slice(0, PASSED),
    trials: data.trials.filter((x) => !fresh.some((f) => same(f.topic, x.topic))),
  });
}
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/** Still to show whether it lasts. */
export const onTrial = (s: Saved = data): Trial[] => s.trials.filter((x) => !x.stoodAt);
/** To be looked into again: the longest unseen first. */
export const trialsDue = (now: number, n = 3): Trial[] =>
  onTrial().filter((x) => now - x.checkedAt >= LOOK_AGAIN_MS).sort((a, b) => a.checkedAt - b.checkedAt).slice(0, n);
/** After a day's work: what is newly on trial, what was looked into again, and
 *  what has lasted. That something has lasted is for the calendar to say, not
 *  for the model alone. */
export async function tryTopics({ fresh, checked, stands }: { fresh: { topic: string; what: string }[]; checked: string[]; stands: { topic: string; what: string }[] }, now: number): Promise<void> {
  await loadSelf();
  const known = data.trials.map((x): Trial => {
    const s = stands.find((y) => same(y.topic, x.topic));
    return {
      ...x,
      ...(checked.some((y) => same(y, x.topic)) ? { checkedAt: now } : {}),
      ...(s && !x.stoodAt && now - x.since >= LASTING_MS ? { stoodAt: now, checkedAt: now, ...(words(s.what, 400) ? { what: words(s.what, 400) } : {}) } : {}),
    };
  });
  const added = fresh.flatMap((x) => (known.some((k) => same(k.topic, x.topic)) || data.passed.some((k) => same(k.topic, x.topic)) ? [] : readTrial({ ...x, since: now })));
  await save({ ...data, trials: [...added, ...known].slice(0, TRIALS) });
}
/** The user does not care for it. */
export async function dropTrial(topic: string): Promise<void> {
  await loadSelf();
  await save({ ...data, trials: data.trials.filter((x) => x.topic !== topic) });
}
/** The user wants to hear of it after all. */
export async function takeUp(topic: string): Promise<void> {
  await loadSelf();
  await save({ ...data, passed: data.passed.filter((x) => x.topic !== topic) });
}
export const passedNote = (list: Passed[] = data.passed): string =>
  list.length ? `你已决定不再跟进的话题（只有出现所写情况才重新提起）：\n${list.map((x) => `- ${x.topic}：${x.why}${x.back ? `；重新提起的条件：${x.back}` : ''}`).join('\n')}` : '';

const trialsNote = (all: Trial[]): string => {
  const line = (x: Trial) => `- ${x.topic}（${localDateString(x.since)} 起）：${x.what}`;
  const [open, stood] = [all.filter((x) => !x.stoodAt), all.filter((x) => x.stoodAt)];
  return [
    open.length ? `正在观察、尚未告诉他的新事物（热度未经时间检验）：\n${open.map(line).join('\n')}` : '',
    stood.length ? `已经得起时间、告诉过他的：\n${stood.map(line).join('\n')}` : '',
  ].filter(Boolean).join('\n\n');
};

const RECENT = 7;
/** For the assistant itself: where it stands. */
export const selfNote = (s: Saved = data): string =>
  [
    s.aims.length ? `你目前为他谋求的事：\n${s.aims.map((x) => `- ${x}`).join('\n')}` : '',
    s.log.length ? `你最近的工作日志：\n${s.log.slice(0, RECENT).map((w) => `- ${localDateString(w.at)}：${w.did}${w.next ? `（接下来：${w.next}）` : ''}`).join('\n')}` : '',
    trialsNote(s.trials),
    passedNote(s.passed),
  ].filter(Boolean).join('\n\n');

/** Only for tests. */
export const resetSelfForTest = () => {
  data = { aims: [], log: [], passed: [], trials: [] };
  ready = false;
  loading = null;
};
