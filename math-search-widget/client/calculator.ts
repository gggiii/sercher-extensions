/**
 * The keypad calculator. The display's input stays editable by hand, and the history line
 * above it puts the last calculation back when clicked.
 */

import type { AngleUnit } from './expression.js';
import {
    evaluateExpression,
    formatExpression,
    formatNumber,
    parseExpression,
} from './expression.js';

const KEY_SELECTOR = '[data-math-key]';
const ACTION_SELECTOR = '[data-math-action]';
const ANGLE_KEY_SELECTOR = '[data-math-action="angle"]';
const INVERSE_KEY_SELECTOR = '[data-math-action="inverse"]';
const INVERSE_LABEL_SELECTOR = '[data-math-inverse-label]';
const ERROR_TEXT = 'Error';
// After a result these carry on from it, as in "= then × 2". Anything else starts afresh.
const CONTINUING_KEYS = new Set(['+', '−', '×', '÷', '^', '!', '%', '²']);

export function mountCalculator(calculator: HTMLElement) {
    const history = calculator.querySelector<HTMLButtonElement>(
        '[data-math-history]',
    );
    const input =
        calculator.querySelector<HTMLInputElement>('[data-math-input]');

    if (!history || !input) return;

    prepareInput(input);

    let angleUnit: AngleUnit = 'rad';
    let isInverse = false;
    let answer = Number(calculator.dataset.mathAnswer || 0);
    let lastExpression = calculator.dataset.mathExpression ?? '';
    let showsResult = input.value !== '';

    const insertText = (text: string) => {
        const startsAfresh =
            input.value === ERROR_TEXT || !CONTINUING_KEYS.has(text);

        if (showsResult && startsAfresh) input.value = '';

        if (showsResult) {
            input.setSelectionRange(input.value.length, input.value.length);
        }

        input.setRangeText(
            text,
            input.selectionStart ?? input.value.length,
            input.selectionEnd ?? input.value.length,
            'end',
        );
        showsResult = false;
    };

    const calculate = () => {
        const node = parseExpression(input.value);

        if (!node || showsResult) return;

        const value = evaluateExpression(node, { angleUnit, answer });

        lastExpression = input.value;
        history.textContent = `${formatExpression(node)} =`;
        showsResult = true;

        if (!Number.isFinite(value)) {
            input.value = ERROR_TEXT;

            return;
        }

        answer = value;
        input.value = formatNumber(value);
    };

    const clear = () => {
        input.value = '';
        history.textContent = '';
        showsResult = false;
    };

    const restoreLastExpression = () => {
        if (!lastExpression) return;

        input.value = lastExpression;
        showsResult = false;
    };

    const keysMatching = (selector: string) =>
        calculator.querySelectorAll<HTMLElement>(selector);

    const showModes = () => {
        for (const key of keysMatching(ANGLE_KEY_SELECTOR)) {
            key.setAttribute(
                'aria-pressed',
                String(key.dataset.mathAngle === angleUnit),
            );
        }

        for (const key of keysMatching(INVERSE_KEY_SELECTOR)) {
            key.setAttribute('aria-pressed', String(isInverse));
        }

        for (const key of keysMatching(INVERSE_LABEL_SELECTOR)) {
            showKeyLabel(key, isInverse);
        }
    };

    const runAction = (action: string, key: HTMLElement) => {
        switch (action) {
            case 'equals':
                return calculate();
            case 'clear':
                return clear();
            case 'angle':
                angleUnit = key.dataset.mathAngle === 'deg' ? 'deg' : 'rad';

                return showModes();
            case 'inverse':
                isInverse = !isInverse;

                return showModes();
        }
    };

    calculator.addEventListener('click', (event) => {
        const target = event.target as Element;
        const key = target.closest<HTMLElement>(KEY_SELECTOR);
        const actionKey = target.closest<HTMLElement>(ACTION_SELECTOR);

        if (key) insertText(keyText(key, isInverse));

        if (actionKey) runAction(actionKey.dataset.mathAction ?? '', actionKey);
    });

    history.addEventListener('click', restoreLastExpression);

    input.addEventListener('input', () => {
        showsResult = false;
    });

    input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') calculate();
        if (event.key === 'Escape') clear();
    });

    showModes();
}

/**
 * Fills in the value the server rendered and turns off typing aids, which the sanitizer
 * strips from the markup and which only get in the way of math.
 */
function prepareInput(input: HTMLInputElement) {
    input.value = input.dataset.mathValue ?? '';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.setAttribute('autocapitalize', 'off');
}

/**
 * The text a key types, which for some keys changes while Inv is on, like sin( to sin⁻¹(.
 */
function keyText(key: HTMLElement, isInverse: boolean): string {
    const inverseText = isInverse ? key.dataset.mathInverseKey : undefined;

    return inverseText ?? key.dataset.mathKey ?? '';
}

/**
 * Swaps a key between its own label and its inverse one, like sin and sin⁻¹. The markup only
 * holds the normal label, as the sanitizer drops hidden alternatives.
 */
function showKeyLabel(key: HTMLElement, isInverse: boolean) {
    key.dataset.mathNormalLabel ??= key.textContent ?? '';
    key.textContent = isInverse
        ? (key.dataset.mathInverseLabel ?? '')
        : key.dataset.mathNormalLabel;
}
