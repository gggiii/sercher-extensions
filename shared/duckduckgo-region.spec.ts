import { describe, expect, it } from 'vitest';
import { findRegion } from './duckduckgo-region.js';

describe('findRegion', () => {
    it('searches all regions without one', () => {
        expect(findRegion({})).toBe('wt-wt');
        expect(findRegion({ language: 'de' })).toBe('wt-wt');
    });

    it('pairs the region with the language', () => {
        expect(findRegion({ language: 'fr', region: 'CH' })).toBe('ch-fr');
    });

    it("falls back to the region's first language", () => {
        expect(findRegion({ region: 'CH' })).toBe('ch-de');
        expect(findRegion({ language: 'en', region: 'DE' })).toBe('de-de');
    });

    it("uses DuckDuckGo's own country codes", () => {
        expect(findRegion({ language: 'en', region: 'GB' })).toBe('uk-en');
    });

    it('searches all regions for one DuckDuckGo lacks', () => {
        expect(findRegion({ region: 'EG' })).toBe('wt-wt');
    });
});
