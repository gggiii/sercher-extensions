import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExtensionContext } from '../vendor-types.js';
import mediaServer from './index.js';
import { type PlexItem, type PlexSession, toMediaItem } from './plex.js';

const PLEX_URL = 'https://plex.example.com';
const WEB_APP_URL = `${PLEX_URL}/web/index.html#!/server/machine-1`;
const TOKEN = 'secret-token';

const EPISODE: PlexItem = {
    ratingKey: '11',
    title: 'The Pilot',
    type: 'episode',
    grandparentTitle: 'Severance',
    parentTitle: 'Season 2',
    parentIndex: 2,
    index: 5,
    duration: 3_000_000,
    viewOffset: 1_200_000,
};
const MOVIE: PlexItem = {
    ratingKey: '12',
    title: 'Arrival',
    type: 'movie',
    year: 2016,
    duration: 6_000_000,
    viewOffset: 60_000,
    addedAt: Date.UTC(2026, 11, 15, 9) / 1000,
};
const SEASON: PlexItem = {
    ratingKey: '13',
    title: 'Season 3',
    type: 'season',
    parentTitle: 'The Bear',
    index: 3,
    addedAt: Date.UTC(2026, 11, 13, 12) / 1000,
};
const SESSION: PlexSession = {
    ...EPISODE,
    User: { title: 'Alice' },
    Player: { title: 'Living room TV', state: 'paused' },
};

function createPlex(answers: Record<string, () => Response> = {}) {
    const requests: { url: URL; headers: Headers }[] = [];
    const allAnswers: Record<string, () => Response> = {
        '/identity': () =>
            Response.json({
                MediaContainer: { machineIdentifier: 'machine-1' },
            }),
        '/hubs/continueWatching/items': () => containerOf([MOVIE, EPISODE]),
        '/library/recentlyAdded': () => containerOf([MOVIE, SEASON]),
        '/status/sessions': () => containerOf([SESSION]),
        ...answers,
    };
    const fetch: ExtensionContext['fetch'] = (input, init) => {
        const url = new URL(input);

        requests.push({ url, headers: new Headers(init?.headers) });

        return Promise.resolve(
            allAnswers[url.pathname]?.() ?? new Response('', { status: 404 }),
        );
    };

    return { fetch, requests };
}

function containerOf(items: PlexItem[]): Response {
    return Response.json({ MediaContainer: { Metadata: items } });
}

function createContext(
    settings: ExtensionContext['settings'],
    fetch: ExtensionContext['fetch'] = createPlex().fetch,
): ExtensionContext {
    return {
        fetch,
        cache: {
            get: () => Promise.resolve(undefined),
            set: () => Promise.resolve(),
            delete: () => Promise.resolve(),
        },
        settings: {
            service: 'plex',
            mode: 'next_up',
            url: PLEX_URL,
            api_key: TOKEN,
            item_count: 5,
            ...settings,
        },
    };
}

async function streamToHtml(context: ExtensionContext): Promise<string> {
    let html = '';

    for await (const piece of mediaServer.stream(
        { locale: { language: 'en' } },
        context,
    ))
        html += piece;

    return html;
}

describe('media server widget with Plex', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-12-15T12:00:00Z'));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('asks for a token while it is missing', async () => {
        const html = await mediaServer.render(
            { locale: {} },
            createContext({ api_key: '' }),
        );

        expect(html).toContain('No token yet.');
    });

    it('shows the next episodes without a username, leaving out movies', async () => {
        const { fetch, requests } = createPlex();
        const html = await streamToHtml(createContext({}, fetch));

        expect(requests[0].headers.get('X-Plex-Token')).toBe(TOKEN);
        expect(requests[0].headers.get('Accept')).toBe('application/json');
        expect(html).toContain('>Severance</span>');
        expect(html).toContain('S2 E5');
        expect(html).toContain('width="40%"');
        expect(html).toContain('>30 min left<');
        expect(html).not.toContain('Arrival');
    });

    it('shows the recently added items with when they were added', async () => {
        const { fetch, requests } = createPlex();
        const html = await streamToHtml(
            createContext({ mode: 'recently_added' }, fetch),
        );

        expect(requests[0].url.searchParams.get('X-Plex-Container-Size')).toBe(
            '5',
        );
        expect(html).toContain('>Arrival</span>');
        expect(html).toContain('3 hours ago');
        expect(html).toContain('>The Bear</span>');
        expect(html).toContain('>Season 3</span>');
    });

    it('shows what plays now, and who watches it where', async () => {
        const html = await streamToHtml(createContext({ mode: 'now_playing' }));

        expect(html).toContain('class="media-server-item is-paused"');
        expect(html).toContain('Alice on Living room TV');
        expect(html).toContain('width="40%"');
    });

    it('never puts the token in the page', async () => {
        for (const mode of ['next_up', 'recently_added', 'now_playing'])
            expect(await streamToHtml(createContext({ mode }))).not.toContain(
                TOKEN,
            );
    });

    it.each(['/web', '/web/index.html#!/server/machine-1'])(
        'asks the API beside the web app when the address ends in %s',
        async (webAppPath) => {
            const { fetch, requests } = createPlex();
            const html = await streamToHtml(
                createContext({ url: `${PLEX_URL}${webAppPath}` }, fetch),
            );

            expect(requests.map(({ url }) => url.pathname)).toEqual([
                '/hubs/continueWatching/items',
                '/identity',
            ]);
            expect(html).toContain(`${WEB_APP_URL}/details`);
        },
    );

    it('says when nothing plays, which Plex answers without a list', async () => {
        const { fetch } = createPlex({
            '/status/sessions': () =>
                Response.json({ MediaContainer: { size: 0 } }),
        });

        expect(
            await streamToHtml(createContext({ mode: 'now_playing' }, fetch)),
        ).toContain('Nothing is playing right now.');
    });

    it('says when Plex refuses the token', async () => {
        const { fetch } = createPlex({
            '/hubs/continueWatching/items': () =>
                new Response('', { status: 401 }),
        });

        expect(await streamToHtml(createContext({}, fetch))).toContain(
            'Plex refused the token.',
        );
    });
});

describe('toMediaItem', () => {
    it("links to the item in the server's web app", () => {
        expect(toMediaItem(MOVIE, WEB_APP_URL).url).toBe(
            `${WEB_APP_URL}/details?key=%2Flibrary%2Fmetadata%2F12`,
        );
    });

    it('names the artist of an album and of a song', () => {
        const album = {
            ratingKey: '14',
            title: 'Homogenic',
            type: 'album',
            parentTitle: 'Björk',
        };
        const song = {
            ratingKey: '15',
            title: 'Jóga',
            type: 'track',
            parentTitle: 'Homogenic',
            grandparentTitle: 'Björk',
        };

        expect(toMediaItem(album, WEB_APP_URL).artistName).toBe('Björk');
        expect(toMediaItem(song, WEB_APP_URL).artistName).toBe('Björk');
        expect(
            toMediaItem({ ...song, originalTitle: 'Tricky' }, WEB_APP_URL)
                .artistName,
        ).toBe('Tricky');
    });
});
