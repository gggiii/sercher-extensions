import { describe, expect, it } from 'vitest';
import { formatTimeAgo } from './time-ago.js';

describe('formatTimeAgo', () => {
    const now = Date.parse('2026-12-15T12:00:00Z');
    const english = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
    const german = new Intl.RelativeTimeFormat('de', { numeric: 'auto' });

    it('shows only the largest unit that fits', () => {
        expect(formatTimeAgo('2026-12-13T07:00:00Z', now, english)).toBe(
            '2 days ago',
        );
        expect(formatTimeAgo('2026-12-14T12:00:00Z', now, english)).toBe(
            'yesterday',
        );
        expect(formatTimeAgo('2026-12-15T06:48:00Z', now, english)).toBe(
            '5 hours ago',
        );
        expect(formatTimeAgo('2026-12-15T11:59:30Z', now, english)).toBe(
            'this minute',
        );
    });

    it("uses the visitor's language", () => {
        expect(formatTimeAgo('2026-12-13T07:00:00Z', now, german)).toBe(
            'vorgestern',
        );
    });

    it('is empty without a date', () => {
        expect(formatTimeAgo('', now, english)).toBe('');
    });
});
