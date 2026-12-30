/**
 * Startpage web search source.
 *
 * - Startpage sits behind Anubis, so this solves its proof-of-work challenge first.
 */

import * as cheerio from 'cheerio';
import type {
    ExtensionContext,
    SearchLocale,
    SearchQuery,
    SourceExtension,
    TimeRange,
    WebResult,
} from '../vendor-types.js';
import {
    type AnubisChallenge,
    parseAnubisChallenge,
    solveAnubisChallenge,
} from './anubis.ts';

const ORIGIN = 'https://www.startpage.com';
const SEARCH_URL = `${ORIGIN}/sp/search`;

const HEADERS = {
    'User-Agent':
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.5',
    'Upgrade-Insecure-Requests': '1',
    'Sec-Fetch-Dest': 'document',
    'Sec-Fetch-Mode': 'navigate',
    'Sec-Fetch-Site': 'none',
    'Sec-Fetch-User': '?1',
};

const ANUBIS_AUTH_COOKIE_CACHE_KEY = 'anubis-cookie';
const ANUBIS_AUTH_COOKIE_TTL_MS = 60 * 60 * 1000;

// Results come as the props of the page's React app.
const SERP_DATA_PATTERN =
    /React\.createElement\(UIStartpage\.AppSerpWeb, ?(.+)\),?$/m;
const WEB_BLOCK_PREFIX = 'web-';
const REDIRECT_PATH = '/do/d/search';

interface SerpItem {
    clickUrl?: string;
    url?: string;
    title?: string;
    description?: string;
}

interface SerpBlock {
    display_type?: string;
    results?: SerpItem[];
}

interface SerpData {
    render?: { presenter?: { regions?: { mainline?: SerpBlock[] } } };
}

// Startpage names languages instead of using codes.
const LANGUAGES: Record<string, string> = {
    ar: 'arabic',
    bg: 'bulgarian',
    ca: 'catalan',
    cs: 'czech',
    da: 'dansk',
    de: 'deutsch',
    el: 'greek',
    en: 'english',
    es: 'espanol',
    et: 'estonian',
    fi: 'suomi',
    fr: 'francais',
    he: 'hebrew',
    hi: 'hindi',
    hr: 'croatian',
    hu: 'hungarian',
    id: 'indonesian',
    it: 'italiano',
    ja: 'nihongo',
    ko: 'hangul',
    lt: 'lithuanian',
    lv: 'latvian',
    nl: 'nederlands',
    no: 'norsk',
    pl: 'polski',
    pt: 'portugues',
    ro: 'romanian',
    ru: 'russian',
    sk: 'slovak',
    sl: 'slovenian',
    sr: 'serbian',
    sv: 'svenska',
    th: 'thai',
    tr: 'turkce',
    uk: 'ukrainian',
    vi: 'vietnamese',
    zh: 'jiantizhongwen',
};

// Startpage's regions, language first.
const REGIONS = (
    'ar_EG bg_BG ca_ES cs_CZ da_DK de_AT de_CH de_DE el_GR en_AU en_CA ' +
    'en-GB_GB en_ID en_IE en_IN en_MY en_NZ en_PH en_SG en_US en_ZA es_AR ' +
    'es_CL es_CO es_ES es_MX es_PE es_US es_UY es_VE et_EE fi_FI fil_PH ' +
    'fr_BE fr_CA fr_CH fr_FR hi_IN hu_HU id_ID it_CH it_IT ja_JP ko_KR ' +
    'ms_MY ms_SG no_NO nl_BE nl_NL pl_PL pt-BR_BR pt_PT ro_RO ru_BY ru_RU ' +
    'sv_SE tr_TR uk_UA vi_VN zh-CN_CN zh-TW_HK zh-TW_TW'
).split(' ');

const TIME_RANGES: Record<TimeRange, string> = {
    day: 'd',
    week: 'w',
    month: 'm',
    year: 'y',
};

async function search(
    query: SearchQuery,
    context: ExtensionContext,
): Promise<WebResult[]> {
    const url = buildSearchUrl(query);
    const preferences = preferencesCookie(query.locale);
    const cachedAuthCookie = await context.cache.get<string>(
        ANUBIS_AUTH_COOKIE_CACHE_KEY,
    );
    const firstPage = await fetchPage(
        context,
        url,
        joinCookies(preferences, cachedAuthCookie),
        query.signal,
    );
    const challenge = parseAnubisChallenge(firstPage.html);

    if (!challenge) return parseWebResults(firstPage.html);

    // The challenge page may set cookies Anubis expects back with the answer.
    const authCookie = await passChallenge(
        context,
        url,
        challenge,
        firstPage.setCookies,
        query.signal,
    );

    await context.cache.set(
        ANUBIS_AUTH_COOKIE_CACHE_KEY,
        authCookie,
        ANUBIS_AUTH_COOKIE_TTL_MS,
    );
    const retriedPage = await fetchPage(
        context,
        url,
        joinCookies(preferences, authCookie),
        query.signal,
    );

    return parseWebResults(retriedPage.html);
}

export function buildSearchUrl({
    text,
    locale: { language },
    safeSearch,
    page,
    timeRange,
}: Pick<
    SearchQuery,
    'text' | 'locale' | 'safeSearch' | 'page' | 'timeRange'
>): string {
    const params = new URLSearchParams({
        query: text,
        cat: 'web',
        pl: 'opensearch',
        qadf: safeSearch ? 'heavy' : 'none',
    });
    const startpageLanguage = language && LANGUAGES[language];

    if (startpageLanguage) {
        params.set('language', startpageLanguage);
        params.set('lui', startpageLanguage);
    }

    if (timeRange) params.set('with_date', TIME_RANGES[timeRange]);
    if (page > 1) params.set('page', String(page));

    return `${SEARCH_URL}?${params}`;
}

function preferencesCookie(locale: SearchLocale): string | undefined {
    // The region is only read from the preferences cookie, as key EEE value pairs.
    const region = findRegion(locale);

    return region && `preferences=search_results_regionEEE${region}`;
}

/**
 * Startpage's region code for the locale, preferring one in the locale's language.
 */
export function findRegion({
    language,
    region,
}: SearchLocale): string | undefined {
    if (!region) return undefined;

    const candidates = REGIONS.filter((code) => code.endsWith(`_${region}`));

    return (
        candidates.find((code) => code.split(/[-_]/)[0] === language) ??
        candidates[0]
    );
}

/**
 * Fetches a page with the given Cookie header, and returns its HTML and the cookies it sets.
 */
async function fetchPage(
    context: ExtensionContext,
    url: string,
    cookie: string,
    signal: AbortSignal | undefined,
): Promise<{ html: string; setCookies: string }> {
    const response = await context.fetch(url, {
        signal,
        headers: withCookie(HEADERS, cookie),
    });

    if (!response.ok) {
        throw new Error(`Startpage responded with ${response.status}`);
    }

    return { html: await response.text(), setCookies: readCookies(response) };
}

/**
 * Solves the challenge and hands in the answer. Returns the challenge page's cookies plus the
 * auth cookie Anubis grants for them, or throws when it grants none.
 */
async function passChallenge(
    context: ExtensionContext,
    pageUrl: string,
    challenge: AnubisChallenge,
    challengeCookies: string,
    signal: AbortSignal | undefined,
): Promise<string> {
    const passUrl = await solveAnubisChallenge(challenge, pageUrl, signal);
    const response = await context.fetch(passUrl, {
        signal,
        headers: withCookie({ ...HEADERS, Referer: pageUrl }, challengeCookies),
        redirect: 'manual',
    });
    const authCookie = readCookies(response);

    if (!authCookie) throw new Error('Startpage rejected the Anubis solution');

    return joinCookies(challengeCookies, authCookie);
}

export function parseWebResults(html: string): WebResult[] {
    assertResultsPage(html);
    const mainline = readSerpData(html).render?.presenter?.regions?.mainline;

    if (!mainline) throw new Error('Startpage returned no results data');

    return mainline
        .filter((block) => block.display_type?.startsWith(WEB_BLOCK_PREFIX))
        .flatMap((block) => block.results ?? [])
        .map(toWebResult)
        .filter((result) => result !== null);
}

/**
 * Throws when Startpage answered with a challenge, a block or a captcha.
 */
function assertResultsPage(html: string): void {
    if (html.includes('anubis_challenge')) {
        throw new Error('Startpage returned a JavaScript challenge');
    }

    if (html.includes('Access Denied - Startpage')) {
        throw new Error('Startpage blocked the request');
    }

    if (html.includes('/sp/captcha')) {
        throw new Error('Startpage returned a captcha');
    }
}

/**
 * Reads the results data from the props of the page's React app.
 */
function readSerpData(html: string): SerpData {
    const match = SERP_DATA_PATTERN.exec(html);

    if (!match) throw new Error('Startpage returned no results page');

    return JSON.parse(match[1]) as SerpData;
}

function toWebResult(item: SerpItem): WebResult | null {
    const url = unwrapRedirectUrl(item.clickUrl ?? item.url);
    const title = stripHtml(item.title);

    if (!url || !title) return null;

    return { url, title, description: stripHtml(item.description) };
}

/**
 * The real URL behind a result link, or null for a missing or broken one.
 */
function unwrapRedirectUrl(link: string | undefined): string | null {
    if (!link) return null;

    try {
        const url = new URL(link, ORIGIN);

        // Some links go through Startpage's own redirect, carrying the target in ?url=.
        if (!url.pathname.includes(REDIRECT_PATH)) return url.href;

        return url.searchParams.get('url');
    } catch {
        return null;
    }
}

function withCookie(
    headers: Record<string, string>,
    cookie: string,
): Record<string, string> {
    return cookie ? { ...headers, Cookie: cookie } : headers;
}

/**
 * The cookies a response sets, as a Cookie header value.
 */
function readCookies(response: Response): string {
    return response.headers
        .getSetCookie()
        .map((header) => header.split(';')[0])
        .join('; ');
}

function joinCookies(...cookies: (string | undefined)[]): string {
    return cookies.filter(Boolean).join('; ');
}

function stripHtml(html: string | undefined): string {
    return html ? cheerio.load(html).text().trim() : '';
}

export default {
    type: 'source',
    id: 'startpage',
    name: 'Startpage',
    supportedTypes: ['web'],
    search,
} satisfies SourceExtension;
