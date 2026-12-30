/**
 * The weather for dashboards and a search page's home: now and over the next hours, at the set location.
 *
 * - render shows the panel at once, so a slow forecast never holds up the page. stream fills it in.
 */

import { Eta } from 'eta';
import type {
    ExtensionContext,
    SearchLocale,
    DashboardWidgetExtension,
    DashboardWidgetRequest,
} from '../vendor-types.js';
import { describeWeatherCode, iconOf } from './conditions.ts';
import {
    lookUpForecast,
    type CurrentWeather,
    type Forecast,
    type HourlyWeather,
    type UnitSystem,
} from './forecast.ts';
import { findPlace, type WeatherPlace } from './place.ts';

interface WeatherSettings {
    location: string;
    units: UnitSystem;
}

const DEFAULT_LANGUAGE = 'en';
const WIND_SPEED_UNITS: Record<UnitSystem, string> = {
    metric: 'km/h',
    imperial: 'mph',
};
const NO_LOCATION_MESSAGE =
    'No location yet. Set "location" to a place such as Vienna.';
// Lower chances of rain are left out, as nearly every hour has one.
const MIN_PRECIPITATION_PROBABILITY_SHOWN = 10;
// "Tue, 15 Dec" or "Tue, Dec 15", by the locale.
const DATE_FORMAT: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' };
// "3 PM" or "15 Uhr".
const HOUR_FORMAT: Intl.DateTimeFormatOptions = { hour: 'numeric' };

const eta = new Eta({ views: `${import.meta.dirname}/views`, cache: true });

export default {
    type: 'dashboard-widget',
    id: 'weather',
    name: 'Weather',
    render,
    stream,
} satisfies DashboardWidgetExtension;

function render(_request: DashboardWidgetRequest, context: ExtensionContext): Promise<string> {
    const { location } = readSettings(context);

    return Promise.resolve(location ? eta.render('shell', {}) : renderMessage(NO_LOCATION_MESSAGE));
}

async function* stream(request: DashboardWidgetRequest, context: ExtensionContext): AsyncGenerator<string> {
    const settings = readSettings(context);

    if (!settings.location) return;

    try {
        yield await renderWeatherAt(settings, request, context);
    } catch (error) {
        yield renderMessage(unavailableMessage(error));
    }
}

function readSettings(context: ExtensionContext): WeatherSettings {
    const { location, units } = context.settings;

    return {
        location: String(location ?? '').trim(),
        units: units === 'imperial' ? 'imperial' : 'metric',
    };
}

async function renderWeatherAt(
    settings: WeatherSettings,
    request: DashboardWidgetRequest,
    context: ExtensionContext,
): Promise<string> {
    const language = request.locale.language ?? DEFAULT_LANGUAGE;
    const place = await findPlace(settings.location, language, request.signal, context);

    if (!place) return renderMessage(unknownPlaceMessage(settings.location));

    const forecast = await lookUpForecast(place, settings.units, request.signal, context);

    return renderForecast(place, forecast, settings.units, request.locale);
}

function renderForecast(
    place: WeatherPlace,
    { current, hours }: Forecast,
    units: UnitSystem,
    locale: SearchLocale,
): string {
    const hourFormat = createWallTimeFormat(locale, HOUR_FORMAT);

    return eta.render('weather', {
        placeName: place.name,
        placeCountry: place.country,
        current: toCurrentView(current, units, locale),
        hours: hours.map((hour) => toHourView(hour, hourFormat)),
    });
}

/**
 * The current weather as the view shows it, with the place's date.
 */
function toCurrentView(current: CurrentWeather, units: UnitSystem, locale: SearchLocale) {
    const measuredAt = wallTimeAsDate(current.time);

    return {
        temperature: formatTemperature(current.temperature),
        apparentTemperature: formatTemperature(current.apparentTemperature),
        relativeHumidity: Math.round(current.relativeHumidity),
        windSpeed: Math.round(current.windSpeed),
        windSpeedUnit: WIND_SPEED_UNITS[units],
        description: describeWeatherCode(current.weatherCode),
        icon: iconOf(current.weatherCode, current.isDay),
        date: createWallTimeFormat(locale, DATE_FORMAT).format(measuredAt),
        measuredAtWallTime: current.time,
    };
}

function toHourView(hour: HourlyWeather, hourFormat: Intl.DateTimeFormat) {
    return {
        label: hourFormat.format(wallTimeAsDate(hour.time)),
        temperature: formatTemperature(hour.temperature),
        description: describeWeatherCode(hour.weatherCode),
        icon: iconOf(hour.weatherCode, hour.isDay),
        precipitationChance: formatPrecipitationChance(hour.precipitationProbability),
    };
}

function renderMessage(message: string): string {
    return eta.render('message', { message });
}

function unavailableMessage(error: unknown): string {
    const reason = error instanceof Error ? error.message : String(error);

    return `Couldn't load the weather. ${reason}.`;
}

function unknownPlaceMessage(location: string): string {
    return `Couldn't find "${location}". Try a place such as Vienna or Paris, France, or coordinates such as 48.21, 16.37.`;
}

/**
 * "12°". The unit is left out, as it's the same everywhere in the widget.
 */
export function formatTemperature(temperature: number): string {
    return `${Math.round(temperature)}°`;
}

/**
 * "40%", or empty when rain is too unlikely to mention.
 */
function formatPrecipitationChance(probability: number): string {
    if (probability < MIN_PRECIPITATION_PROBABILITY_SHOWN) return '';

    return `${Math.round(probability)}%`;
}

/**
 * Formats in UTC, since wallTimeAsDate reads the place's own wall times as UTC.
 */
function createWallTimeFormat(
    locale: SearchLocale,
    options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
    return new Intl.DateTimeFormat(toLanguageTag(locale) || undefined, {
        ...options,
        timeZone: 'UTC',
    });
}

/**
 * "2026-12-15T15:00" as that moment in UTC, so formatting it in UTC shows 15:00 again.
 */
function wallTimeAsDate(wallTime: string): Date {
    return new Date(`${wallTime}Z`);
}

/**
 * "de-AT", or "de" without a region. Empty without either, which leaves it to the runtime.
 */
function toLanguageTag({ language, region }: SearchLocale): string {
    return [language, region].filter(Boolean).join('-');
}
