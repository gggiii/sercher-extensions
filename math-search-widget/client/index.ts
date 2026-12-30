/**
 * Browser side of the math widget: the keypad calculator and the function plot. Both read
 * expressions with expression.ts, which the server shares, and are styled by style.css.
 */

import type { WidgetClient } from '../../vendor-types.js';
import { mountCalculator } from './calculator.js';
import { mountPlot } from './plot.js';

const mount: WidgetClient = (element) => {
    const calculator = element.querySelector<HTMLElement>(
        '[data-math-calculator]',
    );
    const plot = element.querySelector<HTMLElement>('[data-math-plot]');

    if (calculator) mountCalculator(calculator);
    if (plot) mountPlot(plot);
};

export default mount;
