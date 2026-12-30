import { expect, it } from 'vitest';
import { str } from './brief';

it('a long point ends with a sentence, or at least with a word', () => {
  const long = 'Deezer receives 90,000 tracks a day. Spotify hides artists. Bandcamp bans substantially generated music.';
  expect(str(long, 80)).toBe('Deezer receives 90,000 tracks a day. Spotify hides artists.');
  expect(str('价格下降 3.5 倍。接口改为按次计费，并取消免费额度。', 16)).toBe('价格下降 3.5 倍。');
  expect(str('one very long sentence without any end in sight', 20)).toBe('one very long…');
  expect(str('  short\n one ', 20)).toBe('short one');
});
