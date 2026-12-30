import { describe, expect, it } from 'vitest';
import type {
    ExtensionContext,
    SearchWidgetExtension,
} from '../vendor-types.js';
import mathExtension from './index.js';

// Typed as the contract, so it's called the way the app calls it.
const math: SearchWidgetExtension = mathExtension;

const context: ExtensionContext = {
    fetch: () => Promise.reject(new Error('offline')),
    cache: {
        get: () => Promise.resolve(undefined),
        set: () => Promise.resolve(),
        delete: () => Promise.resolve(),
    },
    settings: {},
};

describe('math extension', () => {
    const render = (text: string) =>
        math.render
            ? math.render(
                  {
                      text,
                      type: 'web',
                      locale: {},
                      safeSearch: true,
                      page: 1,
                  },
                  context,
              )
            : Promise.reject(new Error('not ui'));

    it('shows the answer in the calculator', async () => {
        const html = await render('2+2');

        expect(html).toContain('data-math-calculator');
        expect(html).toContain('2 + 2 =');
        expect(html).toContain('data-math-value="4"');
        expect(html).toContain('data-math-answer="4"');
    });

    it('shows an empty calculator', async () => {
        const html = await render('calculator');

        expect(html).toContain('data-math-calculator');
        expect(html).toContain('data-math-value=""');
    });

    it('shows a plot of the functions, tidied up', async () => {
        const html = await render('plot sin x and x^2');

        expect(html).toContain('data-math-plot-functions="sin(x), x^2"');
        expect(html).not.toContain('<input');
    });

    it('shows nothing for a plot it can’t read', async () => {
        expect(await render('plot x^')).toBe('');
    });

    it('says Math on every panel', async () => {
        expect(await render('2+2')).toContain('>Math</h2>');
        expect(await render('plot sin x')).toContain('>Math</h2>');
    });

    it('shows nothing for calculations without an answer', async () => {
        expect(await render('1/0')).toBe('');
        expect(await render('sqrt(-1)')).toBe('');
    });

    it('shows nothing for other searches', async () => {
        expect(await render('weather in vienna')).toBe('');
        expect(await render('2024')).toBe('');
    });
});
