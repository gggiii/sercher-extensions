/**
 * Math expressions for the calculator and the plot: read and evaluated by the vendored math.js,
 * printed the way people write them.
 *
 * - index.ts and query.ts on the server import this too, so it imports nothing but math.js and
 *   never touches the DOM.
 * - Only numbers, a few constants and plain numeric functions are read. The rest of math.js, like
 *   matrices or ranges, could build something huge from one search, and the widget only shows
 *   numbers anyway.
 */

import type {
    CompiledExpression,
    MathNode,
    OperatorNode,
    ToStringOptions,
} from './math.js';
import { format, parse } from './math.js';

export type { MathNode, OperatorNode } from './math.js';

export type AngleUnit = 'rad' | 'deg';

/**
 * What an expression is evaluated with. x and the previous answer are only known when given.
 */
export interface EvaluationScope {
    angleUnit: AngleUnit;
    x?: number;
    answer?: number;
}

// A plotted function, from x to its value, NaN where it has none.
export type FunctionOfX = (x: number) => number;

const MAX_EXPRESSION_LENGTH = 200;
const MAX_PLOTTED_FUNCTIONS = 5;
const SIGNIFICANT_DIGITS = 12;
// Outside these powers of ten, numbers print in E notation, like 1.5E19.
const LOWEST_PLAIN_EXPONENT = -7;
const HIGHEST_PLAIN_EXPONENT = 15;
// sin(π) comes out as 1.2e-16 rather than 0, which a calculator shouldn't show.
const TRIG_NOISE = 1e-15;

const PLOT_VARIABLE = 'x';
const ANSWER_SYMBOL = 'Ans';
// "30°" is read as 30 times deg. deg is a number in the scope rather than math.js's unit, so it
// follows the angle unit: π/180 in Rad mode, 1 in Deg mode.
export const DEGREE_SYMBOL = 'deg';

const VALUE_SYMBOLS = new Set([
    'pi',
    'e',
    PLOT_VARIABLE,
    ANSWER_SYMBOL,
    DEGREE_SYMBOL,
]);

const ANGLE_FUNCTIONS = {
    rad: angleFunctions('rad'),
    deg: angleFunctions('deg'),
};

// In the scope they win over math.js's own, so log is base 10 as on calculators.
const LOGARITHMS = { ln: Math.log, log: Math.log10 };

// Lowercase, as the text is lowercased before it's read.
const FUNCTION_NAMES = new Set([
    ...Object.keys(ANGLE_FUNCTIONS.rad),
    ...Object.keys(LOGARITHMS),
    'sinh',
    'cosh',
    'tanh',
    'sqrt',
    'cbrt',
    'exp',
    'log2',
    'log10',
    'abs',
    'sign',
    'floor',
    'ceil',
    'round',
    'min',
    'max',
    'gcd',
    'lcm',
]);

// The math.js functions behind + - * / ^ mod ! and a leading minus or plus.
const OPERATOR_FUNCTIONS = new Set([
    'add',
    'subtract',
    'multiply',
    'divide',
    'pow',
    'mod',
    'factorial',
    'unaryMinus',
    'unaryPlus',
]);

// Written forms that map onto math.js syntax.
const SYMBOL_REPLACEMENTS: [RegExp, string][] = [
    [/(sin|cos|tan)⁻¹/g, 'a$1'],
    [/\barc(sin|cos|tan)\b/g, 'a$1'],
    [/[×⋅·]/g, '*'],
    [/\*\*/g, '^'],
    [/÷/g, '/'],
    [/[−–—]/g, '-'],
    [/π/g, ' pi '],
    [/√/g, ' sqrt '],
    [/²/g, '^2'],
    [/³/g, '^3'],
    [/[°º]/g, ` ${DEGREE_SYMBOL} `],
    [/\bans\b/g, ANSWER_SYMBOL],
    // Thousands separators, as in "1,000,000". Other commas separate plotted functions.
    [/(\d),(?=\d{3}(?!\d))/g, '$1'],
];

// "sqrt 16" or "sin x^2", a function and its argument without brackets, which math.js would read
// as the function times the argument.
const BARE_ARGUMENT_PATTERN = new RegExp(
    String.raw`\b(${[...FUNCTION_NAMES].join('|')})\s+([\d.]+[a-z]*|[a-z]+)(\^(?:[\d.]+|[a-z]+))?(\s*${DEGREE_SYMBOL}\b)?`,
    'gi',
);

// A plotted function may be written as "y = 2x + 1" or "f(x) = x^2".
const FUNCTION_DEFINITION_PREFIX_PATTERN = /^\s*(?:y|f\s*\(\s*x\s*\))\s*=/i;

const SYMBOL_DISPLAY_NAMES: Record<string, string> = {
    pi: 'π',
    deg: '°',
    sqrt: '√',
    asin: 'sin⁻¹',
    acos: 'cos⁻¹',
    atan: 'tan⁻¹',
};

const OPERATOR_DISPLAY_SYMBOLS: Record<string, string> = {
    '*': '×',
    '/': '÷',
    '-': '−',
};

const SUPERSCRIPT_DIGITS: Record<string, string> = {
    '-': '⁻',
    '0': '⁰',
    '1': '¹',
    '2': '²',
    '3': '³',
    '4': '⁴',
    '5': '⁵',
    '6': '⁶',
    '7': '⁷',
    '8': '⁸',
    '9': '⁹',
};

/**
 * The expression as a tree, or null when it isn't one this widget reads. A missing closing
 * bracket at the end is added, as calculators do.
 */
export function parseExpression(text: string): MathNode | null {
    if (text.length > MAX_EXPRESSION_LENGTH) return null;

    try {
        const node = parse(toMathJsSyntax(text));

        return usesOnlySupportedParts(node) ? node : null;
    } catch {
        return null;
    }
}

/**
 * The expression's value, NaN when it has none, such as for sqrt(-1) or an unknown x.
 */
export function evaluateExpression(
    node: MathNode,
    scope: EvaluationScope,
): number {
    return evaluateCompiled(node.compile(), scope);
}

/**
 * The expression as a function of x, compiled once, as a plot evaluates it at every pixel.
 */
export function compileFunctionOfX(node: MathNode): FunctionOfX {
    const compiled = node.compile();

    return (x) => evaluateCompiled(compiled, { angleUnit: 'rad', x });
}

/**
 * The expression as people write it, with × and ÷, and the brackets that were typed.
 */
export function formatExpression(node: MathNode): string {
    return node.toString({
        parenthesis: 'keep',
        implicit: 'hide',
        handler: formatPart,
    });
}

/**
 * The number rounded to hide float noise, so 0.1 + 0.2 shows 0.3. Very large and very small
 * ones use E notation, like 1.5E19, which the parser reads back.
 */
export function formatNumber(value: number): string {
    if (!Number.isFinite(value)) return String(value);

    return toPlainOrENotation(Number(value.toPrecision(SIGNIFICANT_DIGITS)));
}

/**
 * The number for reading rather than editing, with powers of ten as 1.5 × 10¹⁹.
 */
export function formatNumberForDisplay(value: number): string {
    return formatNumber(value).replace(
        /E(-?\d+)$/,
        (_, exponent: string) =>
            ` × 10${[...exponent].map((digit) => SUPERSCRIPT_DIGITS[digit]).join('')}`,
    );
}

/**
 * Functions of x to plot, from text like "sin(x), cos(x)" or "y = 2x + 1". Null when any of
 * them isn't one, or there are too many.
 */
export function parseFunctionList(text: string): MathNode[] | null {
    const parts = splitFunctionList(text);

    if (!parts.length || parts.length > MAX_PLOTTED_FUNCTIONS) return null;

    const functions = parts.map((part) =>
        parseExpression(part.replace(FUNCTION_DEFINITION_PREFIX_PATTERN, '')),
    );

    return functions.every(isPlottable) ? functions : null;
}

/**
 * Whether the expression uses x anywhere.
 */
export function usesPlotVariable(node: MathNode): boolean {
    return usesSymbol(node, PLOT_VARIABLE);
}

function isPlottable(node: MathNode | null): node is MathNode {
    return node !== null && !usesSymbol(node, ANSWER_SYMBOL);
}

function usesSymbol(node: MathNode, name: string): boolean {
    return (
        node.filter((part) => part.type === 'SymbolNode' && part.name === name)
            .length > 0
    );
}

/**
 * Splits on commas, semicolons and "and" outside brackets. A thousands separator, as in
 * "1,000", stays, as toMathJsSyntax reads it.
 */
function splitFunctionList(text: string): string[] {
    const separated = text.replace(/\s+and\s+|;/gi, ',');
    const parts: string[] = [];
    let depth = 0;
    let partStart = 0;

    for (let index = 0; index < separated.length; index++) {
        const character = separated[index];

        if (character === '(') depth++;
        if (character === ')') depth--;
        if (character !== ',' || depth !== 0) continue;

        if (isThousandsSeparator(separated, index)) continue;

        parts.push(separated.slice(partStart, index));
        partStart = index + 1;
    }

    parts.push(separated.slice(partStart));

    return parts.map((part) => part.trim()).filter(Boolean);
}

function isThousandsSeparator(text: string, commaIndex: number): boolean {
    return (
        /\d/.test(text[commaIndex - 1] ?? '') &&
        /^\d{3}(?!\d)/.test(text.slice(commaIndex + 1))
    );
}

// Reading

function toMathJsSyntax(text: string): string {
    const replaced = SYMBOL_REPLACEMENTS.reduce(
        (result, [pattern, replacement]) =>
            result.replace(pattern, replacement),
        text.toLowerCase(),
    );

    return closeOpenBrackets(
        replaced.replace(BARE_ARGUMENT_PATTERN, '$1($2$3$4)'),
    );
}

function closeOpenBrackets(text: string): string {
    const openCount = text.split('(').length - text.split(')').length;

    return openCount > 0 ? text + ')'.repeat(openCount) : text;
}

function usesOnlySupportedParts(node: MathNode): boolean {
    return (
        node.filter((part, path) => !isSupportedPart(part, path)).length === 0
    );
}

// A function's name is checked with its call, so here it's only a symbol when used as a value.
function isSupportedPart(node: MathNode, path: string | null): boolean {
    switch (node.type) {
        case 'ConstantNode':
            return typeof node.value === 'number';
        case 'SymbolNode':
            return path === 'fn' || VALUE_SYMBOLS.has(node.name);
        case 'FunctionNode':
            return (
                node.fn.type === 'SymbolNode' &&
                FUNCTION_NAMES.has(node.fn.name)
            );
        case 'OperatorNode':
            return OPERATOR_FUNCTIONS.has(node.fn);
        case 'ParenthesisNode':
            return true;
        default:
            return false;
    }
}

// Evaluating

function evaluateCompiled(
    compiled: CompiledExpression,
    scope: EvaluationScope,
): number {
    try {
        const value = compiled.evaluate(toMathJsScope(scope));

        return typeof value === 'number' ? value : NaN;
    } catch {
        return NaN;
    }
}

function toMathJsScope({
    angleUnit,
    x,
    answer,
}: EvaluationScope): Record<string, unknown> {
    return {
        ...ANGLE_FUNCTIONS[angleUnit],
        ...LOGARITHMS,
        [DEGREE_SYMBOL]: angleUnit === 'deg' ? 1 : Math.PI / 180,
        [ANSWER_SYMBOL]: answer ?? 0,
        ...(x === undefined ? {} : { [PLOT_VARIABLE]: x }),
    };
}

/**
 * Trig that takes and gives angles in the unit, without float noise around 0.
 */
function angleFunctions(angleUnit: AngleUnit) {
    const toRadians = (value: number) =>
        angleUnit === 'deg' ? (value * Math.PI) / 180 : value;
    const fromRadians = (value: number) =>
        angleUnit === 'deg' ? (value * 180) / Math.PI : value;
    const sin = (value: number) => withoutTrigNoise(Math.sin(toRadians(value)));
    const cos = (value: number) => withoutTrigNoise(Math.cos(toRadians(value)));

    return {
        sin,
        cos,
        // Built from sin and cos, so tan(90°) divides by a clean 0 and has no value.
        tan: (value: number) => sin(value) / cos(value),
        asin: (value: number) => fromRadians(Math.asin(value)),
        acos: (value: number) => fromRadians(Math.acos(value)),
        atan: (value: number) => fromRadians(Math.atan(value)),
    };
}

function withoutTrigNoise(value: number): number {
    return Math.abs(value) < TRIG_NOISE ? 0 : value;
}

// Printing

/**
 * Prints the parts that read differently from math.js's own output. Undefined leaves the part to
 * math.js, which prints its children through here again.
 */
function formatPart(
    node: MathNode,
    options: ToStringOptions,
): string | undefined {
    switch (node.type) {
        case 'ConstantNode':
            // Not rounded like a result, so the expression shows what was entered.
            return typeof node.value === 'number'
                ? toPlainOrENotation(node.value)
                : undefined;
        case 'SymbolNode':
            return SYMBOL_DISPLAY_NAMES[node.name];
        case 'OperatorNode':
            return formatOperator(node, options);
        default:
            return undefined;
    }
}

function formatOperator(
    node: OperatorNode,
    options: ToStringOptions,
): string | undefined {
    const [left, right] = node.args;

    if (node.isPercentage) return `${left.toString(options)}%`;

    // A leading minus and a factorial print fine as they are.
    if (!right) return undefined;

    if (node.implicit) return formatImplicitProduct(node, options);

    // math.js reads "200 + 10%" as 200 + 200 × 10%, which prints back as typed.
    const shown = isRelativePercent(node) ? percentOf(right) : right;
    const leftText = left.toString(options);
    const rightText = shown.toString(options);

    if (node.fn === 'pow') return `${leftText}^${rightText}`;

    return `${leftText} ${OPERATOR_DISPLAY_SYMBOLS[node.op] ?? node.op} ${rightText}`;
}

/**
 * "2x" and "2π" stay together, while "2 sin(x)" and "e x" keep their space, so they read back
 * the same rather than as one name like "ex".
 */
function formatImplicitProduct(
    node: OperatorNode,
    options: ToStringOptions,
): string {
    const [leftText, rightText] = node.args.map((arg) => arg.toString(options));
    const needsSpace =
        node.args[1].type === 'FunctionNode' ||
        (/[a-z]$/i.test(leftText) && /^[a-z\d]/i.test(rightText));

    return `${leftText}${needsSpace ? ' ' : ''}${rightText}`;
}

function isRelativePercent(node: OperatorNode): boolean {
    const [left, right] = node.args;

    return (
        right.type === 'OperatorNode' &&
        right.fn === 'multiply' &&
        right.args[0] === left &&
        right.args[1].type === 'OperatorNode' &&
        right.args[1].isPercentage
    );
}

function percentOf(product: MathNode): MathNode {
    return product.type === 'OperatorNode' ? product.args[1] : product;
}

function toPlainOrENotation(value: number): string {
    return format(value, {
        lowerExp: LOWEST_PLAIN_EXPONENT,
        upperExp: HIGHEST_PLAIN_EXPONENT,
    }).replace(/e\+?/, 'E');
}
