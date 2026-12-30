/**
 * Wikipedia panel in the sidebar for queries that name an article.
 */

import { Eta } from 'eta';
import type {
    ExtensionContext,
    SearchQuery,
    SearchWidgetExtension,
} from '../vendor-types.js';
import { type Fact, fetchFacts } from './infobox.ts';
import { type Summary, fetchSummary } from './summary.ts';

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
// Bumped when Article changes, so older cached articles aren't rendered.
const CACHE_KEY_PREFIX = 'v1:';
// Wikipedia's longest allowed title, so longer queries can't name an article.
const MAX_TITLE_LENGTH = 255;

/**
 * What the panel shows: the article's summary and the first rows of its infobox.
 */
export interface Article extends Summary {
    facts: Fact[];
}

const eta = new Eta({ views: `${import.meta.dirname}/views`, cache: true });

export default {
    type: 'search-widget',
    id: 'wikipedia',
    name: 'Wikipedia',
    render,
} satisfies SearchWidgetExtension;

async function render(
    query: SearchQuery,
    context: ExtensionContext,
): Promise<string> {
    const title = query.text.trim();

    if (!title || title.length > MAX_TITLE_LENGTH) return '';

    const article = await lookUpArticle(title, query.signal, context);

    return article ? renderArticle(article) : '';
}

/**
 * The article the title names, cached, misses included. Without its facts when only those fail to load.
 */
async function lookUpArticle(
    title: string,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<Article | null> {
    // Misses are kept since most queries aren't article titles.
    const cached = await context.cache.get<Article | null>(
        CACHE_KEY_PREFIX + title,
    );

    if (cached !== undefined) return cached;

    const summary = await fetchSummary(title, signal, context);

    if (!summary) {
        await cacheArticle(title, null, context);
        return null;
    }

    try {
        // The infobox is looked up by the resolved title, so it has to wait for the summary.
        const facts = await fetchFacts(summary.title, signal, context);
        const article = { ...summary, facts };

        await cacheArticle(title, article, context);

        return article;
    } catch {
        // Not cached, so the next search tries to load the facts again.
        return { ...summary, facts: [] };
    }
}

function cacheArticle(
    title: string,
    article: Article | null,
    context: ExtensionContext,
): Promise<void> {
    return context.cache.set(CACHE_KEY_PREFIX + title, article, CACHE_TTL_MS);
}

export function renderArticle(article: Article): string {
    return eta.render('article', article);
}
