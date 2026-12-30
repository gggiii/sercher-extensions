/**
 * Search suggestions from DuckDuckGo as the user types.
 */

import type {
    ExtensionContext,
    SuggestionExtension,
    SuggestionQuery,
} from '../vendor-types.js';
import { findRegion } from './region.ts';

const USER_AGENT =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const DUCKDUCKGO_SUGGEST_URL = 'https://duckduckgo.com/ac/';
const BANG_PREFIX = '!';

// The query, then its suggestions. DuckDuckGo's JSON isn't validated, so either may be missing.
type DuckDuckGoSuggestionsResponse = [text?: string, suggestions?: string[]];

export default {
    type: 'suggestion',
    id: 'duckduckgo-suggestions',
    name: 'DuckDuckGo',
    suggest,
} satisfies SuggestionExtension;

export async function suggest(
    query: SuggestionQuery,
    context: ExtensionContext,
): Promise<string[]> {
    // DuckDuckGo would suggest its own bangs, which sercher doesn't support.
    if (query.text.startsWith(BANG_PREFIX)) return [];

    const response = await context.fetch(buildSuggestUrl(query), {
        headers: { 'User-Agent': USER_AGENT },
        signal: query.signal,
    });

    if (!response.ok) {
        throw new Error(`DuckDuckGo responded with ${response.status}`);
    }

    return parseSuggestions(await response.json());
}

export function buildSuggestUrl({
    text,
    locale,
}: Pick<SuggestionQuery, 'text' | 'locale'>): string {
    // Safe search is left out, because this endpoint answers the same with it on or off.
    const params = new URLSearchParams({
        q: text,
        // Without type=list, suggestions come as objects instead of strings.
        type: 'list',
        kl: findRegion(locale),
    });

    return `${DUCKDUCKGO_SUGGEST_URL}?${params}`;
}

export function parseSuggestions([
    ,
    suggestions,
]: DuckDuckGoSuggestionsResponse): string[] {
    return suggestions ?? [];
}
