import { describe, expect, it, vi } from 'vitest';
import type { ExtensionContext } from '../vendor-types.js';
import { fetchFacts, introUrl, readFacts } from './infobox.js';

function row(label: string, value: string): string {
    return `<tr><th class="infobox-label">${label}</th><td class="infobox-data">${value}</td></tr>`;
}

function infobox(...rows: string[]): string {
    return `<table class="infobox"><tbody>${rows.join('')}</tbody></table>`;
}

function contextFor(response: Response) {
    const fetch = vi.fn(() => Promise.resolve(response));

    return { context: { fetch } as unknown as ExtensionContext, fetch };
}

describe('introUrl', () => {
    it("asks English Wikipedia for the HTML of the article's intro", () => {
        const url = new URL(introUrl('Albert Einstein'));

        expect(url.host).toBe('en.wikipedia.org');
        expect(url.searchParams.get('action')).toBe('parse');
        expect(url.searchParams.get('page')).toBe('Albert Einstein');
        expect(url.searchParams.get('section')).toBe('0');
    });
});

describe('readFacts', () => {
    it('reads the labelled rows of the first infobox', () => {
        const html = `${infobox(
            '<tr><th class="infobox-above">Albert Einstein</th></tr>',
            '<tr><td class="infobox-image"><img src="einstein.jpg"></td></tr>',
            row('Children', '3'),
        )}${infobox(row('Other', 'box'))}`;

        expect(readFacts(html)).toEqual([{ label: 'Children', html: '3' }]);
    });

    it('returns nothing without an infobox', () => {
        expect(readFacts('<p>Intro.</p>')).toEqual([]);
    });

    it('links articles to a search for their title', () => {
        const [fact] = readFacts(
            infobox(
                row(
                    'Died',
                    '<a href="/wiki/Princeton,_New_Jersey" title="Princeton, New Jersey">Princeton</a>',
                ),
            ),
        );

        expect(fact.html).toBe(
            '<a href="/search?q=Princeton%2C+New+Jersey">Princeton</a>',
        );
    });

    it('keeps links to other sites and turns the rest into text', () => {
        const [fact] = readFacts(
            infobox(
                row(
                    'Website',
                    '<a class="external text" href="https://www.rust-lang.org">rust-lang.org</a>, ' +
                        '<a class="new" href="/wiki/Missing" title="Missing">Missing</a>',
                ),
            ),
        );

        expect(fact.html).toBe(
            '<a href="https://www.rust-lang.org">rust-lang.org</a>, Missing',
        );
    });

    it('leaves out footnotes, hidden dates, styles and coordinates', () => {
        const [fact] = readFacts(
            infobox(
                row(
                    'Born',
                    '<style>.bday{}</style><span style="display:none">(<span class="bday">1879-03-14</span>)</span>' +
                        '14 March 1879<span class="noprint">; 147 years ago</span>' +
                        '<sup class="reference"><a href="#cite_note-1">[1]</a></sup>' +
                        '<span class="geo-inline">48°9′9″N</span>',
                ),
            ),
        );

        expect(fact.html).toBe('14 March 1879');
    });

    it('separates lines and list items with commas', () => {
        const [born, education] = readFacts(
            infobox(
                row(
                    'Born',
                    '14 March 1879<br><div style="display:inline">Ulm, Germany</div>',
                ),
                row(
                    'Education',
                    '<div class="plainlist"><ul><li>ETH Zurich</li>\n<li>University of Zurich</li></ul></div>',
                ),
            ),
        );

        expect(born.html).toBe('14 March 1879, Ulm, Germany');
        expect(education.html).toBe('ETH Zurich, University of Zurich');
    });

    it('keeps notes in parentheses with the item before them', () => {
        const [fact] = readFacts(
            infobox(
                row(
                    'Spouses',
                    '<div class="marriage-display-inline"><div style="display:inline-block">Mileva Marić</div>' +
                        '<div class="marriage-line-margin2px">\u200B</div>(m. 1903; div. 1919)</div>',
                ),
            ),
        );

        expect(fact.html).toBe('Mileva Marić (m. 1903; div. 1919)');
    });

    it('cuts long lists short', () => {
        const [fact] = readFacts(
            infobox(row('Starring', 'A<br>B<br>C<br>D<br>E<br>F')),
        );

        expect(fact.html).toBe('A, B, C, D, …');
    });

    it('keeps formulas as MathML', () => {
        const math = '<math><mfrac><mi>a</mi><mi>b</mi></mfrac></math>';
        const [fact] = readFacts(infobox(row('Ratio', `ratio ${math}`)));

        expect(fact.html).toBe(`ratio ${math}`);
    });

    it("keeps the spaces between a number's digit groups", () => {
        const [fact] = readFacts(
            infobox(
                row(
                    'Aphelion',
                    '249<span style="margin-left: 0.25em">261</span>&nbsp;km',
                ),
            ),
        );

        expect(fact.html).toBe('249\u202F261 km');
    });

    it('names sub-rows after their section', () => {
        const facts = readFacts(
            infobox(
                '<tr><th class="infobox-header">Government</th></tr>',
                row('•&nbsp;Mayor', 'Matúš Vallo'),
            ),
        );

        expect(facts).toEqual([
            { label: 'Government · Mayor', html: 'Matúš Vallo' },
        ]);
    });

    it('spaces out label parts on their own lines', () => {
        const [fact] = readFacts(
            infobox(row('Capital<div>and largest city</div>', 'Bratislava')),
        );

        expect(fact.label).toBe('Capital and largest city');
    });

    it('skips collapsed lists, empty values and repeated labels', () => {
        const facts = readFacts(
            infobox(
                row(
                    'Awards',
                    '<div class="mw-collapsible mw-collapsed"><i>See list</i><ul><li>Nobel Prize</li></ul></div>',
                ),
                row(
                    'Signature',
                    '<span typeof="mw:File"><img src="sig.png"></span>',
                ),
                row('Born', '1879'),
                row('Born', 'Ulm'),
            ),
        );

        expect(facts).toEqual([{ label: 'Born', html: '1879' }]);
    });

    it('shows at most eight rows', () => {
        const rows = Array.from({ length: 10 }, (_, index) =>
            row(`Label ${index}`, `Value ${index}`),
        );

        expect(readFacts(infobox(...rows))).toHaveLength(8);
    });
});

describe('fetchFacts', () => {
    it("reads the infobox of the article's intro", async () => {
        const { context, fetch } = contextFor(
            Response.json({ parse: { text: infobox(row('Children', '3')) } }),
        );

        expect(await fetchFacts('Albert Einstein', undefined, context)).toEqual(
            [{ label: 'Children', html: '3' }],
        );
        expect(fetch).toHaveBeenCalledWith(
            introUrl('Albert Einstein'),
            expect.anything(),
        );
    });

    it('throws when the API answers with an error', async () => {
        const { context } = contextFor(
            Response.json({
                error: { info: "The page you specified doesn't exist." },
            }),
        );

        await expect(fetchFacts('Nope', undefined, context)).rejects.toThrow(
            "doesn't exist",
        );
    });

    it('throws when Wikipedia fails', async () => {
        const { context } = contextFor(new Response('', { status: 500 }));

        await expect(fetchFacts('Nope', undefined, context)).rejects.toThrow(
            '500',
        );
    });
});
