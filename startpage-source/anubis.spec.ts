import { describe, expect, it } from 'vitest';
import { parseAnubisChallenge, solveProofOfWork } from './anubis.js';

function challengePage(difficulty: number): string {
    const challenge = JSON.stringify({
        rules: { algorithm: 'fast', difficulty },
        challenge: { id: 'abc-123', randomData: 'f00d', difficulty },
    });

    return [
        `<script id="anubis_challenge" type="application/json">${challenge}\n</script>`,
        '<script id="anubis_base_prefix" type="application/json">""\n</script>',
    ].join('');
}

describe('parseAnubisChallenge', () => {
    it('reads the challenge from the page', () => {
        expect(parseAnubisChallenge(challengePage(4))).toEqual({
            id: 'abc-123',
            randomData: 'f00d',
            difficulty: 4,
            algorithm: 'fast',
            basePrefix: '',
        });
    });

    it('returns null on other pages', () => {
        expect(parseAnubisChallenge('<html></html>')).toBeNull();
    });
});

describe('solveProofOfWork', () => {
    it('finds a hash with the required leading zeros', async () => {
        const { hash, nonce } = await solveProofOfWork('f00d', 2);

        const digest = await crypto.subtle.digest(
            'SHA-256',
            new TextEncoder().encode(`f00d${nonce}`),
        );

        expect(Buffer.from(digest).toString('hex')).toBe(hash);
        expect(hash.startsWith('00')).toBe(true);
    });

    it('handles an odd difficulty', async () => {
        const { hash } = await solveProofOfWork('f00d', 3);

        expect(hash.startsWith('000')).toBe(true);
    });
});
