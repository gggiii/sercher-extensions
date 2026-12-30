import { describe, expect, it } from 'vitest';
import { openDictionaryTab, openDictionaryUrl } from './open-dictionary.js';

describe('openDictionaryUrl', () => {
    it('points at the file for the first two letters', () => {
        expect(openDictionaryUrl('awesome')).toMatch(/\/api\/a\/aw\.json$/);
    });

    it('uses the first letter twice for one-letter words', () => {
        expect(openDictionaryUrl('a')).toMatch(/\/api\/a\/a\.json$/);
    });
});

describe('openDictionaryTab', () => {
    it('is missing without senses', () => {
        expect(
            openDictionaryTab({ word: 'x', etymologies: [] }),
        ).toBeUndefined();
    });
});
