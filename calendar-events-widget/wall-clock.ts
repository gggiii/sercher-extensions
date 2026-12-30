/**
 * Wall-clock times, as calendars write them: a date and a time of day that mean no moment until a time zone is named.
 *
 * - A wall-clock time is held as the milliseconds UTC shows it at, so Date's UTC methods read its parts.
 */

export const DAY_MS = 24 * 60 * 60 * 1000;

const SECOND_MS = 1000;

// Creating a format is slow, and every conversion in a zone needs the same one.
const partsFormatsByTimeZone = new Map<string, Intl.DateTimeFormat>();

export function isTimeZone(timeZone: string): boolean {
    try {
        new Intl.DateTimeFormat('en', { timeZone });

        return true;
    } catch {
        return false;
    }
}

/**
 * What the zone's clocks show at a moment, to the second.
 */
export function toWallClockMs(instantMs: number, timeZone: string): number {
    const parts = partsFormatFor(timeZone).formatToParts(instantMs);
    const read = (type: Intl.DateTimeFormatPartTypes) =>
        Number(parts.find((part) => part.type === type)?.value);

    return Date.UTC(
        read('year'),
        read('month') - 1,
        read('day'),
        read('hour'),
        read('minute'),
        read('second'),
    );
}

/**
 * The moment the zone's clocks show a wall-clock time. A time the clocks skip when they go forward gives a moment an hour off.
 */
export function toInstantMs(wallClockMs: number, timeZone: string): number {
    // The offset is read at a first guess, then again at the result, which is right unless a clock change sits between the two.
    const guessedInstantMs = wallClockMs - utcOffsetMs(wallClockMs, timeZone);

    return wallClockMs - utcOffsetMs(guessedInstantMs, timeZone);
}

export function startOfDay(wallClockMs: number): number {
    return Math.floor(wallClockMs / DAY_MS) * DAY_MS;
}

function utcOffsetMs(instantMs: number, timeZone: string): number {
    const instantSecondMs = Math.floor(instantMs / SECOND_MS) * SECOND_MS;

    return toWallClockMs(instantSecondMs, timeZone) - instantSecondMs;
}

function partsFormatFor(timeZone: string): Intl.DateTimeFormat {
    let partsFormat = partsFormatsByTimeZone.get(timeZone);

    if (!partsFormat) {
        partsFormat = new Intl.DateTimeFormat('en-US', {
            timeZone,
            hourCycle: 'h23',
            year: 'numeric',
            month: 'numeric',
            day: 'numeric',
            hour: 'numeric',
            minute: 'numeric',
            second: 'numeric',
        });
        partsFormatsByTimeZone.set(timeZone, partsFormat);
    }

    return partsFormat;
}
