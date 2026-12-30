import { describe, expect, it } from 'vitest';
import type { ExtensionContext } from '../vendor-types.js';
import launchpad, { hostOf, iconUrlOf } from './index.js';

function createContext(
    settings: ExtensionContext['settings'] = {},
): ExtensionContext {
    return {
        fetch: () => Promise.reject(new Error('The launchpad fetches nothing')),
        cache: {
            get: () => Promise.resolve(undefined),
            set: () => Promise.resolve(),
            delete: () => Promise.resolve(),
        },
        settings: { apps: [], ...settings },
    };
}

const render = (settings: ExtensionContext['settings'] = {}) =>
    launchpad.render({ locale: {} }, createContext(settings));

describe('launchpad extension', () => {
    it('links to each app under its title, in order', async () => {
        const html = await render({
            apps: [
                { title: 'Jellyfin', url: 'https://jellyfin.example.com' },
                { title: 'Gitea', url: 'https://git.example.com' },
            ],
        });

        expect(html).toContain(
            '<a class="ui-tile launchpad-tile" href="https://jellyfin.example.com">',
        );
        expect(html).toContain(
            '<span class="launchpad-tile-title">Jellyfin</span>',
        );
        expect(html.indexOf('Jellyfin')).toBeLessThan(html.indexOf('Gitea'));
    });

    it('opens each app in a new tab when set to', async () => {
        const apps = [{ title: 'Gitea', url: 'https://git.example.com' }];

        expect(await render({ apps, open_in_new_tab: true })).toContain(
            'href="https://git.example.com" target="_blank" rel="noopener noreferrer">',
        );
        expect(await render({ apps })).not.toContain('target="_blank"');
    });

    it("shows an app's icon, or a generic one without", async () => {
        const html = await render({
            apps: [
                {
                    title: 'Jellyfin',
                    url: 'https://jellyfin.example.com',
                    icon: 'jellyfin',
                },
                { title: 'Gitea', url: 'https://git.example.com' },
            ],
        });

        expect(html).toContain(
            'src="https://cdn.jsdelivr.net/gh/selfhst/icons/webp/jellyfin.webp"',
        );
        expect(html).toContain('<svg class="ui-avatar"');
    });

    it('skips an app without a title or URL', async () => {
        const html = await render({
            apps: [
                { title: 'No URL' },
                { url: 'https://untitled.example.com' },
                { title: 'Gitea', url: 'https://git.example.com' },
            ],
        });

        expect(html).not.toContain('No URL');
        expect(html).not.toContain('untitled.example.com');
        expect(html).toContain('Gitea');
    });

    it('shows an app\'s host under its title, without "www."', () => {
        expect(hostOf('https://www.youtube.com/feed')).toBe('youtube.com');
        expect(hostOf('http://192.168.1.10:8096')).toBe('192.168.1.10:8096');
        expect(hostOf('not a url')).toBe('not a url');
    });

    it('lays the apps out in the set number of columns, 4 by default and 8 at most', async () => {
        const apps = [{ title: 'Gitea', url: 'https://git.example.com' }];

        expect(await render({ apps, columns: 6 })).toContain(
            'data-launchpad-columns="6"',
        );
        expect(await render({ apps })).toContain('data-launchpad-columns="4"');
        expect(await render({ apps, columns: 0 })).toContain(
            'data-launchpad-columns="4"',
        );
        expect(await render({ apps, columns: 20 })).toContain(
            'data-launchpad-columns="8"',
        );
    });

    it('shows each app on one line, without its host, in the small variant', async () => {
        const apps = [{ title: 'Gitea', url: 'https://git.example.com' }];
        const small = await render({ apps, variant: 'small' });
        const fallback = await render({ apps, variant: 'unknown' });

        expect(small).toContain('class="launchpad launchpad-small"');
        expect(small).toContain(
            '<span class="launchpad-tile-title">Gitea</span>',
        );
        expect(small).not.toContain('launchpad-tile-host');
        expect(small).not.toContain('launchpad-tile-arrow');
        expect(fallback).not.toContain('launchpad-small');
        expect(fallback).toContain(
            '<span class="launchpad-tile-host">git.example.com</span>',
        );
    });

    it('says how to add apps while there are none', async () => {
        expect(await render()).toContain('No apps yet');
    });

    it('takes an icon URL as given, and any other icon as a selfh.st name', () => {
        expect(iconUrlOf('https://example.com/icon.png')).toBe(
            'https://example.com/icon.png',
        );
        expect(iconUrlOf('Home-Assistant')).toBe(
            'https://cdn.jsdelivr.net/gh/selfhst/icons/webp/home-assistant.webp',
        );
        expect(iconUrlOf('')).toBe('');
    });
});
