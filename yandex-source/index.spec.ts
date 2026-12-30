import { describe, expect, it } from 'vitest';
import { parseImageResults, unblurThumbnail } from './index.js';

function entity(id: string, title: string, pageUrl: string) {
    return {
        id,
        image: `//avatars.mds.yandex.net/i?id=${id}`,
        origUrl: `https://example.com/${id}.jpg`,
        origWidth: 1000,
        origHeight: 800,
        snippet: { title, url: pageUrl },
    };
}

function resultsPage(
    keys: string[],
    entities: Record<string, unknown>,
): string {
    const state = JSON.stringify({
        initialState: { serpList: { items: { keys, entities } } },
    }).replaceAll('"', '&quot;');

    return `<div id="ImagesApp" data-state="${state}"></div>`;
}

describe('parseImageResults', () => {
    it('reads image results in the order Yandex ranked them', () => {
        const html = resultsPage(['b', 'a'], {
            a: entity('a', 'Ferris', 'https://example.com/ferris'),
            b: entity('b', 'Rust', 'https://example.com/rust'),
        });

        expect(parseImageResults(html)).toEqual([
            {
                url: 'https://example.com/rust',
                title: 'Rust',
                imageUrl: 'https://example.com/b.jpg',
                thumbnailUrl: 'https://avatars.mds.yandex.net/i?id=b',
                width: 1000,
                height: 800,
            },
            {
                url: 'https://example.com/ferris',
                title: 'Ferris',
                imageUrl: 'https://example.com/a.jpg',
                thumbnailUrl: 'https://avatars.mds.yandex.net/i?id=a',
                width: 1000,
                height: 800,
            },
        ]);
    });

    it('skips items without a page URL', () => {
        const html = resultsPage(['a'], {
            a: { ...entity('a', 'Ad', ''), snippet: {} },
        });

        expect(parseImageResults(html)).toEqual([]);
    });

    it('returns nothing when safe search filtered every result', () => {
        expect(parseImageResults(resultsPage([], {}))).toEqual([]);
    });

    it('throws on the captcha page', () => {
        const html =
            '<form method="POST" action="/checkcaptchafast?d=1"></form>';

        expect(() => parseImageResults(html)).toThrow('captcha');
    });

    it('throws on an unexpected page', () => {
        expect(() => parseImageResults('<p>hello</p>')).toThrow(
            'no image data',
        );
    });
});

describe('unblurThumbnail', () => {
    it('drops the blur params and keeps the rest of the thumbnail URL', () => {
        const result = {
            url: 'https://example.com/page',
            title: 'Photo',
            imageUrl: 'https://example.com/photo.jpg',
            thumbnailUrl:
                'https://avatars.mds.yandex.net/i?id=abc-images-thumbs&n=13&shower=30&blur=30',
        };

        expect(unblurThumbnail(result).thumbnailUrl).toBe(
            'https://avatars.mds.yandex.net/i?id=abc-images-thumbs&n=13',
        );
    });
});
