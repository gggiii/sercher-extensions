import { describe, expect, it } from 'vitest';
import type { ExtensionContext, SearchQuery } from '../vendor-types.js';
import { findPlace, pickPlace, type GeocodedPlace } from './places.js';

function geocodedPlace(
    name: string,
    fields: Partial<GeocodedPlace> = {},
): GeocodedPlace {
    return {
        name,
        feature_code: 'PPL',
        country: 'Japan',
        country_code: 'JP',
        timezone: 'Asia/Tokyo',
        population: 1_000_000,
        ...fields,
    };
}

describe('pickPlace', () => {
    it('names the place with its country', () => {
        expect(pickPlace([geocodedPlace('Tokyo')], 'tokyo', false)).toEqual({
            name: 'Tokyo, Japan',
            zone: 'Asia/Tokyo',
            geocoded: true,
        });
    });

    it('matches names without accents', () => {
        const saoPaulo = geocodedPlace('São Paulo', {
            country: 'Brazil',
            timezone: 'America/Sao_Paulo',
        });

        expect(pickPlace([saoPaulo], 'sao paulo', true)?.zone).toBe(
            'America/Sao_Paulo',
        );
    });

    it('prefers an exact name over a bigger prefix match', () => {
        const places = [
            geocodedPlace('Brnoville', { population: 5_000_000 }),
            geocodedPlace('Brno', {
                country: 'Czechia',
                timezone: 'Europe/Prague',
            }),
        ];

        expect(pickPlace(places, 'brno', false)?.zone).toBe('Europe/Prague');
    });

    it('gives countries without a zone their main one', () => {
        const unitedStates = geocodedPlace('United States', {
            feature_code: 'PCLI',
            country: 'United States',
            country_code: 'US',
            timezone: undefined,
        });

        expect(pickPlace([unitedStates], 'united states', true)).toEqual({
            name: 'United States',
            zone: 'America/New_York',
            geocoded: true,
        });
    });

    it('needs a well known place for loose searches', () => {
        const story = geocodedPlace('Story', {
            country: 'United States',
            timezone: 'America/Denver',
            population: 828,
        });

        expect(pickPlace([story], 'story', true)).toBeNull();
        expect(pickPlace([story], 'story', false)?.zone).toBe('America/Denver');
    });

    it('needs the exact name for loose searches', () => {
        expect(
            pickPlace([geocodedPlace('Dinneri')], 'dinner', true),
        ).toBeNull();
    });

    it('takes big cities under another name for explicit searches only', () => {
        const munich = geocodedPlace('Munich', {
            country: 'Germany',
            timezone: 'Europe/Berlin',
        });

        expect(pickPlace([munich], 'münchen', false)?.zone).toBe(
            'Europe/Berlin',
        );
        expect(pickPlace([munich], 'münchen', true)).toBeNull();
    });

    it('skips mountains and places without a zone', () => {
        const places = [
            geocodedPlace('Tokyo', { feature_code: 'MT' }),
            geocodedPlace('Tokyo', { timezone: undefined }),
        ];

        expect(pickPlace(places, 'tokyo', false)).toBeNull();
    });

    it('picks the place matching the country or region after a comma', () => {
        const places = [
            geocodedPlace('Paris', {
                country: 'United States',
                admin1: 'Texas',
                timezone: 'America/Chicago',
            }),
            geocodedPlace('Paris', {
                country: 'France',
                timezone: 'Europe/Paris',
            }),
        ];

        expect(pickPlace(places, 'paris, france', false)?.zone).toBe(
            'Europe/Paris',
        );
        expect(pickPlace(places, 'paris, texas', false)?.zone).toBe(
            'America/Chicago',
        );
    });
});

describe('findPlace', () => {
    const query = {
        text: '',
        type: 'web',
        locale: { language: 'en', region: 'US' },
        safeSearch: true,
        page: 1,
    } satisfies SearchQuery;

    function createContext(places: GeocodedPlace[] | undefined) {
        const store = new Map<string, unknown>();
        const requestedUrls: string[] = [];
        const context: ExtensionContext = {
            fetch: (input) => {
                requestedUrls.push(String(input));

                return Promise.resolve(Response.json({ results: places }));
            },
            cache: {
                get: <T>(key: string) =>
                    Promise.resolve(store.get(key) as T | undefined),
                set: (key, value) => {
                    store.set(key, value);

                    return Promise.resolve();
                },
                delete: (key) => {
                    store.delete(key);

                    return Promise.resolve();
                },
            },
            settings: {},
        };

        return { context, requestedUrls };
    }

    it('looks each place up once', async () => {
        const { context, requestedUrls } = createContext([
            geocodedPlace('Tokyo'),
        ]);

        expect((await findPlace('tokyo', true, query, context))?.zone).toBe(
            'Asia/Tokyo',
        );
        expect((await findPlace('tokyo', false, query, context))?.zone).toBe(
            'Asia/Tokyo',
        );
        expect(requestedUrls).toHaveLength(1);
        expect(new URL(requestedUrls[0]).searchParams.get('language')).toBe(
            'en',
        );
    });

    it('remembers unknown places too', async () => {
        const { context, requestedUrls } = createContext(undefined);

        expect(
            await findPlace('nowhereville', false, query, context),
        ).toBeNull();
        expect(
            await findPlace('nowhereville', false, query, context),
        ).toBeNull();
        expect(requestedUrls).toHaveLength(1);
    });

    it('skips the geocoder for zone codes and known regions', async () => {
        const { context, requestedUrls } = createContext([]);

        expect(await findPlace('pst', true, query, context)).toEqual({
            name: 'PST',
            zone: 'America/Los_Angeles',
        });
        expect(await findPlace('usa', false, query, context)).toEqual({
            name: 'United States',
            zone: 'America/New_York',
        });
        expect(requestedUrls).toHaveLength(0);
    });

    it('leaves the qualifier out of the lookup', async () => {
        const { context, requestedUrls } = createContext([
            geocodedPlace('Paris', {
                country: 'France',
                timezone: 'Europe/Paris',
            }),
        ]);

        await findPlace('paris, france', false, query, context);

        expect(new URL(requestedUrls[0]).searchParams.get('name')).toBe(
            'paris',
        );
    });
});
