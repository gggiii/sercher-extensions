/**
 * DuckDuckGo's region codes, the same as in duckduckgo-source/region.ts.
 */

import type { SearchLocale } from '../vendor-types.js';

const ANY_REGION = 'wt-wt';

// DuckDuckGo's regions, country first.
const REGIONS = (
    'xa-ar bg-bg es-ca cz-cs dk-da at-de ch-de de-de gr-el au-en ca-en ' +
    'uk-en ie-en il-en in-en my-en nz-en ph-en pk-en sg-en us-en za-en ' +
    'ar-es cl-es co-es es-es mx-es pe-es us-es ee-et fi-fi be-fr ca-fr ' +
    'ch-fr fr-fr hr-hr hu-hu id-en is-is it-it jp-jp kr-kr lt-lt lv-lv ' +
    'no-no be-nl nl-nl pl-pl br-pt pt-pt ro-ro ru-ru sk-sk sl-sl se-sv ' +
    'th-en tr-tr ua-uk vn-en cn-zh hk-tzh tw-tzh'
).split(' ');

// The ISO countries whose code in DuckDuckGo's regions differs from the lowercased ISO code.
const DUCKDUCKGO_COUNTRY_CODES: Record<string, string> = {
    GB: 'uk',
    SA: 'xa',
    SI: 'sl',
};

/**
 * DuckDuckGo's region code for the locale, preferring one in the locale's language.
 */
export function findRegion({ language, region }: SearchLocale): string {
    // Regions are country and language together, so a language alone can't pick one.
    if (!region) return ANY_REGION;

    const country = DUCKDUCKGO_COUNTRY_CODES[region] ?? region.toLowerCase();
    const countryRegions = REGIONS.filter((code) =>
        code.startsWith(`${country}-`),
    );

    return (
        countryRegions.find((code) => code === `${country}-${language}`) ??
        countryRegions[0] ??
        ANY_REGION
    );
}
