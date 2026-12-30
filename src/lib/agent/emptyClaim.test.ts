import { describe, expect, it, vi } from 'vitest';
import type { AIProvider } from '@/lib/ai/provider';
import type { ChangeOp } from './changeset';
import { claimsNothing, saysOn } from './emptyClaim';
import { runAgent } from './loop';
import { getMemory } from './memory';
import { createToolContext } from './tools';
import { buildTaskTreeIndex } from '@/lib/taskTree';

vi.mock('@/db', () => import('./memory.testdata'));

const op = { kind: 'remember', text: 'x' } as ChangeOp;

describe('saying it was done without doing it', () => {
  it('is noticed, and only then', () => {
    for (const s of ['只加了一条：「去银行办卡」。', '记下了。以后我只说大事。', '好，已经记下来了。', '我提议开启「计时」。', '在审批卡里同意就生效。', 'I\'ve added one task.']) {
      expect(claimsNothing(s, []), s).toBe(true);
      expect(claimsNothing(s, [op]), s).toBe(false);
    }
    for (const s of ['今天完成了两件事，可以休息了。', '该休息了，现在就去。', '目前一条任务都没有。', '你说的是哪一件？'])
      expect(claimsNothing(s, []), s).toBe(false);
  });

  it('a feature that is off is not said to be on', () => {
    const off = ['课表', '对局与段位', '目标泳道'];
    for (const s of ['课表功能你已经开着，不用再开。', '对局与段位已经开着了，不用我再开。', '我看过目标泳道的开关，它现在是开启状态。', '「课表」本来就在你开着的功能里']) expect(saysOn(s, [], off), s).toBeTruthy();
    for (const s of ['我提议开启「课表」。', '课表还没有开启。', '估时对比已经开着。', '表格已经开着。课表要不要也打开？']) expect(saysOn(s, [], off), s).toBeUndefined();
    expect(saysOn('课表已经开着', [{ kind: 'setModules', add: ['schedule'], reasons: [] }], off)).toBeUndefined();
  });

  it('is sent back once, and the user gets the second answer', async () => {
    const seen: string[] = [];
    const replies = [
      { content: '记下了。', toolCalls: [] },
      { content: '', toolCalls: [{ id: '1', name: 'remember', arguments: { text: '不喜欢被追问细节', section: '脾性与相处方式' } }] },
      { content: '记下了，以后只说大方向。', toolCalls: [] },
    ];
    const provider = { isAvailable: () => true, describe: () => 'fake', chat: async (o: { messages: { content: string }[] }) => (seen.push(o.messages.at(-1)!.content), replies.shift()!) } as unknown as AIProvider;
    const ctx = createToolContext({ tasks: [], index: buildTaskTreeIndex([], []), blocks: [], typeOptions: [], loadJournals: async () => [], loadScheduleLogs: async () => [] });
    const r = await runAgent({ provider, ctx, messages: [{ role: 'user', content: '别老问细节' }] });
    expect(r.ops).toEqual([]);
    expect(getMemory()).toBe('## 脾性与相处方式\n- 不喜欢被追问细节');
    expect(r.text).toBe('记下了，以后只说大方向。');
    expect(seen[1]).toMatch(/没有调用任何写工具/);
  });
});
