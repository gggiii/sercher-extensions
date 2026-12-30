import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExtensionContext } from '../vendor-types.js';
import uptimeKuma, {
    formatDuration,
    formatUptime,
    pickMonitorIcon,
} from './index.js';
import { parseStatusPageUrl } from './status-page.js';

const KUMA_URL = 'https://kuma.example.com';
const PAGE_URL = `${KUMA_URL}/status/home`;
const SETTINGS = { status_page: `${PAGE_URL}/` };

const STATUS_PAGE = {
    config: { title: 'Home lab' },
    publicGroupList: [
        {
            name: 'Services',
            monitorList: [
                { id: 1, name: 'Jellyfin', type: 'http' },
                { id: 2, name: 'Nextcloud', type: 'http' },
            ],
        },
        {
            name: 'Network',
            monitorList: [{ id: 3, name: 'Router', type: 'ping' }],
        },
        { name: 'Empty', monitorList: [] },
    ],
};

const HEARTBEATS = {
    heartbeatList: {
        '1': [
            { status: 1, time: '2026-12-15 11:58:00.000', ping: 40, msg: '' },
            {
                status: 1,
                time: '2026-12-15 11:59:00.000',
                ping: 42.4,
                msg: '200 - OK',
            },
        ],
        '2': [
            { status: 1, time: '2026-12-15 11:44:00.000', ping: 80, msg: '' },
            {
                status: 0,
                time: '2026-12-15 11:46:00.000',
                ping: null,
                msg: 'timeout of 48000ms exceeded',
            },
            {
                status: 0,
                time: '2026-12-15 11:59:00.000',
                ping: null,
                msg: 'timeout of 48000ms exceeded',
            },
        ],
        '3': [
            {
                status: 3,
                time: '2026-12-15 11:59:00.000',
                ping: null,
                msg: 'Under maintenance',
            },
        ],
    },
    uptimeList: { '1_24': 1, '2_24': 0.99962, '3_24': 0.5 },
};

type Fetch = ExtensionContext['fetch'];

function createKuma(statusPage: unknown = STATUS_PAGE) {
    const requestedUrls: string[] = [];

    const fetch: Fetch = (input) => {
        const url = String(input);

        requestedUrls.push(url);

        if (url === `${KUMA_URL}/api/status-page/home`)
            return Promise.resolve(Response.json(statusPage));
        if (url === `${KUMA_URL}/api/status-page/heartbeat/home`)
            return Promise.resolve(Response.json(HEARTBEATS));

        return Promise.resolve(
            Response.json({ ok: false, msg: 'Not Found' }, { status: 404 }),
        );
    };

    return { fetch, requestedUrls };
}

function createContext(
    settings: ExtensionContext['settings'] = SETTINGS,
    fetch: Fetch = createKuma().fetch,
): ExtensionContext {
    return {
        fetch,
        cache: {
            get: () => Promise.resolve(undefined),
            set: () => Promise.resolve(),
            delete: () => Promise.resolve(),
        },
        settings,
    };
}

async function streamToHtml(context: ExtensionContext): Promise<string> {
    let html = '';

    for await (const piece of uptimeKuma.stream({ locale: {} }, context))
        html += piece;

    return html;
}

describe('uptime kuma widget', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-12-15T12:00:00Z'));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('asks for the status page while it is missing or not a status page', async () => {
        for (const statusPage of ['', 'https://kuma.example.com/dashboard']) {
            const context = createContext({ status_page: statusPage });

            expect(await uptimeKuma.render({ locale: {} }, context)).toContain(
                'No status page yet.',
            );
            expect(await streamToHtml(context)).toBe('');
        }
    });

    it('renders a loading shell', async () => {
        const html = await uptimeKuma.render({ locale: {} }, createContext());

        expect(html).toContain('data-stream-target');
        expect(html).toContain('class="ui-loading">Loading…');
    });

    it('links the page title to the status page, without its trailing slash', async () => {
        const kuma = createKuma();
        const html = await streamToHtml(createContext(SETTINGS, kuma.fetch));

        expect(html).toContain(`<a href="${PAGE_URL}">Home lab</a>`);
        expect(kuma.requestedUrls).toEqual([
            `${KUMA_URL}/api/status-page/home`,
            `${KUMA_URL}/api/status-page/heartbeat/home`,
        ]);
    });

    it('opens the status page in a new tab when set to', async () => {
        const html = await streamToHtml(
            createContext({ ...SETTINGS, open_in_new_tab: true }),
        );

        expect(html).toContain(
            '<a href="https://kuma.example.com/status/home" target="_blank" rel="noopener noreferrer">Home lab</a>',
        );
    });

    it('says why it could not load, still linking the title', async () => {
        const html = await streamToHtml(
            createContext(SETTINGS, () =>
                Promise.resolve(new Response('', { status: 503 })),
            ),
        );

        expect(html).toContain(
            '<a href="https://kuma.example.com/status/home">Monitors</a>',
        );
        expect(html).toContain(
            'Couldn&#39;t load the monitors. Uptime Kuma responded with 503.',
        );
    });

    it('shows the groups with monitors, and how many monitors are up', async () => {
        const html = await streamToHtml(createContext());

        expect(html).toContain('1 of 3 up');
        expect(html).toContain('uptime-kuma-group-name">Services</th>');
        expect(html).toContain('uptime-kuma-group-name">Network</th>');
        expect(html).not.toContain('>Empty</th>');
    });

    it('leaves out the group name when the page has one group', async () => {
        const kuma = createKuma({
            ...STATUS_PAGE,
            publicGroupList: STATUS_PAGE.publicGroupList.slice(0, 1),
        });
        const html = await streamToHtml(createContext(SETTINGS, kuma.fetch));

        expect(html).not.toContain('uptime-kuma-group-name');
    });

    it('shows a monitor that is up with its type and uptime', async () => {
        const html = await streamToHtml(createContext());

        expect(html).toContain(
            '<span class="uptime-kuma-monitor-detail"><span class="uptime-kuma-monitor-detail-part">HTTP</span></span>',
        );
        expect(html).toContain('<td class="uptime-kuma-uptime is-normal">');
        expect(html).toContain(
            '>100%<span class="uptime-kuma-period">last 24 h</span></span>',
        );
    });

    it('colours an uptime that runs low', async () => {
        const html = await streamToHtml(createContext());

        expect(html).toContain('<td class="uptime-kuma-uptime is-critical">');
        expect(html).toContain(
            '>50.0%<span class="uptime-kuma-period">last 24 h</span></span>',
        );
    });

    it('shows a monitor that is down with how long, and why on hover', async () => {
        const html = await streamToHtml(createContext());

        expect(html).toContain(
            '<span class="uptime-kuma-monitor-detail-part">Down</span><span class="uptime-kuma-monitor-detail-part">for 14 min</span>',
        );
        expect(html).toContain('title="timeout of 48000ms exceeded"');
        expect(html).toContain('<td class="uptime-kuma-uptime is-normal">');
        expect(html).toContain(
            '>99.9%<span class="uptime-kuma-period">last 24 h</span></span>',
        );
    });

    it('draws the charts over one window, with its ends under them', async () => {
        const html = await streamToHtml(createContext());

        // No monitor has as many heartbeats as the status page returns, so the window is the longest
        expect(html).toContain('<span>24 h ago</span><span>now</span>');
        expect(html.match(/uptime-kuma-heartbeat is-/g)).toHaveLength(3 * 30);
        expect(html).toContain('uptime-kuma-heartbeat is-down');
    });

    it('says why the monitors could not load', async () => {
        const html = await streamToHtml(
            createContext({ status_page: `${KUMA_URL}/status/missing` }),
        );

        expect(html).toContain(
            'Uptime Kuma has no status page at that address.',
        );
    });
});

describe('parseStatusPageUrl', () => {
    it('splits a status page URL into Uptime Kuma and the slug', () => {
        expect(
            parseStatusPageUrl('https://kuma.example.com/status/home/'),
        ).toEqual({
            pageUrl: 'https://kuma.example.com/status/home',
            kumaUrl: 'https://kuma.example.com',
            slug: 'home',
        });
    });

    it('keeps a reverse proxy path prefix', () => {
        expect(
            parseStatusPageUrl('https://example.com/kuma/status/home')?.kumaUrl,
        ).toBe('https://example.com/kuma');
    });

    it('turns down URLs that are not a status page', () => {
        expect(
            parseStatusPageUrl('kuma.example.com/status/home'),
        ).toBeUndefined();
        expect(parseStatusPageUrl('https://kuma.example.com/')).toBeUndefined();
        expect(
            parseStatusPageUrl('https://kuma.example.com/status/home/extra'),
        ).toBeUndefined();
        expect(
            parseStatusPageUrl('https://kuma.example.com/status/%zz'),
        ).toBeUndefined();
    });
});

describe('formatUptime', () => {
    it('rounds down to one decimal, so only a perfect day reads 100%', () => {
        expect(formatUptime(1)).toBe('100%');
        expect(formatUptime(0.99999)).toBe('99.9%');
        expect(formatUptime(0.5)).toBe('50.0%');
        expect(formatUptime(undefined)).toBe('');
    });
});

describe('pickMonitorIcon', () => {
    it('picks an icon by the monitor type, and a pulse for the rest', () => {
        expect(pickMonitorIcon('http')).toBe('globe');
        expect(pickMonitorIcon('ping')).toBe('network');
        expect(pickMonitorIcon('docker')).toBe('container');
        expect(pickMonitorIcon('postgres')).toBe('database');
        expect(pickMonitorIcon('push')).toBe('pulse');
        expect(pickMonitorIcon('')).toBe('pulse');
    });
});

describe('formatDuration', () => {
    it('shows only the largest unit', () => {
        expect(formatDuration(2 * 86400 + 5 * 3600)).toBe('2 d');
        expect(formatDuration(5 * 3600 + 12 * 60)).toBe('5 h');
        expect(formatDuration(12 * 60 + 59)).toBe('12 min');
    });
});
