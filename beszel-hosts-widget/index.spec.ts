import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExtensionContext } from '../vendor-types.js';
import beszelHosts, { formatDuration, pickHostIcon } from './index.js';

const HUB_URL = 'https://beszel.example.com';
const AUTH_URL = `${HUB_URL}/api/collections/users/auth-with-password`;
const SETTINGS = {
    url: `${HUB_URL}/`,
    email: 'me@example.com',
    password: 'secret',
};

const SYSTEMS = {
    items: [
        {
            id: 'a1',
            name: 'nas',
            host: '10.0.0.2',
            status: 'up',
            updated: '2026-12-15 11:59:00.000Z',
            info: {
                cpu: 12.4,
                mp: 74.6,
                dp: 91.2,
                u: 38 * 86400 + 4 * 3600,
                dt: 52.3,
                v: '0.12.0',
            },
        },
        {
            id: 'b2',
            name: 'backup',
            host: '10.0.0.3',
            status: 'down',
            updated: '2026-12-15 11:46:00.000Z',
            info: { cpu: 55 },
        },
    ],
};

type Fetch = ExtensionContext['fetch'];

function createHub(validToken = 'token-1') {
    const requestedUrls: string[] = [];
    let signIns = 0;

    const fetch: Fetch = (input, init) => {
        const url = String(input);

        requestedUrls.push(url);

        if (url === AUTH_URL) {
            signIns++;
            const { password } = JSON.parse(String(init?.body)) as {
                password: string;
            };

            if (password !== SETTINGS.password)
                return Promise.resolve(new Response('', { status: 400 }));

            return Promise.resolve(Response.json({ token: validToken }));
        }

        const authorization = new Headers(init?.headers).get('Authorization');

        if (authorization !== validToken)
            return Promise.resolve(new Response('', { status: 401 }));

        return Promise.resolve(Response.json(SYSTEMS));
    };

    return { fetch, requestedUrls, signIns: () => signIns };
}

function createContext(
    settings: ExtensionContext['settings'] = SETTINGS,
    fetch: Fetch = createHub().fetch,
    cached = new Map<string, unknown>(),
): ExtensionContext {
    return {
        fetch,
        cache: {
            get: <T>(key: string) =>
                Promise.resolve(cached.get(key) as T | undefined),
            set: (key, value) => Promise.resolve(void cached.set(key, value)),
            delete: (key) => Promise.resolve(void cached.delete(key)),
        },
        settings,
    };
}

async function streamToHtml(context: ExtensionContext): Promise<string> {
    let html = '';

    for await (const piece of beszelHosts.stream({ locale: {} }, context))
        html += piece;

    return html;
}

describe('beszel hosts widget', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-12-15T12:00:00Z'));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('asks for the account while any of it is missing', async () => {
        const html = await beszelHosts.render(
            { locale: {} },
            createContext({ url: HUB_URL }),
        );

        expect(html).toContain('No server yet.');
        expect(await streamToHtml(createContext({ url: HUB_URL }))).toBe('');
    });

    it('renders a loading shell', async () => {
        const html = await beszelHosts.render({ locale: {} }, createContext());

        expect(html).toContain('data-stream-target');
        expect(html).toContain('class="ui-loading">Loading…');
    });

    it('links the title to the hub, without its trailing slash', async () => {
        const html = await streamToHtml(createContext());

        expect(html).toContain(`<a href="${HUB_URL}">Hosts</a>`);
    });

    it('opens the hub in a new tab when set to', async () => {
        const html = await streamToHtml(
            createContext({ ...SETTINGS, open_in_new_tab: true }),
        );

        expect(html).toContain(
            '<a href="https://beszel.example.com" target="_blank" rel="noopener noreferrer">Hosts</a>',
        );
    });

    it('says why it could not load, still linking the title', async () => {
        const html = await streamToHtml(
            createContext(SETTINGS, () =>
                Promise.resolve(new Response('', { status: 503 })),
            ),
        );

        expect(html).toContain(
            '<a href="https://beszel.example.com">Hosts</a>',
        );
        expect(html).toContain(
            'Couldn&#39;t load the hosts. Beszel responded with 503.',
        );
    });

    it('shows a host that is up with its uptime, temperature and usages', async () => {
        const html = await streamToHtml(createContext());

        expect(html).toContain('1 of 2 up');
        expect(html).toContain(
            '<span class="beszel-host-detail-part">up 38 d</span><span class="beszel-host-detail-part">52 °C</span>',
        );
        expect(html).toContain('10.0.0.2, agent 0.12.0');
        expect(html).toContain('beszel-usage is-normal');
        expect(html).toContain('beszel-usage is-warning');
        expect(html).toContain('beszel-usage is-critical');
        expect(html).toContain('width="91.2%"');
    });

    it('shows a host that is down with when it was last seen, and no usages', async () => {
        const html = await streamToHtml(createContext());

        expect(html).toContain(
            '<span class="beszel-host-detail-part">Down</span><span class="beszel-host-detail-part">seen 14 min ago</span>',
        );
        expect(html.match(/beszel-usage is-empty/g)).toHaveLength(3);
        expect(html).not.toContain('55%');
    });

    it('signs in once and reuses the token', async () => {
        const hub = createHub();
        const cached = new Map<string, unknown>();

        await streamToHtml(createContext(SETTINGS, hub.fetch, cached));
        await streamToHtml(createContext(SETTINGS, hub.fetch, cached));

        expect(hub.signIns()).toBe(1);
        expect(hub.requestedUrls[1]).toContain(
            `${HUB_URL}/api/collections/systems/records?`,
        );
    });

    it('signs in again when the cached token is turned down', async () => {
        const hub = createHub('token-2');
        const cached = new Map<string, unknown>([
            [`v1:token:${HUB_URL} ${SETTINGS.email}`, 'token-1'],
        ]);

        const html = await streamToHtml(
            createContext(SETTINGS, hub.fetch, cached),
        );

        expect(hub.signIns()).toBe(1);
        expect(html).toContain('1 of 2 up');
    });

    it('says why the hosts could not load', async () => {
        const html = await streamToHtml(
            createContext({ ...SETTINGS, password: 'wrong' }),
        );

        expect(html).toContain(
            'Beszel didn&#39;t accept the email and password.',
        );
    });
});

describe('formatDuration', () => {
    it('shows only the largest unit', () => {
        expect(formatDuration(2 * 86400 + 5 * 3600)).toBe('2 d');
        expect(formatDuration(5 * 3600 + 12 * 60)).toBe('5 h');
        expect(formatDuration(12 * 60 + 59)).toBe('12 min');
        expect(formatDuration(0)).toBe('0 min');
    });
});

describe('pickHostIcon', () => {
    it('picks an icon by the host name, and a server for the rest', () => {
        expect(pickHostIcon('nas')).toBe('drive');
        expect(pickHostIcon('pi-hole')).toBe('chip');
        expect(pickHostIcon('vps-fra1')).toBe('cloud');
        expect(pickHostIcon('media')).toBe('monitor');
        expect(pickHostIcon('proxmox')).toBe('server');
        expect(pickHostIcon('backup')).toBe('server');
    });
});
