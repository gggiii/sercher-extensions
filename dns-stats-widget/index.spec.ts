import { describe, expect, it, vi } from 'vitest';
import type {
    ExtensionContext,
    DashboardWidgetRequest,
} from '../vendor-types.js';
import {
    type AdGuardHomeStats,
    type AdGuardHomeStatus,
    toDnsStats,
} from './adguard-home.js';
import type { HistoryEntry } from './dns-service.js';
import dnsStats, { formatPeriod, splitDomain } from './index.js';
import { QUERY_CHART_HEIGHT, toQueryChart } from './query-chart.js';

const ADGUARD_HOME_STATS: AdGuardHomeStats = {
    time_units: 'hours',
    num_dns_queries: 12345,
    num_blocked_filtering: 1523,
    avg_processing_time: 0.0123,
    top_blocked_domains: [
        { 'http-intake.logs.example.com': 900 },
        { 'sentry.io': 400 },
        { 'pixel.example.org': 100 },
        { 'one.example': 50 },
        { 'two.example': 40 },
        { 'three.example': 30 },
    ],
    dns_queries: Array.from({ length: 24 }, () => 500),
    blocked_filtering: Array.from({ length: 24 }, () => 60),
};
const ADGUARD_HOME_STATUS: AdGuardHomeStatus = { protection_enabled: true };

interface Answers {
    stats?: Response;
    status?: Response;
}

/**
 * A context whose fetch answers AdGuard Home's stats and status paths, with the fixtures by default.
 */
function contextFor(
    settings: ExtensionContext['settings'],
    answers: Answers = {},
) {
    const store = new Map<string, unknown>();
    const fetch = vi.fn((url: string | URL, _init?: RequestInit) => {
        const isStatus = new URL(url).pathname.endsWith('/control/status');

        if (isStatus)
            return Promise.resolve(
                answers.status?.clone() ?? Response.json(ADGUARD_HOME_STATUS),
            );

        return Promise.resolve(
            answers.stats?.clone() ?? Response.json(ADGUARD_HOME_STATS),
        );
    });
    const context: ExtensionContext = {
        fetch,
        cache: {
            get: <T>(key: string) => Promise.resolve(store.get(key) as T),
            set: (key, value) => Promise.resolve(void store.set(key, value)),
            delete: (key) => Promise.resolve(void store.delete(key)),
        },
        settings: {
            service: 'adguard_home',
            url: '',
            username: '',
            password: '',
            ...settings,
        },
    };

    return { context, fetch };
}

const EN_US: DashboardWidgetRequest = {
    locale: { language: 'en', region: 'US' },
};
const ADGUARD_SETTINGS = {
    url: 'https://adguard.example.com/',
    username: 'admin',
    password: 'secret',
};

function historyOf(
    totals: number[],
    blocked: number[] = totals.map(() => 0),
): HistoryEntry[] {
    return totals.map((totalQueries, index) => ({
        startsAt: new Date(Date.UTC(2026, 11, 15, index)).toISOString(),
        totalQueries,
        blockedQueries: blocked[index],
    }));
}

async function streamToHtml(context: ExtensionContext): Promise<string> {
    let html = '';

    for await (const piece of dnsStats.stream(EN_US, context)) html += piece;

    return html;
}

describe('dns stats extension', () => {
    it('renders a loading panel for the stream to fill in', async () => {
        const { context, fetch } = contextFor(ADGUARD_SETTINGS);
        const html = await dnsStats.render(EN_US, context);

        expect(html).toContain('data-stream-target');
        expect(html).toContain('class="ui-loading"');
        expect(fetch).not.toHaveBeenCalled();
    });

    it('shows the queries, the blocked share and count, and the latency', async () => {
        const { context } = contextFor(ADGUARD_SETTINGS);
        const html = await streamToHtml(context);

        expect(html).toContain(
            '<a href="https://adguard.example.com">AdGuard Home</a>',
        );
        expect(html).toContain('<dd class="dns-stats-card-value">12,345</dd>');
        expect(html).toContain('last 24 h');
        expect(html).toContain(
            '<dd class="dns-stats-card-value is-blocked">12.3%</dd>',
        );
        expect(html).toContain('1,523 queries');
        expect(html).toContain(
            '<dd class="dns-stats-card-value">12 <span class="dns-stats-card-unit">ms</span></dd>',
        );
    });

    it('says whether protection is on', async () => {
        const { context: protectedContext } = contextFor(ADGUARD_SETTINGS);
        const { context: unprotectedContext } = contextFor(ADGUARD_SETTINGS, {
            status: Response.json({ protection_enabled: false }),
        });

        expect(await streamToHtml(protectedContext)).toContain(
            '>Protected</span>',
        );
        expect(await streamToHtml(unprotectedContext)).toContain(
            '>Protection off</span>',
        );
    });

    it('charts a day as an hourly bar each, labelling four and summarizing each', async () => {
        const { context } = contextFor(ADGUARD_SETTINGS);
        const html = await streamToHtml(context);

        expect(html.match(/class="dns-stats-chart-allowed"/g)).toHaveLength(24);
        expect(html.match(/data-dns-stats-label/g)).toHaveLength(4);
        expect(html).toContain('title="500 queries, 60 blocked"');
    });

    it('lists the five most blocked domains with their share of blocked queries', async () => {
        const { context } = contextFor(ADGUARD_SETTINGS);
        const html = await streamToHtml(context);
        const domains = [
            ...html.matchAll(/<li class="dns-stats-domain" title="([^"]+)"/g),
        ].map((match) => match[1]);

        expect(domains).toEqual([
            'http-intake.logs.example.com',
            'sentry.io',
            'pixel.example.org',
            'one.example',
            'two.example',
        ]);
        expect(html).toContain(
            '<span class="dns-stats-subdomain">http-intake.logs.</span>example.com',
        );
        expect(html).toContain(
            '<span class="dns-stats-domain-share">59%</span>',
        );
    });

    it('puts the top blocked domains behind a toggle', async () => {
        const { context } = contextFor(ADGUARD_SETTINGS);
        const html = await streamToHtml(context);

        expect(html).toContain(
            '<button class="dns-stats-toggle" type="button" data-dns-stats-toggle>',
        );
        expect(html).not.toContain('is-expanded');
    });

    it("asks AdGuard Home's stats and status with basic auth", async () => {
        const { context, fetch } = contextFor(ADGUARD_SETTINGS);

        await streamToHtml(context);

        const urls = fetch.mock.calls.map(([url]) => String(url));
        const authorizations = fetch.mock.calls.map(([, init]) =>
            new Headers(init?.headers).get('Authorization'),
        );

        expect(urls.sort()).toEqual([
            'https://adguard.example.com/control/stats',
            'https://adguard.example.com/control/status',
        ]);
        expect(authorizations).toEqual([
            `Basic ${btoa('admin:secret')}`,
            `Basic ${btoa('admin:secret')}`,
        ]);
    });

    it('sends no credentials without a username', async () => {
        const { context, fetch } = contextFor({
            url: 'https://adguard.example.com',
        });

        await streamToHtml(context);

        expect(
            new Headers(fetch.mock.calls[0][1]?.headers).has('Authorization'),
        ).toBe(false);
    });

    it('opens the server in a new tab when set to', async () => {
        const { context } = contextFor({
            ...ADGUARD_SETTINGS,
            open_in_new_tab: true,
        });

        expect(await streamToHtml(context)).toContain(
            '<a href="https://adguard.example.com" target="_blank" rel="noopener noreferrer">',
        );
    });

    it('caches the stats', async () => {
        const { context, fetch } = contextFor(ADGUARD_SETTINGS);

        await streamToHtml(context);
        await streamToHtml(context);

        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('says how to set a server while there is none', async () => {
        const { context, fetch } = contextFor({});

        expect(await dnsStats.render(EN_US, context)).toContain(
            'No server yet',
        );
        expect(fetch).not.toHaveBeenCalled();
    });

    it('says when AdGuard Home refuses the login', async () => {
        const unauthorized = new Response('', { status: 401 });
        const { context } = contextFor(ADGUARD_SETTINGS, {
            stats: unauthorized,
            status: unauthorized,
        });

        expect(await streamToHtml(context)).toContain(
            'refused the username or password',
        );
    });

    it('says which path failed when the server does', async () => {
        const { context } = contextFor(ADGUARD_SETTINGS, {
            status: new Response('', { status: 404 }),
        });

        expect(await streamToHtml(context)).toContain(
            'AdGuard Home responded with 404 for /control/status',
        );
    });
});

describe('toDnsStats', () => {
    it('dates each hour back from the current one', () => {
        const now = Date.UTC(2026, 11, 15, 14, 25);
        const { history, historyUnit } = toDnsStats(
            ADGUARD_HOME_STATS,
            ADGUARD_HOME_STATUS,
            now,
        );

        expect(historyUnit).toBe('hour');
        expect(history.at(-1)).toEqual({
            startsAt: '2026-12-15T14:00:00.000Z',
            totalQueries: 500,
            blockedQueries: 60,
        });
        expect(history[0].startsAt).toBe('2026-12-14T15:00:00.000Z');
    });
});

describe('toQueryChart', () => {
    it('fills the chart with the tallest bar, blocked at its foot', () => {
        const chart = toQueryChart(historyOf([100, 50], [20, 0]))!;
        const [tallest, half] = chart.bars;

        expect(tallest.whole).toEqual({ y: 0, height: QUERY_CHART_HEIGHT });
        expect(tallest.blocked.y + tallest.blocked.height).toBe(
            QUERY_CHART_HEIGHT,
        );
        expect(tallest.blocked.height).toBe(QUERY_CHART_HEIGHT * 0.2);
        expect(half.whole.y).toBe(QUERY_CHART_HEIGHT / 2);
        expect(half.blocked.height).toBe(0);
    });

    it("sums equal runs of units, leaving out the oldest that don't fill a bar", () => {
        const history = historyOf(Array.from({ length: 50 }, () => 1));
        const chart = toQueryChart(history)!;

        expect(chart.bars).toHaveLength(16);
        expect(chart.bars[0].startsAt).toBe(history[2].startsAt);
        expect(chart.bars[0].totalQueries).toBe(3);
    });

    it('draws nothing without history', () => {
        expect(toQueryChart([])).toBeUndefined();
    });
});

describe('splitDomain', () => {
    it('splits off the subdomain, keeping the last two labels', () => {
        expect(splitDomain('googleads.g.doubleclick.net')).toEqual({
            subdomain: 'googleads.g.',
            registrableDomain: 'doubleclick.net',
        });
        expect(splitDomain('sentry.io')).toEqual({
            subdomain: '',
            registrableDomain: 'sentry.io',
        });
    });
});

describe('formatPeriod', () => {
    it('names whole days past one in days, and the rest in hours', () => {
        expect(formatPeriod(24)).toBe('24 h');
        expect(formatPeriod(168)).toBe('7 days');
        expect(formatPeriod(6)).toBe('6 h');
    });
});
