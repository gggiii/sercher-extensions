/**
 * Jellyfin's next up, recently added and now playing, from its REST API. An API key isn't tied to a user,
 * so the user's id is looked up by name first for next up and recently added.
 */

import type { ExtensionContext } from '../vendor-types.js';
import { HTTP_FORBIDDEN, HTTP_UNAUTHORIZED } from '../shared/http-status.ts';
import type {
    MediaItem,
    MediaKind,
    MediaServer,
    MediaServerSettings,
    PlaybackSession,
} from './media-server.ts';

/**
 * The parts of Jellyfin's BaseItemDto the items are read from.
 */
export interface JellyfinItem {
    Id: string;
    Name: string;
    Type: string;
    ServerId?: string;
    ProductionYear?: number;
    DateCreated?: string;
    RunTimeTicks?: number;
    SeriesName?: string;
    SeriesId?: string;
    SeriesPrimaryImageTag?: string;
    ParentIndexNumber?: number;
    IndexNumber?: number;
    AlbumId?: string;
    AlbumPrimaryImageTag?: string;
    AlbumArtist?: string;
    Artists?: string[];
    ImageTags?: { Primary?: string; Thumb?: string };
    BackdropImageTags?: string[];
    ParentBackdropItemId?: string;
    ParentBackdropImageTags?: string[];
    ParentThumbItemId?: string;
    ParentThumbImageTag?: string;
    UserData?: { PlayedPercentage?: number };
}

/**
 * The parts of Jellyfin's SessionInfo the sessions are read from.
 */
export interface JellyfinSession {
    UserName?: string;
    DeviceName?: string;
    NowPlayingItem?: JellyfinItem;
    PlayState?: { PositionTicks?: number; IsPaused?: boolean };
}

interface JellyfinUser {
    Id: string;
    Name: string;
}

interface JellyfinImage {
    itemId: string;
    type: 'Primary' | 'Thumb' | 'Backdrop';
    tag: string;
}

const KINDS_BY_TYPE: Record<string, MediaKind> = {
    Movie: 'movie',
    Series: 'series',
    Season: 'season',
    Episode: 'episode',
    Audio: 'audio',
};
// Asked of every item list, so the fields and images the items are read from come with them.
const ITEM_QUERY = {
    fields: 'DateCreated',
    enableImageTypes: 'Primary,Backdrop,Thumb',
    imageTypeLimit: '1',
};
// Twice the biggest size the CSS shows them at, for sharp pictures on high density screens.
const POSTER_MAX_HEIGHT = 720;
const THUMBNAIL_MAX_WIDTH = 800;
// Sessions that haven't reported back for longer are gone, though Jellyfin still lists them.
const ACTIVE_SESSION_SECONDS = 960;
// Jellyfin counts lengths and positions in ticks of 100 ns
const TICKS_PER_SECOND = 10_000_000;

async function fetchJellyfinNextUp(
    server: MediaServerSettings,
    limit: number,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<MediaItem[]> {
    const userId = await findUserId(server, signal, context);
    const query = { ...ITEM_QUERY, userId, limit: String(limit) };
    const response = await fetchJellyfinJson<{ Items: JellyfinItem[] }>(
        '/Shows/NextUp',
        query,
        server,
        signal,
        context,
    );

    return response.Items.map((item) => toMediaItem(item, server.url));
}

async function fetchJellyfinRecentlyAdded(
    server: MediaServerSettings,
    limit: number,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<MediaItem[]> {
    const userId = await findUserId(server, signal, context);
    const query = { ...ITEM_QUERY, userId, limit: String(limit) };
    const items = await fetchJellyfinJson<JellyfinItem[]>(
        '/Items/Latest',
        query,
        server,
        signal,
        context,
    );

    return items.map((item) => toMediaItem(item, server.url));
}

async function fetchJellyfinNowPlaying(
    server: MediaServerSettings,
    limit: number,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<PlaybackSession[]> {
    const query = { activeWithinSeconds: String(ACTIVE_SESSION_SECONDS) };
    const sessions = await fetchJellyfinJson<JellyfinSession[]>(
        '/Sessions',
        query,
        server,
        signal,
        context,
    );

    return sessions
        .flatMap((session) => toPlaybackSessions(session, server.url))
        .slice(0, limit);
}

/**
 * The id of the user named in the settings, matched without regard to case as Jellyfin's sign-in does.
 */
async function findUserId(
    server: MediaServerSettings,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<string> {
    if (!server.username)
        throw new Error('Set the "username" whose items to show');

    const users = await fetchJellyfinJson<JellyfinUser[]>(
        '/Users',
        {},
        server,
        signal,
        context,
    );
    const wantedName = server.username.toLowerCase();
    const user = users.find(
        (candidate) => candidate.Name.toLowerCase() === wantedName,
    );

    if (!user)
        throw new Error(`Jellyfin has no user named "${server.username}"`);

    return user.Id;
}

async function fetchJellyfinJson<T>(
    path: string,
    query: Record<string, string>,
    server: MediaServerSettings,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<T> {
    const url = `${server.url}${path}?${new URLSearchParams(query)}`;
    const response = await context.fetch(url, {
        headers: { Authorization: `MediaBrowser Token="${server.apiKey}"` },
        signal,
    });

    if (
        response.status === HTTP_UNAUTHORIZED ||
        response.status === HTTP_FORBIDDEN
    ) {
        throw new Error('Jellyfin refused the API key');
    }

    if (!response.ok)
        throw new Error(
            `Jellyfin responded with ${response.status} for ${path}`,
        );

    return (await response.json()) as T;
}

export function toMediaItem(item: JellyfinItem, serverUrl: string): MediaItem {
    const posterImage = findPosterImage(item);
    const thumbnailImage = findThumbnailImage(item);
    const playedPercentage = item.UserData?.PlayedPercentage;

    return {
        kind: KINDS_BY_TYPE[item.Type] ?? 'other',
        title: item.Name,
        url: detailsUrl(item, serverUrl),
        posterUrl:
            posterImage &&
            imageUrl(posterImage, serverUrl, `maxHeight=${POSTER_MAX_HEIGHT}`),
        thumbnailUrl:
            thumbnailImage &&
            imageUrl(
                thumbnailImage,
                serverUrl,
                `maxWidth=${THUMBNAIL_MAX_WIDTH}`,
            ),
        year: item.ProductionYear,
        seriesName: item.SeriesName,
        seasonNumber: item.ParentIndexNumber,
        episodeNumber: item.IndexNumber,
        artistName: item.AlbumArtist ?? item.Artists?.[0],
        runtimeSeconds: item.RunTimeTicks
            ? item.RunTimeTicks / TICKS_PER_SECOND
            : undefined,
        playedShare: playedPercentage ? playedPercentage / 100 : undefined,
        addedAt: item.DateCreated,
    };
}

/**
 * The session as one playback, or none for a device that's connected but plays nothing.
 */
function toPlaybackSessions(
    session: JellyfinSession,
    serverUrl: string,
): PlaybackSession[] {
    const item = session.NowPlayingItem;

    if (!item) return [];

    const positionTicks = session.PlayState?.PositionTicks ?? 0;

    return [
        {
            item: toMediaItem(item, serverUrl),
            userName: session.UserName ?? '',
            deviceName: session.DeviceName ?? '',
            isPaused: session.PlayState?.IsPaused ?? false,
            playedShare: item.RunTimeTicks
                ? positionTicks / item.RunTimeTicks
                : undefined,
        },
    ];
}

/**
 * An episode's or season's show poster, a song's album cover, or the item's own picture.
 */
function findPosterImage(item: JellyfinItem): JellyfinImage | undefined {
    const isPartOfSeries = item.Type === 'Episode' || item.Type === 'Season';

    if (isPartOfSeries && item.SeriesId && item.SeriesPrimaryImageTag) {
        return {
            itemId: item.SeriesId,
            type: 'Primary',
            tag: item.SeriesPrimaryImageTag,
        };
    }

    if (item.AlbumId && item.AlbumPrimaryImageTag) {
        return {
            itemId: item.AlbumId,
            type: 'Primary',
            tag: item.AlbumPrimaryImageTag,
        };
    }

    if (item.ImageTags?.Primary)
        return {
            itemId: item.Id,
            type: 'Primary',
            tag: item.ImageTags.Primary,
        };

    return undefined;
}

/**
 * An episode's still, or else the first landscape picture of the item or its parent.
 */
function findThumbnailImage(item: JellyfinItem): JellyfinImage | undefined {
    if (item.Type === 'Episode' && item.ImageTags?.Primary) {
        return {
            itemId: item.Id,
            type: 'Primary',
            tag: item.ImageTags.Primary,
        };
    }

    if (item.ImageTags?.Thumb)
        return { itemId: item.Id, type: 'Thumb', tag: item.ImageTags.Thumb };

    const backdropTag = item.BackdropImageTags?.[0];

    if (backdropTag)
        return { itemId: item.Id, type: 'Backdrop', tag: backdropTag };

    if (item.ParentThumbItemId && item.ParentThumbImageTag) {
        return {
            itemId: item.ParentThumbItemId,
            type: 'Thumb',
            tag: item.ParentThumbImageTag,
        };
    }

    const parentBackdropTag = item.ParentBackdropImageTags?.[0];

    if (item.ParentBackdropItemId && parentBackdropTag) {
        return {
            itemId: item.ParentBackdropItemId,
            type: 'Backdrop',
            tag: parentBackdropTag,
        };
    }

    return undefined;
}

/**
 * Jellyfin serves pictures without the API key, so the browser can load them straight from it.
 */
function imageUrl(
    { itemId, type, tag }: JellyfinImage,
    serverUrl: string,
    size: string,
): string {
    return `${serverUrl}/Items/${itemId}/Images/${type}?tag=${encodeURIComponent(tag)}&${size}&quality=90`;
}

function detailsUrl(item: JellyfinItem, serverUrl: string): string {
    const query = new URLSearchParams({ id: item.Id });

    if (item.ServerId) query.set('serverId', item.ServerId);

    return `${serverUrl}/web/#/details?${query}`;
}

export const jellyfin: MediaServer = {
    name: 'Jellyfin',
    missingApiKeyMessage:
        'No API key yet. Create one in Jellyfin\'s dashboard and set it as "api_key".',
    fetchNextUp: fetchJellyfinNextUp,
    fetchRecentlyAdded: fetchJellyfinRecentlyAdded,
    fetchNowPlaying: fetchJellyfinNowPlaying,
};
