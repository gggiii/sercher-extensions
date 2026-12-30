import { describe, expect, it } from 'vitest';
import type { AngleUnit } from './expression.js';
import {
    evaluateExpression,
    formatExpression,
    formatNumber,
    formatNumberForDisplay,
    parseExpression,
    parseFunctionList,
} from './expression.js';

function calculate(text: string, angleUnit: AngleUnit = 'rad'): number {
    const node = parseExpression(text);

    if (!node) throw new Error(`Couldn't parse ${text}`);

    return evaluateExpression(node, { angleUnit, answer: 42 });
}

function reformat(text: string): string {
    const node = parseExpression(text);

    return node ? formatExpression(node) : '';
}

describe('parseExpression and evaluateExpression', () => {
    it('follows operator precedence', () => {
        expect(calculate('2 + 3 * 4')).toBe(14);
        expect(calculate('(2 + 3) * 4')).toBe(20);
        expect(calculate('10 - 4 - 3')).toBe(3);
        expect(calculate('2^3^2')).toBe(512);
        expect(calculate('-2^2')).toBe(-4);
        expect(calculate('2^-1')).toBe(0.5);
    });

    it('reads calculator symbols', () => {
        expect(calculate('6 × 7 ÷ 2')).toBe(21);
        expect(calculate('10 − 4')).toBe(6);
        expect(calculate('√16')).toBe(4);
        expect(calculate('3²')).toBe(9);
        expect(calculate('2π')).toBeCloseTo(2 * Math.PI);
        expect(calculate('sin⁻¹(1)')).toBeCloseTo(Math.PI / 2);
    });

    it('multiplies implicitly', () => {
        expect(calculate('2(3 + 4)')).toBe(14);
        expect(calculate('(1 + 1)(2 + 2)')).toBe(8);
        expect(calculate('2pi')).toBeCloseTo(2 * Math.PI);
    });

    it('calls functions with or without brackets', () => {
        expect(calculate('sqrt(16)')).toBe(4);
        expect(calculate('sqrt 16')).toBe(4);
        expect(calculate('sin x^2', 'rad')).toBeNaN();
        expect(calculate('2 sqrt 9 + 1')).toBe(7);
        expect(calculate('log(1000)')).toBe(3);
        expect(calculate('ln(e)')).toBe(1);
        expect(calculate('sin(pi)')).toBe(0);
    });

    it('takes angles in the chosen unit', () => {
        expect(calculate('sin(30)', 'deg')).toBeCloseTo(0.5);
        expect(calculate('asin(1)', 'deg')).toBeCloseTo(90);
        expect(calculate('sin(30°)')).toBeCloseTo(0.5);
        expect(calculate('sin(30°)', 'deg')).toBeCloseTo(0.5);
    });

    // math.js reads the first % as modulo, so "50% + 50%" gives 0 rather than 1.
    it.todo('adds two percentages as shares');

    it('handles factorials, modulo and percentages', () => {
        expect(calculate('5!')).toBe(120);
        expect(calculate('2.5!')).toBeCloseTo(3.3234);
        expect(calculate('10 mod 3')).toBe(1);
        expect(calculate('-1 mod 3')).toBe(2);
        expect(calculate('15% * 200')).toBe(30);
        expect(calculate('200 + 10%')).toBe(220);
        expect(calculate('200 - 10%')).toBe(180);
    });

    it('has no value for tan at a right angle', () => {
        expect(Number.isFinite(calculate('tan(90)', 'deg'))).toBe(false);
        expect(Number.isFinite(calculate('tan(90°)'))).toBe(false);
        expect(calculate('tan(45)', 'deg')).toBeCloseTo(1);
    });

    it('reads thousands separators', () => {
        expect(calculate('1,000,000 * 2')).toBe(2_000_000);
        expect(parseExpression('1,5')).toBeNull();
    });

    it('uses the previous answer and E notation', () => {
        expect(calculate('Ans + 1')).toBe(43);
        expect(calculate('2E3')).toBe(2000);
        expect(calculate('1.5E-2')).toBe(0.015);
    });

    it('closes brackets left open at the end', () => {
        expect(calculate('sqrt(16')).toBe(4);
        expect(calculate('2 * (3 + 4')).toBe(14);
    });

    it('gives NaN or infinity for undefined results', () => {
        expect(calculate('1 / 0')).toBe(Infinity);
        expect(calculate('sqrt(-1)')).toBeNaN();
        expect(calculate('x + 1')).toBeNaN();
    });

    it('rejects what isn’t an expression', () => {
        expect(parseExpression('')).toBeNull();
        expect(parseExpression('hello world')).toBeNull();
        expect(parseExpression('2 +')).toBeNull();
        expect(parseExpression('(2 + 3))')).toBeNull();
        expect(parseExpression('2 3')).toBeNull();
        expect(parseExpression('2'.repeat(201))).toBeNull();
    });

    it('rejects math.js syntax beyond plain numbers', () => {
        expect(parseExpression('pie')).toBeNull();
        expect(parseExpression('[1, 2]')).toBeNull();
        expect(parseExpression('range(1, 1e9)')).toBeNull();
        expect(parseExpression('5 cm')).toBeNull();
        expect(parseExpression('a = 2')).toBeNull();
        expect(parseExpression('1 < 2')).toBeNull();
    });
});

describe('formatExpression', () => {
    it('prints with spaces and calculator symbols', () => {
        expect(reformat('2+2')).toBe('2 + 2');
        expect(reformat('6*7/2-1')).toBe('6 × 7 ÷ 2 − 1');
        expect(reformat('sqrt(2)*pi')).toBe('√(2) × π');
    });

    it('keeps the brackets that were typed', () => {
        expect(reformat('(2 + 3) * 4')).toBe('(2 + 3) × 4');
        expect(reformat('2 + (3 * 4)')).toBe('2 + (3 × 4)');
        expect(reformat('10 - (4 - 3)')).toBe('10 − (4 − 3)');
        expect(reformat('(-2)^2')).toBe('(-2)^2');
        expect(reformat('2^-1')).toBe('2^-1');
    });

    it('prints percentages, degrees and inverse functions as typed', () => {
        expect(reformat('15% * 200')).toBe('15% × 200');
        expect(reformat('200 + 10%')).toBe('200 + 10%');
        expect(reformat('sin(30°)')).toBe('sin(30°)');
        expect(reformat('sin⁻¹(1)')).toBe('sin⁻¹(1)');
    });

    it('shows typed numbers as typed, not rounded', () => {
        expect(reformat('123456789012345 + 1')).toBe('123456789012345 + 1');
        expect(reformat('2E20 * 3')).toBe('2E20 × 3');
    });

    it('keeps the brackets an implicit product needs', () => {
        expect(reformat('2(x mod 3)')).toBe('2(x mod 3)');
        expect(reformat('2(x / 3)')).toBe('2(x ÷ 3)');
    });

    it('keeps implicit products short', () => {
        expect(reformat('2x + 1')).toBe('2x + 1');
        expect(reformat('2 sin(x)')).toBe('2 sin(x)');
        expect(reformat('e x')).toBe('e x');
    });

    it('prints what it parses back the same', () => {
        for (const text of [
            '2 + 3 × 4',
            '(2 + 3)^2',
            '-x^2 + 1',
            '√(16) ÷ 2',
            '2 sin(x) + 15%',
            'sin(30°) + 200 − 10%',
        ]) {
            expect(reformat(reformat(text))).toBe(reformat(text));
        }
    });
});

describe('formatNumber', () => {
    it('hides float noise', () => {
        expect(formatNumber(0.1 + 0.2)).toBe('0.3');
    });

    it('uses E notation for very large and small numbers', () => {
        expect(formatNumber(1.5e19)).toBe('1.5E19');
        expect(formatNumber(1e-8)).toBe('1E-8');
        expect(formatNumberForDisplay(1.5e19)).toBe('1.5 × 10¹⁹');
        expect(formatNumberForDisplay(2.5e-9)).toBe('2.5 × 10⁻⁹');
    });
});

describe('parseFunctionList', () => {
    it('splits on commas and "and" outside brackets', () => {
        expect(parseFunctionList('sin(x), cos(x)')).toHaveLength(2);
        expect(parseFunctionList('sin x and x^2')).toHaveLength(2);
        expect(parseFunctionList('log(x)')).toHaveLength(1);
        expect(parseFunctionList('x + 1,000, x')).toHaveLength(2);
    });

    it('drops a leading y = or f(x) =', () => {
        expect(parseFunctionList('y = 2x + 1')).toHaveLength(1);
        expect(parseFunctionList('f(x) = x^2')).toHaveLength(1);
    });

    it('rejects text that isn’t a list of functions', () => {
        expect(parseFunctionList('')).toBeNull();
        expect(parseFunctionList('sin(x), hello')).toBeNull();
        expect(parseFunctionList('ans * x')).toBeNull();
        expect(parseFunctionList('x, x, x, x, x, x')).toBeNull();
    });
});
