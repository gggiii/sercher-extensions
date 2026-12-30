/**
 * Browser side of the DNS stats: names the chart's bars in the visitor's own zone, and opens the top blocked list.
 */

import type { WidgetClient } from '../../vendor-types.js';

// The history units in dns-service.ts. An hour reads "17:00" or "5:00 PM", a day "15 Dec" or "Dec 15", by the locale.
const LABEL_FORMATS: Record<string, Intl.DateTimeFormatOptions> = {
    hour: { hour: 'numeric', minute: '2-digit' },
    day: { day: 'numeric', month: 'short' },
};
// The same with the weekday, for a bar's hover summary.
const HOVER_FORMATS: Record<string, Intl.DateTimeFormatOptions> = {
    hour: { weekday: 'short', hour: 'numeric', minute: '2-digit' },
    day: { weekday: 'short', day: 'numeric', month: 'short' },
};
const EXPANDED_CLASS = 'is-expanded';

// The stats arrive by stream, before or after mounting, so they're wired up whenever a new copy of them shows.
const mount: WidgetClient = (element) => {
    let mountedWidget: HTMLElement | null = null;

    const mountNewStats = () => {
        const widget = element.querySelector<HTMLElement>('[data-dns-stats]');

        if (!widget || widget === mountedWidget) return;

        mountedWidget = widget;
        mountChart(widget);
        mountTopBlockedToggle(widget);
    };

    new MutationObserver(mountNewStats).observe(element, {
        childList: true,
        subtree: true,
    });
    mountNewStats();
};

export default mount;

function mountChart(widget: HTMLElement) {
    const chart = widget.querySelector<HTMLElement>('[data-dns-stats-chart]');
    const historyUnit = chart?.dataset.dnsStatsUnit ?? '';

    if (!chart || !LABEL_FORMATS[historyUnit]) return;

    const locale = widget.dataset.locale || undefined;

    labelChartBars(
        chart,
        new Intl.DateTimeFormat(locale, LABEL_FORMATS[historyUnit]),
    );
    prefixBarSummaries(
        chart,
        new Intl.DateTimeFormat(locale, HOVER_FORMATS[historyUnit]),
    );
}

function labelChartBars(chart: HTMLElement, format: Intl.DateTimeFormat) {
    for (const label of chart.querySelectorAll<HTMLTimeElement>(
        '[data-dns-stats-label]',
    )) {
        label.textContent = format.format(new Date(label.dateTime));
    }
}

/**
 * "Tue 17:00 · 1,234 queries, 98 blocked", from the counts the server put in each bar's title.
 */
function prefixBarSummaries(chart: HTMLElement, format: Intl.DateTimeFormat) {
    for (const bar of chart.querySelectorAll<HTMLElement>(
        '[data-dns-stats-starts-at]',
    )) {
        const startsAt = new Date(bar.dataset.dnsStatsStartsAt ?? '');

        bar.title = `${format.format(startsAt)} · ${bar.title}`;
    }
}

/**
 * The sanitizer drops aria-expanded from the markup, so it's set here, where the button starts working.
 */
function mountTopBlockedToggle(widget: HTMLElement) {
    const section = widget.querySelector<HTMLElement>(
        '[data-dns-stats-top-blocked]',
    );
    const toggle = section?.querySelector<HTMLButtonElement>(
        '[data-dns-stats-toggle]',
    );

    if (!section || !toggle) return;

    toggle.setAttribute('aria-expanded', 'false');
    toggle.addEventListener('click', () => {
        const isExpanded = section.classList.toggle(EXPANDED_CLASS);

        toggle.setAttribute('aria-expanded', String(isExpanded));
    });
}
