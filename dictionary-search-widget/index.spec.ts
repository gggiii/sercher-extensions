import { describe, expect, it, vi } from 'vitest';
import type { ExtensionContext } from '../vendor-types.js';
import dictionary, { findWord, renderDictionary } from './index.js';
import { type Definition, openDictionaryTab } from './open-dictionary.js';
import {
    type UrbanDefinition,
    urbanDictionaryTab,
} from './urban-dictionary.js';

const AWESOME: Definition = {
    word: 'awesome',
    etymologies: [
        {
            partsOfSpeech: [
                {
                    partOfSpeech: 'Adjective',
                    senses: [
                        {
                            sense: '(colloquial) Excellent, <sup>exciting</sup>.',
                            examples: ['That was awesome!'],
                        },
                    ],
                },
            ],
        },
    ],
};

const SLANG: UrbanDefinition = {
    definition: 'Something [really] good.',
    example: 'That gig was [awesome].',
};

const BOTH_DICTIONARIES = { open_dictionary: true, urban_dictionary: true };

interface Responses {
    openDictionary: Response;
    urbanDictionary?: Response;
}

function contextFor(
    {
        openDictionary,
        urbanDictionary = Response.json({ list: [] }),
    }: Responses,
    settings: ExtensionContext['settings'] = BOTH_DICTIONARIES,
) {
    const store = new Map<string, unknown>();
    const fetch = vi.fn((input: string | URL) =>
        Promise.resolve(
            String(input).includes('urbandictionary')
                ? urbanDictionary.clone()
                : openDictionary.clone(),
        ),
    );
    const context: ExtensionContext = {
        fetch,
        cache: {
            get: <T>(key: string) => Promise.resolve(store.get(key) as T),
            set: (key, value) => Promise.resolve(void store.set(key, value)),
            delete: (key) => Promise.resolve(void store.delete(key)),
        },
        settings,
    };

    return { context, fetch };
}

describe('findWord', () => {
    it('finds the word after define or explain', () => {
        expect(findWord('define Awesome')).toBe('awesome');
        expect(findWord(' explain serendipity? ')).toBe('serendipity');
        expect(findWord("define rock'n'roll")).toBe("rock'n'roll");
    });

    it.each([
        'how to define a function in python',
        'explain the french revolution',
        'explain quantum computing',
        'define ice cream',
        'please explain serendipity now',
    ])('ignores %j, which asks about more than a word', (text) => {
        expect(findWord(text)).toBeUndefined();
    });

    it('ignores other queries', () => {
        expect(findWord('definition of awesome')).toBeUndefined();
        expect(findWord('awesome')).toBeUndefined();
    });
});

describe('renderDictionary', () => {
    const tabs = [
        openDictionaryTab(AWESOME),
        urbanDictionaryTab('awesome', [SLANG]),
    ].filter((tab) => tab !== undefined);

    it('renders senses as text with an example and a source link', () => {
        const html = renderDictionary('awesome', tabs);

        expect(html).toContain('<h2 class="panel-title">Dictionary</h2>');
        expect(html).toContain('Adjective');
        expect(html).toContain('(colloquial) Excellent, exciting.');
        expect(html).toContain('That was awesome!');
        expect(html).toContain('href="https://en.wiktionary.org/wiki/awesome"');
    });

    it('renders Urban Dictionary definitions without their link brackets', () => {
        const html = renderDictionary('awesome', tabs);

        expect(html).toContain('Something really good.');
        expect(html).toContain('That gig was awesome.');
        expect(html).toContain(
            'href="https://www.urbandictionary.com/define.php?term=awesome"',
        );
    });

    it('shows a tab per dictionary with Open Dictionary active', () => {
        const html = renderDictionary('awesome', tabs);

        expect(html).toContain('class="tab-bar"');
        expect(html).toMatch(
            / tab is-active"[^>]*data-dictionary-tab="open-dictionary"/,
        );
        expect(html).toContain('data-dictionary-panel="urban-dictionary"');
    });

    it('leaves out the tabs for a single dictionary', () => {
        expect(renderDictionary('awesome', tabs.slice(1))).not.toContain(
            'tab-bar',
        );
    });

    it('renders nothing without tabs', () => {
        expect(renderDictionary('x', [])).toBe('');
    });
});

describe('dictionary extension', () => {
    const render = (text: string, context: ExtensionContext) =>
        dictionary.type === 'search-widget' && dictionary.render
            ? dictionary.render(
                  { text, type: 'web', locale: {}, safeSearch: true, page: 1 },
                  context,
              )
            : Promise.reject(new Error('not ui'));

    it('shows both definitions and caches them', async () => {
        const { context, fetch } = contextFor({
            openDictionary: Response.json({ awesome: AWESOME }),
            urbanDictionary: Response.json({ list: [SLANG] }),
        });

        expect(await render('define awesome', context)).toContain('Adjective');
        expect(await render('define awesome', context)).toContain(
            'Something really good.',
        );
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('asks only the dictionaries enabled in the settings', async () => {
        const { context, fetch } = contextFor(
            {
                openDictionary: Response.json({ awesome: AWESOME }),
                urbanDictionary: Response.json({ list: [SLANG] }),
            },
            { open_dictionary: false, urban_dictionary: true },
        );

        const html = await render('define awesome', context);

        expect(html).toContain('Something really good.');
        expect(html).not.toContain('Adjective');
        expect(fetch).toHaveBeenCalledOnce();
    });

    it('shows nothing with both dictionaries disabled', async () => {
        const { context, fetch } = contextFor(
            { openDictionary: Response.json({ awesome: AWESOME }) },
            { open_dictionary: false, urban_dictionary: false },
        );

        expect(await render('define awesome', context)).toBe('');
        expect(fetch).not.toHaveBeenCalled();
    });

    it('shows nothing for unknown words', async () => {
        const { context } = contextFor({
            openDictionary: new Response('', { status: 404 }),
        });

        expect(await render('define zxq', context)).toBe('');
    });

    it('shows nothing without the trigger', async () => {
        const { context, fetch } = contextFor({
            openDictionary: Response.json({}),
        });

        expect(await render('awesome', context)).toBe('');
        expect(fetch).not.toHaveBeenCalled();
    });

    it('shows the other dictionary when one fails', async () => {
        const { context } = contextFor({
            openDictionary: new Response('', { status: 500 }),
            urbanDictionary: Response.json({ list: [SLANG] }),
        });

        expect(await render('define awesome', context)).toContain(
            'Something really good.',
        );
    });

    it('throws when no dictionary could answer', async () => {
        const { context } = contextFor({
            openDictionary: new Response('', { status: 500 }),
        });

        await expect(render('define awesome', context)).rejects.toThrow('500');
    });
});
