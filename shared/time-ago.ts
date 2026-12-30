const RELATIVE_TIME_UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
    ['year', 365 * 24 * 60 * 60 * 1000],
    ['month', 30 * 24 * 60 * 60 * 1000],
    ['week', 7 * 24 * 60 * 60 * 1000],
    ['day', 24 * 60 * 60 * 1000],
    ['hour', 60 * 60 * 1000],
    ['minute', 60 * 1000],
];

/**
 * "3 days ago" in the largest unit that fits, as the server doesn't know the visitor's time zone for a date.
 * Empty without a date.
 */
export function formatTimeAgo(
    date: string,
    now: number,
    relativeTimeFormat: Intl.RelativeTimeFormat,
): string {
    if (!date) return '';

    // A date a little in the future, from a clock that's off, reads as just now.
    const elapsedMs = Math.max(0, now - new Date(date).getTime());
    const unit = RELATIVE_TIME_UNITS.find(([, unitMs]) => elapsedMs >= unitMs);

    if (!unit) return relativeTimeFormat.format(0, 'minute');

    const [unitName, unitMs] = unit;

    return relativeTimeFormat.format(-Math.floor(elapsedMs / unitMs), unitName);
}
