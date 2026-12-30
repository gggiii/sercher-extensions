/**
 * What Open-Meteo's WMO weather codes mean, in words and as one of the widget's icons.
 */

// The names views/icon.eta draws.
export type WeatherIcon =
    | 'clear'
    | 'clear-night'
    | 'partly-cloudy'
    | 'partly-cloudy-night'
    | 'cloudy'
    | 'fog'
    | 'rain'
    | 'snow'
    | 'thunderstorm';

interface WeatherCondition {
    description: string;
    // The daytime icon. Clear skies get a night one, see NIGHT_ICONS.
    icon: WeatherIcon;
}

// The codes Open-Meteo documents at https://open-meteo.com/en/docs, under "WMO Weather interpretation codes".
const CONDITIONS: Record<number, WeatherCondition> = {
    0: { description: 'Clear', icon: 'clear' },
    1: { description: 'Mainly clear', icon: 'clear' },
    2: { description: 'Partly cloudy', icon: 'partly-cloudy' },
    3: { description: 'Overcast', icon: 'cloudy' },
    45: { description: 'Fog', icon: 'fog' },
    48: { description: 'Freezing fog', icon: 'fog' },
    51: { description: 'Light drizzle', icon: 'rain' },
    53: { description: 'Drizzle', icon: 'rain' },
    55: { description: 'Heavy drizzle', icon: 'rain' },
    56: { description: 'Light freezing drizzle', icon: 'rain' },
    57: { description: 'Freezing drizzle', icon: 'rain' },
    61: { description: 'Light rain', icon: 'rain' },
    63: { description: 'Rain', icon: 'rain' },
    65: { description: 'Heavy rain', icon: 'rain' },
    66: { description: 'Light freezing rain', icon: 'rain' },
    67: { description: 'Freezing rain', icon: 'rain' },
    71: { description: 'Light snow', icon: 'snow' },
    73: { description: 'Snow', icon: 'snow' },
    75: { description: 'Heavy snow', icon: 'snow' },
    77: { description: 'Snow grains', icon: 'snow' },
    80: { description: 'Light showers', icon: 'rain' },
    81: { description: 'Showers', icon: 'rain' },
    82: { description: 'Heavy showers', icon: 'rain' },
    85: { description: 'Snow showers', icon: 'snow' },
    86: { description: 'Heavy snow showers', icon: 'snow' },
    95: { description: 'Thunderstorm', icon: 'thunderstorm' },
    96: { description: 'Thunderstorm with hail', icon: 'thunderstorm' },
    99: { description: 'Thunderstorm with heavy hail', icon: 'thunderstorm' },
};

// A code Open-Meteo adds later still shows, just without a precise name.
const UNKNOWN_CONDITION: WeatherCondition = {
    description: 'Unknown',
    icon: 'cloudy',
};

// The sun becomes the moon at night. Clouds, rain and snow look the same either way.
const NIGHT_ICONS: Partial<Record<WeatherIcon, WeatherIcon>> = {
    clear: 'clear-night',
    'partly-cloudy': 'partly-cloudy-night',
};

export function describeWeatherCode(weatherCode: number): string {
    return conditionOf(weatherCode).description;
}

export function iconOf(weatherCode: number, isDay: boolean): WeatherIcon {
    const { icon } = conditionOf(weatherCode);

    if (isDay) return icon;

    return NIGHT_ICONS[icon] ?? icon;
}

function conditionOf(weatherCode: number): WeatherCondition {
    return CONDITIONS[weatherCode] ?? UNKNOWN_CONDITION;
}
