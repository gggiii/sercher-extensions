/**
 * The query history as stacked bars, blocked at the bottom of each, with heights in the chart's CSS pixels.
 *
 * - Widget HTML can't carry inline styles or a viewBox that stretches, so each bar is its own SVG with its heights
 *   worked out here, and CSS gives the bars their widths.
 */

import type { HistoryEntry } from './dns-service.ts';

export interface QueryChart {
    bars: QueryChartBar[];
}

export interface QueryChartBar {
    // When the bar's first unit started, ISO 8601. The browser names it in the visitor's own zone.
    startsAt: string;
    // A few evenly spaced bars get a label under them.
    isLabeled: boolean;
    totalQueries: number;
    blockedQueries: number;
    // The whole bar, in the allowed colour, with the blocked part drawn over its bottom.
    whole: BarSegment;
    blocked: BarSegment;
}

// A height of 0 draws nothing.
export interface BarSegment {
    y: number;
    height: number;
}

// Matches the bars' height in client/style.css.
export const QUERY_CHART_HEIGHT = 64;
// A day in hours, so each hour gets its own bar.
const QUERY_CHART_MAX_BARS = 24;
const QUERY_CHART_LABEL_COUNT = 4;
// So a handful of queries still shows next to thousands.
const QUERY_CHART_MIN_SEGMENT_HEIGHT = 2;

/**
 * The bars for the history, each summing an equal run of units, or undefined without any history.
 */
export function toQueryChart(history: HistoryEntry[]): QueryChart | undefined {
    if (!history.length) return undefined;

    const unitsPerBar = Math.ceil(history.length / QUERY_CHART_MAX_BARS);
    const barCount = Math.floor(history.length / unitsPerBar);
    const unitsShown = barCount * unitsPerBar;
    // The oldest units are the ones dropped, so the newest bar always ends now.
    const buckets = chunk(
        history.slice(history.length - unitsShown),
        unitsPerBar,
    ).map(sumBucket);
    const tallestTotal = Math.max(
        1,
        ...buckets.map((bucket) => bucket.totalQueries),
    );
    const labelStep = Math.max(
        1,
        Math.round(barCount / QUERY_CHART_LABEL_COUNT),
    );

    return {
        bars: buckets.map((bucket, index) => ({
            ...bucket,
            isLabeled: isLabeledBar(index, barCount, labelStep),
            ...layOutBar(bucket, tallestTotal),
        })),
    };
}

/**
 * Every labelStep-th bar, counted back from the newest and starting half a step in,
 * so the outermost labels don't hang past the chart's edges.
 */
function isLabeledBar(
    index: number,
    barCount: number,
    labelStep: number,
): boolean {
    const barsBeforeNewest = barCount - 1 - index;

    return barsBeforeNewest % labelStep === Math.floor(labelStep / 2);
}

function chunk<T>(items: T[], size: number): T[][] {
    return Array.from({ length: items.length / size }, (_, index) =>
        items.slice(index * size, (index + 1) * size),
    );
}

function sumBucket(entries: HistoryEntry[]): HistoryEntry {
    return {
        startsAt: entries[0].startsAt,
        totalQueries: entries.reduce(
            (sum, entry) => sum + entry.totalQueries,
            0,
        ),
        blockedQueries: entries.reduce(
            (sum, entry) => sum + entry.blockedQueries,
            0,
        ),
    };
}

/**
 * The bar standing on the bottom, scaled so the tallest bar fills the chart, and its blocked part at its foot.
 */
function layOutBar(bucket: HistoryEntry, tallestTotal: number) {
    const wholeHeight = segmentHeight(bucket.totalQueries, tallestTotal);
    // The minimum height can make the blocked part outgrow a tiny bar, so it's capped at the bar.
    const blockedHeight = Math.min(
        segmentHeight(bucket.blockedQueries, tallestTotal),
        wholeHeight,
    );

    return {
        whole: {
            y: round(QUERY_CHART_HEIGHT - wholeHeight),
            height: round(wholeHeight),
        },
        blocked: {
            y: round(QUERY_CHART_HEIGHT - blockedHeight),
            height: round(blockedHeight),
        },
    };
}

function segmentHeight(queries: number, tallestTotal: number): number {
    if (queries <= 0) return 0;

    return Math.max(
        QUERY_CHART_MIN_SEGMENT_HEIGHT,
        (queries / tallestTotal) * QUERY_CHART_HEIGHT,
    );
}

// Keeps the markup short, as hundredths of a pixel don't show.
function round(value: number): number {
    return Math.round(value * 100) / 100;
}
