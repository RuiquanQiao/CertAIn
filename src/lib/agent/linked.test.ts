import { beforeEach, describe, expect, it, vi } from 'vitest';
import { kv } from './memory.testdata';
import { canLink, link, linkedAt, linkedNote, loadLinked, lookInFolder, markSurveyed, noteHow, resetLinkedForTest, theLinked, toSurvey, unlink } from './linked';

vi.mock('@/db', () => import('./memory.testdata'));
const NOW = new Date(2026, 5, 10, 12).getTime();
const DAY = 86_400_000;
const asked: string[] = [];
vi.mock('@tauri-apps/api/core', () => ({
  invoke: async (cmd: string, a: { root: string; rel: string }) => {
    asked.push(`${cmd} ${a.rel}`);
    if (a.root.includes('gone')) throw new Error('gone');
    if (cmd === 'folder_read') {
      if (a.rel !== 'kiln/README.md') throw new Error('notReadable');
      return { text: '一座小窑的笔记' };
    }
    const entry = (name: string, dir: boolean, commits: unknown[] = []) => ({ name, dir, at: NOW - DAY, readable: !dir, commits });
    return { entries: a.rel ? [entry('README.md', false)] : [entry('kiln', true, [{ at: NOW - DAY, message: 'glaze tests' }]), entry('notes.md', false)], more: 0, commits: [] };
  },
}));

beforeEach(async () => {
  resetLinkedForTest();
  kv.clear();
  asked.length = 0;
  await loadLinked();
});

describe('folders the assistant may look into', () => {
  it('not a whole drive, nor anything but a full path', () => {
    expect(['D:\\', 'D:', '/', 'works', '', '..\\works'].filter(canLink)).toEqual([]);
    expect(['D:\\works', 'D:/works/', '/home/works'].every(canLink)).toBe(true);
  });
  it('one place is one entry, however it is written', async () => {
    await link('D:\\works\\', { folder: true });
    await link('d:/Works', { folder: true });
    expect(theLinked()).toMatchObject([{ path: 'D:\\works', name: 'works' }]);
    expect(linkedAt('D:/works/')?.name).toBe('works');
    expect((await link('E:\\old\\works', { folder: true })).name).toBe('old/works');
  });
  it('every look is on record, and only looks that came to something', async () => {
    const x = await link('D:\\works', { folder: true });
    expect(await lookInFolder('works', '', NOW)).toContain('kiln/：2026-06-09 改动；最近一次提交 2026-06-09「glaze tests」，近 14 天 1 次');
    expect(await lookInFolder('works', 'kiln\\README.md', NOW + 1)).toContain('一座小窑的笔记');
    expect(await lookInFolder('works', 'kiln/secret.md', NOW + 2)).not.toContain('一座小窑的笔记');
    await lookInFolder('works', 'kiln/README.md', NOW + 3);
    expect(theLinked()[0]!.looks!.map((l) => l.what)).toEqual(['kiln/README.md', 'kiln/secret.md', '']);
    await unlink(x.id);
    expect(await lookInFolder('works')).toContain('错误');
  });
  it('what stands in them is known in every reply, and how to look', async () => {
    const x = await link('D:\\works', { folder: true, what: '陶艺' });
    await noteHow(x.id, '先看 kiln');
    await link('D:\\gone', { folder: true });
    const note = await linkedNote(NOW);
    for (const part of ['陶艺', '先看 kiln', 'glaze tests', '此刻无法读取']) expect(note).toContain(part);
    expect(asked).not.toContain('folder_read kiln/README.md');
  });
  it('looked through once after it is let in', async () => {
    const x = await link('D:\\works', { folder: true });
    expect(toSurvey()?.id).toBe(x.id);
    await markSurveyed(x.id);
    expect(toSurvey()).toBeUndefined();
  });
});
