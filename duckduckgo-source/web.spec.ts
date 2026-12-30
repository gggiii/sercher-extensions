import { describe, expect, it } from 'vitest';
import { parseWebResults } from './web.js';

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
        const [parsed] = parseWebResults(
            buildResultHtml('https://example.com/'),
        );

        expect(parsed.faviconUrl).toBeUndefined();
    });

    it('throws on a bot challenge', () => {
        const html = '<div class="anomaly-modal__modal"></div>';

        expect(() => parseWebResults(html)).toThrow('bot challenge');
    });
});
