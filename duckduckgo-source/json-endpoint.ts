/**
 * What DuckDuckGo's image, news and video endpoints share: each answers with JSON, and only to a
 * token read from the search page.
 */

import type { ExtensionContext, SearchQuery } from '../vendor-types.js';
import { BROWSER_USER_AGENT } from '../shared/browser-user-agent.ts';
import { findRegion } from '../shared/duckduckgo-region.ts';

const BASE_URL = 'https://duckduckgo.com';
const SEARCH_TOKEN_PATTERN = /vqd=["']?([\d-]+)/;
const SAFE_SEARCH_STRICT = '1';
const SAFE_SEARCH_OFF = '-1';

interface JsonEndpoint {
    // Named in errors, e.g. "image".
    resultKind: string;
    // e.g. "i.js".
    path: string;
    pageSize: number;
    // What makes the search page the endpoint's own, e.g. { iax: 'images', ia: 'images' }.
    searchPageParams: Record<string, string>;
}

/**
 * The endpoint's raw results for the query's page, with any extra params of its own.
 */
export async function fetchJsonResults<RawResult>(
    endpoint: JsonEndpoint,
    query: SearchQuery,
    extraParams: Record<string, string>,
    context: ExtensionContext,
): Promise<RawResult[]> {
    const searchToken = await fetchSearchToken(endpoint, query, context);
    const params = buildEndpointParams(
        endpoint,
        query,
        searchToken,
        extraParams,
    );
    const response = await context.fetch(
        `${BASE_URL}/${endpoint.path}?${params}`,
        {
            headers: {
                'User-Agent': BROWSER_USER_AGENT,
                Referer: `${BASE_URL}/`,
            },
            signal: query.signal,
        },
    );

    if (!response.ok) {
        throw new Error(
            `DuckDuckGo's ${endpoint.resultKind} search responded with ${response.status}`,
        );
    }

    const { results } = (await response.json()) as { results?: RawResult[] };

    if (!results)
        throw new Error(`DuckDuckGo returned no ${endpoint.resultKind} data`);

    return results;
}

/**
 * The per-query token the endpoints require, read from the search page.
 */
async function fetchSearchToken(
    { searchPageParams }: JsonEndpoint,
    { text, signal }: SearchQuery,
    context: ExtensionContext,
): Promise<string> {
    const params = new URLSearchParams({ q: text, ...searchPageParams });
    const response = await context.fetch(`${BASE_URL}/?${params}`, {
        headers: { 'User-Agent': BROWSER_USER_AGENT },
        signal,
    });

    if (!response.ok) {
        throw new Error(`DuckDuckGo responded with ${response.status}`);
    }

    const searchToken = SEARCH_TOKEN_PATTERN.exec(await response.text())?.[1];

    if (!searchToken) throw new Error('DuckDuckGo returned no search token');

    return searchToken;
}

function buildEndpointParams(
    { pageSize }: JsonEndpoint,
    { text, locale, safeSearch, page }: SearchQuery,
    searchToken: string,
    extraParams: Record<string, string>,
): URLSearchParams {
    const params = new URLSearchParams({
        l: findRegion(locale),
        o: 'json',
        q: text,
        vqd: searchToken,
        p: safeSearch ? SAFE_SEARCH_STRICT : SAFE_SEARCH_OFF,
        ...extraParams,
    });

    if (page > 1) params.set('s', String((page - 1) * pageSize));

    return params;
}
