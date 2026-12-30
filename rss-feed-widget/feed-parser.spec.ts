import { describe, expect, it } from 'vitest';
import { parseFeed } from './feed-parser.js';

const FEED_URL = 'https://example.com/feed.xml';

const RSS_FEED = `<?xml version="1.0"?>
<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel>
    <title>Example News</title>
    <item>
      <title>First &amp; foremost</title>
      <link>https://example.com/first</link>
      <description><![CDATA[<p>A <strong>bold</strong>   start.</p><img src="/inline.png">]]></description>
      <pubDate>Tue, 15 Dec 2026 08:30:00 GMT</pubDate>
      <media:thumbnail url="https://example.com/thumbnail.jpg" />
    </item>
    <item>
      <title>Second</title>
      <link>https://example.com/second</link>
      <content:encoded><![CDATA[<p>Only full content.</p>]]></content:encoded>
      <enclosure url="https://example.com/second.jpg" type="image/jpeg" length="1" />
    </item>
    <item>
      <title>Third</title>
      <link>https://example.com/third</link>
      <description><![CDATA[<p>Picture inside <img src="/inline.png"></p>]]></description>
      <enclosure url="https://example.com/episode.mp3" type="audio/mpeg" length="1" />
    </item>
    <item>
      <title>No link</title>
    </item>
  </channel>
</rss>`;

const ATOM_FEED = `<?xml version="1.0"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Example Blog</title>
  <link href="https://example.com/" />
  <entry>
    <title>An entry</title>
    <link rel="replies" href="https://example.com/entry/comments" />
    <link rel="alternate" href="/entry" />
    <summary>Short summary.</summary>
    <content type="html">&lt;p&gt;Long content.&lt;/p&gt;</content>
    <updated>2026-12-14T10:00:00Z</updated>
  </entry>
</feed>`;

const RDF_FEED = `<?xml version="1.0"?>
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel><title>Old Style</title></channel>
  <item>
    <title>RDF item</title>
    <link>https://example.com/rdf</link>
    <dc:date>2026-12-13T12:00:00Z</dc:date>
  </item>
</rdf:RDF>`;

describe('parseFeed', () => {
    it('reads an RSS feed\'s title and items, skipping items without a link', () => {
        const feed = parseFeed(RSS_FEED, FEED_URL);

        expect(feed.title).toBe('Example News');
        expect(feed.items.map((item) => item.title)).toEqual([
            'First & foremost',
            'Second',
            'Third',
        ]);
    });

    it('reads an RSS item\'s summary as plain text, with its date and Media RSS thumbnail', () => {
        const [first] = parseFeed(RSS_FEED, FEED_URL).items;

        expect(first).toEqual({
            title: 'First & foremost',
            url: 'https://example.com/first',
            summary: 'A bold start.',
            publishedAt: '2026-12-15T08:30:00.000Z',
            imageUrl: 'https://example.com/thumbnail.jpg',
        });
    });

    it('falls back to full content and an image enclosure', () => {
        const second = parseFeed(RSS_FEED, FEED_URL).items[1];

        expect(second.summary).toBe('Only full content.');
        expect(second.imageUrl).toBe('https://example.com/second.jpg');
        expect(second.publishedAt).toBe('');
    });

    it('takes the first picture in the summary, resolved against the item\'s link, over a non-image enclosure', () => {
        const third = parseFeed(RSS_FEED, FEED_URL).items[2];

        expect(third.imageUrl).toBe('https://example.com/inline.png');
    });

    it('reads an Atom feed, preferring the alternate link and the summary', () => {
        const feed = parseFeed(ATOM_FEED, FEED_URL);

        expect(feed.title).toBe('Example Blog');
        expect(feed.items).toEqual([
            {
                title: 'An entry',
                url: 'https://example.com/entry',
                summary: 'Short summary.',
                publishedAt: '2026-12-14T10:00:00.000Z',
                imageUrl: '',
            },
        ]);
    });

    it('reads an RSS 1.0 feed with Dublin Core dates', () => {
        const feed = parseFeed(RDF_FEED, FEED_URL);

        expect(feed.title).toBe('Old Style');
        expect(feed.items[0]).toMatchObject({
            title: 'RDF item',
            url: 'https://example.com/rdf',
            publishedAt: '2026-12-13T12:00:00.000Z',
        });
    });

    it('drops links that aren\'t http(s)', () => {
        const feed = parseFeed(
            '<rss><channel><item><title>Bad</title><link>javascript:alert(1)</link></item></channel></rss>',
            FEED_URL,
        );

        expect(feed.items).toEqual([]);
    });

    it('throws for a page that isn\'t a feed', () => {
        expect(() => parseFeed('<html><body>Not a feed</body></html>', FEED_URL)).toThrow(
            'not an RSS or Atom feed',
        );
    });
});
