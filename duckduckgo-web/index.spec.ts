import { findRegion, parseWebResults } from './index.js';

function buildResultHtml(target: string, icon = ''): string {
    const href = `//duckduckgo.com/l/?uddg=${encodeURIComponent(target)}`;

    return [
        '<div class="result results_links web-result">',
        icon && `<img class="result__icon__img" src="${icon}">`,
        `<a class="result__a" href="${href}">Title</a>`,
        '<a class="result__snippet">Snippet</a>',
        '</div>',
    ].join('');
}

describe('findRegion', () => {
    it('searches all regions without one', () => {
        expect(findRegion({})).toBe('wt-wt');
        expect(findRegion({ language: 'de' })).toBe('wt-wt');
    });

    it('pairs the region with the language', () => {
        expect(findRegion({ language: 'fr', region: 'CH' })).toBe('ch-fr');
    });

    it("falls back to the region's first language", () => {
        expect(findRegion({ region: 'CH' })).toBe('ch-de');
        expect(findRegion({ language: 'en', region: 'DE' })).toBe('de-de');
    });

    it("uses DuckDuckGo's own country codes", () => {
        expect(findRegion({ language: 'en', region: 'GB' })).toBe('uk-en');
    });

    it('searches all regions for one DuckDuckGo lacks', () => {
        expect(findRegion({ region: 'EG' })).toBe('wt-wt');
    });
});

describe('parseWebResults', () => {
    it('reads URL, title, snippet and favicon of each result', () => {
        const html = buildResultHtml(
            'https://rust-lang.org/',
            '//external-content.duckduckgo.com/ip3/rust-lang.org.ico',
        );

        expect(parseWebResults(html)).toEqual([
            {
                url: 'https://rust-lang.org/',
                title: 'Title',
                description: 'Snippet',
                faviconUrl:
                    'https://external-content.duckduckgo.com/ip3/rust-lang.org.ico',
            },
        ]);
    });

    it('leaves the favicon out when the result has none', () => {
        const [parsed] = parseWebResults(buildResultHtml('https://example.com/'));

        expect(parsed.faviconUrl).toBeUndefined();
    });

    it('throws on a bot challenge', () => {
        const html = '<div class="anomaly-modal__modal"></div>';

        expect(() => parseWebResults(html)).toThrow('bot challenge');
    });
});
