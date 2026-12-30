/**
 * An Immich server's stats for dashboards and a search page's home: how many photos and videos it holds,
 * the storage they take, and the users who take the most of it.
 *
 * - render shows the panel at once, so a slow server never holds up the page. stream fills it in.
 */

import { Eta } from 'eta';
import type {
    ExtensionContext,
    SearchLocale,
    DashboardWidgetExtension,
    DashboardWidgetRequest,
} from '../vendor-types.js';
import { toLanguageTag } from '../shared/language-tag.ts';
import { readText } from '../shared/read-text.ts';
import {
    fetchStatistics,
    type ImmichServerSettings,
    type ImmichStatistics,
    type ImmichUserUsage,
} from './statistics.ts';

interface ImmichStatsSettings {
    server: ImmichServerSettings;
    openInNewTab: boolean;
}

interface ByteSize {
    // "84.2", in the locale's digits.
    amount: string;
    // "GiB".
    unit: string;
}

// Keeps statistics apart by server. Bumped when ImmichStatistics changes.
const IMMICH_STATISTICS_CACHE_PREFIX = 'statistics:v1:';
// Long enough that reloading a dashboard doesn't hit the server, which counts every asset for each answer.
const IMMICH_STATISTICS_CACHE_TTL_MS = 5 * 60 * 1000;
const NO_SERVER_MESSAGE =
    'No server yet. Set "url" to your Immich, e.g. https://immich.example.com, and its "api_key".';
// Binary units, as Immich's own pages show them.
const BYTE_UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];
const BYTES_PER_UNIT_STEP = 1024;
// From here on a decimal no longer says much, and the amount stays short enough for a narrow card.
const SMALLEST_AMOUNT_WITHOUT_DECIMAL = 100;
const TOP_USERS_SHOWN = 3;
// The share bars next to the top users, in SVG units that match their size in CSS pixels.
const SHARE_BAR_WIDTH = 64;
const SHARE_BAR_HEIGHT = 4;

const eta = new Eta({ views: `${import.meta.dirname}/views`, cache: true });

export default {
    type: 'dashboard-widget',
    id: 'immich-stats',
    name: 'Immich Stats',
    render,
    stream,
} satisfies DashboardWidgetExtension;

function render(
    _request: DashboardWidgetRequest,
    context: ExtensionContext,
): Promise<string> {
    const { server } = readSettings(context);

    return Promise.resolve(
        isConfigured(server)
            ? eta.render('shell', {})
            : renderMessage(NO_SERVER_MESSAGE),
    );
}

async function* stream(
    request: DashboardWidgetRequest,
    context: ExtensionContext,
): AsyncGenerator<string> {
    const settings = readSettings(context);

    if (!isConfigured(settings.server)) return;

    try {
        const statistics = await lookUpStatistics(
            settings.server,
            request.signal,
            context,
        );

        yield renderStatistics(settings, statistics, request.locale);
    } catch (error) {
        yield renderMessage(unavailableMessage(error));
    }
}

function readSettings(context: ExtensionContext): ImmichStatsSettings {
    const { url, api_key, open_in_new_tab } = context.settings;

    return {
        server: {
            url: readText(url).replace(/\/+$/, ''),
            apiKey: readText(api_key),
        },
        openInNewTab: open_in_new_tab === true,
    };
}

function isConfigured(server: ImmichServerSettings): boolean {
    return Boolean(server.url && server.apiKey);
}

/**
 * The server's statistics, cached for a few minutes. Failures aren't, so a server that was down is asked again next time.
 */
async function lookUpStatistics(
    server: ImmichServerSettings,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<ImmichStatistics> {
    const key = `${IMMICH_STATISTICS_CACHE_PREFIX}${server.url}`;
    const cached = await context.cache.get<ImmichStatistics>(key);

    if (cached) return cached;

    const statistics = await fetchStatistics(server, signal, context);

    await context.cache.set(key, statistics, IMMICH_STATISTICS_CACHE_TTL_MS);

    return statistics;
}

function renderStatistics(
    { server, openInNewTab }: ImmichStatsSettings,
    statistics: ImmichStatistics,
    locale: SearchLocale,
): string {
    const languageTag = toLanguageTag(locale) || undefined;
    const countFormat = new Intl.NumberFormat(languageTag);

    return eta.render('immich-stats', {
        serverUrl: server.url,
        openInNewTab,
        photoCount: countFormat.format(statistics.photoCount),
        photoSize: formatBytes(statistics.photoBytes, languageTag),
        videoCount: countFormat.format(statistics.videoCount),
        videoSize: formatBytes(statistics.videoBytes, languageTag),
        totalSize: formatBytes(statistics.totalBytes, languageTag),
        userCount: formatUserCount(statistics.users.length, countFormat),
        topUsers: topUsersByStorage(statistics.users).map((userUsage) =>
            toUserView(
                userUsage,
                statistics.totalBytes,
                countFormat,
                languageTag,
            ),
        ),
    });
}

/**
 * The users taking the most storage, the largest first.
 */
function topUsersByStorage(users: ImmichUserUsage[]): ImmichUserUsage[] {
    return users
        .toSorted((first, second) => second.totalBytes - first.totalBytes)
        .slice(0, TOP_USERS_SHOWN);
}

/**
 * The user's name, storage and share of the server's storage, with the counts for hovering the row.
 */
function toUserView(
    userUsage: ImmichUserUsage,
    serverTotalBytes: number,
    countFormat: Intl.NumberFormat,
    languageTag: string | undefined,
) {
    const shareOfStorage = share(userUsage.totalBytes, serverTotalBytes);
    const filledWidth = shareOfStorage * SHARE_BAR_WIDTH;

    return {
        name: userUsage.name,
        counts: `${countFormat.format(userUsage.photoCount)} photos, ${countFormat.format(userUsage.videoCount)} videos`,
        size: formatBytes(userUsage.totalBytes, languageTag),
        share: formatShare(shareOfStorage, languageTag),
        shareBarWidth: SHARE_BAR_WIDTH,
        // At least a dot, so a small share still shows.
        shareBarFilledWidth:
            Math.round(Math.max(filledWidth, SHARE_BAR_HEIGHT) * 100) / 100,
        shareBarHeight: SHARE_BAR_HEIGHT,
    };
}

function renderMessage(message: string): string {
    return eta.render('message', { message });
}

function unavailableMessage(error: unknown): string {
    const reason = error instanceof Error ? error.message : String(error);

    return `Couldn't load the stats from Immich. ${reason}.`;
}

/**
 * 90409707110 bytes as "84.2" and "GiB", in the largest unit that keeps the amount at 1 or more.
 */
export function formatBytes(
    bytes: number,
    languageTag: string | undefined,
): ByteSize {
    const largestUnitIndex = BYTE_UNITS.length - 1;
    const unitIndex = Math.min(
        largestUnitIndex,
        Math.max(0, unitStepsIn(bytes)),
    );
    const amount = bytes / BYTES_PER_UNIT_STEP ** unitIndex;
    const fractionDigits = amount < SMALLEST_AMOUNT_WITHOUT_DECIMAL ? 1 : 0;

    return {
        amount: new Intl.NumberFormat(languageTag, {
            maximumFractionDigits: fractionDigits,
        }).format(amount),
        unit: BYTE_UNITS[unitIndex],
    };
}

/**
 * How many times the bytes can be divided by 1024 and stay at 1 or more: 0 for bytes, 3 for gibibytes.
 */
function unitStepsIn(bytes: number): number {
    if (bytes < 1) return 0;

    return Math.floor(Math.log(bytes) / Math.log(BYTES_PER_UNIT_STEP));
}

/**
 * "1 user" or "3 users".
 */
function formatUserCount(
    userCount: number,
    countFormat: Intl.NumberFormat,
): string {
    const noun = userCount === 1 ? 'user' : 'users';

    return `${countFormat.format(userCount)} ${noun}`;
}

/**
 * The part's share of the whole, or 0 when the whole is still 0.
 */
function share(part: number, whole: number): number {
    return whole > 0 ? part / whole : 0;
}

/**
 * "66%".
 */
function formatShare(value: number, languageTag: string | undefined): string {
    return new Intl.NumberFormat(languageTag, {
        style: 'percent',
        maximumFractionDigits: 0,
    }).format(value);
}
