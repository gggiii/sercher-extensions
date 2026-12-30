/**
 * The newest release of a repository on GitHub, GitLab or Codeberg, or the newest tag of an image on Docker Hub.
 */

import type { ExtensionContext } from '../vendor-types.js';
import {
    HTTP_FORBIDDEN,
    HTTP_NOT_FOUND,
    HTTP_TOO_MANY_REQUESTS,
    HTTP_UNAUTHORIZED,
} from '../shared/http-status.ts';

export type ReleaseSource = 'github' | 'gitlab' | 'codeberg' | 'dockerhub';

export interface TrackedRepository {
    source: ReleaseSource;
    // As shown, e.g. "glanceapp/glance", or "nginx" for one of Docker Hub's official images.
    path: string;
    // Only for Docker Hub: the tag to follow, e.g. "latest". Empty follows whichever tag was pushed last.
    tag: string;
}

export interface Release {
    // The release's tag, e.g. "v1.2.3".
    version: string;
    // The release's page at its source.
    url: string;
    // ISO 8601. Empty when the source gives no date.
    publishedAt: string;
}

// The parts of each source's response the widget reads. They send many more.
interface RawForgeRelease {
    tag_name?: unknown;
    published_at?: unknown;
    html_url?: unknown;
}

interface RawGitlabRelease {
    tag_name?: unknown;
    released_at?: unknown;
    _links?: { self?: unknown };
}

interface RawDockerHubTag {
    name?: unknown;
    tag_last_pushed?: unknown;
    last_updated?: unknown;
}

export const RELEASE_SOURCE_NAMES: Record<ReleaseSource, string> = {
    github: 'GitHub',
    gitlab: 'GitLab',
    codeberg: 'Codeberg',
    dockerhub: 'Docker Hub',
};

const DEFAULT_RELEASE_SOURCE: ReleaseSource = 'github';
const NAME_PATTERN_SOURCE = '[A-Za-z0-9_.-]+';
// GitLab's projects can sit in nested groups, and Docker Hub's official images have no owner.
const REPOSITORY_PATH_PATTERNS: Record<ReleaseSource, RegExp> = {
    github: new RegExp(`^${NAME_PATTERN_SOURCE}/${NAME_PATTERN_SOURCE}$`),
    gitlab: new RegExp(`^${NAME_PATTERN_SOURCE}(/${NAME_PATTERN_SOURCE})+$`),
    codeberg: new RegExp(`^${NAME_PATTERN_SOURCE}/${NAME_PATTERN_SOURCE}$`),
    dockerhub: new RegExp(`^${NAME_PATTERN_SOURCE}(/${NAME_PATTERN_SOURCE})?$`),
};
const DOCKER_HUB_TAG_PATTERN = new RegExp(`^${NAME_PATTERN_SOURCE}$`);
const DOCKER_HUB_OFFICIAL_OWNER = 'library';
// GitHub turns down requests without a User-Agent.
const GITHUB_API_HEADERS = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'sercher',
};
const JSON_API_HEADERS = { Accept: 'application/json' };
// GitHub answers 403 once a signed-out address has used up its 60 requests an hour.
const GITHUB_LIMIT_REASON =
    'GitHub allows no more requests this hour. A token under "github_token" raises the limit';

/**
 * Reads a repository as it's set: "owner/name" for GitHub, or with a source in front, e.g. "gitlab:owner/name".
 * Docker Hub's may end in a tag, e.g. "dockerhub:owner/name:latest". Throws for anything else.
 */
export function parseTrackedRepository(text: string): TrackedRepository {
    const parts = text.split(':');
    const [sourceText, path = '', tag = ''] =
        parts.length === 1 ? [DEFAULT_RELEASE_SOURCE, text] : parts;
    const source = findReleaseSource(sourceText);

    if (!source)
        throw new Error(
            `"${text}" names a source other than github, gitlab, codeberg or dockerhub`,
        );
    if (
        !REPOSITORY_PATH_PATTERNS[source].test(path) ||
        !isFollowableTag(source, tag, parts.length)
    ) {
        throw new Error(`"${text}" isn't a repository, e.g. owner/name`);
    }

    return { source, path, tag };
}

function findReleaseSource(sourceText: string): ReleaseSource | undefined {
    const sources = Object.keys(RELEASE_SOURCE_NAMES) as ReleaseSource[];

    return sources.find((source) => source === sourceText.toLowerCase());
}

/**
 * Only Docker Hub's repositories take a tag, as the third part at most.
 */
function isFollowableTag(
    source: ReleaseSource,
    tag: string,
    partCount: number,
): boolean {
    const hasTagPart = partCount > 2;

    if (!hasTagPart) return true;
    if (source !== 'dockerhub' || partCount > 3) return false;

    return DOCKER_HUB_TAG_PATTERN.test(tag);
}

/**
 * The repository's newest release. Throws with the reason when the source has none or turns the request down.
 */
export async function fetchLatestRelease(
    repository: TrackedRepository,
    githubToken: string,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<Release> {
    const response = await context.fetch(latestReleaseApiUrl(repository), {
        headers: apiHeaders(repository.source, githubToken),
        signal,
    });

    if (!response.ok)
        throw new Error(describeErrorStatus(repository, response.status));

    return readRelease(repository, await response.json());
}

function latestReleaseApiUrl(repository: TrackedRepository): string {
    const { source, path } = repository;

    switch (source) {
        case 'github':
            return `https://api.github.com/repos/${path}/releases/latest`;
        case 'gitlab':
            return `https://gitlab.com/api/v4/projects/${encodeURIComponent(path)}/releases/permalink/latest`;
        case 'codeberg':
            return `https://codeberg.org/api/v1/repos/${path}/releases/latest`;
        case 'dockerhub':
            return dockerHubTagApiUrl(repository);
    }
}

/**
 * The followed tag itself, or the list of tags cut down to the one pushed last.
 */
function dockerHubTagApiUrl({ path, tag }: TrackedRepository): string {
    const [owner, name] = isDockerHubOfficialImage(path)
        ? [DOCKER_HUB_OFFICIAL_OWNER, path]
        : path.split('/');
    const tagsUrl = `https://hub.docker.com/v2/namespaces/${owner}/repositories/${name}/tags`;

    if (tag) return `${tagsUrl}/${tag}`;

    return `${tagsUrl}?${new URLSearchParams({ page_size: '1', ordering: 'last_updated' })}`;
}

function isDockerHubOfficialImage(path: string): boolean {
    return !path.includes('/');
}

function apiHeaders(
    source: ReleaseSource,
    githubToken: string,
): Record<string, string> {
    if (source !== 'github') return JSON_API_HEADERS;
    if (!githubToken) return GITHUB_API_HEADERS;

    return { ...GITHUB_API_HEADERS, Authorization: `Bearer ${githubToken}` };
}

function describeErrorStatus(
    { source, path }: TrackedRepository,
    status: number,
): string {
    const sourceName = RELEASE_SOURCE_NAMES[source];

    if (status === HTTP_NOT_FOUND)
        return `${sourceName} has no release of ${path}`;
    if (status === HTTP_UNAUTHORIZED)
        return `${sourceName} turned down the token`;
    if (source === 'github' && status === HTTP_FORBIDDEN)
        return GITHUB_LIMIT_REASON;
    if (status === HTTP_TOO_MANY_REQUESTS)
        return `${sourceName} asked to slow down, so try again later`;

    return `${sourceName} responded with ${status}`;
}

function readRelease(repository: TrackedRepository, json: unknown): Release {
    switch (repository.source) {
        case 'github':
        case 'codeberg':
            return readForgeRelease(repository, json as RawForgeRelease | null);
        case 'gitlab':
            return readGitlabRelease(
                repository,
                json as RawGitlabRelease | null,
            );
        case 'dockerhub':
            return readDockerHubTag(
                repository,
                json as RawDockerHubTag | { results?: unknown } | null,
            );
    }
}

// GitHub and Codeberg name a release's fields the same way.
function readForgeRelease(
    repository: TrackedRepository,
    release: RawForgeRelease | null,
): Release {
    return toRelease(
        repository,
        release?.tag_name,
        release?.html_url,
        release?.published_at,
    );
}

function readGitlabRelease(
    repository: TrackedRepository,
    release: RawGitlabRelease | null,
): Release {
    return toRelease(
        repository,
        release?.tag_name,
        release?._links?.self,
        release?.released_at,
    );
}

function readDockerHubTag(
    repository: TrackedRepository,
    json: RawDockerHubTag | { results?: unknown } | null,
): Release {
    const tag = unwrapDockerHubTag(json);
    const version = readString(tag?.name);

    return toRelease(
        repository,
        version,
        dockerHubTagPageUrl(repository.path, version),
        tag?.tag_last_pushed ?? tag?.last_updated,
    );
}

/**
 * A followed tag comes on its own, and the newest one comes as the only item of a list.
 */
function unwrapDockerHubTag(
    json: RawDockerHubTag | { results?: unknown } | null,
): RawDockerHubTag | undefined {
    if (json === null || typeof json !== 'object') return undefined;
    if (!('results' in json)) return json as RawDockerHubTag;

    return Array.isArray(json.results)
        ? (json.results[0] as RawDockerHubTag | undefined)
        : undefined;
}

function dockerHubTagPageUrl(path: string, tagName: string): string {
    const repositoryPage = isDockerHubOfficialImage(path)
        ? `_/${path}`
        : `r/${path}`;

    return `https://hub.docker.com/${repositoryPage}/tags?${new URLSearchParams({ name: tagName })}`;
}

/**
 * Throws for a response without a tag or a page to open, as that isn't a release.
 */
function toRelease(
    repository: TrackedRepository,
    rawVersion: unknown,
    rawUrl: unknown,
    rawPublishedAt: unknown,
): Release {
    const version = readString(rawVersion);
    const url = readString(rawUrl);

    if (!version || !url.startsWith('https://')) {
        throw new Error(
            `${RELEASE_SOURCE_NAMES[repository.source]} sent something other than a release of ${repository.path}`,
        );
    }

    return { version, url, publishedAt: readPublishedAt(rawPublishedAt) };
}

/**
 * In UTC, so releases from sources in different time zones sort as text.
 */
function readPublishedAt(value: unknown): string {
    const date = new Date(readString(value));

    return Number.isNaN(date.getTime()) ? '' : date.toISOString();
}

function readString(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}
