import { describe, expect, it } from 'vitest';
import { parseNewsResults } from './news.js';

describe('parseNewsResults', () => {
    it('maps the news endpoint fields', () => {
        const results = parseNewsResults([
            {
                title: ' Rover lands ',
                url: 'https://example.com/rover',
                excerpt: 'The <b>rover</b> isn&#x27;t lost',
                date: 1797076800,
                source: 'Example News',
                image: 'https://example.com/rover.jpg',
            },
        ]);

        expect(results).toEqual([
            {
                url: 'https://example.com/rover',
                title: 'Rover lands',
                description: "The rover isn't lost",
                publishedAt: '2026-12-12T12:00:00.000Z',
                publisher: 'Example News',
                thumbnailUrl: 'https://example.com/rover.jpg',
            },
        ]);
    });

    it('skips articles missing a URL or title', () => {
        expect(
            parseNewsResults([{ url: 'https://example.com' }, { title: 'A' }]),
        ).toEqual([]);
    });
});
