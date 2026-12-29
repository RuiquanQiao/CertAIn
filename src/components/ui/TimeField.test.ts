import { describe, expect, it } from 'vitest';
import { readTime } from './TimeField';

describe('a time as people type it', () => {
  it.each([['8', 480], ['08:30', 510], ['8：30', 510], ['830', 510], ['0830', 510], ['8.30', 510], [' 23:59 ', 1439], ['24:00', 0], ['0:00', 0]])('%s', (s, min) => expect(readTime(s)).toBe(min));
  it.each(['', '25', '8:60', '24:01', 'abc', '8:3', '123456', '-3'])('not a time: "%s"', (s) => expect(readTime(s)).toBeNull());
});
