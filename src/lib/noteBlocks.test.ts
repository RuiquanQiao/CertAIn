import { describe, expect, it } from 'vitest';
import {
  parseBlocks,
  parseEditableMarker,
  pasteIntoBlock,
  serializeBlocks,
  type Block,
} from './noteBlocks';

/** Blocks minus their transient ids — what actually has to round-trip. */
function shape(blocks: Block[]): Array<{ text: string; indent: number }> {
  return blocks.map((b) => ({ text: b.text, indent: b.indent }));
}

/** parse → serialize → parse must land on the same blocks. This is the whole
 *  contract: what you see on screen survives a reload. */
function roundTrip(md: string) {
  const once = parseBlocks(md);
  const again = parseBlocks(serializeBlocks(once));
  expect(shape(again)).toEqual(shape(once));
  return once;
}

function blocks(...texts: string[]): Block[] {
  return texts.map((text, i) => ({ id: `b${i}`, text, indent: 0 }));
}

describe('soft line breaks (Shift+Enter)', () => {
  it('keeps a multi-line quote in ONE block across a save/reload', () => {
    // The bug this suite exists for: the editor showed one quote, the reload
    // showed a quote plus two orphan paragraphs.
    const md = serializeBlocks(blocks('> 第一行\n第二行\n第三行'));
    const back = parseBlocks(md);
    expect(shape(back)).toEqual([{ text: '> 第一行\n第二行\n第三行', indent: 0 }]);
  });

  it('serialises those breaks as Markdown hard breaks, so other readers agree', () => {
    // Any Markdown renderer (the agent included) reads a trailing `\` as a hard
    // break and the next line as part of the same blockquote.
    expect(serializeBlocks(blocks('> 第一行\n第二行'))).toBe('> 第一行\\\n第二行');
  });

  it('does not fuse two blocks that merely sit next to each other', () => {
    const md = serializeBlocks(blocks('> 引用', '普通段落'));
    expect(md).toBe('> 引用\n普通段落');
    expect(shape(parseBlocks(md))).toEqual([
      { text: '> 引用', indent: 0 },
      { text: '普通段落', indent: 0 },
    ]);
  });

  it('round-trips soft breaks in every block type', () => {
    for (const text of [
      '普通\n两行',
      '# 标题\n副标题',
      '- 待办\n续行',
      '- [ ] 勾选\n续行',
      '3. 有序\n续行',
      '> 💡 标注\n续行',
      '一\n二\n三\n四',
    ]) {
      const md = serializeBlocks(blocks(text));
      expect(shape(parseBlocks(md))).toEqual([{ text, indent: 0 }]);
    }
  });

  it('keeps an empty soft line inside the block', () => {
    const text = 'a\n\nb';
    expect(shape(parseBlocks(serializeBlocks(blocks(text))))).toEqual([{ text, indent: 0 }]);
  });

  it('carries the indent on the first line only', () => {
    const b: Block[] = [{ id: 'x', text: '> 一\n二', indent: 2 }];
    expect(serializeBlocks(b)).toBe('    > 一\\\n二');
    expect(shape(parseBlocks(serializeBlocks(b)))).toEqual([{ text: '> 一\n二', indent: 2 }]);
  });
});

describe('literal trailing backslashes', () => {
  it('escapes one so it stays literal instead of swallowing the next block', () => {
    const md = serializeBlocks(blocks('C:\\Users\\me\\', '下一块'));
    expect(md).toBe('C:\\Users\\me\\\\\n下一块');
    expect(shape(parseBlocks(md))).toEqual([
      { text: 'C:\\Users\\me\\', indent: 0 },
      { text: '下一块', indent: 0 },
    ]);
  });

  it('round-trips a backslash that sits on a continued line', () => {
    const text = 'C:\\dir\\\n第二行';
    expect(shape(parseBlocks(serializeBlocks(blocks(text))))).toEqual([{ text, indent: 0 }]);
  });
});

describe('fenced code blocks', () => {
  it('keeps a fence whole and untouched by the continuation encoding', () => {
    const md = '```js\nconst a = "\\";\n```\n后文';
    const parsed = parseBlocks(md);
    expect(shape(parsed)).toEqual([
      { text: '```js\nconst a = "\\";\n```', indent: 0 },
      { text: '后文', indent: 0 },
    ]);
    expect(serializeBlocks(parsed)).toBe(md);
  });

  it('never lets a soft break run into a following fence', () => {
    const parsed = parseBlocks('段落\\\n```\ncode\n```');
    expect(shape(parsed)).toEqual([
      { text: '段落', indent: 0 },
      { text: '```\ncode\n```', indent: 0 },
    ]);
  });
});

describe('existing notes keep their meaning', () => {
  it('round-trips a document with every block type', () => {
    const md = [
      '# 标题',
      '普通段落',
      '- 列表项',
      '- [x] 已完成',
      '1. 有序',
      '> 引用',
      '  缩进的一行',
      '---',
      '```',
      'code',
      '```',
      '',
      '结尾',
    ].join('\n');
    const parsed = roundTrip(md);
    expect(serializeBlocks(parsed)).toBe(md);
  });

  it('leaves plain text untouched byte for byte', () => {
    const md = 'a\nb\nc';
    expect(serializeBlocks(parseBlocks(md))).toBe(md);
  });

  it('keeps an empty document as one empty block', () => {
    expect(shape(parseBlocks(''))).toEqual([{ text: '', indent: 0 }]);
  });
});

describe('pasting a document', () => {
  const empty: Block = { id: 'cur', text: '', indent: 0 };

  /** What another editor's Markdown looks like on the clipboard. */
  const doc = [
    '### 根治办法',
    '',
    '这个 BUG 只存在 MSIX 包版本。',
    '官方社区大量反馈。',
    '',
    '```powershell',
    'taskkill /f /im claude.exe',
    '```',
    '',
    '- 不要强行结束主程序',
  ].join('\n');

  it('lands as one block per line, not as one block of soft breaks', () => {
    const { blocks } = pasteIntoBlock(empty, 0, 0, doc);
    expect(shape(blocks)).toEqual([
      { text: '### 根治办法', indent: 0 },
      { text: '', indent: 0 },
      { text: '这个 BUG 只存在 MSIX 包版本。', indent: 0 },
      { text: '官方社区大量反馈。', indent: 0 },
      { text: '', indent: 0 },
      { text: '```powershell\ntaskkill /f /im claude.exe\n```', indent: 0 },
      { text: '', indent: 0 },
      { text: '- 不要强行结束主程序', indent: 0 },
    ]);
  });

  it('never writes a continuation backslash into pasted code', () => {
    // The visible `taskkill /f /im claude.exe\` bug: the fence has to survive
    // the round trip through the store untouched.
    const { blocks } = pasteIntoBlock(empty, 0, 0, doc);
    const md = serializeBlocks(blocks);
    expect(md).toContain('taskkill /f /im claude.exe\n```');
    expect(md).not.toContain('claude.exe\\');
    expect(shape(parseBlocks(md))).toEqual(shape(blocks));
  });

  it('splits the block it lands in, keeping the text on both sides', () => {
    const cur: Block = { id: 'cur', text: '开头AB结尾', indent: 0 };
    const { blocks, focusIndex, caret } = pasteIntoBlock(cur, 3, 3, '一\n二');
    expect(shape(blocks)).toEqual([
      { text: '开头A一', indent: 0 },
      { text: '二B结尾', indent: 0 },
    ]);
    expect(focusIndex).toBe(1);
    expect(caret).toBe(1); // right after the pasted text, before 'B结尾'
  });

  it('replaces a selection', () => {
    const cur: Block = { id: 'cur', text: 'abcdef', indent: 0 };
    const { blocks } = pasteIntoBlock(cur, 1, 5, 'X\nY');
    expect(shape(blocks)).toEqual([
      { text: 'aX', indent: 0 },
      { text: 'Yf', indent: 0 },
    ]);
  });

  it('normalises CRLF and drops the copy trailing blank lines', () => {
    const { blocks } = pasteIntoBlock(empty, 0, 0, '一\r\n二\r\n\r\n');
    expect(shape(blocks)).toEqual([
      { text: '一', indent: 0 },
      { text: '二', indent: 0 },
    ]);
  });

  it('nests the paste under the block it lands in', () => {
    const cur: Block = { id: 'cur', text: '', indent: 2 };
    const { blocks } = pasteIntoBlock(cur, 0, 0, '一\n  二');
    expect(shape(blocks)).toEqual([
      { text: '一', indent: 2 },
      { text: '二', indent: 3 },
    ]);
  });

  it('leaves a single-line paste as plain inline text', () => {
    const { blocks, caret } = pasteIntoBlock({ id: 'c', text: 'ab', indent: 0 }, 1, 1, 'X');
    expect(shape(blocks)).toEqual([{ text: 'aXb', indent: 0 }]);
    expect(caret).toBe(2);
  });
});

describe('markers survive a soft line break', () => {
  it('still recognises a multi-line quote / heading / checkbox', () => {
    expect(parseEditableMarker('> 一\n二')).toEqual({
      kind: 'quote',
      prefix: '> ',
      label: '一\n二',
    });
    expect(parseEditableMarker('## 一\n二')).toMatchObject({ kind: 'heading', label: '一\n二' });
    expect(parseEditableMarker('- [ ] 一\n二')).toMatchObject({ kind: 'todo', label: '一\n二' });
  });

  it('recognises four heading levels, so #### is a heading and not raw text', () => {
    for (const level of [1, 2, 3, 4]) {
      expect(parseEditableMarker(`${'#'.repeat(level)} 标题`)).toMatchObject({
        kind: 'heading',
        level,
        label: '标题',
      });
    }
    // Five is past the ladder — Markdown still renders it, but it is not one of
    // the editor's own block types.
    expect(parseEditableMarker('##### 标题')).toBeNull();
  });

  it('leaves fences and dividers markerless', () => {
    expect(parseEditableMarker('```\na\n```')).toBeNull();
    expect(parseEditableMarker('---')).toBeNull();
  });
});
