import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExtensionContext } from '../vendor-types.js';
import calendarEvents from './index.js';

const WORK_URL = 'https://calendar.example.com/work.ics';
const HOME_URL = 'https://calendar.example.com/home.ics';
const MISSING_URL = 'https://calendar.example.com/missing.ics';

const CALENDAR_FILES: Record<string, string> = {
    [WORK_URL]: toCalendarFile(
        ['X-WR-CALNAME:Work', 'X-WR-TIMEZONE:Europe/Vienna'],
        [
            [
                'SUMMARY:Standup',
                'LOCATION:Room 4',
                'URL:https://example.com/standup',
                'DTSTART;TZID=Europe/Vienna:20261201T093000',
                'DURATION:PT15M',
                'RRULE:FREQ=DAILY',
            ],
            [
                'SUMMARY:Review',
                'DTSTART:20261218T113000Z',
                'DTEND:20261218T123000Z',
            ],
        ],
    ),
    [HOME_URL]: toCalendarFile(
        [],
        [
            [
                'SUMMARY:Holiday',
                'DTSTART;VALUE=DATE:20261220',
                'DTEND;VALUE=DATE:20261223',
            ],
            ['DTSTART:20261218T180000Z', 'URL:javascript:alert(1)'],
        ],
    ),
};

type Fetch = ExtensionContext['fetch'];

function toCalendarFile(
    calendarLines: string[],
    eventLineGroups: string[][],
): string {
    const eventLines = eventLineGroups.flatMap((lines) => [
        'BEGIN:VEVENT',
        ...lines,
        'END:VEVENT',
    ]);

    return [
        'BEGIN:VCALENDAR',
        ...calendarLines,
        ...eventLines,
        'END:VCALENDAR',
    ].join('\r\n');
}

const fetchCalendarFile: Fetch = (input) => {
    const calendarFile = CALENDAR_FILES[String(input)];

    return Promise.resolve(
        calendarFile
            ? new Response(calendarFile)
            : new Response('', { status: 404 }),
    );
};

function createContext(
    settings: ExtensionContext['settings'],
): ExtensionContext {
    return {
        fetch: fetchCalendarFile,
        cache: {
            get: () => Promise.resolve(undefined),
            set: () => Promise.resolve(),
            delete: () => Promise.resolve(),
        },
        settings: {
            calendars: [{ url: WORK_URL }],
            event_count: 4,
            time_zone: '',
            ...settings,
        },
    };
}

async function streamToHtml(context: ExtensionContext): Promise<string> {
    let html = '';

    for await (const piece of calendarEvents.stream(
        { locale: { language: 'en' } },
        context,
    ))
        html += piece;

    return html;
}

function readAll(html: string, className: string): string[] {
    const pattern = new RegExp(
        `class="calendar-events-${className}"[^>]*>([^<]*)<`,
        'g',
    );

    return [...html.matchAll(pattern)].map((match) => match[1]);
}

describe('calendar events widget', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-12-18T12:00:00Z'));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('asks for calendars while none has a link', async () => {
        const noCalendars = createContext({
            calendars: [{ name: 'Work', url: ' ' }],
        });

        expect(
            await calendarEvents.render({ locale: {} }, noCalendars),
        ).toContain('No calendars yet.');
        expect(await streamToHtml(noCalendars)).toBe('');
    });

    it("says so when the time zone isn't one", async () => {
        const unknownZone = createContext({ time_zone: 'Europe/Vienn' });

        expect(
            await calendarEvents.render({ locale: {} }, unknownZone),
        ).toContain('isn&#39;t a time zone.');
        expect(await streamToHtml(unknownZone)).toBe('');
    });

    it('renders a loading shell while calendars are set', async () => {
        const html = await calendarEvents.render(
            { locale: {} },
            createContext({}),
        );

        expect(html).toContain('data-stream-target');
        expect(html).toContain('class="ui-loading">Loading…');
    });

    it('opens each event in a new tab when set to', async () => {
        const html = await streamToHtml(
            createContext({ open_in_new_tab: true }),
        );

        expect(html).toContain('target="_blank" rel="noopener noreferrer"');
    });

    it("merges the calendars' next events soonest first, up to the limit", async () => {
        const html = await streamToHtml(
            createContext({
                calendars: [
                    { url: WORK_URL },
                    { name: 'Family', url: HOME_URL },
                ],
            }),
        );

        expect(readAll(html, 'name')).toEqual([
            'Review',
            'Untitled event',
            'Standup',
            'Holiday',
        ]);
        expect(readAll(html, 'detail')).toEqual([
            'Work',
            'Family',
            'Work · Room 4',
            'Family',
        ]);
        expect(readAll(html, 'month')).toEqual(['Dec', 'Dec', 'Dec', 'Dec']);
        expect(readAll(html, 'day')).toEqual(['18', '18', '19', '20']);
        // In Vienna's time, which the first calendar names.
        expect(readAll(html, 'time')).toEqual([
            '12:30 PM',
            '7:00 PM',
            '9:30 AM',
            'All day',
        ]);
        expect(readAll(html, 'distance')).toEqual([
            'now',
            'today',
            'tomorrow',
            'in 2 days',
        ]);
    });

    it('shows days and times in the set time zone', async () => {
        const html = await streamToHtml(
            createContext({ time_zone: 'Asia/Tokyo', event_count: 2 }),
        );

        expect(readAll(html, 'name')).toEqual(['Review', 'Standup']);
        expect(readAll(html, 'time')).toEqual(['8:30 PM', '5:30 PM']);
        expect(readAll(html, 'distance')).toEqual(['now', 'tomorrow']);
    });

    it("marks each event with its calendar's colour: the set one, or the default for its place", async () => {
        const html = await streamToHtml(
            createContext({
                calendars: [
                    { url: WORK_URL, color: 'url(#evil)' },
                    { url: HOME_URL, color: ' #ABCDEF ' },
                ],
                event_count: 2,
            }),
        );
        const colors = [
            ...html.matchAll(
                /<rect width="100%" height="100%" fill="([^"]+)"/g,
            ),
        ].map((match) => match[1]);

        expect(colors).toEqual(['#3b82f6', '#ABCDEF']);
    });

    it('links only the events that have a page', async () => {
        const html = await streamToHtml(
            createContext({
                calendars: [{ url: WORK_URL }, { url: HOME_URL }],
            }),
        );

        expect(
            [...html.matchAll(/href="([^"]+)"/g)].map((match) => match[1]),
        ).toEqual(['https://example.com/standup']);
    });

    it('says so when no event is coming up', async () => {
        vi.setSystemTime(new Date('2027-01-01T12:00:00Z'));

        expect(
            await streamToHtml(
                createContext({ calendars: [{ url: HOME_URL }] }),
            ),
        ).toContain('No upcoming events.');
    });

    it('names the calendars that could not load beside those that did', async () => {
        const html = await streamToHtml(
            createContext({
                calendars: [
                    { url: WORK_URL },
                    { name: 'Gone', url: MISSING_URL },
                    { url: MISSING_URL },
                ],
            }),
        );

        expect(html).toContain('Review');
        expect(html).toContain("Couldn't load Gone, calendar.example.com.");
    });

    it('says why no calendar could load', async () => {
        const html = await streamToHtml(
            createContext({ calendars: [{ url: MISSING_URL }] }),
        );

        expect(html).toContain(
            'Couldn&#39;t load the calendar. The calendar responded with 404.',
        );
    });
});
