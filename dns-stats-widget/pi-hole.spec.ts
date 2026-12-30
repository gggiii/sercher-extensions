import { describe, expect, it, vi } from 'vitest';
import type { ExtensionContext } from '../vendor-types.js';
import dnsStats from './index.js';
import { type PiHoleAnswers, toDnsStats } from './pi-hole.js';

const PI_HOLE_URL = 'https://pihole.example.com';
const SESSION_KEY_PREFIX = `pi-hole-session:v1:${PI_HOLE_URL}:`;
const SLOT_SECONDS = 10 * 60;
// What Pi-hole returns by default: 24 hours and one slot, each stamped at its middle.
const SLOT_COUNT = 145;
const FIRST_SLOT_SECONDS = Date.UTC(2026, 11, 14, 14, 5) / 1000;
const ANSWERS: PiHoleAnswers = {
    summary: { queries: { total: 12345, blocked: 1523 } },
    upstreams: {
        upstreams: [
            { count: 100, statistics: { response: 0.03 } },
            { count: 200, statistics: { response: 0 } },
        ],
    },
    topBlockedDomains: { domains: [{ domain: 'ads.example.com', count: 900 }] },
    history: {
        history: Array.from({ length: SLOT_COUNT }, (_, index) => ({
            timestamp: FIRST_SLOT_SECONDS + index * SLOT_SECONDS,
            total: 10,
            blocked: 2,
        })),
    },
    blocking: { blocking: 'enabled' },
};
const ANSWERS_BY_PATH: Record<string, unknown> = {
    '/api/auth': { session: { sid: 'fresh', validity: 1200 } },
    '/api/stats/summary': ANSWERS.summary,
    '/api/stats/upstreams': ANSWERS.upstreams,
    '/api/stats/top_domains': ANSWERS.topBlockedDomains,
    '/api/history': ANSWERS.history,
    '/api/dns/blocking': ANSWERS.blocking,
};

interface PiHoleOptions {
    signIn?: () => Response;
    cachedSessionId?: string;
    settings?: ExtensionContext['settings'];
}

/**
 * A Pi-hole that only answers requests with the session "fresh", which signing in gives.
 */
function createPiHole({
    signIn = () => Response.json({ session: { sid: 'fresh', validity: 1800 } }),
    cachedSessionId,
    settings,
}: PiHoleOptions = {}) {
    const requests: string[] = [];
    const store = new Map<string, unknown>();
    const setCache = vi.fn((key: string, value: unknown, _ttlMs: number) =>
        Promise.resolve(void store.set(key, value)),
    );

    const fetch: ExtensionContext['fetch'] = (input, init) => {
        const { pathname, search } = new URL(input);

        requests.push(`${init?.method ?? 'GET'} ${pathname}${search}`);

        if (init?.method === 'POST') return Promise.resolve(signIn());

        if (new Headers(init?.headers).get('X-FTL-SID') !== 'fresh')
            return Promise.resolve(new Response('', { status: 401 }));

        return Promise.resolve(Response.json(ANSWERS_BY_PATH[pathname]));
    };
    const context: ExtensionContext = {
        fetch,
        cache: {
            get: <T>(key: string) => {
                const fallback = key.startsWith(SESSION_KEY_PREFIX)
                    ? cachedSessionId
                    : undefined;

                return Promise.resolve((store.get(key) ?? fallback) as T);
            },
            set: setCache,
            delete: (key) => Promise.resolve(void store.delete(key)),
        },
        settings: {
            service: 'pi_hole',
            url: PI_HOLE_URL,
            password: 'secret',
            ...settings,
        },
    };

    return { context, requests, setCache };
}

async function streamToHtml(context: ExtensionContext): Promise<string> {
    let html = '';

    for await (const piece of dnsStats.stream(
        { locale: { language: 'en', region: 'US' } },
        context,
    ))
        html += piece;

    return html;
}

describe('dns stats from Pi-hole', () => {
    it('signs in and shows the stats of the last 24 hours', async () => {
        const { context, requests, setCache } = createPiHole();
        const html = await streamToHtml(context);

        expect(requests[0]).toBe('POST /api/auth');
        expect(requests).toContain('GET /api/stats/top_domains?blocked=true');
        expect(setCache).toHaveBeenCalledWith(
            expect.stringMatching(/^pi-hole-session:v1:.+:[0-9a-f]{64}$/),
            'fresh',
            1800 * 1000,
        );
        expect(html).toContain(`<a href="${PI_HOLE_URL}">Pi-hole</a>`);
        expect(html).toContain('12,345');
        expect(html).toContain('last 24 h');
        expect(html).toContain('title="ads.example.com"');
    });

    it('reuses its session, keeping it for as long as Pi-hole now does', async () => {
        const { context, requests, setCache } = createPiHole({
            cachedSessionId: 'fresh',
        });

        expect(await streamToHtml(context)).toContain('12,345');
        expect(requests).not.toContain('POST /api/auth');
        expect(setCache).toHaveBeenCalledWith(
            expect.stringContaining(SESSION_KEY_PREFIX),
            'fresh',
            1200 * 1000,
        );
    });

    it("doesn't reuse the session of another password", async () => {
        const { context, requests } = createPiHole();

        await streamToHtml(context);
        await context.cache.delete(`stats:v1:pi_hole:${PI_HOLE_URL}:`);
        await streamToHtml({
            ...context,
            settings: { ...context.settings, password: 'typo' },
        });

        expect(
            requests.filter((request) => request === 'POST /api/auth'),
        ).toHaveLength(2);
    });

    it('signs in again once its session has ended', async () => {
        const { context, requests } = createPiHole({
            cachedSessionId: 'expired',
        });

        expect(await streamToHtml(context)).toContain('12,345');
        expect(requests).toContain('POST /api/auth');
    });

    it('links to the /admin address but asks the API beside it', async () => {
        const { context, requests } = createPiHole({
            settings: { url: `${PI_HOLE_URL}/admin/` },
        });
        const html = await streamToHtml(context);

        expect(html).toContain(`<a href="${PI_HOLE_URL}/admin">`);
        expect(requests).toContain('GET /api/stats/summary');
    });

    it('says when Pi-hole refuses the password, or needs one', async () => {
        const refusing = createPiHole({
            signIn: () => new Response('', { status: 401 }),
        });
        const wantingCode = createPiHole({
            signIn: () => new Response('', { status: 400 }),
        });
        const withoutPassword = createPiHole({ settings: { password: '' } });

        expect(await streamToHtml(refusing.context)).toContain(
            'Pi-hole refused the password.',
        );
        expect(await streamToHtml(wantingCode.context)).toContain(
            'it needs an app password.',
        );
        expect(await streamToHtml(withoutPassword.context)).toContain(
            'Pi-hole needs a password.',
        );
        expect(withoutPassword.requests).not.toContain('POST /api/auth');
    });

    it('says when there are too many sessions', async () => {
        const { context } = createPiHole({
            signIn: () => new Response('', { status: 429 }),
        });

        expect(await streamToHtml(context)).toContain(
            'too many logins or open sessions',
        );
    });
});

describe('toDnsStats', () => {
    it('sums the ten-minute slots by hour, leaving out what is older than 24 hours', () => {
        const { history } = toDnsStats(ANSWERS);

        expect(history).toHaveLength(24);
        expect(history[0]).toEqual({
            startsAt: '2026-12-14T15:00:00.000Z',
            totalQueries: 60,
            blockedQueries: 12,
        });
        expect(history.at(-1)?.startsAt).toBe('2026-12-15T14:00:00.000Z');
    });

    it('averages the response time over every query, cached ones too', () => {
        expect(toDnsStats(ANSWERS).averageResponseMs).toBeCloseTo(10);
        expect(
            toDnsStats({ ...ANSWERS, upstreams: { upstreams: [] } })
                .averageResponseMs,
        ).toBe(0);
    });

    it('only counts as protected while blocking is enabled', () => {
        const disabled = toDnsStats({
            ...ANSWERS,
            blocking: { blocking: 'disabled' },
        });

        expect(toDnsStats(ANSWERS).protectionEnabled).toBe(true);
        expect(disabled.protectionEnabled).toBe(false);
    });
});
