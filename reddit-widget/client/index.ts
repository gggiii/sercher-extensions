/**
 * Browser side of the Reddit widget: its tabs switch between the list of all posts and each subreddit's own.
 */

import type { WidgetClient } from '../../vendor-types.js';

const TAB_SELECTOR = '[data-reddit-tab]';
const PANEL_SELECTOR = '[data-reddit-panel]';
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
    const shownSubredditId = shownTab.dataset.redditTab;

    for (const tab of element.querySelectorAll<HTMLElement>(TAB_SELECTOR)) {
        const isActive = tab === shownTab;

        tab.classList.toggle(ACTIVE_CLASS, isActive);
        tab.setAttribute('aria-pressed', String(isActive));
    }

    // A class, not hidden, as sanitizing drops hidden from the server's markup
    for (const panel of element.querySelectorAll<HTMLElement>(PANEL_SELECTOR)) {
        panel.classList.toggle(
            ACTIVE_CLASS,
            panel.dataset.redditPanel === shownSubredditId,
        );
    }
}
