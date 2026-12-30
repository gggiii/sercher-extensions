import { describe, expect, it, vi } from 'vitest';
import type {
    ExtensionContext,
    DashboardWidgetRequest,
} from '../vendor-types.js';
import { iconOf } from './conditions.js';
import type { OpenMeteoForecast } from './forecast.js';
import weather, { formatTemperature } from './index.js';
import { parseCoordinates } from './place.js';

const VIENNA = {
    name: 'Wien',
    latitude: 48.21,
    longitude: 16.37,
    country: 'Austria',
    country_code: 'AT',
};
const PARIS_TEXAS = {
    name: 'Paris',
    latitude: 33.66,
    longitude: -95.56,
    country: 'United States',
    admin1: 'Texas',
};
const PARIS_FRANCE = {
    name: 'Paris',
    latitude: 48.85,
    longitude: 2.35,
    country: 'France',
    country_code: 'FR',
};

// What Open-Meteo answers at 14:15: hours from the current one, which has already begun.
const FORECAST: OpenMeteoForecast = {
    current: {
        time: '2026-12-15T14:15',
        temperature_2m: 3.6,
        apparent_temperature: -0.4,
        relative_humidity_2m: 81,
        wind_speed_10m: 12.3,
        weather_code: 3,
        is_day: 1,
    },
    hourly: {
        time: [14, 15, 16, 17, 18, 19, 20].map(
            (hour) => `2026-12-15T${hour}:00`,
        ),
        temperature_2m: [3.5, 3.1, 2.4, 1.8, 1.2, 0.9, 0.5],
        weather_code: [3, 3, 61, 61, 71, 0, 0],
        is_day: [1, 1, 1, 0, 0, 0, 0],
        precipitation_probability: [0, 5, 40, 65, 30, 0, 0],
    },
};

interface Answers {
    places?: object[];
    forecast?: Response;
}

/**
 * A context whose fetch answers the geocoder with the places, and the forecast API with the forecast.
 */
function contextFor(
    settings: ExtensionContext['settings'],
    answers: Answers = {},
) {
    const store = new Map<string, unknown>();
    const fetch = vi.fn((url: string | URL) => {
        const isGeocoder = new URL(url).host === 'geocoding-api.open-meteo.com';

        if (isGeocoder)
            return Promise.resolve(
                Response.json({ results: answers.places ?? [VIENNA] }),
            );

        return Promise.resolve(
            answers.forecast?.clone() ?? Response.json(FORECAST),
        );
    });
    const context: ExtensionContext = {
        fetch,
        cache: {
            get: <T>(key: string) => Promise.resolve(store.get(key) as T),
            set: (key, value) => Promise.resolve(void store.set(key, value)),
            delete: (key) => Promise.resolve(void store.delete(key)),
        },
        settings: { location: '', units: 'metric', ...settings },
    };

    return { context, fetch };
}

const EN_US: DashboardWidgetRequest = {
    locale: { language: 'en', region: 'US' },
};

function forecastUrlOf(fetch: ReturnType<typeof contextFor>['fetch']): URL {
    const urls = fetch.mock.calls.map(([url]) => new URL(url));

    return urls.find((url) => url.host === 'api.open-meteo.com')!;
}

async function streamToHtml(context: ExtensionContext): Promise<string> {
    let html = '';

    for await (const piece of weather.stream(EN_US, context)) html += piece;

    return html;
}

describe('weather extension', () => {
    it('renders a loading panel for the stream to fill in', async () => {
        const { context, fetch } = contextFor({ location: 'Vienna' });
        const html = await weather.render(EN_US, context);

        expect(html).toContain('data-stream-target');
        expect(html).toContain('class="ui-loading"');
        expect(fetch).not.toHaveBeenCalled();
    });

    it('shows the current weather at the geocoded place', async () => {
        const { context } = contextFor({ location: 'Vienna' });
        const html = await streamToHtml(context);

        expect(html).toContain(
            '<h2 class="weather-place">Wien <span class="weather-country">Austria</span></h2>',
        );
        expect(html).toContain('<p class="weather-hero-temperature">4°</p>');
        expect(html).toContain(
            '<p class="weather-hero-description">Overcast</p>',
        );
        expect(html).toContain('Feels like 0°');
        expect(html).toContain('<dd>81%</dd>');
        expect(html).toContain(
            '<dd>12 <span class="weather-stat-unit">km/h</span></dd>',
        );
    });

    it("dates it at the place's own time", async () => {
        const { context } = contextFor({ location: 'Vienna' });
        const html = await streamToHtml(context);

        expect(html).toContain(
            'datetime="2026-12-15T14:15">Tue, Dec 15</time>',
        );
    });

    it("shows now, then the hours after it, at the place's own time", async () => {
        const { context } = contextFor({ location: 'Vienna' });
        const html = await streamToHtml(context);
        const hourLabels = [
            ...html.matchAll(/"weather-hour-time">([^<]+)</g),
        ].map((match) => match[1]);

        expect(hourLabels).toEqual([
            'Now',
            '3 PM',
            '4 PM',
            '5 PM',
            '6 PM',
            '7 PM',
            '8 PM',
        ]);
        expect(html).toContain('<li class="weather-hour" title="Light rain">');
    });

    it("shows the chance of rain only for hours where it's likely", async () => {
        const { context } = contextFor({ location: 'Vienna' });
        const html = await streamToHtml(context);
        const chances = [
            ...html.matchAll(
                /"weather-hour-precipitation"[^>]*>.*?<span>([^<]+)</g,
            ),
        ].map((match) => match[1]);

        expect(chances).toEqual(['40%', '65%', '30%']);
    });

    it("asks for the place's coordinates in the set units", async () => {
        const { context, fetch } = contextFor({
            location: 'Vienna',
            units: 'imperial',
        });
        const html = await streamToHtml(context);
        const params = forecastUrlOf(fetch).searchParams;

        expect(params.get('latitude')).toBe('48.21');
        expect(params.get('longitude')).toBe('16.37');
        expect(params.get('temperature_unit')).toBe('fahrenheit');
        expect(params.get('wind_speed_unit')).toBe('mph');
        expect(html).toContain(
            '<dd>12 <span class="weather-stat-unit">mph</span></dd>',
        );
    });

    it('takes coordinates as given, without the geocoder', async () => {
        const { context, fetch } = contextFor({ location: '-33.87, 151.21' });
        const html = await streamToHtml(context);

        expect(fetch).toHaveBeenCalledOnce();
        expect(forecastUrlOf(fetch).searchParams.get('latitude')).toBe(
            '-33.87',
        );
        expect(html).toContain('<h2 class="weather-place">-33.87, 151.21</h2>');
    });

    it('picks the place its country or region names', async () => {
        const { context, fetch } = contextFor(
            { location: 'Paris, Texas' },
            { places: [PARIS_FRANCE, PARIS_TEXAS] },
        );

        await streamToHtml(context);

        expect(forecastUrlOf(fetch).searchParams.get('latitude')).toBe('33.66');
    });

    it('caches the place and the forecast', async () => {
        const { context, fetch } = contextFor({ location: 'Vienna' });

        await streamToHtml(context);
        await streamToHtml(context);

        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('says how to set a location while there is none', async () => {
        const { context, fetch } = contextFor({});

        expect(await weather.render(EN_US, context)).toContain(
            'No location yet',
        );
        expect(fetch).not.toHaveBeenCalled();
    });

    it("says when it can't find the place", async () => {
        const { context } = contextFor(
            { location: 'Atlantis' },
            { places: [] },
        );

        expect(await streamToHtml(context)).toContain(
            'Couldn&#39;t find &quot;Atlantis&quot;',
        );
    });

    it("says why the weather couldn't load", async () => {
        const { context } = contextFor(
            { location: 'Vienna' },
            { forecast: new Response('', { status: 503 }) },
        );

        expect(await streamToHtml(context)).toContain(
            'Couldn&#39;t load the weather. Open-Meteo responded with 503.',
        );
    });
});

describe('parseCoordinates', () => {
    it('reads a latitude and longitude, and nothing else', () => {
        expect(parseCoordinates('48.21,16.37')).toEqual({
            name: '48.21,16.37',
            latitude: 48.21,
            longitude: 16.37,
        });
        expect(parseCoordinates('91, 16')).toBeNull();
        expect(parseCoordinates('Vienna')).toBeNull();
    });
});

describe('iconOf', () => {
    it('shows the moon instead of the sun at night', () => {
        expect(iconOf(0, true)).toBe('clear');
        expect(iconOf(0, false)).toBe('clear-night');
        expect(iconOf(63, false)).toBe('rain');
    });

    it("shows a cloud for a code it doesn't know", () => {
        expect(iconOf(42, true)).toBe('cloudy');
    });
});

describe('formatTemperature', () => {
    it('rounds to whole degrees, without a minus on zero', () => {
        expect(formatTemperature(3.6)).toBe('4°');
        expect(formatTemperature(-0.4)).toBe('0°');
        expect(formatTemperature(-2.5)).toBe('-2°');
    });
});
