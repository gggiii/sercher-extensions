/**
 * A DNS blocker's stats for dashboards and a search page's home: how many queries it answered and blocked.
 *
 * - render shows the panel at once, so a slow server never holds up the page. stream fills it in.
 * - Each supported service lives in its own file and is picked by the "service" setting from DNS_SERVICES.
 */

import { Eta } from 'eta';
import type {
    ExtensionContext,
    SearchLocale,
    DashboardWidgetExtension,
    DashboardWidgetRequest,
} from '../vendor-types.js';
import { toLanguageTag } from '../shared/language-tag.ts';
import { readText } from '../shared/read-text.ts';
import { adGuardHome } from './adguard-home.ts';
import type {
    DnsServerSettings,
    DnsService,
    DnsStats,
    DomainCount,
    HistoryUnit,
} from './dns-service.ts';
import { piHole } from './pi-hole.ts';
import {
    type QueryChart,
    type QueryChartBar,
    toQueryChart,
} from './query-chart.ts';

type DnsServiceId = keyof typeof DNS_SERVICES;

interface DnsStatsSettings {
    serviceId: DnsServiceId;
    server: DnsServerSettings;
    openInNewTab: boolean;
}

const DEFAULT_DNS_SERVICE_ID: DnsServiceId = 'adguard_home';
// Keeps stats apart by server and account. Bumped when DnsStats changes.
const DNS_STATS_CACHE_PREFIX = 'stats:v1:';
// Short, as the counts grow with every query, but long enough that reloading a dashboard doesn't hit the server.
const DNS_STATS_CACHE_TTL_MS = 60 * 1000;
const TOP_BLOCKED_DOMAINS_SHOWN = 5;
const HOURS_PER_DAY = 24;
const HOURS_PER_HISTORY_UNIT: Record<HistoryUnit, number> = {
    hour: 1,
    day: HOURS_PER_DAY,
};
// The share bars next to the top blocked domains, in SVG units that match their size in CSS pixels.
const SHARE_BAR_WIDTH = 64;
const SHARE_BAR_HEIGHT = 4;

const eta = new Eta({ views: `${import.meta.dirname}/views`, cache: true });

export default {
    type: 'dashboard-widget',
    id: 'dns-stats',
    name: 'DNS Stats',
    render,
    stream,
} satisfies DashboardWidgetExtension;

function render(
    _request: DashboardWidgetRequest,
    context: ExtensionContext,
): Promise<string> {
    const settings = readSettings(context);

    if (!settings.server.url) {
        return Promise.resolve(
            renderMessage(noServerMessage(DNS_SERVICES[settings.serviceId])),
        );
    }

    return Promise.resolve(eta.render('shell', {}));
}

async function* stream(
    request: DashboardWidgetRequest,
    context: ExtensionContext,
): AsyncGenerator<string> {
    const settings = readSettings(context);
    const service = DNS_SERVICES[settings.serviceId];

    if (!settings.server.url) return;

    try {
        const stats = await lookUpStats(settings, request.signal, context);

        yield renderStats(service, settings, stats, request.locale);
    } catch (error) {
        yield renderMessage(unavailableMessage(service, error));
    }
}

function readSettings(context: ExtensionContext): DnsStatsSettings {
    const { service, url, username, password, open_in_new_tab } =
        context.settings;

    return {
        serviceId: readServiceId(service),
        server: {
            url: readText(url).replace(/\/+$/, ''),
            username: readText(username),
            password: typeof password === 'string' ? password : '',
        },
        openInNewTab: open_in_new_tab === true,
    };
}

function readServiceId(value: unknown): DnsServiceId {
    const isKnownService =
        typeof value === 'string' && Object.hasOwn(DNS_SERVICES, value);

    return isKnownService ? (value as DnsServiceId) : DEFAULT_DNS_SERVICE_ID;
}

/**
 * The server's stats, cached for a minute. Failures aren't, so a server that was down is asked again next time.
 */
async function lookUpStats(
    { serviceId, server }: DnsStatsSettings,
    signal: AbortSignal | undefined,
    context: ExtensionContext,
): Promise<DnsStats> {
    const key = `${DNS_STATS_CACHE_PREFIX}${serviceId}:${server.url}:${server.username}`;
    const cached = await context.cache.get<DnsStats>(key);

    if (cached) return cached;

    const stats = await DNS_SERVICES[serviceId].fetchStats(
        server,
        signal,
        context,
    );

    await context.cache.set(key, stats, DNS_STATS_CACHE_TTL_MS);

    return stats;
}

function renderStats(
    service: DnsService,
    { server, openInNewTab }: DnsStatsSettings,
    stats: DnsStats,
    locale: SearchLocale,
): string {
    const languageTag = toLanguageTag(locale) || undefined;
    const countFormat = new Intl.NumberFormat(languageTag);
    const chart = toQueryChart(stats.history);

    return eta.render('dns-stats', {
        serviceName: service.name,
        serverUrl: server.url,
        openInNewTab,
        languageTag: languageTag ?? '',
        protectionEnabled: stats.protectionEnabled,
        period: formatPeriod(
            stats.history.length * HOURS_PER_HISTORY_UNIT[stats.historyUnit],
        ),
        totalQueries: countFormat.format(stats.totalQueries),
        blockedQueries: countFormat.format(stats.blockedQueries),
        blockedShare: formatShare(
            share(stats.blockedQueries, stats.totalQueries),
            languageTag,
            1,
        ),
        averageResponse: formatAverageResponse(
            stats.averageResponseMs,
            languageTag,
        ),
        chart: chart && toChartView(chart, stats.historyUnit, countFormat),
        topBlockedDomains: stats.topBlockedDomains
            .slice(0, TOP_BLOCKED_DOMAINS_SHOWN)
            .map((domainCount) =>
                toBlockedDomainView(
                    domainCount,
                    stats.blockedQueries,
                    countFormat,
                    languageTag,
                ),
            ),
    });
}

function toChartView(
    chart: QueryChart,
    historyUnit: HistoryUnit,
    countFormat: Intl.NumberFormat,
) {
    return {
        bars: chart.bars.map((bar) => ({
            ...bar,
            summary: summarizeBar(bar, countFormat),
        })),
        historyUnit,
    };
}

/**
 * "1,234 queries, 98 blocked", shown when hovering the bar. client/index.ts puts its time in front.
 */
function summarizeBar(
    bar: QueryChartBar,
    countFormat: Intl.NumberFormat,
): string {
    return `${countFormat.format(bar.totalQueries)} queries, ${countFormat.format(bar.blockedQueries)} blocked`;
}

/**
 * The domain split so its registrable part can stand out, its count and its share of every blocked query.
 */
function toBlockedDomainView(
    { domain, count }: DomainCount,
    blockedQueries: number,
    countFormat: Intl.NumberFormat,
    languageTag: string | undefined,
) {
    const shareOfBlocked = share(count, blockedQueries);
    const filledWidth = shareOfBlocked * SHARE_BAR_WIDTH;

    return {
        ...splitDomain(domain),
        domain,
        count: countFormat.format(count),
        share: formatShare(shareOfBlocked, languageTag, 0),
        shareBarWidth: SHARE_BAR_WIDTH,
        // At least a dot, so a small share still shows.
        shareBarFilledWidth:
            Math.round(Math.max(filledWidth, SHARE_BAR_HEIGHT) * 100) / 100,
        shareBarHeight: SHARE_BAR_HEIGHT,
    };
}

function renderMessage(message: string): string {
    return eta.render('message', { message });
}

function noServerMessage(service: DnsService): string {
    return `No server yet. Set "url" to your ${service.name}, e.g. https://dns.example.com.`;
}

function unavailableMessage(service: DnsService, error: unknown): string {
    const reason = error instanceof Error ? error.message : String(error);

    return `Couldn't load the stats from ${service.name}. ${reason}.`;
}

/**
 * "24 h", or in days once it's whole days past one, e.g. "7 days".
 */
export function formatPeriod(periodHours: number): string {
    const isWholeDays =
        periodHours > HOURS_PER_DAY && periodHours % HOURS_PER_DAY === 0;

    if (isWholeDays) return `${periodHours / HOURS_PER_DAY} days`;

    return `${periodHours} h`;
}

/**
 * "http-intake.logs." and "datadoghq.com". Only the last two labels count as registrable, so "co.uk" domains split one too far right.
 */
export function splitDomain(domain: string): {
    subdomain: string;
    registrableDomain: string;
} {
    const labels = domain.split('.');

    if (labels.length <= 2) return { subdomain: '', registrableDomain: domain };

    return {
        subdomain: `${labels.slice(0, -2).join('.')}.`,
        registrableDomain: labels.slice(-2).join('.'),
    };
}

/**
 * The part's share of the whole, or 0 when the whole is still 0.
 */
function share(part: number, whole: number): number {
    return whole > 0 ? part / whole : 0;
}

/**
 * "12.3%", with up to the given decimals.
 */
function formatShare(
    value: number,
    languageTag: string | undefined,
    fractionDigits: number,
): string {
    return new Intl.NumberFormat(languageTag, {
        style: 'percent',
        maximumFractionDigits: fractionDigits,
    }).format(value);
}

/**
 * "12" milliseconds, with a decimal for the quick answers a cache gives, e.g. "0.4". The view adds the unit.
 */
function formatAverageResponse(
    averageResponseMs: number,
    languageTag: string | undefined,
): string {
    const fractionDigits = averageResponseMs < 10 ? 1 : 0;

    return new Intl.NumberFormat(languageTag, {
        maximumFractionDigits: fractionDigits,
    }).format(averageResponseMs);
}

// Keyed by the "service" setting's values in manifest.json.
const DNS_SERVICES = {
    adguard_home: adGuardHome,
    pi_hole: piHole,
} satisfies Record<string, DnsService>;
