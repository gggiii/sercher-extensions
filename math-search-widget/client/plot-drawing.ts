/**
 * Drawing the plot: the grid, axes and curves in its SVG, the crosshair and readout at the
 * pointer, and the legend. Colours and strokes come from style.css, by class.
 */

import type { FunctionOfX, MathNode } from './expression.js';
import { formatExpression, formatNumberForDisplay } from './expression.js';

export interface PlotView {
    centerX: number;
    centerY: number;
    pixelsPerUnit: number;
}

export interface PlotSize {
    width: number;
    height: number;
}

// The view laid out at the plot area's current size, which maps between plot and screen.
export type PlotFrame = PlotView & PlotSize;

export interface Point {
    x: number;
    y: number;
}

// A point of a plotted curve, at a plot x and the screen y its value lands on.
interface CurveSample {
    x: number;
    screenY: number;
}

type TextAnchor = 'start' | 'middle' | 'end';

export const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
// style.css has a colour for each, and functions past the last start over.
const SERIES_COLOR_COUNT = 5;
const GRID_TARGET_PX = 80;
const MAX_GRID_LINES = 200;
const LABEL_GAP_PX = 4;
const LABEL_HEIGHT_PX = 14;
const LABEL_EDGE_PX = 12;
const LABEL_WIDTH_PX = 48;
const POINT_RADIUS_PX = 4;
const TOOLTIP_GAP_PX = 12;
const GRID_MAX_DIGITS = 12;
const READOUT_PRECISION = 4;

export function drawPlot(
    svg: SVGSVGElement,
    functions: FunctionOfX[],
    frame: PlotFrame,
    readoutX: number | null,
) {
    svg.setAttribute('viewBox', `0 0 ${frame.width} ${frame.height}`);
    svg.replaceChildren(
        ...gridElements(frame),
        ...functions.map((evaluate, index) =>
            curveElement(evaluate, index, frame),
        ),
        ...(readoutX === null
            ? []
            : crosshairElements(functions, readoutX, frame)),
    );
}

export function renderLegend(legend: HTMLElement, functions: MathNode[]) {
    legend.replaceChildren(
        ...functions.map((node, index) => {
            const item = document.createElement('li');

            item.append(swatch(index), `y = ${formatExpression(node)}`);

            return item;
        }),
    );
}

/**
 * The values of each function at the readout's x, in a box beside the crosshair that flips
 * to its left side near the right edge.
 */
export function showReadout(
    tooltip: HTMLElement,
    functions: FunctionOfX[],
    frame: PlotFrame,
    readoutX: number | null,
) {
    tooltip.hidden = readoutX === null;

    if (readoutX === null) return;

    const rows = functions.map((evaluate, index) => {
        const row = document.createElement('div');

        row.append(swatch(index), formatReadoutNumber(evaluate(readoutX)));

        return row;
    });
    const heading = document.createElement('div');

    heading.className = 'ui-muted';
    heading.textContent = `x = ${formatReadoutNumber(readoutX)}`;
    tooltip.replaceChildren(heading, ...rows);

    const screenX = toScreenX(readoutX, frame);
    const fitsRight =
        screenX + TOOLTIP_GAP_PX + tooltip.offsetWidth <= frame.width;

    tooltip.style.left = fitsRight
        ? `${screenX + TOOLTIP_GAP_PX}px`
        : `${Math.max(0, screenX - TOOLTIP_GAP_PX - tooltip.offsetWidth)}px`;
}

export function toPlotX(screenX: number, frame: PlotFrame): number {
    return frame.centerX + (screenX - frame.width / 2) / frame.pixelsPerUnit;
}

export function toPlotY(screenY: number, frame: PlotFrame): number {
    return frame.centerY - (screenY - frame.height / 2) / frame.pixelsPerUnit;
}

export function clamp(value: number, minimum: number, maximum: number): number {
    return Math.min(Math.max(value, minimum), maximum);
}

function toScreenX(x: number, frame: PlotFrame): number {
    return frame.width / 2 + (x - frame.centerX) * frame.pixelsPerUnit;
}

function toScreenY(y: number, frame: PlotFrame): number {
    return frame.height / 2 - (y - frame.centerY) * frame.pixelsPerUnit;
}

function swatch(index: number): HTMLElement {
    const element = document.createElement('span');

    element.className = `math-swatch ${seriesClass(index)}`;

    return element;
}

/**
 * Grid lines every 1, 2 or 5 times a power of ten, whichever lands nearest a comfortable
 * spacing, with the axes and their labels on top. An axis out of view is pinned to the edge.
 */
function gridElements(frame: PlotFrame): SVGElement[] {
    const step = niceGridStep(GRID_TARGET_PX / frame.pixelsPerUnit);
    const axisScreenX = clamp(toScreenX(0, frame), 0, frame.width);
    const axisScreenY = clamp(toScreenY(0, frame), 0, frame.height);
    const xValues = gridValues(
        toPlotX(0, frame),
        toPlotX(frame.width, frame),
        step,
    );
    const yValues = gridValues(
        toPlotY(frame.height, frame),
        toPlotY(0, frame),
        step,
    );

    return [
        ...xValues.map((x) => {
            const screenX = toScreenX(x, frame);

            return line(screenX, 0, screenX, frame.height, 'math-plot-grid');
        }),
        ...yValues.map((y) => {
            const screenY = toScreenY(y, frame);

            return line(0, screenY, frame.width, screenY, 'math-plot-grid');
        }),
        line(0, axisScreenY, frame.width, axisScreenY, 'math-plot-axis'),
        line(axisScreenX, 0, axisScreenX, frame.height, 'math-plot-axis'),
        ...xAxisLabels(xValues, step, axisScreenY, frame),
        ...yAxisLabels(yValues, step, axisScreenX, frame),
    ];
}

// Below the x axis, or above it when it's pinned to the bottom edge.
function xAxisLabels(
    xValues: number[],
    step: number,
    axisScreenY: number,
    frame: PlotFrame,
): SVGElement[] {
    const labelY =
        axisScreenY + LABEL_HEIGHT_PX > frame.height
            ? axisScreenY - LABEL_GAP_PX
            : axisScreenY + LABEL_HEIGHT_PX;

    return xValues.flatMap((x) => {
        const screenX = toScreenX(x, frame);
        const isAtEdge =
            screenX < LABEL_EDGE_PX || screenX > frame.width - LABEL_EDGE_PX;

        if (isAtEdge) return [];

        return [label(formatGridNumber(x, step), screenX, labelY, 'middle')];
    });
}

// Right of the y axis, or left of it when it's near the right edge.
function yAxisLabels(
    yValues: number[],
    step: number,
    axisScreenX: number,
    frame: PlotFrame,
): SVGElement[] {
    const labelsOnLeft = axisScreenX > frame.width - LABEL_WIDTH_PX;
    const labelX = labelsOnLeft
        ? axisScreenX - LABEL_GAP_PX
        : axisScreenX + LABEL_GAP_PX;

    return yValues.flatMap((y) => {
        const screenY = toScreenY(y, frame);
        const isAtEdge =
            screenY < LABEL_HEIGHT_PX || screenY > frame.height - LABEL_GAP_PX;

        if (isAtEdge) return [];

        return [
            label(
                formatGridNumber(y, step),
                labelX,
                screenY - LABEL_GAP_PX,
                labelsOnLeft ? 'end' : 'start',
            ),
        ];
    });
}

/**
 * Samples the function at every pixel column, breaking the line where it's undefined or
 * jumps across an asymptote, as in tan(x) or 1/x.
 */
function curveElement(
    evaluate: FunctionOfX,
    index: number,
    frame: PlotFrame,
): SVGElement {
    const commands: string[] = [];
    let previous: CurveSample | null = null;

    for (let screenX = 0; screenX <= frame.width; screenX++) {
        const x = toPlotX(screenX, frame);
        const screenY = toScreenY(evaluate(x), frame);

        if (!Number.isFinite(screenY)) {
            previous = null;
            continue;
        }

        const current = { x, screenY };
        const continues =
            previous !== null &&
            isContinuous(evaluate, previous, current, frame);

        // Kept near the plot, as browsers draw far-off coordinates unreliably.
        commands.push(
            `${continues ? 'L' : 'M'}${screenX} ${clamp(screenY, -frame.height, frame.height * 2).toFixed(1)}`,
        );
        previous = current;
    }

    return svgElement('path', {
        d: commands.join(''),
        class: `math-plot-curve ${seriesClass(index)}`,
    });
}

/**
 * Whether two neighbouring samples belong to one stretch of curve. A small step always does.
 * A jump taller than the plot only does when the value halfway lies between them: a steep
 * line passes through it, while an asymptote shoots off past one end.
 */
function isContinuous(
    evaluate: FunctionOfX,
    previous: CurveSample,
    current: CurveSample,
    frame: PlotFrame,
): boolean {
    if (Math.abs(current.screenY - previous.screenY) <= frame.height) {
        return true;
    }

    const middleScreenY = toScreenY(
        evaluate((previous.x + current.x) / 2),
        frame,
    );

    return (
        middleScreenY >= Math.min(previous.screenY, current.screenY) &&
        middleScreenY <= Math.max(previous.screenY, current.screenY)
    );
}

function crosshairElements(
    functions: FunctionOfX[],
    readoutX: number,
    frame: PlotFrame,
): SVGElement[] {
    const screenX = toScreenX(readoutX, frame);
    const points = functions.flatMap((evaluate, index) => {
        const screenY = toScreenY(evaluate(readoutX), frame);
        const isInView =
            Number.isFinite(screenY) && screenY >= 0 && screenY <= frame.height;

        if (!isInView) return [];

        const point = svgElement('circle', {
            cx: screenX,
            cy: screenY,
            r: POINT_RADIUS_PX,
            class: `math-plot-point ${seriesClass(index)}`,
        });

        return [point];
    });

    return [
        line(screenX, 0, screenX, frame.height, 'math-plot-crosshair'),
        ...points,
    ];
}

function line(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    className: string,
): SVGElement {
    return svgElement('line', { x1, y1, x2, y2, class: className });
}

function label(
    text: string,
    x: number,
    y: number,
    anchor: TextAnchor,
): SVGElement {
    const element = svgElement('text', {
        x,
        y,
        'text-anchor': anchor,
        class: 'math-plot-label',
    });

    element.textContent = text;

    return element;
}

function svgElement(
    tagName: string,
    attributes: Record<string, string | number>,
): SVGElement {
    const element = document.createElementNS(SVG_NAMESPACE, tagName);

    for (const [name, value] of Object.entries(attributes)) {
        element.setAttribute(name, String(value));
    }

    return element;
}

function seriesClass(index: number): string {
    return `math-series-${index % SERIES_COLOR_COUNT}`;
}

function niceGridStep(roughStep: number): number {
    const power = 10 ** Math.floor(Math.log10(roughStep));
    const fraction = roughStep / power;

    if (fraction < 1.5) return power;
    if (fraction < 3.5) return 2 * power;
    if (fraction < 7.5) return 5 * power;

    return 10 * power;
}

// Multiples of the step, skipping 0, which the axes already mark.
function gridValues(minimum: number, maximum: number, step: number): number[] {
    const values: number[] = [];
    const first = Math.ceil(minimum / step);

    for (
        let multiple = first;
        multiple * step <= maximum && multiple - first < MAX_GRID_LINES;
        multiple++
    ) {
        if (multiple !== 0) values.push(multiple * step);
    }

    return values;
}

/**
 * Enough digits to tell neighbouring grid lines apart, so 1000.001 isn't shown as 1000 when
 * zoomed in far.
 */
function formatGridNumber(value: number, step: number): string {
    const digits = Math.ceil(Math.log10(Math.abs(value) / step)) + 1;

    return formatNumberForDisplay(
        Number(value.toPrecision(clamp(digits, 1, GRID_MAX_DIGITS))),
    );
}

function formatReadoutNumber(value: number): string {
    return Number.isFinite(value)
        ? formatNumberForDisplay(Number(value.toPrecision(READOUT_PRECISION)))
        : 'undefined';
}
