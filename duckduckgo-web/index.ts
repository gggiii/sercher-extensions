/**
 * DuckDuckGo web search source.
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

const DUCKDUCKGO_ORIGIN = 'https://duckduckgo.com';
// The no-JavaScript results page, which needs no per-query token.
const SEARCH_PAGE_URL = 'https://html.duckduckgo.com/html/';

const USER_AGENT =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const PAGE_SIZE = 10;
const SAFE_SEARCH_STRICT = '1';
const SAFE_SEARCH_OFF = '-2';
const ANY_REGION = 'wt-wt';

// DuckDuckGo's regions, country first.
const REGIONS = (
    'xa-ar bg-bg es-ca cz-cs dk-da at-de ch-de de-de gr-el au-en ca-en ' +
    'uk-en ie-en il-en in-en my-en nz-en ph-en pk-en sg-en us-en za-en ' +
    'ar-es cl-es co-es es-es mx-es pe-es us-es ee-et fi-fi be-fr ca-fr ' +
    'ch-fr fr-fr hr-hr hu-hu id-en is-is it-it jp-jp kr-kr lt-lt lv-lv ' +
    'no-no be-nl nl-nl pl-pl br-pt pt-pt ro-ro ru-ru sk-sk sl-sl se-sv ' +
    'th-en tr-tr ua-uk vn-en cn-zh hk-tzh tw-tzh'
).split(' ');

// The ISO countries whose code in DuckDuckGo's regions differs from the lowercased ISO code.
const DUCKDUCKGO_COUNTRY_CODES: Record<string, string> = {
    GB: 'uk',
    SA: 'xa',
    SI: 'sl',
};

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
    const region = findRegion(query.locale);
    const response = await context.fetch(buildSearchUrl(query, region), {
        headers: { 'User-Agent': USER_AGENT, Cookie: `kl=${region}` },
        signal: query.signal,
    });

    if (!response.ok) {
        throw new Error(`DuckDuckGo responded with ${response.status}`);
    }

    return parseWebResults(await response.text());
}

/**
 * DuckDuckGo's region code for the locale, preferring one in the locale's language.
 */
export function findRegion({ language, region }: SearchLocale): string {
    // Regions are country and language together, so a language alone can't pick one.
    if (!region) return ANY_REGION;

    const country = DUCKDUCKGO_COUNTRY_CODES[region] ?? region.toLowerCase();
    const countryRegions = REGIONS.filter((code) =>
        code.startsWith(`${country}-`),
    );

    return (
        countryRegions.find((code) => code === `${country}-${language}`) ??
        countryRegions[0] ??
        ANY_REGION
    );
}

function buildSearchUrl(
    { text, safeSearch, page, timeRange }: SearchQuery,
    region: string,
): string {
    const params = new URLSearchParams({
        q: text,
        kp: safeSearch ? SAFE_SEARCH_STRICT : SAFE_SEARCH_OFF,
        kl: region,
    });

    if (timeRange) params.set('df', TIME_RANGES[timeRange]);

    // s is the 0-based offset, dc the 1-based position of the first result.
    if (page > 1) {
        const offset = (page - 1) * PAGE_SIZE;

        params.set('s', String(offset));
        params.set('dc', String(offset + 1));
    }

    return `${SEARCH_PAGE_URL}?${params}`;
}

export function parseWebResults(html: string): WebResult[] {
    const $ = cheerio.load(html);

    if ($('.anomaly-modal__modal').length) {
        throw new Error('DuckDuckGo returned a bot challenge');
    }

    const results: WebResult[] = [];

    $('.result:not(.result--ad)').each((_, element) => {
        const result = $(element);
        const link = result.find('.result__a').first();
        const href = link.attr('href');

        if (!href) return;

        results.push({
            url: decodeDuckDuckGoUrl(href),
            title: link.text().trim(),
            description: result.find('.result__snippet').first().text().trim(),
            faviconUrl: resolveFaviconUrl(
                result.find('.result__icon__img').attr('src'),
            ),
        });
    });

    return results;
}

/**
 * The real URL behind a DuckDuckGo /l/ redirect link, or the link itself when it isn't one.
 */
function decodeDuckDuckGoUrl(href: string): string {
    // DuckDuckGo wraps links as //duckduckgo.com/l/?uddg=<encoded real URL>.
    return URL.parse(href, DUCKDUCKGO_ORIGIN)?.searchParams.get('uddg') ?? href;
}

function resolveFaviconUrl(iconSource: string | undefined): string | undefined {
    // Icons are protocol-relative links to DuckDuckGo's icon proxy.
    if (!iconSource) return undefined;

    return URL.parse(iconSource, DUCKDUCKGO_ORIGIN)?.href;
}

export default {
    type: 'source',
    id: 'duckduckgo-web',
    name: 'DuckDuckGo',
    supportedTypes: ['web'],
    search,
} satisfies SourceExtension;
