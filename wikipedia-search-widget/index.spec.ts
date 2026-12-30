import { describe, expect, it, vi } from 'vitest';
import type { ExtensionContext } from '../vendor-types.js';
import wikipedia, { type Article, renderArticle } from './index.js';
import { type Page, toSummary } from './summary.js';

const FRANZ_JOSEPH: Page = {
    title: 'Franz Joseph I',
    fullurl: 'https://en.wikipedia.org/wiki/Franz_Joseph_I',
    extract: 'Franz Joseph I was Emperor of Austria.',
};

// What Wikipedia answers for "franz joseph|Franz Joseph".
const FRANZ_JOSEPH_RESULT = {
    normalized: [{ from: 'franz joseph', to: 'Franz joseph' }],
    redirects: [{ from: 'Franz Joseph', to: 'Franz Joseph I' }],
    pages: [
        { title: 'Franz joseph', fullurl: '', missing: true },
        FRANZ_JOSEPH,
    ],
};

const EINSTEIN: Page = {
    title: 'Albert Einstein',
    fullurl: 'https://en.wikipedia.org/wiki/Albert_Einstein',
    extract: 'Albert Einstein was a German-born theoretical physicist.',
    description: 'German-born physicist (1879–1955)',
    thumbnail: {
        source: 'https://upload.wikimedia.org/einstein.jpg',
        width: 150,
        height: 200,
    },
};

const NO_INFOBOX = Response.json({ parse: { text: '<p>Intro.</p>' } });

/**
 * A context whose fetch answers article lookups with the response, and requests for the intro's HTML with the other.
 */
function contextFor(response: Response, introResponse = NO_INFOBOX) {
    const store = new Map<string, unknown>();
    const fetch = vi.fn((url: string) =>
        Promise.resolve(
            new URL(url).searchParams.get('action') === 'parse'
                ? introResponse.clone()
                : response.clone(),
        ),
    );
    const context: ExtensionContext = {
        fetch,
        cache: {
            get: <T>(key: string) => Promise.resolve(store.get(key) as T),
            set: (key, value) => Promise.resolve(void store.set(key, value)),
            delete: (key) => Promise.resolve(void store.delete(key)),
        },
        settings: {},
    };

    return { context, fetch };
}

function articleFrom(page: Page): Article {
    return { ...toSummary(page)!, facts: [] };
}

function pagesResponse(...pages: Page[]) {
    return Response.json({ query: { pages } });
}

describe('renderArticle', () => {
    it('renders the extract with links to the article', () => {
        const html = renderArticle(articleFrom(EINSTEIN));

        expect(html).toContain('<h2 class="panel-title">Wikipedia</h2>');
        expect(html).toContain('German-born theoretical physicist');
        expect(html).toContain('German-born physicist (1879–1955)');
        expect(html).toContain(
            'href="https://en.wikipedia.org/wiki/Albert_Einstein"',
        );
        expect(html).toContain(
            'src="https://upload.wikimedia.org/einstein.jpg"',
        );
    });

    it('leaves out the thumbnail and description when there are none', () => {
        const html = renderArticle(
            articleFrom({
                ...EINSTEIN,
                thumbnail: undefined,
                description: undefined,
            }),
        );

        expect(html).not.toContain('<img');
        expect(html).not.toContain('ui-meta');
    });

    it('renders the facts as a table', () => {
        const html = renderArticle({
            ...articleFrom(EINSTEIN),
            facts: [
                {
                    label: 'Born',
                    html: '14 March 1879, <a href="/search?q=Ulm">Ulm</a>',
                },
            ],
        });

        expect(html).toContain('<th>Born</th>');
        expect(html).toContain(
            '<td>14 March 1879, <a href="/search?q=Ulm">Ulm</a></td>',
        );
    });

    it('leaves out the table without facts', () => {
        expect(renderArticle(articleFrom(EINSTEIN))).not.toContain('<table');
    });

    it('escapes the extract', () => {
        const html = renderArticle(
            articleFrom({ ...EINSTEIN, extract: '<script>x</script>' }),
        );

        expect(html).not.toContain('<script>');
    });
});

describe('wikipedia extension', () => {
    const render = (text: string, context: ExtensionContext) =>
        wikipedia.type === 'search-widget'
            ? wikipedia.render(
                  { text, type: 'web', locale: {}, safeSearch: true, page: 1 },
                  context,
              )
            : Promise.reject(new Error('not ui'));

    it('shows the article and caches it', async () => {
        const { context, fetch } = contextFor(pagesResponse(EINSTEIN));

        expect(await render('albert einstein', context)).toContain(
            'Albert Einstein',
        );
        expect(await render('albert einstein', context)).toContain(
            'Albert Einstein',
        );
        // The article, then its intro's HTML for the infobox.
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('adds facts from the infobox', async () => {
        const { context } = contextFor(
            pagesResponse(EINSTEIN),
            Response.json({
                parse: {
                    text: `<table class="infobox"><tbody><tr>
                        <th class="infobox-label">Fields</th>
                        <td class="infobox-data"><a href="/wiki/Physics" title="Physics">Physics</a></td>
                    </tr></tbody></table>`,
                },
            }),
        );

        const html = await render('albert einstein', context);

        expect(html).toContain('<th>Fields</th>');
        expect(html).toContain(
            '<td><a href="/search?q=Physics">Physics</a></td>',
        );
    });

    it('shows the article without facts when the infobox request fails, and tries again next time', async () => {
        const { context, fetch } = contextFor(
            pagesResponse(EINSTEIN),
            new Response('', { status: 429 }),
        );

        const html = await render('albert einstein', context);

        expect(html).toContain('German-born theoretical physicist');
        expect(html).not.toContain('<table');

        await render('albert einstein', context);
        expect(fetch).toHaveBeenCalledTimes(4);
    });

    it('finds an article whose title differs from the query in case', async () => {
        const { context, fetch } = contextFor(
            Response.json({ query: FRANZ_JOSEPH_RESULT }),
        );

        expect(await render('franz joseph', context)).toContain(
            'Franz Joseph I',
        );
        expect(new URL(fetch.mock.calls[1][0]).searchParams.get('page')).toBe(
            'Franz Joseph I',
        );
    });

    it('caches misses', async () => {
        const { context, fetch } = contextFor(
            pagesResponse({
                title: 'How to cook rice',
                fullurl: '',
                missing: true,
            }),
        );

        expect(await render('how to cook rice', context)).toBe('');
        expect(await render('how to cook rice', context)).toBe('');
        expect(fetch).toHaveBeenCalledOnce();
    });

    it('shows nothing for an empty query', async () => {
        const { context, fetch } = contextFor(pagesResponse(EINSTEIN));

        expect(await render('  ', context)).toBe('');
        expect(fetch).not.toHaveBeenCalled();
    });

    it('throws when rate limited', async () => {
        const { context } = contextFor(new Response('', { status: 429 }));

        await expect(render('albert einstein', context)).rejects.toThrow(
            'rate limit',
        );
    });

    it('throws when Wikipedia fails', async () => {
        const { context } = contextFor(new Response('', { status: 500 }));

        await expect(render('albert einstein', context)).rejects.toThrow('500');
    });
});
