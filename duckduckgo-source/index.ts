/**
 * DuckDuckGo source for web, image, news and video results.
 *
 * - Web results come from the no-JavaScript page in web.ts, the rest from JSON endpoints that need a search token.
 */

import type {
    ExtensionContext,
    Result,
    SearchQuery,
    SourceExtension,
} from '../vendor-types.js';
import { searchImages } from './images.ts';
import { searchNews } from './news.ts';
import { searchVideos } from './videos.ts';
import { searchWeb } from './web.ts';

export default {
    type: 'source',
    id: 'duckduckgo',
    name: 'DuckDuckGo',
    supportedTypes: ['web', 'image', 'news', 'video'],
    search,
} satisfies SourceExtension;

function search(
    query: SearchQuery,
    context: ExtensionContext,
): Promise<Result[]> {
    switch (query.type) {
        case 'image':
            return searchImages(query, context);
        case 'news':
            return searchNews(query, context);
        case 'video':
            return searchVideos(query, context);
        default:
            return searchWeb(query, context);
    }
}
