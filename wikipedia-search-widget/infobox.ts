/**
 * Facts about an article's topic from its infobox, the table of key facts Wikipedia editors keep for each kind of topic.
 */

import * as cheerio from 'cheerio';
import type { ExtensionContext } from '../vendor-types.js';
import { apiUrl, fetchApi } from './api.ts';

const SEARCH_PATH = '/search';
// Roughly what fits the sidebar. The article has the rest.
const MAX_FACTS = 8;
const MAX_LIST_ITEMS = 4;
// Marks where a value's lines and list items end, until they're joined with commas.
const ITEM_BREAK = '\u{E000}';
// Hidden, print-only and styling markup, footnote markers, coordinates and pictures, which read badly as text.
const NOISE_SELECTOR = [
    'style',
    'link',
    'sup.reference',
    '.noprint',
    '[style*="display:none"]',
    '[style*="display: none"]',
    '.geo-inline',
    '[typeof="mw:File"]',
    'img',
    'hr',
    'wbr',
].join(', ');
// Elements that start a new line, so their contents become a separate item. Inline divs, like a spouse's name, don't.
const ITEM_SELECTOR =
    'li, p, div:not([style*="display:inline"]):not([style*="display: inline"])';
// The markup kept around the text. Formulas are kept whole, since browsers draw MathML themselves.
const KEPT_SELECTOR = 'a, i, sub, sup, math, math *';
const SUB_ROW_BULLET = /^•\s*/;
const SUB_ROW_LABEL_SEPARATOR = ' · ';
// Zero-width spaces and byte order marks, which Wikipedia puts between inline pieces.
const INVISIBLE_CHARACTERS = /[\u200B\uFEFF]/g;
const NON_BREAKING_SPACE = /&nbsp;|\u00A0/g;
const TRAILING_PUNCTUATION = /[\s,;]+$/;
// Wikipedia groups a number's digits with spaced spans, like "249 261 000", which are lost once unwrapped.
const DIGIT_GROUP_SELECTOR = 'span[style*="margin-left"]';
const DIGIT_GROUP_SPACE = '\u202F';
// Collapsed to one space. Not the digit group space, which \s would match too.
const SPACE_RUN = /[ \t\r\n\f]+/g;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

// Elements selected in the page, like a table cell. cheerio doesn't export the element type itself.
type Elements = ReturnType<ReturnType<cheerio.CheerioAPI['root']>['children']>;

/** A row of the facts table. The value is HTML with links to searches and formulas as MathML. */
export interface Fact {
    label: string;
    html: string;
}

/**
 * The first rows of the article's infobox, or none when it has no infobox.
 */
export async function fetchFacts(
    title: string,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<Fact[]> {
    const body = await fetchApi<{
        parse?: { text: string };
        error?: { info: string };
    }>(introUrl(title), signal, context);

    // The API answers errors, like a missing page, with a 200.
    if (body.error) throw new Error(`Wikipedia failed: ${body.error.info}`);

    return readFacts(body.parse?.text ?? '');
}

/**
 * The API URL for the HTML of the article's intro, where the infobox is.
 */
export function introUrl(title: string): string {
    return apiUrl('parse', {
        page: title,
        prop: 'text',
        section: '0',
        disablelimitreport: '1',
        disableeditsection: '1',
    });
}

/**
 * The labelled rows of the first infobox in the HTML, skipping ones with nothing readable to show.
 */
export function readFacts(html: string): Fact[] {
    const $ = cheerio.load(html);
    const rows = $('table.infobox').first().find('> tbody > tr');
    const facts: Fact[] = [];
    let sectionHeader = '';

    for (const rowElement of rows.toArray()) {
        if (facts.length === MAX_FACTS) break;

        const row = $(rowElement);
        const headerCell = row.children('th.infobox-header');

        if (headerCell.length) {
            sectionHeader = readLabel(headerCell);
            continue;
        }

        const label = readRowLabel(
            row.children('th.infobox-label'),
            sectionHeader,
        );
        const value = readValue($, row.children('td.infobox-data'));

        if (!label || !value) continue;
        if (facts.some((fact) => fact.label === label)) continue;

        facts.push({ label, html: value });
    }

    return facts;
}

/**
 * The row's label, named after its section too when it's a sub-row, like "Government · President".
 */
function readRowLabel(cell: Elements, sectionHeader: string): string {
    const label = readLabel(cell);

    // Sub-rows start with a bullet and read like "• President", which says little alone.
    if (!SUB_ROW_BULLET.test(label)) return label;

    const subLabel = label.replace(SUB_ROW_BULLET, '');

    if (!sectionHeader) return subLabel;

    return sectionHeader + SUB_ROW_LABEL_SEPARATOR + subLabel;
}

function readLabel(cell: Elements): string {
    if (!cell.length) return '';

    cell.find(NOISE_SELECTOR).remove();
    cell.find('br').replaceWith(' ');
    // Parts of a label on their own line, like "Capital" and "and largest city", would run together.
    cell.find(ITEM_SELECTOR).before(' ');

    return normalizeSpaces(cell.text());
}

/**
 * The cell as HTML with its lines and list items separated by commas, or an empty string when there's nothing to show.
 */
function readValue($: cheerio.CheerioAPI, cell: Elements): string {
    if (!cell.length) return '';
    // Collapsed lists, like "See list" of awards, are too long for the panel.
    if (cell.find('.mw-collapsed').length) return '';

    cell.find(NOISE_SELECTOR).remove();
    cell.find(DIGIT_GROUP_SELECTOR).before(DIGIT_GROUP_SPACE);
    cell.find('a').each((_, link) => rewriteLink($, $(link)));
    cell.find('br').replaceWith(ITEM_BREAK);
    cell.find(ITEM_SELECTOR).before(ITEM_BREAK).after(ITEM_BREAK);
    unwrapAllBut($, cell, KEPT_SELECTOR);

    const items = splitItems(cell.html() ?? '');

    if (items.length > MAX_LIST_ITEMS) {
        return [...items.slice(0, MAX_LIST_ITEMS), '…'].join(', ');
    }

    return items.join(', ');
}

/**
 * Points article links at a search for the article, keeps links to other sites and turns the rest into text.
 */
function rewriteLink($: cheerio.CheerioAPI, link: Elements) {
    const href = link.attr('href') ?? '';
    const articleTitle = link.attr('title');
    const isArticle = href.startsWith('/wiki/') && !link.hasClass('new');

    if (isArticle && articleTitle) {
        const searchLink = $('<a>').attr('href', searchHref(articleTitle));

        link.replaceWith(searchLink.append(link.contents()));
        return;
    }

    if (link.hasClass('external') && href.startsWith('http')) {
        link.replaceWith($('<a>').attr('href', href).append(link.contents()));
        return;
    }

    link.replaceWith(link.contents());
}

function unwrapAllBut(
    $: cheerio.CheerioAPI,
    cell: Elements,
    keptSelector: string,
) {
    cell.find('*')
        .not(keptSelector)
        .each((_, element) => {
            $(element).replaceWith($(element).contents());
        });
}

/**
 * The value's items, without empty ones or leftover punctuation between list items.
 */
function splitItems(html: string): string[] {
    const items = normalizeSpaces(html)
        .split(ITEM_BREAK)
        .map((item) => item.replace(TRAILING_PUNCTUATION, '').trim())
        .filter((item) => LETTER_OR_DIGIT.test(textOf(item)));

    return joinNotes(items);
}

/**
 * Attaches items in parentheses to the item before, like a spouse's "(m. 1903; div. 1919)".
 */
function joinNotes(items: string[]): string[] {
    const joined: string[] = [];

    for (const item of items) {
        if (item.startsWith('(') && joined.length) {
            joined[joined.length - 1] += ` ${item}`;
            continue;
        }

        joined.push(item);
    }

    return joined;
}

function textOf(html: string): string {
    return html.replace(/<[^>]*>/g, '');
}

function normalizeSpaces(text: string): string {
    return text
        .replace(INVISIBLE_CHARACTERS, '')
        .replace(NON_BREAKING_SPACE, ' ')
        .replace(SPACE_RUN, ' ')
        .trim();
}

function searchHref(text: string): string {
    return `${SEARCH_PATH}?${new URLSearchParams({ q: text })}`;
}
