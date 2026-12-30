/**
 * The weather at a place now and over the next hours, from Open-Meteo's forecast API.
 */

import type { ExtensionContext } from '../vendor-types.js';
import type { WeatherPlace } from './place.ts';

export type UnitSystem = 'metric' | 'imperial';

export interface CurrentWeather {
    // When the conditions were measured, as the place's wall time, e.g. "2026-12-15T14:15".
    time: string;
    temperature: number;
    apparentTemperature: number;
    // In percent.
    relativeHumidity: number;
    windSpeed: number;
    weatherCode: number;
    isDay: boolean;
}

export interface HourlyWeather {
    // The place's own wall time without an offset, e.g. "2026-12-15T15:00".
    time: string;
    temperature: number;
    weatherCode: number;
    isDay: boolean;
    // In percent.
    precipitationProbability: number;
}

export interface Forecast {
    current: CurrentWeather;
    hours: HourlyWeather[];
}

/**
 * The parts of Open-Meteo's answer the forecast is read from. Its flags, like is_day, are 0 or 1.
 */
export interface OpenMeteoForecast {
    current: {
        time: string;
        temperature_2m: number;
        apparent_temperature: number;
        relative_humidity_2m: number;
        wind_speed_10m: number;
        weather_code: number;
        is_day: number;
    };
    hourly: {
        time: string[];
        temperature_2m: number[];
        weather_code: number[];
        is_day: number[];
        precipitation_probability: number[];
    };
}

const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
// A day ahead, scrolled through in the widget.
export const HOURS_SHOWN = 24;
// Open-Meteo's hours start at the current one, which has already begun, so one more is asked for.
const HOURS_REQUESTED = HOURS_SHOWN + 1;
const CURRENT_VARIABLES = [
    'temperature_2m',
    'apparent_temperature',
    'relative_humidity_2m',
    'wind_speed_10m',
    'weather_code',
    'is_day',
];
const HOURLY_VARIABLES = [
    'temperature_2m',
    'weather_code',
    'is_day',
    'precipitation_probability',
];
// Keeps forecasts apart from places in the extension's cache. Bumped when Forecast changes.
const FORECAST_CACHE_PREFIX = 'forecast:v1:';
// Open-Meteo updates its current weather every 15 minutes.
const FORECAST_CACHE_TTL_MS = 10 * 60 * 1000;

const UNIT_PARAMS: Record<UnitSystem, Record<string, string>> = {
    metric: { temperature_unit: 'celsius', wind_speed_unit: 'kmh' },
    imperial: { temperature_unit: 'fahrenheit', wind_speed_unit: 'mph' },
};

/**
 * The place's forecast in the units, cached for a few minutes. Throws when Open-Meteo fails the request.
 */
export async function lookUpForecast(
    place: WeatherPlace,
    units: UnitSystem,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<Forecast> {
    const key = `${FORECAST_CACHE_PREFIX}${place.latitude},${place.longitude}:${units}`;
    const cached = await context.cache.get<Forecast>(key);

    if (cached) return cached;

    const forecast = toForecast(
        await fetchForecast(place, units, signal, context),
    );

    await context.cache.set(key, forecast, FORECAST_CACHE_TTL_MS);

    return forecast;
}

async function fetchForecast(
    place: WeatherPlace,
    units: UnitSystem,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<OpenMeteoForecast> {
    const response = await context.fetch(forecastUrl(place, units), { signal });

    if (!response.ok) {
        throw new Error(`Open-Meteo responded with ${response.status}`);
    }

    return (await response.json()) as OpenMeteoForecast;
}

function forecastUrl(place: WeatherPlace, units: UnitSystem): string {
    const params = new URLSearchParams({
        latitude: String(place.latitude),
        longitude: String(place.longitude),
        current: CURRENT_VARIABLES.join(','),
        hourly: HOURLY_VARIABLES.join(','),
        forecast_hours: String(HOURS_REQUESTED),
        // Times come in the place's own zone, so hours read as they do there.
        timezone: 'auto',
        ...UNIT_PARAMS[units],
    });

    return `${FORECAST_URL}?${params}`;
}

export function toForecast({ current, hourly }: OpenMeteoForecast): Forecast {
    return {
        current: {
            time: current.time,
            temperature: current.temperature_2m,
            apparentTemperature: current.apparent_temperature,
            relativeHumidity: current.relative_humidity_2m,
            windSpeed: current.wind_speed_10m,
            weatherCode: current.weather_code,
            isDay: current.is_day === 1,
        },
        hours: hoursAfter(current.time, hourly),
    };
}

/**
 * The hours that start after the current weather's time. Both are wall times in the same zone, so they compare as text.
 */
function hoursAfter(
    currentTime: string,
    hourly: OpenMeteoForecast['hourly'],
): HourlyWeather[] {
    return hourly.time
        .map((time, index) => ({
            time,
            temperature: hourly.temperature_2m[index],
            weatherCode: hourly.weather_code[index],
            isDay: hourly.is_day[index] === 1,
            precipitationProbability: hourly.precipitation_probability[index],
        }))
        .filter((hour) => hour.time > currentTime)
        .slice(0, HOURS_SHOWN);
}
