import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AIProvider, ChatMessage } from '@/lib/ai/provider';
import type { Task } from '@/types/domain';
import { kv } from './memory.testdata';
import { hear, loadHeard, resetHeardForTest, standingOf, theHeard } from './heard';
import { resetLearnedForTest, review } from './learn';
import { theNotes } from './notebook';
import { readPassed } from './inbox';

vi.mock('@/db', () => import('./memory.testdata'));
const NOW = 1_800_000_000_000;
const task = (id: string, title: string): Task => ({ id, title, status: 'todo', createdAt: 0, updatedAt: 0 });

beforeEach(() => {
  resetHeardForTest();
  resetLearnedForTest();
  kv.clear();
});

describe('everything said has a place', () => {
  const list: ChatMessage[] = [
    { role: 'user', content: '秋天前想办一次展览。另外烤箱要换，还有，以后别叫我老师。', at: NOW },
    { role: 'assistant', content: '好。', at: NOW + 1, ops: [{ kind: 'createTask', tempId: 'n', title: '选定烤箱' }], opsStatus: null },
  ];
  const answer = { heard: [
    { text: '秋天前办一次展览', said: '秋天前想办一次展览', to: 'T1' },
    { text: '更换烤箱', said: '烤箱要换', to: 'P1' },
    { text: '不称呼老师', said: '以后别叫我老师', to: null },
    { text: '编造的一件事', said: '我要去旅行', to: 'T1' },
  ], changes: [] };
  it('what has none goes into the notebook; what was not said is left out', async () => {
    let seen = '';
    const ai = { chat: async ({ messages: m }: { messages: ChatMessage[] }) => ((seen = m.map((x) => x.content).join('\n')), { content: JSON.stringify(answer) }) } as unknown as AIProvider;
    await review(ai, list, [task('show', '办一次小型展览')]);
    expect(seen).toContain('T1 任务：办一次小型展览');
    expect(seen).toContain('P1 你的提议（等他确认）');
    await loadHeard();
    expect(theHeard().map((x) => [x.text, x.to.kind])).toEqual([['不称呼老师', 'note'], ['更换烤箱', 'proposal'], ['秋天前办一次展览', 'task']]);
    expect(theNotes().map((x) => x.text)).toContain('不称呼老师');
    expect(theHeard()[2]!.to).toEqual({ kind: 'task', id: 'show' });
  });
  it('a proposal is followed to what became of it', () => {
    const x = { id: 'x', at: NOW, text: '', said: '', to: { kind: 'proposal' as const, at: NOW + 1 } };
    const on = (m: Partial<ChatMessage>) => standingOf(x, { tasks: new Set(['oven']), notes: new Set(), messages: [{ ...list[1]!, ...m }] }).kind;
    expect(on({})).toBe('waiting');
    expect(on({ opsStatus: 'rejected' })).toBe('declined');
    expect(standingOf(x, { tasks: new Set(['oven']), notes: new Set(), messages: [{ ...list[1]!, opsStatus: 'accepted', createdIds: ['oven'] }] })).toEqual({ kind: 'task', id: 'oven' });
  });
  it('two matters on one task stay two; the same one said again is one', async () => {
    const at = (text: string) => ({ at: NOW, text, said: text, to: { kind: 'task' as const, id: 'show' } });
    await hear([at('甲'), at('乙')]);
    await hear([at('甲')]);
    expect(theHeard().map((x) => x.text)).toEqual(['甲', '乙']);
  });
});

it('what another tool hands on says who it is from', () => {
  expect(readPassed('1.md', '\uFEFFvia: 听写工具\r\n\r\n第一段\n\n第二段\n')).toEqual({ name: '1.md', via: '听写工具', text: '第一段\n\n第二段' });
  expect(readPassed('1.md', '只有内容')).toEqual({ name: '1.md', via: '', text: '只有内容' });
  expect(readPassed('1.md', 'via: 甲\n')).toBeNull();
});
