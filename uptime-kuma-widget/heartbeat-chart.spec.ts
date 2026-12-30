import { describe, expect, it } from 'vitest';
import {
    chooseChartWindowSeconds,
    describeWindowStart,
    toHeartbeatBars,
} from './heartbeat-chart.js';
import type { Heartbeat, Monitor, MonitorStatus } from './status-page.js';

const NOW = new Date('2026-12-15T12:00:00Z');
const HOUR_SECONDS = 3600;

function heartbeatMinutesAgo(
    minutes: number,
    status: MonitorStatus = 'up',
): Heartbeat {
    return {
        status,
        time: new Date(NOW.getTime() - minutes * 60 * 1000),
        message: '',
    };
}

// One heartbeat a minute, the oldest first, as the status page returns them.
function monitorWithHeartbeats(count: number, minutesApart = 1): Monitor {
    const heartbeats = Array.from({ length: count }, (_, index) =>
        heartbeatMinutesAgo((count - 1 - index) * minutesApart),
    );

    return { id: 1, name: 'Jellyfin', type: 'http', heartbeats };
}

describe('chooseChartWindowSeconds', () => {
    it('picks the longest round window every full monitor has heartbeats for', () => {
        // 100 heartbeats a minute apart cover 99 min, and 5 min apart about 8 h
        const monitors = [
            monitorWithHeartbeats(100),
            monitorWithHeartbeats(100, 5),
        ];

        expect(chooseChartWindowSeconds(monitors, NOW)).toBe(HOUR_SECONDS);
    });

    it('lets a monitor with fewer heartbeats than the page returns cover less', () => {
        const monitors = [
            monitorWithHeartbeats(100, 5),
            monitorWithHeartbeats(3),
        ];

        expect(chooseChartWindowSeconds(monitors, NOW)).toBe(6 * HOUR_SECONDS);
    });

    it('uses the longest window when no monitor is full, and the shortest when one barely has history', () => {
        expect(chooseChartWindowSeconds([monitorWithHeartbeats(3)], NOW)).toBe(
            24 * HOUR_SECONDS,
        );
        expect(
            chooseChartWindowSeconds([monitorWithHeartbeats(100, 0.05)], NOW),
        ).toBe(10 * 60);
    });
});

describe('toHeartbeatBars', () => {
    it('splits the window into 30 slots, newest on the right, with empty slots for no checks', () => {
        const bars = toHeartbeatBars(
            [heartbeatMinutesAgo(0)],
            HOUR_SECONDS,
            NOW,
        );

        expect(bars).toHaveLength(30);
        expect(bars[29]).toEqual({ status: 'up', x: 96.67, width: 2.33 });
        expect(bars.slice(0, 29).every((bar) => bar.status === 'empty')).toBe(
            true,
        );
    });

    it('shows the worst check of a slot, so a short outage still shows', () => {
        const heartbeats = [
            heartbeatMinutesAgo(1.5),
            heartbeatMinutesAgo(1, 'down'),
            heartbeatMinutesAgo(0.5),
        ];

        expect(toHeartbeatBars(heartbeats, HOUR_SECONDS, NOW)[29].status).toBe(
            'down',
        );
    });

    it('leaves out checks from before the window', () => {
        const bars = toHeartbeatBars(
            [heartbeatMinutesAgo(90, 'down')],
            HOUR_SECONDS,
            NOW,
        );

        expect(bars.every((bar) => bar.status === 'empty')).toBe(true);
    });
});

describe('describeWindowStart', () => {
    it('names the left end of the axis', () => {
        expect(describeWindowStart(HOUR_SECONDS)).toBe('1 h ago');
        expect(describeWindowStart(30 * 60)).toBe('30 min ago');
    });
});
