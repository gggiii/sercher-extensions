/**
 * Search suggestions from Bing as the user types.
 */

import type {
    ExtensionContext,
    SuggestionExtension,
    SuggestionQuery,
} from '../vendor-types.js';

const USER_AGENT =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// The osjson.aspx endpoint other projects use now answers with an empty 204.
const BING_SUGGEST_URL = 'https://api.bing.com/qsonhs.aspx';

// Bing's JSON isn't validated, so every level may be missing.
interface BingSuggestionsResponse {
    AS?: { Results?: { Suggests?: { Txt?: string }[] }[] };
}

export default {
    type: 'suggestion',
    id: 'bing-suggestions',
    name: 'Bing',
    suggest,
} satisfies SuggestionExtension;

async function suggest(
    query: SuggestionQuery,
    context: ExtensionContext,
): Promise<string[]> {
    const response = await context.fetch(buildSuggestUrl(query), {
        headers: { 'User-Agent': USER_AGENT },
        signal: query.signal,
    });

    if (!response.ok) throw new Error(`Bing responded with ${response.status}`);

    return parseSuggestions(await response.json());
}

export function buildSuggestUrl({
    text,
    locale: { language, region },
    safeSearch,
}: Pick<SuggestionQuery, 'text' | 'locale' | 'safeSearch'>): string {
    // setlang sets the interface language, cc the country and mkt the market both together.
    const params = new URLSearchParams({
        q: text,
        adlt: safeSearch ? 'strict' : 'off',
    });

    if (language) params.set('setlang', language);
    if (region) params.set('cc', region);
    if (language && region) params.set('mkt', `${language}-${region}`);

    return `${BING_SUGGEST_URL}?${params}`;
}

export function parseSuggestions(body: BingSuggestionsResponse): string[] {
    return (body.AS?.Results ?? [])
        .flatMap((group) => group.Suggests ?? [])
        .flatMap((suggestion) => suggestion.Txt ?? []);
}
