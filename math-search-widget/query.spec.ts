import { describe, expect, it } from 'vitest';
import { formatExpression } from './client/expression.js';
import { normalizeMathText, parseMathQuery } from './query.js';

function calculationText(text: string): string | null {
    const query = parseMathQuery(text);

    return query?.kind === 'calculation'
        ? formatExpression(query.expression)
        : null;
}

function plottedText(text: string): string | null {
    const query = parseMathQuery(text);

    return query?.kind === 'plot'
        ? query.functions.map(formatExpression).join(', ')
        : null;
}

describe('normalizeMathText', () => {
    it('drops filler around the expression', () => {
        expect(normalizeMathText('What is 2 + 2?')).toBe('2 + 2');
        expect(normalizeMathText('calculate 5 * 3 =')).toBe('5 * 3');
        expect(normalizeMathText('2+2 equals')).toBe('2+2');
    });

    it('turns words into operators', () => {
        expect(normalizeMathText('5 times 3')).toBe('5 * 3');
        expect(normalizeMathText('10 divided by 4')).toBe('10 / 4');
        expect(normalizeMathText('2 to the power of 8')).toBe('2 ^ 8');
        expect(normalizeMathText('square root of 16')).toBe('sqrt 16');
        expect(normalizeMathText('7 squared')).toBe('7 ^2');
        expect(normalizeMathText('factorial of 5')).toBe('(5)!');
    });

    it('reads percentages, degrees and x as times', () => {
        expect(normalizeMathText('15 percent of 200')).toBe('15 % * 200');
        expect(normalizeMathText('sin 30 degrees')).toBe('sin 30°');
        expect(normalizeMathText('5 x 3')).toBe('5 * 3');
        expect(normalizeMathText('2x + 1')).toBe('2x + 1');
    });
});

describe('parseMathQuery', () => {
    it('finds calculations', () => {
        expect(calculationText('2+2')).toBe('2 + 2');
        expect(calculationText('what is 5 times 3')).toBe('5 × 3');
        expect(calculationText('15% of 200')).toBe('15% × 200');
        expect(calculationText('sqrt 16')).toBe('√(16)');
        expect(calculationText('2pi')).toBe('2π');
        expect(calculationText('5!')).toBe('5!');
        expect(calculationText('sin 30 degrees')).toBe('sin(30°)');
        expect(calculationText('1,000 + 1')).toBe('1000 + 1');
    });

    it('opens an empty calculator', () => {
        expect(parseMathQuery('calculator')).toEqual({ kind: 'calculator' });
        expect(parseMathQuery('Calc')).toEqual({ kind: 'calculator' });
    });

    it('finds plots, with or without a keyword', () => {
        expect(plottedText('plot sin x')).toBe('sin(x)');
        expect(plottedText('graph of x^2, 2x')).toBe('x^2, 2x');
        expect(plottedText('plot sin x and cos x')).toBe('sin(x), cos(x)');
        expect(plottedText('y = 2x + 1')).toBe('2x + 1');
        expect(plottedText('f(x) = x^2')).toBe('x^2');
        expect(plottedText('x^2 - 1')).toBe('x^2 − 1');
        expect(plottedText('sin(x),cos(x)')).toBe('sin(x), cos(x)');
        expect(plottedText('sin x and x^2')).toBe('sin(x), x^2');
    });

    it('ignores searches that aren’t math', () => {
        for (const text of [
            '2024',
            '-5',
            'pi',
            'x',
            'pie',
            'exe',
            'hello world',
            'covid-19',
            'y = hello',
            'plotting tips',
            'graph theory',
            'plot twist',
            'plot x^',
            '1, 2',
            'x, x',
            '30 degrees',
        ]) {
            expect(parseMathQuery(text)).toBeNull();
        }
    });
});
