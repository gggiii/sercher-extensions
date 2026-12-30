/**
 * DuckDuckGo video search source.
 */

import type {
    ExtensionContext,
    SearchQuery,
    SourceExtension,
    TimeRange,
    VideoResult,
} from '../vendor-types.js';

const USER_AGENT =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE_URL = 'https://duckduckgo.com';
const SEARCH_TOKEN_PATTERN = /vqd=["']?([\d-]+)/;
const PAGE_SIZE = 60;
const SAFE_SEARCH_STRICT = '1';
const SAFE_SEARCH_OFF = '-1';
const ZONELESS_TIMESTAMP = /T[\d:.]+$/;

// DuckDuckGo's video filters have no year.
const TIME_RANGE_FILTERS: Partial<Record<TimeRange, string>> = {
    day: 'publishedAfter:d',
    week: 'publishedAfter:w',
    month: 'publishedAfter:m',
};

interface DuckDuckGoVideo {
    title?: string;
    // The video's page.
    content?: string;
    description?: string;
    // E.g. "5:22", or empty for live streams.
    duration?: string;
    // ISO 8601 without a zone, e.g. "2026-12-08T18:00:22.0000000".
    published?: string;
    uploader?: string;
    images?: { small?: string; medium?: string; large?: string };
}

interface DuckDuckGoVideoResponse {
    results?: DuckDuckGoVideo[];
}

async function search(
    query: SearchQuery,
    context: ExtensionContext,
): Promise<VideoResult[]> {
    const searchToken = await fetchSearchToken(query.text, context, query.signal);
    const videosUrl = buildVideosUrl(query, searchToken);
    const videos = await fetchVideos(videosUrl, context, query.signal);

    return parseVideoResults(videos);
}

/**
 * The per-query token the video endpoint requires, read from the search page.
 */
async function fetchSearchToken(
    text: string,
    context: ExtensionContext,
    signal: AbortSignal | undefined,
): Promise<string> {
    const params = new URLSearchParams({
        q: text,
        iax: 'videos',
        ia: 'videos',
    });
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

function buildVideosUrl(
    { text, safeSearch, page, timeRange }: SearchQuery,
    searchToken: string,
): string {
    const params = new URLSearchParams({
        l: 'wt-wt',
        o: 'json',
        q: text,
        vqd: searchToken,
        p: safeSearch ? SAFE_SEARCH_STRICT : SAFE_SEARCH_OFF,
    });
    const timeRangeFilter = timeRange && TIME_RANGE_FILTERS[timeRange];

    if (timeRangeFilter) params.set('f', timeRangeFilter);
    if (page > 1) params.set('s', String((page - 1) * PAGE_SIZE));

    return `${BASE_URL}/v.js?${params}`;
}

async function fetchVideos(
    videosUrl: string,
    context: ExtensionContext,
    signal: AbortSignal | undefined,
): Promise<DuckDuckGoVideo[]> {
    const response = await context.fetch(videosUrl, {
        headers: { 'User-Agent': USER_AGENT, Referer: `${BASE_URL}/` },
        signal,
    });

    if (!response.ok) {
        throw new Error(`DuckDuckGo videos responded with ${response.status}`);
    }

    const videoResponse = (await response.json()) as DuckDuckGoVideoResponse;

    if (!videoResponse.results) {
        throw new Error('DuckDuckGo returned no video data');
    }

    return videoResponse.results;
}

export function parseVideoResults(videos: DuckDuckGoVideo[]): VideoResult[] {
    return videos.flatMap((video) => {
        if (!video.content || !video.title) return [];

        return [
            {
                url: video.content,
                title: video.title.trim(),
                description: video.description?.trim() ?? '',
                thumbnailUrl: video.images?.medium ?? video.images?.small,
                durationSeconds: parseDurationSeconds(video.duration),
                publishedAt: parsePublishedAt(video.published),
                author: video.uploader || undefined,
            },
        ];
    });
}

/**
 * Seconds in a duration like "5:22" or "1:02:03", or undefined when it's empty or isn't one.
 */
export function parseDurationSeconds(
    duration: string | undefined,
): number | undefined {
    if (!duration) return undefined;

    const parts = duration.split(':').map(Number);

    if (parts.some(Number.isNaN)) return undefined;

    return parts.reduce((total, part) => total * 60 + part, 0);
}

/**
 * The publish time as an ISO 8601 timestamp with a zone, or undefined when it's empty.
 */
function parsePublishedAt(published: string | undefined): string | undefined {
    if (!published) return undefined;

    // DuckDuckGo leaves the zone out of timestamps that are in UTC.
    return ZONELESS_TIMESTAMP.test(published) ? `${published}Z` : published;
}

export default {
    type: 'source',
    id: 'duckduckgo-videos',
    name: 'DuckDuckGo',
    supportedTypes: ['video'],
    search,
} satisfies SourceExtension;
