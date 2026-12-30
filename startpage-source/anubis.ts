/**
 * Solver for Anubis, a wall that lets a client in once it has done some proof of work.
 */

import * as cheerio from 'cheerio';

const ANUBIS_PASS_PATH = '/.within.website/x/cmd/anubis/api/pass-challenge';
const ANUBIS_ALGORITHMS = new Set(['fast', 'slow']);
// Each level is 16 times the work; level 5 is about a million hashes.
const ANUBIS_MAX_DIFFICULTY = 5;

export interface AnubisChallenge {
    id: string;
    randomData: string;
    difficulty: number;
    algorithm: string;
    basePrefix: string;
}

// The JSON Anubis puts in its challenge page.
interface AnubisChallengeData {
    rules: { difficulty: number; algorithm: string };
    challenge: { id: string; randomData: string };
}

/**
 * The challenge on an Anubis page, or null for any other page.
 */
export function parseAnubisChallenge(html: string): AnubisChallenge | null {
    const $ = cheerio.load(html);
    const challengeJson = $('#anubis_challenge').text();

    if (!challengeJson) return null;

    const { rules, challenge }: AnubisChallengeData = JSON.parse(challengeJson);

    return {
        id: challenge.id,
        randomData: challenge.randomData,
        difficulty: rules.difficulty,
        algorithm: rules.algorithm,
        basePrefix: JSON.parse($('#anubis_base_prefix').text() || '""'),
    };
}

/**
 * Solves the challenge from the page at pageUrl and returns the URL that hands in the answer.
 * Anubis answers that URL with a redirect that sets its auth cookie.
 * Throws for an algorithm it can't solve or a difficulty that would take too long.
 */
export async function solveAnubisChallenge(
    challenge: AnubisChallenge,
    pageUrl: string,
    signal?: AbortSignal,
): Promise<string> {
    assertSolvable(challenge);

    const startedAt = Date.now();
    const { hash, nonce } = await solveProofOfWork(
        challenge.randomData,
        challenge.difficulty,
        signal,
    );
    const params = new URLSearchParams({
        id: challenge.id,
        response: hash,
        nonce: String(nonce),
        redir: pageUrl,
        elapsedTime: String(Date.now() - startedAt),
    });
    const origin = new URL(pageUrl).origin;

    return `${origin}${challenge.basePrefix}${ANUBIS_PASS_PATH}?${params}`;
}

function assertSolvable({ algorithm, difficulty }: AnubisChallenge): void {
    if (!ANUBIS_ALGORITHMS.has(algorithm)) {
        throw new Error(`Unsupported Anubis challenge "${algorithm}"`);
    }

    if (difficulty > ANUBIS_MAX_DIFFICULTY) {
        throw new Error(`Anubis difficulty ${difficulty} is too high`);
    }
}

/**
 * Mirrors the MIT-licensed Anubis client (TecharoHQ/anubis, web/js/worker/sha256.ts):
 * find a nonce whose SHA-256 of data + nonce starts with `difficulty` zero hex digits.
 */
export async function solveProofOfWork(
    data: string,
    difficulty: number,
    signal?: AbortSignal,
): Promise<{ hash: string; nonce: number }> {
    const encoder = new TextEncoder();
    const target = '0'.repeat(difficulty);

    for (let nonce = 0; ; nonce++) {
        if (nonce % 1024 === 0) signal?.throwIfAborted();

        const digest = await crypto.subtle.digest(
            'SHA-256',
            encoder.encode(`${data}${nonce}`),
        );
        const hash = toHex(new Uint8Array(digest));

        if (hash.startsWith(target)) return { hash, nonce };
    }
}

function toHex(bytes: Uint8Array): string {
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(
        '',
    );
}
