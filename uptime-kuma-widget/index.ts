/**
 * The monitors on an Uptime Kuma status page, for dashboards: whether each is up, and its 24 h
 * uptime over a chart of its latest checks.
 *
 * - render shows the panel at once, so a slow Uptime Kuma never holds up the page.
 * - stream fills it in with the monitors.
 */

import { Eta } from 'eta';
import type {
    ExtensionContext,
    DashboardWidgetExtension,
    DashboardWidgetRequest,
} from '../vendor-types.js';
import {
    chooseChartWindowSeconds,
    describeWindowStart,
    toHeartbeatBars,
} from './heartbeat-chart.ts';
import {
    fetchStatusPage,
    type Heartbeat,
    type Monitor,
    type MonitorGroup,
    type MonitorStatus,
    parseStatusPageUrl,
    type StatusPage,
    type StatusPageAddress,
} from './status-page.ts';

// One of the pictures in views/monitor-icon.eta.
type MonitorIcon = 'globe' | 'network' | 'container' | 'database' | 'pulse';

type UptimeLevel = 'normal' | 'warning' | 'critical';

const STATUS_LABELS: Record<MonitorStatus, string> = {
    up: 'Up',
    down: 'Down',
    pending: 'Pending',
    maintenance: 'Maintenance',
    unknown: 'No checks yet',
};
// Uptime Kuma's monitor types by what they check. A type not listed shows the pulse.
const MONITOR_ICONS_BY_TYPE: Record<string, MonitorIcon> = {
    http: 'globe',
    keyword: 'globe',
    'json-query': 'globe',
    'real-browser': 'globe',
    'grpc-keyword': 'globe',
    ping: 'network',
    port: 'network',
    dns: 'network',
    'tailscale-ping': 'network',
    docker: 'container',
    postgres: 'database',
    mysql: 'database',
    mongodb: 'database',
    redis: 'database',
    sqlserver: 'database',
};
// The detail under the name of a monitor that's up. A type not listed shows as Uptime Kuma names it.
const MONITOR_TYPE_LABELS: Record<string, string> = {
    http: 'HTTP',
    keyword: 'HTTP keyword',
    'json-query': 'HTTP JSON query',
    'real-browser': 'Browser',
    'grpc-keyword': 'gRPC keyword',
    ping: 'Ping',
    port: 'TCP port',
    dns: 'DNS',
    'tailscale-ping': 'Tailscale ping',
    docker: 'Docker',
    push: 'Push',
    group: 'Group',
    postgres: 'PostgreSQL',
    mysql: 'MySQL',
    mongodb: 'MongoDB',
    redis: 'Redis',
    sqlserver: 'SQL Server',
};
// Below these the uptime turns the warning and then the critical colour.
const WARNING_UPTIME_PERCENT = 99;
const CRITICAL_UPTIME_PERCENT = 95;
const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 60 * SECONDS_PER_MINUTE;
const SECONDS_PER_DAY = 24 * SECONDS_PER_HOUR;
const NOT_CONFIGURED_MESSAGE =
    'No status page yet. Set "status_page" to its URL, e.g. https://kuma.example.com/status/home.';

interface UptimeKumaSettings {
    // Undefined while the status page is missing or isn't one.
    address: StatusPageAddress | undefined;
    openInNewTab: boolean;
}

const eta = new Eta({ views: `${import.meta.dirname}/views`, cache: true });

export default {
    type: 'dashboard-widget',
    id: 'uptime-kuma',
    name: 'Uptime Kuma',
    render,
    stream,
} satisfies DashboardWidgetExtension;

function render(
    _request: DashboardWidgetRequest,
    context: ExtensionContext,
): Promise<string> {
    const { address, openInNewTab } = readSettings(context);

    if (!address)
        return Promise.resolve(
            eta.render('message', {
                pageUrl: '',
                openInNewTab,
                message: NOT_CONFIGURED_MESSAGE,
            }),
        );

    return Promise.resolve(
        eta.render('shell', { pageUrl: address.pageUrl, openInNewTab }),
    );
}

async function* stream(
    request: DashboardWidgetRequest,
    context: ExtensionContext,
): AsyncGenerator<string> {
    const { address, openInNewTab } = readSettings(context);

    if (!address) return;

    try {
        const statusPage = await fetchStatusPage(
            address,
            request.signal,
            context,
        );

        yield renderStatusPage(
            statusPage,
            address.pageUrl,
            openInNewTab,
            new Date(),
        );
    } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);

        yield eta.render('message', {
            pageUrl: address.pageUrl,
            openInNewTab,
            message: `Couldn't load the monitors. ${reason}.`,
        });
    }
}

function readSettings(context: ExtensionContext): UptimeKumaSettings {
    return {
        address: readAddress(context),
        openInNewTab: context.settings.open_in_new_tab === true,
    };
}

/**
 * The status page from the settings, or undefined while it's missing or isn't a status page's URL.
 */
function readAddress(context: ExtensionContext): StatusPageAddress | undefined {
    const statusPageUrl = String(context.settings.status_page ?? '').trim();

    return parseStatusPageUrl(statusPageUrl);
}

function renderStatusPage(
    statusPage: StatusPage,
    pageUrl: string,
    openInNewTab: boolean,
    now: Date,
): string {
    const groups = statusPage.groups.filter(
        (group) => group.monitors.length > 0,
    );
    const monitors = groups.flatMap((group) => group.monitors);
    const upCount = monitors.filter(
        (monitor) => currentStatusOf(monitor) === 'up',
    ).length;
    const chartWindowSeconds = chooseChartWindowSeconds(monitors, now);

    return eta.render('monitors', {
        pageUrl,
        openInNewTab,
        title: statusPage.title,
        summary: `${upCount} of ${monitors.length} up`,
        // One group's name only repeats the title, so names show once there are several
        showsGroupNames: groups.length > 1,
        chartStartLabel: describeWindowStart(chartWindowSeconds),
        groups: groups.map((group) =>
            toGroupView(group, chartWindowSeconds, now),
        ),
    });
}

function toGroupView(
    group: MonitorGroup,
    chartWindowSeconds: number,
    now: Date,
) {
    return {
        name: group.name,
        monitors: group.monitors.map((monitor) =>
            toMonitorView(monitor, chartWindowSeconds, now),
        ),
    };
}

function toMonitorView(
    monitor: Monitor,
    chartWindowSeconds: number,
    now: Date,
) {
    const status = currentStatusOf(monitor);
    const latestHeartbeat = monitor.heartbeats.at(-1);

    return {
        name: monitor.name,
        // Shown on hover, as there's no room for it. For a monitor that's down it says why.
        title: latestHeartbeat?.message ?? '',
        status,
        statusLabel: STATUS_LABELS[status],
        icon: pickMonitorIcon(monitor.type),
        detailParts: describeMonitor(monitor, status, now),
        uptime: toUptimeView(monitor.uptimeLastDay),
        heartbeatBars: toHeartbeatBars(
            monitor.heartbeats,
            chartWindowSeconds,
            now,
        ),
    };
}

function currentStatusOf(monitor: Monitor): MonitorStatus {
    return monitor.heartbeats.at(-1)?.status ?? 'unknown';
}

export function pickMonitorIcon(monitorType: string): MonitorIcon {
    return MONITOR_ICONS_BY_TYPE[monitorType] ?? 'pulse';
}

/**
 * ["HTTP"] for a monitor that's up, ["Down", "for 14 min"] for one that's down, or just the status.
 */
function describeMonitor(
    monitor: Monitor,
    status: MonitorStatus,
    now: Date,
): string[] {
    const statusLabel = STATUS_LABELS[status];

    if (status === 'up')
        return [
            MONITOR_TYPE_LABELS[monitor.type] ?? (monitor.type || statusLabel),
        ];
    if (status !== 'down') return [statusLabel];

    const downSince = findDownSince(monitor.heartbeats);

    if (!downSince || Number.isNaN(downSince.getTime())) return [statusLabel];

    const secondsDown = Math.max(
        0,
        (now.getTime() - downSince.getTime()) / 1000,
    );

    return [statusLabel, `for ${formatDuration(secondsDown)}`];
}

/**
 * When the latest run of down heartbeats began. It can be older than the oldest heartbeat the page
 * returns, so for a long outage this is a lower bound.
 */
function findDownSince(heartbeats: Heartbeat[]): Date | undefined {
    let downSince: Date | undefined;

    for (let index = heartbeats.length - 1; index >= 0; index--) {
        if (heartbeats[index].status !== 'down') break;

        downSince = heartbeats[index].time;
    }

    return downSince;
}

function toUptimeView(uptime: number | undefined) {
    if (uptime === undefined)
        return { hasValue: false, text: '', level: 'normal' };

    return {
        hasValue: true,
        text: formatUptime(uptime),
        level: uptimeLevelOf(Math.min(100, Math.max(0, uptime * 100))),
    };
}

function uptimeLevelOf(percent: number): UptimeLevel {
    if (percent < CRITICAL_UPTIME_PERCENT) return 'critical';
    if (percent < WARNING_UPTIME_PERCENT) return 'warning';

    return 'normal';
}

/**
 * "99.9%", rounded down so a monitor that missed a check never reads as 100%. Empty before the first check.
 */
export function formatUptime(uptime: number | undefined): string {
    if (uptime === undefined) return '';
    if (uptime >= 1) return '100%';

    return `${(Math.floor(Math.max(0, uptime) * 1000) / 10).toFixed(1)}%`;
}

/**
 * "3 d", "5 h" or "12 min": only the largest unit, so a row's detail stays short.
 */
export function formatDuration(seconds: number): string {
    if (seconds >= SECONDS_PER_DAY)
        return `${Math.floor(seconds / SECONDS_PER_DAY)} d`;
    if (seconds >= SECONDS_PER_HOUR)
        return `${Math.floor(seconds / SECONDS_PER_HOUR)} h`;

    return `${Math.floor(seconds / SECONDS_PER_MINUTE)} min`;
}
