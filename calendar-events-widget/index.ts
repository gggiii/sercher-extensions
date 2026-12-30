/**
 * The next events of iCal calendars in one list for dashboards, each marked with its calendar's colour.
 *
 * - render shows the panel at once, so a slow calendar never holds up the page. stream fills it in.
 * - Days and times are worked out on the server, in the set time zone, as it doesn't know each visitor's.
 */

import { Eta } from 'eta';
import type {
    DashboardWidgetExtension,
    DashboardWidgetRequest,
    ExtensionContext,
    ExtensionSettingObject,
    SearchLocale,
} from '../vendor-types.js';
import { toLanguageTag } from '../shared/language-tag.ts';
import {
    type CalendarFile,
    type EventOccurrence,
    listUpcomingOccurrences,
    parseCalendarFile,
    readCalendarName,
    readCalendarTimeZone,
} from './calendar-file.ts';
import { DAY_MS, isTimeZone, startOfDay, toWallClockMs } from './wall-clock.ts';

interface CalendarEventsSettings {
    calendars: CalendarSettings[];
    eventCount: number;
    openInNewTab: boolean;
    // An IANA zone, or empty for the first calendar's own.
    timeZone: string;
}

interface CalendarSettings {
    // Empty for the calendar's own name.
    name: string;
    url: string;
    color: string;
}

interface LoadedCalendar {
    name: string;
    color: string;
    // Empty when the calendar names none.
    timeZone: string;
    calendarFile: CalendarFile;
}

interface CalendarOccurrence extends EventOccurrence {
    calendarName: string;
    color: string;
}

interface EventRow {
    title: string;
    // The event's own page. Empty without one, which leaves the row unlinked.
    url: string;
    color: string;
    // The calendar's name and, when the event has one, its location.
    detail: string;
    // e.g. "Dec" and "18". A running event shows today's, not the day it started.
    monthLabel: string;
    dayLabel: string;
    // The start's time of day, e.g. "2:00 PM", or "All day".
    timeLabel: string;
    // How far off the day is, e.g. "tomorrow" or "in 3 days". "now" for a running event.
    dayDistanceLabel: string;
    startsAt: string;
}

// Short, so a new event shows up soon, and still spares the calendar's host a request on every page load.
const CACHE_TTL_MS = 60 * 1000;
// Bumped when CalendarFile changes, so older cached calendars aren't rendered.
const CACHE_KEY_PREFIX = 'v1:';
const DEFAULT_EVENT_COUNT = 4;
const FALLBACK_TIME_ZONE = 'UTC';
const CALENDAR_ACCEPT_HEADER = 'text/calendar, text/plain;q=0.9, */*;q=0.8';
// Given in order to the calendars that set no colour. Mid-tones, so they show on light and dark themes.
const DEFAULT_CALENDAR_COLORS = [
    '#3b82f6',
    '#22a55b',
    '#f59e0b',
    '#ef4444',
    '#a855f7',
    '#14b8a6',
    '#ec4899',
    '#f97316',
];
// A hex colour or a colour's name, and nothing that could do more in an SVG's fill.
const CALENDAR_COLOR_PATTERN = /^(#[0-9a-f]{3}|#[0-9a-f]{6}|[a-z]+)$/i;
const UNTITLED_EVENT_TITLE = 'Untitled event';
const ALL_DAY_LABEL = 'All day';

const eta = new Eta({ views: `${import.meta.dirname}/views`, cache: true });

export default {
    type: 'dashboard-widget',
    id: 'calendar-events',
    name: 'Calendar Events',
    render,
    stream,
} satisfies DashboardWidgetExtension;

function render(
    _request: DashboardWidgetRequest,
    context: ExtensionContext,
): Promise<string> {
    const settingsProblem = describeSettingsProblem(readSettings(context));

    return Promise.resolve(
        settingsProblem
            ? renderMessage(settingsProblem)
            : eta.render('shell', {}),
    );
}

/**
 * The whole panel with the next events of every calendar that loaded, or with why none did.
 */
async function* stream(
    request: DashboardWidgetRequest,
    context: ExtensionContext,
): AsyncGenerator<string> {
    const settings = readSettings(context);

    if (describeSettingsProblem(settings)) return;

    const results = await Promise.allSettled(
        settings.calendars.map((calendar) =>
            lookUpCalendar(calendar.url, request.signal, context),
        ),
    );
    const loadedCalendars = settings.calendars.flatMap(
        (calendarSettings, index) => {
            const result = results[index];

            return result.status === 'fulfilled'
                ? [toLoadedCalendar(calendarSettings, result.value)]
                : [];
        },
    );

    if (loadedCalendars.length === 0) {
        yield renderMessage(describeFailure(settings, results));
        return;
    }

    const now = Date.now();
    const timeZone = pickTimeZone(settings, loadedCalendars);

    yield eta.render('events', {
        rows: listNextOccurrences(
            loadedCalendars,
            now,
            timeZone,
            settings.eventCount,
        ).map(toEventRow(now, timeZone, request.locale)),
        failedCalendarNames: settings.calendars
            .filter((_calendar, index) => results[index].status === 'rejected')
            .map((calendar) => calendar.name || hostOf(calendar.url)),
        openInNewTab: settings.openInNewTab,
    });
}

function readSettings(context: ExtensionContext): CalendarEventsSettings {
    const { calendars, event_count, time_zone, open_in_new_tab } =
        context.settings;

    return {
        calendars: readCalendars(calendars),
        eventCount: readEventCount(event_count),
        openInNewTab: open_in_new_tab === true,
        timeZone: typeof time_zone === 'string' ? time_zone.trim() : '',
    };
}

/**
 * The saved calendars that have a link, each with a colour: its own, or the next default one.
 */
function readCalendars(value: unknown): CalendarSettings[] {
    if (!Array.isArray(value)) return [];

    return value
        .filter(
            (calendar): calendar is ExtensionSettingObject =>
                typeof calendar === 'object',
        )
        .filter((calendar) => String(calendar.url ?? '').trim())
        .map((calendar, index) => ({
            name: String(calendar.name ?? '').trim(),
            url: String(calendar.url).trim(),
            color:
                readColor(calendar.color) ||
                DEFAULT_CALENDAR_COLORS[index % DEFAULT_CALENDAR_COLORS.length],
        }));
}

/**
 * Empty for no colour, or for one that isn't a hex colour or a colour's name.
 */
function readColor(value: unknown): string {
    const color = String(value ?? '').trim();

    return CALENDAR_COLOR_PATTERN.test(color) ? color : '';
}

function readEventCount(value: unknown): number {
    const isPositiveInteger =
        typeof value === 'number' && Number.isInteger(value) && value > 0;

    return isPositiveInteger ? value : DEFAULT_EVENT_COUNT;
}

/**
 * What to fix in the settings before any calendar can be shown. Empty when there's nothing to.
 */
function describeSettingsProblem(settings: CalendarEventsSettings): string {
    if (settings.calendars.length === 0) {
        return 'No calendars yet. Add one to "calendars", with its iCal link.';
    }

    if (settings.timeZone && !isTimeZone(settings.timeZone)) {
        return `"${settings.timeZone}" isn't a time zone. Set "time_zone" to one such as Europe/Vienna.`;
    }

    return '';
}

/**
 * The calendar, cached. Failures aren't, so a calendar that was down is tried again next time.
 */
async function lookUpCalendar(
    calendarUrl: string,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<CalendarFile> {
    const cacheKey = CACHE_KEY_PREFIX + calendarUrl;
    const cached = await context.cache.get<CalendarFile>(cacheKey);

    if (cached !== undefined) return cached;

    const calendarFile = await fetchCalendar(calendarUrl, signal, context);

    await context.cache.set(cacheKey, calendarFile, CACHE_TTL_MS);

    return calendarFile;
}

async function fetchCalendar(
    calendarUrl: string,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<CalendarFile> {
    const response = await context.fetch(calendarUrl, {
        headers: { Accept: CALENDAR_ACCEPT_HEADER },
        signal,
    });

    if (!response.ok) {
        throw new Error(`The calendar responded with ${response.status}`);
    }

    return parseCalendarFile(await response.text());
}

function toLoadedCalendar(
    settings: CalendarSettings,
    calendarFile: CalendarFile,
): LoadedCalendar {
    return {
        name:
            settings.name ||
            readCalendarName(calendarFile) ||
            hostOf(settings.url),
        color: settings.color,
        timeZone: readCalendarTimeZone(calendarFile),
        calendarFile,
    };
}

function pickTimeZone(
    settings: CalendarEventsSettings,
    loadedCalendars: LoadedCalendar[],
): string {
    const firstCalendarTimeZone = loadedCalendars.find(
        (calendar) => calendar.timeZone,
    )?.timeZone;

    return settings.timeZone || firstCalendarTimeZone || FALLBACK_TIME_ZONE;
}

/**
 * The soonest occurrences across the calendars, soonest first.
 */
function listNextOccurrences(
    loadedCalendars: LoadedCalendar[],
    now: number,
    timeZone: string,
    limit: number,
): CalendarOccurrence[] {
    return loadedCalendars
        .flatMap(({ name, color, calendarFile }) =>
            listUpcomingOccurrences(calendarFile, now, timeZone, limit).map(
                (occurrence) => ({
                    ...occurrence,
                    calendarName: name,
                    color,
                }),
            ),
        )
        .sort((first, second) => first.startsAt - second.startsAt)
        .slice(0, limit);
}

function toEventRow(
    now: number,
    timeZone: string,
    locale: SearchLocale,
): (occurrence: CalendarOccurrence) => EventRow {
    const languageTag = toLanguageTag(locale) || undefined;
    const monthFormat = new Intl.DateTimeFormat(languageTag, {
        month: 'short',
        timeZone,
    });
    const dayFormat = new Intl.DateTimeFormat(languageTag, {
        day: 'numeric',
        timeZone,
    });
    const timeFormat = new Intl.DateTimeFormat(languageTag, {
        hour: 'numeric',
        minute: '2-digit',
        timeZone,
    });
    const relativeTimeFormat = new Intl.RelativeTimeFormat(languageTag, {
        numeric: 'auto',
    });
    const today = startOfDay(toWallClockMs(now, timeZone));

    return ({
        title,
        location,
        url,
        isAllDay,
        startsAt,
        calendarName,
        color,
    }) => {
        const isRunning = startsAt <= now;
        const shownAt = Math.max(startsAt, now);
        const daysAway = Math.round(
            (startOfDay(toWallClockMs(shownAt, timeZone)) - today) / DAY_MS,
        );

        return {
            title: title || UNTITLED_EVENT_TITLE,
            url: isHttpUrl(url) ? url : '',
            color,
            detail: [calendarName, location].filter(Boolean).join(' · '),
            monthLabel: monthFormat.format(shownAt),
            dayLabel: dayFormat.format(shownAt),
            timeLabel: isAllDay ? ALL_DAY_LABEL : timeFormat.format(startsAt),
            dayDistanceLabel:
                isRunning && !isAllDay
                    ? relativeTimeFormat.format(0, 'second')
                    : relativeTimeFormat.format(daysAway, 'day'),
            startsAt: new Date(startsAt).toISOString(),
        };
    };
}

function describeFailure(
    settings: CalendarEventsSettings,
    results: PromiseSettledResult<CalendarFile>[],
): string {
    const firstFailure = results.find(
        (result) => result.status === 'rejected',
    )?.reason;
    const reason =
        firstFailure instanceof Error
            ? firstFailure.message
            : String(firstFailure);
    const summary =
        settings.calendars.length === 1
            ? "Couldn't load the calendar."
            : "Couldn't load any of the calendars.";

    return `${summary} ${reason}.`;
}

function renderMessage(message: string): string {
    return eta.render('message', { message });
}

function hostOf(url: string): string {
    if (!URL.canParse(url)) return url;

    return new URL(url).hostname;
}

function isHttpUrl(text: string): boolean {
    return /^https?:\/\//i.test(text);
}
