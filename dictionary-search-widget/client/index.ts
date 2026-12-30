/**
 * Browser side of the dictionary panel: switches between the dictionaries' tabs.
 */

import type { WidgetClient } from '../../vendor-types.js';

const TAB_SELECTOR = '[data-dictionary-tab]';
const PANEL_SELECTOR = '[data-dictionary-panel]';
const ACTIVE_CLASS = 'is-active';

const mount: WidgetClient = (element) => {
    const tabs = [...element.querySelectorAll<HTMLElement>(TAB_SELECTOR)];
    const panels = [...element.querySelectorAll<HTMLElement>(PANEL_SELECTOR)];
    // A single dictionary has no tabs, and its panel is always shown.
    const initialTab =
        tabs.find((tab) => tab.classList.contains(ACTIVE_CLASS)) ?? tabs[0];

    if (!initialTab) return;

    for (const tab of tabs) {
        tab.addEventListener('click', () => showTab(tab, tabs, panels));
    }

    showTab(initialTab, tabs, panels);
};

export default mount;

function showTab(
    shownTab: HTMLElement,
    tabs: HTMLElement[],
    panels: HTMLElement[],
) {
    for (const tab of tabs) {
        const isActive = tab === shownTab;

        tab.classList.toggle(ACTIVE_CLASS, isActive);
        tab.setAttribute('aria-pressed', String(isActive));
    }

    for (const panel of panels) {
        panel.hidden =
            panel.dataset.dictionaryPanel !== shownTab.dataset.dictionaryTab;
    }
}
