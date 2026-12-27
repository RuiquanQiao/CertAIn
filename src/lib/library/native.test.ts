import { describe, expect, it } from 'vitest';
import { folderName, joinPath, libraryParent } from './native';
import { toCsv } from './tables';

describe('folder names', () => {
  it.each([['我的资料库', '我的资料库'], ['a/b:c*?', 'a b c'], ['  end. ', 'end'], ['..', 'CertAIn'], ['', 'CertAIn'], ['CON', 'CON_'], ['x'.repeat(200), 'x'.repeat(80)]])(
    '%s → %s', (a, b) => expect(folderName(a)).toBe(b));
  it('joins with the separator the path already uses', () => {
    expect(joinPath('E:\\', 'a')).toBe('E:\\a');
    expect(joinPath('C:\\Users\\x', 'a')).toBe('C:\\Users\\x\\a');
    expect(joinPath('/home/x', 'a')).toBe('/home/x/a');
  });
});
it('puts the next library beside the open one', async () => {
  expect(await libraryParent('E:\\data\\a')).toBe('E:\\data');
  expect(await libraryParent('E:\\a')).toBe('E:\\');
  expect(await libraryParent('/home/x/a')).toBe('/home/x');
});
describe('csv', () => {
  it('quotes what needs it and never emits a live formula', () => {
    expect(toCsv([['a,b', 'say "hi"', 'x\ny', 5, undefined, '=1+1', '普通']])).toBe('\ufeff"a,b","say ""hi""","x\ny",5,,\'=1+1,普通\r\n');
  });
});
