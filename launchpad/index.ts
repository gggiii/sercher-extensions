/**
 * A launchpad for dashboards and a search page's home: links to the apps listed in its settings.
 */

import { Eta } from 'eta';
import type {
    ExtensionContext,
    ExtensionSettingObject,
    DashboardWidgetExtension,
} from '../vendor-types.js';

const SELFHST_ICONS_URL = 'https://cdn.jsdelivr.net/gh/selfhst/icons/webp';
const DEFAULT_COLUMNS = 4;
// client/style.css has a rule for each count up to this one.
const MAX_COLUMNS = 8;

const eta = new Eta({ views: `${import.meta.dirname}/views`, cache: true });

type LaunchpadVariant = 'default' | 'small';

interface LaunchpadApp {
    title: string;
    url: string;
    // Shown under the title, e.g. "git.example.com" for "https://www.git.example.com/explore".
    host: string;
    // Empty for the generic icon.
    iconUrl: string;
}

function renderLaunchpad(context: ExtensionContext): string {
    return eta.render('launchpad', {
        apps: readApps(context),
        columns: readColumns(context),
        variant: readVariant(context),
        openInNewTab: context.settings.open_in_new_tab === true,
    });
}

function readApps(context: ExtensionContext): LaunchpadApp[] {
    const { apps } = context.settings;

    if (!Array.isArray(apps)) return [];

    return apps
        .filter((app): app is ExtensionSettingObject => typeof app === 'object')
        .map(toLaunchpadApp)
        .filter((app) => app.title && app.url);
}

function readVariant(context: ExtensionContext): LaunchpadVariant {
    return context.settings.variant === 'small' ? 'small' : 'default';
}

// Falls back to the default for anything but a whole number above 0, which would break the grid.
function readColumns(context: ExtensionContext): number {
    const { columns } = context.settings;

    if (!Number.isInteger(columns) || Number(columns) < 1) return DEFAULT_COLUMNS;

    return Math.min(Number(columns), MAX_COLUMNS);
}

function toLaunchpadApp(app: ExtensionSettingObject): LaunchpadApp {
    const url = String(app.url ?? '').trim();

    return {
        title: String(app.title ?? '').trim(),
        url,
        host: hostOf(url),
        iconUrl: iconUrlOf(String(app.icon ?? '').trim()),
    };
}

/**
 * The URL's host without a leading "www.", or the URL as given when it doesn't parse.
 */
export function hostOf(url: string): string {
    if (!URL.canParse(url)) return url;

    return new URL(url).host.replace(/^www\./, '');
}

/**
 * The icon as given when it's a URL, or else the selfh.st/icons icon by that name, e.g. "jellyfin".
 */
export function iconUrlOf(icon: string): string {
    if (!icon) return '';
    if (isHttpUrl(icon)) return icon;

    return `${SELFHST_ICONS_URL}/${encodeURIComponent(icon.toLowerCase())}.webp`;
}

function isHttpUrl(text: string): boolean {
    return /^https?:\/\//i.test(text);
}

export default {
    type: 'dashboard-widget',
    id: 'launchpad',
    name: 'Launchpad',
    render: (_request, context) => Promise.resolve(renderLaunchpad(context)),
} satisfies DashboardWidgetExtension;
