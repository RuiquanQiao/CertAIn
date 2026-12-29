import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTaskTreeIndex } from '@/lib/taskTree';
import { applyChangeSetWithUndo, undoChangeSet } from './changeset';
import { buildSystemPrompt } from './loop';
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
    setRules([' 按章节 \n 拆分 ', '', '按章节 拆分', '称呼我为老师']);
    expect(getRules()).toEqual(['按章节 拆分', '称呼我为老师']);
    localStorage.setItem(RULES_KEY, '{oops');
    expect(getRules()).toEqual([]);
  });

  it('stand last in the prompt, over the defaults; without any, no empty section', () => {
    const p = buildSystemPrompt([], '在读 ANU', ['按教材章节拆分']);
    expect(p.indexOf('1. 按教材章节拆分')).toBeGreaterThan(p.indexOf('在读 ANU'));
    expect(p).toContain('用户的要求（优先于以上全部默认做法');
    expect(buildSystemPrompt([], '在读 ANU', [])).not.toContain('=== 用户的要求');
  });

  it('one that is gone by the time of approval is added, not lost, and nothing else is taken away', () => {
    expect(changeRule(['a', 'b'], { old: 'a', text: 'c' })).toEqual(['c', 'b']);
    expect(changeRule(['b'], { old: 'a', text: 'c' })).toEqual(['b', 'c']);
    expect(changeRule(['b'], { old: 'a' })).toEqual(['b']);
    expect(changeRule(['a', 'b'], { old: 'a' })).toEqual(['b']);
  });

  it('proposed in conversation, in force only once approved, and can be taken back', async () => {
    setRules(['每天最多一件事']);
    const c = ctx();
    await executeTool(call({ text: '学习任务按章节拆分' }), c);
    await executeTool(call({ text: '每天最多两件事', replaces: 1 }), c);
    expect(c.ops).toHaveLength(2);
    expect(await executeTool(call({ text: 'x', replaces: 9 }), c)).toContain('错误');
    expect(getRules()).toEqual(['每天最多一件事']);
    const { undo } = await applyChangeSetWithUndo(c.ops);
    expect(getRules()).toEqual(['每天最多两件事', '学习任务按章节拆分']);
    await undoChangeSet(undo);
    expect(getRules()).toEqual(['每天最多一件事']);
  });
});
