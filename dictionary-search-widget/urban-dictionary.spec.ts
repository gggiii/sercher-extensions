import { describe, expect, it } from 'vitest';
import { urbanDictionaryTab, urbanDictionaryUrl } from './urban-dictionary.js';

describe('urbanDictionaryUrl', () => {
    it('asks for the word as a term', () => {
        expect(urbanDictionaryUrl("rock'n")).toBe(
            "https://api.urbandictionary.com/v0/define?term=rock'n",
        );
    });
});

describe('urbanDictionaryTab', () => {
    it('is missing without definitions', () => {
        expect(urbanDictionaryTab('x', [])).toBeUndefined();
    });
});
