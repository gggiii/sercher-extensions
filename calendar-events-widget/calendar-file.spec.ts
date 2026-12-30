import { describe, expect, it } from 'vitest';
import {
    listUpcomingOccurrences,
    parseCalendarFile,
    readCalendarName,
    readCalendarTimeZone,
} from './calendar-file.js';

const NOW = Date.parse('2026-12-18T12:00:00Z');

function listUpcoming(
    eventLineGroups: string[][],
    timeZone = 'Europe/Vienna',
    limit = 10,
): string[] {
    const eventLines = eventLineGroups.flatMap((lines) => [
        'BEGIN:VEVENT',
        ...lines,
        'END:VEVENT',
    ]);
    const calendarFile = parseCalendarFile(
        ['BEGIN:VCALENDAR', ...eventLines, 'END:VCALENDAR'].join('\r\n'),
    );

    return listUpcomingOccurrences(calendarFile, NOW, timeZone, limit).map(
        ({ title, startsAt, endsAt }) =>
            `${title} ${toMinuteText(startsAt)} to ${toMinuteText(endsAt)}`,
    );
}

function toMinuteText(instantMs: number): string {
    return new Date(instantMs).toISOString().slice(0, 16);
}

describe('parseCalendarFile', () => {
    it("reads the calendar's name and time zone, when it names them", () => {
        const named = parseCalendarFile(
            'BEGIN:VCALENDAR\r\nX-WR-CALNAME:Team\\, all\r\nX-WR-TIMEZONE:Europe/Vienna\r\nEND:VCALENDAR',
        );
        const unnamed = parseCalendarFile(
            'BEGIN:VCALENDAR\r\nX-WR-TIMEZONE:Nowhere\r\nEND:VCALENDAR',
        );

        expect([readCalendarName(named), readCalendarTimeZone(named)]).toEqual([
            'Team, all',
            'Europe/Vienna',
        ]);
        expect([
            readCalendarName(unnamed),
            readCalendarTimeZone(unnamed),
        ]).toEqual(['', '']);
    });

    it("throws for text that isn't a calendar", () => {
        expect(() => parseCalendarFile('<html>Sign in</html>')).toThrow(
            "The link doesn't lead to an iCalendar file that can be read",
        );
    });
});

describe('listUpcomingOccurrences', () => {
    it('lists running and coming events soonest first, without the ended and cancelled ones', () => {
        const upcoming = listUpcoming([
            [
                'SUMMARY:Later',
                'DTSTART:20261219T100000Z',
                'DTEND:20261219T110000Z',
            ],
            [
                'SUMMARY:Ended',
                'DTSTART:20261218T100000Z',
                'DTEND:20261218T120000Z',
            ],
            [
                'SUMMARY:Running',
                'DTSTART:20261218T113000Z',
                'DTEND:20261218T123000Z',
            ],
            [
                'SUMMARY:Cancelled',
                'DTSTART:20261218T130000Z',
                'STATUS:CANCELLED',
            ],
        ]);

        expect(upcoming).toEqual([
            'Running 2026-12-18T11:30 to 2026-12-18T12:30',
            'Later 2026-12-19T10:00 to 2026-12-19T11:00',
        ]);
    });

    it("reads an event's times by its own zone's clocks", () => {
        const upcoming = listUpcoming([
            [
                'SUMMARY:Call',
                'DTSTART;TZID=America/New_York:20261218T090000',
                'DTEND;TZID=America/New_York:20261218T100000',
            ],
        ]);

        expect(upcoming).toEqual(['Call 2026-12-18T14:00 to 2026-12-18T15:00']);
    });

    it('reads all-day events and times without a zone in the given zone', () => {
        const eventLineGroups = [
            ['SUMMARY:Today', 'DTSTART;VALUE=DATE:20261218'],
            ['SUMMARY:Dinner', 'DTSTART:20261218T190000'],
        ];

        expect(listUpcoming(eventLineGroups, 'Europe/Vienna')).toEqual([
            'Today 2026-12-17T23:00 to 2026-12-18T23:00',
            'Dinner 2026-12-18T18:00 to 2026-12-18T18:00',
        ]);
        // In Tokyo it's 21:00, so dinner at 19:00 is over.
        expect(listUpcoming(eventLineGroups, 'Asia/Tokyo')).toEqual([
            'Today 2026-12-17T15:00 to 2026-12-18T15:00',
        ]);
    });

    it('lists the next repeats of a repeating event, up to the limit', () => {
        const upcoming = listUpcoming(
            [
                [
                    'SUMMARY:Standup',
                    'DTSTART;TZID=Europe/Vienna:20200106T093000',
                    'DURATION:PT15M',
                    'RRULE:FREQ=WEEKLY;BYDAY=MO,TH',
                ],
            ],
            'Europe/Vienna',
            2,
        );

        expect(upcoming).toEqual([
            'Standup 2026-12-21T08:30 to 2026-12-21T08:45',
            'Standup 2026-12-24T08:30 to 2026-12-24T08:45',
        ]);
    });

    it('keeps a repeating event at its time of day when the clocks change', () => {
        const upcoming = listUpcoming([
            [
                'SUMMARY:Standup',
                'DTSTART;TZID=Europe/Vienna:20270322T093000',
                'RRULE:FREQ=WEEKLY;COUNT=2',
            ],
        ]);

        // Vienna goes from UTC+1 to UTC+2 on 28 March 2027.
        expect(upcoming).toEqual([
            'Standup 2027-03-22T08:30 to 2027-03-22T08:30',
            'Standup 2027-03-29T07:30 to 2027-03-29T07:30',
        ]);
    });

    it('leaves out deleted repeats, and shows a moved or cancelled repeat in place of the original', () => {
        const upcoming = listUpcoming(
            [
                [
                    'UID:standup',
                    'SUMMARY:Standup',
                    'DTSTART;TZID=Europe/Vienna:20261219T090000',
                    'RRULE:FREQ=DAILY',
                    'EXDATE;TZID=Europe/Vienna:20261219T090000',
                ],
                [
                    'UID:standup',
                    'SUMMARY:Standup, moved',
                    'DTSTART;TZID=Europe/Vienna:20261220T140000',
                    'RECURRENCE-ID:20261220T080000Z',
                ],
                [
                    'UID:standup',
                    'SUMMARY:Standup, cancelled',
                    'DTSTART;TZID=Europe/Vienna:20261221T090000',
                    'RECURRENCE-ID;TZID=Europe/Vienna:20261221T090000',
                    'STATUS:CANCELLED',
                ],
            ],
            'Europe/Vienna',
            2,
        );

        expect(upcoming).toEqual([
            'Standup, moved 2026-12-20T13:00 to 2026-12-20T13:00',
            'Standup 2026-12-22T08:00 to 2026-12-22T08:00',
        ]);
    });

    it("reads times in a zone the file defines itself, such as one of Outlook's", () => {
        const calendarFile = parseCalendarFile(
            [
                'BEGIN:VCALENDAR',
                'BEGIN:VTIMEZONE',
                'TZID:Tokyo Standard Time',
                'BEGIN:STANDARD',
                'DTSTART:16010101T000000',
                'TZOFFSETFROM:+0900',
                'TZOFFSETTO:+0900',
                'END:STANDARD',
                'END:VTIMEZONE',
                'BEGIN:VEVENT',
                'DTSTART;TZID=Tokyo Standard Time:20261219T090000',
                'DTEND;TZID=Tokyo Standard Time:20261219T100000',
                'END:VEVENT',
                'END:VCALENDAR',
            ].join('\r\n'),
        );
        const [occurrence] = listUpcomingOccurrences(
            calendarFile,
            NOW,
            'Europe/Vienna',
            1,
        );

        expect(toMinuteText(occurrence.startsAt)).toBe('2026-12-19T00:00');
        expect(toMinuteText(occurrence.endsAt)).toBe('2026-12-19T01:00');
    });

    it('reads the title and location on one line, and skips an event without a start or with a rule that makes no sense', () => {
        const calendarFile = parseCalendarFile(
            [
                'BEGIN:VCALENDAR',
                'BEGIN:VEVENT',
                'SUMMARY:Lunch\\, with a very long',
                '  title\\nand a second line',
                'LOCATION;LANGUAGE=en:Room 4\\; upstairs',
                'URL:https://example.com/lunch',
                'DTSTART;VALUE=DATE:20261224',
                'DTEND;VALUE=DATE:20261227',
                'END:VEVENT',
                'BEGIN:VEVENT',
                'SUMMARY:No start',
                'END:VEVENT',
                'BEGIN:VEVENT',
                'SUMMARY:Broken',
                'DTSTART:20261219T090000Z',
                'RRULE:FREQ=MONTHLY;BYWEEKNO=3',
                'END:VEVENT',
                'END:VCALENDAR',
            ].join('\r\n'),
        );

        expect(listUpcomingOccurrences(calendarFile, NOW, 'UTC', 5)).toEqual([
            {
                title: 'Lunch, with a very long title and a second line',
                location: 'Room 4; upstairs',
                url: 'https://example.com/lunch',
                isAllDay: true,
                startsAt: Date.parse('2026-12-24T00:00Z'),
                endsAt: Date.parse('2026-12-27T00:00Z'),
            },
        ]);
    });

    it('ends for a repeating event whose repeats are all over', () => {
        expect(
            listUpcoming([
                [
                    'SUMMARY:Old',
                    'DTSTART:20200101T090000Z',
                    'RRULE:FREQ=DAILY;COUNT=10',
                ],
            ]),
        ).toEqual([]);
    });
});
