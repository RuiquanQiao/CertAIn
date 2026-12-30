import { expect, it, vi } from 'vitest';
import { aboutPassed, paragraphs, str } from './brief';
import { pictureIn, webSearch } from './webTools';

it('a long point ends with a sentence, or at least with a word', () => {
  const long = 'Deezer receives 90,000 tracks a day. Spotify hides artists. Bandcamp bans substantially generated music.';
  expect(str(long, 80)).toBe('Deezer receives 90,000 tracks a day. Spotify hides artists.');
  expect(str('价格下降 3.5 倍。接口改为按次计费，并取消免费额度。', 16)).toBe('价格下降 3.5 倍。');
  expect(str('one very long sentence without any end in sight', 20)).toBe('one very long…');
  expect(str('  short\n one ', 20)).toBe('short one');
});

it('running text keeps its paragraphs and loses its Markdown', () => {
  expect(paragraphs('第一段。\n\n## 小标题\n- **要点**')).toBe('第一段。\n\n小标题\n\n要点');
  expect(paragraphs(null)).toBe('');
});

it('the picture of a page: its own, on the open internet, and not an emblem', () => {
  const page = (...m: string[]) => pictureIn(m.map((x) => `<meta ${x}>`).join(''), 'https://example.org/a/b');
  expect(page('property="og:image" content="/p/1.jpg?a=1&amp;b=2"')).toBe('https://example.org/p/1.jpg?a=1&b=2');
  expect(page("content='http://cdn.example.org/x.png' name='twitter:image'")).toBe('https://cdn.example.org/x.png');
  expect(page('property="og:image" content="https://example.org/logo.png"', 'name="twitter:image" content="https://example.org/photo.webp"')).toBe('https://example.org/photo.webp');
  expect(page('property="og:image" content="http://192.168.0.1/x.png"')).toBeNull();
  expect(page('property="og:image" content="https://blog.example.org/changelog-social/improvements.jpg"')).toBeNull();
  expect(page('property="og:image:width" content="1200"')).toBeNull();
});

it('when the general search turns programs away, the open ones are asked', async () => {
  const asked: string[] = [];
  vi.stubGlobal('window', { fetch: async (u: string) => {
    asked.push(new URL(u).hostname);
    if (u.includes('duckduckgo')) return new Response('prove you are human', { status: 202 });
    if (u.includes('algolia')) return Response.json({ hits: [{ title: 'Signing apps', url: 'https://example.org/sign', points: 120, created_at: '2026-11-02T00:00:00Z' }, { title: 'Ask HN' }] });
    return Response.json({ query: { search: [{ title: 'Code signing', snippet: 'the <span>process</span>' }] } });
  } });
  const text = await webSearch('code signing');
  expect(asked).toEqual(['html.duckduckgo.com', 'hn.algolia.com', 'en.wikipedia.org']);
  expect(text).toContain('https://example.org/sign');
  expect(text).toContain('https://en.wikipedia.org/wiki/Code_signing');
  expect(text).toContain('the process');
  expect(text).not.toContain('Ask HN');
  vi.unstubAllGlobals();
});

it('what is let go today is not told today as well', () => {
  const passed = [{ topic: 'SwarmKit 智能体框架' }, { topic: '蜂群玩具' }];
  const line = (text: string) => aboutPassed({ size: 'line', title: '', text }, passed);
  expect(line('一度走红的 swarmkit 下载量已跌去九成。')).toBe(true);
  expect(line('签名新规不延期。')).toBe(false);
  expect(aboutPassed({ size: 'story', title: '蜂群玩具停止更新', text: '' }, passed)).toBe(true);
  // A story about something else may name it in passing.
  expect(aboutPassed({ size: 'story', title: '厂商自带的工具成为主流', text: '取代了 SwarmKit。' }, passed)).toBe(false);
});
