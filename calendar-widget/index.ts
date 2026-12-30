/**
 * A month calendar for dashboards and a search page's home, with buttons to page through months.
 * client/index.ts fills in the month and its days, as only the browser knows the visitor's today.
 */

import { Eta } from 'eta';
import type {
    DashboardWidgetExtension,
    DashboardWidgetRequest,
} from '../vendor-types.js';
import { toLanguageTag } from '../shared/language-tag.ts';

const eta = new Eta({ views: `${import.meta.dirname}/views`, cache: true });

export default {
    type: 'dashboard-widget',
    id: 'calendar',
    name: 'Calendar',
    render,
} satisfies DashboardWidgetExtension;

function render(request: DashboardWidgetRequest): Promise<string> {
    return Promise.resolve(
        eta.render('calendar', { locale: toLanguageTag(request.locale) }),
    );
}
