/**
 * Browser side of the time widget: ticks the clock in the place's zone, or the visitor's own,
 * and lights up the map's zones.
 */

import type { WidgetClient } from '../../vendor-types.js';

/**
 * The zone a clock runs in. Fixed offsets like UTC+05:30 run in UTC shifted by the offset.
 */
interface Clock {
    zone: string;
    shiftMs: number;
}

/**
 * The clock and how to show it, as the server wrote them on the widget.
 */
interface WidgetSettings {
    clock: Clock;
    locale: string | undefined;
    hourCycle: HourCycle;
    showSeconds: boolean;
}

/**
 * Formats and elements the clock updates every second.
 */
interface ClockFace {
    timeFormat: Intl.DateTimeFormat;
    dateFormat: Intl.DateTimeFormat;
    time: HTMLTimeElement | null;
    date: HTMLElement | null;
    offsetName: HTMLElement | null;
}

type HourCycle = Intl.DateTimeFormatOptions['hourCycle'];

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const WEEK_MS = 7 * 24 * 60 * MINUTE_MS;
const WEEKS_IN_YEAR = 53;
const TOOLTIP_GAP_PX = 12;
// The tooltip's zone codes like "CET" are only known in English.
const TEXT_LOCALE = 'en';

// The time format setting. Undefined leaves it to the locale.
const HOUR_CYCLES: Record<string, HourCycle> = {
    auto: undefined,
    '12': 'h12',
    '24': 'h23',
};

const WIDGET_SELECTOR = '[data-time]';
const MAP_SELECTOR = '[data-time-map]';
const ZONE_PATH_SELECTOR = '[data-zone]';

const MINOR_TIME_PART_CLASS = 'time-now-minor';
const TOOLTIP_CLASS = 'time-tooltip';
const SELECTED_CLASS = 'is-selected';
const HOVERED_CLASS = 'is-hovered';

const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

// The start of the year the map compares zones over.
const comparisonStartMs = Date.now();

// One per zone, as the map asks for every zone's offsets across a whole year.
const offsetFormatsByZone = new Map<string, Intl.DateTimeFormat>();

const mount: WidgetClient = (element) => {
    const widget = element.querySelector<HTMLElement>(WIDGET_SELECTOR);

    if (!widget) return;

    const settings = readWidgetSettings(widget);

    startClock(widget, settings);
    setUpMap(widget, settings);
};

export default mount;

function readWidgetSettings(widget: HTMLElement): WidgetSettings {
    const { locale, timeFormat, timeSeconds } = widget.dataset;

    return {
        clock: readClock(widget),
        locale: locale || undefined,
        hourCycle: HOUR_CYCLES[timeFormat ?? ''],
        showSeconds: timeSeconds === 'true',
    };
}

function readClock(widget: HTMLElement): Clock {
    const { timeZone, timeOffsetMinutes } = widget.dataset;

    if (timeOffsetMinutes) {
        return { zone: 'UTC', shiftMs: Number(timeOffsetMinutes) * MINUTE_MS };
    }

    return { zone: timeZone || localZone, shiftMs: 0 };
}

function startClock(widget: HTMLElement, settings: WidgetSettings) {
    const face = createClockFace(widget, settings);
    const update = () => tick(settings.clock, face);

    update();
    everySecond(widget, update);
}

function createClockFace(
    widget: HTMLElement,
    { clock, locale, hourCycle, showSeconds }: WidgetSettings,
): ClockFace {
    return {
        timeFormat: new Intl.DateTimeFormat(locale, {
            timeZone: clock.zone,
            hour: 'numeric',
            minute: '2-digit',
            second: showSeconds ? '2-digit' : undefined,
            hourCycle,
        }),
        dateFormat: new Intl.DateTimeFormat(locale, {
            timeZone: clock.zone,
            day: 'numeric',
            month: 'long',
        }),
        time: widget.querySelector<HTMLTimeElement>('[data-time-now]'),
        date: widget.querySelector<HTMLElement>('[data-time-date]'),
        offsetName: widget.querySelector<HTMLElement>(
            '[data-time-offset-name]',
        ),
    };
}

function tick(clock: Clock, face: ClockFace) {
    const now = new Date();
    const shifted = new Date(now.getTime() + clock.shiftMs);

    if (face.time) {
        renderTimeParts(face.time, face.timeFormat.formatToParts(shifted));
        face.time.dateTime = now.toISOString();
    }

    if (face.date) face.date.textContent = face.dateFormat.format(shifted);

    // "GMT+9" after the date. Fixed offsets are already named by the place, so theirs stays empty.
    if (face.offsetName && !clock.shiftMs) {
        face.offsetName.textContent = zoneName(clock.zone, now, 'shortOffset');
    }
}

function renderTimeParts(
    target: HTMLElement,
    parts: Intl.DateTimeFormatPart[],
) {
    const nodes = parts.map(({ value }, index) => {
        if (!isMinorTimePart(parts, index))
            return document.createTextNode(value);

        const span = document.createElement('span');

        span.className = MINOR_TIME_PART_CLASS;
        span.textContent = value;

        return span;
    });

    target.replaceChildren(...nodes);
}

function isMinorTimePart(parts: Intl.DateTimeFormatPart[], index: number) {
    const { type } = parts[index];
    const isSecondSeparator =
        type === 'literal' && parts[index + 1]?.type === 'second';

    return type === 'second' || type === 'dayPeriod' || isSecondSeparator;
}

/**
 * Runs the update on every full second, so the clock changes with the system clock, until
 * the widget leaves the page.
 */
function everySecond(widget: HTMLElement, update: () => void) {
    const startTicking = () => {
        const interval = setInterval(() => {
            if (!widget.isConnected) {
                clearInterval(interval);
                return;
            }

            update();
        }, SECOND_MS);

        update();
    };

    setTimeout(startTicking, SECOND_MS - (Date.now() % SECOND_MS));
}

function setUpMap(widget: HTMLElement, { clock, hourCycle }: WidgetSettings) {
    const element = widget.querySelector<HTMLElement>(MAP_SELECTOR);

    if (!element) return;

    const clockOffsetMinutes = clockUtcOffsetMinutes(
        clock,
        new Date(comparisonStartMs),
    );
    const map = new ZoneMap(element, hourCycle, clockOffsetMinutes);
    const onPointer = (event: PointerEvent) => map.showZoneUnderPointer(event);

    element.addEventListener('pointermove', onPointer);
    element.addEventListener('pointerdown', onPointer);
    element.addEventListener('pointerleave', () => map.hideHover());
}

/**
 * The map's zone paths, grouped into zones that keep the same clock all year, with the
 * clock's whole band highlighted and a tooltip for the zone under the pointer.
 */
class ZoneMap {
    private readonly element: HTMLElement;
    private readonly tooltip: HTMLElement;
    private readonly hourCycle: HourCycle;
    private readonly signatureByZone = new Map<string, string>();
    private readonly pathsBySignature = new Map<string, SVGElement[]>();
    private hoveredZone: string | undefined;
    private hoveredPaths: SVGElement[] = [];

    constructor(
        element: HTMLElement,
        hourCycle: HourCycle,
        selectedOffsetMinutes: number,
    ) {
        this.element = element;
        this.hourCycle = hourCycle;
        this.tooltip = createTooltip();
        element.append(this.tooltip);
        this.groupZones(selectedOffsetMinutes);
    }

    showZoneUnderPointer(event: PointerEvent) {
        const zone = zoneUnderPointer(event);

        if (!zone) {
            this.hideHover();
            return;
        }

        if (this.hoveredZone !== zone) {
            this.hover(zone);
            fillTooltip(this.tooltip, zone, this.hourCycle);
        }

        this.tooltip.hidden = false;
        placeTooltip(this.tooltip, this.element, event);
    }

    hideHover() {
        this.hover(undefined);
        this.tooltip.hidden = true;
    }

    /**
     * Drops zones the browser doesn't know yet, and selects every zone on the clock's
     * current offset, the whole band its place is in.
     */
    private groupZones(selectedOffsetMinutes: number) {
        const paths =
            this.element.querySelectorAll<SVGElement>(ZONE_PATH_SELECTOR);

        for (const path of paths) {
            const zone = path.dataset.zone ?? '';
            const offsets = yearOfOffsets(zone);

            if (!offsets) {
                path.remove();
                continue;
            }

            const signature = offsets.join();

            this.signatureByZone.set(zone, signature);
            this.pathsBySignature.set(signature, [
                ...(this.pathsBySignature.get(signature) ?? []),
                path,
            ]);

            if (offsets[0] === selectedOffsetMinutes) {
                path.classList.add(SELECTED_CLASS);
            }
        }
    }

    /**
     * Highlights the zones keeping the same clock as the zone, or none without one.
     */
    private hover(zone: string | undefined) {
        const signature = zone ? this.signatureByZone.get(zone) : undefined;

        this.hoveredPaths.forEach((path) =>
            path.classList.remove(HOVERED_CLASS),
        );
        this.hoveredZone = zone;
        this.hoveredPaths = signature
            ? (this.pathsBySignature.get(signature) ?? [])
            : [];
        this.hoveredPaths.forEach((path) => path.classList.add(HOVERED_CLASS));
    }
}

/**
 * Weekly offsets over the coming year, or null for zones the browser doesn't know yet.
 * Zones with the same ones keep the same clock all year, so the map hovers them together.
 */
function yearOfOffsets(zone: string): number[] | null {
    try {
        return Array.from({ length: WEEKS_IN_YEAR }, (_, week) =>
            utcOffsetMinutes(
                zone,
                new Date(comparisonStartMs + week * WEEK_MS),
            ),
        );
    } catch {
        return null;
    }
}

function zoneUnderPointer(event: PointerEvent): string | undefined {
    if (!(event.target instanceof Element)) return undefined;

    const path = event.target.closest<SVGElement>(ZONE_PATH_SELECTOR);

    return path?.dataset.zone;
}

function createTooltip(): HTMLElement {
    const tooltip = document.createElement('div');

    tooltip.className = TOOLTIP_CLASS;
    tooltip.hidden = true;

    return tooltip;
}

/**
 * "21:15" over "CET · GMT+1". The short name is left out where it's only the offset again.
 */
function fillTooltip(tooltip: HTMLElement, zone: string, hourCycle: HourCycle) {
    const now = new Date();
    const time = document.createElement('strong');
    const names = document.createElement('span');
    const offset = zoneName(zone, now, 'shortOffset');
    const shortName = zoneName(zone, now, 'short');

    time.textContent = new Intl.DateTimeFormat(undefined, {
        timeZone: zone,
        hour: 'numeric',
        minute: '2-digit',
        hourCycle,
    }).format(now);
    names.textContent =
        shortName === offset ? offset : `${shortName} · ${offset}`;
    tooltip.replaceChildren(time, names);
}

/**
 * Above the pointer, or below it near the top edge, and kept within the map's width.
 */
function placeTooltip(
    tooltip: HTMLElement,
    mapElement: HTMLElement,
    event: PointerEvent,
) {
    const bounds = mapElement.getBoundingClientRect();
    const pointerX = event.clientX - bounds.left;
    const pointerY = event.clientY - bounds.top;
    const halfWidth = tooltip.offsetWidth / 2;
    const fitsAbove = pointerY >= tooltip.offsetHeight + TOOLTIP_GAP_PX;
    const left = Math.min(
        Math.max(pointerX, halfWidth),
        bounds.width - halfWidth,
    );
    const top = fitsAbove
        ? pointerY - tooltip.offsetHeight - TOOLTIP_GAP_PX
        : pointerY + TOOLTIP_GAP_PX;

    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top}px`;
}

function clockUtcOffsetMinutes(clock: Clock, date: Date): number {
    return clock.shiftMs
        ? clock.shiftMs / MINUTE_MS
        : utcOffsetMinutes(clock.zone, date);
}

/**
 * Minutes the zone is ahead of UTC at the moment. Throws for zones the browser doesn't know.
 */
function utcOffsetMinutes(zone: string, date: Date): number {
    const minuteStart = new Date(
        Math.floor(date.getTime() / MINUTE_MS) * MINUTE_MS,
    );
    const parts = offsetFormatOf(zone).formatToParts(minuteStart);
    const wallClockMs = Date.UTC(
        Number(partValue(parts, 'year')),
        Number(partValue(parts, 'month')) - 1,
        Number(partValue(parts, 'day')),
        Number(partValue(parts, 'hour')),
        Number(partValue(parts, 'minute')),
    );

    return Math.round((wallClockMs - minuteStart.getTime()) / MINUTE_MS);
}

function offsetFormatOf(zone: string): Intl.DateTimeFormat {
    const cachedFormat = offsetFormatsByZone.get(zone);

    if (cachedFormat) return cachedFormat;

    const format = new Intl.DateTimeFormat('en-US', {
        timeZone: zone,
        hourCycle: 'h23',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
    });

    offsetFormatsByZone.set(zone, format);

    return format;
}

function zoneName(
    zone: string,
    date: Date,
    style: Intl.DateTimeFormatOptions['timeZoneName'],
): string {
    const format = new Intl.DateTimeFormat(TEXT_LOCALE, {
        timeZone: zone,
        timeZoneName: style,
    });

    return partValue(format.formatToParts(date), 'timeZoneName');
}

function partValue(
    parts: Intl.DateTimeFormatPart[],
    type: Intl.DateTimeFormatPartTypes,
): string {
    return parts.find((part) => part.type === type)?.value ?? '';
}
