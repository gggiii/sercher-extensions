import { describe, expect, it } from 'vitest';
import type {
    ExtensionContext,
    SearchQuery,
    SourceType,
} from '../vendor-types.js';
import duckDuckGo from './index.js';

const TOKEN_PAGE = '<script>vqd="4-123"</script>';

function createContext(endpointAnswer: unknown = { results: [] }) {
    const requestedUrls: URL[] = [];
    const context: ExtensionContext = {
        fetch: (input) => {
            const url = new URL(input);

            requestedUrls.push(url);

            return Promise.resolve(
                url.pathname.endsWith('.js')
                    ? Response.json(endpointAnswer)
                    : new Response(TOKEN_PAGE),
            );
        },
        cache: {
            get: () => Promise.resolve(undefined),
            set: () => Promise.resolve(),
            delete: () => Promise.resolve(),
        },
        settings: {},
    };

    return { context, requestedUrls };
}

function queryFor(
    type: SourceType,
    overrides: Partial<SearchQuery> = {},
): SearchQuery {
    return {
        text: 'rover',
        type,
        locale: {},
        safeSearch: true,
        page: 1,
        ...overrides,
    };
}

describe('duckduckgo source', () => {
    it('reads web results from the page that needs no token', async () => {
        const { context, requestedUrls } = createContext();

        await duckDuckGo.search(queryFor('web'), context);

        expect(requestedUrls.map((url) => url.host)).toEqual([
            'html.duckduckgo.com',
        ]);
    });

    it.each([
        ['image', '/i.js'],
        ['news', '/news.js'],
        ['video', '/v.js'],
    ] as const)(
        'asks the %s endpoint with the search page token',
        async (type, path) => {
            const { context, requestedUrls } = createContext();

            await duckDuckGo.search(queryFor(type), context);

            const [searchPageUrl, endpointUrl] = requestedUrls;

            expect(searchPageUrl.pathname).toBe('/');
            expect(endpointUrl.pathname).toBe(path);
            expect(endpointUrl.searchParams.get('vqd')).toBe('4-123');
            expect(endpointUrl.searchParams.get('p')).toBe('1');
            expect(endpointUrl.searchParams.has('s')).toBe(false);
        },
    );

    it.each([
        ['image', '100'],
        ['news', '30'],
        ['video', '60'],
    ] as const)(
        'starts the second %s page after the first',
        async (type, offset) => {
            const { context, requestedUrls } = createContext();

            await duckDuckGo.search(
                queryFor(type, { page: 2, safeSearch: false }),
                context,
            );

            expect(requestedUrls[1].searchParams.get('s')).toBe(offset);
            expect(requestedUrls[1].searchParams.get('p')).toBe('-1');
        },
    );

    it.each(['image', 'news', 'video'] as const)(
        'asks the %s endpoint for the region of the locale',
        async (type) => {
            const { context, requestedUrls } = createContext();

            await duckDuckGo.search(
                queryFor(type, { locale: { language: 'de', region: 'AT' } }),
                context,
            );

            expect(requestedUrls[1].searchParams.get('l')).toBe('at-de');
        },
    );

    it('searches news in all regions when DuckDuckGo has none for the region', async () => {
        const { context, requestedUrls } = createContext();

        await duckDuckGo.search(
            queryFor('news', { locale: { language: 'sk', region: 'SK' } }),
            context,
        );

        expect(requestedUrls[1].searchParams.get('l')).toBe('wt-wt');
    });

    it('limits news and videos to the time range, each in its own param', async () => {
        const news = createContext();
        const videos = createContext();

        await duckDuckGo.search(
            queryFor('news', { timeRange: 'year' }),
            news.context,
        );
        await duckDuckGo.search(
            queryFor('video', { timeRange: 'week' }),
            videos.context,
        );

        expect(news.requestedUrls[1].searchParams.get('df')).toBe('y');
        expect(videos.requestedUrls[1].searchParams.get('f')).toBe(
            'publishedAfter:w',
        );
    });

    it('throws when an endpoint answers without results', async () => {
        const { context } = createContext({});

        await expect(
            duckDuckGo.search(queryFor('image'), context),
        ).rejects.toThrow('no image data');
    });
});
