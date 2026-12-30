import { describe, expect, it } from 'vitest';
import { isStandaloneZone, resolveWithoutLookup } from './zones.js';

describe('resolveWithoutLookup', () => {
    it.each([
        ['pst', { name: 'PST', zone: 'America/Los_Angeles' }],
        ['cet', { name: 'CET', zone: 'Europe/Berlin' }],
        ['utc', { name: 'UTC', zone: 'UTC' }],
        ['europe/prague', { name: 'Prague', zone: 'Europe/Prague' }],
        ['america/new_york', { name: 'New York', zone: 'America/New_York' }],
        ['usa', { name: 'United States', zone: 'America/New_York' }],
        ['uk', { name: 'United Kingdom', zone: 'Europe/London' }],
        ['california', { name: 'California', zone: 'America/Los_Angeles' }],
        ['pacific', { name: 'Pacific Time', zone: 'America/Los_Angeles' }],
    ])('knows %j', (text, place) => {
        expect(resolveWithoutLookup(text)).toEqual(place);
    });

    it.each([
        ['utc+2', { name: 'UTC+02:00', offsetMinutes: 120 }],
        ['gmt-5', { name: 'UTC-05:00', offsetMinutes: -300 }],
        ['utc +5:30', { name: 'UTC+05:30', offsetMinutes: 330 }],
        ['utc+0545', { name: 'UTC+05:45', offsetMinutes: 345 }],
        ['utc−3', { name: 'UTC-03:00', offsetMinutes: -180 }],
    ])('reads %j as a fixed offset', (text, place) => {
        expect(resolveWithoutLookup(text)).toEqual(place);
    });

    it.each([
        'utc+15',
        'utc+5:60',
        'tokyo',
        'georgia',
        'constructor',
        '__proto__',
    ])('leaves %j to the geocoder', (text) => {
        expect(resolveWithoutLookup(text)).toBeNull();
    });
});

describe('isStandaloneZone', () => {
    it('accepts zone codes and offsets', () => {
        expect(isStandaloneZone('pst')).toBe(true);
        expect(isStandaloneZone('utc+2')).toBe(true);
    });

    it('needs a time word for codes that are common words', () => {
        expect(isStandaloneZone('cat')).toBe(false);
        expect(isStandaloneZone('eat')).toBe(false);
        expect(isStandaloneZone('tokyo')).toBe(false);
    });

    it('rejects names every object has', () => {
        expect(isStandaloneZone('constructor')).toBe(false);
    });
});
