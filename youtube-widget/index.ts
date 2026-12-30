/**
 * The newest videos of YouTube channels, merged newest first, in a grid of cards for dashboards.
 *
 * - Each channel's videos come from its public feed, so no API key is needed.
 * - render shows the panel at once, so a slow feed never holds up the page. stream fills it in.
 */

import { Eta } from 'eta';
import type {
    ExtensionContext,
    SearchLocale,
    DashboardWidgetExtension,
    DashboardWidgetRequest,
} from '../vendor-types.js';
import { HTTP_NOT_FOUND } from '../shared/http-status.ts';
import { toLanguageTag } from '../shared/language-tag.ts';
import { formatTimeAgo } from '../shared/time-ago.ts';
import {
    type ChannelFeed,
    type ChannelVideo,
    parseChannelFeed,
} from './channel-feed.ts';

interface YoutubeSettings {
    channelIds: string[];
    videoCount: number;
    openInNewTab: boolean;
}

interface SourcedVideo extends ChannelVideo {
    channelName: string;
}

interface VideoCard {
    title: string;
    url: string;
    thumbnailUrl: string;
    // Shown on one line under the title, e.g. ["Veritasium", "3 days ago"].
    detailParts: string[];
}

const FEED_URL = 'https://www.youtube.com/feeds/videos.xml';
const CACHE_TTL_MS = 15 * 60 * 1000;
// Bumped when ChannelFeed changes, so older cached feeds aren't rendered.
const CACHE_KEY_PREFIX = 'v1:';
const DEFAULT_VIDEO_COUNT = 6;
const MAX_VIDEO_COUNT = 30;

const eta = new Eta({ views: `${import.meta.dirname}/views`, cache: true });

export default {
    type: 'dashboard-widget',
    id: 'youtube',
    name: 'YouTube',
    render,
    stream,
} satisfies DashboardWidgetExtension;

function render(
    _request: DashboardWidgetRequest,
    context: ExtensionContext,
): Promise<string> {
    const settings = readSettings(context);

    if (settings.channelIds.length === 0) {
        return Promise.resolve(
            renderMessage(
                'No channels yet. Add a channel ID to "channels", e.g. UCXuqSBlHAE6Xw-yeJA0Tunw.',
            ),
        );
    }

    return Promise.resolve(eta.render('shell', {}));
}

/**
 * The whole panel with the videos of every channel that loaded, or with why none did.
 */
async function* stream(
    request: DashboardWidgetRequest,
    context: ExtensionContext,
): AsyncGenerator<string> {
    const settings = readSettings(context);

    if (settings.channelIds.length === 0) return;

    const results = await Promise.allSettled(
        settings.channelIds.map((channelId) =>
            lookUpChannelFeed(channelId, request.signal, context),
        ),
    );
    const loadedFeeds = results.flatMap((result) =>
        result.status === 'fulfilled' ? [result.value] : [],
    );
    const failedChannelIds = settings.channelIds.filter(
        (_channelId, index) => results[index].status === 'rejected',
    );

    if (loadedFeeds.length === 0) {
        yield renderMessage(describeFailure(settings, results));
        return;
    }

    const videos = mergeNewestFirst(loadedFeeds).slice(0, settings.videoCount);

    if (videos.length === 0) {
        yield renderMessage('No videos yet.');
        return;
    }

    yield eta.render('videos', {
        cards: videos.map(toVideoCard(Date.now(), request.locale)),
        failedChannelIds,
        openInNewTab: settings.openInNewTab,
    });
}

function readSettings(context: ExtensionContext): YoutubeSettings {
    const { channels, video_count, open_in_new_tab } = context.settings;

    return {
        channelIds: readChannelIds(channels),
        videoCount: readVideoCount(video_count),
        openInNewTab: open_in_new_tab === true,
    };
}

/**
 * The saved channel IDs, without blanks or repeats.
 */
function readChannelIds(value: unknown): string[] {
    if (!Array.isArray(value)) return [];

    const channelIds = value
        .filter(
            (channelId): channelId is string => typeof channelId === 'string',
        )
        .map((channelId) => channelId.trim())
        .filter(Boolean);

    return [...new Set(channelIds)];
}

function readVideoCount(value: unknown): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1)
        return DEFAULT_VIDEO_COUNT;

    return Math.min(value, MAX_VIDEO_COUNT);
}

/**
 * The channel's feed, cached. Failures aren't, so a channel whose feed was down is tried again next time.
 */
async function lookUpChannelFeed(
    channelId: string,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<ChannelFeed> {
    const cacheKey = CACHE_KEY_PREFIX + channelId;
    const cached = await context.cache.get<ChannelFeed>(cacheKey);

    if (cached !== undefined) return cached;

    const feed = await fetchChannelFeed(channelId, signal, context);

    await context.cache.set(cacheKey, feed, CACHE_TTL_MS);

    return feed;
}

async function fetchChannelFeed(
    channelId: string,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<ChannelFeed> {
    const url = `${FEED_URL}?${new URLSearchParams({ channel_id: channelId })}`;
    const response = await context.fetch(url, { signal });

    if (response.status === HTTP_NOT_FOUND)
        throw new Error(`YouTube has no channel with the ID ${channelId}`);
    if (!response.ok)
        throw new Error(`YouTube responded with ${response.status}`);

    return parseChannelFeed(await response.text());
}

/**
 * Every channel's videos in one list, newest first. Videos without a date go last.
 */
function mergeNewestFirst(feeds: ChannelFeed[]): SourcedVideo[] {
    const videos = feeds.flatMap(({ channelName, videos }) =>
        videos.map((video) => ({ ...video, channelName })),
    );

    // ISO 8601 dates in UTC sort as text, and an empty one sorts below any date.
    return videos.sort((first, second) => {
        if (first.publishedAt === second.publishedAt) return 0;

        return first.publishedAt < second.publishedAt ? 1 : -1;
    });
}

function toVideoCard(
    now: number,
    locale: SearchLocale,
): (video: SourcedVideo) => VideoCard {
    const relativeTimeFormat = new Intl.RelativeTimeFormat(
        toLanguageTag(locale) || undefined,
        { numeric: 'auto' },
    );

    return (video) => ({
        title: video.title,
        url: video.url,
        thumbnailUrl: video.thumbnailUrl,
        detailParts: [
            video.channelName,
            formatTimeAgo(video.publishedAt, now, relativeTimeFormat),
        ].filter(Boolean),
    });
}

function describeFailure(
    settings: YoutubeSettings,
    results: PromiseSettledResult<ChannelFeed>[],
): string {
    const firstFailure = results.find(
        (result) => result.status === 'rejected',
    )?.reason;
    const reason =
        firstFailure instanceof Error
            ? firstFailure.message
            : String(firstFailure);
    const summary =
        settings.channelIds.length === 1
            ? "Couldn't load the channel."
            : "Couldn't load any of the channels.";

    return `${summary} ${reason}.`;
}

function renderMessage(message: string): string {
    return eta.render('message', { message });
}
