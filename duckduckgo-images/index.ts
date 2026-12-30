/**
 * DuckDuckGo image search source.
 */

import type {
    ImageResult,
    ExtensionContext,
    SearchQuery,
    SourceExtension,
} from '../vendor-types.js';

const USER_AGENT =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE_URL = 'https://duckduckgo.com';
const SEARCH_TOKEN_PATTERN = /vqd=["']?([\d-]+)/;
const IMAGES_PER_PAGE = 100;
const SAFE_SEARCH_STRICT = '1';
const SAFE_SEARCH_OFF = '-1';

interface DuckDuckGoImage {
    title?: string;
    // The page the image is on.
    url?: string;
    // The full-size image.
    image?: string;
    thumbnail?: string;
    width?: number;
    height?: number;
}

interface DuckDuckGoImageResponse {
    results?: DuckDuckGoImage[];
}

async function search(
    query: SearchQuery,
    context: ExtensionContext,
): Promise<ImageResult[]> {
    const searchToken = await fetchSearchToken(query, context);
    const images = await fetchImages(query, searchToken, context);

    return parseImageResults(images);
}

/**
 * The per-query token the image endpoint requires, read from the search page.
 */
async function fetchSearchToken(
    { text, signal }: SearchQuery,
    context: ExtensionContext,
): Promise<string> {
    const params = new URLSearchParams({
        q: text,
        iax: 'images',
        ia: 'images',
    });
    const response = await context.fetch(`${BASE_URL}/?${params}`, {
        headers: { 'User-Agent': USER_AGENT },
        signal,
    });

    if (!response.ok) {
        throw new Error(`DuckDuckGo responded with ${response.status}`);
    }

    const searchToken = SEARCH_TOKEN_PATTERN.exec(await response.text())?.[1];

    if (!searchToken) throw new Error('DuckDuckGo returned no search token');

    return searchToken;
}

async function fetchImages(
    query: SearchQuery,
    searchToken: string,
    context: ExtensionContext,
): Promise<DuckDuckGoImage[]> {
    const params = buildImageSearchParams(query, searchToken);
    const response = await context.fetch(`${BASE_URL}/i.js?${params}`, {
        headers: { 'User-Agent': USER_AGENT, Referer: `${BASE_URL}/` },
        signal: query.signal,
    });

    if (!response.ok) {
        throw new Error(`DuckDuckGo images responded with ${response.status}`);
    }

    const { results } = (await response.json()) as DuckDuckGoImageResponse;

    if (!results) throw new Error('DuckDuckGo returned no image data');

    return results;
}

function buildImageSearchParams(
    { text, safeSearch, page }: SearchQuery,
    searchToken: string,
): URLSearchParams {
    const params = new URLSearchParams({
        // wt-wt is DuckDuckGo's "no region".
        l: 'wt-wt',
        o: 'json',
        q: text,
        vqd: searchToken,
        // Every image filter (size, color, type, layout, license) left empty.
        f: ',,,,,',
        p: safeSearch ? SAFE_SEARCH_STRICT : SAFE_SEARCH_OFF,
    });

    if (page > 1) params.set('s', String((page - 1) * IMAGES_PER_PAGE));

    return params;
}

export function parseImageResults(images: DuckDuckGoImage[]): ImageResult[] {
    return images.flatMap((image) => {
        if (!image.url || !image.image || !image.thumbnail) return [];

        return [
            {
                url: image.url,
                title: image.title?.trim() ?? '',
                imageUrl: image.image,
                thumbnailUrl: image.thumbnail,
                width: image.width,
                height: image.height,
            },
        ];
    });
}

export default {
    type: 'source',
    id: 'duckduckgo-images',
    name: 'DuckDuckGo',
    supportedTypes: ['image'],
    search,
} satisfies SourceExtension;
