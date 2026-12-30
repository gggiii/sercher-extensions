import type { SearchLocale } from '../vendor-types.js';
import { buildSearchUrl, parseWebResults } from './index.js';

function query(text: string, locale: SearchLocale, page = 1) {
    return { text, locale, safeSearch: false, page };
}

describe('buildSearchUrl', () => {
    it('defaults to English without a locale', () => {
        expect(buildSearchUrl(query('rust', {}))).toBe(
            'https://www.google.com/search?hl=en&q=rust&safe=off',
        );
    });

    it('restricts the language and searches from the region', () => {
        const params = new URL(
            buildSearchUrl(query('rust', { language: 'de', region: 'AT' })),
        ).searchParams;

        expect(params.get('hl')).toBe('de');
        expect(params.get('lr')).toBe('lang_de');
        expect(params.get('gl')).toBe('AT');
    });

    it("uses Google's own code where it differs", () => {
        const params = new URL(buildSearchUrl(query('x', { language: 'he' })))
            .searchParams;

        expect(params.get('lr')).toBe('lang_iw');
    });

    it('offsets later pages by ten results each', () => {
        const params = new URL(buildSearchUrl(query('x', {}, 3))).searchParams;

        expect(params.get('start')).toBe('20');
    });

    it('limits results to the time range', () => {
        const params = new URL(
            buildSearchUrl({ ...query('x', {}), timeRange: 'week' }),
        ).searchParams;

        expect(params.get('tbs')).toBe('qdr:w');
    });
});

function resultBlock(href: string, title: string, snippet: string): string {
    return [
        '<div class="MjjYud"><div class="g"><div data-hveid="CA">',
        `<a href="${href}"><h3>${title}</h3><cite>${href}</cite></a>`,
        `<div class="VwiC3b">${snippet}</div>`,
        '</div></div></div>',
    ].join('');
}

function resultsPage(...blocks: string[]): string {
    return `<div id="search"><div id="rso">${blocks.join('')}</div></div>`;
}

describe('parseWebResults', () => {
    it('reads title, URL and snippet of each result', () => {
        const html = resultsPage(
            resultBlock('https://www.rust-lang.org/', 'Rust', 'A language'),
            resultBlock(
                'https://doc.rust-lang.org/book/',
                'The Book',
                'Learn Rust',
            ),
        );

        expect(parseWebResults(html)).toEqual([
            {
                url: 'https://www.rust-lang.org/',
                title: 'Rust',
                description: 'A language',
            },
            {
                url: 'https://doc.rust-lang.org/book/',
                title: 'The Book',
                description: 'Learn Rust',
            },
        ]);
    });

    it('unwraps /url redirect links', () => {
        const html = resultsPage(
            resultBlock('/url?q=https://example.com/a&amp;sa=U', 'Example', ''),
        );

        expect(parseWebResults(html)[0].url).toBe('https://example.com/a');
    });

    it('skips links back to Google searches', () => {
        const html = resultsPage(
            resultBlock('/search?q=related', 'Related', ''),
            resultBlock('https://support.google.com/', 'Support', ''),
        );

        expect(parseWebResults(html).map((result) => result.url)).toEqual([
            'https://support.google.com/',
        ]);
    });

    it('throws on a bot challenge', () => {
        const html = '<form id="captcha-form" action="index"></form>';

        expect(() => parseWebResults(html)).toThrow('bot challenge');
    });

    it('throws on the consent page', () => {
        const html = '<form action="https://consent.google.com/save"></form>';

        expect(() => parseWebResults(html)).toThrow('consent');
    });

    it('throws when the page needs JavaScript', () => {
        const html = '<noscript><meta http-equiv="refresh"></noscript>';

        expect(() => parseWebResults(html)).toThrow('JavaScript');
    });
});
