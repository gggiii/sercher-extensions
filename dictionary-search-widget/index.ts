/**
 * Dictionary panel above the results for queries like "define awesome", with a tab per dictionary.
 */

import { Eta } from 'eta';
import type {
    ExtensionContext,
    SearchQuery,
    SearchWidgetExtension,
} from '../vendor-types.js';
import { fetchOpenDictionary, openDictionaryTab } from './open-dictionary.ts';
import {
    fetchUrbanDictionary,
    urbanDictionaryTab,
} from './urban-dictionary.ts';

// The whole query, because in "how to define a function" the words around it say it isn't about a word.
const DEFINE_PATTERN = /^\s*(?:define|explain)\s+([\p{L}'-]+)[\s?!.]*$/iu;
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
// Keep each dictionary's entries apart. Bumped when what that dictionary caches changes.
const OPEN_DICTIONARY_CACHE_PREFIX = 'open-dictionary:v1:';
const URBAN_DICTIONARY_CACHE_PREFIX = 'urban-dictionary:v1:';

/**
 * One tab of the panel: the word's definitions from one dictionary, linking to the source.
 */
export interface DictionaryTab {
    id: string;
    label: string;
    sections: DefinitionSection[];
    sourceName: string;
    sourceUrl: string;
}

/**
 * A numbered list of definitions, under a heading such as the part of speech when it has one.
 */
export interface DefinitionSection {
    heading?: string;
    entries: DefinitionEntry[];
}

export interface DefinitionEntry {
    text: string;
    example?: string;
}

interface Dictionary {
    settingKey: string;
    lookUp(
        word: string,
        query: SearchQuery,
        context: ExtensionContext,
    ): Promise<DictionaryTab | undefined>;
}

const eta = new Eta({ views: `${import.meta.dirname}/views`, cache: true });

export default {
    type: 'search-widget',
    id: 'dictionary',
    name: 'Dictionary',
    render,
} satisfies SearchWidgetExtension;

async function render(
    query: SearchQuery,
    context: ExtensionContext,
): Promise<string> {
    const word = findWord(query.text);

    if (!word) return '';

    return renderDictionary(word, await lookUpTabs(word, query, context));
}

/**
 * The word in a query like "define awesome". Undefined when the query says anything more.
 */
export function findWord(text: string): string | undefined {
    return DEFINE_PATTERN.exec(text)?.[1].toLowerCase();
}

/**
 * A tab from each dictionary enabled in the settings that knows the word. One failing
 * dictionary doesn't hide the others, and only throws when no tab is left to show.
 */
async function lookUpTabs(
    word: string,
    query: SearchQuery,
    context: ExtensionContext,
): Promise<DictionaryTab[]> {
    const enabledDictionaries = DICTIONARIES.filter(
        (dictionary) => context.settings[dictionary.settingKey] === true,
    );
    const results = await Promise.allSettled(
        enabledDictionaries.map((dictionary) =>
            dictionary.lookUp(word, query, context),
        ),
    );
    const tabs = results.flatMap((result) =>
        result.status === 'fulfilled' && result.value ? [result.value] : [],
    );
    const failure = results.find((result) => result.status === 'rejected');

    if (!tabs.length && failure) throw failure.reason;

    return tabs;
}

/**
 * The panel with a tab for each dictionary, the first one shown, or an empty string without tabs.
 */
export function renderDictionary(word: string, tabs: DictionaryTab[]): string {
    if (!tabs.length) return '';

    return eta.render('dictionary', { word, tabs });
}

async function lookUpOpenDictionary(
    word: string,
    query: SearchQuery,
    context: ExtensionContext,
): Promise<DictionaryTab | undefined> {
    // The files run to a few MB, so only the one word is kept.
    const definition = await lookUpCached(
        `${OPEN_DICTIONARY_CACHE_PREFIX}${word}`,
        () => fetchOpenDictionary(word, query, context),
        context,
    );

    return definition ? openDictionaryTab(definition) : undefined;
}

async function lookUpUrbanDictionary(
    word: string,
    query: SearchQuery,
    context: ExtensionContext,
): Promise<DictionaryTab | undefined> {
    const definitions = await lookUpCached(
        `${URBAN_DICTIONARY_CACHE_PREFIX}${word}`,
        () => fetchUrbanDictionary(word, query, context),
        context,
    );

    return urbanDictionaryTab(word, definitions);
}

/**
 * The cached value for the key, or the loaded one, which is then cached, misses included.
 */
async function lookUpCached<T>(
    key: string,
    load: () => Promise<T>,
    context: ExtensionContext,
): Promise<T> {
    const hit = await context.cache.get<T>(key);

    if (hit !== undefined) return hit;

    const value = await load();

    await context.cache.set(key, value, CACHE_TTL_MS);

    return value;
}

// In the order of the panel's tabs, the first one shown.
const DICTIONARIES: Dictionary[] = [
    { settingKey: 'open_dictionary', lookUp: lookUpOpenDictionary },
    { settingKey: 'urban_dictionary', lookUp: lookUpUrbanDictionary },
];
