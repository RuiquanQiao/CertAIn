import { describe, expect, it } from 'vitest';
import { flowText } from './textFlow';

/** Every character is 1 unit wide, so widths read as character counts. */
const mono = (s: string) => Array.from(s).length;

describe('flowText', () => {
  it('puts everything in the first box when it fits', () => {
    expect(flowText('26.6 · hello', [20, 20], mono)).toEqual(['26.6 · hello', '']);
  });

  it('continues onto the next box instead of truncating', () => {
    expect(flowText('26.3.3 · Wasted midterm break', [16, 40], mono)).toEqual([
      '26.3.3 · Wasted',
      'midterm break',
    ]);
  });

  it('breaks Latin text at a space rather than inside a word', () => {
    const [a, b] = flowText('only accomplished the COMP8020', [20, 40], mono);
    expect(a).toBe('only accomplished');
    expect(b).toBe('the COMP8020');
  });

  it('breaks CJK anywhere', () => {
    expect(flowText('期中周只完成了作业二', [4, 10], mono)).toEqual(['期中周只', '完成了作业二']);
  });

  it('ends with an ellipsis only when the last box runs out', () => {
    expect(flowText('abcdefghij klmnop', [6, 6], mono)).toEqual(['abcdef', 'ghij…']);
  });

  it('skips a sliver too narrow to hold a real piece of the name', () => {
    expect(flowText('COMP8020 week7', [1, 20], mono)).toEqual(['', 'COMP8020 week7']);
  });

  it('flows across many boxes in order', () => {
    expect(flowText('aaa bbb ccc ddd', [3, 3, 3, 3], mono)).toEqual(['aaa', 'bbb', 'ccc', 'ddd']);
  });
});
