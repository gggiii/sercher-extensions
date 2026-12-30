/**
 * Brave source for image, news and video results.
 */

import type {
    ImageResult,
    NewsResult,
    Result,
    ExtensionContext,
    SearchLocale,
    SearchQuery,
    SourceExtension,
    TimeRange,
    VideoResult,
} from '../vendor-types.js';

const USER_AGENT =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const ORIGIN = 'https://search.brave.com';

// Results live in a JS object literal embedded in the page, not in the markup.
const RESULT_START = '{title:"';
const VIDEO_RESULT_TYPE = 'type:"video_result"';

const QUOTED_STRING_CONTENT = '((?:[^"\\\\]|\\\\.)*)';
const QUOTED_STRING = `"${QUOTED_STRING_CONTENT}"`;
// Each chunk starts right after the opening quote of the title.
const TITLE_AND_URL_PATTERN = new RegExp(
    `^${QUOTED_STRING_CONTENT}",url:${QUOTED_STRING}`,
);
// News results list exactly these keys first, which tells them apart from other objects.
const NEWS_FIELDS_PATTERN = new RegExp(
    `^${QUOTED_STRING_CONTENT}",url:${QUOTED_STRING},description:${QUOTED_STRING},age:${QUOTED_STRING},meta_url:`,
);
const IMAGE_PROPERTIES_PATTERN = new RegExp(
    `properties:\\{url:${QUOTED_STRING}[^}]*?height:(\\d+),width:(\\d+)`,
);
const THUMBNAIL_URL_PATTERN = new RegExp(`thumbnail:\\{src:${QUOTED_STRING}`);
const DESCRIPTION_PATTERN = new RegExp(`description:${QUOTED_STRING}`);
const PAGE_AGE_PATTERN = new RegExp(`page_age:${QUOTED_STRING}`);
const DURATION_PATTERN = new RegExp(`duration:${QUOTED_STRING}`);
const CREATOR_PATTERN = new RegExp(`creator:${QUOTED_STRING}`);
const PUBLISHER_PATTERN = new RegExp(`profile:\\{name:${QUOTED_STRING}`);
// Favicons Brave repeats are references to a shared variable, which can't be read here.
const FAVICON_PATTERN = new RegExp(`favicon:${QUOTED_STRING}`);

// E.g. "3 hours ago", which is all Brave tells about a news article's date.
const RELATIVE_AGE_PATTERN = /^(\d+) (minute|hour|day|week)s? ago$/;
const AGE_UNIT_MS: Record<string, number> = {
    minute: 60 * 1000,
    hour: 60 * 60 * 1000,
    day: 24 * 60 * 60 * 1000,
    week: 7 * 24 * 60 * 60 * 1000,
};
// A timestamp without a zone, which Brave gives in UTC.
const ZONELESS_TIMESTAMP_PATTERN = /T[\d:.]+$/;

const TIME_RANGES: Record<TimeRange, string> = {
    day: 'pd',
    week: 'pw',
    month: 'pm',
    year: 'py',
};

const ANY_COUNTRY = 'all';
const COUNTRIES = new Set(
    (
        'sa dk at be ch de au ca gb hk in nz ph us za ar cl es mx fi fr id it ' +
        'jp kr my no nl pl br pt ru se tr cn tw'
    ).split(' '),
);

export default {
    type: 'source',
    id: 'brave',
    name: 'Brave',
    supportedTypes: ['image', 'news', 'video'],
    search,
} satisfies SourceExtension;

function search(
    query: SearchQuery,
    context: ExtensionContext,
): Promise<Result[]> {
    switch (query.type) {
        case 'news':
            return searchNews(query, context);
        case 'video':
            return searchVideos(query, context);
        default:
            return searchImages(query, context);
    }
}

async function searchImages(
    query: SearchQuery,
    context: ExtensionContext,
): Promise<ImageResult[]> {
    // The image page has no offset param, so it only has a first page.
    if (query.page > 1) return [];

    const url = `${ORIGIN}/images?q=${encodeURIComponent(query.text)}`;
    const html = await fetchPage(url, query, context);

    return parseImageResults(html);
}

async function searchNews(
    query: SearchQuery,
    context: ExtensionContext,
): Promise<NewsResult[]> {
    const url = buildSearchUrl('/news', query);
    const html = await fetchPage(url, query, context);

    return parseNewsResults(html);
}

async function searchVideos(
    query: SearchQuery,
    context: ExtensionContext,
): Promise<VideoResult[]> {
    const url = buildSearchUrl('/videos', query);
    const html = await fetchPage(url, query, context);

    return parseVideoResults(html);
}

/**
 * The URL of a news or video page, which both take a page offset and a time range.
 */
export function buildSearchUrl(
    path: string,
    { text, page, timeRange }: Pick<SearchQuery, 'text' | 'page' | 'timeRange'>,
): string {
    const params = new URLSearchParams({ q: text });

    // offset is the 0-based page index.
    if (page > 1) params.set('offset', String(page - 1));
    if (timeRange) params.set('tf', TIME_RANGES[timeRange]);

    return `${ORIGIN}${path}?${params}`;
}

async function fetchPage(
    url: string,
    { locale, safeSearch, signal }: SearchQuery,
    context: ExtensionContext,
): Promise<string> {
    const response = await context.fetch(url, {
        headers: {
            'User-Agent': USER_AGENT,
            Cookie: [
                `safesearch=${safeSearch ? 'strict' : 'off'}`,
                `country=${findCountry(locale)}`,
            ].join('; '),
        },
        signal,
    });

    if (!response.ok) {
        throw new Error(`Brave responded with ${response.status}`);
    }

    return response.text();
}

/**
 * Brave's country code for the locale's region, or all countries when Brave doesn't have it.
 */
export function findCountry({ region }: SearchLocale): string {
    const country = region?.toLowerCase();

    return country && COUNTRIES.has(country) ? country : ANY_COUNTRY;
}

export function parseImageResults(html: string): ImageResult[] {
    return parseEachResult(html, parseImageResult);
}

export function parseNewsResults(html: string, now = new Date()): NewsResult[] {
    return parseEachResult(html, (chunk) => parseNewsResult(chunk, now));
}

export function parseVideoResults(html: string): VideoResult[] {
    return parseEachResult(html, parseVideoResult);
}

/**
 * Parses each chunk of the page that starts with a result's title, leaving out the
 * chunks the parser rejects.
 */
function parseEachResult<T>(
    html: string,
    parseResult: (chunk: string) => T | null,
): T[] {
    return html
        .split(RESULT_START)
        .slice(1)
        .flatMap((chunk) => parseResult(chunk) ?? []);
}

function parseImageResult(chunk: string): ImageResult | null {
    const titleAndUrl = readTitleAndUrl(chunk);
    const thumbnailUrl = readString(chunk, THUMBNAIL_URL_PATTERN);
    const properties = IMAGE_PROPERTIES_PATTERN.exec(chunk);

    if (!titleAndUrl || thumbnailUrl === undefined || !properties) return null;

    return {
        ...titleAndUrl,
        imageUrl: decodeString(properties[1]),
        thumbnailUrl,
        height: Number(properties[2]),
        width: Number(properties[3]),
    };
}

function parseNewsResult(chunk: string, now: Date): NewsResult | null {
    const fields = NEWS_FIELDS_PATTERN.exec(chunk);

    if (!fields) return null;

    const [title, url, description, age] = fields.slice(1).map(decodeString);

    return {
        url,
        title,
        description,
        publishedAt: publishedFromAge(age, now),
        publisher: readString(chunk, PUBLISHER_PATTERN),
        thumbnailUrl: readString(chunk, THUMBNAIL_URL_PATTERN),
        faviconUrl: readString(chunk, FAVICON_PATTERN),
    };
}

function parseVideoResult(chunk: string): VideoResult | null {
    const titleAndUrl = readTitleAndUrl(chunk);

    if (!titleAndUrl || !chunk.includes(VIDEO_RESULT_TYPE)) return null;

    const pageAge = readString(chunk, PAGE_AGE_PATTERN);
    const duration = readString(chunk, DURATION_PATTERN);

    return {
        ...titleAndUrl,
        description: readString(chunk, DESCRIPTION_PATTERN) ?? '',
        thumbnailUrl: readString(chunk, THUMBNAIL_URL_PATTERN),
        durationSeconds: duration ? parseDuration(duration) : undefined,
        publishedAt: pageAge ? withUtcZone(pageAge) : undefined,
        author: readString(chunk, CREATOR_PATTERN),
        faviconUrl: readString(chunk, FAVICON_PATTERN),
    };
}

/**
 * The decoded title and URL a result chunk opens with, or undefined when it doesn't open with them.
 */
function readTitleAndUrl(
    chunk: string,
): { url: string; title: string } | undefined {
    const match = TITLE_AND_URL_PATTERN.exec(chunk);

    if (!match) return undefined;

    return { url: decodeString(match[2]), title: decodeString(match[1]) };
}

/**
 * The first string the pattern captures in the chunk, decoded.
 */
function readString(chunk: string, pattern: RegExp): string | undefined {
    const match = pattern.exec(chunk);

    return match ? decodeString(match[1]) : undefined;
}

/**
 * When an article was published, from an age like "3 hours ago", as ISO 8601.
 */
export function publishedFromAge(age: string, now: Date): string | undefined {
    const match = RELATIVE_AGE_PATTERN.exec(age);

    if (!match) return undefined;

    const elapsedMs = Number(match[1]) * AGE_UNIT_MS[match[2]];

    return new Date(now.getTime() - elapsedMs).toISOString();
}

/**
 * Seconds in a duration like "5:22" or "1:02:03", or undefined when it isn't one.
 */
export function parseDuration(duration: string): number | undefined {
    const parts = duration.split(':').map(Number);

    if (parts.some(Number.isNaN)) return undefined;

    return parts.reduce((total, part) => total * 60 + part, 0);
}

function withUtcZone(timestamp: string): string {
    return ZONELESS_TIMESTAMP_PATTERN.test(timestamp)
        ? `${timestamp}Z`
        : timestamp;
}

function decodeString(raw: string): string {
    // The literal uses JSON-compatible escapes such as \u003C.
    try {
        return JSON.parse(`"${raw}"`) as string;
    } catch {
        return raw;
    }
}
