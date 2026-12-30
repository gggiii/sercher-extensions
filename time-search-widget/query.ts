/**
 * Tells time searches like "time in tokyo" or "pst" apart from others that mention time,
 * like "screen time".
 */

import { isStandaloneZone } from './zones.ts';

/**
 * What a time search asks for. An empty place is the visitor's own time. A loose place
 * came without "in" or "at", like "tokyo time", so it only counts when it's well known.
 */
export interface TimeQuery {
    place: string;
    loose: boolean;
}

const ZONE_WORD = '(?:time ?zone)';
const TIME_WORD = `(?:${ZONE_WORD}|time)`;
const WHAT = "what(?:'s| is)?";

// "time now", "current time" and "local time" all ask for the same thing.
const FILLER_WORDS = /\b(?:right now|now|currently|current|local|exact)\b/g;

const OWN_TIME_PATTERNS = [
    new RegExp(`^(?:${WHAT} )?(?:the |my )?${TIME_WORD}(?: is it)?$`),
    new RegExp(`^what ${TIME_WORD} am i in$`),
    /^clock$/,
];

const EXPLICIT_PLACE_PATTERNS = [
    new RegExp(`^${WHAT} (?:the )?${TIME_WORD}(?: is it)? (?:in|at|for) (.+)$`),
    new RegExp(`^${TIME_WORD} (?:in|at|for|of) (.+)$`),
    new RegExp(`^what ${ZONE_WORD} is (.+?)(?: in)?$`),
    new RegExp(`^(.+?) ${ZONE_WORD}$`),
];

const LOOSE_PLACE_PATTERNS = [
    new RegExp(`^${TIME_WORD} (.+)$`),
    /^(.+?) time$/,
];

// Common phrases that are never about a place, like "time machine". The \w* also covers "traveler" and "travelling".
const OFF_TOPIC_WORDS_AFTER_TIME = (
    'calculator card complexity converter difference frame keeper lapse limit line loop ' +
    'machine magazine management out series sheet signature span stamp table tracker ' +
    'tracking travel\\w* value'
).split(' ');

// The same for "screen time".
const OFF_TOPIC_WORDS_BEFORE_TIME = [
    ...(
        'any average bed big boiling cook cooking delivery dinner down epoch every exposure first ' +
        'free full game good half hard last lead load loading long lunch max military nap next ' +
        'no one over part play prime quality reaction real response run screen shipping show ' +
        'sidereal spare standard story summer tea total travel unix up wait waiting winter'
    ).split(' '),
    'daylight saving',
    'daylight savings',
];

const OFF_TOPIC_PATTERNS = [
    new RegExp(`^time (?:${OFF_TOPIC_WORDS_AFTER_TIME.join('|')})\\b`),
    new RegExp(`^(?:${OFF_TOPIC_WORDS_BEFORE_TIME.join('|')}) time$`),
];

const MAX_PLACE_WORDS = 5;

/**
 * What the search asks the time of, or null when it isn't about the time.
 */
export function parseTimeQuery(text: string): TimeQuery | null {
    const normalized = normalize(text);

    if (isStandaloneZone(normalized))
        return { place: normalized, loose: false };

    if (OWN_TIME_PATTERNS.some((pattern) => pattern.test(normalized))) {
        return { place: '', loose: false };
    }

    const explicitPlace = findPlaceByPatterns(
        EXPLICIT_PLACE_PATTERNS,
        normalized,
    );

    if (explicitPlace !== null) return toPlaceQuery(explicitPlace, false);

    if (OFF_TOPIC_PATTERNS.some((pattern) => pattern.test(normalized))) {
        return null;
    }

    const loosePlace = findPlaceByPatterns(LOOSE_PLACE_PATTERNS, normalized);

    return loosePlace === null ? null : toPlaceQuery(loosePlace, true);
}

/**
 * Lowercase, without trailing punctuation or filler words like "now".
 */
function normalize(text: string): string {
    const lowercase = text
        .trim()
        .toLowerCase()
        .replaceAll('’', "'")
        .replace(/[?!.]+$/, '');

    // Collapsed before the filler is removed too, so "right  now" is still one filler.
    return collapseSpaces(collapseSpaces(lowercase).replace(FILLER_WORDS, ' '));
}

function collapseSpaces(text: string): string {
    return text.replace(/\s+/g, ' ').trim();
}

function findPlaceByPatterns(patterns: RegExp[], text: string): string | null {
    for (const pattern of patterns) {
        const match = pattern.exec(text);

        if (match) return cleanPlace(match[1]);
    }

    return null;
}

/**
 * "pacific standard time" names the zone, not a place called "pacific standard".
 */
function cleanPlace(place: string): string {
    return place
        .replace(/^the /, '')
        .replace(/ (?:standard|daylight)$/, '')
        .trim();
}

function toPlaceQuery(place: string, loose: boolean): TimeQuery | null {
    if (!isPlausiblePlace(place) && !isStandaloneZone(place)) return null;

    return { place, loose };
}

function isPlausiblePlace(place: string): boolean {
    return (
        place !== '' &&
        !/\d/.test(place) &&
        place.split(' ').length <= MAX_PLACE_WORDS
    );
}
