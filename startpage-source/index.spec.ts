import { describe, expect, it, vi } from 'vitest';
import type { Cache, ExtensionContext } from '../vendor-types.js';
import startpage, {
    buildSearchUrl,
    findRegion,
    parseWebResults,
} from './index.js';

function serpPage(mainline: unknown[]): string {
    const props = JSON.stringify({
        render: { presenter: { regions: { mainline } } },
    });

    return [
        '<html><body><script>',
        `React.createElement(UIStartpage.AppSerpWeb, ${props}),`,
        '</script></body></html>',
    ].join('\n');
}

function webBlock(...results: unknown[]) {
    return { display_type: 'web-google', results };
}

function challengePage(difficulty: number): string {
    const challenge = JSON.stringify({
        rules: { algorithm: 'fast', difficulty },
        challenge: { id: 'abc-123', randomData: 'f00d', difficulty },
    });

    return [
        `<script id="anubis_challenge" type="application/json">${challenge}\n</script>`,
        '<script id="anubis_base_prefix" type="application/json">""\n</script>',
    ].join('');
}

describe('buildSearchUrl', () => {
    function searchQuery(text: string, overrides = {}) {
        return { text, locale: {}, safeSearch: false, page: 1, ...overrides };
    }

    it('sends only the query and filter level without a locale', () => {
        expect(buildSearchUrl(searchQuery('a b'))).toBe(
            'https://www.startpage.com/sp/search?query=a+b&cat=web&pl=opensearch&qadf=none',
        );
    });

    it("names the language Startpage's way", () => {
        const params = new URL(
            buildSearchUrl(searchQuery('x', { locale: { language: 'de' } })),
        ).searchParams;

        expect(params.get('language')).toBe('deutsch');
        expect(params.get('lui')).toBe('deutsch');
    });

    it('limits results to the time range', () => {
        const params = new URL(
            buildSearchUrl(searchQuery('x', { timeRange: 'month' })),
        ).searchParams;

        expect(params.get('with_date')).toBe('m');
    });
});

describe('findRegion', () => {
    it('pairs the region with the language', () => {
        expect(findRegion({ language: 'fr', region: 'CH' })).toBe('fr_CH');
        expect(findRegion({ language: 'zh', region: 'TW' })).toBe('zh-TW_TW');
    });

    it("falls back to the region's first language", () => {
        expect(findRegion({ region: 'CH' })).toBe('de_CH');
    });

    it('leaves the region unset without one or for one Startpage lacks', () => {
        expect(findRegion({ language: 'de' })).toBeUndefined();
        expect(findRegion({ region: 'IS' })).toBeUndefined();
    });
});

describe('parseWebResults', () => {
    it('reads web results from the page data', () => {
        const html = serpPage([
            {
                display_type: 'ads-top',
                results: [{ url: 'https://ad.example/' }],
            },
            webBlock(
                {
                    clickUrl: 'https://www.rust-lang.org/',
                    title: 'The <b>Rust</b> Language',
                    description: 'A <b>language</b> &amp; more',
                },
                { url: 'https://doc.rust-lang.org/book/', title: 'The Book' },
            ),
        ]);

        expect(parseWebResults(html)).toEqual([
            {
                url: 'https://www.rust-lang.org/',
                title: 'The Rust Language',
                description: 'A language & more',
            },
            {
                url: 'https://doc.rust-lang.org/book/',
                title: 'The Book',
                description: '',
            },
        ]);
    });

    it("unwraps Startpage's redirect links", () => {
        const html = serpPage([
            webBlock({
                clickUrl: '/do/d/search?url=https%3A%2F%2Fexample.com%2Fa&sc=x',
                title: 'Example',
            }),
        ]);

        expect(parseWebResults(html)[0].url).toBe('https://example.com/a');
    });

    it('skips results without a title', () => {
        const html = serpPage([webBlock({ url: 'https://example.com/' })]);

        expect(parseWebResults(html)).toEqual([]);
    });

    it('returns nothing when Startpage found nothing', () => {
        const html = serpPage([{ display_type: 'notice-noresults-empty' }]);

        expect(parseWebResults(html)).toEqual([]);
    });

    it('throws on the Anubis challenge', () => {
        expect(() => parseWebResults(challengePage(4))).toThrow(
            'JavaScript challenge',
        );
    });

    it('throws on a page without results data', () => {
        expect(() => parseWebResults('<html></html>')).toThrow(
            'no results page',
        );
    });
});

describe('search', () => {
    function memoryCache(): Cache {
        const values = new Map<string, unknown>();

        return {
            get: async <T>(key: string) => values.get(key) as T | undefined,
            set: async (key, value) => void values.set(key, value),
            delete: async (key) => void values.delete(key),
        };
    }

    it('passes the Anubis challenge and reuses its cookies', async () => {
        const results = serpPage([
            webBlock({ url: 'https://www.rust-lang.org/', title: 'Rust' }),
        ]);
        const fetch = vi.fn(async (input: string | URL, init?: RequestInit) => {
            const url = new URL(input);
            const cookie = new Headers(init?.headers).get('cookie');

            if (url.pathname.endsWith('/pass-challenge')) {
                expect(init?.redirect).toBe('manual');
                expect(url.searchParams.get('id')).toBe('abc-123');
                expect(cookie).toBe('verify=1');

                return new Response(null, {
                    status: 302,
                    headers: [['set-cookie', 'auth=ok; Path=/; HttpOnly']],
                });
            }

            if (cookie === 'verify=1; auth=ok') return new Response(results);

            return new Response(challengePage(1), {
                headers: [['set-cookie', 'verify=1; Path=/']],
            });
        });
        const context: ExtensionContext = {
            fetch,
            cache: memoryCache(),
            settings: {},
        };
        const query = {
            text: 'rust',
            type: 'web' as const,
            locale: {},
            safeSearch: false,
            page: 1,
        };

        expect(await startpage.search(query, context)).toHaveLength(1);
        expect(await startpage.search(query, context)).toHaveLength(1);
        expect(fetch).toHaveBeenCalledTimes(4);
    });
});
