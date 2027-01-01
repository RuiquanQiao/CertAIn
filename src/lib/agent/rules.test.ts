import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTaskTreeIndex } from '@/lib/taskTree';
import { applyChangeSetWithUndo, undoChangeSet } from './changeset';
import type { AIProvider, ChatMessage } from '@/lib/ai/provider';
import type { ChangeOp } from './changeset';
import { chapterNames, copiesContents } from './contentsPage';
import { buildSystemPrompt, runAgent } from './loop';
import { RULES_KEY, changeRule, getRules, setRules } from './rules';
import { createToolContext, executeTool } from './tools';

const ctx = () => createToolContext({ tasks: [], index: buildTaskTreeIndex([], []), typeOptions: [], rules: getRules() });
const call = (args: Record<string, unknown>) => ({ id: '1', name: 'update_rule', arguments: args });
beforeEach(() => {
  const m = new Map<string, string>();
  const localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  vi.stubGlobal('localStorage', localStorage);
  vi.stubGlobal('window', Object.assign(new EventTarget(), { localStorage }));
});

describe("the user's own requirements", () => {
  it('blanks, repeats and broken storage never reach the prompt', () => {
    setRules([' 按章节 \n 拆分 ', '', '按章节 拆分', '称呼我为老师'].map((text) => ({ text })));
    expect(getRules()).toEqual([{ text: '按章节 拆分' }, { text: '称呼我为老师' }]);
    localStorage.setItem(RULES_KEY, '{oops');
    expect(getRules()).toEqual([]);
  });

  it('stand last in the prompt, over the defaults; without any, no empty section', () => {
    const p = buildSystemPrompt([], '在读硕士', [{ text: '按教材章节拆分', over: 'results', since: new Date(2026, 11, 30).getTime() }]);
    expect(p).toContain('2026-12-30 起；劝过');
    expect(p.indexOf('1. 按教材章节拆分')).toBeGreaterThan(p.indexOf('在读硕士'));
    expect(p).toContain('用户的要求（优先于以上全部默认做法');
    expect(buildSystemPrompt([], '在读硕士', [])).not.toContain('=== 用户的要求');
  });

  it('one that is gone by the time of approval is added, not lost, and nothing else is taken away', () => {
    const r = (...t: string[]) => t.map((text) => ({ text }));
    expect(changeRule(r('a', 'b'), { old: 'a', text: 'c' }, 9)).toEqual([{ text: 'c', at: 9 }, { text: 'b' }]);
    expect(changeRule(r('b'), { old: 'a', text: 'c' }, 9)).toEqual([{ text: 'b' }, { text: 'c', at: 9 }]);
    expect(changeRule(r('b'), { old: 'a' }, 9)).toEqual(r('b'));
    expect(changeRule(r('a', 'b'), { old: 'a' }, 9)).toEqual(r('b'));
    // Reworded: still the same choice, made when it was made.
    expect(changeRule([{ text: 'a', over: 'three', since: 1 }], { old: 'a', text: 'b', over: 'three' }, 9)).toMatchObject([{ text: 'b', over: 'three', since: 1 }]);
  });

  it('proposed in conversation, in force only once approved, and can be taken back', async () => {
    setRules([{ text: '每天最多一件事' }]);
    const c = ctx();
    await executeTool(call({ text: '学习任务按章节拆分', over: 'results' }), c);
    await executeTool(call({ text: '每天最多两件事', replaces: 1 }), c);
    expect(c.ops).toHaveLength(2);
    expect(await executeTool(call({ text: 'x', replaces: 9 }), c)).toContain('错误');
    expect(getRules()).toEqual([{ text: '每天最多一件事' }]);
    const { undo } = await applyChangeSetWithUndo(c.ops);
    expect(getRules()).toMatchObject([{ text: '每天最多两件事' }, { text: '学习任务按章节拆分', over: 'results', since: expect.any(Number) }]);
    await undoChangeSet(undo);
    expect(getRules()).toEqual([{ text: '每天最多一件事' }]);
  });

  it('a long title is sent back once, and put right on the same line of the card', async () => {
    const c = ctx();
    const make = (title: string, ref: string) => executeTool({ id: '1', name: 'create_task', arguments: { deadlineIso: '2030-01-31', title, ref } }, c);
    expect(await make('补完第一周的课', 'a')).not.toContain('过长');
    expect(await make('Submit the operating systems report', 'b')).not.toContain('过长');
    expect(await make('第2章：读完并手推感知机收敛性定理的证明', 'c')).toContain('过长');
    await executeTool({ id: '2', name: 'update_task', arguments: { taskId: 'c', title: '补完感知机', doneWhen: '能推出收敛性' } }, c);
    expect(c.ops).toHaveLength(3);
    expect(c.ops[2]).toMatchObject({ kind: 'createTask', title: '补完感知机', doneWhen: '能推出收敛性' });
  });

  it('a contents page turned into tasks is redone once before the user sees it, unless he chose that', async () => {
    const book = '我要学这本书：第1章 概论、第2章 感知机、第3章 k近邻法、第4章 朴素贝叶斯。';
    const asked: ChatMessage[] = [{ role: 'user', content: book }];
    const make = (...titles: string[]) => titles.map((title, i): ChangeOp => ({ kind: 'createTask', tempId: `t${i}`, title }));
    expect(chapterNames(book)).toEqual(['概论', '感知机', 'k近邻', '朴素贝叶斯']);
    expect(copiesContents(make('学完这本书', '第1章 概论', '第2章 感知机', '第3章 k 近邻法'), asked, [])).toBe(true);
    expect(copiesContents(make('读完概论', '学完感知机', '拿下 k近邻'), asked, [])).toBe(true);
    expect(copiesContents(make('啃完概论和感知机', '做完后两章习题', '学完这本书'), asked, [])).toBe(false);
    expect(copiesContents(make('第1章', '第2章', '第3章'), asked, [{ text: '一章一个', over: 'results' }])).toBe(false);

    const c = ctx();
    const replies = [['第1章 概论', '第2章 感知机', '第3章 k近邻法'], ['啃完前两章']];
    const provider = {
      run: async (o: { messages: ChatMessage[]; callTool: (c: unknown) => Promise<string> }) => {
        for (const title of replies[o.messages.length > 1 ? 1 : 0]!) await o.callTool({ id: title, name: 'create_task', arguments: { deadlineIso: '2030-01-31', title } });
        return { text: String(o.messages.length) };
      },
    } as unknown as AIProvider;
    const r = await runAgent({ provider, messages: asked, ctx: c });
    expect(r.ops).toMatchObject([{ title: '啃完前两章' }]);
  });
});
