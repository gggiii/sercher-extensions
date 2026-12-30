/**
 * The hosts a Beszel hub monitors, for dashboards: whether each is up, its CPU, memory and disk use, and its uptime.
 *
 * - render shows the panel at once, so a slow hub never holds up the page.
 * - stream fills it in with the hosts.
 */

import { Eta } from 'eta';
import type {
    ExtensionContext,
    DashboardWidgetExtension,
    DashboardWidgetRequest,
} from '../vendor-types.js';
import {
    type BeszelAccount,
    type BeszelHost,
    fetchHosts,
    type HostStatus,
} from './hosts.ts';

// One of the pictures in views/host-icon.eta.
type HostIcon = 'server' | 'drive' | 'monitor' | 'chip' | 'cloud';

type UsageLevel = 'normal' | 'warning' | 'critical';

const WARNING_USAGE_PERCENT = 70;
const CRITICAL_USAGE_PERCENT = 90;
const STATUS_LABELS: Record<HostStatus, string> = {
    up: 'Up',
    down: 'Down',
    paused: 'Paused',
    pending: 'Pending',
};
// Beszel doesn't say what a host is, so its name picks the icon. The first match wins, and a server is the rest.
const HOST_ICON_PATTERNS: [HostIcon, RegExp][] = [
    ['drive', /\bnas\b|truenas|unraid|synology|storage/i],
    ['chip', /\bpi\b|raspberry|\brpi/i],
    ['cloud', /\bvps|cloud|hetzner|droplet|\baws\b|\bec2\b/i],
    ['monitor', /media|desktop|workstation|laptop|\bpc\b|plex|jellyfin/i],
];
const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 60 * SECONDS_PER_MINUTE;
const SECONDS_PER_DAY = 24 * SECONDS_PER_HOUR;
const NOT_CONFIGURED_MESSAGE =
    'No server yet. Set "url" to your Beszel, e.g. https://beszel.example.com, and its "email" and "password".';

const eta = new Eta({ views: `${import.meta.dirname}/views`, cache: true });

interface BeszelHostsSettings {
    // Undefined while any part of it is missing.
    account: BeszelAccount | undefined;
    openInNewTab: boolean;
}

interface UsageView {
    label: string;
    // False for a stopped host, which shows a dash instead.
    hasValue: boolean;
    // "42%".
    text: string;
    // The bar's width, between 0 and 100.
    barPercent: number;
    level: UsageLevel;
}

export default {
    type: 'dashboard-widget',
    id: 'beszel-hosts',
    name: 'Beszel Hosts',
    render,
    stream,
} satisfies DashboardWidgetExtension;

function render(
    _request: DashboardWidgetRequest,
    context: ExtensionContext,
): Promise<string> {
    const { account, openInNewTab } = readSettings(context);

    if (!account)
        return Promise.resolve(
            eta.render('message', {
                hubUrl: '',
                openInNewTab,
                message: NOT_CONFIGURED_MESSAGE,
            }),
        );

    return Promise.resolve(
        eta.render('shell', { hubUrl: account.url, openInNewTab }),
    );
}

async function* stream(
    request: DashboardWidgetRequest,
    context: ExtensionContext,
): AsyncGenerator<string> {
    const { account, openInNewTab } = readSettings(context);

    if (!account) return;

    try {
        const hosts = await fetchHosts(account, request.signal, context);

        yield renderHosts(hosts, account.url, openInNewTab, new Date());
    } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);

        yield eta.render('message', {
            hubUrl: account.url,
            openInNewTab,
            message: `Couldn't load the hosts. ${reason}.`,
        });
    }
}

function readSettings(context: ExtensionContext): BeszelHostsSettings {
    return {
        account: readAccount(context),
        openInNewTab: context.settings.open_in_new_tab === true,
    };
}

/**
 * The account from the settings, or undefined while any part of it is missing.
 */
function readAccount(context: ExtensionContext): BeszelAccount | undefined {
    const url = String(context.settings.url ?? '')
        .trim()
        .replace(/\/+$/, '');
    const email = String(context.settings.email ?? '').trim();
    const password = String(context.settings.password ?? '');

    if (!url || !email || !password) return undefined;

    return { url, email, password };
}

function renderHosts(
    hosts: BeszelHost[],
    hubUrl: string,
    openInNewTab: boolean,
    now: Date,
): string {
    const upCount = hosts.filter((host) => host.status === 'up').length;

    return eta.render('hosts', {
        hubUrl,
        openInNewTab,
        summary: `${upCount} of ${hosts.length} up`,
        hosts: hosts.map((host) => toHostView(host, now)),
    });
}

function toHostView(host: BeszelHost, now: Date) {
    const isUp = host.status === 'up';

    return {
        name: host.name,
        // Shown on hover, as there's no room for it
        title: [host.address, host.agentVersion && `agent ${host.agentVersion}`]
            .filter(Boolean)
            .join(', '),
        status: host.status,
        statusLabel: STATUS_LABELS[host.status],
        icon: pickHostIcon(host.name),
        detailParts: isUp
            ? describeRunningHost(host)
            : describeStoppedHost(host, now),
        // A stopped host's stats are from before it stopped, so they're left out
        usages: [
            toUsageView('CPU', isUp ? host.cpuPercent : undefined),
            toUsageView('Memory', isUp ? host.memoryPercent : undefined),
            toUsageView('Disk', isUp ? host.diskPercent : undefined),
        ],
    };
}

export function pickHostIcon(hostName: string): HostIcon {
    const match = HOST_ICON_PATTERNS.find(([, pattern]) =>
        pattern.test(hostName),
    );

    return match ? match[0] : 'server';
}

/**
 * ["up 38 d", "52 °C"], without the temperature when the agent has no sensors.
 */
function describeRunningHost(host: BeszelHost): string[] {
    const uptime = `up ${formatDuration(host.uptimeSeconds)}`;

    if (host.temperatureCelsius === undefined) return [uptime];

    return [uptime, `${Math.round(host.temperatureCelsius)} °C`];
}

/**
 * ["Down", "seen 14 min ago"], or just the status for a host that's paused or not yet seen.
 */
function describeStoppedHost(host: BeszelHost, now: Date): string[] {
    const statusLabel = STATUS_LABELS[host.status];

    if (host.status !== 'down' || Number.isNaN(host.updatedAt.getTime()))
        return [statusLabel];

    const secondsSinceSeen = Math.max(
        0,
        (now.getTime() - host.updatedAt.getTime()) / 1000,
    );

    return [statusLabel, `seen ${formatDuration(secondsSinceSeen)} ago`];
}

function toUsageView(label: string, percent: number | undefined): UsageView {
    if (percent === undefined) {
        return {
            label,
            hasValue: false,
            text: '',
            barPercent: 0,
            level: 'normal',
        };
    }

    const barPercent = Math.min(100, Math.max(0, percent));

    return {
        label,
        hasValue: true,
        text: `${Math.round(barPercent)}%`,
        barPercent: Math.round(barPercent * 10) / 10,
        level: usageLevelOf(barPercent),
    };
}

function usageLevelOf(percent: number): UsageLevel {
    if (percent >= CRITICAL_USAGE_PERCENT) return 'critical';
    if (percent >= WARNING_USAGE_PERCENT) return 'warning';

    return 'normal';
}

/**
 * "38 d", "5 h" or "12 min": only the largest unit, so a row's detail stays short.
 */
export function formatDuration(seconds: number): string {
    if (seconds >= SECONDS_PER_DAY)
        return `${Math.floor(seconds / SECONDS_PER_DAY)} d`;
    if (seconds >= SECONDS_PER_HOUR)
        return `${Math.floor(seconds / SECONDS_PER_HOUR)} h`;

    return `${Math.floor(seconds / SECONDS_PER_MINUTE)} min`;
}
