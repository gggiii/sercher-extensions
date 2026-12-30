/**
 * Enricher for github.com results: shows a repository card with extra metadata.
 */

import { Eta } from 'eta';
import type {
    EnricherExtension,
    ExtensionContext,
    SearchQuery,
    WebResult,
} from '../vendor-types.js';
import {
    HTTP_FORBIDDEN,
    HTTP_NOT_FOUND,
    HTTP_TOO_MANY_REQUESTS,
} from '../shared/http-status.ts';

const GITHUB_REPOSITORIES_API_URL = 'https://api.github.com/repos';
const GITHUB_API_HEADERS = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'sercher',
};
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
// Bumped when Repository changes, so older cached repositories aren't rendered.
const CACHE_KEY_PREFIX = 'v1:';
// Twice the shown size, for sharp avatars on high density screens.
const AVATAR_SIZE_PIXELS = '80';
const RATE_LIMITED_STATUSES = new Set([HTTP_FORBIDDEN, HTTP_TOO_MANY_REQUESTS]);

/**
 * A repository as GitHub's API returns it, only the fields the card shows.
 */
export interface Repository {
    html_url: string;
    name: string;
    owner: { login: string; avatar_url: string };
    description: string | null;
    language: string | null;
    stargazers_count: number;
}

const eta = new Eta({ views: `${import.meta.dirname}/views`, cache: true });
const compactNumberFormat = new Intl.NumberFormat('en', {
    notation: 'compact',
    maximumFractionDigits: 1,
});

export default {
    type: 'enricher',
    id: 'github',
    name: 'GitHub',
    hosts: ['github.com'],
    enrich,
} satisfies EnricherExtension;

async function enrich(
    result: WebResult,
    query: SearchQuery,
    context: ExtensionContext,
): Promise<string> {
    const fullName = findRepositoryName(result.url);

    if (!fullName) return '';

    const repository = await lookUpRepository(fullName, query.signal, context);

    return repository ? renderRepository(repository) : '';
}

/**
 * "owner/repo", lowercased, for a repository's front page. Undefined for its issues, files or
 * any other page.
 */
export function findRepositoryName(url: string): string | undefined {
    const path = new URL(url).pathname.toLowerCase();
    const segments = path.split('/').filter(Boolean);

    if (segments.length !== 2) return undefined;
    if (RESERVED_FIRST_SEGMENTS.has(segments[0])) return undefined;

    return segments.join('/');
}

/**
 * The repository's details, cached, misses included. Null when GitHub has no such repository.
 */
async function lookUpRepository(
    fullName: string,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<Repository | null> {
    // Misses are kept so a page that only looks like a repository isn't asked about again.
    const cacheKey = CACHE_KEY_PREFIX + fullName;
    const cached = await context.cache.get<Repository | null>(cacheKey);

    if (cached !== undefined) return cached;

    const repository = await fetchRepository(fullName, signal, context);

    await context.cache.set(cacheKey, repository, CACHE_TTL_MS);

    return repository;
}

/**
 * Null when GitHub has no such repository. Throws when GitHub is rate limiting or fails.
 */
async function fetchRepository(
    fullName: string,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<Repository | null> {
    const response = await context.fetch(
        `${GITHUB_REPOSITORIES_API_URL}/${fullName}`,
        { signal, headers: GITHUB_API_HEADERS },
    );

    if (response.status === HTTP_NOT_FOUND) return null;
    if (RATE_LIMITED_STATUSES.has(response.status)) {
        throw new Error('GitHub rate limit reached');
    }
    if (!response.ok) {
        throw new Error(`GitHub responded with ${response.status}`);
    }

    return (await response.json()) as Repository;
}

export function renderRepository(repository: Repository): string {
    return eta.render('repository', {
        url: repository.html_url,
        owner: repository.owner.login,
        name: repository.name,
        avatarUrl: sizedAvatarUrl(repository.owner.avatar_url),
        description: repository.description,
        language: repository.language,
        stars: compactNumberFormat.format(repository.stargazers_count),
    });
}

/**
 * The avatar at the size the card shows, or undefined for a bad URL.
 */
function sizedAvatarUrl(url: string): string | undefined {
    try {
        const avatar = new URL(url);

        avatar.searchParams.set('s', AVATAR_SIZE_PIXELS);

        return avatar.href;
    } catch {
        return undefined;
    }
}

// First path segments that are GitHub pages, not owners, e.g. github.com/topics/php.
const RESERVED_FIRST_SEGMENTS = new Set([
    'about',
    'apps',
    'collections',
    'enterprise',
    'explore',
    'features',
    'login',
    'marketplace',
    'orgs',
    'search',
    'settings',
    'sponsors',
    'topics',
    'trending',
]);
