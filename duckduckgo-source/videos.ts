/**
 * Video results, from DuckDuckGo's JSON endpoint for them.
 */

import type {
    ExtensionContext,
    SearchQuery,
    TimeRange,
    VideoResult,
} from '../vendor-types.js';
import { fetchJsonResults } from './json-endpoint.ts';

const VIDEO_ENDPOINT = {
    resultKind: 'video',
    path: 'v.js',
    pageSize: 60,
    searchPageParams: { iax: 'videos', ia: 'videos' },
};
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

export async function searchVideos(
    query: SearchQuery,
    context: ExtensionContext,
): Promise<VideoResult[]> {
    const videos = await fetchJsonResults<DuckDuckGoVideo>(
        VIDEO_ENDPOINT,
        query,
        timeRangeParams(query.timeRange),
        context,
    );

    return parseVideoResults(videos);
}

function timeRangeParams(
    timeRange: TimeRange | undefined,
): Record<string, string> {
    const timeRangeFilter = timeRange && TIME_RANGE_FILTERS[timeRange];

    return timeRangeFilter ? { f: timeRangeFilter } : {};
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
