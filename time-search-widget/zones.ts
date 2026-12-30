/**
 * Time zones known without a network request: zone codes like "pst", UTC offsets, IANA names
 * and a few regions.
 */

/**
 * A place whose clock the widget shows. Fixed offsets like UTC+05:30 have offsetMinutes
 * instead of a zone.
 */
export interface TimePlace {
    name: string;
    zone?: string;
    offsetMinutes?: number;
    // Found by Open-Meteo's geocoder, which the widget then credits.
    geocoded?: boolean;
}

const UTC_OFFSET_PATTERN = /^(?:utc|gmt) ?([+-]) ?(\d{1,2})(?::?(\d{2}))?$/;
const MAX_OFFSET_MINUTES = 14 * 60;
const MINUTES_PER_HOUR = 60;

const IANA_ZONES = new Map(
    Intl.supportedValuesOf('timeZone').map((zone) => [
        zone.toLowerCase(),
        zone,
    ]),
);

/**
 * The place for a zone code, offset, IANA name or known region, or null to leave it to the geocoder.
 * Expects lowercase text.
 */
export function resolveWithoutLookup(text: string): TimePlace | null {
    const abbreviatedZone = ZONE_ABBREVIATIONS.get(text);

    if (abbreviatedZone) {
        return { name: text.toUpperCase(), zone: abbreviatedZone };
    }

    return findIanaZone(text) ?? parseUtcOffset(text) ?? findRegion(text);
}

/**
 * Whether a whole query like "pst" or "utc+2" names a zone, without any "time" around it.
 */
export function isStandaloneZone(text: string): boolean {
    const isAbbreviation =
        ZONE_ABBREVIATIONS.has(text) &&
        !ABBREVIATIONS_NEEDING_TIME_WORD.has(text);

    return isAbbreviation || parseUtcOffset(text) !== null;
}

function findIanaZone(text: string): TimePlace | null {
    const zone = IANA_ZONES.get(text);

    if (!zone) return null;

    // "America/New_York" is shown as "New York".
    const city = zone.split('/').pop() ?? zone;

    return { name: city.replaceAll('_', ' '), zone };
}

/**
 * A fixed offset like "utc+5:30", or null when the text isn't a valid one.
 */
function parseUtcOffset(text: string): TimePlace | null {
    const match = UTC_OFFSET_PATTERN.exec(text.replace('−', '-'));

    if (!match) return null;

    const [, sign, hours, minutes = '0'] = match;

    if (Number(minutes) >= MINUTES_PER_HOUR) return null;

    const direction = sign === '-' ? -1 : 1;
    const offsetMinutes =
        (Number(hours) * MINUTES_PER_HOUR + Number(minutes)) * direction;

    if (Math.abs(offsetMinutes) > MAX_OFFSET_MINUTES) return null;

    return { name: `UTC${formatUtcOffset(offsetMinutes)}`, offsetMinutes };
}

function findRegion(text: string): TimePlace | null {
    const name = REGION_NAMES.get(text) ?? REGION_ALIASES.get(text);

    return name ? { name, zone: REGION_ZONES[name] } : null;
}

/**
 * "+05:30" for 330 minutes.
 */
function formatUtcOffset(minutes: number): string {
    const sign = minutes < 0 ? '-' : '+';
    const absoluteMinutes = Math.abs(minutes);
    const hours = Math.floor(absoluteMinutes / MINUTES_PER_HOUR);
    const restMinutes = absoluteMinutes % MINUTES_PER_HOUR;

    return `${sign}${String(hours).padStart(2, '0')}:${String(restMinutes).padStart(2, '0')}`;
}

// Codes stand for their region's zone, so "pst" follows daylight saving like people expect.
// Maps, not objects, so text like "constructor" doesn't match an inherited property.
const ZONE_ABBREVIATIONS = new Map<string, string>(
    Object.entries({
        utc: 'UTC',
        gmt: 'Etc/GMT',
        pst: 'America/Los_Angeles',
        pdt: 'America/Los_Angeles',
        pt: 'America/Los_Angeles',
        mst: 'America/Denver',
        mdt: 'America/Denver',
        mt: 'America/Denver',
        cst: 'America/Chicago',
        cdt: 'America/Chicago',
        ct: 'America/Chicago',
        est: 'America/New_York',
        edt: 'America/New_York',
        et: 'America/New_York',
        akst: 'America/Anchorage',
        akdt: 'America/Anchorage',
        hst: 'Pacific/Honolulu',
        ast: 'America/Halifax',
        adt: 'America/Halifax',
        nst: 'America/St_Johns',
        ndt: 'America/St_Johns',
        brt: 'America/Sao_Paulo',
        art: 'America/Argentina/Buenos_Aires',
        wet: 'Europe/Lisbon',
        bst: 'Europe/London',
        cet: 'Europe/Berlin',
        cest: 'Europe/Berlin',
        eet: 'Europe/Athens',
        eest: 'Europe/Athens',
        msk: 'Europe/Moscow',
        wat: 'Africa/Lagos',
        cat: 'Africa/Maputo',
        eat: 'Africa/Nairobi',
        sast: 'Africa/Johannesburg',
        gst: 'Asia/Dubai',
        pkt: 'Asia/Karachi',
        ist: 'Asia/Kolkata',
        ict: 'Asia/Bangkok',
        wib: 'Asia/Jakarta',
        sgt: 'Asia/Singapore',
        hkt: 'Asia/Hong_Kong',
        jst: 'Asia/Tokyo',
        kst: 'Asia/Seoul',
        awst: 'Australia/Perth',
        acst: 'Australia/Adelaide',
        acdt: 'Australia/Adelaide',
        aest: 'Australia/Sydney',
        aedt: 'Australia/Sydney',
        nzst: 'Pacific/Auckland',
        nzdt: 'Pacific/Auckland',
    }),
);

// Also common words or acronyms, so they only count next to "time".
const ABBREVIATIONS_NEEDING_TIME_WORD = new Set([
    'pt',
    'mt',
    'ct',
    'et',
    'ast',
    'nst',
    'art',
    'wat',
    'cat',
    'eat',
    'gst',
    'ict',
    'wib',
]);

// Places spanning several zones get the one most of their people live in.
const REGION_ZONES: Record<string, string> = {
    'Pacific Time': 'America/Los_Angeles',
    'Mountain Time': 'America/Denver',
    'Central Time': 'America/Chicago',
    'Eastern Time': 'America/New_York',
    'Central European Time': 'Europe/Berlin',
    'United States': 'America/New_York',
    'United Kingdom': 'Europe/London',
    Netherlands: 'Europe/Amsterdam',
    Czechia: 'Europe/Prague',
    'South Korea': 'Asia/Seoul',
    Alabama: 'America/Chicago',
    Alaska: 'America/Anchorage',
    Arizona: 'America/Phoenix',
    Arkansas: 'America/Chicago',
    California: 'America/Los_Angeles',
    Colorado: 'America/Denver',
    Connecticut: 'America/New_York',
    Delaware: 'America/New_York',
    Florida: 'America/New_York',
    Hawaii: 'Pacific/Honolulu',
    Idaho: 'America/Boise',
    Illinois: 'America/Chicago',
    Indiana: 'America/Indiana/Indianapolis',
    Iowa: 'America/Chicago',
    Kansas: 'America/Chicago',
    Kentucky: 'America/New_York',
    Louisiana: 'America/Chicago',
    Maine: 'America/New_York',
    Maryland: 'America/New_York',
    Massachusetts: 'America/New_York',
    Michigan: 'America/Detroit',
    Minnesota: 'America/Chicago',
    Mississippi: 'America/Chicago',
    Missouri: 'America/Chicago',
    Montana: 'America/Denver',
    Nebraska: 'America/Chicago',
    Nevada: 'America/Los_Angeles',
    'New Hampshire': 'America/New_York',
    'New Jersey': 'America/New_York',
    'New Mexico': 'America/Denver',
    'North Carolina': 'America/New_York',
    'North Dakota': 'America/Chicago',
    Ohio: 'America/New_York',
    Oklahoma: 'America/Chicago',
    Oregon: 'America/Los_Angeles',
    Pennsylvania: 'America/New_York',
    'Rhode Island': 'America/New_York',
    'South Carolina': 'America/New_York',
    'South Dakota': 'America/Chicago',
    Tennessee: 'America/Chicago',
    Texas: 'America/Chicago',
    Utah: 'America/Denver',
    Vermont: 'America/New_York',
    Virginia: 'America/New_York',
    'West Virginia': 'America/New_York',
    Wisconsin: 'America/Chicago',
    Wyoming: 'America/Denver',
};

const REGION_NAMES = new Map(
    Object.keys(REGION_ZONES).map((name) => [name.toLowerCase(), name]),
);

// Names the geocoder gets wrong or doesn't know.
const REGION_ALIASES = new Map<string, string>(
    Object.entries({
        pacific: 'Pacific Time',
        mountain: 'Mountain Time',
        central: 'Central Time',
        eastern: 'Eastern Time',
        'central european': 'Central European Time',
        usa: 'United States',
        us: 'United States',
        'u.s.': 'United States',
        'u.s.a.': 'United States',
        america: 'United States',
        'united states of america': 'United States',
        uk: 'United Kingdom',
        'u.k.': 'United Kingdom',
        england: 'United Kingdom',
        britain: 'United Kingdom',
        'great britain': 'United Kingdom',
        scotland: 'United Kingdom',
        wales: 'United Kingdom',
        holland: 'Netherlands',
        'the netherlands': 'Netherlands',
        'czech republic': 'Czechia',
        korea: 'South Korea',
    }),
);
