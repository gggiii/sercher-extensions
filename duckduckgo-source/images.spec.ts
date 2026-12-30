import { describe, expect, it } from 'vitest';
import { parseImageResults } from './images.js';

describe('parseImageResults', () => {
    it('maps the image endpoint fields', () => {
        const results = parseImageResults([
            {
                title: ' Ferris ',
                url: 'https://example.com/ferris',
                image: 'https://example.com/ferris.png',
                thumbnail: 'https://tse.mm.bing.net/th?id=1',
                width: 800,
                height: 600,
            },
        ]);

        expect(results).toEqual([
            {
                url: 'https://example.com/ferris',
                title: 'Ferris',
                imageUrl: 'https://example.com/ferris.png',
                thumbnailUrl: 'https://tse.mm.bing.net/th?id=1',
                width: 800,
                height: 600,
            },
        ]);
    });

    it('skips images missing a page, image or thumbnail URL', () => {
        expect(
            parseImageResults([
                {
                    url: 'https://example.com',
                    image: 'https://example.com/a.png',
                },
            ]),
        ).toEqual([]);
    });
});
