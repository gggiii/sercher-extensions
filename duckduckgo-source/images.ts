/**
 * Image results, from DuckDuckGo's JSON endpoint for them.
 */

import type {
    ImageResult,
    ExtensionContext,
    SearchQuery,
} from '../vendor-types.js';
import { fetchJsonResults } from './json-endpoint.ts';

const IMAGE_ENDPOINT = {
    resultKind: 'image',
    path: 'i.js',
    pageSize: 100,
    searchPageParams: { iax: 'images', ia: 'images' },
};
// Every image filter (size, color, type, layout, license) left empty.
const NO_IMAGE_FILTERS = ',,,,,';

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

export async function searchImages(
    query: SearchQuery,
    context: ExtensionContext,
): Promise<ImageResult[]> {
    const images = await fetchJsonResults<DuckDuckGoImage>(
        IMAGE_ENDPOINT,
        query,
        { f: NO_IMAGE_FILTERS },
        context,
    );

    return parseImageResults(images);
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
