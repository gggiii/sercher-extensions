/**
 * Web results, from DuckDuckGo's no-JavaScript page.
 */

import * as cheerio from 'cheerio';
import type {
    ExtensionContext,
    SearchQuery,
    TimeRange,
    WebResult,
} from '../vendor-types.js';
import { BROWSER_USER_AGENT } from '../shared/browser-user-agent.ts';
import { findRegion } from '../shared/duckduckgo-region.ts';

const DUCKDUCKGO_ORIGIN = 'https://duckduckgo.com';
// The no-JavaScript results page, which needs no per-query token.
const SEARCH_PAGE_URL = 'https://html.duckduckgo.com/html/';

const PAGE_SIZE = 10;
const SAFE_SEARCH_STRICT = '1';
const SAFE_SEARCH_OFF = '-2';

const TIME_RANGES: Record<TimeRange, string> = {
    day: 'd',
    week: 'w',
    month: 'm',
    year: 'y',
};

export async function searchWeb(
    query: SearchQuery,
    context: ExtensionContext,
): Promise<WebResult[]> {
    const region = findRegion(query.locale);
    const response = await context.fetch(buildSearchUrl(query, region), {
        headers: { 'User-Agent': BROWSER_USER_AGENT, Cookie: `kl=${region}` },
        signal: query.signal,
    });

    if (!response.ok) {
        throw new Error(`DuckDuckGo responded with ${response.status}`);
    }

    return parseWebResults(await response.text());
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
