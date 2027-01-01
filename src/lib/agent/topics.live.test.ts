import { expect, it, vi } from 'vitest';
import type { ChatMessage } from '@/lib/ai/provider';
import { liveProvider } from './liveProvider.testdata';
import { indexTalk, type Topic } from './topics';

const kv = vi.hoisted(() => new Map<string, unknown>());
vi.mock('@/db', () => ({ store: { getKV: async (k: string) => kv.get(k), setKV: async (k: string, v: unknown) => void kv.set(k, v) } }));

/** Skipped unless `LIVE_AI=1`. */
it.runIf(process.env.LIVE_AI === '1')('a talk over days becomes contents one can find things by, live', async () => {
  const day = 86_400_000;
  const t0 = Date.now() - 10 * day;
  const talk = (at: number, ...lines: string[]): ChatMessage[] => lines.map((content, i) => ({ role: i % 2 ? 'assistant' : 'user', content, at: at + i * 1000 }));
  const a = talk(t0, '我想秋天前办一次陶器展，场地还没着落。另外面包店的活太占时间了，想换成只上半天。', '场地可以先问社区活动中心。半天班的事，可以在月底排班前提。', '好。活动中心我明天去问。', '好的。', '谢谢你啊', '不客气。');
  const b = talk(t0 + 6 * day, '活动中心答应了，九月第二周免费给我用三天！', '太好了，接下来是定展品数量。', '先定二十件吧，釉色全用青灰。对了，我还想学拍产品照片，手机行不行？', '手机足够，关键是光线。');
  await indexTalk(liveProvider(), a, t0 + day);
  await indexTalk(liveProvider(), [...a, ...b], Date.now());
  const { topics } = kv.get('certain.topics.v1') as { topics: Topic[] };
  console.log(JSON.stringify(topics.map((x) => [x.title, x.points.map((p) => p.text)]), null, 1));
  const show = topics.filter((x) => /展/.test(x.title));
  expect(show).toHaveLength(1);
  expect(new Set(show[0]!.points.map((p) => Math.floor((p.at - t0) / day))).size).toBe(2);
  expect(topics.length).toBeGreaterThanOrEqual(3);
  expect(topics.length).toBeLessThanOrEqual(4);
  expect(topics.flatMap((x) => x.points).length).toBeLessThanOrEqual(8);
}, 180_000);
