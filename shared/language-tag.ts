import type { SearchLocale } from '../vendor-types.js';

/**
 * "de-AT", or "de" without a region. Empty without either.
 */
export function toLanguageTag({ language, region }: SearchLocale): string {
    return [language, region].filter(Boolean).join('-');
}
