import { describe, expect, it } from 'vitest';
import { parseTimeQuery } from './query.js';

describe('parseTimeQuery', () => {
    it.each([
        'time',
        'Time?',
        'time now',
        'time right now',
        'current time',
        'local time',
        'the time',
        'what time is it',
        'what time is it now',
        "what's the time",
        'what’s the time',
        'what is the time',
        'clock',
        'my time',
        'timezone',
        'time zone',
        'my timezone',
        'what is my time zone',
        'what timezone am i in',
    ])('reads %j as the visitor’s own time', (text) => {
        expect(parseTimeQuery(text)).toEqual({ place: '', loose: false });
    });

    it.each([
        ['time in tokyo', 'tokyo'],
        ['Time in Tokyo', 'tokyo'],
        ['current time in tokyo', 'tokyo'],
        ['time now in tokyo', 'tokyo'],
        ['local time in tokyo', 'tokyo'],
        ['what time is it in tokyo', 'tokyo'],
        ['what time is it in tokyo right now?', 'tokyo'],
        ["what's the time in new york", 'new york'],
        ['what is the time in são paulo', 'são paulo'],
        ['time in the uk', 'uk'],
        ['time in paris, france', 'paris, france'],
        ['timezone of tokyo', 'tokyo'],
        ['tokyo timezone', 'tokyo'],
        ['tokyo time zone', 'tokyo'],
        ['what timezone is tokyo in', 'tokyo'],
        ['time in utc', 'utc'],
        ['time in utc+5:30', 'utc+5:30'],
    ])('reads %j as asking for %j', (text, place) => {
        expect(parseTimeQuery(text)).toEqual({ place, loose: false });
    });

    it.each([
        ['tokyo time', 'tokyo'],
        ['tokyo time now', 'tokyo'],
        ['tokyo local time', 'tokyo'],
        ['tokyo current time', 'tokyo'],
        ['time tokyo', 'tokyo'],
        ['local time tokyo', 'tokyo'],
        ['timezone tokyo', 'tokyo'],
        ['time zone tokyo', 'tokyo'],
        ['new york time', 'new york'],
        ['pacific standard time', 'pacific'],
        ['cat time', 'cat'],
    ])('reads %j as loosely naming %j', (text, place) => {
        expect(parseTimeQuery(text)).toEqual({ place, loose: true });
    });

    it.each([
        'pst',
        'PST',
        'cet now',
        'utc',
        'gmt+2',
        'utc-5',
        'utc +5:30',
        'UTC−3',
    ])('reads the zone %j on its own', (text) => {
        expect(parseTimeQuery(text)?.loose).toBe(false);
    });

    it.each([
        'tokyo',
        'now',
        'cat',
        'eat',
        'times square',
        'best time to visit japan',
        'time machine',
        'time travel movies',
        'time complexity of quicksort',
        'time magazine',
        'screen time',
        'real time',
        'dinner time',
        'daylight saving time',
        'time 2',
        '1 time',
        'how much time do i have',
        'time in a bottle by jim croce lyrics and chords',
    ])('ignores %j', (text) => {
        expect(parseTimeQuery(text)).toBeNull();
    });
});
