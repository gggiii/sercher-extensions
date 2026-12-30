/**
 * Browser side of the RSS feed: its tabs switch between the list of all items and each feed's own.
 */

import type { WidgetClient } from '../../vendor-types.js';

const TAB_SELECTOR = '[data-rss-feed-tab]';
const PANEL_SELECTOR = '[data-rss-feed-panel]';
const ACTIVE_CLASS = 'is-active';

// The tabs arrive by stream after mounting, so one listener on the widget handles every tab.
const mount: WidgetClient = (element) => {
    element.addEventListener('click', (event) => {
        const clickedTab = (event.target as Element).closest<HTMLElement>(
            TAB_SELECTOR,
        );

        if (!clickedTab) return;

        showTab(clickedTab, element);
    });
};

export default mount;

function showTab(shownTab: HTMLElement, element: HTMLElement) {
    const shownFeedId = shownTab.dataset.rssFeedTab;

    for (const tab of element.querySelectorAll<HTMLElement>(TAB_SELECTOR)) {
        const isActive = tab === shownTab;

        tab.classList.toggle(ACTIVE_CLASS, isActive);
        tab.setAttribute('aria-pressed', String(isActive));
    }

    // A class, not hidden, as sanitizing drops hidden from the server's markup
    for (const panel of element.querySelectorAll<HTMLElement>(PANEL_SELECTOR)) {
        panel.classList.toggle(
            ACTIVE_CLASS,
            panel.dataset.rssFeedPanel === shownFeedId,
        );
    }
}
