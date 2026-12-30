/**
 * RSS and Atom feeds for dashboards and a search page's home, their items merged newest first.
 *
 * - render shows the panel at once, so a slow feed never holds up the page.
 * - stream fills it in with the feeds' items.
 */

import { Eta } from 'eta';
import type {
    ExtensionContext,
    SearchLocale,
    DashboardWidgetExtension,
    DashboardWidgetRequest,
} from '../vendor-types.js';
import { type Feed, type FeedItem, parseFeed } from './feed-parser.ts';

const CACHE_TTL_MS = 15 * 60 * 1000;
// Bumped when Feed changes, so older cached feeds aren't rendered.
const CACHE_KEY_PREFIX = 'v1:';
const DEFAULT_ITEM_COUNT = 5;
const FEED_ACCEPT_HEADER =
    'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.8';

const eta = new Eta({ views: `${import.meta.dirname}/views`, cache: true });

interface FeedSettings {
    feedUrls: string[];
    itemCount: number;
    showImages: boolean;
    showSummaries: boolean;
    openInNewTab: boolean;
}

interface LoadedFeed {
    // Its place among the set feeds, e.g. "feed-2", for the tabs to pick its items by.
    id: string;
    url: string;
    feed: Feed;
}

interface SourcedItem extends FeedItem {
    feedId: string;
    // The feed's title, or its host without one.
    feedName: string;
}

interface FeedTab {
    feedId: string;
    feedName: string;
    items: ShownItem[];
}

interface ShownItem extends SourcedItem {
    // How long ago it was published, e.g. "3 hours ago". Empty without a date.
    publishedAgo: string;
}

export default {
    type: 'dashboard-widget',
    id: 'rss-feed',
    name: 'RSS Feed',
    render,
    stream,
} satisfies DashboardWidgetExtension;

function render(
    _request: DashboardWidgetRequest,
    context: ExtensionContext,
): Promise<string> {
    const settings = readSettings(context);

    if (settings.feedUrls.length === 0) {
        return Promise.resolve(renderMessage('No feeds yet. Add one to "feeds", e.g. https://hnrss.org/frontpage.'));
    }

    return Promise.resolve(eta.render('shell', {}));
}

/**
 * The whole panel with the items of every feed that loaded, or with why none did.
 */
async function* stream(
    request: DashboardWidgetRequest,
    context: ExtensionContext,
): AsyncGenerator<string> {
    const settings = readSettings(context);

    if (settings.feedUrls.length === 0) return;

    const results = await Promise.allSettled(
        settings.feedUrls.map((url) => lookUpFeed(url, request.signal, context)),
    );
    const loadedFeeds: LoadedFeed[] = [];
    const failedUrls: string[] = [];
    let firstFailure: unknown;

    results.forEach((result, index) => {
        const url = settings.feedUrls[index];

        if (result.status === 'fulfilled') {
            loadedFeeds.push({ id: `feed-${index}`, url, feed: result.value });
            return;
        }

        failedUrls.push(url);
        firstFailure ??= result.reason;
    });

    if (loadedFeeds.length === 0) {
        yield renderMessage(describeFailure(settings, firstFailure));
        return;
    }

    yield renderFeeds(loadedFeeds, failedUrls, settings, request.locale);
}

function readSettings(context: ExtensionContext): FeedSettings {
    const { settings } = context;

    return {
        feedUrls: readFeedUrls(settings.feeds),
        itemCount: readItemCount(settings.item_count),
        showImages: settings.show_images !== false,
        showSummaries: settings.show_summaries !== false,
        openInNewTab: settings.open_in_new_tab === true,
    };
}

/**
 * The saved feed URLs, without blanks or repeats.
 */
function readFeedUrls(value: unknown): string[] {
    if (!Array.isArray(value)) return [];

    const feedUrls = value
        .filter((url): url is string => typeof url === 'string')
        .map((url) => url.trim())
        .filter(Boolean);

    return [...new Set(feedUrls)];
}

function readItemCount(value: unknown): number {
    const isPositiveInteger = typeof value === 'number' && Number.isInteger(value) && value > 0;

    return isPositiveInteger ? value : DEFAULT_ITEM_COUNT;
}

/**
 * The feed, cached. Failures aren't, so a feed that was down is tried again next time.
 */
async function lookUpFeed(
    feedUrl: string,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<Feed> {
    const cacheKey = CACHE_KEY_PREFIX + feedUrl;
    const cached = await context.cache.get<Feed>(cacheKey);

    if (cached !== undefined) return cached;

    const feed = await fetchFeed(feedUrl, signal, context);

    await context.cache.set(cacheKey, feed, CACHE_TTL_MS);

    return feed;
}

async function fetchFeed(
    feedUrl: string,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<Feed> {
    const response = await context.fetch(feedUrl, {
        headers: { Accept: FEED_ACCEPT_HEADER },
        signal,
    });

    if (!response.ok) {
        throw new Error(`The feed responded with ${response.status}`);
    }

    return parseFeed(await response.text(), feedUrl);
}

function renderFeeds(
    loadedFeeds: LoadedFeed[],
    failedUrls: string[],
    settings: FeedSettings,
    locale: SearchLocale,
): string {
    const relativeTimeFormat = new Intl.RelativeTimeFormat(toLanguageTag(locale) || undefined, {
        numeric: 'auto',
    });
    const toShownItems = (items: SourcedItem[]): ShownItem[] =>
        showNewest(items, settings.itemCount, relativeTimeFormat);

    return eta.render('feed', {
        items: toShownItems(mergeNewestFirst(loadedFeeds)),
        tabs: createTabs(loadedFeeds, toShownItems),
        failedFeedNames: failedUrls.map(hostOf),
        showImages: settings.showImages,
        showSummaries: settings.showSummaries,
        openInNewTab: settings.openInNewTab,
    });
}

function showNewest(
    items: SourcedItem[],
    itemCount: number,
    relativeTimeFormat: Intl.RelativeTimeFormat,
): ShownItem[] {
    const now = Date.now();

    return items.slice(0, itemCount).map((item) => ({
        ...item,
        publishedAgo: formatPublishedAgo(item.publishedAt, now, relativeTimeFormat),
    }));
}

/**
 * A tab for each feed with items, in the set order, holding as many of the feed's own items as the whole list.
 */
function createTabs(
    loadedFeeds: LoadedFeed[],
    toShownItems: (items: SourcedItem[]) => ShownItem[],
): FeedTab[] {
    return loadedFeeds
        .filter(({ feed }) => feed.items.length > 0)
        .map((loadedFeed) => {
            const items = toShownItems(mergeNewestFirst([loadedFeed]));

            return { feedId: loadedFeed.id, feedName: items[0].feedName, items };
        });
}

/**
 * Every feed's items in one list, newest first. Items without a date go last, in their feed's order.
 */
function mergeNewestFirst(loadedFeeds: LoadedFeed[]): SourcedItem[] {
    const items = loadedFeeds.flatMap(({ id, url, feed }) =>
        feed.items.map((item) => ({ ...item, feedId: id, feedName: feed.title || hostOf(url) })),
    );

    // ISO 8601 dates in UTC sort as text, and an empty one sorts below any date.
    return items.sort((first, second) => {
        if (first.publishedAt === second.publishedAt) return 0;

        return first.publishedAt < second.publishedAt ? 1 : -1;
    });
}

function hostOf(url: string): string {
    try {
        return new URL(url).hostname;
    } catch {
        return url;
    }
}

function describeFailure(settings: FeedSettings, error: unknown): string {
    const reason = error instanceof Error ? error.message : String(error);
    const summary =
        settings.feedUrls.length === 1 ? "Couldn't load the feed." : "Couldn't load any of the feeds.";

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
