/**
 * A signed-out visitor's token for oauth.reddit.com, which www.reddit.com hands to browsers that pass its check.
 *
 * - The check is a hidden form that the page's script fills in and submits, so this does what the script does.
 * - One token serves every subreddit, so the check runs a few times a day rather than with each listing.
 */

import * as cheerio from 'cheerio';
import type { ExtensionContext } from '../vendor-types.js';
import { BROWSER_USER_AGENT } from '../shared/browser-user-agent.ts';

const HOME_URL = 'https://www.reddit.com/';
// Reddit's tokens last a day. Shorter, so a token Reddit stops taking early isn't kept long.
const TOKEN_TTL_MS = 6 * 60 * 60 * 1000;
const TOKEN_CACHE_KEY = 'guest-token';
const TOKEN_COOKIE_PREFIX = 'token_v2=';
const SOLUTION_FIELD = 'solution';
// The only hexadecimal string the page's script passes to a function.
const SCRIPT_SEED_PATTERN = /\("([\da-f]+)"\)/;

/**
 * The cached token, or a new one from passing the check.
 */
export async function lookUpGuestToken(
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<string> {
    const cached = await context.cache.get<string>(TOKEN_CACHE_KEY);

    if (cached !== undefined) return cached;

    const token = await requestGuestToken(signal, context);

    await context.cache.set(TOKEN_CACHE_KEY, token, TOKEN_TTL_MS);

    return token;
}

/**
 * For a token Reddit turned down, so the next listing passes the check again.
 */
export function forgetGuestToken(context: ExtensionContext): Promise<void> {
    return context.cache.delete(TOKEN_CACHE_KEY);
}

async function requestGuestToken(
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<string> {
    const checkPage = await fetchAsBrowser(HOME_URL, signal, context);
    const submitUrl = fillInCheckForm(await checkPage.text());
    const submitted = await fetchAsBrowser(submitUrl, signal, context);
    const tokenCookie = submitted.headers
        .getSetCookie()
        .find((cookie) => cookie.startsWith(TOKEN_COOKIE_PREFIX));
    const token = tokenCookie?.slice(TOKEN_COOKIE_PREFIX.length).split(';')[0];

    if (!token) throw new Error("Reddit's sign-in check gave no token");

    return token;
}

/**
 * The address the check's form submits to, with every field it came with and the solution its script works out.
 */
function fillInCheckForm(html: string): string {
    const $ = cheerio.load(html);
    const form = $('form').has(`input[name="${SOLUTION_FIELD}"]`).first();
    const seed = SCRIPT_SEED_PATTERN.exec($('script').text())?.[1];

    if (!form.length || !seed)
        throw new Error(
            "Reddit's sign-in check has changed, so the widget can't pass it",
        );

    const submitUrl = new URL(form.attr('action') ?? '', HOME_URL);

    for (const { name, value } of form.serializeArray())
        submitUrl.searchParams.set(name, value);
    // The script adds the seed to itself, which for a string repeats it.
    submitUrl.searchParams.set(SOLUTION_FIELD, seed.repeat(2));

    return submitUrl.href;
}

async function fetchAsBrowser(
    url: string,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<Response> {
    const response = await context.fetch(url, {
        headers: { 'User-Agent': BROWSER_USER_AGENT },
        signal,
    });

    if (!response.ok)
        throw new Error(
            `Reddit's sign-in check responded with ${response.status}`,
        );

    return response;
}
