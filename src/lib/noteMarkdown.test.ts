import { describe, expect, it } from 'vitest';
import { INDENT, toStandardMarkdown as std } from './noteMarkdown';

describe('notes written one block per line', () => {
  it.each([
    ['lines of text', 'one\ntwo\nthree', 'one\n\ntwo\n\nthree'],
    ['a rule under text is not a heading', 'text\n---\nmore', 'text\n\n---\n\nmore'],
    ['a rule on the first line hides nothing', '---\na\n---', '***\n\na\n\n---'],
    ['text after a list', '- a\n- b\nafter', '- a\n- b\n\nafter'],
    ['text after a quote', '> a\nafter', '> a\n\nafter'],
    ['a list after text', 'text\n2. b\n3. c', 'text\n\n2. b\n3. c'],
    ['nested under a numbered item', '1. a\n  - b\n  - c\n2. d', '1. a\n   - b\n   - c\n2. d'],
    ['a list under text, two levels in', 'text\n    - a\n    - b', 'text\n\n- a\n- b'],
    ['text under a list item', '- a\n  more\n- b', '- a\n\n  more\n\n- b'],
    ['indented text', 'a\n  b\n    c', `a\n\n${INDENT}b\n\n${INDENT}${INDENT}c`],
    ['a break inside a block', '> a\\\nb\\\nc\nafter', '> a\\\nb\\\nc\n\nafter'],
    ['a written backslash is not a break', 'C:\\\\\nnext', 'C:\\\\\n\nnext'],
    ['code', 'run\n```sh\na\nb\n\nc\n```\ndone', 'run\n\n```sh\na\nb\n\nc\n```\n\ndone'],
    ['code under a list item', '- a\n  ```\nx\n```\n- b', '- a\n\n  ```\n  x\n  ```\n\n- b'],
    ['the progress list', '# Progress\n- [ ] a\n- [x] b', '# Progress\n\n- [ ] a\n- [x] b'],
  ])('%s', (_name, before, after) => {
    expect(std(before)).toBe(after);
    expect(std(after)).toBe(after);
  });
});

describe('standard Markdown is left alone', () => {
  it.each([
    '',
    'a\n\nb\\\nc\n\n- x\n- y\n  - z\n\n    para\n\n1. a\n   - b\n10. c\n    - d',
    '> [!NOTE]\n> body\n>\n> more',
    '| a | b |\n|---|---|\n| 1 | 2 |',
    'a | b\n--- | ---\n1 | 2',
    '$$\na\n+ b\n$$\n\n$$x$$',
    '<details>\n<summary>T</summary>\n\nbody\n\n</details>',
    '<div class="bmd-row">\n<div class="bmd-col">\n\nl\n\n</div>\n<div class="bmd-col">\n\nr\n\n</div>\n</div>',
    '- a\n\n  ```js\n  x\n  ```\n\n- [ ] b',
    'a\n\n<br />\n\nb',
    '~~~\n---\na\nb\n~~~',
    `${INDENT}in`,
  ])('%j', (md) => expect(std(md)).toBe(md));
});
