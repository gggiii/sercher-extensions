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

// Common phrases around "time" that are never about a place.
const OFF_TOPIC_PATTERN =
    /^(?:time (?:machine|travel\w*|complexity|magazine|series|lapse|card|sheet|management|out|loop|stamp|keeper|line|table|tracking|tracker|frame|limit|span|value|signature|converter|calculator|difference)\b|(?:screen|real|part|full|half|prime|over|bed|dinner|lunch|tea|play|run|lead|travel|cook|cooking|reaction|response|load|loading|down|up|wait|waiting|delivery|shipping|show|game|nap|story|quality|spare|free|first|last|next|one|any|every|no|good|hard|long|big|max|total|average|exposure|boiling|summer|winter|daylight saving|daylight savings|standard|military|sidereal|unix|epoch) time$)/;

const MAX_PLACE_WORDS = 5;

/**
 * What the search asks the time of, or null when it isn't about the time.
 */
export function parseTimeQuery(text: string): TimeQuery | null {
    const normalized = normalize(text);

    if (isStandaloneZone(normalized)) return { place: normalized, loose: false };

    if (OWN_TIME_PATTERNS.some((pattern) => pattern.test(normalized))) {
        return { place: '', loose: false };
    }

    const explicitPlace = findPlaceByPatterns(
        EXPLICIT_PLACE_PATTERNS,
        normalized,
    );

    if (explicitPlace !== null) return toPlaceQuery(explicitPlace, false);

    if (OFF_TOPIC_PATTERN.test(normalized)) return null;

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
