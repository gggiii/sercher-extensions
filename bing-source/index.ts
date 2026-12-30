/**
 * Bing source for web, image and news results.
 */

import * as cheerio from 'cheerio';
import type {
    ImageResult,
    NewsResult,
    Result,
    ExtensionContext,
    SearchLocale,
    SearchQuery,
    SourceExtension,
    TimeRange,
    WebResult,
} from '../vendor-types.js';

const BING_ORIGIN = 'https://www.bing.com';
const WEB_SEARCH_URL = `${BING_ORIGIN}/search`;
const IMAGE_SEARCH_URL = `${BING_ORIGIN}/images/search`;
const NEWS_SEARCH_URL = `${BING_ORIGIN}/news/search`;

const USER_AGENT =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const WEB_PAGE_SIZE = 10;
const IMAGE_PAGE_SIZE = 35;
const NEWS_PAGE_SIZE = 10;

// A "Read more" link Bing sometimes puts at the end of the snippet.
const READ_MORE_SELECTOR = '.b_algoReadMore';

// E.g. "1920 × 1080" in an image tile's info line.
const IMAGE_DIMENSIONS = /(\d+)\s*[×x]\s*(\d+)/;

// E.g. "3 hours ago". Older articles get a date in the market's own format, which is left out.
const RELATIVE_AGE = /^(\d+) (minute|hour|day)s? ago$/;
const AGE_UNIT_MS: Record<string, number> = {
    minute: 60 * 1000,
    hour: 60 * 60 * 1000,
    day: 24 * 60 * 60 * 1000,
};

// Bing's news intervals: past 24 hours, 7 days and 30 days. It has none for a year.
const NEWS_INTERVALS: Partial<Record<TimeRange, string>> = {
    day: '7',
    week: '8',
    month: '9',
};

// Each image tile carries its data as JSON in the "m" attribute.
interface BingImageMetadata {
    // The page the image is on.
    purl?: string;
    // The full-size image.
    murl?: string;
    // The thumbnail.
    turl?: string;
    // The title.
    t?: string;
}

export default {
    type: 'source',
    id: 'bing',
    name: 'Bing',
    supportedTypes: ['web', 'image', 'news'],
    search,
} satisfies SourceExtension;

function search(query: SearchQuery, context: ExtensionContext): Promise<Result[]> {
    switch (query.type) {
        case 'image':
            return searchImages(query, context);
        case 'news':
            return searchNews(query, context);
        default:
            return searchWeb(query, context);
    }
}

async function searchWeb(
    query: SearchQuery,
    context: ExtensionContext,
): Promise<WebResult[]> {
    const url = buildSearchUrl(
        WEB_SEARCH_URL,
        { ...query, text: withLanguageOperator(query) },
        WEB_PAGE_SIZE,
    );

    return parseWebResults(await fetchPage(url, query, context));
}

async function searchImages(
    query: SearchQuery,
    context: ExtensionContext,
): Promise<ImageResult[]> {
    const url = buildSearchUrl(IMAGE_SEARCH_URL, query, IMAGE_PAGE_SIZE);

    return parseImageResults(await fetchPage(url, query, context));
}

async function searchNews(
    query: SearchQuery,
    context: ExtensionContext,
): Promise<NewsResult[]> {
    const url = buildSearchUrl(
        NEWS_SEARCH_URL,
        query,
        NEWS_PAGE_SIZE,
        newsTimeRangeParams(query.timeRange),
    );

    return parseNewsResults(await fetchPage(url, query, context));
}

export function withLanguageOperator({ text, locale }: SearchQuery): string {
    // setlang only translates Bing itself, the operator drops results in other languages.
    return locale.language ? `${text} language:${locale.language}` : text;
}

/**
 * The URL of a results page, with the query, safe search, page and locale, then any extra params.
 */
export function buildSearchUrl(
    baseUrl: string,
    { text, safeSearch, page, locale }: SearchQuery,
    pageSize: number,
    extraParams: Record<string, string> = {},
): string {
    const params = new URLSearchParams({
        q: text,
        adlt: adultLevel(safeSearch),
        ...pageParams(page, pageSize),
        ...localeParams(locale),
        ...extraParams,
    });

    return `${baseUrl}?${params}`;
}

function pageParams(page: number, pageSize: number): Record<string, string> {
    // first is the 1-based position of the page's first result, left out on the first page.
    const offset = (page - 1) * pageSize;

    if (!offset) return {};

    return { first: String(offset + 1) };
}

function localeParams({
    language,
    region,
}: SearchLocale): Record<string, string> {
    // setlang sets the interface language, cc the country and mkt the market both together.
    const params: Record<string, string> = {};

    if (language) params.setlang = language;
    if (region) params.cc = region;
    if (language && region) params.mkt = `${language}-${region}`;

    return params;
}

/**
 * The qft param that limits news to the time range, or none when Bing has no matching interval.
 */
export function newsTimeRangeParams(
    timeRange: TimeRange | undefined,
): Record<string, string> {
    const interval = timeRange && NEWS_INTERVALS[timeRange];

    return interval ? { qft: `interval="${interval}"` } : {};
}

async function fetchPage(
    url: string,
    { safeSearch, signal }: SearchQuery,
    context: ExtensionContext,
): Promise<string> {
    const response = await context.fetch(url, {
        headers: {
            'User-Agent': USER_AGENT,
            Cookie: safeSearchCookie(safeSearch),
        },
        signal,
    });

    if (!response.ok) throw new Error(`Bing responded with ${response.status}`);

    return response.text();
}

function safeSearchCookie(safeSearch: boolean): string {
    // With only the cookie, Bing answers most adult queries with an empty page.
    return `SRCHHPGUSR=ADLT=${adultLevel(safeSearch).toUpperCase()}`;
}

/**
 * Bing's adult filter value for the safe search setting.
 */
function adultLevel(safeSearch: boolean): string {
    return safeSearch ? 'strict' : 'off';
}

export function parseWebResults(html: string): WebResult[] {
    const $ = cheerio.load(html);
    const results: WebResult[] = [];

    $('li.b_algo').each((_, element) => {
        const link = $(element).find('h2 a').first();
        const href = link.attr('href');

        if (!href) return;

        const snippet = $(element).find('.b_caption p, p').first().clone();

        snippet.find(READ_MORE_SELECTOR).remove();

        results.push({
            url: decodeBingUrl(href),
            title: link.text().trim(),
            description: snippet.text().trim(),
        });
    });

    return results;
}

export function parseImageResults(html: string): ImageResult[] {
    const $ = cheerio.load(html);
    const results: ImageResult[] = [];

    $('a.iusc').each((_, element) => {
        const metadata = parseImageMetadata($(element).attr('m'));

        if (!metadata?.purl || !metadata.murl || !metadata.turl) return;

        const imageInfo = $(element).closest('li').find('.img_info').text();
        const dimensions = parseImageDimensions(imageInfo);

        results.push({
            url: metadata.purl,
            title: metadata.t?.trim() ?? '',
            imageUrl: metadata.murl,
            thumbnailUrl: metadata.turl,
            width: dimensions?.width,
            height: dimensions?.height,
        });
    });

    return results;
}

export function parseNewsResults(html: string, now = new Date()): NewsResult[] {
    const $ = cheerio.load(html);
    const results: NewsResult[] = [];

    $('.news-card').each((_, element) => {
        const card = $(element);
        const url = card.attr('data-url') ?? card.attr('url');
        const title = card.attr('data-title');

        if (!url || !title) return;

        const thumbnail = card.find('.image img').first();
        const age = card.find('.source span[aria-label]').attr('aria-label');

        results.push({
            url,
            title,
            description: card.find('.snippet').first().text().trim(),
            publishedAt: age ? publishedFromAge(age, now) : undefined,
            publisher: card.attr('data-author'),
            thumbnailUrl: absoluteBingUrl(
                thumbnail.attr('data-src-hq') ?? thumbnail.attr('data-src'),
            ),
        });
    });

    return results;
}

/**
 * The real URL behind a Bing /ck/a redirect link, or the link itself when it isn't one.
 */
function decodeBingUrl(href: string): string {
    // Bing wraps links as /ck/a?...&u=a1<base64url of the real URL>.
    try {
        const encoded = new URL(href).searchParams.get('u');

        if (!encoded?.startsWith('a1')) return href;

        return decodeBase64Url(encoded.slice(2));
    } catch {
        return href;
    }
}

function decodeBase64Url(encoded: string): string {
    // Buffer is Node-only, and the sandbox has just web APIs.
    const base64 = encoded.replaceAll('-', '+').replaceAll('_', '/');
    const bytes = Uint8Array.from(atob(base64), (character) =>
        character.charCodeAt(0),
    );

    return new TextDecoder().decode(bytes);
}

/**
 * Reads the JSON Bing keeps on an image tile, or null when it's missing or broken.
 */
function parseImageMetadata(raw: string | undefined): BingImageMetadata | null {
    if (!raw) return null;

    try {
        return JSON.parse(raw) as BingImageMetadata;
    } catch {
        return null;
    }
}

/**
 * The width and height from an image tile's info line, or null when it has none.
 */
function parseImageDimensions(
    imageInfo: string,
): { width: number; height: number } | null {
    const match = IMAGE_DIMENSIONS.exec(imageInfo);

    if (!match) return null;

    return { width: Number(match[1]), height: Number(match[2]) };
}

/**
 * When an article was published, from an age like "3 hours ago", as ISO 8601.
 */
export function publishedFromAge(age: string, now: Date): string | undefined {
    const match = RELATIVE_AGE.exec(age);

    if (!match) return undefined;

    const elapsedMilliseconds = Number(match[1]) * AGE_UNIT_MS[match[2]];

    return new Date(now.getTime() - elapsedMilliseconds).toISOString();
}

/**
 * The URL resolved against Bing, since news thumbnails are often relative to it.
 */
function absoluteBingUrl(url: string | undefined): string | undefined {
    return url && new URL(url, BING_ORIGIN).href;
}
