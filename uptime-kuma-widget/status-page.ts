/**
 * The monitors on an Uptime Kuma status page. Status pages are public, so no sign-in is needed:
 * one request gives the page's groups and monitors, another their heartbeats and 24 h uptime.
 */

import type { ExtensionContext } from '../vendor-types.js';
import { HTTP_NOT_FOUND } from '../shared/http-status.ts';

export interface StatusPageAddress {
    // The status page as the user gave it, without a trailing slash, for linking to.
    pageUrl: string;
    // Where Uptime Kuma runs, without a trailing slash.
    kumaUrl: string;
    slug: string;
}

export type MonitorStatus =
    'up' | 'down' | 'pending' | 'maintenance' | 'unknown';

export interface Heartbeat {
    status: MonitorStatus;
    time: Date;
    // Undefined for checks that don't measure a response time, e.g. push monitors.
    pingMilliseconds?: number;
    message: string;
}

export interface Monitor {
    id: number;
    name: string;
    // Uptime Kuma's monitor type, e.g. "http", "ping" or "docker".
    type: string;
    // Oldest first, so the last one is the current status.
    heartbeats: Heartbeat[];
    // Between 0 and 1, or undefined before the monitor's first check.
    uptimeLastDay?: number;
}

export interface MonitorGroup {
    name: string;
    monitors: Monitor[];
}

export interface StatusPage {
    title: string;
    groups: MonitorGroup[];
}

// The parts of GET /api/status-page/:slug that are shown.
interface StatusPageResponse {
    config?: { title?: string };
    publicGroupList?: {
        name?: string;
        monitorList?: MonitorRecord[];
    }[];
}

interface MonitorRecord {
    id: number;
    name: string;
    type?: string;
}

// The parts of GET /api/status-page/heartbeat/:slug that are shown, keyed by monitor id.
interface HeartbeatResponse {
    heartbeatList?: Record<string, HeartbeatRecord[] | undefined>;
    // Keyed "<monitor id>_24" for the last 24 hours.
    uptimeList?: Record<string, number | undefined>;
}

interface HeartbeatRecord {
    status: number;
    // "2026-12-15 11:59:00.123", in UTC without saying so.
    time: string;
    ping?: number | null;
    msg?: string;
}

// Uptime Kuma's own numbers for a heartbeat's status.
const STATUS_BY_NUMBER: Record<number, MonitorStatus> = {
    0: 'down',
    1: 'up',
    2: 'pending',
    3: 'maintenance',
};
// The path Uptime Kuma serves a status page at, with anything before it kept for a reverse proxy's prefix.
const STATUS_PAGE_PATH_PATTERN = /^(.*)\/status\/([^/]+)\/?$/;

/**
 * The status page's address from "https://kuma.example.com/status/home", or undefined for a URL
 * that isn't one.
 */
export function parseStatusPageUrl(
    text: string,
): StatusPageAddress | undefined {
    if (!URL.canParse(text)) return undefined;

    const url = new URL(text);
    const match = STATUS_PAGE_PATH_PATTERN.exec(url.pathname);

    if (!match) return undefined;

    const [, pathPrefix, encodedSlug] = match;
    const slug = decodeSlug(encodedSlug);

    if (slug === undefined) return undefined;

    return {
        pageUrl: `${url.origin}${pathPrefix}/status/${encodedSlug}`,
        kumaUrl: `${url.origin}${pathPrefix}`,
        slug,
    };
}

/**
 * The slug without percent-encoding, or undefined when that's malformed, like "%zz".
 */
function decodeSlug(encodedSlug: string): string | undefined {
    try {
        return decodeURIComponent(encodedSlug);
    } catch {
        return undefined;
    }
}

/**
 * The page's monitors by group, in the page's order. Never cached, so each render is current.
 */
export async function fetchStatusPage(
    address: StatusPageAddress,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<StatusPage> {
    const slugInPath = encodeURIComponent(address.slug);
    const [page, heartbeats] = await Promise.all([
        fetchJson<StatusPageResponse>(
            `${address.kumaUrl}/api/status-page/${slugInPath}`,
            signal,
            context,
        ),
        fetchJson<HeartbeatResponse>(
            `${address.kumaUrl}/api/status-page/heartbeat/${slugInPath}`,
            signal,
            context,
        ),
    ]);

    return {
        title: page.config?.title ?? '',
        groups: (page.publicGroupList ?? []).map((group) => ({
            name: group.name ?? '',
            monitors: (group.monitorList ?? []).map((monitor) =>
                toMonitor(monitor, heartbeats),
            ),
        })),
    };
}

async function fetchJson<T>(
    url: string,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<T> {
    const response = await context.fetch(url, { signal });

    if (response.status === HTTP_NOT_FOUND)
        throw new Error('Uptime Kuma has no status page at that address');
    if (!response.ok)
        throw new Error(`Uptime Kuma responded with ${response.status}`);

    return (await response.json()) as T;
}

function toMonitor(
    monitor: MonitorRecord,
    heartbeats: HeartbeatResponse,
): Monitor {
    const records = heartbeats.heartbeatList?.[String(monitor.id)] ?? [];

    return {
        id: monitor.id,
        name: monitor.name,
        type: monitor.type ?? '',
        heartbeats: records.map(toHeartbeat),
        uptimeLastDay: heartbeats.uptimeList?.[`${monitor.id}_24`] ?? undefined,
    };
}

function toHeartbeat(record: HeartbeatRecord): Heartbeat {
    return {
        status: STATUS_BY_NUMBER[record.status] ?? 'unknown',
        time: parseKumaTime(record.time),
        pingMilliseconds: record.ping ?? undefined,
        message: record.msg ?? '',
    };
}

// Uptime Kuma writes UTC times without a zone, which Date would read as local time.
function parseKumaTime(time: string): Date {
    const isoTime = time.replace(' ', 'T');
    const hasZone = /(Z|[+-]\d{2}:?\d{2})$/.test(isoTime);

    return new Date(hasZone ? isoTime : `${isoTime}Z`);
}
