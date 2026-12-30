import { describe, expect, it } from 'vitest';
import { feedLinks, likelyFeeds, pageItems, parseFeed, readOpml } from './feeds';

describe('feeds', () => {
  it('reads RSS: escaped HTML, CDATA, relative links, dates', () => {
    const f = parseFeed(`<?xml version="1.0"?><rss version="2.0"><channel><title>A &amp; B</title><link>https://a.org</link>
      <item><title><![CDATA[第一 <b>条</b>]]></title><link>/one</link><guid isPermaLink="false">g1</guid><description>&lt;p&gt;正文 &amp;amp; 更多&lt;/p&gt;</description><pubDate>Mon, 05 Jan 2026 10:00:00 GMT</pubDate></item>
      <item><title>No address</title></item>
      <item><title>Bad</title><link>javascript:alert(1)</link></item></channel></rss>`, 'https://a.org/feed')!;
    expect(f.title).toBe('A & B');
    expect(f.items).toEqual([{ id: 'g1', url: 'https://a.org/one', title: '第一 条', at: Date.UTC(2026, 0, 5, 10), summary: '正文 & 更多' }]);
  });
  it('reads Atom, taking the page rather than the attachment', () => {
    const f = parseFeed(`<feed xmlns="http://www.w3.org/2005/Atom"><title>Rel</title><entry><id>t:1</id><title>v2</title>
      <link rel="enclosure" href="https://a.org/x.zip"/><link rel="alternate" href="https://a.org/v2"/><updated>2026-01-05T00:00:00Z</updated></entry></feed>`, 'https://a.org')!;
    expect(f.items[0]).toMatchObject({ id: 't:1', url: 'https://a.org/v2', title: 'v2' });
  });
  it('is not fooled by a page, or a damaged feed', () => {
    expect(parseFeed('<html><body>rss</body></html>', 'https://a.org')).toBeNull();
    expect(parseFeed('<rss><channel><item><title>x', 'https://a.org')).toEqual({ title: '', items: [] });
  });
  it('finds the feed a page names, not that of its comments', () => {
    const html = `<link rel="alternate" type="application/rss+xml" title="Comments" href="/comments/feed"><link href='/feed.xml' type='application/atom+xml' rel='alternate'><link rel="stylesheet" href="x.css">`;
    expect(feedLinks(html, 'https://a.org/blog/')).toEqual(['https://a.org/feed.xml']);
  });
  it('knows where repositories keep their releases', () => {
    expect(likelyFeeds('https://github.com/a/b/issues')).toEqual(['https://github.com/a/b/releases.atom']);
    expect(likelyFeeds('https://a.org/blog/')[0]).toBe('https://a.org/blog/feed');
  });
  it('takes the headlines of a page without a feed, not its menu', () => {
    const html = `<nav><a href="/news/menu-entry-of-this-site">A long entry in the menu here</a></nav>
      <a href="/news/2026-rules-published">The 2026 rules have been published today</a><a href="/news/2026-rules-published">Read more</a>
      <a href="/news/opening-hours-change">Opening hours change from next Monday</a><a href="/news/">News</a>`;
    expect(pageItems(html, 'https://a.org/news/').map((i) => i.url)).toEqual(['https://a.org/news/2026-rules-published', 'https://a.org/news/opening-hours-change']);
  });
  it('reads the list a feed reader exports', () => {
    expect(readOpml(`<opml><body><outline text="AI"><outline type="rss" text="A &amp; B" xmlUrl="https://a.org/feed" htmlUrl="https://a.org"/></outline></body></opml>`)).toHaveLength(1);
    expect(readOpml('not a list')).toEqual([]);
  });
});
