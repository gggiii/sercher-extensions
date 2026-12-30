import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExtensionContext } from '../vendor-types.js';
import releases from './index.js';
import { parseTrackedRepository } from './release-sources.js';

const RESPONSES: Record<string, unknown> = {
    'https://api.github.com/repos/glanceapp/glance/releases/latest': {
        tag_name: 'v0.8.4',
        published_at: '2026-12-12T12:00:00Z',
        html_url: 'https://github.com/glanceapp/glance/releases/tag/v0.8.4',
    },
    'https://gitlab.com/api/v4/projects/fdroid%2Ffdroidclient/releases/permalink/latest':
        {
            tag_name: '1.23.2',
            released_at: '2026-12-15T10:00:00.000+01:00',
            _links: {
                self: 'https://gitlab.com/fdroid/fdroidclient/-/releases/1.23.2',
            },
        },
    'https://codeberg.org/api/v1/repos/redict/redict/releases/latest': {
        tag_name: '7.3.6',
        published_at: '2026-06-15T12:00:00Z',
        html_url: 'https://codeberg.org/redict/redict/releases/tag/7.3.6',
    },
    'https://hub.docker.com/v2/namespaces/gotify/repositories/server/tags?page_size=1&ordering=last_updated':
        {
            results: [
                {
                    name: '2.6.3',
                    tag_last_pushed: '2026-12-15T11:30:00.123456Z',
                },
            ],
        },
    'https://hub.docker.com/v2/namespaces/library/repositories/nginx/tags/stable':
        {
            name: 'stable',
            last_updated: '2026-12-01T12:00:00Z',
        },
    'https://api.github.com/repos/owner/undated/releases/latest': {
        tag_name: 'v1',
        html_url: 'https://github.com/owner/undated/releases/tag/v1',
    },
};

type Fetch = ExtensionContext['fetch'];

function createSources(statusByUrl: Record<string, number> = {}) {
    const requests: { url: string; headers: Headers }[] = [];
    const fetch: Fetch = (input, init) => {
        const url = String(input);
        const response = RESPONSES[url];

        requests.push({ url, headers: new Headers(init?.headers) });

        if (statusByUrl[url])
            return Promise.resolve(
                new Response('', { status: statusByUrl[url] }),
            );

        return Promise.resolve(
            response
                ? Response.json(response)
                : new Response('', { status: 404 }),
        );
    };

    return { fetch, requests };
}

function createContext(
    settings: ExtensionContext['settings'],
    fetch: Fetch = createSources().fetch,
): ExtensionContext {
    return {
        fetch,
        cache: {
            get: () => Promise.resolve(undefined),
            set: () => Promise.resolve(),
            delete: () => Promise.resolve(),
        },
        settings: {
            repositories: ['glanceapp/glance'],
            show_source_icons: true,
            github_token: '',
            ...settings,
        },
    };
}

async function streamToHtml(context: ExtensionContext): Promise<string> {
    let html = '';

    for await (const piece of releases.stream(
        { locale: { language: 'en' } },
        context,
    ))
        html += piece;

    return html;
}

describe('releases widget', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-12-15T12:00:00Z'));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('asks for repositories while there are none', async () => {
        const noRepositories = createContext({ repositories: [' '] });

        expect(await releases.render({ locale: {} }, noRepositories)).toContain(
            'No repositories yet.',
        );
        expect(await streamToHtml(noRepositories)).toBe('');
    });

    it('renders a loading shell while repositories are set', async () => {
        const html = await releases.render({ locale: {} }, createContext({}));

        expect(html).toContain('data-stream-target');
        expect(html).toContain('class="ui-loading">Loading…');
    });

    it("lists every source's release newest first, with its version and how long ago", async () => {
        const html = await streamToHtml(
            createContext({
                repositories: [
                    'glanceapp/glance',
                    'codeberg:redict/redict',
                    'gitlab:fdroid/fdroidclient',
                    'dockerhub:gotify/server',
                    'dockerhub:nginx:stable',
                    'owner/undated',
                ],
            }),
        );
        const namesInOrder = [
            ...html.matchAll(/class="releases-name" title="([^"]+)"/g),
        ].map((match) => match[1]);

        expect(namesInOrder).toEqual([
            'gotify/server',
            'fdroid/fdroidclient',
            'glanceapp/glance',
            'nginx',
            'redict/redict',
            'owner/undated',
        ]);
        expect(html).toContain(
            'href="https://github.com/glanceapp/glance/releases/tag/v0.8.4"',
        );
        expect(html).toContain(
            'href="https://gitlab.com/fdroid/fdroidclient/-/releases/1.23.2"',
        );
        expect(html).toContain(
            'href="https://hub.docker.com/r/gotify/server/tags?name=2.6.3"',
        );
        expect(html).toContain(
            'href="https://hub.docker.com/_/nginx/tags?name=stable"',
        );
        expect(html).toContain(
            '<span class="releases-summary">6 repositories</span>',
        );
        expect(html).toContain(
            '<span class="releases-detail">Docker Hub</span>',
        );
        expect(html).toContain(
            '<span class="releases-version" title="v0.8.4">v0.8.4</span>',
        );
        expect(html).toContain(
            '<time datetime="2026-12-12T12:00:00.000Z">3 days ago</time>',
        );
        expect(html).toContain('<span class="releases-published"></span>');
    });

    it('opens each release in a new tab when set to', async () => {
        const html = await streamToHtml(
            createContext({ open_in_new_tab: true }),
        );

        expect(html).toContain(
            'href="https://github.com/glanceapp/glance/releases/tag/v0.8.4" target="_blank" rel="noopener noreferrer"',
        );
    });

    it('leaves out the source icons when they are turned off', async () => {
        const html = await streamToHtml(
            createContext({ show_source_icons: false }),
        );

        expect(html).toContain('glanceapp/glance');
        expect(html).not.toContain('<svg');
    });

    it('sends the GitHub token to GitHub only', async () => {
        const { fetch, requests } = createSources();

        await streamToHtml(
            createContext(
                {
                    repositories: [
                        'glanceapp/glance',
                        'codeberg:redict/redict',
                    ],
                    github_token: ' secret ',
                },
                fetch,
            ),
        );

        expect(
            requests.map(({ headers }) => headers.get('Authorization')),
        ).toEqual(['Bearer secret', null]);
    });

    it('names the repositories that could not load beside those that did', async () => {
        const html = await streamToHtml(
            createContext({
                repositories: [
                    'glanceapp/glance',
                    'owner/missing',
                    'not a repository',
                ],
            }),
        );

        expect(html).toContain('v0.8.4');
        expect(html).toContain(
            "Couldn't load owner/missing, not a repository.",
        );
    });

    it('says why no repository could load', async () => {
        const missing = await streamToHtml(
            createContext({ repositories: ['owner/missing'] }),
        );
        const limited = await streamToHtml(
            createContext(
                {},
                createSources({
                    'https://api.github.com/repos/glanceapp/glance/releases/latest': 403,
                }).fetch,
            ),
        );

        expect(missing).toContain(
            'Couldn&#39;t load the repository. GitHub has no release of owner/missing.',
        );
        expect(limited).toContain('GitHub allows no more requests this hour.');
    });
});

describe('parseTrackedRepository', () => {
    it('reads the source in front, GitHub without one, and a Docker Hub tag at the end', () => {
        expect(parseTrackedRepository('go-gitea/gitea')).toEqual({
            source: 'github',
            path: 'go-gitea/gitea',
            tag: '',
        });
        expect(parseTrackedRepository('GitLab:group/subgroup/project')).toEqual(
            { source: 'gitlab', path: 'group/subgroup/project', tag: '' },
        );
        expect(
            parseTrackedRepository('dockerhub:gotify/server:latest'),
        ).toEqual({
            source: 'dockerhub',
            path: 'gotify/server',
            tag: 'latest',
        });
    });

    it('throws for an unknown source, a path that names no repository and a tag outside Docker Hub', () => {
        expect(() => parseTrackedRepository('bitbucket:owner/name')).toThrow(
            'names a source other than',
        );
        expect(() => parseTrackedRepository('glance')).toThrow(
            "isn't a repository",
        );
        expect(() => parseTrackedRepository('owner/name/../../users')).toThrow(
            "isn't a repository",
        );
        expect(() =>
            parseTrackedRepository('codeberg:redict/redict:7.3.6'),
        ).toThrow("isn't a repository");
    });
});
