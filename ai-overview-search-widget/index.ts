/**
 * AI-generated summary above the results, like Google's AI Overview.
 *
 * - render shows the panel at once, so the results never wait for the model.
 * - stream fills it in as the model writes, which the app sends to the browser.
 */

import { Eta } from 'eta';
import type {
    ExtensionContext,
    SearchQuery,
    SearchWidgetExtension,
} from '../vendor-types.js';
import { withoutCodeFence } from './code-fence.ts';
import {
    askProvider,
    type ProviderSettings,
    readProviderSettings,
} from './provider.ts';

// Same opt-out as Google: "-ai" anywhere in the query hides the overview.
const OPT_OUT_PATTERN = /(?:^|\s)-ai(?=\s|$)/i;
const CACHE_TTL_MS = 60 * 60 * 1000;

const eta = new Eta({ views: `${import.meta.dirname}/views`, cache: true });

export default {
    type: 'search-widget',
    id: 'ai-overview',
    name: 'AI Overview',
    render,
    stream,
} satisfies SearchWidgetExtension;

function render(
    query: SearchQuery,
    context: ExtensionContext,
): Promise<string> {
    if (!shouldShow(query)) return Promise.resolve('');

    const configured = readProviderSettings(context.settings) !== undefined;

    return Promise.resolve(eta.render('overview', { configured }));
}

/**
 * The answer as the model writes it, or at once from the cache for a repeated search so it doesn't cost again.
 */
async function* stream(
    query: SearchQuery,
    context: ExtensionContext,
): AsyncGenerator<string> {
    const provider = readProviderSettings(context.settings);

    if (!shouldShow(query) || !provider) return;

    const cacheKey = await cacheKeyFor(provider, query);
    const cachedAnswer = await context.cache.get<string>(cacheKey);

    if (cachedAnswer !== undefined) {
        yield cachedAnswer;
        return;
    }

    yield* askAndCacheAnswer(provider, query, cacheKey, context);
}

function shouldShow(query: SearchQuery): boolean {
    return Boolean(query.text.trim()) && !isOptedOut(query.text);
}

export function isOptedOut(text: string): boolean {
    return OPT_OUT_PATTERN.test(text);
}

async function cacheKeyFor(
    provider: ProviderSettings,
    query: SearchQuery,
): Promise<string> {
    const fingerprint = await promptFingerprint(provider.systemPrompt);

    return [
        provider.baseUrl,
        provider.model,
        fingerprint,
        query.locale.language ?? '',
        query.text,
    ].join(':');
}

/**
 * Short and stable stand-in for the system prompt in cache keys, so editing the prompt skips old answers.
 */
async function promptFingerprint(prompt: string): Promise<string> {
    const digest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(prompt),
    );

    return Array.from(new Uint8Array(digest), (byte) =>
        byte.toString(16).padStart(2, '0'),
    ).join('');
}

/**
 * The answer as the model writes it, cached once complete. Throws when the model writes nothing,
 * so the panel shows a failure instead of an empty overview.
 */
async function* askAndCacheAnswer(
    provider: ProviderSettings,
    query: SearchQuery,
    cacheKey: string,
    context: ExtensionContext,
): AsyncGenerator<string> {
    const pieces = withoutCodeFence(askProvider(provider, query, context));
    let answer = '';

    for await (const piece of pieces) {
        answer += piece;
        yield piece;
    }

    if (!answer) throw new Error('AI provider gave an empty answer');

    await context.cache.set(cacheKey, answer, CACHE_TTL_MS);
}
