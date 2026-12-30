/**
 * Yandex image search source.
 */

import * as cheerio from 'cheerio';
import type {
    ExtensionContext,
    ImageResult,
    SearchQuery,
    SourceExtension,
} from '../vendor-types.js';

const SEARCH_URL = 'https://yandex.com/images/search';

const USER_AGENT =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const CAPTCHA_FORM_SELECTOR = 'form[action*="checkcaptcha"]';
const PAGE_STATE_SELECTOR = '[data-state*="serpList"]';

// Yandex blurs thumbnails of explicit images through these query params.
const THUMBNAIL_BLUR_PARAMS = ['blur', 'shower'];

interface YandexPageState {
    initialState: { serpList: { items: YandexSerpItems } };
}

interface YandexSerpItems {
    keys: string[];
    entities: Record<string, YandexImage>;
}

interface YandexImage {
    origUrl?: string;
    image?: string;
    origWidth?: number;
    origHeight?: number;
    snippet?: { title?: string; url?: string };
}

async function search(
    query: SearchQuery,
    context: ExtensionContext,
): Promise<ImageResult[]> {
    const response = await context.fetch(buildSearchUrl(query), {
        signal: query.signal,
        headers: { 'User-Agent': USER_AGENT },
    });

    if (!response.ok) {
        throw new Error(`Yandex responded with ${response.status}`);
    }

    const results = parseImageResults(await response.text());

    return query.safeSearch ? results : results.map(unblurThumbnail);
}

function buildSearchUrl({ text, safeSearch, page }: SearchQuery): string {
    const params = new URLSearchParams({
        text,
        family: safeSearch ? 'yes' : 'no',
    });

    // p is the 0-based page index.
    if (page > 1) params.set('p', String(page - 1));

    return `${SEARCH_URL}?${params}`;
}

/**
 * The page's image results in the order Yandex ranked them. Throws on a captcha page or a page
 * without image data.
 */
export function parseImageResults(html: string): ImageResult[] {
    const { keys, entities } = readSerpItems(html);

    return keys
        .map((key) => toImageResult(entities[key]))
        .filter((result) => result !== null);
}

function readSerpItems(html: string): YandexSerpItems {
    // Results live as JSON in a data-state attribute, ordered by `keys`.
    const $ = cheerio.load(html);

    if ($(CAPTCHA_FORM_SELECTOR).length) {
        throw new Error('Yandex returned a captcha');
    }

    const pageState = $(PAGE_STATE_SELECTOR).first().attr('data-state');

    if (!pageState) throw new Error('Yandex returned no image data');

    return (JSON.parse(pageState) as YandexPageState).initialState.serpList
        .items;
}

function toImageResult(image: YandexImage | undefined): ImageResult | null {
    const pageUrl = image?.snippet?.url;

    if (!image?.origUrl || !image.image || !pageUrl) return null;

    return {
        url: pageUrl,
        title: image.snippet?.title ?? '',
        imageUrl: image.origUrl,
        thumbnailUrl: resolveProtocolRelativeUrl(image.image),
        width: image.origWidth,
        height: image.origHeight,
    };
}

/**
 * The result with its thumbnail's blur removed.
 */
export function unblurThumbnail(result: ImageResult): ImageResult {
    const thumbnail = new URL(result.thumbnailUrl);

    for (const param of THUMBNAIL_BLUR_PARAMS) {
        thumbnail.searchParams.delete(param);
    }

    return { ...result, thumbnailUrl: thumbnail.href };
}

function resolveProtocolRelativeUrl(url: string): string {
    // Thumbnails come protocol-relative, e.g. //avatars.mds.yandex.net/i?id=...
    return url.startsWith('//') ? `https:${url}` : url;
}

export default {
    type: 'source',
    id: 'yandex-images',
    name: 'Yandex',
    supportedTypes: ['image'],
    search,
} satisfies SourceExtension;
