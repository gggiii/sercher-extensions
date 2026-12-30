import { describe, expect, it } from 'vitest';
import { buildSuggestUrl, parseSuggestions } from './index.js';

describe('buildSuggestUrl', () => {
    it('asks for the market of a locale with language and region', () => {
        expect(
            buildSuggestUrl({
                text: 'a b',
                locale: { language: 'de', region: 'AT' },
                safeSearch: true,
            }),
        ).toBe(
            'https://api.bing.com/qsonhs.aspx?q=a+b&adlt=strict&setlang=de&cc=AT&mkt=de-AT',
        );
    });
});

describe('parseSuggestions', () => {
    it('reads the suggestion texts across groups', () => {
        const body = {
            AS: {
                Results: [
                    { Suggests: [{ Txt: 'dog breeds' }, { Txt: 'dog toys' }] },
                    { Suggests: [{ Txt: 'dogecoin' }, {}] },
                ],
            },
        };

        expect(parseSuggestions(body)).toEqual([
            'dog breeds',
            'dog toys',
            'dogecoin',
        ]);
    });

    it('returns nothing for a body without suggestions', () => {
        expect(parseSuggestions({})).toEqual([]);
    });
});
