/**
 * What every DNS service the widget supports provides, so the widget renders them all the same way.
 */

import type { ExtensionContext } from '../vendor-types.js';

/**
 * How to reach the user's own server. A service that doesn't need a field ignores it.
 */
export interface DnsServerSettings {
    // The server's address without a trailing slash, e.g. "https://adguard.example.com".
    url: string;
    username: string;
    password: string;
}

export type HistoryUnit = 'hour' | 'day';

export interface DnsStats {
    // Whether the server is blocking at all right now.
    protectionEnabled: boolean;
    totalQueries: number;
    blockedQueries: number;
    averageResponseMs: number;
    // Most blocked first.
    topBlockedDomains: DomainCount[];
    // One entry per historyUnit over the whole period, oldest first. The last one is still running.
    history: HistoryEntry[];
    historyUnit: HistoryUnit;
}

export interface DomainCount {
    domain: string;
    count: number;
}

export interface HistoryEntry {
    // ISO 8601, e.g. "2026-12-15T14:00:00.000Z".
    startsAt: string;
    totalQueries: number;
    blockedQueries: number;
}

export interface DnsService {
    // Shown in the widget's header and its messages, e.g. "AdGuard Home".
    name: string;
    /**
     * The server's stats. Throws when the server can't be reached or refuses the request.
     */
    fetchStats(
        server: DnsServerSettings,
        signal: AbortSignal | undefined,
        context: ExtensionContext,
    ): Promise<DnsStats>;
}
