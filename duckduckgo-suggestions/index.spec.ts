import { describe, expect, it, vi } from 'vitest';
import type { ExtensionContext } from '../vendor-types.js';
import { buildSuggestUrl, parseSuggestions, suggest } from './index.js';

describe('suggest', () => {
    it('skips bangs without asking DuckDuckGo', async () => {
        const fetch = vi.fn();
        const query = { text: '!w', locale: {}, safeSearch: true };

        expect(
            await suggest(query, { fetch } as unknown as ExtensionContext),
        ).toEqual([]);
        expect(fetch).not.toHaveBeenCalled();
    });
});

describe('buildSuggestUrl', () => {
    it.each([
        [
            'the region in the locale language',
            { language: 'fr', region: 'CH' },
            'ch-fr',
        ],
        [
            "DuckDuckGo's own country code",
            { language: 'en', region: 'GB' },
            'uk-en',
        ],
        ['no region for a language alone', { language: 'de' }, 'wt-wt'],
    ])('asks for %s', (_, locale, expectedRegion) => {
        expect(buildSuggestUrl({ text: 'a b', locale })).toBe(
            `https://duckduckgo.com/ac/?q=a+b&type=list&kl=${expectedRegion}`,
        );
    });
});

describe('parseSuggestions', () => {
    it('reads the suggestions after the query', () => {
        expect(parseSuggestions(['dog', ['dog breeds', 'dog toys']])).toEqual([
            'dog breeds',
            'dog toys',
        ]);
    });

    it('returns nothing for a body without suggestions', () => {
        expect(parseSuggestions([])).toEqual([]);
    });
});
