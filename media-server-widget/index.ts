/**
 * A media server's next up, recently added or now playing items, for dashboards.
 *
 * - Each supported server lives in its own file and is picked by the "service" setting from MEDIA_SERVERS.
 * - Each mode is picked by the "mode" setting from MEDIA_MODES, which turns the server's items into rows.
 * - render shows the panel at once, so a slow server never holds up the page. stream fills it in.
 */

import { Eta } from 'eta';
import type {
    ExtensionContext,
    SearchLocale,
    DashboardWidgetExtension,
    DashboardWidgetRequest,
} from '../vendor-types.js';
import { jellyfin } from './jellyfin.ts';
import type { MediaItem, MediaServer, MediaServerSettings, PlaybackSession } from './media-server.ts';

type MediaServerId = keyof typeof MEDIA_SERVERS;
type MediaModeId = keyof typeof MEDIA_MODES;

// Posters for whole movies and shows, landscape stills for episodes and what's playing.
type ImageShape = 'poster' | 'landscape';

interface MediaServerWidgetSettings {
    serverId: MediaServerId;
    modeId: MediaModeId;
    itemCount: number;
    openInNewTab: boolean;
    server: MediaServerSettings;
}

interface MediaRow {
    title: string;
    url: string;
    // The mode's shape picks one, falling back to the other.
    posterUrl?: string;
    thumbnailUrl?: string;
    // Shown on one line under the title, e.g. ["S2 E5", "The Pilot"].
    detailParts: string[];
    // Ends the detail line, e.g. who's watching or when it was added. Empty for none.
    note: string;
    // Between 0 and 100, for a progress bar. Undefined for none.
    progressPercent?: number;
    // Shown on the picture beside the progress, e.g. "3 min left". Empty for none.
    timeLeft: string;
    isPaused: boolean;
}

interface HeaderView {
    title: string;
    // Empty before the server is set, which leaves the title unlinked.
    serverUrl: string;
    serviceName: string;
    openInNewTab: boolean;
}

interface MediaMode {
    label: string;
    imageShape: ImageShape;
    emptyMessage: string;
    fetchRows(
        service: MediaServer,
        settings: MediaServerWidgetSettings,
        request: DashboardWidgetRequest,
        context: ExtensionContext,
    ): Promise<MediaRow[]>;
}

const DEFAULT_MEDIA_SERVER_ID: MediaServerId = 'jellyfin';
const DEFAULT_MEDIA_MODE_ID: MediaModeId = 'next_up';
const DEFAULT_ITEM_COUNT = 6;
const MAX_ITEM_COUNT = 20;
const SECONDS_PER_MINUTE = 60;

const eta = new Eta({ views: `${import.meta.dirname}/views`, cache: true });

export default {
    type: 'dashboard-widget',
    id: 'media-server',
    name: 'Media Server',
    render,
    stream,
} satisfies DashboardWidgetExtension;

function render(_request: DashboardWidgetRequest, context: ExtensionContext): Promise<string> {
    const settings = readSettings(context);
    const service = MEDIA_SERVERS[settings.serverId];
    const mode = MEDIA_MODES[settings.modeId];
    const missingSettingMessage = describeMissingSetting(service, settings.server);

    if (missingSettingMessage) {
        return Promise.resolve(renderMessage(toHeaderView(mode, service, '', settings.openInNewTab), missingSettingMessage));
    }

    return Promise.resolve(eta.render('shell', { header: toHeaderView(mode, service, settings.server.url, settings.openInNewTab) }));
}

async function* stream(request: DashboardWidgetRequest, context: ExtensionContext): AsyncGenerator<string> {
    const settings = readSettings(context);
    const service = MEDIA_SERVERS[settings.serverId];
    const mode = MEDIA_MODES[settings.modeId];
    const header = toHeaderView(mode, service, settings.server.url, settings.openInNewTab);

    if (describeMissingSetting(service, settings.server)) return;

    try {
        const rows = await mode.fetchRows(service, settings, request, context);

        yield renderRows(mode, header, rows);
    } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);

        yield renderMessage(header, `Couldn't load the items from ${service.name}. ${reason}.`);
    }
}

function readSettings(context: ExtensionContext): MediaServerWidgetSettings {
    const { service, mode, item_count, url, api_key, username, open_in_new_tab } = context.settings;

    return {
        serverId: readKey(service, MEDIA_SERVERS, DEFAULT_MEDIA_SERVER_ID),
        modeId: readKey(mode, MEDIA_MODES, DEFAULT_MEDIA_MODE_ID),
        itemCount: readItemCount(item_count),
        openInNewTab: open_in_new_tab === true,
        server: {
            url: readText(url).replace(/\/+$/, ''),
            apiKey: readText(api_key),
            username: readText(username),
        },
    };
}

/**
 * The value when it names one of the record's keys, as a select setting's value does, or else the fallback.
 */
function readKey<Key extends string>(value: unknown, record: Record<Key, unknown>, fallback: Key): Key {
    const isKnownKey = typeof value === 'string' && Object.hasOwn(record, value);

    return isKnownKey ? (value as Key) : fallback;
}

function readItemCount(value: unknown): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) return DEFAULT_ITEM_COUNT;

    return Math.min(value, MAX_ITEM_COUNT);
}

function readText(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

/**
 * What to set before the widget can load anything, or an empty string once it's set up.
 */
function describeMissingSetting(service: MediaServer, server: MediaServerSettings): string {
    if (!server.url) {
        return `No server yet. Set "url" to your ${service.name}, e.g. https://media.example.com.`;
    }

    if (!server.apiKey) return `No API key yet. Create one in ${service.name}'s dashboard and set it as "api_key".`;

    return '';
}

function renderRows(mode: MediaMode, header: HeaderView, rows: MediaRow[]): string {
    if (rows.length === 0) return renderMessage(header, mode.emptyMessage);

    return eta.render('items', {
        header,
        imageShape: mode.imageShape,
        rows: rows.map((row) => ({
            ...row,
            detailParts: [...row.detailParts, row.note].filter(Boolean),
            imageUrl: pickImageUrl(row, mode.imageShape),
        })),
    });
}

function renderMessage(header: HeaderView, message: string): string {
    return eta.render('message', { header, message });
}

/**
 * The mode's name as the title, linking to the server once there is one, and the server's name beside it.
 */
function toHeaderView(
    mode: MediaMode,
    service: MediaServer,
    serverUrl: string,
    openInNewTab: boolean,
): HeaderView {
    return { title: mode.label, serverUrl, serviceName: service.name, openInNewTab };
}

function pickImageUrl({ posterUrl, thumbnailUrl }: MediaRow, imageShape: ImageShape): string | undefined {
    return imageShape === 'poster' ? (posterUrl ?? thumbnailUrl) : (thumbnailUrl ?? posterUrl);
}

async function fetchNextUpRows(
    service: MediaServer,
    { server, itemCount }: MediaServerWidgetSettings,
    { signal }: DashboardWidgetRequest,
    context: ExtensionContext,
): Promise<MediaRow[]> {
    const items = await service.fetchNextUp(server, itemCount, signal, context);

    return items.map((item) => ({
        ...toItemRow(item),
        progressPercent: toPercent(item.playedShare),
        timeLeft: describeTimeLeft(item.runtimeSeconds, item.playedShare),
    }));
}

async function fetchRecentlyAddedRows(
    service: MediaServer,
    { server, itemCount }: MediaServerWidgetSettings,
    { signal, locale }: DashboardWidgetRequest,
    context: ExtensionContext,
): Promise<MediaRow[]> {
    const items = await service.fetchRecentlyAdded(server, itemCount, signal, context);
    const now = Date.now();
    const relativeTimeFormat = new Intl.RelativeTimeFormat(toLanguageTag(locale) || undefined, { numeric: 'auto' });

    return items.map((item) => ({
        ...toItemRow(item),
        note: formatAddedAgo(item.addedAt ?? '', now, relativeTimeFormat),
    }));
}

async function fetchNowPlayingRows(
    service: MediaServer,
    { server, itemCount }: MediaServerWidgetSettings,
    { signal }: DashboardWidgetRequest,
    context: ExtensionContext,
): Promise<MediaRow[]> {
    const sessions = await service.fetchNowPlaying(server, itemCount, signal, context);

    return sessions.map((session) => ({
        ...toItemRow(session.item),
        note: describeViewer(session),
        progressPercent: toPercent(session.playedShare) ?? 0,
        timeLeft: describeTimeLeft(session.item.runtimeSeconds, session.playedShare),
        isPaused: session.isPaused,
    }));
}

/**
 * The row every mode starts from: the item's name, what it is, and its pictures.
 */
function toItemRow(item: MediaItem): MediaRow {
    return {
        ...describeItem(item),
        url: item.url,
        posterUrl: item.posterUrl,
        thumbnailUrl: item.thumbnailUrl,
        note: '',
        timeLeft: '',
        isPaused: false,
    };
}

/**
 * An episode under its show's name with "S2 E5" and its own name, a movie or show with its year, a song with its artist.
 */
export function describeItem(item: MediaItem): { title: string; detailParts: string[] } {
    switch (item.kind) {
        case 'episode':
            return {
                title: item.seriesName || item.title,
                detailParts: [formatEpisodeCode(item), item.title].filter(Boolean),
            };
        case 'season':
            return { title: item.seriesName || item.title, detailParts: [item.title] };
        case 'audio':
            return { title: item.title, detailParts: item.artistName ? [item.artistName] : [] };
        case 'movie':
        case 'series':
            return { title: item.title, detailParts: item.year ? [String(item.year)] : [] };
        default:
            return { title: item.title, detailParts: [] };
    }
}

/**
 * "S2 E5", "E5" for an episode outside a season, or empty when the server doesn't number it.
 */
export function formatEpisodeCode({ seasonNumber, episodeNumber }: MediaItem): string {
    if (episodeNumber === undefined) return '';
    if (seasonNumber === undefined) return `E${episodeNumber}`;

    return `S${seasonNumber} E${episodeNumber}`;
}

/**
 * "Alice on Living room TV", or just whichever of the two the server knows.
 */
function describeViewer({ userName, deviceName }: PlaybackSession): string {
    if (userName && deviceName) return `${userName} on ${deviceName}`;

    return userName || deviceName;
}

const RELATIVE_TIME_UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
    ['year', 365 * 24 * 60 * 60 * 1000],
    ['month', 30 * 24 * 60 * 60 * 1000],
    ['week', 7 * 24 * 60 * 60 * 1000],
    ['day', 24 * 60 * 60 * 1000],
    ['hour', 60 * 60 * 1000],
    ['minute', 60 * 1000],
];

/**
 * "3 days ago" in the largest unit that fits, as the server doesn't know the visitor's time zone for a date.
 */
export function formatAddedAgo(
    addedAt: string,
    now: number,
    relativeTimeFormat: Intl.RelativeTimeFormat,
): string {
    if (!addedAt) return '';

    // A date a little in the future, from a clock that's off, reads as just now.
    const elapsedMs = Math.max(0, now - new Date(addedAt).getTime());
    const unit = RELATIVE_TIME_UNITS.find(([, unitMs]) => elapsedMs >= unitMs);

    if (!unit) return relativeTimeFormat.format(0, 'minute');

    const [unitName, unitMs] = unit;

    return relativeTimeFormat.format(-Math.floor(elapsedMs / unitMs), unitName);
}

/**
 * "30 min left" for an item partway through, or empty when its length or progress isn't known.
 */
function describeTimeLeft(runtimeSeconds: number | undefined, playedShare: number | undefined): string {
    if (runtimeSeconds === undefined || playedShare === undefined) return '';

    const secondsLeft = runtimeSeconds * (1 - Math.min(1, Math.max(0, playedShare)));

    if (secondsLeft <= 0) return '';

    return `${formatDuration(secondsLeft)} left`;
}

/**
 * "1 h 20 min", "2 h" or "38 min", rounded up to the minute, so a few seconds still read as "1 min".
 */
export function formatDuration(seconds: number): string {
    const totalMinutes = Math.ceil(seconds / SECONDS_PER_MINUTE);
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;

    if (hours === 0) return `${minutes} min`;
    if (minutes === 0) return `${hours} h`;

    return `${hours} h ${minutes} min`;
}

/**
 * "de-AT", or "de" without a region. Empty without either.
 */
function toLanguageTag({ language, region }: SearchLocale): string {
    return [language, region].filter(Boolean).join('-');
}

function toPercent(share: number | undefined): number | undefined {
    if (share === undefined) return undefined;

    return Math.round(Math.min(1, Math.max(0, share)) * 1000) / 10;
}

// Keyed by the "service" setting's values in manifest.json.
const MEDIA_SERVERS = {
    jellyfin,
} satisfies Record<string, MediaServer>;

// Keyed by the "mode" setting's values in manifest.json.
const MEDIA_MODES = {
    next_up: {
        label: 'Next up',
        imageShape: 'landscape',
        emptyMessage: 'Nothing up next. Start watching a show and its next episode shows here.',
        fetchRows: fetchNextUpRows,
    },
    recently_added: {
        label: 'Recently added',
        imageShape: 'poster',
        emptyMessage: 'Nothing added yet.',
        fetchRows: fetchRecentlyAddedRows,
    },
    now_playing: {
        label: 'Now playing',
        imageShape: 'landscape',
        emptyMessage: 'Nothing is playing right now.',
        fetchRows: fetchNowPlayingRows,
    },
} satisfies Record<string, MediaMode>;
