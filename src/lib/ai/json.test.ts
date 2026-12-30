import { expect, it, vi } from 'vitest';
import { askJson, readJson } from './json';

it('reads the object out of what stands around it', () => {
  expect(readJson('好的：\n```json\n{"a":"含 } 与 \\" 的文字","b":{"c":1}}\n```\n如需调整（{说明}）请告知')).toEqual({ a: '含 } 与 " 的文字', b: { c: 1 } });
  // A second version does not spoil the first; a second part is added to it.
  expect(readJson('{"aims":["一"],"look":[]}\n{"aims":["二"]}')).toEqual({ aims: ['一'], look: [] });
  expect(readJson('{"aims":["一"]}\n{"look":["二"]}')).toEqual({ aims: ['一'], look: ['二'] });
  expect(readJson('按 {目标} 整理：{"a":1}')).toEqual({ a: 1 });
  expect(() => readJson('没有对象')).toThrow();
  expect(() => readJson('{"a":"没有写完')).toThrow();
  expect(() => readJson('{"a":"他说"可以"。"}')).toThrow();
  // A piece from inside a broken one is not the answer.
  expect(() => readJson('{"a":"他说"可以"。","stories":[{"title":"x"}]}')).toThrow();
});

it('asks once more for what cannot be read, and only once', async () => {
  const chat = vi.fn(async () => ({ content: '{"a":"他说"可以"。"}', toolCalls: [] }));
  const provider = { chat } as never;
  chat.mockResolvedValueOnce({ content: '{"a":"他说"可以"。"}', toolCalls: [] }).mockResolvedValueOnce({ content: '{"a":"他说\\"可以\\"。"}', toolCalls: [] });
  expect(await askJson(provider, [{ role: 'user', content: 'x' }])).toEqual({ a: '他说"可以"。' });
  expect(chat).toHaveBeenCalledTimes(2);
  await expect(askJson(provider, [{ role: 'user', content: 'x' }])).rejects.toThrow();
  expect(chat).toHaveBeenCalledTimes(4);
});
