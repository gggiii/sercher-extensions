/**
 * News results, from DuckDuckGo's JSON endpoint for them.
 */

import * as cheerio from 'cheerio';
import type {
    ExtensionContext,
    NewsResult,
    SearchLocale,
    SearchQuery,
    TimeRange,
} from '../vendor-types.js';
import { ANY_REGION, findRegion } from '../shared/duckduckgo-region.ts';
import { fetchJsonResults } from './json-endpoint.ts';

const NEWS_ENDPOINT = {
    resultKind: 'news',
    path: 'news.js',
    pageSize: 30,
    searchPageParams: { iar: 'news', ia: 'news' },
};
const MILLISECONDS_PER_SECOND = 1000;

const TIME_RANGE_FILTERS: Record<TimeRange, string> = {
    day: 'd',
    week: 'w',
    month: 'm',
    year: 'y',
};

// The regions DuckDuckGo has no news for, where every search comes back empty.
const REGIONS_WITHOUT_NEWS = new Set(
    (
        'bg-bg cz-cs gr-el il-en pk-en co-es pe-es ee-et hr-hr hu-hu ' +
        'is-is lt-lt lv-lv no-no ro-ro sk-sk sl-sl th-en ua-uk vn-en'
    ).split(' '),
);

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

export async function searchNews(
    query: SearchQuery,
    context: ExtensionContext,
): Promise<NewsResult[]> {
    const articles = await fetchJsonResults<DuckDuckGoArticle>(
        NEWS_ENDPOINT,
        query,
        {
            l: findNewsRegion(query.locale),
            noamp: '1',
            ...timeRangeParams(query.timeRange),
        },
        context,
    );

    return parseNewsResults(articles);
}

function findNewsRegion(locale: SearchLocale): string {
    const region = findRegion(locale);

    return REGIONS_WITHOUT_NEWS.has(region) ? ANY_REGION : region;
}

function timeRangeParams(
    timeRange: TimeRange | undefined,
): Record<string, string> {
    return timeRange ? { df: TIME_RANGE_FILTERS[timeRange] } : {};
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
