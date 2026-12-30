/**
 * Tells math searches like "2 + 2", "15% of 200" or "plot sin x" apart from others, and
 * rewrites spelled-out math like "5 times 3" into an expression.
 */

import type { MathNode, OperatorNode } from './client/expression.ts';
import {
    DEGREE_SYMBOL,
    parseExpression,
    parseFunctionList,
    usesPlotVariable,
} from './client/expression.ts';

/**
 * What a math search asks for.
 */
export type MathQuery =
    | { kind: 'calculator' }
    | { kind: 'calculation'; expression: MathNode }
    | { kind: 'plot'; functions: MathNode[] };

const CALCULATOR_PATTERN = /^(?:calc|calculator)$/;
// "plot sin x", or a function written as "y = 2x + 1" or "f(x) = x^2".
const PLOT_PATTERN =
    /^(?:(?:plot|graph)(?: of)? (.+)|((?:y|f\s*\(\s*x\s*\))\s*=.+))$/;

const LEADING_FILLER_PATTERN =
    /^(?:(?:what(?:'s| is)|how much is|calculate|calc|compute|evaluate|solve|the value of)\s+)+/;
// Not "!", which is a factorial.
const TRAILING_FILLER_PATTERN = /[\s?=]+$|\s+(?:equals|is)$/;

// Applied in order, so longer phrases go before the words inside them.
const WORD_REPLACEMENTS: [RegExp, string][] = [
    [/\b(?:raised )?to the power of\b/g, '^'],
    [/\bsquared\b/g, '^2'],
    [/\bcubed\b/g, '^3'],
    [/\bsquare root of\b/g, 'sqrt '],
    [/\bcube root of\b/g, 'cbrt '],
    [/\bfactorial of (\S+)/g, '($1)!'],
    [/\b(?:multiplied by|times)\b/g, '*'],
    [/\b(?:divided by|over)\b/g, '/'],
    [/\bplus\b/g, '+'],
    [/\bminus\b/g, '-'],
    [/\bmodulo\b/g, 'mod'],
    [/\b(?:per ?cent|percent)\b/g, '%'],
    // "15% of 200" takes a share, while "200 + 10%" stays relative to 200.
    [/%\s*of\b/g, '% *'],
    [/(\d)\s*(?:degrees|degree|deg)\b/g, '$1°'],
    // "5 x 3" and "5x3" multiply, while "2x" stays the plot variable.
    [/(\d)\s*x\s*(?=\d)/g, '$1 * '],
];

/**
 * What the search asks to calculate or plot, or null when it isn't math.
 */
export function parseMathQuery(text: string): MathQuery | null {
    const normalized = normalizeMathText(text);

    if (CALCULATOR_PATTERN.test(normalized)) return { kind: 'calculator' };

    const plotMatch = PLOT_PATTERN.exec(normalized);

    if (plotMatch) return parseExplicitPlot(plotMatch[1] ?? plotMatch[2]);

    return parseBareExpression(normalized);
}

/**
 * The search as an expression, with filler like "what is" and words like "times" turned
 * into math.
 */
export function normalizeMathText(text: string): string {
    const trimmed = text
        .trim()
        .toLowerCase()
        .replaceAll('’', "'")
        .replace(/\s+/g, ' ')
        .replace(TRAILING_FILLER_PATTERN, '')
        .replace(LEADING_FILLER_PATTERN, '');

    return WORD_REPLACEMENTS.reduce(
        (replaced, [pattern, replacement]) =>
            replaced.replace(pattern, replacement),
        trimmed,
    )
        .replace(/\s+/g, ' ')
        .trim();
}

// Unreadable ones, like "graph theory", are likely not about math at all.
function parseExplicitPlot(text: string): MathQuery | null {
    const functions = parseFunctionList(text);

    return functions ? { kind: 'plot', functions } : null;
}

/**
 * A calculation, or a plot when it uses x, as long as it does some math. "2024" or "pi" on
 * their own are more likely searches for the number.
 */
function parseBareExpression(text: string): MathQuery | null {
    const expression = parseExpression(text);

    if (!expression) return parseBareFunctionList(text);

    if (!isCalculation(expression)) return null;

    return usesPlotVariable(expression)
        ? { kind: 'plot', functions: [expression] }
        : { kind: 'calculation', expression };
}

/**
 * A plot of several functions like "sin(x), cos(x)" without "plot" in front. Every one has to
 * use x, so a list of numbers like "1, 2" isn't taken for one.
 */
function parseBareFunctionList(text: string): MathQuery | null {
    const functions = parseFunctionList(text);

    if (!functions || functions.length < 2) return null;

    const isPlot =
        functions.every(usesPlotVariable) && functions.some(isCalculation);

    return isPlot ? { kind: 'plot', functions } : null;
}

/**
 * Whether the expression does math, rather than only naming a number or a constant. A number
 * times a symbol, like "2pi", counts, while a bare angle like "30 degrees" doesn't.
 */
function isCalculation(node: MathNode): boolean {
    switch (node.type) {
        case 'ParenthesisNode':
            return isCalculation(node.content);
        case 'FunctionNode':
            return true;
        case 'OperatorNode':
            return isCalculatingOperator(node);
        default:
            return false;
    }
}

function isCalculatingOperator(node: OperatorNode): boolean {
    const [left, right] = node.args;

    if (node.fn === 'unaryMinus' || node.fn === 'unaryPlus') {
        return isCalculation(left);
    }

    if (!node.implicit) return true;

    // "30°" is read as 30 times deg.
    if (right.type === 'SymbolNode' && right.name === DEGREE_SYMBOL) {
        return isCalculation(left);
    }

    return (
        left.type === 'ConstantNode' ||
        isCalculation(left) ||
        isCalculation(right)
    );
}
