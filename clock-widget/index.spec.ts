import { describe, expect, it } from 'vitest';
import type { ExtensionContext } from '../vendor-types.js';
import clock, { cityOf } from './index.js';

function createContext(
    settings: ExtensionContext['settings'] = {},
): ExtensionContext {
    return {
        fetch: () => Promise.reject(new Error('The clock fetches nothing')),
        cache: {
            get: () => Promise.resolve(undefined),
            set: () => Promise.resolve(),
            delete: () => Promise.resolve(),
        },
        settings: {
            time_zone: '',
            label: '',
            time_format: 'auto',
            show_seconds: false,
            ...settings,
        },
    };
}

const render = (settings: ExtensionContext['settings'] = {}) =>
    clock.render(
        { locale: { language: 'en', region: 'GB' } },
        createContext(settings),
    );

describe('clock extension', () => {
    it("shows the visitor's own time without a zone, for the browser to fill in", async () => {
        const html = await render();

        expect(html).toContain('Local time');
        expect(html).toContain('data-clock-zone=""');
        expect(html).toContain('data-locale="en-GB"');
        expect(html).toContain(
            '<time class="ui-large" data-clock-time>&nbsp;</time>',
        );
    });

    it('shows a set zone under its city, or the label it is given', async () => {
        expect(await render({ time_zone: 'America/New_York' })).toContain(
            '<h2 class="panel-title">New York</h2>',
        );
        expect(
            await render({ time_zone: 'Asia/Tokyo', label: 'Office' }),
        ).toContain('<h2 class="panel-title">Office</h2>');
    });

    it('passes the time format and seconds on to the browser', async () => {
        const html = await render({ time_format: '24', show_seconds: true });

        expect(html).toContain(
            'data-clock-format="24" data-clock-seconds="true"',
        );
    });

    it('says so for a zone that does not exist', async () => {
        const html = await render({ time_zone: 'Mars/Olympus' });

        expect(html).toContain('"Mars/Olympus" isn\'t a time zone');
        expect(html).not.toContain('data-clock');
    });

    it('names a zone by its city', () => {
        expect(cityOf('America/Argentina/Buenos_Aires')).toBe('Buenos Aires');
        expect(cityOf('UTC')).toBe('UTC');
    });
});
