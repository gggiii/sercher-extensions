/**
 * An iCalendar (.ics) file, read with the vendored ical.js: the calendar's name and zone, and the next times its events take place.
 */

import ICAL, {
    type IcalComponent,
    type IcalEvent,
    type IcalTime,
} from './ical.js';
import { DAY_MS, isTimeZone, toInstantMs } from './wall-clock.ts';

// The parsed file as jCal, which is plain JSON, so it can be cached.
export type CalendarFile = unknown[];

export interface EventOccurrence {
    title: string;
    location: string;
    // The event's own page. Empty without one.
    url: string;
    isAllDay: boolean;
    startsAt: number;
    endsAt: number;
}

const SECOND_MS = 1000;
const FLOATING_TIME_ZONE_ID = 'floating';
const CANCELLED_STATUS = 'CANCELLED';
// A floating time's seconds are up to a day off the moment.
const PAST_END_MARGIN_MS = 2 * DAY_MS;
// Stops reading a repeating event that never ends. Enough for a daily one since 1970.
const MAX_REPEATS_READ = 25_000;

/**
 * Throws when the text isn't an iCalendar file, or holds a value ical.js can't read, such as a date that isn't one.
 */
export function parseCalendarFile(text: string): CalendarFile {
    try {
        return ICAL.parse(text.trim());
    } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);

        throw new Error(
            `The link doesn't lead to an iCalendar file that can be read: ${reason}`,
        );
    }
}

/**
 * Empty when the file names none.
 */
export function readCalendarName(calendarFile: CalendarFile): string {
    // ical.js leaves the text of properties outside the standard escaped.
    return readText(new ICAL.Component(calendarFile), 'x-wr-calname').replace(
        /\\([,;\\])/g,
        '$1',
    );
}

/**
 * The IANA zone the calendar's owner keeps it in. Empty when the file names none.
 */
export function readCalendarTimeZone(calendarFile: CalendarFile): string {
    const timeZone = readText(
        new ICAL.Component(calendarFile),
        'x-wr-timezone',
    );

    return isTimeZone(timeZone) ? timeZone : '';
}

/**
 * The occurrences that haven't ended yet, soonest first, the running ones included, with each repeat of a
 * repeating event as its own. At most `limit` of them. Times without a zone of their own, such as
 * all-day events', are read in the given zone.
 */
export function listUpcomingOccurrences(
    calendarFile: CalendarFile,
    now: number,
    timeZone: string,
    limit: number,
): EventOccurrence[] {
    const events = new ICAL.Component(calendarFile)
        .getAllSubcomponents('vevent')
        .map((component) => new ICAL.Event(component));
    const replacedStartsByUid = collectReplacedStarts(events, timeZone);

    return events
        .filter(
            (event) =>
                readText(event.component, 'status').toUpperCase() !==
                CANCELLED_STATUS,
        )
        .flatMap((event) =>
            listEventOccurrences(
                event,
                replacedStartsByUid.get(event.uid),
                now,
                timeZone,
                limit,
            ),
        )
        .sort((first, second) => first.startsAt - second.startsAt)
        .slice(0, limit);
}

/**
 * The repeats of each repeating event that another event replaces, by the repeating event's uid.
 * A cancelled replacement counts too, as that's how one repeat gets cancelled.
 */
function collectReplacedStarts(
    events: IcalEvent[],
    timeZone: string,
): Map<string | null, Set<number>> {
    const replacedStartsByUid = new Map<string | null, Set<number>>();

    for (const event of events) {
        if (!event.recurrenceId) continue;

        const replacedStarts = replacedStartsByUid.get(event.uid) ?? new Set();

        replacedStarts.add(
            toInstant(event.recurrenceId, timeZoneOf(event, timeZone)),
        );
        replacedStartsByUid.set(event.uid, replacedStarts);
    }

    return replacedStartsByUid;
}

function listEventOccurrences(
    event: IcalEvent,
    replacedStarts: Set<number> | undefined,
    now: number,
    timeZone: string,
    limit: number,
): EventOccurrence[] {
    const eventTimeZone = timeZoneOf(event, timeZone);
    const occurrences: EventOccurrence[] = [];

    for (const start of listEventStarts(event)) {
        if (occurrences.length === limit) break;

        const end = start.clone();

        end.addDuration(event.duration);

        // Checked before converting to a moment, which is slow, as a long-running event has thousands of past repeats.
        if (end.toUnixTime() * SECOND_MS < now - PAST_END_MARGIN_MS) continue;

        const startsAt = toInstant(start, eventTimeZone);
        const endsAt = toInstant(end, eventTimeZone);
        const isReplaced = !event.recurrenceId && replacedStarts?.has(startsAt);

        if (isReplaced || endsAt <= now) continue;

        occurrences.push({
            title: toOneLine(event.summary),
            location: toOneLine(event.location),
            url: readText(event.component, 'url'),
            isAllDay: start.isDate,
            startsAt,
            endsAt,
        });
    }

    return occurrences;
}

/**
 * Empty for an event without a start, or with a recurrence rule ical.js turns down, so one broken event doesn't take the widget down.
 */
function* listEventStarts(event: IcalEvent): Generator<IcalTime> {
    if (!event.startDate) return;

    if (!event.isRecurring()) {
        yield event.startDate;
        return;
    }

    try {
        const iterator = event.iterator();

        for (
            let repeatIndex = 0;
            repeatIndex < MAX_REPEATS_READ;
            repeatIndex++
        ) {
            const start = iterator.next();

            if (!start) return;

            yield start;
        }
    } catch {
        return;
    }
}

/**
 * The zone the event's floating times are read in: the one its start names when the file doesn't define it,
 * and otherwise the given one.
 */
function timeZoneOf(event: IcalEvent, timeZone: string): string {
    const startTimeZone =
        event.component.getFirstProperty('dtstart')?.getParameter('tzid') ?? '';

    return isTimeZone(startTimeZone) ? startTimeZone : timeZone;
}

function toInstant(time: IcalTime, floatingTimeZone: string): number {
    const unixMs = time.toUnixTime() * SECOND_MS;

    return time.zone.tzid === FLOATING_TIME_ZONE_ID
        ? toInstantMs(unixMs, floatingTimeZone)
        : unixMs;
}

function readText(component: IcalComponent, propertyName: string): string {
    const value = component.getFirstPropertyValue(propertyName);

    return typeof value === 'string' ? value.trim() : '';
}

/**
 * Titles and locations are shown on one line, so line breaks become spaces.
 */
function toOneLine(text: string | null): string {
    return (text ?? '').replace(/\s+/g, ' ').trim();
}
