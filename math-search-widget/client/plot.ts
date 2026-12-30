/**
 * The function plot: which part of the plane is in view, and how pointers, the wheel, the
 * keyboard and the zoom buttons move it. plot-drawing.ts draws what's in view.
 */

import type { FunctionOfX } from './expression.js';
import { compileFunctionOfX, parseFunctionList } from './expression.js';
import type { PlotFrame, PlotSize, PlotView, Point } from './plot-drawing.js';
import {
    SVG_NAMESPACE,
    clamp,
    drawPlot,
    renderLegend,
    showReadout,
    toPlotX,
    toPlotY,
} from './plot-drawing.js';

const AREA_LABEL =
    'Plot of the functions. Arrow keys move it, plus and minus zoom, 0 resets.';
const DRAGGING_CLASS = 'is-dragging';
const INITIAL_HALF_WIDTH = 10;
const INITIAL_SAMPLES = 101;
const ZOOM_STEP = 1.5;
const KEY_PAN_SHARE = 0.1;
// Mice scroll in lines or pages in some browsers, so those are turned into pixels first.
const WHEEL_LINE_PX = 16;
const WHEEL_ZOOM_PER_PX = 0.002;
// Trackpad pinches arrive as wheel events with ctrlKey and much smaller steps.
const PINCH_WHEEL_ZOOM_PER_PX = 0.01;
// Past these, grid steps and coordinates run into the limits of floating point.
const MIN_PIXELS_PER_UNIT = 1e-6;
const MAX_PIXELS_PER_UNIT = 1e9;

/**
 * Draws the functions the server found in the search.
 *
 * - Dragging pans and pinching zooms, with a mouse, pen or fingers. The wheel, the zoom
 *   buttons and the keyboard zoom too.
 * - Hovering, or tapping on a touch screen, reads off each function's value at that x.
 */
export function mountPlot(plot: HTMLElement) {
    const area = plot.querySelector<HTMLElement>('[data-math-plot-area]');
    const legend = plot.querySelector<HTMLElement>('[data-math-plot-legend]');
    const nodes = parseFunctionList(plot.dataset.mathPlotFunctions ?? '');

    if (!area || !legend || !nodes) return;

    const functions = nodes.map(compileFunctionOfX);
    const svg = document.createElementNS(SVG_NAMESPACE, 'svg');
    const tooltip = document.createElement('div');
    // Where each pointer pressed on the plot was last, to pan and pinch by how they moved.
    const activePointers = new Map<number, Point>();
    let view: PlotView | null = null;
    let readoutX: number | null = null;
    let pendingFrame = 0;

    svg.setAttribute('aria-hidden', 'true');
    tooltip.className = 'math-plot-tooltip';
    tooltip.hidden = true;
    area.prepend(svg);
    area.append(tooltip);
    area.tabIndex = 0;
    area.setAttribute('role', 'group');
    area.setAttribute('aria-label', AREA_LABEL);

    const size = (): PlotSize => ({
        width: area.clientWidth,
        height: area.clientHeight,
    });

    const draw = () => {
        pendingFrame = 0;

        const currentSize = size();

        if (!currentSize.width || !currentSize.height) return;

        view ??= initialPlotView(functions, currentSize);

        const frame = { ...view, ...currentSize };

        drawPlot(svg, functions, frame, readoutX);
        showReadout(tooltip, functions, frame, readoutX);
    };

    // Pointer moves come faster than frames, so they share one redraw per frame.
    const scheduleDraw = () => {
        pendingFrame ||= requestAnimationFrame(draw);
    };

    const currentFrame = (): PlotFrame | null => view && { ...view, ...size() };

    const moveView = (
        anchorBefore: Point,
        anchorAfter: Point,
        zoomFactor: number,
    ) => {
        const frame = currentFrame();

        if (!frame) return;

        view = movedPlotView(frame, anchorBefore, anchorAfter, zoomFactor);
        scheduleDraw();
    };

    const zoomAround = (factor: number, anchor: Point) => {
        moveView(anchor, anchor, factor);
    };

    const zoomCentered = (factor: number) => {
        zoomAround(factor, centerOf(size()));
    };

    const panBy = (offset: Point) => {
        const center = centerOf(size());

        moveView(center, { x: center.x + offset.x, y: center.y + offset.y }, 1);
    };

    const resetView = () => {
        view = null;
        scheduleDraw();
    };

    const pointerPosition = (event: PointerEvent | WheelEvent): Point => {
        const bounds = area.getBoundingClientRect();

        return {
            x: event.clientX - bounds.left,
            y: event.clientY - bounds.top,
        };
    };

    /**
     * Moves the view along with the pressed pointers: their middle pans, and with two the
     * change in their distance zooms.
     */
    const followPointers = (pointerId: number, position: Point) => {
        const before = [...activePointers.values()];

        activePointers.set(pointerId, position);

        const after = [...activePointers.values()];
        const spreadBefore = spread(before);
        const zoomFactor = spreadBefore ? spread(after) / spreadBefore : 1;

        moveView(midpoint(before), midpoint(after), zoomFactor);
    };

    // A pointer reads off the values where it is, while two fingers are zooming instead.
    const readoutXAt = (position: Point): number | null => {
        const frame = currentFrame();

        return frame && activePointers.size <= 1
            ? toPlotX(position.x, frame)
            : null;
    };

    area.addEventListener('pointerdown', (event) => {
        const isSecondaryButton =
            event.pointerType === 'mouse' && event.button !== 0;

        if (isSecondaryButton || (event.target as Element).closest('button')) {
            return;
        }

        const position = pointerPosition(event);

        activePointers.set(event.pointerId, position);
        area.setPointerCapture(event.pointerId);
        area.classList.add(DRAGGING_CLASS);
        readoutX = readoutXAt(position);
        scheduleDraw();
    });

    area.addEventListener('pointermove', (event) => {
        if (!view) return;

        const position = pointerPosition(event);

        if (activePointers.has(event.pointerId)) {
            followPointers(event.pointerId, position);
        }

        readoutX = readoutXAt(position);
        scheduleDraw();
    });

    const releasePointer = (event: PointerEvent) => {
        activePointers.delete(event.pointerId);

        if (!activePointers.size) area.classList.remove(DRAGGING_CLASS);
    };

    area.addEventListener('pointerup', releasePointer);
    area.addEventListener('pointercancel', releasePointer);

    // A finger lifting also leaves, so touch keeps its readout until the next tap.
    area.addEventListener('pointerleave', (event) => {
        if (event.pointerType === 'touch') return;

        readoutX = null;
        scheduleDraw();
    });

    area.addEventListener(
        'wheel',
        (event) => {
            event.preventDefault();

            const zoomPerPixel = event.ctrlKey
                ? PINCH_WHEEL_ZOOM_PER_PX
                : WHEEL_ZOOM_PER_PX;

            zoomAround(
                Math.exp(-wheelPixels(event, size()) * zoomPerPixel),
                pointerPosition(event),
            );
        },
        { passive: false },
    );

    area.addEventListener('keydown', (event) => {
        const { width, height } = size();
        const panX = width * KEY_PAN_SHARE;
        const panY = height * KEY_PAN_SHARE;

        switch (event.key) {
            case 'ArrowLeft':
                panBy({ x: panX, y: 0 });
                break;
            case 'ArrowRight':
                panBy({ x: -panX, y: 0 });
                break;
            case 'ArrowUp':
                panBy({ x: 0, y: panY });
                break;
            case 'ArrowDown':
                panBy({ x: 0, y: -panY });
                break;
            case '+':
            case '=':
                zoomCentered(ZOOM_STEP);
                break;
            case '-':
                zoomCentered(1 / ZOOM_STEP);
                break;
            case '0':
                resetView();
                break;
            default:
                return;
        }

        event.preventDefault();
    });

    plot.addEventListener('click', (event) => {
        const button = (event.target as Element).closest<HTMLElement>(
            '[data-math-plot-action]',
        );

        switch (button?.dataset.mathPlotAction) {
            case 'zoom-in':
                return zoomCentered(ZOOM_STEP);
            case 'zoom-out':
                return zoomCentered(1 / ZOOM_STEP);
            case 'reset':
                return resetView();
        }
    });

    renderLegend(legend, nodes);
    new ResizeObserver(scheduleDraw).observe(area);
}

/**
 * Centred on the origin with x from -10 to 10, or moved up or down to the functions when
 * none of them pass near the origin, as for x^2 + 100.
 */
function initialPlotView(functions: FunctionOfX[], size: PlotSize): PlotView {
    const pixelsPerUnit = size.width / (2 * INITIAL_HALF_WIDTH);
    const halfHeight = size.height / 2 / pixelsPerUnit;
    const values = sampleInitialValues(functions);
    const passesOrigin = values.some((y) => Math.abs(y) <= halfHeight);

    if (!values.length || passesOrigin) {
        return { centerX: 0, centerY: 0, pixelsPerUnit };
    }

    return { centerX: 0, centerY: median(values), pixelsPerUnit };
}

function sampleInitialValues(functions: FunctionOfX[]): number[] {
    const values: number[] = [];

    for (let sample = 0; sample < INITIAL_SAMPLES; sample++) {
        const x =
            -INITIAL_HALF_WIDTH +
            (2 * INITIAL_HALF_WIDTH * sample) / (INITIAL_SAMPLES - 1);

        for (const evaluate of functions) {
            const y = evaluate(x);

            if (Number.isFinite(y)) values.push(y);
        }
    }

    return values;
}

/**
 * The view zoomed by the factor and moved so the plot point under the anchor before ends up
 * under the anchor after. Pans, pinches and zooms around a point are all this one move.
 */
function movedPlotView(
    frame: PlotFrame,
    anchorBefore: Point,
    anchorAfter: Point,
    factor: number,
): PlotView {
    const anchorX = toPlotX(anchorBefore.x, frame);
    const anchorY = toPlotY(anchorBefore.y, frame);
    const pixelsPerUnit = clamp(
        frame.pixelsPerUnit * factor,
        MIN_PIXELS_PER_UNIT,
        MAX_PIXELS_PER_UNIT,
    );

    return {
        pixelsPerUnit,
        centerX: anchorX - (anchorAfter.x - frame.width / 2) / pixelsPerUnit,
        centerY: anchorY + (anchorAfter.y - frame.height / 2) / pixelsPerUnit,
    };
}

function wheelPixels(event: WheelEvent, size: PlotSize): number {
    switch (event.deltaMode) {
        case WheelEvent.DOM_DELTA_LINE:
            return event.deltaY * WHEEL_LINE_PX;
        case WheelEvent.DOM_DELTA_PAGE:
            return event.deltaY * size.height;
        default:
            return event.deltaY;
    }
}

function centerOf({ width, height }: PlotSize): Point {
    return { x: width / 2, y: height / 2 };
}

function midpoint(points: Point[]): Point {
    const total = points.reduce(
        (sum, point) => ({ x: sum.x + point.x, y: sum.y + point.y }),
        { x: 0, y: 0 },
    );

    return { x: total.x / points.length, y: total.y / points.length };
}

// The distance between the first two points, or 0 with fewer.
function spread(points: Point[]): number {
    const [first, second] = points;

    return first && second
        ? Math.hypot(first.x - second.x, first.y - second.y)
        : 0;
}

function median(values: number[]): number {
    const sorted = [...values].sort((first, second) => first - second);

    return sorted[Math.floor(sorted.length / 2)];
}
