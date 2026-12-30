import { describe, expect, it } from 'vitest';
import type { ExtensionContext } from '../vendor-types.js';
import time from './index.js';

function createContext(
    respond: () => Promise<Response>,
    settings: ExtensionContext['settings'] = {},
): ExtensionContext {
    return {
        fetch: respond,
        cache: {
            get: () => Promise.resolve(undefined),
            set: () => Promise.resolve(),
            delete: () => Promise.resolve(),
        },
        settings: { time_format: 'auto', show_seconds: true, ...settings },
    };
}

const tokyoResponse = () =>
    Promise.resolve(
        Response.json({
            results: [
                {
                    name: 'Tokyo',
                    feature_code: 'PPLC',
                    country: 'Japan',
                    country_code: 'JP',
                    timezone: 'Asia/Tokyo',
                    population: 9_000_000,
                },
            ],
        }),
    );

const failingResponse = () => Promise.reject(new Error('offline'));

describe('time extension', () => {
    const render = (text: string, context = createContext(tokyoResponse)) =>
        time.type === 'search-widget' && time.render
            ? time.render(
                  {
                      text,
                      type: 'web',
                      locale: { language: 'de', region: 'AT' },
                      safeSearch: true,
                      page: 1,
                  },
                  context,
              )
            : Promise.reject(new Error('not ui'));

    it('shows the visitor’s own time', async () => {
        const html = await render('what time is it');

        expect(html).toContain('Your local time');
        expect(html).toContain('data-time-zone=""');
        expect(html).toContain('data-locale="de-AT"');
    });

    it('shows a geocoded place with its zone and credits the geocoder', async () => {
        const html = await render('time in tokyo');

        expect(html).toContain('Tokyo, Japan');
        expect(html).toContain('data-time-zone="Asia/Tokyo"');
        expect(html).toContain('Open-Meteo');
    });

    it('shows a fixed offset without the geocoder', async () => {
        const html = await render('utc+5:30', createContext(failingResponse));

        expect(html).toContain('UTC+05:30');
        expect(html).toContain('data-time-offset-minutes="330"');
        expect(html).not.toContain('Open-Meteo');
    });

    it('draws the map of zones', async () => {
        const html = await render('pst');

        expect(html).toContain('data-zone="America/Los_Angeles"');
        expect(html).toContain('data-time-land');
    });

    it('passes the clock settings to the browser', async () => {
        const html = await render(
            'time',
            createContext(tokyoResponse, {
                time_format: '24',
                show_seconds: false,
            }),
        );

        expect(html).toContain('data-time-format="24"');
        expect(html).toContain('data-time-seconds="false"');
    });

    it('says so when an explicit place can’t be looked up', async () => {
        expect(
            await render('time in tokyo', createContext(failingResponse)),
        ).toContain('unavailable right now');
    });

    it('shows nothing when a loose place can’t be looked up', async () => {
        expect(await render('tokyo time', createContext(failingResponse))).toBe(
            '',
        );
    });

    it('shows nothing for other searches', async () => {
        expect(await render('screen time')).toBe('');
        expect(await render('timer for pasta')).toBe('');
    });
});
