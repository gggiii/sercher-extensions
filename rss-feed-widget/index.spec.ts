import { describe, expect, it } from 'vitest';
import type { ExtensionContext } from '../vendor-types.js';
import rssFeed, { formatPublishedAgo } from './index.js';

const FEED_URL = 'https://example.com/feed.xml';

const FEED_XML = `<rss><channel>
  <title>Example News</title>
  <item>
    <title>First story</title>
    <link>https://example.com/first</link>
    <description>The first summary.</description>
    <enclosure url="https://example.com/first.jpg" type="image/jpeg" />
  </item>
  <item>
    <title>Second story</title>
    <link>https://example.com/second</link>
  </item>
</channel></rss>`;

const NEWS_URL = 'https://news.example.com/rss';
const BLOG_URL = 'https://blog.example.org/atom';

const NEWS_XML = `<rss><channel>
  <title>Example News</title>
  <item>
    <title>News from Monday</title>
    <link>https://news.example.com/monday</link>
    <pubDate>Mon, 14 Dec 2026 09:00:00 GMT</pubDate>
  </item>
  <item>
    <title>News from Wednesday</title>
    <link>https://news.example.com/wednesday</link>
    <pubDate>Wed, 16 Dec 2026 09:00:00 GMT</pubDate>
  </item>
</channel></rss>`;

const BLOG_XML = `<feed>
  <entry>
    <title>Undated post</title>
    <link href="https://blog.example.org/undated" />
  </entry>
  <entry>
    <title>Post from Tuesday</title>
    <link href="https://blog.example.org/tuesday" />
    <updated>2026-12-15T09:00:00Z</updated>
  </entry>
</feed>`;

type FetchFeed = ExtensionContext['fetch'];

const respondByUrl: FetchFeed = (input) => {
    const bodies: Record<string, string> = { [NEWS_URL]: NEWS_XML, [BLOG_URL]: BLOG_XML };
    const body = bodies[String(input)];

    return Promise.resolve(body ? new Response(body) : new Response('', { status: 500 }));
};

const respondWithFeed: FetchFeed = () => Promise.resolve(new Response(FEED_XML));

function createContext(
    settings: ExtensionContext['settings'] = {},
    fetchFeed: FetchFeed = respondWithFeed,
): ExtensionContext {
    const cached = new Map<string, unknown>();

    return {
        fetch: fetchFeed,
        cache: {
            get: <T>(key: string) => Promise.resolve(cached.get(key) as T | undefined),
            set: (key, value) => Promise.resolve(void cached.set(key, value)),
            delete: (key) => Promise.resolve(void cached.delete(key)),
        },
        settings: { feeds: [FEED_URL], ...settings },
    };
}

async function streamToHtml(context: ExtensionContext): Promise<string> {
    let html = '';

    for await (const piece of rssFeed.stream({ locale: { language: 'en' } }, context)) {
        html += piece;
    }

    return html;
}

/**
 * The markup of one tab's list, up to the next tab's.
 */
function panelOf(html: string, feedId: string): string {
    return html.split(`data-rss-feed-panel="${feedId}"`)[1].split('data-rss-feed-panel')[0];
}

describe('rss feed extension', () => {
    it('renders a loading panel for the stream to fill in', async () => {
        const html = await rssFeed.render({ locale: {} }, createContext());

        expect(html).toContain('data-stream-target');
        expect(html).toContain('Loading…');
    });

    it('says how to add feeds while there are none, blank ones included', async () => {
        const html = await rssFeed.render({ locale: {} }, createContext({ feeds: ['  '] }));

        expect(html).not.toContain('data-stream-target');
        expect(html).toContain('No feeds yet');
    });

    it('streams the feed\'s items, with summaries and images', async () => {
        const html = await streamToHtml(createContext());

        expect(html).toContain('<a class="rss-feed-link" href="https://example.com/first">');
        expect(html).toContain('The first summary.');
        expect(html).toContain('src="https://example.com/first.jpg"');
        expect(html.indexOf('First story')).toBeLessThan(html.indexOf('Second story'));
    });

    it('shows only as many items as set', async () => {
        const html = await streamToHtml(createContext({ item_count: 1 }));

        expect(html).toContain('First story');
        expect(html).not.toContain('Second story');
    });

    it('leaves out images and summaries when turned off', async () => {
        const html = await streamToHtml(
            createContext({ show_images: false, show_summaries: false }),
        );

        expect(html).not.toContain('first.jpg');
        expect(html).not.toContain('The first summary.');
    });

    it('opens each item in a new tab when set to', async () => {
        expect(await streamToHtml(createContext({ open_in_new_tab: true }))).toContain(
            'href="https://example.com/first" target="_blank" rel="noopener noreferrer">',
        );
        expect(await streamToHtml(createContext())).not.toContain('target="_blank"');
    });

    it('merges several feeds newest first, naming each item\'s feed, with undated items last', async () => {
        const html = await streamToHtml(createContext({ feeds: [NEWS_URL, BLOG_URL] }, respondByUrl));
        const titlesInOrder = [
            'News from Wednesday',
            'Post from Tuesday',
            'News from Monday',
            'Undated post',
        ].map((title) => html.indexOf(title));

        expect(titlesInOrder).toEqual([...titlesInOrder].sort((first, second) => first - second));
        expect(html).toContain('<span class="rss-feed-source">Example News</span>');
        expect(html).toContain('<span class="rss-feed-source">blog.example.org</span>');
    });

    it('shows a tab for all items and one for each feed with items', async () => {
        const html = await streamToHtml(createContext({ feeds: [NEWS_URL, BLOG_URL] }, respondByUrl));

        expect(html).toContain('data-rss-feed-tab="all">All</button>');
        expect(html).toContain('data-rss-feed-tab="feed-0">Example News</button>');
        expect(html).toContain('data-rss-feed-tab="feed-1">blog.example.org</button>');
        expect(html).toContain('<div class="rss-feed-panel is-active" data-rss-feed-panel="all">');
    });

    it('fills each feed\'s tab with as many of its own items as the whole list', async () => {
        const html = await streamToHtml(
            createContext({ feeds: [NEWS_URL, BLOG_URL], item_count: 1 }, respondByUrl),
        );

        expect(panelOf(html, 'all')).toContain('News from Wednesday');
        expect(panelOf(html, 'all')).not.toContain('Post from Tuesday');
        expect(panelOf(html, 'feed-1')).toContain('Post from Tuesday');
        expect(panelOf(html, 'feed-1')).not.toContain('rss-feed-source');
    });

    it('shows no tabs or feed names when only one feed has items', async () => {
        const html = await streamToHtml(
            createContext({ feeds: [NEWS_URL, 'https://down.example.net/feed'] }, respondByUrl),
        );

        expect(html).not.toContain('tab-bar');
        expect(html).not.toContain('rss-feed-source');
    });

    it('limits the item count across all feeds in the list of all items', async () => {
        const html = await streamToHtml(
            createContext({ feeds: [NEWS_URL, BLOG_URL], item_count: 2 }, respondByUrl),
        );
        const allItems = panelOf(html, 'all');

        expect(allItems).toContain('News from Wednesday');
        expect(allItems).toContain('Post from Tuesday');
        expect(allItems).not.toContain('News from Monday');
    });

    it('doesn\'t name the feed when there\'s only one', async () => {
        const html = await streamToHtml(createContext({ feeds: [NEWS_URL] }, respondByUrl));

        expect(html).not.toContain('tab-bar');
        expect(html).not.toContain('rss-feed-source');
    });

    it('shows the feeds that loaded and names the ones that didn\'t', async () => {
        const html = await streamToHtml(
            createContext({ feeds: [NEWS_URL, 'https://down.example.net/feed'] }, respondByUrl),
        );

        expect(html).toContain('News from Wednesday');
        expect(html).toContain("Couldn't load down.example.net.");
    });

    it('says why when none of several feeds loaded', async () => {
        const context = createContext(
            { feeds: ['https://down.example.net/a', 'https://down.example.net/b'] },
            respondByUrl,
        );

        expect(await streamToHtml(context)).toContain(
            "Couldn&#39;t load any of the feeds. The feed responded with 500.",
        );
    });

    it('fetches the feed once while it\'s cached', async () => {
        let fetchCount = 0;
        const context = createContext({}, (...args) => {
            fetchCount += 1;

            return respondWithFeed(...args);
        });

        await streamToHtml(context);
        await streamToHtml(context);

        expect(fetchCount).toBe(1);
    });

    it('says why the feed couldn\'t be loaded', async () => {
        const context = createContext({}, () =>
            Promise.resolve(new Response('', { status: 404 })),
        );

        expect(await streamToHtml(context)).toContain(
            "Couldn&#39;t load the feed. The feed responded with 404.",
        );
    });

    it('says how long ago an item was published, in the largest unit that fits', () => {
        const relativeTimeFormat = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
        const now = Date.parse('2026-12-15T12:00:00Z');

        expect(formatPublishedAgo('2026-12-15T09:00:00Z', now, relativeTimeFormat)).toBe(
            '3 hours ago',
        );
        expect(formatPublishedAgo('2026-12-14T12:00:00Z', now, relativeTimeFormat)).toBe(
            'yesterday',
        );
        expect(formatPublishedAgo('2026-12-15T11:59:30Z', now, relativeTimeFormat)).toBe(
            'this minute',
        );
        expect(formatPublishedAgo('', now, relativeTimeFormat)).toBe('');
    });
});
