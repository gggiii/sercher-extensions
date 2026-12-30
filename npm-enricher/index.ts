/**
 * Enricher for npmjs.com results: shows a package card with extra metadata.
 */

import { Eta } from 'eta';
import type {
    EnricherExtension,
    ExtensionContext,
    SearchQuery,
    WebResult,
} from '../vendor-types.js';
import { HTTP_NOT_FOUND } from '../shared/http-status.ts';

const NPM_REGISTRY_URL = 'https://registry.npmjs.org';
const NPM_WEEKLY_DOWNLOADS_URL =
    'https://api.npmjs.org/downloads/point/last-week';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
// Bumped when Package changes, so older cached packages aren't rendered.
const CACHE_KEY_PREFIX = 'v1:';
const PACKAGE_PAGE_SEGMENT = 'package';
// Scoped or plain, as npm allows them. Old packages may have capitals.
const PACKAGE_NAME_PATTERN = /^(@[a-z0-9~-][\w.~-]*\/)?[a-z0-9~-][\w.~-]*$/i;

/**
 * The registry's manifest of a package version, only the fields the card shows.
 */
interface PackageManifest {
    name: string;
    description?: string;
    license?: string | { type?: string };
}

export interface Package {
    name: string;
    description?: string;
    license?: string;
    weeklyDownloads?: number;
}

const eta = new Eta({ views: `${import.meta.dirname}/views`, cache: true });

const compactNumberFormat = new Intl.NumberFormat('en', {
    notation: 'compact',
    maximumFractionDigits: 1,
});

export default {
    type: 'enricher',
    id: 'npm',
    name: 'npm',
    hosts: ['npmjs.com'],
    enrich,
} satisfies EnricherExtension;

async function enrich(
    result: WebResult,
    query: SearchQuery,
    context: ExtensionContext,
): Promise<string> {
    const packageName = findPackageName(result.url);

    if (!packageName) return '';

    const npmPackage = await lookUpPackage(packageName, query.signal, context);

    if (!npmPackage) return '';

    return renderPackage(result.url, npmPackage);
}

/**
 * The package name for a package's front page, not its versions or other pages.
 */
export function findPackageName(url: string): string | undefined {
    const [firstSegment, ...packageSegments] = new URL(url).pathname
        .split('/')
        .filter(Boolean);

    if (firstSegment !== PACKAGE_PAGE_SEGMENT) return undefined;

    // The pattern allows one slash, only after a scope, so /package/eta/v/1.0.0 fails it.
    const packageName = decodeOrUndefined(packageSegments.join('/'));

    if (packageName === undefined) return undefined;

    return PACKAGE_NAME_PATTERN.test(packageName) ? packageName : undefined;
}

/**
 * The package's details, cached, misses included.
 */
async function lookUpPackage(
    packageName: string,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<Package | null> {
    // Misses are kept so a page that only looks like a package isn't asked about again.
    const cacheKey = CACHE_KEY_PREFIX + packageName;
    const cached = await context.cache.get<Package | null>(cacheKey);

    if (cached !== undefined) return cached;

    const npmPackage = await fetchPackage(packageName, signal, context);

    await context.cache.set(cacheKey, npmPackage, CACHE_TTL_MS);

    return npmPackage;
}

/**
 * The package's manifest and weekly downloads, fetched together. Null when npm doesn't know it.
 */
async function fetchPackage(
    packageName: string,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<Package | null> {
    const [manifest, weeklyDownloads] = await Promise.all([
        fetchManifest(packageName, signal, context),
        fetchWeeklyDownloads(packageName, signal, context),
    ]);

    if (!manifest) return null;

    return {
        name: manifest.name,
        description: manifest.description,
        license: licenseName(manifest.license),
        weeklyDownloads,
    };
}

/**
 * The latest version's manifest, or null for an unknown package. Throws when npm fails.
 */
async function fetchManifest(
    packageName: string,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<PackageManifest | null> {
    const response = await context.fetch(
        `${NPM_REGISTRY_URL}/${packageName}/latest`,
        { signal },
    );

    if (response.status === HTTP_NOT_FOUND) return null;
    if (!response.ok) throw new Error(`npm responded with ${response.status}`);

    return (await response.json()) as PackageManifest;
}

/**
 * The package's weekly downloads, or undefined when npm doesn't answer or fails.
 */
async function fetchWeeklyDownloads(
    packageName: string,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<number | undefined> {
    // Download counts are a nice extra, so any failure leaves the card without them.
    try {
        return await requestWeeklyDownloads(packageName, signal, context);
    } catch {
        return undefined;
    }
}

async function requestWeeklyDownloads(
    packageName: string,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<number | undefined> {
    const response = await context.fetch(
        `${NPM_WEEKLY_DOWNLOADS_URL}/${packageName}`,
        { signal },
    );

    if (!response.ok) return undefined;

    const { downloads } = (await response.json()) as { downloads?: unknown };

    return typeof downloads === 'number' ? downloads : undefined;
}

export function renderPackage(url: string, npmPackage: Package): string {
    const { scope, unscopedName } = splitScope(npmPackage.name);

    return eta.render('package', {
        url,
        scope,
        name: unscopedName,
        description: npmPackage.description,
        license: npmPackage.license,
        downloads: formatWeeklyDownloads(npmPackage.weeklyDownloads),
    });
}

/**
 * "@types/node" as its scope "@types" and the name "node". Plain names have no scope.
 */
function splitScope(packageName: string): {
    scope?: string;
    unscopedName: string;
} {
    const slashIndex = packageName.indexOf('/');

    if (slashIndex === -1) return { unscopedName: packageName };

    return {
        scope: packageName.slice(0, slashIndex),
        unscopedName: packageName.slice(slashIndex + 1),
    };
}

function formatWeeklyDownloads(
    weeklyDownloads: number | undefined,
): string | undefined {
    if (weeklyDownloads === undefined) return undefined;

    return compactNumberFormat.format(weeklyDownloads);
}

/**
 * The license's name, whether the manifest gives a string or an object.
 */
function licenseName(license: PackageManifest['license']): string | undefined {
    if (typeof license === 'string') return license;

    return license?.type;
}

/**
 * Decodes a URL part, or undefined when its escapes are broken.
 */
function decodeOrUndefined(text: string): string | undefined {
    try {
        return decodeURIComponent(text);
    } catch {
        return undefined;
    }
}
