import { describe, expect, it } from 'vitest';
import { parseDurationSeconds, parseVideoResults } from './videos.js';

describe('parseVideoResults', () => {
    it('maps the video endpoint fields', () => {
        const results = parseVideoResults([
            {
                title: ' Rover lands ',
                content: 'https://www.youtube.com/watch?v=1',
                description: 'It landed.',
                duration: '5:22',
                published: '2026-12-08T18:00:22.0000000',
                uploader: 'Example Channel',
                images: {
                    small: 'https://tse.mm.bing.net/small',
                    medium: 'https://tse.mm.bing.net/medium',
                },
            },
        ]);

        expect(results).toEqual([
            {
                url: 'https://www.youtube.com/watch?v=1',
                title: 'Rover lands',
                description: 'It landed.',
                thumbnailUrl: 'https://tse.mm.bing.net/medium',
                durationSeconds: 322,
                publishedAt: '2026-12-08T18:00:22.0000000Z',
                author: 'Example Channel',
            },
        ]);
    });

    it('leaves out an empty duration, date and uploader', () => {
        const [result] = parseVideoResults([
            {
                title: 'Live',
                content: 'https://www.youtube.com/watch?v=2',
                duration: '',
                published: '',
                uploader: '',
            },
        ]);

        expect(result.durationSeconds).toBeUndefined();
        expect(result.publishedAt).toBeUndefined();
        expect(result.author).toBeUndefined();
    });

    it('skips videos missing a page URL or title', () => {
        expect(
            parseVideoResults([
                { content: 'https://example.com' },
                { title: 'A' },
            ]),
        ).toEqual([]);
    });
});

describe('parseDurationSeconds', () => {
    it('reads minutes and hours', () => {
        expect(parseDurationSeconds('5:22')).toBe(322);
        expect(parseDurationSeconds('1:02:03')).toBe(3723);
    });
});
