/**
 * Browser side of the clock: fills in the time, then ticks it in the set zone or the visitor's own.
 */

import type { WidgetClient } from '../../vendor-types.js';

type HourCycle = Intl.DateTimeFormatOptions['hourCycle'];

/**
 * The clock's settings, as index.ts wrote them into its data attributes.
 */
interface ClockOptions {
    locale: string | undefined;
    timeZone: string | undefined;
    hourCycle: HourCycle;
    showsSeconds: boolean;
}

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;

// The time format setting. Undefined leaves it to the locale.
const HOUR_CYCLES: Record<string, HourCycle> = {
    auto: undefined,
    '12': 'h12',
    '24': 'h23',
};

const mount: WidgetClient = (element) => {
    const clock = element.querySelector<HTMLElement>('[data-clock]');
    const time = element.querySelector<HTMLTimeElement>('[data-clock-time]');
    const date = element.querySelector<HTMLElement>('[data-clock-date]');

    if (!clock || !time || !date) return;

    const options = readClockOptions(clock);
    const timeFormat = createTimeFormat(options);
    const dateFormat = createDateFormat(options);
    const tickIntervalMs = options.showsSeconds ? SECOND_MS : MINUTE_MS;

    tickWhileConnected(clock, tickIntervalMs, () => {
        const now = new Date();

        time.textContent = timeFormat.format(now);
        time.dateTime = now.toISOString();
        date.textContent = dateFormat.format(now);
    });
};

function readClockOptions(clock: HTMLElement): ClockOptions {
    const { clockZone, clockFormat, clockSeconds, locale } = clock.dataset;

    return {
        locale: locale || undefined,
        timeZone: clockZone || undefined,
        hourCycle: HOUR_CYCLES[clockFormat ?? ''],
        showsSeconds: clockSeconds === 'true',
    };
}

function createTimeFormat(options: ClockOptions): Intl.DateTimeFormat {
    return new Intl.DateTimeFormat(options.locale, {
        hour: 'numeric',
        minute: '2-digit',
        second: options.showsSeconds ? '2-digit' : undefined,
        hourCycle: options.hourCycle,
        timeZone: options.timeZone,
    });
}

function createDateFormat(options: ClockOptions): Intl.DateTimeFormat {
    return new Intl.DateTimeFormat(options.locale, {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        timeZone: options.timeZone,
    });
}

/**
 * Calls update now and then each time the interval comes round, until the clock leaves the page.
 */
function tickWhileConnected(
    clock: HTMLElement,
    intervalMs: number,
    update: () => void,
) {
    const tick = () => {
        if (!clock.isConnected) return;

        update();
        // Waits for the next whole second or minute, so the shown time turns over with the real one.
        setTimeout(tick, intervalMs - (Date.now() % intervalMs));
    };

    tick();
}

export default mount;
