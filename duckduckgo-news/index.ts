/**
 * DuckDuckGo news search source.
 */

import * as cheerio from 'cheerio';
import type {
    ExtensionContext,
    NewsResult,
    SearchQuery,
    SourceExtension,
    TimeRange,
} from '../vendor-types.js';

const USER_AGENT =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE_URL = 'https://duckduckgo.com';
const SEARCH_TOKEN_PATTERN = /vqd=["']?([\d-]+)/;
const NEWS_PAGE_SIZE = 30;
const SAFE_SEARCH_STRICT = '1';
const SAFE_SEARCH_OFF = '-1';
const MILLISECONDS_PER_SECOND = 1000;

const TIME_RANGE_FILTERS: Record<TimeRange, string> = {
    day: 'd',
    week: 'w',
    month: 'm',
    year: 'y',
};

interface DuckDuckGoArticle {
    title?: string;
    url?: string;
    // HTML, with the query's words in bold.
    excerpt?: string;
    // Unix time in seconds.
    date?: number;
    source?: string;
    image?: string;
}

interface DuckDuckGoNewsResponse {
    results?: DuckDuckGoArticle[];
}

async function search(
    query: SearchQuery,
    context: ExtensionContext,
): Promise<NewsResult[]> {
    const searchToken = await fetchSearchToken(query, context);
    const articles = await fetchArticles(query, searchToken, context);

    return parseNewsResults(articles);
}

/**
 * The per-query token the news endpoint requires, read from the search page.
 */
async function fetchSearchToken(
    { text, signal }: SearchQuery,
    context: ExtensionContext,
): Promise<string> {
    const params = new URLSearchParams({ q: text, iar: 'news', ia: 'news' });
    const response = await context.fetch(`${BASE_URL}/?${params}`, {
        headers: { 'User-Agent': USER_AGENT },
        signal,
    });

    if (!response.ok) {
        throw new Error(`DuckDuckGo responded with ${response.status}`);
    }

    const searchToken = SEARCH_TOKEN_PATTERN.exec(await response.text())?.[1];

    if (!searchToken) throw new Error('DuckDuckGo returned no search token');

    return searchToken;
}

async function fetchArticles(
    query: SearchQuery,
    searchToken: string,
    context: ExtensionContext,
): Promise<DuckDuckGoArticle[]> {
    const response = await context.fetch(buildNewsUrl(query, searchToken), {
        headers: { 'User-Agent': USER_AGENT, Referer: `${BASE_URL}/` },
        signal: query.signal,
    });

    if (!response.ok) {
        throw new Error(`DuckDuckGo news responded with ${response.status}`);
    }

    const { results } = (await response.json()) as DuckDuckGoNewsResponse;

    if (!results) throw new Error('DuckDuckGo returned no news data');

    return results;
}

function buildNewsUrl(
    { text, safeSearch, page, timeRange }: SearchQuery,
    searchToken: string,
): string {
    const params = new URLSearchParams({
        l: 'wt-wt',
        o: 'json',
        q: text,
        vqd: searchToken,
        noamp: '1',
        p: safeSearch ? SAFE_SEARCH_STRICT : SAFE_SEARCH_OFF,
    });

    if (timeRange) params.set('df', TIME_RANGE_FILTERS[timeRange]);
    if (page > 1) params.set('s', String((page - 1) * NEWS_PAGE_SIZE));

    return `${BASE_URL}/news.js?${params}`;
}

export function parseNewsResults(articles: DuckDuckGoArticle[]): NewsResult[] {
    return articles.flatMap((article) => {
        if (!article.url || !article.title) return [];

        return [
            {
                url: article.url,
                title: article.title.trim(),
                description: stripHtml(article.excerpt),
                publishedAt: toIsoTimestamp(article.date),
                publisher: article.source,
                thumbnailUrl: article.image,
            },
        ];
    });
}

function stripHtml(html: string | undefined): string {
    return html ? cheerio.load(html).text().trim() : '';
}

function toIsoTimestamp(unixSeconds: number | undefined): string | undefined {
    if (!unixSeconds) return undefined;

    return new Date(unixSeconds * MILLISECONDS_PER_SECOND).toISOString();
}

export default {
    type: 'source',
    id: 'duckduckgo-news',
    name: 'DuckDuckGo',
    supportedTypes: ['news'],
    search,
} satisfies SourceExtension;
