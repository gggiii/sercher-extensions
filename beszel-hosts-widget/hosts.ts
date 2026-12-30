/**
 * The hosts a Beszel hub monitors. The hub is a PocketBase app, so a user signs in for a token
 * and then lists the systems they can see.
 */

import type { ExtensionContext } from '../vendor-types.js';
import {
    HTTP_BAD_REQUEST,
    HTTP_FORBIDDEN,
    HTTP_UNAUTHORIZED,
} from '../shared/http-status.ts';

export interface BeszelAccount {
    // The hub's address, without a trailing slash.
    url: string;
    email: string;
    password: string;
}

export type HostStatus = 'up' | 'down' | 'paused' | 'pending';

export interface BeszelHost {
    id: string;
    name: string;
    // The address the hub reaches the agent at.
    address: string;
    status: HostStatus;
    cpuPercent: number;
    memoryPercent: number;
    diskPercent: number;
    uptimeSeconds: number;
    // Undefined when the agent reports no sensors.
    temperatureCelsius?: number;
    agentVersion: string;
    // When the hub last changed the record, which for a stopped host is about when it was last seen.
    updatedAt: Date;
}

// The parts of a systems record that are shown. Beszel keeps the latest stats under short keys in info.
interface SystemRecord {
    id: string;
    name: string;
    host: string;
    status: string;
    // "2026-12-15 10:00:00.123Z", PocketBase's own format.
    updated: string;
    info?: {
        cpu?: number;
        mp?: number;
        dp?: number;
        u?: number;
        dt?: number;
        v?: string;
    };
}

// Well under PocketBase's default token lifetime, so a cached token is rarely turned down.
const TOKEN_CACHE_TTL_MS = 30 * 60 * 1000;
const TOKEN_CACHE_KEY_PREFIX = 'v1:token:';
const MAX_HOSTS = 200;
const HOST_STATUSES: HostStatus[] = ['up', 'down', 'paused', 'pending'];
const UNAUTHORIZED_STATUSES = new Set([HTTP_UNAUTHORIZED, HTTP_FORBIDDEN]);

/**
 * Every host the account can see, by name. The stats are never cached, so each render is current.
 */
export async function fetchHosts(
    account: BeszelAccount,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<BeszelHost[]> {
    const tokenCacheKey =
        TOKEN_CACHE_KEY_PREFIX + `${account.url} ${account.email}`;
    const cachedToken = await context.cache.get<string>(tokenCacheKey);

    if (cachedToken) {
        const response = await requestSystems(
            account,
            cachedToken,
            signal,
            context,
        );

        if (!UNAUTHORIZED_STATUSES.has(response.status))
            return readHosts(response);

        // Expired or revoked early, e.g. after a password change, so it signs in again once
        await response.body?.cancel();
    }

    const token = await signIn(account, signal, context);

    await context.cache.set(tokenCacheKey, token, TOKEN_CACHE_TTL_MS);

    return readHosts(await requestSystems(account, token, signal, context));
}

async function signIn(
    account: BeszelAccount,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<string> {
    const response = await context.fetch(
        `${account.url}/api/collections/users/auth-with-password`,
        {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                identity: account.email,
                password: account.password,
            }),
            signal,
        },
    );

    // PocketBase answers a wrong email or password with 400
    if (response.status === HTTP_BAD_REQUEST)
        throw new Error("Beszel didn't accept the email and password");
    if (!response.ok)
        throw new Error(`Beszel responded with ${response.status}`);

    const { token } = (await response.json()) as { token?: string };

    if (!token) throw new Error("Beszel didn't return a token");

    return token;
}

function requestSystems(
    account: BeszelAccount,
    token: string,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<Response> {
    const url = new URL(`${account.url}/api/collections/systems/records`);

    url.searchParams.set('perPage', String(MAX_HOSTS));
    url.searchParams.set('sort', 'name');
    url.searchParams.set('fields', 'id,name,host,status,updated,info');

    return context.fetch(url, { headers: { Authorization: token }, signal });
}

async function readHosts(response: Response): Promise<BeszelHost[]> {
    if (!response.ok)
        throw new Error(`Beszel responded with ${response.status}`);

    const { items } = (await response.json()) as { items?: SystemRecord[] };

    return (items ?? []).map(toHost);
}

function toHost(record: SystemRecord): BeszelHost {
    const info = record.info ?? {};

    return {
        id: record.id,
        name: record.name,
        address: record.host,
        status: toHostStatus(record.status),
        cpuPercent: info.cpu ?? 0,
        memoryPercent: info.mp ?? 0,
        diskPercent: info.dp ?? 0,
        uptimeSeconds: info.u ?? 0,
        temperatureCelsius: info.dt || undefined,
        agentVersion: info.v ?? '',
        updatedAt: new Date(record.updated.replace(' ', 'T')),
    };
}

// A status from a newer Beszel that isn't known here reads as pending, which shows no stats.
function toHostStatus(status: string): HostStatus {
    return (
        HOST_STATUSES.find((knownStatus) => knownStatus === status) ?? 'pending'
    );
}
