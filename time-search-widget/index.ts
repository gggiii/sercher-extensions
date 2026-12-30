/**
 * Clock widget above the results for searches like "time", "time in tokyo" or "pst", with a
 * map of the world's time zones.
 */

import { Eta } from 'eta';
import type {
    ExtensionContext,
    SearchQuery,
    SearchWidgetExtension,
} from '../vendor-types.js';
import { findPlace } from './places.ts';
import { parseTimeQuery } from './query.ts';
import type { TimePlace } from './zones.ts';

/**
 * How the clock looks, from the extension's settings.
 */
interface ClockDisplay {
    timeFormat: string;
    showSeconds: boolean;
}

const TIME_FORMATS = ['auto', '12', '24'];
const DEFAULT_TIME_FORMAT = 'auto';
const TIME_FORMAT_SETTING = 'time_format';
const SHOW_SECONDS_SETTING = 'show_seconds';
const LOCAL_TIME_NAME = 'Your local time';
const UNAVAILABLE_MESSAGE =
    'The time for this place is unavailable right now, try again later.';

const eta = new Eta({ views: `${import.meta.dirname}/views`, cache: true });

/**
 * The clock for the searched place, or the visitor's own without one. A loose search naming
 * no known place is likely not about the time, so it and its failures show nothing.
 */
async function render(
    query: SearchQuery,
    context: ExtensionContext,
): Promise<string> {
    const timeQuery = parseTimeQuery(query.text);

    if (!timeQuery) return '';

    const display = readClockDisplay(context);

    if (!timeQuery.place) return renderTime(null, display, query);

    try {
        const place = await findPlace(
            timeQuery.place,
            timeQuery.loose,
            query,
            context,
        );

        return place ? renderTime(place, display, query) : '';
    } catch {
        return timeQuery.loose ? '' : renderUnavailable();
    }
}

function readClockDisplay(context: ExtensionContext): ClockDisplay {
    const timeFormat = String(context.settings[TIME_FORMAT_SETTING] ?? '');

    return {
        timeFormat: TIME_FORMATS.includes(timeFormat)
            ? timeFormat
            : DEFAULT_TIME_FORMAT,
        showSeconds: context.settings[SHOW_SECONDS_SETTING] !== false,
    };
}

/**
 * The widget for the place, or for the visitor's own time without one. client/index.ts fills in
 * the clock, as only the browser knows the visitor's zone.
 */
function renderTime(
    place: TimePlace | null,
    display: ClockDisplay,
    query: SearchQuery,
): string {
    const { language, region } = query.locale;

    return eta.render('time', {
        placeName: place?.name ?? LOCAL_TIME_NAME,
        zone: place?.zone ?? '',
        offsetMinutes: place?.offsetMinutes ?? '',
        geocoded: place?.geocoded ?? false,
        locale: [language, region].filter(Boolean).join('-'),
        ...display,
    });
}

function renderUnavailable(): string {
    return eta.render('unavailable', { message: UNAVAILABLE_MESSAGE });
}

export default {
    type: 'search-widget',
    id: 'time',
    name: 'Time',
    render,
} satisfies SearchWidgetExtension;
