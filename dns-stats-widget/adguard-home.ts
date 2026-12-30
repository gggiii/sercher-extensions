/**
 * AdGuard Home's stats, from its control API.
 */

import type { ExtensionContext } from '../vendor-types.js';
import { HTTP_FORBIDDEN, HTTP_UNAUTHORIZED } from '../shared/http-status.ts';
import type {
    DnsServerSettings,
    DnsService,
    DnsStats,
    DomainCount,
    HistoryEntry,
    HistoryUnit,
} from './dns-service.ts';

/**
 * The parts of AdGuard Home's /control/stats answer the stats are read from.
 */
export interface AdGuardHomeStats {
    time_units: 'hours' | 'days';
    num_dns_queries: number;
    num_blocked_filtering: number;
    // In seconds.
    avg_processing_time: number;
    // Each entry holds a single domain and its count, e.g. { "ads.example.com": 42 }.
    top_blocked_domains: Record<string, number>[];
    // One count per time unit, oldest first, ending with the current one.
    dns_queries: number[];
    blocked_filtering: number[];
}

/**
 * The part of AdGuard Home's /control/status answer the stats are read from.
 */
export interface AdGuardHomeStatus {
    protection_enabled: boolean;
}

const ADGUARD_HOME_STATS_PATH = '/control/stats';
const ADGUARD_HOME_STATUS_PATH = '/control/status';
const ADGUARD_HOME_HISTORY_UNITS: Record<
    AdGuardHomeStats['time_units'],
    HistoryUnit
> = {
    hours: 'hour',
    days: 'day',
};
const HOUR_MS = 60 * 60 * 1000;
const HISTORY_UNIT_MS: Record<HistoryUnit, number> = {
    hour: HOUR_MS,
    day: 24 * HOUR_MS,
};

async function fetchAdGuardHomeStats(
    server: DnsServerSettings,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<DnsStats> {
    const [stats, status] = await Promise.all([
        fetchAdGuardHomeJson<AdGuardHomeStats>(
            ADGUARD_HOME_STATS_PATH,
            server,
            signal,
            context,
        ),
        fetchAdGuardHomeJson<AdGuardHomeStatus>(
            ADGUARD_HOME_STATUS_PATH,
            server,
            signal,
            context,
        ),
    ]);

    return toDnsStats(stats, status, Date.now());
}

async function fetchAdGuardHomeJson<T>(
    path: string,
    server: DnsServerSettings,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<T> {
    const response = await context.fetch(`${server.url}${path}`, {
        headers: authorizationHeaders(server),
        signal,
    });

    if (
        response.status === HTTP_UNAUTHORIZED ||
        response.status === HTTP_FORBIDDEN
    ) {
        throw new Error('AdGuard Home refused the username or password');
    }

    if (!response.ok) {
        throw new Error(
            `AdGuard Home responded with ${response.status} for ${path}`,
        );
    }

    return (await response.json()) as T;
}

/**
 * Basic auth, which AdGuard Home's API takes in place of its login cookie. None without a username.
 */
function authorizationHeaders({
    username,
    password,
}: DnsServerSettings): Record<string, string> {
    if (!username) return {};

    return { Authorization: `Basic ${toBase64(`${username}:${password}`)}` };
}

export function toDnsStats(
    stats: AdGuardHomeStats,
    status: AdGuardHomeStatus,
    now: number,
): DnsStats {
    const historyUnit = ADGUARD_HOME_HISTORY_UNITS[stats.time_units];

    return {
        protectionEnabled: status.protection_enabled,
        totalQueries: stats.num_dns_queries,
        blockedQueries: stats.num_blocked_filtering,
        averageResponseMs: stats.avg_processing_time * 1000,
        topBlockedDomains: stats.top_blocked_domains.flatMap(toDomainCounts),
        history: toHistory(stats, historyUnit, now),
        historyUnit,
    };
}

/**
 * AdGuard Home's counts with when each unit started, counted back from the current one.
 */
function toHistory(
    stats: AdGuardHomeStats,
    historyUnit: HistoryUnit,
    now: number,
): HistoryEntry[] {
    const unitMs = HISTORY_UNIT_MS[historyUnit];
    // Hours start on the hour. Days aren't floored, as AdGuard Home's midnight is its own zone's,
    // and a day back from now names the right date in any zone.
    const currentUnitStart =
        historyUnit === 'hour' ? now - (now % unitMs) : now;
    const lastIndex = stats.dns_queries.length - 1;

    return stats.dns_queries.map((totalQueries, index) => ({
        startsAt: new Date(
            currentUnitStart - (lastIndex - index) * unitMs,
        ).toISOString(),
        totalQueries,
        blockedQueries: stats.blocked_filtering[index] ?? 0,
    }));
}

function toDomainCounts(entry: Record<string, number>): DomainCount[] {
    return Object.entries(entry).map(([domain, count]) => ({ domain, count }));
}

/**
 * Base64 of the text's UTF-8 bytes, as btoa alone fails on characters past Latin-1.
 */
function toBase64(text: string): string {
    const bytes = new TextEncoder().encode(text);

    return btoa(String.fromCharCode(...bytes));
}

export const adGuardHome: DnsService = {
    name: 'AdGuard Home',
    fetchStats: fetchAdGuardHomeStats,
};
