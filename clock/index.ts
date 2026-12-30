/**
 * A clock for dashboards and a search page's home: the visitor's own time, or a set zone's.
 * client/index.ts fills in the time and keeps it ticking, as only the browser knows the visitor's zone.
 */

import { Eta } from 'eta';
import type {
    ExtensionContext,
    SearchLocale,
    DashboardWidgetExtension,
    DashboardWidgetRequest,
} from '../vendor-types.js';

const LOCAL_TIME_LABEL = 'Local time';

const eta = new Eta({ views: `${import.meta.dirname}/views`, cache: true });

interface ClockSettings {
    // An IANA zone, or empty for the visitor's own.
    zone: string;
    // The label set, or else the zone's city or "Local time".
    label: string;
    timeFormat: string;
    showSeconds: boolean;
}

function renderClock(
    request: DashboardWidgetRequest,
    context: ExtensionContext,
): string {
    const settings = readClockSettings(context);

    if (settings.zone && !isTimeZone(settings.zone)) {
        return eta.render('unknown-zone', { zone: settings.zone, label: settings.label });
    }

    return eta.render('clock', {
        ...settings,
        locale: toLanguageTag(request.locale),
    });
}

function readClockSettings(context: ExtensionContext): ClockSettings {
    const { time_zone, label, time_format, show_seconds } = context.settings;
    const zone = String(time_zone ?? '').trim();

    return {
        zone,
        label: String(label ?? '').trim() || defaultLabelFor(zone),
        timeFormat: String(time_format ?? ''),
        showSeconds: show_seconds === true,
    };
}

function isTimeZone(zone: string): boolean {
    try {
        new Intl.DateTimeFormat('en', { timeZone: zone });

        return true;
    } catch {
        return false;
    }
}

function defaultLabelFor(zone: string): string {
    return zone ? cityOf(zone) : LOCAL_TIME_LABEL;
}

/**
 * "Tokyo" for Asia/Tokyo, which reads better above a clock than the zone's full name.
 */
export function cityOf(zone: string): string {
    return (zone.split('/').at(-1) ?? zone).replaceAll('_', ' ');
}

/**
 * "de-AT", or "de" without a region. Empty without either, which leaves it to the browser.
 */
function toLanguageTag({ language, region }: SearchLocale): string {
    return [language, region].filter(Boolean).join('-');
}

export default {
    type: 'dashboard-widget',
    id: 'clock',
    name: 'Clock',
    render: (request, context) =>
        Promise.resolve(renderClock(request, context)),
} satisfies DashboardWidgetExtension;
