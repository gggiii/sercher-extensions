/**
 * Requests to the English Wikipedia API, shared by the summary and the infobox.
 */

import type { ExtensionContext } from '../vendor-types.js';
import { HTTP_TOO_MANY_REQUESTS } from '../shared/http-status.ts';

const WIKIPEDIA_API_URL = 'https://en.wikipedia.org/w/api.php';
// Wikimedia throttles requests without a descriptive User-Agent.
const WIKIPEDIA_USER_AGENT = 'sercher/1.0 (self-hosted metasearch engine)';

/**
 * The API URL for the action, answering in the current JSON format.
 */
export function apiUrl(action: string, params: Record<string, string>): string {
    const url = new URL(WIKIPEDIA_API_URL);

    url.search = new URLSearchParams({
        action,
        format: 'json',
        formatversion: '2',
        ...params,
    }).toString();

    return url.href;
}

/**
 * The API's JSON body for the URL. Throws when Wikipedia rate limits or fails the request.
 */
export async function fetchApi<Body>(
    url: string,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<Body> {
    const response = await context.fetch(url, {
        signal,
        headers: { 'User-Agent': WIKIPEDIA_USER_AGENT },
    });

    if (response.status === HTTP_TOO_MANY_REQUESTS) {
        throw new Error('Wikipedia rate limit reached');
    }

    if (!response.ok) {
        throw new Error(`Wikipedia responded with ${response.status}`);
    }

    return (await response.json()) as Body;
}
