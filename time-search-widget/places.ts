/**
 * Finds the time zone of a place by name, through Open-Meteo's geocoder.
 */

import type { ExtensionContext, SearchQuery } from '../vendor-types.js';
import { resolveWithoutLookup, type TimePlace } from './zones.ts';

/**
 * One result of Open-Meteo's geocoder, with the fields picking a place needs.
 */
export interface GeocodedPlace {
    name: string;
    feature_code?: string;
    country?: string;
    country_code?: string;
    admin1?: string;
    timezone?: string;
    population?: number;
}

const GEOCODER_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const GEOCODER_RESULT_COUNT = 10;
const DEFAULT_LANGUAGE = 'en';
// Keeps places apart from anything else the extension may cache.
// Bumped when GeocodedPlace changes, so older cached places aren't read.
const PLACES_CACHE_PREFIX = 'places:v1:';
const PLACES_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

// "tokyo time" only counts for a town this big, so "story time" doesn't find Story, Wyoming.
const LOOSE_MIN_POPULATION = 15_000;
// A big city found by another of its names, like "münchen" for Munich.
const ALIAS_MIN_POPULATION = 100_000;

// Populated places, countries and administrative regions, not mountains or islands.
const PLACE_FEATURE_PATTERN = /^(?:PPL|PCL|ADM)/;
const COUNTRY_FEATURE_PREFIX = 'PCL';

/**
 * The place the text names, or null when it names no known place. Zone codes and known
 * regions skip the geocoder.
 */
export async function findPlace(
    text: string,
    loose: boolean,
    query: SearchQuery,
    context: ExtensionContext,
): Promise<TimePlace | null> {
    const knownPlace = resolveWithoutLookup(text);

    if (knownPlace) return knownPlace;

    const places = await lookUpPlaces(
        splitQualifier(text).name,
        query,
        context,
    );

    return pickPlace(places, text, loose);
}

/**
 * The geocoded place the text means, or null. Loose searches need the exact name of a
 * well known place, others also take a big city found by another of its names.
 */
export function pickPlace(
    places: GeocodedPlace[],
    text: string,
    loose: boolean,
): TimePlace | null {
    const { name, qualifier } = splitQualifier(text);
    const candidates = places.filter(
        (place) => isPlaceWithZone(place) && matchesQualifier(place, qualifier),
    );
    const exactMatches = candidates.filter(
        (place) => fold(place.name) === fold(name),
    );
    const picked = loose
        ? pickLoosePlace(exactMatches)
        : pickExplicitPlace(exactMatches, candidates);

    if (!picked) return null;

    return { name: displayName(picked), zone: zoneOf(picked), geocoded: true };
}

function pickLoosePlace(
    exactMatches: GeocodedPlace[],
): GeocodedPlace | undefined {
    return exactMatches.find((place) =>
        isBigEnough(place, LOOSE_MIN_POPULATION),
    );
}

function pickExplicitPlace(
    exactMatches: GeocodedPlace[],
    candidates: GeocodedPlace[],
): GeocodedPlace | undefined {
    return (
        exactMatches[0] ??
        candidates.find((place) => isBigEnough(place, ALIAS_MIN_POPULATION))
    );
}

/**
 * The geocoder's places for the name, cached, unknown names included.
 */
async function lookUpPlaces(
    name: string,
    query: SearchQuery,
    context: ExtensionContext,
): Promise<GeocodedPlace[]> {
    const language = query.locale.language ?? DEFAULT_LANGUAGE;
    const key = `${PLACES_CACHE_PREFIX}${language}:${fold(name)}`;
    const hit = await context.cache.get<GeocodedPlace[]>(key);

    if (hit !== undefined) return hit;

    const places = await geocode(name, language, query, context);

    await context.cache.set(key, places, PLACES_CACHE_TTL_MS);

    return places;
}

async function geocode(
    name: string,
    language: string,
    { signal }: SearchQuery,
    context: ExtensionContext,
): Promise<GeocodedPlace[]> {
    const response = await context.fetch(geocoderUrl(name, language), {
        signal,
    });

    if (!response.ok) {
        throw new Error(`Open-Meteo responded with ${response.status}`);
    }

    const { results } = (await response.json()) as {
        results?: GeocodedPlace[];
    };

    return results ?? [];
}

function geocoderUrl(name: string, language: string): string {
    const params = new URLSearchParams({
        name,
        count: String(GEOCODER_RESULT_COUNT),
        language,
        format: 'json',
    });

    return `${GEOCODER_URL}?${params}`;
}

/**
 * "paris, france" is Paris, qualified by its country or region.
 */
function splitQualifier(text: string): { name: string; qualifier: string } {
    const [name, qualifier = ''] = text.split(',').map((part) => part.trim());

    return { name, qualifier: fold(qualifier) };
}

function matchesQualifier(place: GeocodedPlace, qualifier: string): boolean {
    if (!qualifier) return true;

    return [place.country, place.admin1, place.country_code].some(
        (part) => part !== undefined && fold(part) === qualifier,
    );
}

function isPlaceWithZone(place: GeocodedPlace): boolean {
    return (
        PLACE_FEATURE_PATTERN.test(place.feature_code ?? '') &&
        Boolean(zoneOf(place))
    );
}

function isBigEnough(place: GeocodedPlace, minPopulation: number): boolean {
    return isCountry(place) || (place.population ?? 0) >= minPopulation;
}

function isCountry(place: GeocodedPlace): boolean {
    return place.feature_code?.startsWith(COUNTRY_FEATURE_PREFIX) ?? false;
}

function zoneOf(place: GeocodedPlace): string | undefined {
    return place.timezone || COUNTRY_ZONES[place.country_code ?? ''];
}

function displayName({ name, country }: GeocodedPlace): string {
    return country && country !== name ? `${name}, ${country}` : name;
}

/**
 * Lowercase without accents, so "sao paulo" matches "São Paulo".
 */
function fold(text: string): string {
    return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

// Main zones of countries with several, by ISO country code. Open-Meteo leaves the zone out for them.
const COUNTRY_ZONES: Record<string, string> = {
    AR: 'America/Argentina/Buenos_Aires',
    AU: 'Australia/Sydney',
    BR: 'America/Sao_Paulo',
    CA: 'America/Toronto',
    CD: 'Africa/Kinshasa',
    CL: 'America/Santiago',
    CN: 'Asia/Shanghai',
    EC: 'America/Guayaquil',
    ES: 'Europe/Madrid',
    FM: 'Pacific/Pohnpei',
    GL: 'America/Godthab',
    ID: 'Asia/Jakarta',
    KI: 'Pacific/Tarawa',
    KZ: 'Asia/Almaty',
    MN: 'Asia/Ulaanbaatar',
    MX: 'America/Mexico_City',
    MY: 'Asia/Kuala_Lumpur',
    NZ: 'Pacific/Auckland',
    PF: 'Pacific/Tahiti',
    PG: 'Pacific/Port_Moresby',
    PT: 'Europe/Lisbon',
    RU: 'Europe/Moscow',
    UA: 'Europe/Kiev',
    US: 'America/New_York',
    UZ: 'Asia/Tashkent',
};
