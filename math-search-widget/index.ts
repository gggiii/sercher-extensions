/**
 * Math widget above the results: a keypad calculator starting from the answer for searches
 * like "2 + 2" or "15% of 200", and a function plot for ones like "plot sin x".
 */

import { Eta } from 'eta';
import type { SearchQuery, SearchWidgetExtension } from '../vendor-types.js';
import type { MathNode } from './client/expression.ts';
import {
    evaluateExpression,
    formatExpression,
    formatNumber,
} from './client/expression.ts';
import { parseMathQuery } from './query.ts';

const eta = new Eta({ views: `${import.meta.dirname}/views`, cache: true });

export default {
    type: 'search-widget',
    id: 'math',
    name: 'Math',
    render,
} satisfies SearchWidgetExtension;

function render(query: SearchQuery): Promise<string> {
    return Promise.resolve(renderMathQuery(query.text));
}

/**
 * The widget for a search, or an empty string when the search isn't math.
 */
function renderMathQuery(text: string): string {
    const mathQuery = parseMathQuery(text);

    switch (mathQuery?.kind) {
        case 'calculator':
            return renderEmptyCalculator();
        case 'calculation':
            return renderCalculator(mathQuery.expression);
        case 'plot':
            return renderPlot(mathQuery.functions);
        default:
            return '';
    }
}

function renderEmptyCalculator(): string {
    return eta.render('calculator', { history: '', value: '', answer: '' });
}

/**
 * The calculator, starting from the expression's answer. A calculation without an answer,
 * like 1/0, shows nothing.
 */
function renderCalculator(expression: MathNode): string {
    const answer = evaluateExpression(expression, { angleUnit: 'rad' });

    if (!Number.isFinite(answer)) return '';

    const formattedExpression = formatExpression(expression);

    return eta.render('calculator', {
        history: `${formattedExpression} =`,
        expression: formattedExpression,
        value: formatNumber(answer),
        answer,
    });
}

/**
 * The plot of the functions. They go to the browser as text, which client/plot.ts parses again.
 */
function renderPlot(functions: MathNode[]): string {
    return eta.render('plot', {
        functions: functions.map(formatExpression).join(', '),
    });
}
