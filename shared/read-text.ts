/**
 * The setting's text without spaces around it. Empty when it's missing or not text.
 */
export function readText(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}
