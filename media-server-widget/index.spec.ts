import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExtensionContext } from '../vendor-types.js';
import mediaServer, {
    describeItem,
    formatDuration,
    formatEpisodeCode,
} from './index.js';
import {
    type JellyfinItem,
    type JellyfinSession,
    toMediaItem,
} from './jellyfin.js';
import type { MediaItem } from './media-server.js';

const JELLYFIN_URL = 'https://jellyfin.example.com';
const SETTINGS = {
    service: 'jellyfin',
    mode: 'next_up',
    url: `${JELLYFIN_URL}/`,
    api_key: 'secret-key',
    username: 'Alice',
    item_count: 5,
};

const EPISODE: JellyfinItem = {
    Id: 'episode-1',
    Name: 'The Pilot',
    Type: 'Episode',
    ServerId: 'server-1',
    SeriesName: 'Severance',
    SeriesId: 'series-1',
    SeriesPrimaryImageTag: 'series-poster',
    ParentIndexNumber: 2,
    IndexNumber: 5,
    ImageTags: { Primary: 'episode-still' },
    UserData: { PlayedPercentage: 40 },
    DateCreated: '2026-12-13T12:00:00.000Z',
    RunTimeTicks: 30_000_000_000,
};
const MOVIE: JellyfinItem = {
    Id: 'movie-1',
    Name: 'Arrival',
    Type: 'Movie',
    ProductionYear: 2016,
    ImageTags: { Primary: 'movie-poster' },
    BackdropImageTags: ['movie-backdrop'],
    DateCreated: '2026-12-15T09:00:00.000Z',
};
const SESSIONS: JellyfinSession[] = [
    { UserName: 'Bob', DeviceName: 'Phone' },
    {
        UserName: 'Alice',
        DeviceName: 'Living room TV',
        NowPlayingItem: EPISODE,
        PlayState: { PositionTicks: 7_500_000_000, IsPaused: true },
    },
];

type Fetch = ExtensionContext['fetch'];

function createJellyfin(answers: Record<string, () => Response> = {}) {
    const requests: { url: URL; init?: RequestInit }[] = [];
    const defaultAnswers: Record<string, () => Response> = {
        '/Users': () => Response.json([{ Id: 'user-1', Name: 'alice' }]),
        '/Shows/NextUp': () => Response.json({ Items: [EPISODE] }),
        '/Items/Latest': () => Response.json([MOVIE, EPISODE]),
        '/Sessions': () => Response.json(SESSIONS),
    };

    const fetch: Fetch = (input, init) => {
        const url = new URL(String(input));
        const answer = answers[url.pathname] ?? defaultAnswers[url.pathname];

        requests.push({ url, init });

        return Promise.resolve(
            answer ? answer() : new Response('Not found', { status: 404 }),
        );
    };

    return { fetch, requests };
}

function createContext(
    settings: ExtensionContext['settings'],
    fetch: Fetch = createJellyfin().fetch,
): ExtensionContext {
    return {
        fetch,
        cache: {
            get: () => Promise.resolve(undefined),
            set: () => Promise.resolve(),
            delete: () => Promise.resolve(),
        },
        settings: { ...SETTINGS, ...settings },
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

describe('media server widget', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-12-15T12:00:00Z'));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('asks for the server and its API key while they are missing', async () => {
        const noUrl = createContext({ url: '' });
        const noApiKey = createContext({ api_key: '' });

        expect(await mediaServer.render({ locale: {} }, noUrl)).toContain(
            'No server yet.',
        );
        expect(await mediaServer.render({ locale: {} }, noApiKey)).toContain(
            'No API key yet.',
        );
        expect(await streamToHtml(noUrl)).toBe('');
    });

    it('renders a loading shell titled by the mode, linking to the server', async () => {
        const html = await mediaServer.render(
            { locale: {} },
            createContext({ mode: 'recently_added' }),
        );

        expect(html).toContain('data-stream-target');
        expect(html).toContain(`<a href="${JELLYFIN_URL}">Recently added</a>`);
        expect(html).toContain('class="ui-loading">Loading…');
    });

    it('shows next up for the named user, with the API key and progress', async () => {
        const jellyfin = createJellyfin();
        const html = await streamToHtml(createContext({}, jellyfin.fetch));
        const nextUpRequest = jellyfin.requests.find(
            (request) => request.url.pathname === '/Shows/NextUp',
        );

        expect(nextUpRequest?.url.searchParams.get('userId')).toBe('user-1');
        expect(nextUpRequest?.url.searchParams.get('limit')).toBe('5');
        expect(
            new Headers(nextUpRequest?.init?.headers).get('Authorization'),
        ).toBe('MediaBrowser Token="secret-key"');
        expect(html).toContain('class="media-server-items is-landscape"');
        expect(html).toContain('>Severance</span>');
        expect(html).toContain(
            '<span class="media-server-detail-part">S2 E5</span><span class="media-server-detail-part">The Pilot</span>',
        );
        expect(html).toContain('width="40%"');
        expect(html).toContain('>30 min left<');
        expect(html).toContain(
            `${JELLYFIN_URL}/Items/episode-1/Images/Primary?tag=episode-still`,
        );
    });

    it('shows the recently added items as posters with when they were added', async () => {
        const html = await streamToHtml(
            createContext({ mode: 'recently_added' }),
        );

        expect(html).toContain('class="media-server-items is-poster"');
        expect(html).toContain(
            `${JELLYFIN_URL}/Items/movie-1/Images/Primary?tag=movie-poster`,
        );
        expect(html).toContain(
            `${JELLYFIN_URL}/Items/series-1/Images/Primary?tag=series-poster`,
        );
        expect(html).toContain(
            '<span class="media-server-detail-part">2016</span>',
        );
        expect(html).toContain('3 hours ago');
        expect(html).toContain('2 days ago');
    });

    it('opens the server in a new tab when set to', async () => {
        const html = await streamToHtml(
            createContext({ open_in_new_tab: true }),
        );

        expect(html).toContain(
            '<a href="https://jellyfin.example.com" target="_blank" rel="noopener noreferrer">Next up</a>',
        );
    });

    it('shows what plays now, who watches it where, and leaves out idle devices', async () => {
        const jellyfin = createJellyfin();
        const html = await streamToHtml(
            createContext(
                { mode: 'now_playing', username: '' },
                jellyfin.fetch,
            ),
        );

        expect(
            jellyfin.requests.map((request) => request.url.pathname),
        ).toEqual(['/Sessions']);
        expect(html).toContain('class="media-server-item is-paused"');
        expect(html).toContain('aria-label="Paused"');
        expect(html).toContain(
            '<span class="media-server-detail-part">Alice on Living room TV</span>',
        );
        expect(html).toContain('width="25%"');
        expect(html).toContain('>38 min left<');
        expect(html).not.toContain('Bob');
    });

    it('says when there is nothing to show', async () => {
        const jellyfin = createJellyfin({
            '/Sessions': () => Response.json([]),
        });
        const html = await streamToHtml(
            createContext({ mode: 'now_playing' }, jellyfin.fetch),
        );

        expect(html).toContain('Nothing is playing right now.');
    });

    it('says why the items could not load', async () => {
        const refusing = createJellyfin({
            '/Users': () => new Response('', { status: 401 }),
        });

        expect(await streamToHtml(createContext({}, refusing.fetch))).toContain(
            'Jellyfin refused the API key.',
        );
        expect(
            await streamToHtml(createContext({ username: 'carol' })),
        ).toContain('Jellyfin has no user named &quot;carol&quot;.');
        expect(await streamToHtml(createContext({ username: '' }))).toContain(
            'Set the &quot;username&quot; whose items to show.',
        );
    });
});

describe('toMediaItem', () => {
    it("links to the item in Jellyfin's web app", () => {
        expect(toMediaItem(EPISODE, JELLYFIN_URL).url).toBe(
            `${JELLYFIN_URL}/web/#/details?id=episode-1&serverId=server-1`,
        );
    });

    it("gives an episode its show's poster and its own still", () => {
        const item = toMediaItem(EPISODE, JELLYFIN_URL);

        expect(item.posterUrl).toContain(
            '/Items/series-1/Images/Primary?tag=series-poster',
        );
        expect(item.thumbnailUrl).toContain(
            '/Items/episode-1/Images/Primary?tag=episode-still',
        );
    });

    it('gives a movie its backdrop as its landscape picture', () => {
        expect(toMediaItem(MOVIE, JELLYFIN_URL).thumbnailUrl).toContain(
            '/Items/movie-1/Images/Backdrop?tag=movie-backdrop',
        );
    });
});

describe('describeItem', () => {
    const base: MediaItem = { kind: 'other', title: 'Thing', url: '' };

    it('names an episode by its show, with its code and own name', () => {
        const episode = {
            ...base,
            kind: 'episode',
            title: 'Pilot',
            seriesName: 'Show',
            seasonNumber: 1,
            episodeNumber: 2,
        } as const;

        expect(describeItem(episode)).toEqual({
            title: 'Show',
            detailParts: ['S1 E2', 'Pilot'],
        });
    });

    it('gives a movie its year and a song its artist', () => {
        expect(
            describeItem({ ...base, kind: 'movie', year: 2016 }).detailParts,
        ).toEqual(['2016']);
        expect(
            describeItem({ ...base, kind: 'audio', artistName: 'Björk' })
                .detailParts,
        ).toEqual(['Björk']);
    });
});

describe('formatEpisodeCode', () => {
    it('leaves out what the server does not number', () => {
        const base: MediaItem = { kind: 'episode', title: '', url: '' };

        expect(
            formatEpisodeCode({ ...base, seasonNumber: 0, episodeNumber: 3 }),
        ).toBe('S0 E3');
        expect(formatEpisodeCode({ ...base, episodeNumber: 3 })).toBe('E3');
        expect(formatEpisodeCode(base)).toBe('');
    });
});

describe('formatDuration', () => {
    it('rounds up to the minute and adds hours past an hour', () => {
        expect(formatDuration(5)).toBe('1 min');
        expect(formatDuration(37 * 60 + 30)).toBe('38 min');
        expect(formatDuration(2 * 3600)).toBe('2 h');
        expect(formatDuration(3600 + 20 * 60)).toBe('1 h 20 min');
    });
});
