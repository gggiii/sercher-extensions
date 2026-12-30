/**
 * Browser side of the AI overview: says so when the streamed answer fails, as extensions can't ship CSS
 * to react to the stream state themselves.
 */

import type { WidgetClient } from '../../vendor-types.js';

const STREAM_STATE_ATTRIBUTE = 'data-widget-stream-state';
const STREAM_STATE_FAILED = 'failed';
const NO_ANSWER_MESSAGE = "Couldn't generate an overview this time.";
const CHECK_CONFIGURATION_MESSAGE = 'Check the extension configuration.';
const CUT_OFF_MESSAGE = 'The answer was cut off.';

const mount: WidgetClient = (element) => {
    const target = element.querySelector<HTMLElement>('[data-stream-target]');

    if (!target) return;

    // The stream starts while this script still loads, so it may have failed already.
    if (hasFailed(element)) {
        showFailure(target);
        return;
    }

    const observer = new MutationObserver(() => {
        if (!hasFailed(element)) return;

        observer.disconnect();
        showFailure(target);
    });

    observer.observe(element, { attributeFilter: [STREAM_STATE_ATTRIBUTE] });
};

function hasFailed(element: HTMLElement): boolean {
    return element.getAttribute(STREAM_STATE_ATTRIBUTE) === STREAM_STATE_FAILED;
}

/**
 * Replaces the placeholder when nothing arrived, or notes the cut under a partial answer.
 */
function showFailure(target: HTMLElement) {
    const placeholder = target.querySelector('[data-placeholder]');

    if (placeholder) {
        placeholder.replaceWith(
            createMutedParagraph(NO_ANSWER_MESSAGE),
            createMutedParagraph(CHECK_CONFIGURATION_MESSAGE),
        );
        return;
    }

    target.append(createMutedParagraph(CUT_OFF_MESSAGE));
}

function createMutedParagraph(text: string): HTMLParagraphElement {
    const paragraph = document.createElement('p');

    paragraph.className = 'ui-muted';
    paragraph.textContent = text;

    return paragraph;
}

export default mount;
