import { expect, it } from 'vitest';
import { CHAT_COMMANDS, offered } from './commands';
import { translate } from '@/lib/i18n';

const at = (day: number, hour: number) => new Date(2027, 0, day, hour).getTime();

it('three to begin with: by the time of day first, the same all day, and each comes round', () => {
  expect(offered(at(4, 8))[0]!.id).toBe('morning');
  expect(offered(at(4, 14))[0]!.id).toBe('pour');
  expect(offered(at(4, 21))[0]!.id).toBe('evening');
  const seen = new Set<string>();
  for (let d = 1; d <= 6; d++) {
    const ids = offered(at(d, 9)).map((c) => c.id);
    expect(new Set(ids).size).toBe(3);
    expect(offered(at(d, 11)).map((c) => c.id)).toEqual(ids);
    expect(new Set(offered(at(d, 14)).map((c) => c.id)).size).toBe(3);
    for (const id of ids) seen.add(id);
  }
  for (const c of CHAT_COMMANDS.filter((x) => x.talk)) expect(seen, c.id).toContain(c.id);
});
it('every one has its words in both languages', () => {
  for (const c of CHAT_COMMANDS) for (const k of [c.label, c.hint, c.ask, c.fill]) if (k) for (const l of ['zh', 'en'] as const) expect(translate(k, l), k).not.toBe(k);
});
