/**
 * Plex's next up, recently added and now playing, from its media server's API. A token belongs to a user,
 * so the items are that user's and the "username" setting isn't needed.
 *
 * - The items have no pictures: Plex only serves them with the token in their address, which would
 *   show it to everyone who can open the page.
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
 * The parts of Plex's Metadata the items are read from. An episode's parent is its season and its grandparent
 * its show. A song's are its album and artist.
 */
export interface PlexItem {
    ratingKey: string;
    title: string;
    type: string;
    year?: number;
    index?: number;
    parentIndex?: number;
    parentTitle?: string;
    grandparentTitle?: string;
    // A song's own artist, where it isn't the album's, e.g. on a compilation.
    originalTitle?: string;
    // In milliseconds, like viewOffset.
    duration?: number;
    viewOffset?: number;
    // In seconds since 1970.
    addedAt?: number;
}

export interface PlexSession extends PlexItem {
    User?: { title?: string };
    Player?: { title?: string; state?: string };
}

interface PlexContainer<Item> {
    // Left out when there are no items.
    MediaContainer: { Metadata?: Item[] };
}

interface PlexIdentity {
    MediaContainer: { machineIdentifier: string };
}

const KINDS_BY_TYPE: Record<string, MediaKind> = {
    movie: 'movie',
    show: 'series',
    season: 'season',
    episode: 'episode',
    album: 'audio',
    track: 'audio',
};

async function fetchPlexNextUp(
    server: MediaServerSettings,
    limit: number,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<MediaItem[]> {
    const { items, webAppUrl } = await fetchPlexItems<PlexItem>(
        '/hubs/continueWatching/items',
        server,
        signal,
        context,
    );

    // Plex also lists movies stopped partway through, which aren't the next episode of anything.
    return items
        .filter((item) => item.type === 'episode')
        .slice(0, limit)
        .map((item) => toMediaItem(item, webAppUrl));
}

async function fetchPlexRecentlyAdded(
    server: MediaServerSettings,
    limit: number,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<MediaItem[]> {
    const page = new URLSearchParams({
        'X-Plex-Container-Start': '0',
        'X-Plex-Container-Size': String(limit),
    });
    const { items, webAppUrl } = await fetchPlexItems<PlexItem>(
        `/library/recentlyAdded?${page}`,
        server,
        signal,
        context,
    );

    return items.slice(0, limit).map((item) => toMediaItem(item, webAppUrl));
}

async function fetchPlexNowPlaying(
    server: MediaServerSettings,
    limit: number,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<PlaybackSession[]> {
    const { items, webAppUrl } = await fetchPlexItems<PlexSession>(
        '/status/sessions',
        server,
        signal,
        context,
    );

    return items
        .slice(0, limit)
        .map((session) => toPlaybackSession(session, webAppUrl));
}

/**
 * The path's items, with the address their pages in Plex's web app start with, which names the server by its id.
 */
async function fetchPlexItems<Item>(
    path: string,
    settings: MediaServerSettings,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<{ items: Item[]; webAppUrl: string }> {
    // The API sits next to the /web app, whose address is the one people copy.
    const server = {
        ...settings,
        url: settings.url.replace(/\/web(\/.*)?$/, ''),
    };
    const [container, identity] = await Promise.all([
        fetchPlexJson<PlexContainer<Item>>(path, server, signal, context),
        fetchPlexJson<PlexIdentity>('/identity', server, signal, context),
    ]);
    const { machineIdentifier } = identity.MediaContainer;

    return {
        items: container.MediaContainer.Metadata ?? [],
        webAppUrl: `${server.url}/web/index.html#!/server/${machineIdentifier}`,
    };
}

async function fetchPlexJson<T>(
    path: string,
    server: MediaServerSettings,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<T> {
    const response = await context.fetch(`${server.url}${path}`, {
        // Plex answers in XML unless asked for JSON
        headers: { Accept: 'application/json', 'X-Plex-Token': server.apiKey },
        signal,
    });

    if (
        response.status === HTTP_UNAUTHORIZED ||
        response.status === HTTP_FORBIDDEN
    ) {
        throw new Error(
            "Plex refused the token. It has to be the server owner's for now playing",
        );
    }

    if (!response.ok)
        throw new Error(`Plex responded with ${response.status} for ${path}`);

    return (await response.json()) as T;
}

export function toMediaItem(item: PlexItem, webAppUrl: string): MediaItem {
    return {
        kind: KINDS_BY_TYPE[item.type] ?? 'other',
        title: item.title,
        url: detailsUrl(item, webAppUrl),
        year: item.year,
        ...readParents(item),
        runtimeSeconds: item.duration ? item.duration / 1000 : undefined,
        playedShare: readPlayedShare(item),
        addedAt: item.addedAt
            ? new Date(item.addedAt * 1000).toISOString()
            : undefined,
    };
}

/**
 * The show an episode or season is from, with its numbers, or the artist of an album or song.
 */
function readParents(item: PlexItem): Partial<MediaItem> {
    switch (item.type) {
        case 'episode':
            return {
                seriesName: item.grandparentTitle,
                seasonNumber: item.parentIndex,
                episodeNumber: item.index,
            };
        case 'season':
            return { seriesName: item.parentTitle, seasonNumber: item.index };
        case 'album':
            return { artistName: item.parentTitle };
        case 'track':
            return { artistName: item.originalTitle || item.grandparentTitle };
        default:
            return {};
    }
}

function readPlayedShare({
    viewOffset,
    duration,
}: PlexItem): number | undefined {
    return viewOffset && duration ? viewOffset / duration : undefined;
}

function toPlaybackSession(
    session: PlexSession,
    webAppUrl: string,
): PlaybackSession {
    const item = toMediaItem(session, webAppUrl);
    const hasKnownLength = item.runtimeSeconds !== undefined;

    return {
        item,
        userName: session.User?.title ?? '',
        deviceName: session.Player?.title ?? '',
        isPaused: session.Player?.state === 'paused',
        // Plex leaves the position out at the very start
        playedShare: hasKnownLength ? (item.playedShare ?? 0) : undefined,
    };
}

function detailsUrl({ ratingKey }: PlexItem, webAppUrl: string): string {
    const query = new URLSearchParams({
        key: `/library/metadata/${ratingKey}`,
    });

    return `${webAppUrl}/details?${query}`;
}

export const plex: MediaServer = {
    name: 'Plex',
    missingApiKeyMessage: 'No token yet. Set your X-Plex-Token as "api_key".',
    fetchNextUp: fetchPlexNextUp,
    fetchRecentlyAdded: fetchPlexRecentlyAdded,
    fetchNowPlaying: fetchPlexNowPlaying,
};
