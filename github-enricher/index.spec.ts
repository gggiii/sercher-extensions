import { describe, expect, it, vi } from 'vitest';
import type { ExtensionContext, WebResult } from '../vendor-types.js';
import github, {
    type Repository,
    findRepositoryName,
    renderRepository,
} from './index.js';

const LARAVEL: Repository = {
    html_url: 'https://github.com/laravel/laravel',
    name: 'laravel',
    owner: {
        login: 'laravel',
        avatar_url: 'https://avatars.githubusercontent.com/u/958072?v=4',
    },
    description: 'A web application framework with <expressive> syntax',
    language: 'Blade',
    stargazers_count: 85512,
};

function contextRespondingWith(response: Response) {
    const store = new Map<string, unknown>();
    const fetch = vi.fn(() => Promise.resolve(response.clone()));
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

function enrichUrl(url: string, context: ExtensionContext) {
    const result: WebResult = { url, title: '', description: '' };

    return github.enrich(
        result,
        { text: 'laravel', type: 'web', locale: {}, safeSearch: true, page: 1 },
        context,
    );
}

describe('findRepositoryName', () => {
    it('finds the repository on its front page', () => {
        expect(findRepositoryName('https://github.com/Laravel/Laravel/')).toBe(
            'laravel/laravel',
        );
    });

    it('ignores other pages', () => {
        expect(
            findRepositoryName('https://github.com/laravel'),
        ).toBeUndefined();
        expect(
            findRepositoryName(
                'https://github.com/laravel/framework/security/advisories',
            ),
        ).toBeUndefined();
        expect(
            findRepositoryName('https://github.com/topics/laravel'),
        ).toBeUndefined();
    });
});

describe('renderRepository', () => {
    it('links the repository with its owner, avatar, stars and escaped description', () => {
        const html = renderRepository(LARAVEL);

        expect(html).toContain('href="https://github.com/laravel/laravel"');
        expect(html).toContain('laravel /');
        expect(html).toContain(
            'src="https://avatars.githubusercontent.com/u/958072?v=4&amp;s=80"',
        );
        expect(html).toContain('85.5K');
        expect(html).toContain('&lt;expressive&gt;');
    });

    it('leaves out the avatar when its URL is broken', () => {
        const html = renderRepository({
            ...LARAVEL,
            owner: { login: 'x', avatar_url: 'not a url' },
        });

        expect(html).not.toContain('<img');
    });
});

describe('github enricher', () => {
    it('renders a repository and caches it', async () => {
        const { context, fetch } = contextRespondingWith(
            Response.json(LARAVEL),
        );

        expect(
            await enrichUrl('https://github.com/laravel/laravel', context),
        ).toContain('85.5K');
        expect(
            await enrichUrl('https://github.com/Laravel/laravel', context),
        ).toContain('85.5K');
        expect(fetch).toHaveBeenCalledExactlyOnceWith(
            'https://api.github.com/repos/laravel/laravel',
            expect.anything(),
        );
    });

    it('leaves pages that are not repositories alone without asking GitHub', async () => {
        const { context, fetch } = contextRespondingWith(
            Response.json(LARAVEL),
        );

        expect(
            await enrichUrl(
                'https://github.com/laravel/framework/issues',
                context,
            ),
        ).toBe('');
        expect(fetch).not.toHaveBeenCalled();
    });

    it('remembers repositories that do not exist', async () => {
        const { context, fetch } = contextRespondingWith(
            new Response('', { status: 404 }),
        );

        const missingRepositoryUrl = 'https://github.com/nope/nope';

        expect(await enrichUrl(missingRepositoryUrl, context)).toBe('');
        expect(await enrichUrl(missingRepositoryUrl, context)).toBe('');
        expect(fetch).toHaveBeenCalledOnce();
    });

    it('throws when rate limited', async () => {
        const { context } = contextRespondingWith(
            new Response('', { status: 403 }),
        );

        await expect(
            enrichUrl('https://github.com/laravel/laravel', context),
        ).rejects.toThrow('rate limit');
    });
});
