import { describe, expect, it, vi } from 'vitest';
import type { AIProvider } from '@/lib/ai/provider';

vi.mock('@/db', () => ({ store: {} }));
const { cut, dropSounds, join, place, stillSaid, tidy, wav } = await import('./voice');
const answering = (text: string) => ({ chat: async () => ({ content: JSON.stringify({ text }) }) }) as unknown as AIProvider;

describe('voice input', () => {
  it('goes in after what is there, and never over what was typed since', () => {
    expect(place('', '寄出包裹', '')).toBe('寄出包裹');
    expect(place('今天：', '寄出包裹', '')).toBe('今天：寄出包裹');
    expect(place('今天：寄出包过，还有', '寄出包裹', '寄出包过')).toBe('今天：寄出包裹，还有');
    expect(place('今天：改过了', '寄出包裹', '寄出包过')).toBeNull();
  });
  it('a long recording is cut where it is quiet, and nothing is lost', () => {
    const loud = new Float32Array(1000 * 60).fill(0.5);
    loud.fill(0, 20_000, 20_200);
    const parts = cut(loud, 1000, 25);
    expect(parts.reduce((n, p) => n + p.length, 0)).toBe(loud.length);
    expect(parts.every((p) => p.length <= 25_000)).toBe(true);
    expect(parts[0]!.length).toBeGreaterThanOrEqual(20_000);
    expect(parts[0]!.length).toBeLessThanOrEqual(20_200);
  });
  it('writes a file the recogniser reads', () => {
    const v = new DataView(wav(new Float32Array([0, 1, -2])).buffer);
    expect([v.byteLength, v.getUint32(24, true), v.getUint32(40, true), v.getInt16(46, true), v.getInt16(48, true)]).toEqual([50, 16_000, 6, 32767, -32767]);
  });
  it('drops sounds and keeps words', () => {
    expect(dropSounds('嗯，洗衣服花了，呃，半个小时。')).toBe('洗衣服花了，半个小时。');
    expect(dropSounds('Um, the umbrella, uh, is here')).toBe('the umbrella, is here');
    expect(dropSounds('额度用完了，金额不对')).toBe('额度用完了，金额不对');
  });
  it('joins pieces as each script does', () => {
    expect(join(['我先去洗衣服', '然后做饭'])).toBe('我先去洗衣服然后做饭');
    expect(join(['first this', 'then that', ''])).toBe('first this then that');
  });
  it('may tidy, not add, answer or cut short', async () => {
    const heard = '那个那个我想把就是说陶艺展的海报今天做完对今天做完';
    expect(await tidy(heard, { ai: answering('我想把陶艺展的海报今天做完。'), names: [] })).toBe('我想把陶艺展的海报今天做完。');
    expect(await tidy(heard, { ai: answering('好。'), names: [] })).toBe(heard);
    expect(await tidy(heard, { ai: answering(`${heard}。建议先列出海报的要素，再选择配色与字体，最后请朋友看一遍，这样更稳妥。`), names: [] })).toBe(heard);
    expect(stillSaid('今天做完', '今天做完。')).toBe(true);
  });
});
