import { describe, expect, it, vi } from 'vitest';
import type { SearchQuery } from '../vendor-types.js';
import {
    buildSearchUrl,
    newsTimeRangeParams,
    parseImageResults,
    parseNewsResults,
    parseWebResults,
    publishedFromAge,
    withLanguageOperator,
} from './index.js';

const BASE_URL = 'https://www.bing.com/search';

function query(overrides: Partial<SearchQuery> = {}): SearchQuery {
    return {
        text: 'x',
        type: 'web',
        locale: {},
        safeSearch: false,
        page: 1,
        ...overrides,
    };
}

describe('buildSearchUrl', () => {
    it('sends only the query and adult level without a locale', () => {
        expect(buildSearchUrl(BASE_URL, query({ text: 'a b' }), 10)).toBe(
            `${BASE_URL}?q=a+b&adlt=off`,
        );
    });

    it('asks for strict filtering with safe search on', () => {
        const params = new URL(
            buildSearchUrl(BASE_URL, query({ safeSearch: true }), 10),
        ).searchParams;

        expect(params.get('adlt')).toBe('strict');
    });

    it('sets language, country and market', () => {
        const params = new URL(
            buildSearchUrl(
                BASE_URL,
                query({ locale: { language: 'de', region: 'AT' } }),
                10,
            ),
        ).searchParams;

        expect(params.get('setlang')).toBe('de');
        expect(params.get('cc')).toBe('AT');
        expect(params.get('mkt')).toBe('de-AT');
    });

    it('starts later pages at the 1-based position of their first result', () => {
        const params = new URL(buildSearchUrl(BASE_URL, query({ page: 3 }), 10))
            .searchParams;

        expect(params.get('first')).toBe('21');
    });

    it('appends extra params last', () => {
        expect(
            buildSearchUrl(BASE_URL, query(), 10, { qft: 'interval="7"' }),
        ).toBe(`${BASE_URL}?q=x&adlt=off&qft=interval%3D%227%22`);
    });
});

describe('withLanguageOperator', () => {
    it('restricts results to the chosen language', () => {
        expect(
            withLanguageOperator(
                query({ text: 'dog', locale: { language: 'cs' } }),
            ),
        ).toBe('dog language:cs');
        expect(withLanguageOperator(query({ text: 'dog' }))).toBe('dog');
    });
});

describe('parseWebResults', () => {
    it('leaves the read more link out of the snippet', () => {
        const html = [
            '<li class="b_algo"><h2><a href="https://example.com/">Dog</a></h2>',
            '<div class="b_caption"><p>The dog is a mammal …',
            '<a class="b_algoReadMore" href="https://example.com/">Další informace</a>',
            '</p></div></li>',
        ].join('');

        expect(parseWebResults(html)[0].description).toBe(
            'The dog is a mammal …',
        );
    });

    it('decodes the real URL out of a wrapped link without Buffer', () => {
        const encodedUrl =
            'aHR0cHM6Ly9leGFtcGxlLmNvbS9jYWbDqT9xPWRvZyZwYWdlPTI';
        const html = [
            '<li class="b_algo"><h2>',
            `<a href="https://www.bing.com/ck/a?!&amp;u=a1${encodedUrl}&amp;ntb=1">Dog</a>`,
            '</h2></li>',
        ].join('');

        vi.stubGlobal('Buffer', undefined);
        const results = parseWebResults(html);

        vi.unstubAllGlobals();

        expect(results[0].url).toBe('https://example.com/café?q=dog&page=2');
    });
});

describe('parseImageResults', () => {
    function imageTile(metadata: object, info: string): string {
        const attribute = JSON.stringify(metadata).replaceAll('"', '&quot;');

        return `<li><a class="iusc" m="${attribute}"></a><div class="img_info">${info}</div></li>`;
    }

    it('reads the image, its page and its size from each tile', () => {
        const html = imageTile(
            {
                purl: 'https://example.com/dogs',
                murl: 'https://example.com/dog.jpg',
                turl: 'https://tse.mm.bing.net/th?id=1',
                t: ' Dog ',
            },
            '1920 × 1080 · jpeg',
        );

        expect(parseImageResults(html)).toEqual([
            {
                url: 'https://example.com/dogs',
                title: 'Dog',
                imageUrl: 'https://example.com/dog.jpg',
                thumbnailUrl: 'https://tse.mm.bing.net/th?id=1',
                width: 1920,
                height: 1080,
            },
        ]);
    });

    it('skips tiles without an image and leaves out a missing size', () => {
        const html = [
            imageTile({ purl: 'https://example.com/' }, ''),
            imageTile(
                { purl: 'https://example.com/', murl: 'm', turl: 't' },
                'jpeg',
            ),
        ].join('');

        expect(parseImageResults(html)).toEqual([
            {
                url: 'https://example.com/',
                title: '',
                imageUrl: 'm',
                thumbnailUrl: 't',
                width: undefined,
                height: undefined,
            },
        ]);
    });
});

const NOW = new Date('2026-12-12T12:00:00Z');

function newsCard(age: string, image: string): string {
    return [
        '<div class="news-card newsitem cardcommon" url="https://example.com/a"',
        ' data-url="https://example.com/a" data-title="Rover lands" data-author="Example News">',
        `<div class="news-card-body"><div class="image right"><a>${image}</a></div>`,
        '<div class="caption"><div class="source"><a aria-label="Search news from Example News"></a>',
        `<span tabindex="0" aria-label="${age}">3h</span></div>`,
        '<div class="snippet" title="It landed.">It landed.</div></div></div></div>',
    ].join('');
}

describe('parseNewsResults', () => {
    it('reads each news card', () => {
        const html = newsCard(
            '3 hours ago',
            '<img data-src-hq="//th.bing.com/th?id=ONUT.1&amp;pid=News">',
        );

        expect(parseNewsResults(html, NOW)).toEqual([
            {
                url: 'https://example.com/a',
                title: 'Rover lands',
                description: 'It landed.',
                publishedAt: '2026-12-12T09:00:00.000Z',
                publisher: 'Example News',
                thumbnailUrl: 'https://th.bing.com/th?id=ONUT.1&pid=News',
            },
        ]);
    });

    it('resolves lazily loaded thumbnails against Bing', () => {
        const html = newsCard(
            '1 day ago',
            '<img data-src="/th?id=ONUT.2&amp;pid=News">',
        );

        expect(parseNewsResults(html, NOW)[0].thumbnailUrl).toBe(
            'https://www.bing.com/th?id=ONUT.2&pid=News',
        );
    });

    it('leaves out a date in the market format and a missing thumbnail', () => {
        const [result] = parseNewsResults(newsCard('18/11/2026', ''), NOW);

        expect(result.publishedAt).toBeUndefined();
        expect(result.thumbnailUrl).toBeUndefined();
    });
});

describe('publishedFromAge', () => {
    it('counts back from now', () => {
        expect(publishedFromAge('1 minute ago', NOW)).toBe(
            '2026-12-12T11:59:00.000Z',
        );
        expect(publishedFromAge('2 days ago', NOW)).toBe(
            '2026-12-10T12:00:00.000Z',
        );
    });

    it('returns nothing for other labels', () => {
        expect(publishedFromAge('Vor einem Tag', NOW)).toBeUndefined();
    });
});

describe('newsTimeRangeParams', () => {
    it("maps the time range to Bing's news interval", () => {
        expect(newsTimeRangeParams('day')).toEqual({ qft: 'interval="7"' });
        expect(newsTimeRangeParams('month')).toEqual({ qft: 'interval="9"' });
    });

    it('leaves the filter out for a year or no time range', () => {
        expect(newsTimeRangeParams('year')).toEqual({});
        expect(newsTimeRangeParams(undefined)).toEqual({});
    });
});
