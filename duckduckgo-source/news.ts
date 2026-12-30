/**
 * News results, from DuckDuckGo's JSON endpoint for them.
 */

import * as cheerio from 'cheerio';
import type {
    ExtensionContext,
    NewsResult,
    SearchQuery,
    TimeRange,
} from '../vendor-types.js';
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

export async function searchNews(query: SearchQuery, context: ExtensionContext): Promise<NewsResult[]> {
    const articles = await fetchJsonResults<DuckDuckGoArticle>(
        NEWS_ENDPOINT,
        query,
        { noamp: '1', ...timeRangeParams(query.timeRange) },
        context,
    );

    return parseNewsResults(articles);
}

function timeRangeParams(timeRange: TimeRange | undefined): Record<string, string> {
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
