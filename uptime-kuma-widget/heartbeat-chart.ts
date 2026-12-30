/**
 * The heartbeat bars under each monitor's uptime. Every monitor shares one time window, so the bars
 * line up under a single "1 h ago … now" axis whatever each monitor's check interval is.
 */

import type { Heartbeat, Monitor, MonitorStatus } from './status-page.ts';

// 'empty' for a stretch of the window without a check.
export type HeartbeatBarStatus = MonitorStatus | 'empty';

export interface HeartbeatBarView {
    status: HeartbeatBarStatus;
    // Percentages of the chart's width, so it stretches with the column.
    x: number;
    width: number;
}

const BAR_COUNT = 30;
// The share of each bar's slot it fills, the rest being the gap to the next.
const BAR_FILL = 0.7;
// The status page returns at most this many heartbeats a monitor, so one with this many may have older ones.
const STATUS_PAGE_HEARTBEAT_LIMIT = 100;
const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 60 * SECONDS_PER_MINUTE;
// Round windows for the axis, shortest first. The longest one every monitor's heartbeats fill is used.
const WINDOW_CHOICES_SECONDS = [
    10,
    15,
    30,
    60,
    2 * 60,
    3 * 60,
    6 * 60,
    12 * 60,
    24 * 60,
].map((minutes) => minutes * SECONDS_PER_MINUTE);
// When a bar's slot holds several checks it shows the worst of them, so a short outage still shows.
const STATUS_SEVERITY: Record<HeartbeatBarStatus, number> = {
    empty: 0,
    unknown: 1,
    up: 2,
    maintenance: 3,
    pending: 4,
    down: 5,
};

/**
 * The longest round window that every monitor has heartbeats for all the way back. A monitor with
 * fewer heartbeats than the status page returns has no older ones, so it doesn't shorten the window.
 */
export function chooseChartWindowSeconds(
    monitors: Monitor[],
    now: Date,
): number {
    const coveredSeconds = monitors
        .filter(
            (monitor) =>
                monitor.heartbeats.length >= STATUS_PAGE_HEARTBEAT_LIMIT,
        )
        .map(
            (monitor) =>
                (now.getTime() - monitor.heartbeats[0].time.getTime()) / 1000,
        )
        .filter((seconds) => !Number.isNaN(seconds));
    const longestWindow =
        WINDOW_CHOICES_SECONDS[WINDOW_CHOICES_SECONDS.length - 1];

    if (coveredSeconds.length === 0) return longestWindow;

    const shortestCoverage = Math.min(...coveredSeconds);
    const fittingWindows = WINDOW_CHOICES_SECONDS.filter(
        (window) => window <= shortestCoverage,
    );

    return fittingWindows.at(-1) ?? WINDOW_CHOICES_SECONDS[0];
}

/**
 * The window split into equal slots, newest on the right, each showing the worst check in it.
 */
export function toHeartbeatBars(
    heartbeats: Heartbeat[],
    windowSeconds: number,
    now: Date,
): HeartbeatBarView[] {
    const slotStatuses = Array.from(
        { length: BAR_COUNT },
        (): HeartbeatBarStatus => 'empty',
    );
    const windowStart = now.getTime() - windowSeconds * 1000;
    const slotMilliseconds = (windowSeconds * 1000) / BAR_COUNT;

    for (const heartbeat of heartbeats) {
        const sinceWindowStart = heartbeat.time.getTime() - windowStart;

        if (Number.isNaN(sinceWindowStart) || sinceWindowStart < 0) continue;

        // A heartbeat timed a little after now, from clocks that differ, goes in the last slot
        const slot = Math.min(
            BAR_COUNT - 1,
            Math.floor(sinceWindowStart / slotMilliseconds),
        );

        slotStatuses[slot] = worseStatus(slotStatuses[slot], heartbeat.status);
    }

    return slotStatuses.map((status, slot) => toBarView(status, slot));
}

/**
 * "1 h ago" or "30 min ago", for the left end of the axis.
 */
export function describeWindowStart(windowSeconds: number): string {
    if (windowSeconds >= SECONDS_PER_HOUR)
        return `${Math.floor(windowSeconds / SECONDS_PER_HOUR)} h ago`;

    return `${Math.floor(windowSeconds / SECONDS_PER_MINUTE)} min ago`;
}

function worseStatus(
    current: HeartbeatBarStatus,
    next: HeartbeatBarStatus,
): HeartbeatBarStatus {
    return STATUS_SEVERITY[next] > STATUS_SEVERITY[current] ? next : current;
}

function toBarView(status: HeartbeatBarStatus, slot: number): HeartbeatBarView {
    const slotPercent = 100 / BAR_COUNT;

    return {
        status,
        x: roundPercent(slot * slotPercent),
        width: roundPercent(slotPercent * BAR_FILL),
    };
}

function roundPercent(percent: number): number {
    return Math.round(percent * 100) / 100;
}
