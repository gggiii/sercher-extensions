import { describe, expect, it, vi } from 'vitest';
import type { ExtensionContext, WebResult } from '../vendor-types.js';
import npm, { type Package, findPackageName, renderPackage } from './index.js';

const ETA_MANIFEST = {
    name: 'eta',
    version: '4.6.1',
    description: 'Lightweight <embedded> JS template engine',
    license: 'MIT',
};

const TYPES_NODE: Package = {
    name: '@types/node',
    description: 'TypeScript definitions for node',
    license: 'MIT',
    weeklyDownloads: 728583082,
};

function contextFor(manifest: Response, downloads: Response) {
    const store = new Map<string, unknown>();
    const fetch = vi.fn((input: string | URL) =>
        Promise.resolve(
            String(input).includes('api.npmjs.org')
                ? downloads.clone()
                : manifest.clone(),
        ),
    );
    const context: ExtensionContext = {
        fetch,
        settings: {},
        cache: {
            get: <T>(key: string) => Promise.resolve(store.get(key) as T),
            set: (key, value) => Promise.resolve(void store.set(key, value)),
            delete: (key) => Promise.resolve(void store.delete(key)),
        },
    };

    return { context, fetch };
}

function enrich(url: string, context: ExtensionContext) {
    const result: WebResult = { url, title: '', description: '' };

    return npm.enrich(
        result,
        { text: 'eta', type: 'web', locale: {}, safeSearch: true, page: 1 },
        context,
    );
}

describe('findPackageName', () => {
    it('finds plain and scoped packages on their front page', () => {
        expect(findPackageName('https://www.npmjs.com/package/eta')).toBe(
            'eta',
        );
        expect(
            findPackageName('https://www.npmjs.com/package/@types/node'),
        ).toBe('@types/node');
        expect(
            findPackageName('https://www.npmjs.com/package/%40types%2Fnode'),
        ).toBe('@types/node');
    });

    it('ignores other pages and odd names', () => {
        expect(
            findPackageName('https://www.npmjs.com/package/eta/v/4.0.0'),
        ).toBeUndefined();
        expect(
            findPackageName('https://www.npmjs.com/~eta-dev'),
        ).toBeUndefined();
        expect(
            findPackageName('https://www.npmjs.com/package/@types'),
        ).toBeUndefined();
        expect(
            findPackageName('https://www.npmjs.com/package/..'),
        ).toBeUndefined();
        expect(
            findPackageName('https://www.npmjs.com/package/%E0%A4%A'),
        ).toBeUndefined();
    });
});

describe('renderPackage', () => {
    it('shows the scope, name, downloads and license', () => {
        const html = renderPackage(
            'https://www.npmjs.com/package/@types/node',
            TYPES_NODE,
        );

        expect(html).toContain(
            'href="https://www.npmjs.com/package/@types/node"',
        );
        expect(html).toContain('@types /');
        expect(html).toContain('728.6M/week');
        expect(html).toContain('MIT');
    });

    it('leaves out downloads when npm had none', () => {
        const html = renderPackage('https://www.npmjs.com/package/eta', {
            ...TYPES_NODE,
            weeklyDownloads: undefined,
        });

        expect(html).not.toContain('/week');
    });
});

describe('npm enricher', () => {
    it('renders a package and caches it', async () => {
        const { context, fetch } = contextFor(
            Response.json(ETA_MANIFEST),
            Response.json({ downloads: 12130965, package: 'eta' }),
        );

        const html = await enrich('https://www.npmjs.com/package/eta', context);

        await enrich('https://www.npmjs.com/package/eta', context);

        expect(html).toContain('12.1M/week');
        expect(html).toContain(
            'Lightweight &lt;embedded&gt; JS template engine',
        );
        expect(fetch).toHaveBeenCalledTimes(2);
        expect(fetch).toHaveBeenCalledWith(
            'https://registry.npmjs.org/eta/latest',
            expect.anything(),
        );
    });

    it('shows the card without downloads when they fail', async () => {
        const { context } = contextFor(
            Response.json(ETA_MANIFEST),
            new Response('', { status: 500 }),
        );

        const html = await enrich('https://www.npmjs.com/package/eta', context);

        expect(html).toContain('MIT');
        expect(html).not.toContain('/week');
    });

    it('shows the card without downloads when they are not JSON', async () => {
        const { context } = contextFor(
            Response.json(ETA_MANIFEST),
            new Response('<html>Bad gateway</html>'),
        );

        const html = await enrich('https://www.npmjs.com/package/eta', context);

        expect(html).toContain('MIT');
        expect(html).not.toContain('/week');
    });

    it('shows the card without downloads when their request breaks', async () => {
        const { context } = contextFor(
            Response.json(ETA_MANIFEST),
            new Response(''),
        );
        const originalFetch = context.fetch;

        context.fetch = (input, init) =>
            String(input).includes('api.npmjs.org')
                ? Promise.reject(new TypeError('fetch failed'))
                : originalFetch(input, init);

        const html = await enrich('https://www.npmjs.com/package/eta', context);

        expect(html).toContain('MIT');
        expect(html).not.toContain('/week');
    });

    it('remembers packages that do not exist', async () => {
        const { context, fetch } = contextFor(
            new Response('', { status: 404 }),
            new Response('', { status: 404 }),
        );

        expect(
            await enrich('https://www.npmjs.com/package/nope', context),
        ).toBe('');
        expect(
            await enrich('https://www.npmjs.com/package/nope', context),
        ).toBe('');
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('throws when npm fails', async () => {
        const { context } = contextFor(
            new Response('', { status: 503 }),
            new Response('', { status: 503 }),
        );

        await expect(
            enrich('https://www.npmjs.com/package/eta', context),
        ).rejects.toThrow('503');
    });
});
