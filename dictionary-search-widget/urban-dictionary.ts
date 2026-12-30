/**
 * Urban Dictionary's API and its tab in the dictionary panel.
 */

import type { ExtensionContext, SearchQuery } from '../vendor-types.js';
import type { DefinitionEntry, DictionaryTab } from './index.ts';

const URBAN_DICTIONARY_API_URL = 'https://api.urbandictionary.com/v0/define';
const URBAN_DICTIONARY_URL = 'https://www.urbandictionary.com/define.php';
const URBAN_DICTIONARY_MAX_DEFINITIONS = 3;
// Urban Dictionary wraps words that have their own entry in brackets.
const URBAN_DICTIONARY_LINK_PATTERN = /\[([^\]]*)\]/g;

export interface UrbanDefinition {
    definition: string;
    example: string;
}

/**
 * The word's top definitions, or an empty list when Urban Dictionary doesn't have it.
 */
export async function fetchUrbanDictionary(
    word: string,
    { signal }: SearchQuery,
    context: ExtensionContext,
): Promise<UrbanDefinition[]> {
    const response = await context.fetch(urbanDictionaryUrl(word), { signal });

    if (!response.ok) {
        throw new Error(`Urban Dictionary responded with ${response.status}`);
    }

    const { list } = (await response.json()) as { list: UrbanDefinition[] };

    // Only what the tab shows is kept, as this is what gets cached.
    return list
        .slice(0, URBAN_DICTIONARY_MAX_DEFINITIONS)
        .map(({ definition, example }) => ({ definition, example }));
}

/**
 * The tab with the definitions as one list, or undefined without definitions.
 */
export function urbanDictionaryTab(
    word: string,
    definitions: UrbanDefinition[],
): DictionaryTab | undefined {
    if (!definitions.length) return undefined;

    return {
        id: 'urban-dictionary',
        label: 'Urban Dictionary',
        sections: [{ entries: definitions.map(toEntry) }],
        sourceName: 'Urban Dictionary',
        sourceUrl: `${URBAN_DICTIONARY_URL}?term=${encodeURIComponent(word)}`,
    };
}

export function urbanDictionaryUrl(word: string): string {
    return `${URBAN_DICTIONARY_API_URL}?term=${encodeURIComponent(word)}`;
}

function toEntry({ definition, example }: UrbanDefinition): DefinitionEntry {
    return {
        text: stripLinks(definition),
        example: stripLinks(example),
    };
}

function stripLinks(text: string): string {
    return text.replace(URBAN_DICTIONARY_LINK_PATTERN, '$1').trim();
}
