/**
 * The newest release of each tracked repository, newest first, for dashboards.
 *
 * - Every source is read signed out. Only GitHub takes a token, as it allows few requests without one.
 * - render shows the panel at once, so a slow source never holds up the page. stream fills it in.
 */

import { Eta } from 'eta';
import type {
    ExtensionContext,
    SearchLocale,
    DashboardWidgetExtension,
    DashboardWidgetRequest,
} from '../vendor-types.js';
import {
    fetchLatestRelease,
    parseTrackedRepository,
    RELEASE_SOURCE_NAMES,
    type Release,
    type ReleaseSource,
    type TrackedRepository,
} from './release-sources.ts';

interface ReleasesSettings {
    // As set, e.g. "gitlab:fdroid/fdroidclient".
    repositoryTexts: string[];
    showSourceIcons: boolean;
    githubToken: string;
    openInNewTab: boolean;
}

interface RepositoryRelease {
    repository: TrackedRepository;
    release: Release;
}

interface ReleaseRow {
    repositoryName: string;
    source: ReleaseSource;
    // e.g. "GitHub", shown under the repository's name.
    sourceName: string;
    version: string;
    url: string;
    publishedAt: string;
    // How long ago it was released, e.g. "3 days ago". Empty without a date.
    publishedAgo: string;
}

// Long, as releases are rare and GitHub allows a signed-out address only 60 requests an hour.
const CACHE_TTL_MS = 60 * 60 * 1000;
// Bumped when Release changes, so older cached releases aren't rendered.
const CACHE_KEY_PREFIX = 'v1:';

const eta = new Eta({ views: `${import.meta.dirname}/views`, cache: true });

export default {
    type: 'dashboard-widget',
    id: 'releases',
    name: 'Releases',
    render,
    stream,
} satisfies DashboardWidgetExtension;

function render(_request: DashboardWidgetRequest, context: ExtensionContext): Promise<string> {
    const settings = readSettings(context);

    if (settings.repositoryTexts.length === 0) {
        return Promise.resolve(renderMessage('No repositories yet. Add one to "repositories", e.g. glanceapp/glance.'));
    }

    return Promise.resolve(eta.render('shell', {}));
}

/**
 * The whole panel with the release of every repository that loaded, or with why none did.
 */
async function* stream(request: DashboardWidgetRequest, context: ExtensionContext): AsyncGenerator<string> {
    const settings = readSettings(context);

    if (settings.repositoryTexts.length === 0) return;

    const results = await Promise.allSettled(
        settings.repositoryTexts.map((repositoryText) =>
            lookUpRepositoryRelease(repositoryText, settings.githubToken, request.signal, context),
        ),
    );
    const loadedReleases = results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
    const failedRepositoryNames = settings.repositoryTexts.filter((_text, index) => results[index].status === 'rejected');

    if (loadedReleases.length === 0) {
        yield renderMessage(describeFailure(settings, results));
        return;
    }

    yield eta.render('releases', {
        rows: sortNewestFirst(loadedReleases).map(toReleaseRow(Date.now(), request.locale)),
        summary: describeRepositoryCount(loadedReleases.length),
        failedRepositoryNames,
        showSourceIcons: settings.showSourceIcons,
        openInNewTab: settings.openInNewTab,
    });
}

function readSettings(context: ExtensionContext): ReleasesSettings {
    const { repositories, show_source_icons, github_token, open_in_new_tab } = context.settings;

    return {
        repositoryTexts: readRepositoryTexts(repositories),
        showSourceIcons: show_source_icons !== false,
        githubToken: typeof github_token === 'string' ? github_token.trim() : '',
        openInNewTab: open_in_new_tab === true,
    };
}

/**
 * The saved repositories, without blanks or repeats.
 */
function readRepositoryTexts(value: unknown): string[] {
    if (!Array.isArray(value)) return [];

    const repositoryTexts = value
        .filter((repositoryText): repositoryText is string => typeof repositoryText === 'string')
        .map((repositoryText) => repositoryText.trim())
        .filter(Boolean);

    return [...new Set(repositoryTexts)];
}

/**
 * The repository's release, cached. Failures aren't, so a repository whose source was down is tried again next time.
 */
async function lookUpRepositoryRelease(
    repositoryText: string,
    githubToken: string,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<RepositoryRelease> {
    const repository = parseTrackedRepository(repositoryText);
    const cacheKey = `${CACHE_KEY_PREFIX}${repository.source}:${repository.path}:${repository.tag}`;
    const cached = await context.cache.get<Release>(cacheKey);

    if (cached !== undefined) return { repository, release: cached };

    const release = await fetchLatestRelease(repository, githubToken, signal, context);

    await context.cache.set(cacheKey, release, CACHE_TTL_MS);

    return { repository, release };
}

/**
 * Releases without a date go last.
 */
function sortNewestFirst(repositoryReleases: RepositoryRelease[]): RepositoryRelease[] {
    // ISO 8601 dates in UTC sort as text, and an empty one sorts below any date.
    return repositoryReleases.sort((first, second) => {
        if (first.release.publishedAt === second.release.publishedAt) return 0;

        return first.release.publishedAt < second.release.publishedAt ? 1 : -1;
    });
}

function toReleaseRow(now: number, locale: SearchLocale): (repositoryRelease: RepositoryRelease) => ReleaseRow {
    const relativeTimeFormat = new Intl.RelativeTimeFormat(toLanguageTag(locale) || undefined, { numeric: 'auto' });

    return ({ repository, release }) => ({
        repositoryName: repository.path,
        source: repository.source,
        sourceName: RELEASE_SOURCE_NAMES[repository.source],
        version: release.version,
        url: release.url,
        publishedAt: release.publishedAt,
        publishedAgo: formatPublishedAgo(release.publishedAt, now, relativeTimeFormat),
    });
}

/**
 * "1 repository" or "6 repositories".
 */
function describeRepositoryCount(repositoryCount: number): string {
    return repositoryCount === 1 ? '1 repository' : `${repositoryCount} repositories`;
}

function describeFailure(settings: ReleasesSettings, results: PromiseSettledResult<RepositoryRelease>[]): string {
    const firstFailure = results.find((result) => result.status === 'rejected')?.reason;
    const reason = firstFailure instanceof Error ? firstFailure.message : String(firstFailure);
    const summary =
        settings.repositoryTexts.length === 1 ? "Couldn't load the repository." : "Couldn't load any of the repositories.";

    return `${summary} ${reason}.`;
}

function renderMessage(message: string): string {
    return eta.render('message', { message });
}

const RELATIVE_TIME_UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
    ['year', 365 * 24 * 60 * 60 * 1000],
    ['month', 30 * 24 * 60 * 60 * 1000],
    ['week', 7 * 24 * 60 * 60 * 1000],
    ['day', 24 * 60 * 60 * 1000],
    ['hour', 60 * 60 * 1000],
    ['minute', 60 * 1000],
];

/**
 * "3 days ago" in the largest unit that fits, as the server doesn't know the visitor's time zone for a date.
 */
function formatPublishedAgo(
    publishedAt: string,
    now: number,
    relativeTimeFormat: Intl.RelativeTimeFormat,
): string {
    if (!publishedAt) return '';

    // A date a little in the future, from a clock that's off, reads as just now.
    const elapsedMs = Math.max(0, now - new Date(publishedAt).getTime());
    const unit = RELATIVE_TIME_UNITS.find(([, unitMs]) => elapsedMs >= unitMs);

    if (!unit) return relativeTimeFormat.format(0, 'minute');

    const [unitName, unitMs] = unit;

    return relativeTimeFormat.format(-Math.floor(elapsedMs / unitMs), unitName);
}

/**
 * "de-AT", or "de" without a region. Empty without either.
 */
function toLanguageTag({ language, region }: SearchLocale): string {
    return [language, region].filter(Boolean).join('-');
}
