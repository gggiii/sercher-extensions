/**
 * Types for the parts of the vendored ical.js this widget uses. Its own types come as dozens of
 * files, so they aren't vendored with it.
 */

export interface IcalTimezone {
    // "UTC", the name of a zone the file defines, or "floating" for a time whose zone the file doesn't define.
    tzid: string;
}

// Opaque, as it's only handed back to a time's addDuration.
export interface IcalDuration {
    toSeconds(): number;
}

export interface IcalTime {
    // A day without a time of day, as an all-day event has.
    isDate: boolean;
    zone: IcalTimezone;
    // Seconds since 1970. A floating time is read as if it were in UTC.
    toUnixTime(): number;
    clone(): IcalTime;
    addDuration(duration: IcalDuration): void;
}

export interface IcalProperty {
    getParameter(name: string): string | undefined;
}

export interface IcalComponent {
    getAllSubcomponents(name: string): IcalComponent[];
    getFirstProperty(name: string): IcalProperty | null;
    // Null without the property. Text comes unescaped.
    getFirstPropertyValue(name: string): unknown;
}

export interface IcalRecurrenceIterator {
    // The next start, the first one included. Undefined after the last.
    next(): IcalTime | undefined;
}

export interface IcalEvent {
    component: IcalComponent;
    uid: string | null;
    summary: string | null;
    location: string | null;
    // Null for an event without a start.
    startDate: IcalTime | null;
    // From the end or the duration. Without either, a day for an all-day event and nothing otherwise.
    duration: IcalDuration;
    // Set on an event that replaces one repeat of the repeating event with its uid: the start that repeat had.
    recurrenceId: IcalTime | null;
    isRecurring(): boolean;
    // Leaves out the repeats the event's EXDATE deletes.
    iterator(): IcalRecurrenceIterator;
}

declare const ICAL: {
    /**
     * The file as jCal, which is plain JSON. Throws on text that isn't iCalendar.
     */
    parse(text: string): unknown[];
    Component: new (jCal: unknown[]) => IcalComponent;
    Event: new (component: IcalComponent) => IcalEvent;
};

export default ICAL;
