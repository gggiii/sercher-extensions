/**
 * A month calendar for dashboards and a search page's home, with buttons to page through months.
 * client/index.ts fills in the month and its days, as only the browser knows the visitor's today.
 */

import { Eta } from 'eta';
import type { SearchLocale, DashboardWidgetExtension, DashboardWidgetRequest } from '../vendor-types.js';

const eta = new Eta({ views: `${import.meta.dirname}/views`, cache: true });

export default {
    type: 'dashboard-widget',
    id: 'calendar',
    name: 'Calendar',
    render,
} satisfies DashboardWidgetExtension;

function render(request: DashboardWidgetRequest): Promise<string> {
    return Promise.resolve(eta.render('calendar', { locale: toLanguageTag(request.locale) }));
}

/**
 * "de-AT", or "de" without a region. Empty without either, which leaves it to the browser.
 */
function toLanguageTag({ language, region }: SearchLocale): string {
    return [language, region].filter(Boolean).join('-');
}
