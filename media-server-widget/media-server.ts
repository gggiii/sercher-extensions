/**
 * What every media server the widget supports provides, so the widget renders them all the same way.
 */

import type { ExtensionContext } from '../vendor-types.js';

/**
 * How to reach the user's own server. A server that doesn't need a field ignores it.
 */
export interface MediaServerSettings {
    // The server's address without a trailing slash, e.g. "https://jellyfin.example.com".
    url: string;
    // An API key, or for servers that call it so, a token.
    apiKey: string;
    // Whose next up and recently added items to show, for servers whose key isn't tied to one user.
    username: string;
}

export type MediaKind =
    'movie' | 'series' | 'season' | 'episode' | 'audio' | 'other';

export interface MediaItem {
    kind: MediaKind;
    // The item's own name: a movie's, a show's, an episode's or a song's.
    title: string;
    // The item's page in the server's own web app.
    url: string;
    // Portrait, e.g. a movie's or a show's poster. An episode's is its show's.
    posterUrl?: string;
    // Landscape, e.g. an episode's still or a movie's backdrop.
    thumbnailUrl?: string;
    year?: number;
    // Episodes and seasons only.
    seriesName?: string;
    seasonNumber?: number;
    episodeNumber?: number;
    // Songs only.
    artistName?: string;
    // Undefined when the server doesn't know it, e.g. live TV.
    runtimeSeconds?: number;
    // Between 0 and 1, for an item the user stopped partway through.
    playedShare?: number;
    // ISO 8601, e.g. "2026-12-15T14:00:00.000Z".
    addedAt?: string;
}

export interface PlaybackSession {
    item: MediaItem;
    userName: string;
    // The device it plays on, e.g. "Living room TV".
    deviceName: string;
    isPaused: boolean;
    // Between 0 and 1, or undefined when the item's length isn't known, e.g. live TV.
    playedShare?: number;
}

export interface MediaServer {
    // Shown in the widget's header and its messages, e.g. "Jellyfin".
    name: string;
    // Shown while there's no API key, saying where to get one.
    missingApiKeyMessage: string;
    /**
     * The next episodes of the shows the user is watching, the most recently watched show first.
     * Throws when the server can't be reached or refuses the request, as do the others.
     */
    fetchNextUp(
        server: MediaServerSettings,
        limit: number,
        signal: AbortSignal | undefined,
        context: ExtensionContext,
    ): Promise<MediaItem[]>;
    // What was added to the user's libraries most recently, newest first.
    fetchRecentlyAdded(
        server: MediaServerSettings,
        limit: number,
        signal: AbortSignal | undefined,
        context: ExtensionContext,
    ): Promise<MediaItem[]>;
    // What plays on any of the server's devices right now, for any user.
    fetchNowPlaying(
        server: MediaServerSettings,
        limit: number,
        signal: AbortSignal | undefined,
        context: ExtensionContext,
    ): Promise<PlaybackSession[]>;
}
