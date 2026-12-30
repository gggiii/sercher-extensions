/**
 * Reads a YouTube channel's Atom feed, which lists its 15 newest videos, Shorts included.
 */

import * as cheerio from 'cheerio';
import type { CheerioAPI } from 'cheerio';

// An entry element. Cheerio doesn't export the element type itself.
type EntryElement = ReturnType<ReturnType<CheerioAPI['root']>['children']>;

export interface ChannelVideo {
    title: string;
    // The video's watch page, or its Shorts page for a Short.
    url: string;
    thumbnailUrl: string;
    // ISO 8601. Empty when the feed has no date or one that can't be read.
    publishedAt: string;
}

export interface ChannelFeed {
    // Empty when the feed has no title.
    channelName: string;
    videos: ChannelVideo[];
}

/**
 * The channel's name and videos. Throws for a document that isn't a channel's feed.
 */
export function parseChannelFeed(xml: string): ChannelFeed {
    const $ = cheerio.load(xml, { xml: true });

    if ($('feed').length === 0)
        throw new Error('YouTube sent something other than a channel feed');

    return {
        channelName: $('feed > title').first().text().trim(),
        videos: $('feed > entry')
            .toArray()
            .map((entry) => readVideo($(entry)))
            .filter((video) => video.title && video.url),
    };
}

function readVideo(entry: EntryElement): ChannelVideo {
    const videoId = entry.children('yt\\:videoId').first().text().trim();

    return {
        title: entry.children('title').first().text().trim(),
        url: readVideoUrl(entry, videoId),
        thumbnailUrl: videoId ? thumbnailUrl(videoId) : '',
        publishedAt: toIsoDate(
            entry.children('published').first().text().trim(),
        ),
    };
}

/**
 * The entry's own link, which keeps a Short on its Shorts page, or else the watch page.
 */
function readVideoUrl(entry: EntryElement, videoId: string): string {
    const link = entry
        .children('link[rel="alternate"]')
        .first()
        .attr('href')
        ?.trim();

    if (link) return link;
    if (!videoId) return '';

    return `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
}

/**
 * The 480 × 360 picture every video has. It's letterboxed to 4:3, so the widget crops it back to 16:9.
 */
function thumbnailUrl(videoId: string): string {
    return `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg`;
}

function toIsoDate(dateText: string): string {
    const date = new Date(dateText);

    return Number.isNaN(date.getTime()) ? '' : date.toISOString();
}
