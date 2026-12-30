/**
 * The summary of the article a query names: its title, description, picture and the start of its intro.
 */

import type { ExtensionContext } from '../vendor-types.js';
import { apiUrl, fetchApi } from './api.ts';

// Roughly what fits the sidebar once expanded. The article link has the rest.
const MAX_INTRO_CHARACTERS = 700;
// Bounds the longer side, so a portrait still comes out about twice the shown width.
const THUMBNAIL_SIZE = '240';

interface Thumbnail {
    source: string;
    width: number;
    height: number;
}

export interface Summary {
    title: string;
    url: string;
    extract: string;
    description?: string;
    thumbnail?: Thumbnail;
}

export interface Page {
    title: string;
    fullurl: string;
    extract?: string;
    description?: string;
    thumbnail?: Thumbnail;
    missing?: boolean;
    invalid?: boolean;
    pageprops?: { disambiguation?: string };
}

interface TitleHop {
    from: string;
    to: string;
}

export interface QueryResult {
    normalized?: TitleHop[];
    redirects?: TitleHop[];
    pages?: Page[];
}

/**
 * The summary of the article the title names in any of its capitalizations, or null when none does.
 */
export async function fetchSummary(
    title: string,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<Summary | null> {
    const titles = titleVariants(title);
    const body = await fetchApi<{ query?: QueryResult }>(
        summaryUrl(titles),
        signal,
        context,
    );

    return pickSummary(titles, body.query ?? {});
}

/**
 * The query in the capitalizations Wikipedia may use, as typed first.
 */
export function titleVariants(text: string): string[] {
    // Wikipedia capitalizes only the first letter, so "franz joseph" also tries "Franz Joseph".
    const titleCase = text.replace(
        /(^|\s)(\p{Ll})/gu,
        (_, gap, letter: string) => gap + letter.toLocaleUpperCase(),
    );

    return [...new Set([text, titleCase])];
}

/**
 * The API URL that looks up the titles exactly, following redirects like "albert einstein".
 */
export function summaryUrl(titles: string[]): string {
    return apiUrl('query', {
        titles: titles.join('|'),
        redirects: '1',
        prop: 'extracts|description|pageimages|pageprops|info',
        exintro: '1',
        explaintext: '1',
        piprop: 'thumbnail',
        pithumbsize: THUMBNAIL_SIZE,
        ppprop: 'disambiguation',
        inprop: 'url',
    });
}

/**
 * The summary for the first title variant that names an article.
 */
export function pickSummary(
    titles: string[],
    result: QueryResult,
): Summary | null {
    for (const title of titles) {
        const resolvedTitle = resolveTitle(title, result);
        const page = result.pages?.find((page) => page.title === resolvedTitle);

        if (!page) continue;

        const summary = toSummary(page);

        if (summary) return summary;
    }

    return null;
}

/**
 * Follows the API's normalizations and redirects to the article's real title.
 */
function resolveTitle(title: string, result: QueryResult): string {
    let current = title;

    for (const hops of [result.normalized, result.redirects]) {
        current = hops?.find((hop) => hop.from === current)?.to ?? current;
    }

    return current;
}

/**
 * The page's summary, or null for missing pages, disambiguation pages and pages without an extract.
 */
export function toSummary(page: Page): Summary | null {
    if (page.missing || page.invalid) return null;
    if (page.pageprops?.disambiguation !== undefined) return null;
    if (!page.extract?.trim()) return null;

    return {
        title: page.title,
        url: page.fullurl,
        extract: shortenIntro(page.extract),
        description: page.description,
        thumbnail: page.thumbnail,
    };
}

/**
 * The intro's first paragraphs that fit the budget, always at least the first one.
 */
export function shortenIntro(extract: string): string {
    const [first, ...rest] = extract
        .split('\n')
        .map((paragraph) => paragraph.trim())
        .filter(Boolean);
    const keptParagraphs = [first];
    let keptLength = first.length;

    for (const paragraph of rest) {
        keptLength += paragraph.length;

        if (keptLength > MAX_INTRO_CHARACTERS) break;

        keptParagraphs.push(paragraph);
    }

    return keptParagraphs.join('\n');
}
