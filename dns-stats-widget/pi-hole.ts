/**
 * Pi-hole's stats, from the REST API it has since version 6. A password signs in for a session,
 * which is kept and reused, as Pi-hole only allows a few at a time.
 */

import { createHash } from 'node:crypto';
import type { ExtensionContext } from '../vendor-types.js';
import {
    HTTP_BAD_REQUEST,
    HTTP_FORBIDDEN,
    HTTP_TOO_MANY_REQUESTS,
    HTTP_UNAUTHORIZED,
} from '../shared/http-status.ts';
import type {
    DnsServerSettings,
    DnsService,
    DnsStats,
    HistoryEntry,
} from './dns-service.ts';

interface PiHoleSession {
    // Null when the Pi-hole has no password.
    sid: string | null;
    // In seconds.
    validity: number;
}

/**
 * The parts of Pi-hole's /api/stats/summary answer the stats are read from.
 */
export interface PiHoleSummary {
    queries: { total: number; blocked: number };
}

/**
 * The parts of Pi-hole's /api/stats/upstreams answer the stats are read from.
 */
export interface PiHoleUpstreams {
    // The cache and the blocklist are listed as upstreams too, with a response time of 0.
    upstreams: {
        count: number;
        // The average, in seconds.
        statistics: { response: number };
    }[];
}

export interface PiHoleTopDomains {
    // Most queried first.
    domains: { domain: string; count: number }[];
}

export interface PiHoleHistory {
    // One slot per ten minutes, oldest first. The timestamps are in seconds.
    history: { timestamp: number; total: number; blocked: number }[];
}

export interface PiHoleBlocking {
    blocking: 'enabled' | 'disabled' | 'failed' | 'unknown';
}

export interface PiHoleAnswers {
    summary: PiHoleSummary;
    upstreams: PiHoleUpstreams;
    topBlockedDomains: PiHoleTopDomains;
    history: PiHoleHistory;
    blocking: PiHoleBlocking;
}

const PI_HOLE_AUTH_PATH = '/api/auth';
const PI_HOLE_SESSION_CACHE_PREFIX = 'pi-hole-session:v1:';
const HOUR_MS = 60 * 60 * 1000;
// Pi-hole's history reaches back a little past the 24 hours its totals cover.
const HISTORY_HOURS = 24;

async function fetchPiHoleStats(
    settings: DnsServerSettings,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<DnsStats> {
    // The API sits next to the /admin pages, whose address is the one people copy.
    const server = { ...settings, url: settings.url.replace(/\/admin$/, '') };
    const sessionId = await findSessionId(server, signal, context);
    const fetchJson = <T>(path: string) =>
        fetchPiHoleJson<T>(path, server, sessionId, signal, context);

    const [summary, upstreams, topBlockedDomains, history, blocking] =
        await Promise.all([
            fetchJson<PiHoleSummary>('/api/stats/summary'),
            fetchJson<PiHoleUpstreams>('/api/stats/upstreams'),
            fetchJson<PiHoleTopDomains>('/api/stats/top_domains?blocked=true'),
            fetchJson<PiHoleHistory>('/api/history'),
            fetchJson<PiHoleBlocking>('/api/dns/blocking'),
        ]);

    return toDnsStats({
        summary,
        upstreams,
        topBlockedDomains,
        history,
        blocking,
    });
}

/**
 * The kept session while Pi-hole still accepts it, or else a new one. Empty for a Pi-hole without a password.
 */
async function findSessionId(
    server: DnsServerSettings,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<string> {
    if (!server.password) return '';

    const cacheKey = sessionCacheKey(server);
    const cachedSessionId = await context.cache.get<string>(cacheKey);
    const extendedSession = cachedSessionId
        ? await extendSession(server, cachedSessionId, signal, context)
        : undefined;
    const session = extendedSession ?? (await signIn(server, signal, context));

    if (!session.sid) return '';

    await context.cache.set(cacheKey, session.sid, session.validity * 1000);

    return session.sid;
}

/**
 * Holds a hash of the password, so a changed one has to sign in instead of reusing the old one's session.
 */
function sessionCacheKey({ url, password }: DnsServerSettings): string {
    const passwordHash = createHash('sha256').update(password).digest('hex');

    return `${PI_HOLE_SESSION_CACHE_PREFIX}${url}:${passwordHash}`;
}

/**
 * The session with its new lifetime, as Pi-hole extends one whenever it's used, or undefined once it has ended.
 */
async function extendSession(
    server: DnsServerSettings,
    sessionId: string,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<PiHoleSession | undefined> {
    const response = await context.fetch(`${server.url}${PI_HOLE_AUTH_PATH}`, {
        headers: sessionHeaders(sessionId),
        signal,
    });

    if (!response.ok) {
        await response.body?.cancel();

        return undefined;
    }

    return readSession(response);
}

async function signIn(
    server: DnsServerSettings,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<PiHoleSession> {
    const response = await context.fetch(`${server.url}${PI_HOLE_AUTH_PATH}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: server.password }),
        signal,
    });

    // The account's own password gets a 400 for the missing two-factor code
    if (response.status === HTTP_BAD_REQUEST)
        throw new Error(
            'Pi-hole has two-factor authentication on, so it needs an app password',
        );

    // A redirect turns the sign-in into a GET, which Pi-hole answers like a wrong password
    if (response.status === HTTP_UNAUTHORIZED)
        throw new Error(
            'Pi-hole refused the password. If it\'s right, check that "url" doesn\'t redirect, e.g. from http to https',
        );

    if (response.status === HTTP_TOO_MANY_REQUESTS)
        throw new Error('Pi-hole has too many logins or open sessions');

    assertOk(response, PI_HOLE_AUTH_PATH);

    return readSession(response);
}

async function readSession(response: Response): Promise<PiHoleSession> {
    const { session } = (await response.json()) as { session: PiHoleSession };

    return session;
}

async function fetchPiHoleJson<T>(
    path: string,
    server: DnsServerSettings,
    sessionId: string,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<T> {
    const response = await context.fetch(`${server.url}${path}`, {
        headers: sessionHeaders(sessionId),
        signal,
    });

    if (
        response.status === HTTP_UNAUTHORIZED ||
        response.status === HTTP_FORBIDDEN
    ) {
        throw new Error('Pi-hole needs a password');
    }

    assertOk(response, path);

    return (await response.json()) as T;
}

function sessionHeaders(sessionId: string): Record<string, string> {
    return sessionId ? { 'X-FTL-SID': sessionId } : {};
}

function assertOk(response: Response, path: string): void {
    if (response.ok) return;

    throw new Error(`Pi-hole responded with ${response.status} for ${path}`);
}

export function toDnsStats({
    summary,
    upstreams,
    topBlockedDomains,
    history,
    blocking,
}: PiHoleAnswers): DnsStats {
    return {
        protectionEnabled: blocking.blocking === 'enabled',
        totalQueries: summary.queries.total,
        blockedQueries: summary.queries.blocked,
        averageResponseMs: averageResponseMs(upstreams),
        topBlockedDomains: topBlockedDomains.domains.map(
            ({ domain, count }) => ({ domain, count }),
        ),
        history: toHourlyHistory(history),
        historyUnit: 'hour',
    };
}

/**
 * Pi-hole only has an average per upstream, so each counts by the queries it answered.
 */
function averageResponseMs({ upstreams }: PiHoleUpstreams): number {
    let queryCount = 0;
    let totalSeconds = 0;

    for (const { count, statistics } of upstreams) {
        queryCount += count;
        totalSeconds += count * statistics.response;
    }

    return queryCount > 0 ? (totalSeconds / queryCount) * 1000 : 0;
}

/**
 * The ten-minute slots summed by the hour they fall in, for the latest 24 hours.
 */
function toHourlyHistory({ history }: PiHoleHistory): HistoryEntry[] {
    const entriesByHour = new Map<number, HistoryEntry>();

    for (const { timestamp, total, blocked } of history) {
        const hour = Math.floor((timestamp * 1000) / HOUR_MS);
        const entry = entriesByHour.get(hour) ?? {
            startsAt: new Date(hour * HOUR_MS).toISOString(),
            totalQueries: 0,
            blockedQueries: 0,
        };

        entry.totalQueries += total;
        entry.blockedQueries += blocked;
        entriesByHour.set(hour, entry);
    }

    return [...entriesByHour.values()].slice(-HISTORY_HOURS);
}

export const piHole: DnsService = {
    name: 'Pi-hole',
    fetchStats: fetchPiHoleStats,
};
