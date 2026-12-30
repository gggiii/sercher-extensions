import { describe, expect, it } from 'vitest';
import {
    buildSearchUrl,
    findCountry,
    parseDuration,
    parseImageResults,
    parseNewsResults,
    parseVideoResults,
    publishedFromAge,
} from './index.js';

const NOW = new Date('2026-12-12T12:00:00Z');

describe('findCountry', () => {
    it("uses the region as Brave's lower-case country", () => {
        expect(findCountry({ region: 'DE' })).toBe('de');
    });

    it('searches all countries without a region or for one Brave lacks', () => {
        expect(findCountry({})).toBe('all');
        expect(findCountry({ region: 'CZ' })).toBe('all');
    });
});

function imageResult(title: string, pageUrl: string, imageUrl: string): string {
    return [
        `{title:"${title}",url:"${pageUrl}",is_source_local:false,description:"",`,
        `thumbnail:{src:"https://imgs.search.brave.com/thumb",alt:null,height:300,width:500,original:"${imageUrl}"},`,
        `properties:{url:"${imageUrl}",resized:"https://imgs.search.brave.com/resized",height:720,width:1200,format:null}}`,
    ].join('');
}

describe('parseImageResults', () => {
    it('reads every image result from the embedded data', () => {
        const html = `results:[${imageResult(
            'Rust',
            'https://example.com/rust',
            'https://example.com/rust.jpg',
        )},${imageResult(
            'Ferris',
            'https://example.com/ferris',
            'https://example.com/ferris.png',
        )}]`;

        expect(parseImageResults(html)).toEqual([
            {
                url: 'https://example.com/rust',
                title: 'Rust',
                imageUrl: 'https://example.com/rust.jpg',
                thumbnailUrl: 'https://imgs.search.brave.com/thumb',
                width: 1200,
                height: 720,
            },
            {
                url: 'https://example.com/ferris',
                title: 'Ferris',
                imageUrl: 'https://example.com/ferris.png',
                thumbnailUrl: 'https://imgs.search.brave.com/thumb',
                width: 1200,
                height: 720,
            },
        ]);
    });

    it('decodes escaped characters in titles', () => {
        const html = imageResult(
            '\\u003Cstrong>Rust\\u003C/strong> \\"book\\"',
            'https://example.com',
            'https://example.com/a.jpg',
        );

        expect(parseImageResults(html)[0].title).toBe(
            '<strong>Rust</strong> "book"',
        );
    });

    it('skips objects that are not image results', () => {
        expect(parseImageResults('{title:"Related",url:"/related"}')).toEqual(
            [],
        );
    });
});

describe('buildSearchUrl', () => {
    it('sends only the query on the first page without a time range', () => {
        expect(buildSearchUrl('/news', { text: 'a b', page: 1 })).toBe(
            'https://search.brave.com/news?q=a+b',
        );
    });

    it('sets the 0-based page offset and the time filter', () => {
        const params = new URL(
            buildSearchUrl('/videos', {
                text: 'x',
                page: 3,
                timeRange: 'week',
            }),
        ).searchParams;

        expect(params.get('offset')).toBe('2');
        expect(params.get('tf')).toBe('pw');
    });
});

function newsResult(title: string, url: string, favicon: string): string {
    return [
        `{title:"${title}",url:"${url}",description:"It landed.",age:"3 hours ago",`,
        `meta_url:{scheme:"https",netloc:"example.com",hostname:"example.com",favicon:${favicon},path:"› a"},`,
        'thumbnail:{src:"https://imgs.search.brave.com/thumb",alt:null,height:null,width:null},',
        `is_live:false,profile:{name:"Example News",url:"${url}",long_name:null,img:null}}`,
    ].join('');
}

describe('parseNewsResults', () => {
    it('reads every news result from the embedded data', () => {
        const html = `results:[${newsResult(
            'Rover lands',
            'https://example.com/rover',
            '"https://imgs.search.brave.com/icon"',
        )}]`;

        expect(parseNewsResults(html, NOW)).toEqual([
            {
                url: 'https://example.com/rover',
                title: 'Rover lands',
                description: 'It landed.',
                publishedAt: '2026-12-12T09:00:00.000Z',
                publisher: 'Example News',
                thumbnailUrl: 'https://imgs.search.brave.com/thumb',
                faviconUrl: 'https://imgs.search.brave.com/icon',
            },
        ]);
    });

    it('leaves out a favicon Brave moved into a shared variable', () => {
        const html = newsResult(
            'Rover lands',
            'https://example.com/rover',
            'a',
        );

        expect(parseNewsResults(html, NOW)[0].faviconUrl).toBeUndefined();
    });

    it('skips objects that are not news results', () => {
        expect(
            parseNewsResults('{title:"Related",url:"/related"}', NOW),
        ).toEqual([]);
    });
});

function videoResult(duration: string): string {
    return [
        '{title:"Rover lands - YouTube",url:"https://www.youtube.com/watch?v=1",',
        'is_source_local:false,description:"It landed.",page_age:"2026-12-10T18:07:45",',
        `type:"video_result",video:{duration:${duration},views:null,creator:"Example Channel",`,
        'publisher:"YouTube",thumbnail:null},',
        'thumbnail:{src:"https://imgs.search.brave.com/thumb",alt:null},age:"2 days ago"}',
    ].join('');
}

describe('parseVideoResults', () => {
    it('reads every video result from the embedded data', () => {
        expect(parseVideoResults(videoResult('"1:02:03"'))).toEqual([
            {
                url: 'https://www.youtube.com/watch?v=1',
                title: 'Rover lands - YouTube',
                description: 'It landed.',
                thumbnailUrl: 'https://imgs.search.brave.com/thumb',
                durationSeconds: 3723,
                publishedAt: '2026-12-10T18:07:45Z',
                author: 'Example Channel',
                faviconUrl: undefined,
            },
        ]);
    });

    it('leaves the duration out when Brave has none', () => {
        expect(
            parseVideoResults(videoResult('null'))[0].durationSeconds,
        ).toBeUndefined();
    });

    it('skips objects that are not video results', () => {
        expect(
            parseVideoResults(newsResult('A', 'https://a.com', 'a')),
        ).toEqual([]);
    });
});

describe('publishedFromAge', () => {
    it('counts back from now', () => {
        expect(publishedFromAge('1 week ago', NOW)).toBe(
            '2026-12-05T12:00:00.000Z',
        );
    });

    it('returns nothing for other labels', () => {
        expect(publishedFromAge('December 1, 2026', NOW)).toBeUndefined();
    });
});

describe('parseDuration', () => {
    it('reads minutes and hours', () => {
        expect(parseDuration('5:22')).toBe(322);
        expect(parseDuration('1:02:03')).toBe(3723);
    });

    it('returns nothing for text that is not a duration', () => {
        expect(parseDuration('live')).toBeUndefined();
    });
});
