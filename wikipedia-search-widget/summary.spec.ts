import { describe, expect, it } from 'vitest';
import {
    type Page,
    pickSummary,
    shortenIntro,
    summaryUrl,
    titleVariants,
    toSummary,
} from './summary.js';

const FRANZ_JOSEPH: Page = {
    title: 'Franz Joseph I',
    fullurl: 'https://en.wikipedia.org/wiki/Franz_Joseph_I',
    extract: 'Franz Joseph I was Emperor of Austria.',
};

// What Wikipedia answers for "franz joseph|Franz Joseph".
const FRANZ_JOSEPH_RESULT = {
    normalized: [{ from: 'franz joseph', to: 'Franz joseph' }],
    redirects: [{ from: 'Franz Joseph', to: 'Franz Joseph I' }],
    pages: [
        { title: 'Franz joseph', fullurl: '', missing: true },
        FRANZ_JOSEPH,
    ],
};

const EINSTEIN: Page = {
    title: 'Albert Einstein',
    fullurl: 'https://en.wikipedia.org/wiki/Albert_Einstein',
    extract: 'Albert Einstein was a German-born theoretical physicist.',
    description: 'German-born physicist (1879–1955)',
    thumbnail: {
        source: 'https://upload.wikimedia.org/einstein.jpg',
        width: 150,
        height: 200,
    },
};

describe('titleVariants', () => {
    it('adds the title-cased query', () => {
        expect(titleVariants('franz joseph')).toEqual([
            'franz joseph',
            'Franz Joseph',
        ]);
    });

    it('keeps one variant when the query is already title-cased', () => {
        expect(titleVariants('Franz Joseph')).toEqual(['Franz Joseph']);
    });

    it('keeps acronyms as typed', () => {
        expect(titleVariants('NASA')).toEqual(['NASA']);
    });
});

describe('summaryUrl', () => {
    it('asks English Wikipedia for the exact titles and follows redirects', () => {
        const url = new URL(summaryUrl(['franz joseph', 'Franz Joseph']));

        expect(url.host).toBe('en.wikipedia.org');
        expect(url.searchParams.get('titles')).toBe(
            'franz joseph|Franz Joseph',
        );
        expect(url.searchParams.get('redirects')).toBe('1');
    });

    it('asks for the whole intro, so the panel can show more', () => {
        const url = new URL(summaryUrl(['Albert Einstein']));

        expect(url.searchParams.get('exintro')).toBe('1');
        expect(url.searchParams.has('exsentences')).toBe(false);
    });
});

describe('pickSummary', () => {
    it('follows normalization and redirects to the article', () => {
        expect(
            pickSummary(['franz joseph', 'Franz Joseph'], FRANZ_JOSEPH_RESULT)
                ?.title,
        ).toBe('Franz Joseph I');
    });

    it('prefers the query as typed', () => {
        const result = {
            normalized: [{ from: 'the who', to: 'The who' }],
            pages: [
                { ...EINSTEIN, title: 'The who' },
                { ...EINSTEIN, title: 'The Who' },
            ],
        };

        expect(pickSummary(['the who', 'The Who'], result)?.title).toBe(
            'The who',
        );
    });

    it('returns null when no variant names an article', () => {
        expect(pickSummary(['how to cook rice'], {})).toBeNull();
    });
});

describe('shortenIntro', () => {
    const paragraph = (letter: string) => letter.repeat(300);

    it('keeps whole paragraphs while they fit', () => {
        const intro = ['a', 'b', 'c'].map(paragraph).join('\n');

        expect(shortenIntro(intro)).toBe(
            `${paragraph('a')}\n${paragraph('b')}`,
        );
    });

    it('keeps a long first paragraph whole', () => {
        const long = 'a'.repeat(1000);

        expect(shortenIntro(`${long}\n${paragraph('b')}`)).toBe(long);
    });

    it('drops empty lines between paragraphs', () => {
        expect(shortenIntro('\nFirst.\n\nSecond.\n')).toBe('First.\nSecond.');
    });
});

describe('toSummary', () => {
    it('keeps the fields the panel shows', () => {
        expect(toSummary(EINSTEIN)).toEqual({
            title: 'Albert Einstein',
            url: 'https://en.wikipedia.org/wiki/Albert_Einstein',
            extract: 'Albert Einstein was a German-born theoretical physicist.',
            description: 'German-born physicist (1879–1955)',
            thumbnail: EINSTEIN.thumbnail,
        });
    });

    it('skips missing, invalid and disambiguation pages', () => {
        expect(toSummary({ ...EINSTEIN, missing: true })).toBeNull();
        expect(toSummary({ ...EINSTEIN, invalid: true })).toBeNull();
        expect(
            toSummary({ ...EINSTEIN, pageprops: { disambiguation: '' } }),
        ).toBeNull();
    });

    it('skips pages without an extract', () => {
        expect(toSummary({ ...EINSTEIN, extract: '' })).toBeNull();
        expect(toSummary({ ...EINSTEIN, extract: ' \n ' })).toBeNull();
    });
});
