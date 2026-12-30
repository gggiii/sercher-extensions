import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExtensionContext } from '../vendor-types.js';
import reddit from './index.js';
import { parseSubredditListing } from './subreddit-listing.js';

interface PostFixture {
    title: string;
    createdAt: string;
    score?: number;
    comments?: number;
    thumbnail?: string;
    stickied?: boolean;
    over18?: boolean;
}

function listing(subredditName: string, posts: PostFixture[]): unknown {
    return {
        kind: 'Listing',
        data: {
            children: posts.map((post, index) => ({
                kind: 't3',
                data: {
                    title: post.title,
                    permalink: `/r/${subredditName}/comments/${index}/post/`,
                    subreddit_name_prefixed: `r/${subredditName}`,
                    created_utc: Date.parse(post.createdAt) / 1000,
                    score: post.score ?? 10,
                    num_comments: post.comments ?? 2,
                    thumbnail: post.thumbnail ?? 'self',
                    stickied: post.stickied ?? false,
                    over_18: post.over18 ?? false,
                },
            })),
        },
    };
}

const LISTINGS: Record<string, unknown> = {
    selfhosted: listing('selfhosted', [
        {
            title: 'Pinned rules',
            createdAt: '2026-12-01T00:00:00Z',
            stickied: true,
        },
        {
            title: 'Selfhosted first',
            createdAt: '2026-12-14T09:00:00Z',
            score: 1234,
            comments: 1,
        },
        {
            title: 'Selfhosted second',
            createdAt: '2026-12-15T11:00:00Z',
            thumbnail: 'https://b.thumbs.redditmedia.com/a.jpg',
        },
    ]),
    homelab: listing('homelab', [
        { title: 'Homelab first', createdAt: '2026-12-13T09:00:00Z' },
        {
            title: 'Homelab second',
            createdAt: '2026-12-15T09:00:00Z',
            thumbnail: 'https://b.thumbs.redditmedia.com/b.jpg',
            over18: true,
        },
    ]),
};

type Fetch = ExtensionContext['fetch'];

// Shaped like Reddit's own page: a script that works out the solution, and the form it submits.
const CHALLENGE_PAGE = `<html>
<script>var e=document.forms[0],n=(await(async e=>e+e)("abc123"));e.elements.namedItem("solution").value=n,e.requestSubmit()</script>
<form hidden method="GET" action="/">
    <input type="hidden" name="solution" />
    <input type="hidden" name="js_challenge" value="1"/>
    <input type="hidden" name="jsc_token" value="jsc123"/>
</form>
</html>`;
const GUEST_TOKEN = 'guest-token-1';

/**
 * Reddit's sign-in check on www.reddit.com, and listings on oauth.reddit.com that take only the token it hands out.
 */
function createReddit({ challengePage = CHALLENGE_PAGE } = {}) {
    const listingUrls: URL[] = [];
    let checkCount = 0;
    const fetch: Fetch = (input, init) => {
        const url = new URL(String(input));

        if (url.host === 'www.reddit.com') {
            checkCount += url.searchParams.has('solution') ? 0 : 1;

            return Promise.resolve(answerCheck(url, challengePage));
        }

        listingUrls.push(url);

        if (
            new Headers(init?.headers).get('Authorization') !==
            `Bearer ${GUEST_TOKEN}`
        ) {
            return Promise.resolve(new Response('', { status: 401 }));
        }

        return Promise.resolve(answerListing(url.pathname.split('/')[2]));
    };

    return { fetch, listingUrls, checkCount: () => checkCount };
}

function answerCheck(url: URL, challengePage: string): Response {
    if (!url.searchParams.has('solution')) return new Response(challengePage);

    const isSolved =
        url.search === '?solution=abc123abc123&js_challenge=1&jsc_token=jsc123';
    const headers = isSolved
        ? { 'Set-Cookie': `token_v2=${GUEST_TOKEN}; Path=/; Secure` }
        : undefined;

    return new Response('<html></html>', { headers });
}

function answerListing(subredditName: string): Response {
    if (subredditName === 'private')
        return Response.json({ reason: 'private' }, { status: 403 });
    if (subredditName === 'blocked')
        return new Response('<html>blocked</html>', { status: 403 });

    const body = LISTINGS[subredditName];

    return body ? Response.json(body) : new Response('', { status: 404 });
}

function createContext(
    settings: ExtensionContext['settings'] = {},
    fetch: Fetch = createReddit().fetch,
): ExtensionContext {
    const cached = new Map<string, unknown>();

    return {
        fetch,
        cache: {
            get: <T>(key: string) =>
                Promise.resolve(cached.get(key) as T | undefined),
            set: (key, value) => Promise.resolve(void cached.set(key, value)),
            delete: (key) => Promise.resolve(void cached.delete(key)),
        },
        settings: { subreddits: ['selfhosted', 'homelab'], ...settings },
    };
}

async function streamToHtml(context: ExtensionContext): Promise<string> {
    let html = '';

    for await (const piece of reddit.stream(
        { locale: { language: 'en' } },
        context,
    ))
        html += piece;

    return html;
}

/**
 * The markup of one tab's list, up to the next tab's.
 */
function panelOf(html: string, subredditId: string): string {
    return html
        .split(`data-reddit-panel="${subredditId}"`)[1]
        .split('data-reddit-panel')[0];
}

function inOrder(html: string, titles: string[]): boolean {
    const positions = titles.map((title) => html.indexOf(title));

    return positions.every(
        (position, index) =>
            position >= 0 && (index === 0 || position > positions[index - 1]),
    );
}

describe('reddit widget', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-12-15T12:00:00Z'));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('asks for subreddits while there are none, blank ones included', async () => {
        const noSubreddits = createContext({ subreddits: [' '] });

        expect(await reddit.render({ locale: {} }, noSubreddits)).toContain(
            'No subreddits yet.',
        );
        expect(await streamToHtml(noSubreddits)).toBe('');
    });

    it('renders a loading panel for the stream to fill in', async () => {
        const html = await reddit.render({ locale: {} }, createContext());

        expect(html).toContain('data-stream-target');
        expect(html).toContain('Loading…');
    });

    it('fetches each subreddit\'s listing once, without "r/" or repeats', async () => {
        const { fetch, listingUrls } = createReddit();

        await streamToHtml(
            createContext(
                {
                    subreddits: [
                        'r/selfhosted',
                        'https://www.reddit.com/r/homelab/',
                        'SelfHosted',
                    ],
                    sort: 'top',
                },
                fetch,
            ),
        );

        expect(listingUrls.map((url) => url.pathname)).toEqual([
            '/r/selfhosted/top.json',
            '/r/homelab/top.json',
        ]);
        expect(listingUrls[0].searchParams.get('t')).toBe('day');
        expect(listingUrls[0].searchParams.get('raw_json')).toBe('1');
    });

    it('takes turns between subreddits in the list of all posts, leaving out pinned ones', async () => {
        const allPosts = panelOf(await streamToHtml(createContext()), 'all');

        expect(
            inOrder(allPosts, [
                'Selfhosted first',
                'Homelab first',
                'Selfhosted second',
                'Homelab second',
            ]),
        ).toBe(true);
        expect(allPosts).not.toContain('Pinned rules');
        expect(allPosts).toContain(
            '<span class="reddit-subreddit">r/selfhosted</span>',
        );
    });

    it('goes newest first in the list of all posts when sorted by new', async () => {
        const allPosts = panelOf(
            await streamToHtml(createContext({ sort: 'new' })),
            'all',
        );

        expect(
            inOrder(allPosts, [
                'Selfhosted second',
                'Homelab second',
                'Selfhosted first',
                'Homelab first',
            ]),
        ).toBe(true);
    });

    it('shows a tab for all posts and one for each subreddit, each with as many of its own posts as set', async () => {
        const html = await streamToHtml(createContext({ post_count: 1 }));

        expect(html).toContain('data-reddit-tab="all">All</button>');
        expect(html).toContain(
            'data-reddit-tab="subreddit-0">r/selfhosted</button>',
        );
        expect(html).toContain(
            'data-reddit-tab="subreddit-1">r/homelab</button>',
        );
        expect(html).toContain(
            '<div class="reddit-panel is-active" data-reddit-panel="all">',
        );
        expect(panelOf(html, 'all')).not.toContain('Homelab first');
        expect(panelOf(html, 'subreddit-1')).toContain('Homelab first');
        expect(panelOf(html, 'subreddit-1')).not.toContain('reddit-subreddit');
    });

    it('links each post to its comments, with its points, comments, age and thumbnail', async () => {
        const html = await streamToHtml(createContext());

        expect(html).toContain(
            'href="https://www.reddit.com/r/selfhosted/comments/1/post/"',
        );
        expect(html).toContain(
            '<span class="reddit-stat">1.2K points</span><span class="reddit-stat">1 comment</span>',
        );
        expect(html).toContain(
            '<time datetime="2026-12-15T11:00:00.000Z">1 hour ago</time>',
        );
        expect(html).toContain('src="https://b.thumbs.redditmedia.com/a.jpg"');
        expect(html).not.toContain('b.jpg');
    });

    it('leaves out thumbnails when turned off and opens posts in a new tab when set to', async () => {
        const html = await streamToHtml(
            createContext({ show_thumbnails: false, open_in_new_tab: true }),
        );

        expect(html).not.toContain('reddit-thumbnail');
        expect(html).toContain('target="_blank" rel="noopener noreferrer"');
    });

    it('shows no tabs or subreddit names with only one subreddit', async () => {
        const html = await streamToHtml(
            createContext({ subreddits: ['selfhosted'] }),
        );

        expect(html).not.toContain('tab-bar');
        expect(html).not.toContain('reddit-subreddit');
    });

    it("names the subreddits that couldn't load beside those that did", async () => {
        const html = await streamToHtml(
            createContext({ subreddits: ['selfhosted', 'missing'] }),
        );

        expect(html).toContain('Selfhosted first');
        expect(html).toContain("Couldn't load r/missing.");
    });

    it('says why no subreddit could load', async () => {
        expect(
            await streamToHtml(createContext({ subreddits: ['missing'] })),
        ).toContain(
            'Couldn&#39;t load the subreddit. Reddit has no subreddit r/missing.',
        );
        expect(
            await streamToHtml(createContext({ subreddits: ['not a name'] })),
        ).toContain('r/not a name isn&#39;t a subreddit&#39;s name.');
    });

    it('tells a private subreddit apart from Reddit blocking the server', async () => {
        expect(
            await streamToHtml(createContext({ subreddits: ['private'] })),
        ).toContain('r/private is private.');
        expect(
            await streamToHtml(createContext({ subreddits: ['blocked'] })),
        ).toContain('Reddit blocked the request.');
    });

    it("fetches a subreddit once while it's cached", async () => {
        const { fetch, listingUrls } = createReddit();
        const context = createContext({ subreddits: ['selfhosted'] }, fetch);

        await streamToHtml(context);
        await streamToHtml(context);

        expect(listingUrls).toHaveLength(1);
    });

    it("passes Reddit's sign-in check once for every subreddit, keeping the token for later", async () => {
        const { fetch, checkCount } = createReddit();
        const context = createContext({}, fetch);

        await streamToHtml(context);
        await streamToHtml(context);

        expect(checkCount()).toBe(1);
        expect(await context.cache.get('guest-token')).toBe(GUEST_TOKEN);
    });

    it("says why when Reddit's sign-in check can't be passed", async () => {
        const html = await streamToHtml(
            createContext(
                {},
                createReddit({ challengePage: '<html></html>' }).fetch,
            ),
        );

        expect(html).toContain(
            'Couldn&#39;t load any of the subreddits. Reddit&#39;s sign-in check has changed, so the widget can&#39;t pass it.',
        );
    });

    it('forgets a guest token Reddit turns down, so the next load gets a new one', async () => {
        const context = createContext({ subreddits: ['selfhosted'] });

        await context.cache.set('guest-token', 'expired-token', 1000);

        expect(await streamToHtml(context)).toContain(
            'Reddit turned down the widget&#39;s guest token',
        );
        expect(await context.cache.get('guest-token')).toBeUndefined();
        expect(await streamToHtml(context)).toContain('Selfhosted first');
    });
});

describe('parseSubredditListing', () => {
    it('skips listings of things other than posts, as for a missing subreddit', () => {
        const parsed = parseSubredditListing({
            kind: 'Listing',
            data: {
                children: [{ kind: 't5', data: { title: 'A subreddit' } }],
            },
        });

        expect(parsed).toEqual({ subredditName: '', posts: [] });
    });

    it("throws for a response that isn't a listing", () => {
        expect(() => parseSubredditListing({ error: 403 })).toThrow(
            'Reddit sent something other than a list of posts',
        );
    });
});
