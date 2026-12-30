import { describe, expect, it } from 'vitest';
import type { SearchLocale } from '../vendor-types.js';
import calendar from './index.js';

const render = (locale: SearchLocale = { language: 'en', region: 'GB' }) =>
    calendar.render({ locale });

describe('calendar extension', () => {
    it('renders the shell for the browser to fill in, with buttons to page through months', async () => {
        const html = await render();

        expect(html).toContain('data-locale="en-GB"');
        expect(html).toContain('<span data-calendar-month>&nbsp;</span>');
        expect(html).toContain('data-calendar-action="previous"');
        expect(html).toContain('data-calendar-action="next"');
        expect(html).toContain('<tbody data-calendar-weeks></tbody>');
    });

    it('leaves the locale to the browser without one', async () => {
        expect(await render({})).toContain('data-locale=""');
    });
});
