import { expect, it } from 'vitest';
import { bubbles, finished } from './bubbles';

it('a paragraph is a message; a list stays with the line before it', () => {
  expect(bubbles('好的。\n\n先做第一题。')).toEqual(['好的。', '先做第一题。']);
  expect(bubbles('两件事：\n\n- 甲\n- 乙\n\n其余不急。')).toEqual(['两件事：\n\n- 甲\n- 乙', '其余不急。']);
  expect(bubbles('  ')).toEqual([]);
});
it('a document is not cut up, nor a long text into a row of messages', () => {
  for (const doc of ['## 安排\n\n正文', '看代码：\n\n```js\na\n\nb\n```', '| a | b |\n|---|---|\n| 1 | 2 |\n\n完']) expect(bubbles(doc)).toEqual([doc]);
  const points = '有三件事：\n\n1. **甲**：今天\n2. **乙**：明天\n3. **丙**：不急\n\n先做甲。';
  expect(bubbles(points)).toEqual([points]);
  const six = Array.from({ length: 6 }, (_, i) => `第 ${i} 段`).join('\n\n');
  expect(bubbles(six)).toEqual([six]);
});
it('while it is written, only finished messages of a long reply are shown', () => {
  const a = '甲'.repeat(300);
  expect(finished('好的。\n\n稍')).toEqual([]);
  expect(finished(a)).toEqual([]);
  expect(finished(`${a}\n\n还没`)).toEqual([a]);
});
