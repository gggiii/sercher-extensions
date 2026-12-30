/**
 * Google web search source.
 */

import * as cheerio from 'cheerio';
import type {
    ExtensionContext,
    SearchQuery,
    SourceExtension,
    TimeRange,
    WebResult,
} from '../vendor-types.js';

const GOOGLE_ORIGIN = 'https://www.google.com';

const USER_AGENT =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Declines the EU cookie consent wall so results are served straight away.
const CONSENT_COOKIE = 'SOCS=CAI';

const SNIPPET_SELECTOR = '.VwiC3b, [data-sncf]';
const RESULT_BLOCK_SELECTOR = '.g, .MjjYud';

const PAGE_SIZE = 10;
const DEFAULT_INTERFACE_LANGUAGE = 'en';
// Where Google's language codes differ from ISO 639-1.
const GOOGLE_LANGUAGE_CODES: Record<string, string> = { he: 'iw', zh: 'zh-CN' };
const TIME_RANGE_FILTERS: Record<TimeRange, string> = {
    day: 'qdr:d',
    week: 'qdr:w',
    month: 'qdr:m',
    year: 'qdr:y',
};

async function search(
    query: SearchQuery,
    context: ExtensionContext,
): Promise<WebResult[]> {
    const response = await context.fetch(buildSearchUrl(query), {
        signal: query.signal,
        headers: { 'User-Agent': USER_AGENT, Cookie: CONSENT_COOKIE },
    });

    if (!response.ok)
        throw new Error(`Google responded with ${response.status}`);

    return parseWebResults(await response.text());
}

export function buildSearchUrl({
    text,
    locale: { language, region },
    safeSearch,
    page,
    timeRange,
}: Pick<
    SearchQuery,
    'text' | 'locale' | 'safeSearch' | 'page' | 'timeRange'
>): string {
    // hl sets the interface language, lr keeps only results in a language, gl searches as if from a country.
    const googleLanguage = toGoogleLanguageCode(language);
    const params = new URLSearchParams({
        hl: googleLanguage ?? DEFAULT_INTERFACE_LANGUAGE,
        q: text,
        safe: safeSearch ? 'active' : 'off',
    });

    if (googleLanguage) params.set('lr', `lang_${googleLanguage}`);
    if (region) params.set('gl', region);
    if (timeRange) params.set('tbs', TIME_RANGE_FILTERS[timeRange]);
    if (page > 1) params.set('start', String((page - 1) * PAGE_SIZE));

    return `${GOOGLE_ORIGIN}/search?${params}`;
}

/**
 * Google's code for an ISO 639-1 language, or undefined when no language is set.
 */
function toGoogleLanguageCode(
    language: string | undefined,
): string | undefined {
    if (!language) return undefined;

    return GOOGLE_LANGUAGE_CODES[language] ?? language;
}

export function parseWebResults(html: string): WebResult[] {
    const $ = cheerio.load(html);

    assertResultsPage($);

    const results: WebResult[] = [];

    $('#rso a:has(h3)').each((_, element) => {
        const link = $(element);
        const url = decodeGoogleUrl(link.attr('href'));

        if (!url) return;

        const block = link.closest(RESULT_BLOCK_SELECTOR);

        results.push({
            url,
            title: link.find('h3').first().text().trim(),
            description: block.find(SNIPPET_SELECTOR).first().text().trim(),
        });
    });

    return results;
}

/**
 * Throws when Google answered with a bot challenge, a consent page or no results page.
 */
function assertResultsPage($: cheerio.CheerioAPI): void {
    if ($('#captcha-form, form[action*="/sorry/"]').length) {
        throw new Error('Google returned a bot challenge');
    }

    if ($('form[action*="consent.google"]').length) {
        throw new Error('Google returned a cookie consent page');
    }

    if (!$('#search').length) {
        throw new Error(
            'Google returned no results page, it may need JavaScript',
        );
    }
}

/**
 * The result URL behind a Google link, or null for links back to Google.
 */
function decodeGoogleUrl(href: string | undefined): string | null {
    const url = href ? URL.parse(href, GOOGLE_ORIGIN) : null;

    if (!url) return null;
    // Links are direct, except in the no-JavaScript page where they go through /url?q=.
    if (url.origin !== GOOGLE_ORIGIN) return url.href;
    // Other links back to Google are related searches, not results.
    if (url.pathname !== '/url') return null;

    return url.searchParams.get('q') ?? url.searchParams.get('url');
}

export default {
    type: 'source',
    id: 'google',
    name: 'Google',
    supportedTypes: ['web'],
    search,
} satisfies SourceExtension;
