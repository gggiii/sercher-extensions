import { describe, expect, it, vi } from 'vitest';
import type {
    ExtensionContext,
    DashboardWidgetRequest,
} from '../vendor-types.js';
import immichStats, { formatBytes } from './index.js';
import type { ImmichServerStatistics } from './statistics.js';

const GIBIBYTE = 1024 ** 3;
const IMMICH_SERVER_STATISTICS: ImmichServerStatistics = {
    photos: 48213,
    videos: 1907,
    usage: 128 * GIBIBYTE,
    usagePhotos: 84.2 * GIBIBYTE,
    usageVideos: 43.8 * GIBIBYTE,
    usageByUser: [
        { userName: 'Edsger', photos: 900, videos: 12, usage: 8 * GIBIBYTE },
        { userName: 'Ada', photos: 30000, videos: 1200, usage: 80 * GIBIBYTE },
        { userName: 'Barbara', photos: 313, videos: 5, usage: 2 * GIBIBYTE },
        { userName: 'Grace', photos: 17000, videos: 690, usage: 38 * GIBIBYTE },
    ],
};

/**
 * A context whose fetch answers with the given response, or the fixture by default.
 */
function contextFor(settings: ExtensionContext['settings'], answer?: Response) {
    const store = new Map<string, unknown>();
    const fetch = vi.fn((_url: string | URL, _init?: RequestInit) =>
        Promise.resolve(
            answer?.clone() ?? Response.json(IMMICH_SERVER_STATISTICS),
        ),
    );
    const context: ExtensionContext = {
        fetch,
        cache: {
            get: <T>(key: string) => Promise.resolve(store.get(key) as T),
            set: (key, value) => Promise.resolve(void store.set(key, value)),
            delete: (key) => Promise.resolve(void store.delete(key)),
        },
        settings: { url: '', api_key: '', ...settings },
    };

    return { context, fetch };
}

const EN_US: DashboardWidgetRequest = {
    locale: { language: 'en', region: 'US' },
};
const IMMICH_SETTINGS = {
    url: 'https://immich.example.com/',
    api_key: 'secret',
};

async function streamToHtml(context: ExtensionContext): Promise<string> {
    let html = '';

    for await (const piece of immichStats.stream(EN_US, context)) html += piece;

    return html;
}

describe('immich stats extension', () => {
    it('renders a loading panel for the stream to fill in', async () => {
        const { context, fetch } = contextFor(IMMICH_SETTINGS);
        const html = await immichStats.render(EN_US, context);

        expect(html).toContain('data-stream-target');
        expect(html).toContain('class="ui-loading"');
        expect(fetch).not.toHaveBeenCalled();
    });

    it('shows the photos, the videos and the storage they take', async () => {
        const { context } = contextFor(IMMICH_SETTINGS);
        const html = await streamToHtml(context);

        expect(html).toContain(
            '<a href="https://immich.example.com">Immich</a>',
        );
        expect(html).toContain(
            '<dd class="immich-stats-card-value">48,213</dd>',
        );
        expect(html).toContain(
            '<dd class="immich-stats-card-note">84.2 GiB</dd>',
        );
        expect(html).toContain(
            '<dd class="immich-stats-card-value">1,907</dd>',
        );
        expect(html).toContain(
            '<dd class="immich-stats-card-note">43.8 GiB</dd>',
        );
        expect(html).toContain(
            '<dd class="immich-stats-card-value">128 <span class="immich-stats-card-unit">GiB</span></dd>',
        );
        expect(html).toContain(
            '<dd class="immich-stats-card-note">4 users</dd>',
        );
    });

    it('lists the three users taking the most storage, the largest first, with their share', async () => {
        const { context } = contextFor(IMMICH_SETTINGS);
        const html = await streamToHtml(context);
        const names = [
            ...html.matchAll(/<span class="immich-stats-user-name">([^<]+)</g),
        ].map((match) => match[1]);

        expect(names).toEqual(['Ada', 'Grace', 'Edsger']);
        expect(html).toContain(
            '<li class="immich-stats-user" title="30,000 photos, 1,200 videos">',
        );
        expect(html).toContain(
            '<span class="immich-stats-user-size">80 GiB</span>',
        );
        expect(html).toContain(
            '<span class="immich-stats-user-share">63%</span>',
        );
    });

    it('leaves the list out without users', async () => {
        const noUsers = Response.json({
            ...IMMICH_SERVER_STATISTICS,
            usageByUser: [],
        });
        const { context } = contextFor(IMMICH_SETTINGS, noUsers);

        expect(await streamToHtml(context)).not.toContain('immich-stats-users');
    });

    it('names a single user in the singular', async () => {
        const singleUser = Response.json({
            ...IMMICH_SERVER_STATISTICS,
            usageByUser: IMMICH_SERVER_STATISTICS.usageByUser.slice(0, 1),
        });
        const { context } = contextFor(IMMICH_SETTINGS, singleUser);

        expect(await streamToHtml(context)).toContain('>1 user</dd>');
    });

    it("asks Immich's statistics with the API key", async () => {
        const { context, fetch } = contextFor(IMMICH_SETTINGS);

        await streamToHtml(context);

        const [url, init] = fetch.mock.calls[0];

        expect(String(url)).toBe(
            'https://immich.example.com/api/server/statistics',
        );
        expect(new Headers(init?.headers).get('x-api-key')).toBe('secret');
    });

    it('opens the server in a new tab when set to', async () => {
        const { context } = contextFor({
            ...IMMICH_SETTINGS,
            open_in_new_tab: true,
        });

        expect(await streamToHtml(context)).toContain(
            '<a href="https://immich.example.com" target="_blank" rel="noopener noreferrer">',
        );
    });

    it('caches the statistics', async () => {
        const { context, fetch } = contextFor(IMMICH_SETTINGS);

        await streamToHtml(context);
        await streamToHtml(context);

        expect(fetch).toHaveBeenCalledTimes(1);
    });

    it('says how to set a server while the url or the API key is missing', async () => {
        const { context: emptyContext, fetch } = contextFor({});
        const { context: keylessContext } = contextFor({
            url: 'https://immich.example.com',
        });

        expect(await immichStats.render(EN_US, emptyContext)).toContain(
            'No server yet',
        );
        expect(await immichStats.render(EN_US, keylessContext)).toContain(
            'No server yet',
        );
        expect(fetch).not.toHaveBeenCalled();
    });

    it('says when Immich refuses the API key', async () => {
        const { context } = contextFor(
            IMMICH_SETTINGS,
            new Response('', { status: 401 }),
        );

        expect(await streamToHtml(context)).toContain(
            'Immich refused the API key',
        );
    });

    it('says what the API key needs when it may not read the statistics', async () => {
        const { context } = contextFor(
            IMMICH_SETTINGS,
            new Response('', { status: 403 }),
        );

        expect(await streamToHtml(context)).toContain('server.statistics');
    });

    it('says which status the server failed with', async () => {
        const { context } = contextFor(
            IMMICH_SETTINGS,
            new Response('', { status: 502 }),
        );

        expect(await streamToHtml(context)).toContain(
            'Immich responded with 502',
        );
    });
});

describe('formatBytes', () => {
    it('picks the largest unit that keeps the amount at 1 or more', () => {
        expect(formatBytes(0, 'en-US')).toEqual({ amount: '0', unit: 'B' });
        expect(formatBytes(1023, 'en-US')).toEqual({
            amount: '1,023',
            unit: 'B',
        });
        expect(formatBytes(1024, 'en-US')).toEqual({
            amount: '1',
            unit: 'KiB',
        });
        expect(formatBytes(1.5 * 1024 ** 4, 'en-US')).toEqual({
            amount: '1.5',
            unit: 'TiB',
        });
    });

    it('drops the decimal from 100 on', () => {
        expect(formatBytes(99.5 * GIBIBYTE, 'en-US')).toEqual({
            amount: '99.5',
            unit: 'GiB',
        });
        expect(formatBytes(512.4 * GIBIBYTE, 'en-US')).toEqual({
            amount: '512',
            unit: 'GiB',
        });
    });
});
