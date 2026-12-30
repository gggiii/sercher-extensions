import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExtensionContext } from '../vendor-types.js';
import { parseChannelFeed } from './channel-feed.js';
import youtube, { formatPublishedAgo } from './index.js';

const FIRST_CHANNEL_ID = 'UCfirstchannel00000000000';
const SECOND_CHANNEL_ID = 'UCsecondchannel0000000000';

function channelFeed(channelName: string, entries: string): string {
    return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
  <title>${channelName}</title>
  <link rel="alternate" href="https://www.youtube.com/channel/UC"/>
  ${entries}
</feed>`;
}

function entry(videoId: string, title: string, published: string, link = `https://www.youtube.com/watch?v=${videoId}`): string {
    return `<entry>
    <yt:videoId>${videoId}</yt:videoId>
    <title>${title}</title>
    <link rel="alternate" href="${link}"/>
    <published>${published}</published>
    <media:group><media:thumbnail url="https://i1.ytimg.com/vi/${videoId}/hqdefault.jpg" width="480" height="360"/></media:group>
  </entry>`;
}

const FEEDS: Record<string, string> = {
    [FIRST_CHANNEL_ID]: channelFeed('First &amp; Co', [
        entry('first-new', 'First new', '2026-12-15T09:00:00+00:00'),
        entry('first-old', 'First old', '2026-12-10T12:00:00+00:00'),
    ].join('')),
    [SECOND_CHANNEL_ID]: channelFeed('Second', [
        entry('second-short', 'A short', '2026-12-15T11:30:00+00:00', 'https://www.youtube.com/shorts/second-short'),
    ].join('')),
};

type Fetch = ExtensionContext['fetch'];

function createYoutube() {
    const requestedUrls: URL[] = [];
    const fetch: Fetch = (input) => {
        const url = new URL(String(input));
        const feed = FEEDS[url.searchParams.get('channel_id') ?? ''];

        requestedUrls.push(url);

        return Promise.resolve(feed ? new Response(feed) : new Response('', { status: 404 }));
    };

    return { fetch, requestedUrls };
}

function createContext(settings: ExtensionContext['settings'], fetch: Fetch = createYoutube().fetch): ExtensionContext {
    return {
        fetch,
        cache: {
            get: () => Promise.resolve(undefined),
            set: () => Promise.resolve(),
            delete: () => Promise.resolve(),
        },
        settings: { channels: [FIRST_CHANNEL_ID, SECOND_CHANNEL_ID], video_count: 6, ...settings },
    };
}

async function streamToHtml(context: ExtensionContext): Promise<string> {
    let html = '';

    for await (const piece of youtube.stream({ locale: { language: 'en' } }, context)) html += piece;

    return html;
}

describe('youtube widget', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-12-15T12:00:00Z'));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('asks for channels while there are none', async () => {
        const noChannels = createContext({ channels: [' '] });

        expect(await youtube.render({ locale: {} }, noChannels)).toContain('No channels yet.');
        expect(await streamToHtml(noChannels)).toBe('');
    });

    it('renders a loading shell while channels are set', async () => {
        const html = await youtube.render({ locale: {} }, createContext({}));

        expect(html).toContain('data-stream-target');
        expect(html).toContain('class="ui-loading">Loading…');
    });

    it('merges every channel\'s videos newest first, with the channel and how long ago', async () => {
        const { fetch, requestedUrls } = createYoutube();
        const html = await streamToHtml(createContext({ video_count: 2 }, fetch));

        expect(requestedUrls.map((url) => url.searchParams.get('channel_id'))).toEqual([FIRST_CHANNEL_ID, SECOND_CHANNEL_ID]);
        expect(html.indexOf('A short')).toBeLessThan(html.indexOf('First new'));
        expect(html).not.toContain('First old');
        expect(html).toContain('href="https://www.youtube.com/shorts/second-short"');
        expect(html).toContain('src="https://i.ytimg.com/vi/first-new/hqdefault.jpg"');
        expect(html).toContain(
            '<span class="youtube-detail-part">First &amp; Co</span><span class="youtube-detail-part">3 hours ago</span>',
        );
    });

    it('opens each video in a new tab when set to', async () => {
        const html = await streamToHtml(createContext({ open_in_new_tab: true }));

        expect(html).toContain('href="https://www.youtube.com/shorts/second-short" target="_blank" rel="noopener noreferrer"');
    });

    it('names the channels that could not load beside those that did', async () => {
        const html = await streamToHtml(createContext({ channels: [FIRST_CHANNEL_ID, 'UCmissing'] }));

        expect(html).toContain('First new');
        expect(html).toContain('Couldn\'t load UCmissing.');
    });

    it('says why no channel could load', async () => {
        const html = await streamToHtml(createContext({ channels: ['UCmissing'] }));

        expect(html).toContain('Couldn&#39;t load the channel. YouTube has no channel with the ID UCmissing.');
    });
});

describe('parseChannelFeed', () => {
    it('falls back to the watch page for an entry without a link and skips entries without a title', () => {
        const feed = parseChannelFeed(channelFeed('Channel', `
            <entry><yt:videoId>abc</yt:videoId><title>No link</title></entry>
            <entry><yt:videoId>def</yt:videoId><title></title></entry>
        `));

        expect(feed.channelName).toBe('Channel');
        expect(feed.videos).toEqual([{
            title: 'No link',
            url: 'https://www.youtube.com/watch?v=abc',
            thumbnailUrl: 'https://i.ytimg.com/vi/abc/hqdefault.jpg',
            publishedAt: '',
        }]);
    });

    it('throws for a page that is not a feed', () => {
        expect(() => parseChannelFeed('<html><body>Hello</body></html>')).toThrow('YouTube sent something other than a channel feed');
    });
});

describe('formatPublishedAgo', () => {
    const now = Date.parse('2026-12-15T12:00:00Z');

    it('shows only the largest unit, in the visitor\'s language', () => {
        const english = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
        const german = new Intl.RelativeTimeFormat('de', { numeric: 'auto' });

        expect(formatPublishedAgo('2026-12-13T07:00:00Z', now, english)).toBe('2 days ago');
        expect(formatPublishedAgo('2026-12-15T06:48:00Z', now, english)).toBe('5 hours ago');
        expect(formatPublishedAgo('2026-12-15T11:59:30Z', now, english)).toBe('this minute');
        expect(formatPublishedAgo('2026-12-13T07:00:00Z', now, german)).toBe('vorgestern');
        expect(formatPublishedAgo('', now, english)).toBe('');
    });
});
