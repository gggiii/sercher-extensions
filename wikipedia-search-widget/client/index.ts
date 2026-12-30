/**
 * Browser side of the Wikipedia panel: a button to show the whole summary when it's cut off.
 */

import type { WidgetClient } from '../../vendor-types.js';

const EXPANDED_CLASS = 'is-expanded';
const SHOW_MORE_LABEL = 'Show more';
const SHOW_LESS_LABEL = 'Show less';
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const CHEVRON_DOWN_PATH = 'm6 9 6 6 6-6';

const mount: WidgetClient = (element) => {
    const summary = element.querySelector<HTMLElement>('[data-summary]');

    if (!summary || !isCutOff(summary)) return;

    const button = document.createElement('button');
    const label = document.createElement('span');

    label.textContent = SHOW_MORE_LABEL;
    button.type = 'button';
    button.className = 'ui-link-button';
    button.setAttribute('aria-expanded', 'false');
    button.append(label, chevronIcon());
    button.addEventListener('click', () =>
        toggleSummary(summary, button, label),
    );
    summary.after(button);
};

export default mount;

function isCutOff(summary: HTMLElement): boolean {
    return summary.scrollHeight > summary.clientHeight;
}

function toggleSummary(
    summary: HTMLElement,
    button: HTMLButtonElement,
    label: HTMLSpanElement,
) {
    const isExpanded = summary.classList.toggle(EXPANDED_CLASS);

    label.textContent = isExpanded ? SHOW_LESS_LABEL : SHOW_MORE_LABEL;
    button.setAttribute('aria-expanded', String(isExpanded));
}

/**
 * A downward chevron, turned up by the stylesheet while expanded.
 */
function chevronIcon(): SVGSVGElement {
    const svg = document.createElementNS(SVG_NAMESPACE, 'svg');
    const path = document.createElementNS(SVG_NAMESPACE, 'path');

    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    path.setAttribute('d', CHEVRON_DOWN_PATH);
    svg.append(path);

    return svg;
}
