/**
 * An Immich server's statistics, from its API.
 */

import type { ExtensionContext } from '../vendor-types.js';
import { HTTP_FORBIDDEN, HTTP_UNAUTHORIZED } from '../shared/http-status.ts';

/**
 * How to reach the user's own server.
 */
export interface ImmichServerSettings {
    // The server's address without a trailing slash, e.g. "https://immich.example.com".
    url: string;
    apiKey: string;
}

export interface ImmichStatistics {
    photoCount: number;
    videoCount: number;
    photoBytes: number;
    videoBytes: number;
    // Photos and videos together.
    totalBytes: number;
    // Every user of the server, in Immich's own order.
    users: ImmichUserUsage[];
}

export interface ImmichUserUsage {
    name: string;
    photoCount: number;
    videoCount: number;
    // The user's photos and videos together.
    totalBytes: number;
}

/**
 * The parts of Immich's /api/server/statistics answer the statistics are read from.
 */
export interface ImmichServerStatistics {
    photos: number;
    videos: number;
    // In bytes, as the two below.
    usage: number;
    usagePhotos: number;
    usageVideos: number;
    usageByUser: ImmichServerUserUsage[];
}

/**
 * The parts of one user's entry in that answer the statistics are read from.
 */
export interface ImmichServerUserUsage {
    userName: string;
    photos: number;
    videos: number;
    // In bytes.
    usage: number;
}

const IMMICH_STATISTICS_PATH = '/api/server/statistics';

/**
 * The server's statistics. Throws when the server can't be reached or refuses the request.
 */
export async function fetchStatistics(
    server: ImmichServerSettings,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<ImmichStatistics> {
    const response = await context.fetch(
        `${server.url}${IMMICH_STATISTICS_PATH}`,
        {
            headers: { 'x-api-key': server.apiKey, Accept: 'application/json' },
            signal,
        },
    );

    if (response.status === HTTP_UNAUTHORIZED) {
        throw new Error('Immich refused the API key');
    }

    // Immich only gives its statistics to admins, and to keys that are allowed to read them.
    if (response.status === HTTP_FORBIDDEN) {
        throw new Error(
            'The API key needs to be an admin\'s, with the "server.statistics" permission',
        );
    }

    if (!response.ok) {
        throw new Error(`Immich responded with ${response.status}`);
    }

    return toImmichStatistics(
        (await response.json()) as ImmichServerStatistics,
    );
}

export function toImmichStatistics(
    statistics: ImmichServerStatistics,
): ImmichStatistics {
    return {
        photoCount: statistics.photos,
        videoCount: statistics.videos,
        photoBytes: statistics.usagePhotos,
        videoBytes: statistics.usageVideos,
        totalBytes: statistics.usage,
        users: statistics.usageByUser.map(toImmichUserUsage),
    };
}

function toImmichUserUsage(userUsage: ImmichServerUserUsage): ImmichUserUsage {
    return {
        name: userUsage.userName,
        photoCount: userUsage.photos,
        videoCount: userUsage.videos,
        totalBytes: userUsage.usage,
    };
}
