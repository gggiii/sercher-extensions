/**
 * Finds where the location setting points: coordinates as given, or a place through Open-Meteo's geocoder.
 */

import type { ExtensionContext } from '../vendor-types.js';

export interface WeatherPlace {
    name: string;
    // Shown after the name. Coordinates have none.
    country?: string;
    latitude: number;
    longitude: number;
}

/**
 * One result of Open-Meteo's geocoder, with the fields picking a place needs.
 */
interface GeocodedPlace {
    name: string;
    latitude: number;
    longitude: number;
    country?: string;
    country_code?: string;
    admin1?: string;
}

const GEOCODER_URL = 'https://geocoding-api.open-meteo.com/v1/search';
// Enough results for "paris, texas" to find the Paris it means.
const GEOCODER_RESULT_COUNT = 10;
// Keeps places apart from forecasts in the extension's cache. Bumped when WeatherPlace changes.
const PLACE_CACHE_PREFIX = 'place:v1:';
// Places don't move, so a configured one is looked up about once a month.
const PLACE_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_LATITUDE = 90;
const MAX_LONGITUDE = 180;
const COORDINATES_PATTERN = /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/;

/**
 * The place the location means, or null when the geocoder knows no such place.
 */
export async function findPlace(
    location: string,
    language: string,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<WeatherPlace | null> {
    return (
        parseCoordinates(location) ??
        (await lookUpPlace(location, language, signal, context))
    );
}

/**
 * "48.21, 16.37" as a place named by its coordinates, or null for anything else.
 */
export function parseCoordinates(location: string): WeatherPlace | null {
    const match = COORDINATES_PATTERN.exec(location);

    if (!match) return null;

    const latitude = Number(match[1]);
    const longitude = Number(match[2]);
    const isOnEarth =
        Math.abs(latitude) <= MAX_LATITUDE &&
        Math.abs(longitude) <= MAX_LONGITUDE;

    return isOnEarth ? { name: location, latitude, longitude } : null;
}

/**
 * The geocoded place, cached, unknown locations included.
 */
async function lookUpPlace(
    location: string,
    language: string,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<WeatherPlace | null> {
    const key = `${PLACE_CACHE_PREFIX}${language}:${location.toLowerCase()}`;
    const cached = await context.cache.get<WeatherPlace | null>(key);

    if (cached !== undefined) return cached;

    const { name, qualifier } = splitQualifier(location);
    const places = await geocode(name, language, signal, context);
    const place = pickPlace(places, qualifier);

    await context.cache.set(key, place, PLACE_CACHE_TTL_MS);

    return place;
}

async function geocode(
    name: string,
    language: string,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<GeocodedPlace[]> {
    const response = await context.fetch(geocoderUrl(name, language), {
        signal,
    });

    if (!response.ok) {
        throw new Error(
            `Open-Meteo's geocoder responded with ${response.status}`,
        );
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
 * The geocoder ranks the best known place first, so that's the one meant, unless a qualifier rules it out.
 */
function pickPlace(
    places: GeocodedPlace[],
    qualifier: string,
): WeatherPlace | null {
    const picked = places.find((place) => matchesQualifier(place, qualifier));

    if (!picked) return null;

    return {
        name: picked.name,
        country: picked.country,
        latitude: picked.latitude,
        longitude: picked.longitude,
    };
}

/**
 * "Paris, France" is Paris, qualified by its country or region. The geocoder only searches names.
 */
function splitQualifier(location: string): { name: string; qualifier: string } {
    const [name, qualifier = ''] = location
        .split(',')
        .map((part) => part.trim());

    return { name, qualifier: qualifier.toLowerCase() };
}

function matchesQualifier(place: GeocodedPlace, qualifier: string): boolean {
    if (!qualifier) return true;

    return [place.country, place.admin1, place.country_code].some(
        (part) => part?.toLowerCase() === qualifier,
    );
}
