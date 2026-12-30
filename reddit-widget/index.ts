/**
 * The posts of subreddits for dashboards, merged into one list with a tab for each subreddit.
 *
 * - Each subreddit's posts come from its JSON listing, read as a signed-out visitor, so no account is needed.
 * - render shows the panel at once, so a slow subreddit never holds up the page. stream fills it in.
 */

import { Eta } from 'eta';
import type {
    ExtensionContext,
    SearchLocale,
    DashboardWidgetExtension,
    DashboardWidgetRequest,
} from '../vendor-types.js';
import { BROWSER_USER_AGENT, forgetGuestToken, lookUpGuestToken } from './guest-token.ts';
import { parseSubredditListing, type SubredditListing, type SubredditPost } from './subreddit-listing.ts';

type PostSort = 'hot' | 'new' | 'top' | 'rising';

interface RedditSettings {
    subredditNames: string[];
    sort: PostSort;
    postCount: number;
    showThumbnails: boolean;
    openInNewTab: boolean;
}

interface LoadedSubreddit {
    // Its place among the set subreddits, e.g. "subreddit-2", for the tabs to pick its posts by.
    id: string;
    // e.g. "r/selfhosted", as Reddit spells it, or as set while it has no posts.
    name: string;
    posts: SubredditPost[];
}

interface SourcedPost extends SubredditPost {
    subredditName: string;
}

interface ShownPost extends SourcedPost {
    // How long ago it was posted, e.g. "3 hours ago". Empty without a date.
    publishedAgo: string;
    // e.g. ["1.2K points", "340 comments"].
    statParts: string[];
}

interface SubredditTab {
    subredditId: string;
    subredditName: string;
    posts: ShownPost[];
}

// Signed out, only oauth.reddit.com still serves listings, to a guest token. See guest-token.ts.
const LISTING_URL = 'https://oauth.reddit.com/r';
const SORTS: PostSort[] = ['hot', 'new', 'top', 'rising'];
const DEFAULT_SORT: PostSort = 'hot';
// Reddit's most per request. Pinned posts are dropped from it, so a few spare are welcome.
const FETCHED_POST_LIMIT = 50;
const DEFAULT_POST_COUNT = 5;
const MAX_POST_COUNT = 40;
const CACHE_TTL_MS = 15 * 60 * 1000;
// Bumped when SubredditListing changes, so older cached listings aren't rendered.
const CACHE_KEY_PREFIX = 'v1:';
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_TOO_MANY_REQUESTS = 429;
// Subreddit names are letters, digits and underscores, so anything else can't name one.
const SUBREDDIT_NAME_PATTERN = /^[A-Za-z0-9_]+$/;

const eta = new Eta({ views: `${import.meta.dirname}/views`, cache: true });

export default {
    type: 'dashboard-widget',
    id: 'reddit',
    name: 'Reddit',
    render,
    stream,
} satisfies DashboardWidgetExtension;

function render(_request: DashboardWidgetRequest, context: ExtensionContext): Promise<string> {
    const settings = readSettings(context);

    if (settings.subredditNames.length === 0) {
        return Promise.resolve(renderMessage('No subreddits yet. Add one to "subreddits", e.g. selfhosted.'));
    }

    return Promise.resolve(eta.render('shell', {}));
}

/**
 * The whole panel with the posts of every subreddit that loaded, or with why none did.
 */
async function* stream(request: DashboardWidgetRequest, context: ExtensionContext): AsyncGenerator<string> {
    const settings = readSettings(context);

    if (settings.subredditNames.length === 0) return;

    // Looked up once before the listings, so they don't each pass Reddit's check at the same time.
    let guestToken: string;

    try {
        guestToken = await lookUpGuestToken(request.signal, context);
    } catch (error) {
        yield renderMessage(describeFailure(settings, error));
        return;
    }

    const results = await Promise.allSettled(
        settings.subredditNames.map((name) => lookUpListing(name, settings.sort, guestToken, request.signal, context)),
    );
    const loadedSubreddits: LoadedSubreddit[] = [];
    const failedNames: string[] = [];
    let firstFailure: unknown;

    results.forEach((result, index) => {
        const name = `r/${settings.subredditNames[index]}`;

        if (result.status === 'fulfilled') {
            loadedSubreddits.push(toLoadedSubreddit(`subreddit-${index}`, name, result.value));
            return;
        }

        failedNames.push(name);
        firstFailure ??= result.reason;
    });

    if (loadedSubreddits.length === 0) {
        yield renderMessage(describeFailure(settings, firstFailure));
        return;
    }

    yield renderPosts(loadedSubreddits, failedNames, settings, request.locale);
}

function readSettings(context: ExtensionContext): RedditSettings {
    const { settings } = context;

    return {
        subredditNames: readSubredditNames(settings.subreddits),
        sort: readSort(settings.sort),
        postCount: readPostCount(settings.post_count),
        showThumbnails: settings.show_thumbnails !== false,
        openInNewTab: settings.open_in_new_tab === true,
    };
}

/**
 * The saved subreddit names without "r/" or blanks, and without repeats, which Reddit doesn't tell apart by case.
 */
function readSubredditNames(value: unknown): string[] {
    if (!Array.isArray(value)) return [];

    const names = value
        .filter((name): name is string => typeof name === 'string')
        .map(stripSubredditPrefix)
        .filter(Boolean);
    const seenLowercaseNames = new Set<string>();

    return names.filter((name) => {
        const lowercaseName = name.toLowerCase();

        if (seenLowercaseNames.has(lowercaseName)) return false;

        seenLowercaseNames.add(lowercaseName);

        return true;
    });
}

/**
 * "selfhosted" for "selfhosted", "r/selfhosted", "/r/selfhosted/" or its address on Reddit.
 */
function stripSubredditPrefix(name: string): string {
    return name
        .trim()
        .replace(/^https?:\/\/(www\.|old\.)?reddit\.com/i, '')
        .replace(/^\/?r\//i, '')
        .replace(/\/+$/, '');
}

function readSort(value: unknown): PostSort {
    return SORTS.find((sort) => sort === value) ?? DEFAULT_SORT;
}

function readPostCount(value: unknown): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) return DEFAULT_POST_COUNT;

    return Math.min(value, MAX_POST_COUNT);
}

/**
 * The subreddit's listing, cached. Failures aren't, so a subreddit that was down is tried again next time.
 */
async function lookUpListing(
    subredditName: string,
    sort: PostSort,
    guestToken: string,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<SubredditListing> {
    const cacheKey = `${CACHE_KEY_PREFIX}${sort}:${subredditName.toLowerCase()}`;
    const cached = await context.cache.get<SubredditListing>(cacheKey);

    if (cached !== undefined) return cached;

    const listing = await fetchListing(subredditName, sort, guestToken, signal, context);

    await context.cache.set(cacheKey, listing, CACHE_TTL_MS);

    return listing;
}

async function fetchListing(
    subredditName: string,
    sort: PostSort,
    guestToken: string,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<SubredditListing> {
    if (!SUBREDDIT_NAME_PATTERN.test(subredditName)) throw new Error(`r/${subredditName} isn't a subreddit's name`);

    const response = await context.fetch(listingUrl(subredditName, sort), {
        headers: { Accept: 'application/json', Authorization: `Bearer ${guestToken}`, 'User-Agent': BROWSER_USER_AGENT },
        signal,
    });

    if (response.status === HTTP_UNAUTHORIZED) {
        await forgetGuestToken(context);
        throw new Error("Reddit turned down the widget's guest token, so it gets a new one next time");
    }

    if (response.status === HTTP_FORBIDDEN) throw new Error(await describeForbidden(subredditName, response));
    if (!response.ok) throw new Error(describeErrorStatus(subredditName, response.status));

    return parseSubredditListing(await response.json());
}

function listingUrl(subredditName: string, sort: PostSort): string {
    // raw_json keeps Reddit from escaping &, < and > in titles and thumbnail addresses.
    const query = new URLSearchParams({ limit: String(FETCHED_POST_LIMIT), raw_json: '1' });

    if (sort === 'top') query.set('t', 'day');

    return `${LISTING_URL}/${subredditName}/${sort}.json?${query}`;
}

/**
 * A private subreddit's 403 comes with Reddit's JSON reason. Reddit blocking the widget itself comes as a page without one.
 */
async function describeForbidden(subredditName: string, response: Response): Promise<string> {
    const body = await response.json().catch(() => undefined) as { reason?: unknown } | undefined;

    if (body?.reason === 'private') return `r/${subredditName} is private`;
    if (typeof body?.reason === 'string') return `Reddit refused r/${subredditName}: ${body.reason}`;

    return 'Reddit blocked the request';
}

function describeErrorStatus(subredditName: string, status: number): string {
    if (status === HTTP_NOT_FOUND) return `Reddit has no subreddit r/${subredditName}`;
    if (status === HTTP_TOO_MANY_REQUESTS) return 'Reddit asked to slow down, so try again in a few minutes';

    return `Reddit responded with ${status}`;
}

function toLoadedSubreddit(id: string, setName: string, listing: SubredditListing): LoadedSubreddit {
    return { id, name: listing.subredditName || setName, posts: listing.posts };
}

function renderPosts(
    loadedSubreddits: LoadedSubreddit[],
    failedNames: string[],
    settings: RedditSettings,
    locale: SearchLocale,
): string {
    const languageTag = toLanguageTag(locale) || undefined;
    const formats = {
        relativeTime: new Intl.RelativeTimeFormat(languageTag, { numeric: 'auto' }),
        compactNumber: new Intl.NumberFormat(languageTag, { notation: 'compact' }),
    };
    const toShownPosts = (posts: SourcedPost[]): ShownPost[] =>
        posts.slice(0, settings.postCount).map(toShownPost(Date.now(), formats));

    return eta.render('posts', {
        posts: toShownPosts(mergePosts(loadedSubreddits, settings.sort)),
        tabs: createTabs(loadedSubreddits, toShownPosts),
        failedNames,
        showThumbnails: settings.showThumbnails,
        openInNewTab: settings.openInNewTab,
    });
}

/**
 * A tab for each subreddit with posts, in the set order, holding as many of its own posts as the whole list.
 */
function createTabs(
    loadedSubreddits: LoadedSubreddit[],
    toShownPosts: (posts: SourcedPost[]) => ShownPost[],
): SubredditTab[] {
    return loadedSubreddits
        .filter(({ posts }) => posts.length > 0)
        .map((subreddit) => ({
            subredditId: subreddit.id,
            subredditName: subreddit.name,
            posts: toShownPosts(sourcePosts(subreddit)),
        }));
}

/**
 * Every subreddit's posts in one list: newest first for New, and otherwise taking turns, so each keeps its own ranking.
 */
function mergePosts(loadedSubreddits: LoadedSubreddit[], sort: PostSort): SourcedPost[] {
    const postsBySubreddit = loadedSubreddits.map(sourcePosts);

    if (sort === 'new') return sortNewestFirst(postsBySubreddit.flat());

    return takeTurns(postsBySubreddit);
}

function sourcePosts(subreddit: LoadedSubreddit): SourcedPost[] {
    return subreddit.posts.map((post) => ({ ...post, subredditName: subreddit.name }));
}

function sortNewestFirst(posts: SourcedPost[]): SourcedPost[] {
    // ISO 8601 dates in UTC sort as text, and an empty one sorts below any date.
    return posts.sort((first, second) => {
        if (first.publishedAt === second.publishedAt) return 0;

        return first.publishedAt < second.publishedAt ? 1 : -1;
    });
}

/**
 * The first post of each list, then the second of each, and so on.
 */
function takeTurns(postLists: SourcedPost[][]): SourcedPost[] {
    const longestLength = Math.max(...postLists.map((posts) => posts.length));
    const merged: SourcedPost[] = [];

    for (let index = 0; index < longestLength; index++) {
        for (const posts of postLists) {
            if (index < posts.length) merged.push(posts[index]);
        }
    }

    return merged;
}

function toShownPost(
    now: number,
    formats: { relativeTime: Intl.RelativeTimeFormat; compactNumber: Intl.NumberFormat },
): (post: SourcedPost) => ShownPost {
    return (post) => ({
        ...post,
        publishedAgo: formatPublishedAgo(post.publishedAt, now, formats.relativeTime),
        statParts: [
            countWithUnit(post.score, 'point', formats.compactNumber),
            countWithUnit(post.commentCount, 'comment', formats.compactNumber),
        ],
    });
}

/**
 * "1 point", "12 points" or "1.2K points".
 */
function countWithUnit(count: number, unit: string, compactNumber: Intl.NumberFormat): string {
    const unitWithPlural = count === 1 ? unit : `${unit}s`;

    return `${compactNumber.format(count)} ${unitWithPlural}`;
}

function describeFailure(settings: RedditSettings, error: unknown): string {
    const reason = error instanceof Error ? error.message : String(error);
    const summary =
        settings.subredditNames.length === 1 ? "Couldn't load the subreddit." : "Couldn't load any of the subreddits.";

    return `${summary} ${reason}.`;
}

function renderMessage(message: string): string {
    return eta.render('message', { message });
}

const RELATIVE_TIME_UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
    ['year', 365 * 24 * 60 * 60 * 1000],
    ['month', 30 * 24 * 60 * 60 * 1000],
    ['week', 7 * 24 * 60 * 60 * 1000],
    ['day', 24 * 60 * 60 * 1000],
    ['hour', 60 * 60 * 1000],
    ['minute', 60 * 1000],
];

/**
 * "3 hours ago" in the largest unit that fits, as the server doesn't know the visitor's time zone for a date.
 */
export function formatPublishedAgo(
    publishedAt: string,
    now: number,
    relativeTimeFormat: Intl.RelativeTimeFormat,
): string {
    if (!publishedAt) return '';

    // A date a little in the future, from a clock that's off, reads as just now.
    const elapsedMs = Math.max(0, now - new Date(publishedAt).getTime());
    const unit = RELATIVE_TIME_UNITS.find(([, unitMs]) => elapsedMs >= unitMs);

    if (!unit) return relativeTimeFormat.format(0, 'minute');

    const [unitName, unitMs] = unit;

    return relativeTimeFormat.format(-Math.floor(elapsedMs / unitMs), unitName);
}

/**
 * "de-AT", or "de" without a region. Empty without either.
 */
function toLanguageTag({ language, region }: SearchLocale): string {
    return [language, region].filter(Boolean).join('-');
}
