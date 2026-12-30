/**
 * Open Dictionary's API and its tab in the dictionary panel.
 */

import type { ExtensionContext, SearchQuery } from '../vendor-types.js';
import { HTTP_NOT_FOUND } from '../shared/http-status.ts';
import type { DefinitionEntry, DictionaryTab } from './index.ts';

const OPEN_DICTIONARY_API_URL =
    'https://raw.githubusercontent.com/mhollingshead/open-dictionary/main/api';
const WIKTIONARY_URL = 'https://en.wiktionary.org/wiki';
const OPEN_DICTIONARY_MAX_SENSES = 3;

export interface Definition {
    word: string;
    etymologies: { partsOfSpeech: PartOfSpeech[] }[];
}

interface PartOfSpeech {
    partOfSpeech: string;
    senses: Sense[];
}

interface Sense {
    sense: string;
    examples: string[];
}

/**
 * The word's definition, or null when Open Dictionary doesn't have it.
 */
export async function fetchOpenDictionary(
    word: string,
    { signal }: SearchQuery,
    context: ExtensionContext,
): Promise<Definition | null> {
    const response = await context.fetch(openDictionaryUrl(word), { signal });

    if (response.status === HTTP_NOT_FOUND) return null;

    if (!response.ok) {
        throw new Error(`Open Dictionary responded with ${response.status}`);
    }

    const definitionsByWord = (await response.json()) as Record<
        string,
        Definition
    >;

    return definitionsByWord[word] ?? null;
}

/**
 * The tab with a list of senses per part of speech, or undefined when there are no senses.
 */
export function openDictionaryTab(
    definition: Definition,
): DictionaryTab | undefined {
    const sections = definition.etymologies
        .flatMap((etymology) => etymology.partsOfSpeech)
        .map((part) => ({
            heading: part.partOfSpeech,
            entries: part.senses
                .slice(0, OPEN_DICTIONARY_MAX_SENSES)
                .map(toEntry),
        }))
        .filter((section) => section.entries.length);

    if (!sections.length) return undefined;

    return {
        id: 'open-dictionary',
        label: 'Open Dictionary',
        sections,
        sourceName: 'Wiktionary',
        sourceUrl: `${WIKTIONARY_URL}/${encodeURIComponent(definition.word)}`,
    };
}

export function openDictionaryUrl(word: string): string {
    // Files are split by the first one and two letters, e.g. a/aw.json for "awesome".
    return `${OPEN_DICTIONARY_API_URL}/${word.slice(0, 1)}/${word.slice(0, 2)}.json`;
}

function toEntry({ sense, examples }: Sense): DefinitionEntry {
    const [firstExample] = examples;

    return {
        text: stripTags(sense),
        example: firstExample && stripTags(firstExample),
    };
}

function stripTags(text: string): string {
    // Some senses keep tags like <sup>, which are shown as plain text.
    return text.replace(/<[^>]*>/g, '').trim();
}
