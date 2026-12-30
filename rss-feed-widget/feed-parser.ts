/**
 * Reads RSS 2.0, RSS 1.0 and Atom feeds into one shape.
 */

import * as cheerio from 'cheerio';
import type { CheerioAPI } from 'cheerio';

// Enough for a few lines of the widget's clamped description, so the cache stays small.
const MAX_SUMMARY_LENGTH = 400;
// More than anyone would show, so a huge feed isn't cached whole.
const MAX_ITEMS = 50;

const FEED_ROOT_SELECTOR = 'rss, feed, rdf\\:RDF';

// An item or entry element. Cheerio doesn't export the element type itself.
type FeedElement = ReturnType<ReturnType<CheerioAPI['root']>['children']>;

export interface FeedItem {
    title: string;
    url: string;
    // Plain text, without the feed's HTML. Empty when the feed has none.
    summary: string;
    // ISO 8601. Empty when the feed has no date or one that can't be read.
    publishedAt: string;
    // Empty when the feed has no picture for the item.
    imageUrl: string;
}

export interface Feed {
    // Empty when the feed has no title.
    title: string;
    items: FeedItem[];
}

/**
 * The feed's title and items. Throws for a document that isn't a feed, such as a site's home page.
 */
export function parseFeed(xml: string, feedUrl: string): Feed {
    const $ = cheerio.load(xml, { xml: true });

    if ($(FEED_ROOT_SELECTOR).length === 0) {
        throw new Error('The URL is not an RSS or Atom feed');
    }

    const isAtom = $('feed > entry').length > 0;
    const itemElements = isAtom ? $('feed > entry') : $('item');

    return {
        title: readFeedTitle($, isAtom),
        items: itemElements
            .toArray()
            .map((element) => readItem($(element), isAtom, feedUrl))
            .filter((item) => item.title && item.url)
            .slice(0, MAX_ITEMS),
    };
}

function readFeedTitle($: CheerioAPI, isAtom: boolean): string {
    const titleElement = isAtom ? $('feed > title') : $('channel > title');

    return collapseWhitespace(titleElement.first().text());
}

function readItem(
    item: FeedElement,
    isAtom: boolean,
    feedUrl: string,
): FeedItem {
    const url = toHttpUrl(
        isAtom ? readAtomLink(item) : childText(item, 'link'),
        feedUrl,
    );
    const summaryHtml = readSummaryHtml(item, isAtom);

    return {
        title: collapseWhitespace(htmlToText(childText(item, 'title'))),
        url,
        summary: truncate(collapseWhitespace(htmlToText(summaryHtml))),
        publishedAt: readPublishedAt(item, isAtom),
        imageUrl: toHttpUrl(readImageSource(item, summaryHtml), url || feedUrl),
    };
}

/**
 * The entry's page: its link marked alternate, or else its link without a rel, which means the same.
 */
function readAtomLink(entry: FeedElement): string {
    const links = entry.children('link');
    const alternate = links.filter('[rel="alternate"]').first();
    const withoutRel = links.filter(':not([rel])').first();

    return (alternate.attr('href') ?? withoutRel.attr('href') ?? '').trim();
}

function readSummaryHtml(item: FeedElement, isAtom: boolean): string {
    const candidates = isAtom
        ? ['summary', 'content']
        : ['description', 'content\\:encoded'];

    return candidates.map((name) => childText(item, name)).find(Boolean) ?? '';
}

function readPublishedAt(item: FeedElement, isAtom: boolean): string {
    const candidates = isAtom
        ? ['published', 'updated']
        : ['pubDate', 'dc\\:date'];
    const dateText = candidates
        .map((name) => childText(item, name))
        .find(Boolean);

    return dateText ? toIsoDate(dateText) : '';
}

/**
 * The item's picture from Media RSS, an image enclosure, or else the first image in its summary.
 */
function readImageSource(item: FeedElement, summaryHtml: string): string {
    const mediaThumbnail = item.find('media\\:thumbnail').first().attr('url');
    const mediaImage = item
        .find('media\\:content')
        .filter((_index, element) => isImageMedia(element.attribs))
        .first()
        .attr('url');
    const imageEnclosure = item
        .children('enclosure[type^="image/"]')
        .first()
        .attr('url');

    return (
        mediaThumbnail ??
        mediaImage ??
        imageEnclosure ??
        findFirstImageSource(summaryHtml) ??
        ''
    ).trim();
}

function isImageMedia(attributes: Record<string, string>): boolean {
    const { medium, type } = attributes;

    if (medium) return medium === 'image';
    if (type) return type.startsWith('image/');

    // Without either, a picture is the likeliest, and feeds often leave both out.
    return true;
}

function findFirstImageSource(html: string): string | undefined {
    if (!html) return undefined;

    return cheerio.load(html)('img[src]').first().attr('src');
}

function childText(item: FeedElement, name: string): string {
    return item.children(name).first().text().trim();
}

function htmlToText(html: string): string {
    if (!html) return '';

    return cheerio.load(html).root().text();
}

function collapseWhitespace(text: string): string {
    return text.replace(/\s+/g, ' ').trim();
}

function truncate(text: string): string {
    if (text.length <= MAX_SUMMARY_LENGTH) return text;

    return `${text.slice(0, MAX_SUMMARY_LENGTH).trimEnd()}…`;
}

function toIsoDate(dateText: string): string {
    const date = new Date(dateText);

    return Number.isNaN(date.getTime()) ? '' : date.toISOString();
}

/**
 * The address resolved against the base, as relative links are allowed in feeds. Empty unless it's http(s).
 */
function toHttpUrl(address: string, baseUrl: string): string {
    if (!address) return '';

    try {
        const url = new URL(address, baseUrl);

        return url.protocol === 'http:' || url.protocol === 'https:'
            ? url.href
            : '';
    } catch {
        return '';
    }
}
